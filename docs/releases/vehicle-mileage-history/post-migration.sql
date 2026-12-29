-- C. Proposed read-only installation check, before any fixture or user writes.
-- Require all flags, compare the baseline with A and review the definitions below.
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
),
target AS (
  SELECT * FROM pg_class WHERE oid = 'public.vehicle_odometer_readings'::regclass
),
cols AS (
  SELECT a.attnum, a.attname::text AS col, a.atttypid::regtype::text AS typ,
    a.attnotnull AS required, pg_get_expr(d.adbin,d.adrelid) AS default_expr, a.attacl
  FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attrelid = (SELECT oid FROM target) AND a.attnum > 0 AND NOT a.attisdropped
),
expected(col,typ,required) AS (
  VALUES ('id','uuid',true), ('vehicle_id','uuid',true), ('garage_id','uuid',true),
    ('observed_on','date',true), ('mileage','integer',true), ('notes','text',false),
    ('created_by','uuid',false), ('created_at','timestamp with time zone',true),
    ('updated_by','uuid',false), ('updated_at','timestamp with time zone',true)
),
constraints AS (
  SELECT conname, contype, convalidated, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint WHERE conrelid = (SELECT oid FROM target) AND contype IN ('p','f','c','u','x')
),
indexes AS (
  SELECT indisvalid, indisready, pg_get_indexdef(indexrelid) AS definition
  FROM pg_index WHERE indrelid = (SELECT oid FROM target)
),
policies AS (
  SELECT policyname, permissive, roles, cmd, qual, with_check FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'vehicle_odometer_readings'
),
triggers AS (
  SELECT tgname, tgenabled, tgfoid, tgtype, pg_get_triggerdef(oid) AS definition
  FROM pg_trigger WHERE tgrelid = (SELECT oid FROM target) AND NOT tgisinternal
),
stamp AS (
  SELECT p.*, encode(sha256(convert_to(replace(p.prosrc, E'\r\n', E'\n'), 'UTF8')), 'hex') AS body_hash
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'stamp_vehicle_odometer_reading'
),
-- Inspect both object-level ACLs and effective inherited column privileges.
client_rights AS (
  SELECT r.role_name, c.col,
    has_column_privilege(r.role_name,t.oid,c.attnum,'SELECT') AS sel,
    has_column_privilege(r.role_name,t.oid,c.attnum,'INSERT') AS ins,
    has_column_privilege(r.role_name,t.oid,c.attnum,'UPDATE') AS upd,
    has_column_privilege(r.role_name,t.oid,c.attnum,'REFERENCES') AS refs
  FROM (VALUES ('authenticated'::name), ('anon'::name), ('service_role'::name)) r(role_name)
  CROSS JOIN cols c CROSS JOIN target t
),
checks AS (
  SELECT
    (SELECT relkind = 'r' AND relrowsecurity AND relowner = current_user::regrole
       AND NOT row_security_active(oid) FROM target) AS table_ok,
    NOT EXISTS (SELECT 1 FROM cols c FULL JOIN expected e USING (col)
      WHERE c.col IS NULL OR e.col IS NULL OR c.typ <> e.typ OR c.required <> e.required) AS column_shape_ok,
    (SELECT count(*) = 8 AND bool_and(convalidated)
       AND count(*) FILTER (WHERE contype = 'p') = 1
       AND count(*) FILTER (WHERE contype = 'c') = 4
       AND count(*) FILTER (WHERE contype = 'f') = 3 FROM constraints) AS constraint_inventory_ok,
    (SELECT count(*) = 4 AND bool_and(indisvalid AND indisready) FROM indexes) AS indexes_ready,
    -- Match the complete guard, allowing scalar SELECT aliases and redundant casts
    -- to vary in pg_policies. The implicit write check must reuse USING.
    EXISTS (SELECT 1 FROM policies
      WHERE policyname = 'odometer_session' AND with_check IS NULL
        AND regexp_replace(qual, '[[:space:]()]', '', 'g') ~
          $guard$^SELECTauth[.]uid(ASuid)?ISNOTNULLANDSELECTauth[.]jwt(ASjwt)?(::jsonb)?->'is_anonymous'(::text)?='false'::jsonb$$guard$
    ) AS session_guard_ok,
    (SELECT count(*) = 5 AND bool_and(roles = ARRAY['authenticated']::name[]
       AND CASE policyname
         WHEN 'odometer_session' THEN cmd = 'ALL' AND permissive = 'RESTRICTIVE' AND qual IS NOT NULL
         WHEN 'odometer_read' THEN cmd = 'SELECT' AND permissive = 'PERMISSIVE' AND qual IS NOT NULL
         WHEN 'odometer_add' THEN cmd = 'INSERT' AND permissive = 'PERMISSIVE' AND with_check IS NOT NULL
         WHEN 'odometer_correct' THEN cmd = 'UPDATE' AND permissive = 'PERMISSIVE'
              AND qual IS NOT NULL AND with_check IS NOT NULL
         WHEN 'odometer_remove' THEN cmd = 'DELETE' AND permissive = 'PERMISSIVE' AND qual IS NOT NULL
         ELSE false END) FROM policies) AS policy_headers_ok,
    (SELECT count(*) = 1 AND bool_and(tgname = 'odometer_stamp' AND tgenabled = 'O'
       AND tgtype = 23 AND tgfoid = 'public.stamp_vehicle_odometer_reading()'::regprocedure)
     FROM triggers) AS trigger_header_ok,
    (SELECT count(*) = 1 AND bool_and(NOT prosecdef AND prokind = 'f' AND pronargs = 0
       AND prorettype = 'trigger'::regtype AND proowner = current_user::regrole
       AND prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
       AND proconfig = ARRAY['search_path=""']
       AND body_hash = '1fe4b55e6662f26ff5bf253bde37249ff1da7c3506b58677dc495f66b5023431'
       AND NOT has_function_privilege('authenticated',oid,'EXECUTE')
       AND NOT has_function_privilege('anon',oid,'EXECUTE')
       AND NOT has_function_privilege('service_role',oid,'EXECUTE')
       AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a
         WHERE a.grantee <> proowner)) FROM stamp) IS TRUE AS stamp_ok,
    (SELECT has_table_privilege('authenticated',oid,'SELECT')
       AND has_table_privilege('authenticated',oid,'DELETE')
       AND NOT has_table_privilege('authenticated',oid,'INSERT,UPDATE,TRUNCATE,REFERENCES,TRIGGER')
       AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       AND NOT has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a
         WHERE a.grantee <> relowner AND (a.grantee <> 'authenticated'::regrole
           OR a.is_grantable OR a.privilege_type NOT IN ('SELECT','DELETE'))) FROM target) AS table_acl_ok,
    (SELECT count(*) = 30 AND bool_and(
       sel = (role_name = 'authenticated') AND NOT refs
       AND ins = (role_name = 'authenticated' AND col IN ('id','garage_id','vehicle_id','observed_on','mileage','notes'))
       AND upd = (role_name = 'authenticated' AND col IN ('observed_on','mileage','notes')))
     FROM client_rights)
     AND NOT EXISTS (SELECT 1 FROM cols c CROSS JOIN LATERAL aclexplode(c.attacl) a
       WHERE a.grantee <> 'authenticated'::regrole OR a.is_grantable
          OR a.privilege_type NOT IN ('INSERT','UPDATE')) AS column_acl_ok,
    NOT EXISTS (SELECT 1 FROM public.vehicle_odometer_readings) AS initially_empty
)
SELECT to_jsonb(p) AS prerequisite_checks, to_jsonb(b) AS baseline, to_jsonb(c) AS installation_checks,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY attnum) FROM cols x) AS columns_and_grants,
  (SELECT relacl FROM target) AS table_grants,
  (SELECT jsonb_agg(to_jsonb(r) ORDER BY role_name, col) FROM client_rights r) AS effective_column_rights,
  (SELECT jsonb_object_agg(conname,definition) FROM constraints) AS constraint_definitions,
  (SELECT jsonb_agg(definition ORDER BY definition) FROM indexes) AS index_definitions,
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY policyname) FROM policies x) AS policy_definitions,
  (SELECT jsonb_agg(definition) FROM triggers) AS trigger_definitions,
  (SELECT jsonb_agg(body_hash) FROM stamp) AS stamp_hashes
FROM prerequisites p CROSS JOIN baseline b CROSS JOIN checks c;
COMMIT;
