-- A. Run in the hosted SQL Editor before the migration. Save the single result row.
-- This SELECT returns catalog information and an aggregate, with no maintenance rows.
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
expected_columns(name, data_type, not_null, default_sql) AS (
  VALUES
    ('id', 'uuid', true, 'gen_random_uuid()'),
    ('garage_id', 'uuid', true, NULL),
    ('vehicle_id', 'uuid', true, NULL),
    ('title', 'text', true, NULL),
    ('due_date', 'date', false, NULL),
    ('completed_at', 'timestamp with time zone', false, NULL),
    ('notes', 'text', false, NULL),
    ('created_by', 'uuid', false, NULL),
    ('created_at', 'timestamp with time zone', true, 'now()'),
    ('service_mileage', 'integer', false, NULL),
    ('service_provider', 'text', false, NULL),
    ('self_performed', 'boolean', true, 'false')
),
column_drift AS (
  SELECT coalesce(e.name, c.name) AS name
  FROM expected_columns e
  FULL JOIN columns c USING (name)
  WHERE e.name IS NULL OR c.name IS NULL
     OR (c.data_type, c.not_null, c.default_sql, c.generated_kind, c.identity_kind)
        IS DISTINCT FROM (e.data_type, e.not_null, e.default_sql, '', '')
),
expected_constraints(name, kind) AS (
  VALUES
    ('maintenance_items_pkey', 'p'),
    ('maintenance_items_created_by_fkey', 'f'),
    ('maintenance_items_garage_id_fkey', 'f'),
    ('maintenance_items_vehicle_garage_id_fkey', 'f'),
    ('maintenance_items_id_vehicle_id_key', 'u'),
    ('maintenance_items_service_mileage_nonnegative', 'c')
),
-- Count both known names before checking validity so a second, invalid check also fails.
performer_constraints AS (
  SELECT *
  FROM constraints
  WHERE name IN ('maintenance_items_performer_consistency',
                 'maintenance_items_service_performer_consistency')
),
constraint_drift AS (
  SELECT coalesce(e.name, c.name) AS name
  FROM expected_constraints e
  FULL JOIN (
    SELECT * FROM constraints WHERE name NOT IN (SELECT name FROM performer_constraints)
  ) c USING (name)
  WHERE e.name IS NULL OR c.name IS NULL OR c.kind <> e.kind OR NOT c.validated

  UNION ALL

  SELECT coalesce(string_agg(name, ', ' ORDER BY name), 'missing performer consistency check')
  FROM performer_constraints
  HAVING count(*) <> 1 OR count(*) FILTER (
    WHERE kind = 'c' AND validated
      AND definition = $check$CHECK ((((service_provider IS NULL) OR (btrim(service_provider) <> ''::text)) AND ((NOT self_performed) OR (service_provider IS NULL))))$check$
  ) <> 1
),
expected_policies(name, command) AS (
  VALUES ('mi_select_if_member', 'SELECT'), ('mi_insert_if_member', 'INSERT'),
         ('mi_update_if_member', 'UPDATE'), ('mi_delete_if_owner', 'DELETE')
),
policy_drift AS (
  SELECT coalesce(e.name, p.name) AS name
  FROM expected_policies e
  FULL JOIN policies p USING (name)
  WHERE e.name IS NULL OR p.name IS NULL OR p.command <> e.command
     OR p.permissive <> 'PERMISSIVE' OR p.roles <> ARRAY['public']::name[]
     OR (p.using_expression IS NULL) <> (p.command = 'INSERT')
     OR (p.with_check_expression IS NULL) <> (p.command IN ('SELECT', 'DELETE'))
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
         ), ''), 'UTF8')), 'hex') AS existing_fields_sha256
  FROM public.maintenance_items m
)
SELECT r.standalone_table AND r.rls_enabled AND NOT r.rls_forced
         AND NOT r.row_security_active_for_editor
         AND NOT EXISTS (SELECT 1 FROM column_drift)
         AND NOT EXISTS (SELECT 1 FROM constraint_drift)
         AND NOT EXISTS (SELECT 1 FROM policy_drift) AS expected_catalog_shape,
       NOT EXISTS (SELECT 1 FROM columns WHERE name = 'service_cost') AS service_cost_absent,
       r.standalone_table, r.rls_enabled, r.rls_forced, r.row_security_active_for_editor,
       f.*,
       ARRAY(SELECT name FROM column_drift ORDER BY name) AS unexpected_columns,
       ARRAY(SELECT name FROM constraint_drift ORDER BY name) AS unexpected_constraints,
       ARRAY(SELECT name FROM policy_drift ORDER BY name) AS unexpected_policies,
       (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.position) FROM columns c) AS existing_columns,
       (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name) FROM constraints c) AS existing_constraints,
       (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.name) FROM policies p) AS policies
FROM relation r CROSS JOIN fingerprint f;
