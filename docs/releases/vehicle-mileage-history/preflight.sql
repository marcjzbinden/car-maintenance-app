-- A. Proposed read-only preflight. Fail closed on any missing object, error or false flag.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL timezone = 'UTC';

WITH helpers AS (
  SELECT p.*, encode(sha256(convert_to(replace(p.prosrc, E'\r\n', E'\n'), 'UTF8')), 'hex') AS body_hash
  FROM pg_proc p
  WHERE p.oid IN ('public.is_garage_member(uuid)'::regprocedure,
                  'public.is_garage_owner(uuid)'::regprocedure)
),
prerequisites AS (
  SELECT
    current_user = 'postgres' AS expected_editor,
    (SELECT count(*) = 2 AND bool_and(NOT rolbypassrls AND NOT rolsuper)
       FROM pg_roles WHERE rolname IN ('anon','authenticated')) AS client_roles_ok,
    has_schema_privilege('authenticated', 'public', 'USAGE')
      AND has_schema_privilege('authenticated', 'auth', 'USAGE')
      AND has_function_privilege('authenticated','auth.uid()','EXECUTE')
      AND has_function_privilege('authenticated','auth.jwt()','EXECUTE') AS auth_available,
    EXISTS (SELECT 1 FROM pg_proc
      WHERE oid = 'auth.jwt()'::regprocedure AND NOT proretset
        AND prorettype IN ('json'::regtype, 'jsonb'::regtype)) AS jwt_json_ok,
    -- Synthetic values only. This checks the comparison, not a live session.
    (SELECT bool_and((((claims -> 'is_anonymous') = 'false'::jsonb) IS TRUE) = allowed)
     FROM (VALUES ('{"is_anonymous":false}'::jsonb, true),
                  ('{"is_anonymous":true}'::jsonb, false),
                  ('{}'::jsonb, false),
                  ('{"is_anonymous":null}'::jsonb, false),
                  ('{"is_anonymous":"false"}'::jsonb, false),
                  ('{"is_anonymous":0}'::jsonb, false),
                  (NULL::jsonb, false)) cases(claims, allowed)) AS claim_comparison_ok,
    (SELECT count(*) = 2 AND bool_and(
       prosecdef AND prorettype = 'boolean'::regtype AND NOT proretset
       AND proowner = current_user::regrole AND prolang = (SELECT oid FROM pg_language WHERE lanname = 'sql')
       AND proconfig IS NOT DISTINCT FROM ARRAY['search_path=""']
       AND has_function_privilege('authenticated',oid,'EXECUTE')
       AND NOT has_function_privilege('anon',oid,'EXECUTE')
       AND body_hash = CASE proname
         WHEN 'is_garage_member' THEN '202fd89aa09c16dbf49622f274b750e17ebeec8fbb8ebfb957134f0724cf0cc1'
         WHEN 'is_garage_owner' THEN 'd6975ef0ef8b5377cdfefa76c950ff6f5b1d9022f94f248873513cac89c0fd7a'
       END
     ) FROM helpers) IS TRUE AS helpers_ok,
    EXISTS (SELECT 1 FROM pg_constraint c
      WHERE c.conrelid = 'public.vehicles'::regclass AND c.contype = 'u'
        AND c.convalidated AND NOT c.condeferrable
        AND pg_get_constraintdef(c.oid) = 'UNIQUE (id, garage_id)') AS vehicle_pair_ok,
    EXISTS (SELECT 1 FROM pg_constraint c
      WHERE c.conrelid = 'auth.users'::regclass AND c.contype = 'p'
        AND c.convalidated AND NOT c.condeferrable
        AND pg_get_constraintdef(c.oid) = 'PRIMARY KEY (id)') AS auth_key_ok,
    (SELECT count(*) = 6 FROM pg_attribute a
       JOIN (VALUES ('public.vehicles'::regclass,'id','uuid'),
                    ('public.vehicles'::regclass,'garage_id','uuid'),
                    ('auth.users'::regclass,'id','uuid'),
                    ('public.maintenance_items'::regclass,'vehicle_id','uuid'),
                    ('public.maintenance_items'::regclass,'completed_at','timestamptz'),
                    ('public.maintenance_items'::regclass,'service_mileage','int4')
       ) e(rel, col, typ) ON a.attrelid = e.rel AND a.attname = e.col AND a.atttypid = e.typ::regtype
       WHERE NOT a.attisdropped) AS source_columns_ok,
    EXISTS (SELECT 1 FROM pg_constraint c
      WHERE c.conrelid = 'public.maintenance_items'::regclass
        AND c.conname = 'maintenance_items_service_mileage_nonnegative'
        AND c.contype = 'c' AND c.convalidated) AS service_mileage_check_present
),
existing AS (
  SELECT c.oid, c.relname, c.relowner, c.relacl, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c WHERE c.oid IN ('public.vehicles'::regclass,'public.maintenance_items'::regclass,
    'public.garage_members'::regclass,'public.vehicle_documents'::regclass,
    'public.vehicle_document_reviews'::regclass,'public.maintenance_item_documents'::regclass)
),
baseline AS (
  SELECT (SELECT count(*) = 6 AND bool_and(relrowsecurity AND NOT row_security_active(oid))
          FROM existing) AS editor_sees_all,
    encode(sha256(convert_to(jsonb_build_object(
      'tables', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.oid) FROM existing e),
      'columns', (SELECT jsonb_agg(jsonb_build_array(attrelid,attnum,attname,atttypid,attnotnull,attacl)
        ORDER BY attrelid,attnum) FROM pg_attribute WHERE attrelid IN (SELECT oid FROM existing)
        AND attnum > 0 AND NOT attisdropped),
      'constraints', (SELECT jsonb_agg(jsonb_build_array(conrelid,conname,convalidated,pg_get_constraintdef(oid))
        ORDER BY conrelid,conname) FROM pg_constraint WHERE conrelid IN (SELECT oid FROM existing)),
      'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY schemaname,tablename,policyname)
        FROM pg_policies p WHERE (schemaname = 'public' AND tablename IN (SELECT relname FROM existing))
          OR (schemaname = 'storage' AND tablename = 'objects')),
      'triggers', (SELECT jsonb_agg(pg_get_triggerdef(oid) ORDER BY tgrelid,tgname)
        FROM pg_trigger WHERE tgrelid IN (SELECT oid FROM existing) AND NOT tgisinternal)
    )::text, 'UTF8')), 'hex') AS existing_catalog_sha256,
    (SELECT jsonb_build_array(count(*), encode(sha256(convert_to(coalesce(string_agg(
       encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex'), '' ORDER BY id),''),'UTF8')),'hex'))
     FROM public.vehicles v) AS vehicles_count_and_sha256,
    (SELECT jsonb_build_array(count(*), encode(sha256(convert_to(coalesce(string_agg(
       encode(sha256(convert_to(to_jsonb(m)::text,'UTF8')),'hex'), '' ORDER BY id),''),'UTF8')),'hex'))
     FROM public.maintenance_items m) AS maintenance_count_and_sha256
)
SELECT to_jsonb(p) AS prerequisite_checks, to_jsonb(b) AS baseline,
       NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace
                   AND relname IN ('vehicle_odometer_readings','vehicle_odometer_readings_pkey',
                     'odometer_vehicle_history_idx','odometer_creator_idx','odometer_editor_idx'))
       AND to_regtype('public.vehicle_odometer_readings') IS NULL
       AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                       AND proname = 'stamp_vehicle_odometer_reading') AS names_available,
       (SELECT jsonb_object_agg(proname,body_hash) FROM helpers) AS helper_hashes
FROM prerequisites p CROSS JOIN baseline b;
COMMIT;
