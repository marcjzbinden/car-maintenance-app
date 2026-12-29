-- Proposed migration. Separate approval required for execution.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = pg_catalog;

CREATE TABLE public.vehicle_odometer_readings (
  id uuid PRIMARY KEY,
  garage_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  observed_on date NOT NULL,
  mileage integer NOT NULL,
  notes text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.statement_timestamp(),
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.statement_timestamp(),

  CONSTRAINT odometer_vehicle_garage_fkey
    FOREIGN KEY (vehicle_id, garage_id)
    REFERENCES public.vehicles (id, garage_id) ON DELETE CASCADE,
  CONSTRAINT odometer_creator_fkey
    FOREIGN KEY (created_by) REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT odometer_editor_fkey
    FOREIGN KEY (updated_by) REFERENCES auth.users (id) ON DELETE SET NULL,
  CONSTRAINT odometer_day_check
    CHECK (pg_catalog.isfinite(observed_on)
           AND observed_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  CONSTRAINT odometer_miles_check CHECK (mileage >= 0),
  CONSTRAINT odometer_notes_check CHECK (notes IS NULL OR notes ~ '[^[:space:]]'),
  CONSTRAINT odometer_audit_order_check CHECK (updated_at >= created_at)
);

-- Equal readings may have different contributors or notes. The UUID identifies a submission.
CREATE INDEX odometer_vehicle_history_idx
  ON public.vehicle_odometer_readings (garage_id, vehicle_id, observed_on DESC, id);
CREATE INDEX odometer_creator_idx ON public.vehicle_odometer_readings (created_by);
CREATE INDEX odometer_editor_idx ON public.vehicle_odometer_readings (updated_by);

ALTER TABLE public.vehicle_odometer_readings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.vehicle_odometer_readings
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, DELETE ON TABLE public.vehicle_odometer_readings TO authenticated;
GRANT INSERT (id, garage_id, vehicle_id, observed_on, mileage, notes),
      UPDATE (observed_on, mileage, notes)
  ON TABLE public.vehicle_odometer_readings TO authenticated;

-- Database-managed audit values. No reads or writes to maintenance or documents.
CREATE FUNCTION public.stamp_vehicle_odometer_reading()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $stamp$
DECLARE
  actor uuid := auth.uid();
  stamp timestamptz := pg_catalog.statement_timestamp();
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authenticated contributor required' USING ERRCODE = '42501';
  END IF;

  -- The form checks the user's local day. UTC+14 is the global upper bound.
  IF NEW.observed_on > ((stamp AT TIME ZONE 'UTC') + interval '14 hours')::date THEN
    RAISE EXCEPTION 'Observation date is in the future' USING ERRCODE = '22023';
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.created_by := actor;
    NEW.created_at := stamp;
  ELSE
    IF ROW(NEW.id, NEW.garage_id, NEW.vehicle_id, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM ROW(OLD.id, OLD.garage_id, OLD.vehicle_id, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Reading identity and creation fields are immutable' USING ERRCODE = '23514';
    END IF;
    IF ROW(NEW.observed_on, NEW.mileage, NEW.notes)
       IS NOT DISTINCT FROM ROW(OLD.observed_on, OLD.mileage, OLD.notes) THEN
      NEW.updated_by := OLD.updated_by;
      NEW.updated_at := OLD.updated_at;
      RETURN NEW;
    END IF;
    -- A statement waiting on another writer can have an earlier start time.
    stamp := GREATEST(stamp, OLD.updated_at + interval '1 microsecond');
  END IF;

  NEW.updated_by := actor;
  NEW.updated_at := stamp;
  RETURN NEW;
END;
$stamp$;

-- FK cleanup of deleted Auth users must not stamp a new editor.
CREATE TRIGGER odometer_stamp
  BEFORE INSERT OR UPDATE OF observed_on, mileage, notes
  ON public.vehicle_odometer_readings
  FOR EACH ROW EXECUTE FUNCTION public.stamp_vehicle_odometer_reading();

REVOKE ALL ON FUNCTION public.stamp_vehicle_odometer_reading()
  FROM PUBLIC, anon, authenticated, service_role;

-- Require an explicit JSON boolean false. Missing, null and text claims fail closed.
-- For ALL, PostgreSQL reuses USING for new rows when WITH CHECK is omitted.
CREATE POLICY odometer_session ON public.vehicle_odometer_readings
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND ((SELECT auth.jwt())::jsonb -> 'is_anonymous') = 'false'::jsonb
  );

CREATE POLICY odometer_read ON public.vehicle_odometer_readings
  FOR SELECT TO authenticated
  USING (public.is_garage_member(garage_id));

CREATE POLICY odometer_add ON public.vehicle_odometer_readings
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_garage_member(garage_id)
    AND created_by = (SELECT auth.uid())
    AND updated_by = (SELECT auth.uid())
  );

CREATE POLICY odometer_correct ON public.vehicle_odometer_readings
  FOR UPDATE TO authenticated
  USING (
    public.is_garage_member(garage_id)
    AND (created_by = (SELECT auth.uid()) OR public.is_garage_owner(garage_id))
  )
  WITH CHECK (
    public.is_garage_member(garage_id)
    AND (created_by = (SELECT auth.uid()) OR public.is_garage_owner(garage_id))
  );

CREATE POLICY odometer_remove ON public.vehicle_odometer_readings
  FOR DELETE TO authenticated
  USING (public.is_garage_owner(garage_id));

COMMIT;
