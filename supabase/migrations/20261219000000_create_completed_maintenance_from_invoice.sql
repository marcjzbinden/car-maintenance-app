-- Proposed for review. Apply only after separate database approval.
BEGIN;

CREATE FUNCTION public.create_completed_maintenance_from_invoice(
  p_maintenance_id uuid,
  p_garage_id uuid,
  p_vehicle_id uuid,
  p_document_id uuid,
  p_reviewed_at timestamptz,
  p_expected_link_costs jsonb,
  p_title text,
  p_completed_on date,
  p_service_mileage integer,
  p_service_cost numeric,
  p_service_provider text,
  p_self_performed boolean,
  p_notes text,
  p_confirm_additional_record boolean DEFAULT false,
  p_confirm_shared_cost boolean DEFAULT false
)
RETURNS TABLE (maintenance_item_id uuid, created boolean)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
SET lock_timeout = '1s'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_reviewed_at timestamptz;
  v_link_costs jsonb;
  v_title text := pg_catalog.btrim(p_title);
  v_notes text := nullif(pg_catalog.btrim(p_notes), '');
  v_provider text := nullif(pg_catalog.btrim(p_service_provider), '');
  v_completed_at timestamptz;
  v_existing public.maintenance_items%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR public.is_garage_member(p_garage_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Garage access required' USING ERRCODE = '42501';
  END IF;

  -- The link snapshot must see commits made before we acquire the table lock.
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Invoice creation requires read committed isolation';
  END IF;

  IF p_maintenance_id IS NULL OR p_reviewed_at IS NULL
     OR pg_catalog.jsonb_typeof(p_expected_link_costs) IS DISTINCT FROM 'object'
     OR v_title IS NULL OR v_title !~ '[^[:space:]]'
     OR p_completed_on IS NULL OR NOT pg_catalog.isfinite(p_completed_on)
     OR p_self_performed IS NULL OR (p_self_performed AND v_provider IS NOT NULL)
     OR p_service_mileage < 0
     OR p_service_cost NOT BETWEEN 0 AND 9999999999.99
     OR p_service_cost <> pg_catalog.round(p_service_cost, 2) THEN
    RAISE EXCEPTION 'Invalid completed maintenance details' USING ERRCODE = '22023';
  END IF;

  -- The form enforces the user's local today. Reject dates in the future
  -- everywhere, including the earliest time zone to enter a new day (UTC+14).
  IF p_completed_on > ((pg_catalog.now() AT TIME ZONE 'UTC') + interval '14 hours')::date THEN
    RAISE EXCEPTION 'Completion date is in the future' USING ERRCODE = '22023';
  END IF;
  v_completed_at := (p_completed_on + time '12:00') AT TIME ZONE 'UTC';

  -- Only the review has authenticated UPDATE privileges in this join.
  SELECT r.reviewed_at INTO v_reviewed_at
  FROM public.vehicle_document_reviews AS r
  JOIN public.vehicle_documents AS d ON d.id = r.document_id
  WHERE d.id = p_document_id AND d.garage_id = p_garage_id
    AND d.vehicle_id = p_vehicle_id AND r.document_type = 'repair_invoice'
  FOR UPDATE OF r NOWAIT;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Saved repair invoice unavailable';
  END IF;

  -- Direct link/unlink requests do not lock the review. Their INSERT/DELETE
  -- takes ROW EXCLUSIVE on this table, including when no link existed yet.
  -- The existing DELETE grant permits this short, transaction-scoped lock.
  LOCK TABLE public.maintenance_item_documents IN SHARE ROW EXCLUSIVE MODE NOWAIT;

  -- A retry after a lost response can see the link created by its own first
  -- attempt. Confirm the exact saved result before testing the old snapshot.
  SELECT m.* INTO v_existing
  FROM public.maintenance_items AS m
  WHERE m.id = p_maintenance_id AND m.garage_id = p_garage_id
    AND m.vehicle_id = p_vehicle_id AND m.created_by = v_actor
  FOR SHARE NOWAIT;

  IF FOUND THEN
    IF ROW(v_existing.title, v_existing.completed_at, v_existing.due_date,
           v_existing.service_mileage, v_existing.service_cost, v_existing.service_provider,
           v_existing.self_performed, v_existing.notes)
       IS DISTINCT FROM
       ROW(v_title, v_completed_at, NULL::date, p_service_mileage, p_service_cost,
           v_provider, p_self_performed, v_notes)
       OR NOT EXISTS (
         SELECT 1 FROM public.maintenance_item_documents AS l
         WHERE l.maintenance_item_id = p_maintenance_id AND l.document_id = p_document_id
           AND l.vehicle_id = p_vehicle_id AND l.linked_by = v_actor
           AND l.linked_at = v_existing.created_at
       ) THEN
      RAISE EXCEPTION 'Maintenance identifier conflict. Refresh before continuing';
    END IF;
    RETURN QUERY SELECT p_maintenance_id, false;
    RETURN;
  END IF;

  IF v_reviewed_at IS DISTINCT FROM p_reviewed_at THEN
    RAISE EXCEPTION 'Invoice review changed. Review the latest invoice';
  END IF;

  -- Compare every linked ID and its current cost, including null and zero.
  -- Lock the maintenance rows so an edit cannot invalidate the cost warning.
  SELECT coalesce(pg_catalog.jsonb_object_agg(linked.id::text, linked.service_cost), '{}'::jsonb)
  INTO v_link_costs
  FROM (
    SELECT m.id, m.service_cost
    FROM public.maintenance_item_documents AS l
    JOIN public.maintenance_items AS m ON m.id = l.maintenance_item_id
    WHERE l.document_id = p_document_id AND l.vehicle_id = p_vehicle_id
      AND m.vehicle_id = p_vehicle_id AND m.garage_id = p_garage_id
    FOR SHARE OF m NOWAIT
  ) AS linked;

  IF v_link_costs IS DISTINCT FROM p_expected_link_costs THEN
    RAISE EXCEPTION 'Invoice links or costs changed. Refresh and review the linked records';
  END IF;
  IF v_link_costs <> '{}'::jsonb THEN
    IF p_confirm_additional_record IS NOT TRUE THEN
      RAISE EXCEPTION 'Confirm creating another record for this invoice';
    END IF;
    IF p_service_cost IS NOT NULL AND p_confirm_shared_cost IS NOT TRUE THEN
      RAISE EXCEPTION 'Confirm the cost attributable to this service';
    END IF;
  END IF;

  INSERT INTO public.maintenance_items (
    id, garage_id, vehicle_id, created_by, title, completed_at, due_date,
    service_mileage, service_cost, service_provider, self_performed, notes
  ) VALUES (
    p_maintenance_id, p_garage_id, p_vehicle_id, v_actor, v_title, v_completed_at, NULL,
    p_service_mileage, p_service_cost, v_provider, p_self_performed, v_notes
  );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Maintenance creation failed';
  END IF;

  -- The existing trigger stamps linked_by and linked_at. Propagate all errors
  -- so failure of this second insert also rolls back the maintenance insert.
  INSERT INTO public.maintenance_item_documents (document_id, maintenance_item_id, vehicle_id)
  VALUES (p_document_id, p_maintenance_id, p_vehicle_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice linking failed';
  END IF;

  RETURN QUERY SELECT p_maintenance_id, true;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_completed_maintenance_from_invoice(
  uuid, uuid, uuid, uuid, timestamptz, jsonb, text, date, integer, numeric, text, boolean, text, boolean, boolean
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.create_completed_maintenance_from_invoice(
  uuid, uuid, uuid, uuid, timestamptz, jsonb, text, date, integer, numeric, text, boolean, text, boolean, boolean
) TO authenticated;

COMMIT;
