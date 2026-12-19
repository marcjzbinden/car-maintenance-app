# Maintenance service cost and invoice assistance release

The production database migration has been applied and validated. The application release procedure follows below.

## Production validation record

Marc confirmed that the corrected read-only preflight passed, then manually applied the reviewed migration in the production Supabase SQL Editor. Post-migration validation passed all three checks for the column, the validated range constraint, and existing NULL costs. Both runs counted 29 maintenance records. After the migration, all 29 costs were NULL. Existing columns, constraints, and RLS policies matched the preflight.

The preflight and post-migration checks returned the same existing-fields SHA-256, `dc5f22e31ec17bdd01d5d1324308e43ef405eea6fa234c0148734320a4c927ed`. The reviewed migration file has SHA-256 `48F51BF542B7EF1FD58D6D89ED762075B0A02CE6EA276EEF96D41747FFD74C4B`.

The release includes two development-only lockfile updates for [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6). The shared `semver` entry moved from `6.3.1` to `6.3.2`, and the copy under `is-bun-module` moved from `7.7.3` to `7.8.6`. Both `npm audit` and `npm audit --omit=dev` reported zero vulnerabilities after the updates.

## Hosted SQL Editor

Supabase migration history for this project is managed through the hosted SQL Editor. The following procedure records the completed database release. Use the saved validation results for the application deployment. The review procedure calls for the same SQL Editor role and a quiet window to avoid ordinary maintenance edits changing the fingerprint.

Preflight requires exactly one validated performer `CHECK`. The [historical migration](../../../supabase/migrations/20260815120000_maintenance_performer.sql) uses `maintenance_items_performer_consistency`. Production uses `maintenance_items_service_performer_consistency`. Both enforce the same rule. A supplied provider must be nonempty after `btrim`, and self-performed work requires a NULL provider. Preflight compares the full `pg_get_constraintdef` output with the reviewed definition. Stop if neither name appears, both appear, or the type, validation status, or definition differs. Compare `existing_constraints` in A and C to verify the original name and definition are preserved.

1. Run [A. Read-only preflight](preflight.sql). Save the result privately. Require `expected_catalog_shape` and `service_cost_absent` to be true and the three `unexpected_*` lists to be empty. The table must be standalone, with RLS enabled and the SQL Editor role able to inspect all rows. Treat a query error, an empty result, an existing cost column, or unexpected schema as a stop condition.
2. Review the actual definitions returned by A. Expect the primary key on `id`, the unique key on `(id, vehicle_id)`, creator deletion to set `created_by` to NULL, and garage and vehicle/garage deletion to cascade. Expect nonnegative service mileage and the provider/self-performed consistency check. The four maintenance policies should allow garage members to read, insert, and update their garage's records, require the signed-in creator on insert, and restrict deletion to garage owners. Check the actual policy expressions against the [public baseline](../../../supabase/migrations/20260807000000_public_baseline.sql). The [external user readiness migration](../../../supabase/migrations/20260810000000_external_user_readiness.sql) defines the current vehicle/garage foreign key.
3. Run [B. Exact reviewed migration](../../../supabase/migrations/20261208010605_maintenance_service_cost.sql). It adds a nullable `numeric(12,2)` column and a validated range check. The migration takes a strong table lock while PostgreSQL validates the constraint. If it fails or times out, stop and inspect the result before retrying. PostgreSQL describes the lock and validation behavior in the [ALTER TABLE reference](https://www.postgresql.org/docs/17/sql-altertable.html).
4. Run [C. Read-only post-migration validation](post-migration.sql) immediately after B. Require `service_cost_column_ok`, `validated_range_constraint_ok`, and `all_existing_costs_are_null` to be true. The non-NULL count must be zero, and the NULL count must equal the total. Compare the existing column definitions, constraint definitions, policy expressions, RLS flags, row count, and existing-fields SHA-256 with A. Investigate any difference before deployment. Ordinary writes can change the aggregate. Both checks return a single summary row without exposing maintenance records.

Compare the results privately. A and C do not consult a CLI migration ledger. B was applied manually and must not be rerun for the application deployment. The seven earlier migration files, including the baseline, belong to the prior schema history.

## Application release

After Marc verifies A, B, and C and approves the Git release, review and stage the approved files on `feature/maintenance-service-cost`. Review the complete staged diff and run `git diff --cached --check`. Use this commit message.

```text
Add structured service costs and invoice-assisted maintenance
```

Run these commands only after the staged release has been reviewed and Marc has approved the Git release.

```powershell
git commit -m "Add structured service costs and invoice-assisted maintenance"
git fetch origin
git rev-list --left-right --count main...origin/main
git merge-base --is-ancestor origin/main feature/maintenance-service-cost
git status --short
```

Require two zeros from `git rev-list`, a successful ancestry check, and empty status output. Stop on divergence, a Git error, or a difference from the approved commit. Reconfirm the default Vercel build at the repository root and the absence of migration automation. Then run these commands in order, stopping on any failure.

```powershell
git switch main
git merge --ff-only feature/maintenance-service-cost
git push origin main
git fetch origin
git rev-list --left-right --count main...origin/main
git status --short --branch
```

Verify that Vercel marks the exact commit's production deployment Ready. Confirm a clean working tree and that local `main` matches `origin/main`.

## Production smoke tests

- Sign in and open the dashboard and a vehicle. Confirm the maintenance and private document sections load and the development indicator is absent.
- Check an older completed record with no recorded cost. On an authorized disposable record, verify blank, zero, and a positive amount through the maintenance form. Confirm the saved amount after reloading and verify an invalid amount is rejected.
- Open a linked reviewed invoice. Verify one-click autofill, a grouped confirmation for conflicts, Undo, and saving the final values. Use Cancel when testing a real record.
- Verify a shared invoice leaves service cost unchanged during autofill and the warning lists other linked maintenance costs. Check private document retrieval and the document-side link/selective apply flow. Use a disposable record for any writes.
- Check Vercel logs for database-shape errors. Confirm the deployment ran only the application build and that the manual migration is the only database change in this release.

Invoice evidence and maintenance updates use separate requests. A review or link can still change between the final check and write. A conflicting maintenance field update is detected, and a successful document link survives a later maintenance update failure.
