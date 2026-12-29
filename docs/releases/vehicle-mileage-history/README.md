# Vehicle mileage history · database review

**Production database and session checks passed.** The application baseline is `856554a`. The [design](../../design/vehicle-mileage-history.md) describes the product behavior. Local database validation passed on December 28, 2026. Manual testing confirmed discrepancy detection and recalculation after correcting a completed service.

## Production results

Marc confirmed all ten preflight checks and all eleven installation checks passed. The existing catalog and both data fingerprints matched before and after migration. All eight vehicles and 30 maintenance records were preserved. The new odometer table was initially empty, and the audit function checksum matched the approved body. A separate check found no effective `MAINTAIN` privilege for `anon`, `authenticated` or `service_role`.

The database step is complete. Do not rerun the migration. Marc verified an ordinary permanent user in production. Both the existing and refreshed sessions passed. The authenticated role, matching verified subject and explicit boolean `is_anonymous = false` were confirmed in both sessions. The refreshed session had a newer issuance time.

## Review package

| Stage | Canonical file | Purpose |
| --- | --- | --- |
| A | [preflight.sql](preflight.sql) | Read-only prerequisite checks and baseline |
| B | [20261228000000_vehicle_odometer_readings.sql](../../../supabase/migrations/20261228000000_vehicle_odometer_readings.sql) | Tenth migration, applied locally and in production |
| C | [post-migration.sql](post-migration.sql) | Read-only installation and preservation checks |

B has SHA-256 `21FAE580F6AD60A3BBD37FA2A98F3DE265207E8160DBB360CEBF876A718B7EA1` over the revised LF file. The unchanged stamp function body has LF SHA-256 `1fe4b55e6662f26ff5bf253bde37249ff1da7c3506b58677dc495f66b5023431` between the two `$stamp$` delimiters, including its leading and trailing newlines. Compare the actual file bytes at source and destination before any approved execution. Stop on a mismatch. Do not substitute an edited copy. No dependency on a hosted CLI migration ledger.

## Production checkpoint A · completed procedure

1. Choose a quiet window. In the Supabase dashboard verify the production project, open SQL Editor and select the `postgres` role. Open a new blank query.
2. Paste the complete contents of [preflight.sql](preflight.sql), including the read-only transaction and final `COMMIT;`. Run only A, with no partial selection. It reads the catalog and computes aggregate fingerprints. It does not consult a CLI migration ledger.
3. Save the entire single result row privately. Require all ten `prerequisite_checks` values, `baseline.editor_sees_all` and `names_available` to be true. Check that both `helper_hashes` match A's constants. Preserve `existing_catalog_sha256`, `vehicles_count_and_sha256` and `maintenance_count_and_sha256` in the baseline, including zero counts if applicable. Stop for any missing result, error, false or null check, or unexplained count.
4. Return the four result columns for review. Stop here even on success. Recheck A if writes or catalog changes may have occurred before an approved migration. Never compare production digests to local ones.

### Scope of the checks

Neither the migration nor the checks depend on a specific performer constraint name. Production uses `maintenance_items_service_performer_consistency` and the historical local migration uses `maintenance_items_performer_consistency`. The same-database catalog digest includes the actual name, validated state and definition. A and C do not independently certify that rule. The service mileage prerequisite checks its constraint name, kind and validation status, without comparing the expression.

Both checks normalize CRLF to LF only for function body comparisons. C applies the same rule to the stamp function. Keep the approved migration file byte-identical. Investigate any other mismatch without substituting a new expected hash.

After a separately approved B, use C immediately with the same role before any writes. Require every prerequisite and installation check, exact equality of the complete production baseline, and the [definition review](#definition-review). In particular, inspect all policy expressions, column defaults, index definitions, foreign key actions and the trigger's three update columns. The flags alone do not establish these details. C checks effective API table and column rights and direct ACL grant options. Its effective table tests do not explicitly cover inherited PostgreSQL 17 MAINTAIN privileges. The catalog digest covers the objects described below. Only vehicle and maintenance rows have data hashes. Neither check reads private files or proves other record sets unchanged.

### Session compatibility

On December 28, 2026, all three existing synthetic permanent users in isolated local Supabase had the authenticated role and an explicit boolean `false` claim at sign-in and after refresh. Local Auth verified the user for each session. Only the test sessions were signed out. This covers the local email sign-in path. Check any additional sign-in providers separately. A missing claim denies access until a conforming session is issued.

A and C check the JSON return type of `auth.jwt()` and the comparison against synthetic inputs. The editor's own claims are irrelevant. C also checks the installed session expression and reports effective column rights including inherited access. Require `jwt_json_ok`, `claim_comparison_ok` and, in C, `session_guard_ok`. Review the returned policy expression even if the automated check passes. Investigate any catalog formatting mismatch before accepting a result.

Before rollout, have an authorized tester verify each supported permanent-user sign-in method, including an existing session and a [refreshed session](https://supabase.com/docs/reference/javascript/auth-refreshsession). Use [getClaims](https://supabase.com/docs/reference/javascript/auth-getclaims) in a trusted client context. Record only pass or fail for a verified session, matching subject, authenticated role and top-level [is_anonymous](https://supabase.com/docs/guides/auth/jwt-fields) strictly equal to boolean false. Never log tokens, full claims or user IDs. A page reload may reuse an older token. Resolve pending saves and preserve drafts before signing out and back in. If a fresh or refreshed session still fails, pause rollout and investigate token issuance. Keep the restrictive policy unchanged. An incompatible session can block both mileage history and service writes that require mileage checks.

## Local validation results

The detached, unlinked replay checkout used the existing `digital-glovebox-local` PostgreSQL 17.6 and Storage volumes. Ports 34321–34324 were loopback-only on IPv4 and IPv6. The source and replay files matched the approved checksum. All preflight gates passed. Only B ran, advancing the ledger from nine versions to ten without a reset or seed. All post-migration flags passed. The existing catalog, vehicle and maintenance fingerprints matched exactly. The new table was empty. Review of the definitions confirmed the expected keys, checks, indexes, policies, trigger, grants and function hash.

Four disposable permanent Auth accounts used the local Data API across two garages and three temporary vehicles. Privileged local operations were limited to administration and verification. The following checks passed.

| Area | Observed result |
| --- | --- |
| Access | Owners and members could add and read. Only the contributor or owner could correct, and only the owner could delete. Removed members, unrelated owners and signed-out requests had no access. A mismatched vehicle and garage failed. |
| Session | Transaction-scoped tests under the authenticated role with active RLS allowed boolean false. Missing subject and missing, null, true, string false and numeric zero claims denied access. Each test rolled back. Anonymous sign-in stayed disabled. |
| Privileges | Effective rights matched the column lists below. No inherited access or grant options added rights. Audit writes, identity and scope changes, and direct trigger execution failed. |
| Inputs | Zero, maximum integer, null notes, historical dates, the UTC+14 day, duplicates under separate IDs, conflicts and decreases survived. Missing required inputs, negative, fractional and overflowing API mileage, blank notes, invalid and infinite dates and dates beyond the global bound failed. |
| Corrections | Owner and contributor no-ops preserved audit fields. Real corrections advanced the timestamp and retained the creator. Two sessions competed using the same exact timestamp with sub-millisecond precision. One update succeeded. Stale updates, stale deletion and a truncated timestamp matched zero rows. A refreshed retry succeeded. |
| Retry | Repeating the UUID returned a uniqueness conflict. A scoped read recovered the matching creator, day, zero mileage and null notes exactly once. Changed fields, a different creator, another vehicle and inaccessible or missing rows failed recovery. |
| Auth deletion | Membership removal revoked access without erasing attribution. Deleting disposable creators, editors and dual-role actors cleared only their references. Both original timestamps and all other values survived. Only the owner could correct an orphaned reading. |

Cleanup left zero readings. Pre-test and post-cleanup counts and hashes matched for all three users and profiles, two garages, three memberships, two vehicles, seven maintenance items, ideas, three documents, three reviews, three links, the private bucket and three Storage objects. All three file paths and contents matched the original aggregate digest.

Local type generation requires `gen types typescript --local --schema public --network-id digital-glovebox-loopback` in the isolated replay context. The default CLI network is absent. Only the new table and its relationship were added to the checked-in public types. Preserve the existing client metadata. Generated write types describe the schema, so application payloads must still select only granted columns.

Lint, the production build and both npm audits passed. User-local date checks, confirmation and warning behavior, large-history loading and UI recovery remain application tests. The database enforces the global date ceiling. Callers must include the exact version in correction and deletion filters and verify the returned row.

## Gates for any separately approved fresh trial

1. Verify the local engine, existing project, named volumes, loopback listeners, unlinked replay worktree, isolated configuration, nine predecessors and retained synthetic baseline. Follow the [local procedure](../../../README.md#start-and-stop-the-local-environment). Keep AI off. No reset, seed or replay of historical migrations. Guard against an automatic migration run during startup.
2. A and C assume the same privileged `postgres` editor and a quiet window. Both use read-only repeatable-read transactions. Save results privately. A requires all prerequisite flags, `baseline.editor_sees_all` and `names_available` true. A missing role or relation may raise an error. Stop on any error, false or null flag. Review any mismatch in helper definitions and ACLs before proceeding. Checks compare the membership and owner helpers against the historical migration with only CRLF normalized to LF.
3. B is additive and must be reviewed as a whole. It takes short DDL locks including foreign-key dependencies. Its lock timeout is five seconds. There is no backfill. A pre-existing object, failed permission check or timeout requires investigation. Never skip an error, force a retry or use a drop-and-recreate shortcut.
4. C is for the interval immediately after B, before any test writes. Require all prerequisite and installation flags true and the entire `baseline` identical to A. Compare counts and aggregate hashes for vehicles and maintenance. The catalog digest covers the six listed application tables, selected column metadata, grants, constraints, noninternal triggers and policies, plus Storage object policies. It excludes new objects and system-managed foreign-key triggers. It does not prove that every other database object or file stayed unchanged.
5. Inspect the returned definitions as well as the flags. The catalog checks for policies, constraints, indexes and trigger events include inventory or header checks, so a passing boolean alone is insufficient. Stop on differences. The expected definitions are the exact ones in B.
6. Behavioral validation requires separately approved disposable local data and ordinary authenticated sessions. Never use a privileged editor as evidence that RLS works. Verify retained records again after targeted cleanup. No schema or record changes on hosted Supabase are part of this review.

### Definition review

- Expect ten columns, no generated reading ID, no date default, and only the two actor and two timestamp defaults. Compare column grants and the two effective table grants against B. Verify no grant option, table-level insert or table-level update for the app. No direct execution of the stamp function by API roles.
- Expect one UUID primary key, one vehicle-first composite foreign key with cascade, two Auth references with set-null behavior and four validated checks. Verify date bounds, nonnegative mileage, nonblank supplied notes and audit order. Only the primary key is unique. Inspect the history index column order and both actor indexes.
- Expect the stamp trigger before insert and before updates naming day, miles or notes. Actor-only Auth cleanup must not fire it. The normalized function hash covers the global future-date check, immutable-field guard, no-op handling and audit stamping.
- Compare the restrictive session expression, member read, member insert with both actor checks, contributor-or-owner update on both row versions, and owner delete. All five policies target only `authenticated`. The restrictive ALL policy also governs new rows through its implicit check. Require a non-null user ID and JSON boolean `false` for `is_anonymous`. Missing, null, anonymous and incorrectly typed claims must fail closed.

## Behavioral test plan

Use disposable vehicles in two unrelated garages. In Garage A use owner A, contributor A and a distinct other member. In Garage B use owner B. Use existing synthetic memberships where possible. Additional account or membership setup, role changes and deletion of Auth accounts require separate approval and disposable identities. Never alter retained memberships or manual entries.

| Caller for Garage A | Read | Add | Correct | Delete |
| --- | --- | --- | --- | --- |
| Current owner A | Yes | Yes | Any independent reading | Yes |
| Current member A | Yes | Yes | Own independent readings only | No |
| Other current member A | Yes | Yes | Cannot correct contributor A’s reading | No |
| Removed contributor, owner B, signed-out user, anonymous Auth session | No | No | No | No |

- Test direct Data API access as well as future UI controls. Verify persisted state from an authorized account. A denied request may error or affect zero rows. Test reusing an ID against another vehicle, a mismatched garage/vehicle pair, changing IDs or scope even within the same garage, forging any audit field on insert or update, and attempting to invoke the trigger function directly.
- Verify zero, maximum integer, missing values, negative input, fractional input, overflow, null notes, whitespace-only notes, historical dates, infinity and dates beyond UTC+14. Test local midnight and a day valid in UTC+14 but still tomorrow for the current user. Record application-only validation separately.
- Independent IDs with identical readings and different notes remain separate sources. Test equal, conflicting and decreasing readings, including a backdated correction. The eventual UI must retain sources, require acknowledgment and suppress an ambiguous latest value.
- Check owner deletion with cancel, explicit confirmation and stale-version rejection in the future UI. A successful delete removes only the selected independent row. Verify that service edits, reopening and deletion change the derived result only. No operation should copy mileage into maintenance, reviews or Storage.
- Test more than 1,000 readings with stable pagination, failure/retry, draft preservation and mobile keyboard navigation in all themes during application testing. Compare dates with History across time zones.

### Required local security and recovery cases

1. **Session claims.** Use an ordinary authenticated member as the positive control. Under separate approval for a local transaction-scoped RLS test, keep the same member identity and role while varying the claim. Only JSON boolean `false` may pass the session gate. Test absent, null, `true`, string `"false"`, numeric zero and missing subject. Check select, insert, update and delete with otherwise authorized callers, including an owner for delete. Verify no denied mutation persisted. Keep anonymous sign-in disabled. Do not log or fabricate access tokens.
2. **Effective permissions.** Compare direct ACLs with C's effective privileges and inspect transitive role memberships, inherited grants and grant options. Expect authenticated select and delete subject to RLS, insert only on ID, garage, vehicle, day, mileage and notes, and update only on day, mileage and notes. Reject table-wide insert or update, inherited privilege escalation, audit writes and direct trigger execution. Check the signed-out and service roles have no effective rights on the new objects. Confirm via ordinary requests where applicable.
3. **Audit and no-op.** Capture all four audit fields on insert. Creator and editor must agree, as must timestamps. Have a different authorized owner submit exactly the same values, including null notes. Require all four fields unchanged. A real notes-only correction must advance the timestamp and record that owner without transferring creation or correction rights. Repeat the no-op as the original contributor.
4. **Exact-version concurrency.** Have two authorized sessions read the same row, including a timestamp with nonzero sub-millisecond digits. Retain the original `updated_at` string verbatim. Never round-trip it through JavaScript Date or a millisecond serializer. Filter by both scope IDs, UUID and that version. The first correction returns one row. A competing update and delete with the old version must return zero rows. Re-read, reconfirm and retry with the new exact version. Check a deliberately truncated version fails to match.
5. **Duplicate UUID recovery.** Simulate a lost successful response. Retry the original UUID and immutable submitted payload. On conflict, require an authorized read of that exact ID and scope and compare creator, calendar day, integer mileage including zero, and normalized notes including null. Report recovery only for one exact match. Test changed notes, different mileage, another creator, wrong scope and unavailable rows. Treat mismatches as unresolved and never overwrite or silently generate a replacement UUID. Confirm one persisted row.
6. **Auth account deletion.** Requires separate approval for disposable Auth identities. First remove membership only and verify contributor access ends while attribution remains. With a surviving owner, test deletion of an account referenced as creator only, editor only and both. Compare each reading before and after. Only the referencing actor columns may become null through foreign-key `SET NULL`. Require the row, UUID, scope, day, miles, notes, unaffected actor and exact original `created_at` and `updated_at` timestamps to survive. Verify no restamping, orphaned creator correction by an owner only, and no changes to unrelated readings. Never delete a retained account or the last owner.

## Rollback

Before commit, a failure leaves the transaction aborted. End that transaction and investigate before considering another attempt. After commit, an application rollback can use the prior release while leaving the additive table protected and intact. Pause new feature writes and preserve any data. If removal becomes necessary, obtain a separate reviewed rollback plan and backup, check dependencies and row counts, and require explicit approval. The removal scope would be the new table with its own trigger, constraints, indexes and policies, then the no-argument stamp function. Never cascade removal into unrelated objects, delete the migration from applied history, or reset a database to undo this change.
