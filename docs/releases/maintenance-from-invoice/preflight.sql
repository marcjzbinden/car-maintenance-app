-- A. Read-only production preflight. Save the result privately before running B.
-- Use the same SQL Editor role and a quiet window for both checks.
-- The snapshot contains catalog definitions and aggregate digests, with no row data.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL timezone = 'UTC';

WITH app_tables(name) AS (
  VALUES ('garages'), ('garage_members'), ('profiles'), ('vehicles'),
         ('maintenance_items'), ('ideas'), ('vehicle_documents'),
         ('vehicle_document_reviews'), ('maintenance_item_documents')
),
relations AS (
  SELECT n.nspname AS schema_name, c.relname AS name, c.oid, c.relkind, c.relispartition,
         c.relrowsecurity, c.relforcerowsecurity, c.relowner::regrole::text AS owner, c.relacl,
         row_security_active(c.oid) AS rls_active_for_editor
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE (n.nspname = 'public' AND c.relname IN (SELECT name FROM app_tables))
     OR (n.nspname = 'storage' AND c.relname IN ('buckets', 'objects'))
),
constraints AS (
  SELECT r.schema_name, r.name AS relation, c.conname AS name, c.contype AS kind,
         c.convalidated AS validated, pg_get_constraintdef(c.oid) AS definition
  FROM relations r JOIN pg_constraint c ON c.conrelid = r.oid
),
performer AS (
  SELECT * FROM constraints WHERE schema_name = 'public' AND relation = 'maintenance_items'
    AND name IN ('maintenance_items_performer_consistency', 'maintenance_items_service_performer_consistency')
),
required_constraints(relation, name, kind) AS (
  VALUES ('maintenance_items','maintenance_items_pkey','p'),
         ('maintenance_items','maintenance_items_vehicle_garage_id_fkey','f'),
         ('maintenance_items','maintenance_items_id_vehicle_id_key','u'),
         ('maintenance_items','maintenance_items_service_mileage_nonnegative','c'),
         ('vehicle_documents','vehicle_documents_vehicle_garage_id_fkey','f'),
         ('vehicle_documents','vehicle_documents_id_vehicle_id_key','u'),
         ('vehicle_document_reviews','vehicle_document_reviews_pkey','p'),
         ('vehicle_document_reviews','vehicle_document_reviews_document_id_fkey','f'),
         ('vehicle_document_reviews','vehicle_document_reviews_document_type_check','c'),
         ('maintenance_item_documents','maintenance_item_documents_pkey','p'),
         ('maintenance_item_documents','maintenance_item_documents_document_vehicle_fkey','f'),
         ('maintenance_item_documents','maintenance_item_documents_maintenance_vehicle_fkey','f')
),
missing_constraints AS (
  SELECT e.* FROM required_constraints e WHERE NOT EXISTS (
    SELECT 1 FROM constraints c WHERE c.schema_name = 'public' AND c.relation = e.relation
      AND c.name = e.name AND c.kind::text = e.kind AND c.validated
  )
),
policies AS (
  SELECT p.* FROM pg_policies p JOIN relations r ON r.schema_name = p.schemaname AND r.name = p.tablename
),
expected_policies(schema_name, relation, name, command, role_name) AS (
  VALUES ('public','maintenance_items','mi_select_if_member','SELECT','public'),
         ('public','maintenance_items','mi_insert_if_member','INSERT','public'),
         ('public','maintenance_items','mi_update_if_member','UPDATE','public'),
         ('public','maintenance_items','mi_delete_if_owner','DELETE','public'),
         ('public','vehicle_documents','vehicle_documents_select_if_member','SELECT','authenticated'),
         ('public','vehicle_documents','vehicle_documents_insert_if_member','INSERT','authenticated'),
         ('public','vehicle_documents','vehicle_documents_delete_if_uploader_or_owner','DELETE','authenticated'),
         ('public','vehicle_document_reviews','vehicle_document_reviews_select_if_member','SELECT','authenticated'),
         ('public','vehicle_document_reviews','vehicle_document_reviews_insert_if_member','INSERT','authenticated'),
         ('public','vehicle_document_reviews','vehicle_document_reviews_update_if_member','UPDATE','authenticated'),
         ('public','maintenance_item_documents','maintenance_item_documents_select_if_member','SELECT','authenticated'),
         ('public','maintenance_item_documents','maintenance_item_documents_insert_if_member','INSERT','authenticated'),
         ('public','maintenance_item_documents','maintenance_item_documents_delete_if_member','DELETE','authenticated'),
         ('storage','objects','vehicle_documents_storage_insert','INSERT','authenticated'),
         ('storage','objects','vehicle_documents_storage_select','SELECT','authenticated'),
         ('storage','objects','vehicle_documents_storage_delete','DELETE','authenticated')
),
policy_drift AS (
  SELECT coalesce(e.schema_name, p.schemaname::text) AS schema_name,
         coalesce(e.relation, p.tablename::text) AS relation,
         coalesce(e.name, p.policyname::text) AS name
  FROM expected_policies e FULL JOIN (
    SELECT * FROM policies WHERE
      (schemaname = 'public' AND tablename IN ('maintenance_items','vehicle_documents','vehicle_document_reviews','maintenance_item_documents'))
      OR (schemaname = 'storage' AND tablename = 'objects' AND starts_with(policyname::text,'vehicle_documents_storage_'))
  ) p ON (e.schema_name,e.relation,e.name) = (p.schemaname::text,p.tablename::text,p.policyname::text)
  WHERE e.name IS NULL OR p.policyname IS NULL OR p.cmd <> e.command
     OR p.roles <> ARRAY[e.role_name]::name[] OR p.permissive <> 'PERMISSIVE'
),
privileges AS (
  SELECT r.name, has_table_privilege('authenticated',r.oid,'SELECT') AS sel,
         has_table_privilege('authenticated',r.oid,'INSERT') AS ins,
         has_any_column_privilege('authenticated',r.oid,'UPDATE') AS upd,
         has_table_privilege('authenticated',r.oid,'DELETE') AS del,
         has_table_privilege('authenticated',r.oid,'UPDATE') AS table_upd
  FROM relations r WHERE r.schema_name = 'public'
    AND r.name IN ('maintenance_items','vehicle_documents','vehicle_document_reviews','maintenance_item_documents')
),
columns AS (
  SELECT p.* FROM information_schema.columns p JOIN relations r
  ON r.schema_name = p.table_schema AND r.name = p.table_name
),
triggers AS (
  SELECT r.schema_name, r.name AS relation, t.tgname AS name, t.tgenabled AS enabled, pg_get_triggerdef(t.oid) AS definition
  FROM relations r JOIN pg_trigger t ON t.tgrelid = r.oid WHERE NOT t.tgisinternal
),
rpc AS (
  SELECT p.*, pg_get_function_identity_arguments(p.oid) AS args,
         pg_get_function_result(p.oid) AS result,
         encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') AS body_sha256
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname = 'create_completed_maintenance_from_invoice'
),
data_hashes AS (
  SELECT 'public.garages' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM public.garages t
  UNION ALL SELECT 'public.garage_members' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.garage_id, t.user_id),''),'UTF8')),'hex') AS sha256 FROM public.garage_members t
  UNION ALL SELECT 'public.profiles' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM public.profiles t
  UNION ALL SELECT 'public.vehicles' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM public.vehicles t
  UNION ALL SELECT 'public.maintenance_items' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM public.maintenance_items t
  UNION ALL SELECT 'public.ideas' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM public.ideas t
  UNION ALL SELECT 'public.vehicle_documents' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM public.vehicle_documents t
  UNION ALL SELECT 'public.vehicle_document_reviews' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.document_id),''),'UTF8')),'hex') AS sha256 FROM public.vehicle_document_reviews t
  UNION ALL SELECT 'public.maintenance_item_documents' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.document_id, t.maintenance_item_id),''),'UTF8')),'hex') AS sha256 FROM public.maintenance_item_documents t
  UNION ALL SELECT 'storage.buckets' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM storage.buckets t WHERE id = 'vehicle-documents'
  UNION ALL SELECT 'storage.objects' AS relation, count(*) AS row_count,
    encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex'),
      '' ORDER BY t.id),''),'UTF8')),'hex') AS sha256 FROM storage.objects t WHERE bucket_id = 'vehicle-documents'
),
checks AS (
  SELECT
    (SELECT count(*) = 11 AND bool_and(relkind = 'r' AND NOT relispartition AND NOT rls_active_for_editor
      AND (schema_name <> 'public' OR (relrowsecurity AND NOT relforcerowsecurity))
      AND (name <> 'objects' OR relrowsecurity)) FROM relations) AS relations_ok,
    NOT EXISTS (SELECT 1 FROM missing_constraints) AS constraints_present,
    (SELECT count(*) = 1 AND bool_and(kind = 'c' AND validated AND
      definition = $check$CHECK ((((service_provider IS NULL) OR (btrim(service_provider) <> ''::text)) AND ((NOT self_performed) OR (service_provider IS NULL))))$check$)
      FROM performer) AS performer_ok,
    EXISTS (SELECT 1 FROM columns WHERE table_schema = 'public' AND table_name = 'maintenance_items'
      AND column_name = 'service_cost' AND data_type = 'numeric' AND numeric_precision = 12
      AND numeric_scale = 2 AND is_nullable = 'YES' AND column_default IS NULL
      AND is_generated = 'NEVER' AND is_identity = 'NO') AND
    EXISTS (SELECT 1 FROM constraints WHERE schema_name = 'public' AND relation = 'maintenance_items'
      AND name = 'maintenance_items_service_cost_range_check' AND kind = 'c' AND validated
      AND lower(regexp_replace(replace(definition, '::numeric', ''), '[[:space:]()]', '', 'g'))
        ~ '^checkservice_costisnullorservice_cost>=0([.]0+)?andservice_cost<=9999999999[.]99$') AS service_cost_ok,
    NOT EXISTS (SELECT 1 FROM policy_drift) AS expected_policy_headers,
    (SELECT count(*) = 4 AND bool_and(sel AND ins
      AND upd = (name IN ('maintenance_items','vehicle_document_reviews'))
      AND table_upd = upd AND del = (name <> 'vehicle_document_reviews')) FROM privileges) AS lock_grants_ok,
    (SELECT count(*) = 2 FROM triggers WHERE schema_name = 'public' AND enabled IN ('O','A')
      AND (relation,name) IN (('vehicle_document_reviews','vehicle_document_reviews_stamp_review'),
        ('maintenance_item_documents','maintenance_item_documents_stamp_insert'))) AS stamp_triggers_present,
    EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'vehicle-documents' AND public IS FALSE) AS bucket_private,
    current_setting('default_transaction_isolation') = 'read committed' AS editor_default_read_committed
),
catalog AS (
  SELECT jsonb_build_object(
    'relations', (SELECT jsonb_agg(to_jsonb(r) - 'oid' ORDER BY schema_name, name) FROM relations r),
    'columns', (SELECT jsonb_agg(to_jsonb(c) ORDER BY table_schema, table_name, ordinal_position) FROM columns c),
    'constraints', (SELECT jsonb_agg(to_jsonb(c) ORDER BY schema_name, relation, name) FROM constraints c),
    'indexes', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.schemaname, i.tablename, i.indexname)
      FROM pg_indexes i JOIN relations r ON (i.schemaname,i.tablename) = (r.schema_name,r.name)),
    'grants', (SELECT jsonb_agg(to_jsonb(g) ORDER BY to_jsonb(g))
      FROM information_schema.column_privileges g JOIN relations r ON (g.table_schema,g.table_name) = (r.schema_name,r.name)),
    'default_acl', (SELECT jsonb_agg(to_jsonb(a) ORDER BY to_jsonb(a)) FROM pg_default_acl a),
    'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY schemaname,tablename,policyname) FROM policies p),
    'triggers', (SELECT jsonb_agg(to_jsonb(t) ORDER BY schema_name,relation,name) FROM triggers t),
    'existing_public_functions', (SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,
      encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex'),
      p.proacl,p.proowner::regrole::text) ORDER BY p.oid::regprocedure::text)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f','p','w')
        AND p.proname <> 'create_completed_maintenance_from_invoice')
  ) AS snapshot
)
SELECT (SELECT count(*) = 0 FROM rpc) AS rpc_absent,
       to_jsonb(checks) AS prerequisite_checks,
       (SELECT jsonb_agg(to_jsonb(p)) FROM performer p) AS performer_constraint,
       (SELECT jsonb_agg(to_jsonb(c)) FROM missing_constraints c) AS missing_constraints,
       (SELECT jsonb_agg(to_jsonb(p)) FROM policy_drift p) AS policy_drift,
       (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.name) FROM privileges p) AS authenticated_table_privileges,
       (SELECT jsonb_agg(to_jsonb(d) ORDER BY relation) FROM data_hashes d) AS record_fingerprints,
       encode(sha256(convert_to(c.snapshot::text,'UTF8')),'hex') AS existing_catalog_sha256,
       c.snapshot AS existing_catalog
FROM checks CROSS JOIN catalog c;
COMMIT;
