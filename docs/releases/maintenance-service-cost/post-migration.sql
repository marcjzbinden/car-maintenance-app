-- C. Run immediately after the migration and before the application deployment.
-- Compare the aggregate and the existing catalog entries with the saved preflight result.
WITH relation AS (
  SELECT c.oid, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
         row_security_active(c.oid) AS row_security_active_for_editor,
         c.relkind = 'r' AND NOT c.relispartition AND NOT EXISTS (
           SELECT 1 FROM pg_inherits i WHERE c.oid IN (i.inhrelid, i.inhparent)
         ) AS standalone_table
  FROM pg_class c
  WHERE c.oid = 'public.maintenance_items'::regclass
),
columns AS (
  SELECT a.attnum AS position, a.attname::text AS name,
         format_type(a.atttypid, a.atttypmod) AS data_type, a.attnotnull AS not_null,
         pg_get_expr(d.adbin, d.adrelid) AS default_sql,
         a.attgenerated::text AS generated_kind, a.attidentity::text AS identity_kind
  FROM relation r
  JOIN pg_attribute a ON a.attrelid = r.oid
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attnum > 0 AND NOT a.attisdropped
),
constraints AS (
  SELECT c.conname::text AS name, c.contype::text AS kind, c.convalidated AS validated,
         pg_get_constraintdef(c.oid) AS definition
  FROM relation r
  JOIN pg_constraint c ON c.conrelid = r.oid
  WHERE c.contype <> 'n' -- Column nullability is already reported above.
),
policies AS (
  SELECT policyname::text AS name, cmd AS command, permissive, roles,
         qual AS using_expression, with_check AS with_check_expression
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'maintenance_items'
),
service_cost_column AS (
  SELECT data_type, numeric_precision, numeric_scale, is_nullable, column_default,
         is_identity, is_generated
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'maintenance_items' AND column_name = 'service_cost'
),
range_constraint AS (
  SELECT c.*,
         c.kind = 'c' AND c.validated AND lower(regexp_replace(
           replace(c.definition, '::numeric', ''), '[[:space:]()]', '', 'g'
         )) ~ '^checkservice_costisnullorservice_cost>=0([.]0+)?andservice_cost<=9999999999[.]99$'
           AS expected_expression
  FROM constraints c
  WHERE c.name = 'maintenance_items_service_cost_range_check'
),
fingerprint AS (
  SELECT count(*) AS maintenance_row_count,
         encode(sha256(convert_to(coalesce(string_agg(
           encode(sha256(convert_to(jsonb_build_array(
             m.id, m.garage_id, m.vehicle_id, m.title, m.due_date,
             m.completed_at AT TIME ZONE 'UTC', m.notes, m.created_by,
             m.created_at AT TIME ZONE 'UTC', m.service_mileage,
             m.service_provider, m.self_performed
           )::text, 'UTF8')), 'hex'),
           '' ORDER BY m.id
         ), ''), 'UTF8')), 'hex') AS existing_fields_sha256,
         count(*) FILTER (WHERE m.service_cost IS NULL) AS null_service_cost_count,
         count(*) FILTER (WHERE m.service_cost IS NOT NULL) AS nonnull_service_cost_count
  FROM public.maintenance_items m
)
SELECT coalesce((
         SELECT data_type = 'numeric' AND numeric_precision = 12 AND numeric_scale = 2
                AND is_nullable = 'YES' AND column_default IS NULL
                AND is_identity = 'NO' AND is_generated = 'NEVER'
         FROM service_cost_column
       ), false) AS service_cost_column_ok,
       coalesce((SELECT expected_expression FROM range_constraint), false) AS validated_range_constraint_ok,
       (SELECT to_jsonb(c) FROM service_cost_column c) AS service_cost_column,
       (SELECT to_jsonb(c) FROM range_constraint c) AS range_constraint,
       f.nonnull_service_cost_count = 0 AS all_existing_costs_are_null,
       r.standalone_table, r.rls_enabled, r.rls_forced, r.row_security_active_for_editor,
       f.*,
       (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.position) FROM columns c
        WHERE c.name <> 'service_cost') AS existing_columns,
       (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name) FROM constraints c
        WHERE c.name <> 'maintenance_items_service_cost_range_check') AS existing_constraints,
       (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.name) FROM policies p) AS policies
FROM relation r CROSS JOIN fingerprint f;
