# Vehicle mileage history

**Database migration validated locally and in production.** See the [exact migration](../../supabase/migrations/20261228000000_vehicle_odometer_readings.sql) and [validation results and rollback guide](../releases/vehicle-mileage-history/README.md). Mileage history is approved for release.

## What the driver sees

Put a single compact row beneath the vehicle name on Overview. Keep urgent work visible on a phone.

> **Last recorded · 42,180 mi**<br>
> May 8, 2026 · Service<br>
> **Add reading** · View readings

This fictitious example states what was observed and when. Never advance the number with elapsed time. If there is no reading, show **No mileage recorded** and **Add reading**. If a read fails, show **Mileage unavailable** and Retry. A future estimate belongs beside its assumptions and calculation date, outside recorded history.

- **Add reading** opens a small form with an empty whole-mile field, numeric keyboard, optional notes and a visible date defaulting to local today. Allow backdating. Show the vehicle and nearby readings before **Save reading**. Cancel makes no change. Preserve the draft on errors and return focus to the initiating control.
- **View readings** opens compact, newest-first rows within the vehicle page. Keep the three existing tabs. Show date, miles and source. Expand for associated services, conflicts and actions. Use the existing header menu, accessible labels, keyboard behavior and theme tokens. Preserve other forms when opening or closing the list.
- **Correct a reading** shows the previous and proposed values and the effect on the latest reading. Confirm before saving. For a service source, reveal that service in History and use its existing edit form. Never change every source in a group together. Show every linked source when a reading has several.
- **Delete reading** belongs in the individual independent source menu for owners only. Name the vehicle, date, miles and source in the confirmation. Explain any resulting change to the latest display. Cancellation sends no request. Never delete a whole group, service or document from this action.

## Read model

The [generated types](../../lib/database.types.ts) show no odometer field on vehicles. The [service mileage migration](../../supabase/migrations/20260815000000_maintenance_service_mileage.sql) permits a nonnegative integer or null. The [vehicle page](../../app/vehicle/[id]/page.tsx) already loads maintenance for one garage and vehicle. Reopening clears completion but retains mileage. Reviewed invoice mileage can be a proposal even when no service took place.

Use two inputs to one pure TypeScript function. Keep the source IDs and source kind with every result.

1. Independent observations entered by a person.
2. Existing maintenance with both a completion timestamp and non-null service mileage. Preserve zero. Derive the day once with `completedAtToLocalDateInput(completed_at)` from [the shared helpers](../../lib/maintenanceDates.ts), just as the service editor and History do. Carry the resulting calendar string unchanged through grouping and use `formatDateOnly` for display. Never slice a UTC timestamp for the local date, parse a date-only string as a local instant or cast a timestamp to a date in the database session zone.

The application and [invoice RPC](../../supabase/migrations/20261219000000_create_completed_maintenance_from_invoice.sql) encode calendar-day completions at noon UTC. Older timestamps can be real instants. The existing local display can differ by viewer near midnight or at UTC+12 through UTC+14 even for noon UTC. Reusing History prevents an additional shift in mileage history. A guaranteed original service day across all time zones would require a separately approved change to completion semantics. Do not reinterpret legacy timestamps or invent an original zone.

Do not count invoice suggestions, saved reviews, future targets, open maintenance or creation timestamps. Do not copy service rows, run a backfill, maintain a vehicle mileage cache or synchronize through triggers. Editing, reopening or deleting a service changes only its contribution. Recompute after successful writes, including invoice creation. A service-derived reading disappears if its last supporting service disappears. An independent observation survives.

### Picking the latest reading

| Situation | Recommended behavior |
| --- | --- |
| Older entry supplied today | Place by observation day. Compare with readings on either side. Never sort by insertion time or choose the largest lifetime value. |
| Same day and value | Group into one displayed reading with all sources. Offer the existing match before inserting. Multiple legitimate services remain separate. |
| Same value on different days | Keep both. A parked vehicle can have unchanged mileage. |
| Different values on one day | Keep distinct readings. A date cannot establish their order. Show both and flag the day for review. Never break the tie by UUID or choose the highest automatically. |
| Lower reading after a higher one | Check all values on both neighboring days even on backdated entry. Warn if below a prior value or above a later one. Require acknowledgment before saving, allow a genuine observation and flag the discontinuity. Never silently rewrite a neighbor. |
| Replacement, rollover or changed units | Retain the displayed readings and flag the break. Do not add an assumed offset or calculate distance across it. A later design can record a confirmed replacement event and separate odometer periods. |

Order groups by calendar day descending with stable secondary keys for presentation only. A unique latest day value is the last recorded reading. If that day has competing values, show **Readings need review** with the date and values instead of one winner. For a unique but decreasing value, show the raw reading with a warning. Withhold mileage calculations across unresolved conflicts. Treat a future-dated legacy service as needing review, never as the latest known value.

Refresh both sources before confirmation and exclude the old version when previewing a correction. Reset acknowledgment when the vehicle, date, miles or relevant neighboring evidence changes. Optional notes can explain a discontinuity. Apply the same warning to future service entry paths that introduce a decrease. Acknowledgment, duplicate warnings and delete confirmation are application responsibilities. Direct authorized writes and concurrent changes can bypass a preview. Recompute after saving and keep inconsistencies visible. There is no database monotonicity rule, acknowledgment log, offset or estimate.

## Proposed schema extension

One new table, `public.vehicle_odometer_readings`, holds independent observations in whole miles. One invoker trigger checks the global date bound and maintains audit fields on that table alone. No existing table, function, RLS policy or Storage policy changes.

| Column | Proposed contract |
| --- | --- |
| `id` | UUID primary key, generated once for each new draft and reused on retry. |
| `garage_id`, `vehicle_id` | Required UUIDs. The composite foreign key references `vehicles(id, garage_id)` in vehicle-first order. As with maintenance, deleting the parent vehicle cascades to its readings. Any future vehicle deletion UI must disclose that consequence. |
| `observed_on` | Required finite PostgreSQL date in years 0001–9999. Send an explicit calendar value. |
| `mileage` | Required integer from zero through 2,147,483,647. Reject signs, fractions, overflow and empty values before conversion. PostgreSQL checks the stored integer and cannot recover a fraction already rounded by a caller or cast. |
| `notes` | Optional text. Trim entries and send null for blank notes. A supplied value must contain a non-whitespace character. |
| `created_by`, `created_at` | Session user and database statement time on insert. Immutable to clients. |
| `updated_by`, `updated_at` | Initially the same actor and time. Only an actual correction changes them. Time advances by at least one microsecond per change for reliable version comparison. |

The existing [vehicle key](../../supabase/migrations/20260810000000_external_user_readiness.sql) prevents a mismatched garage and vehicle. Use the same scope on every request. Index history by garage, vehicle, descending day and UUID, with separate actor indexes for Auth cleanup. The UUID primary key prevents a second insert for a retry of the same draft. The history index is deliberately nonunique. Independent sources can share a date and mileage but carry different notes or attribution. Offer an existing match first and require deliberate confirmation to record another source. Two concurrent drafts with different UUIDs can both persist. Group matching evidence in presentation only.

### Local today and future dates

Use `getLocalDateInputValue()` at entry and again at submission. Reject later days before writing. The database cannot reliably infer the user's time zone. As in invoice creation, the trigger rejects anything later than the calendar day at UTC+14 at statement start. This allows a user already in the next day to enter today. It can accept a date still in another user's future. Flag such dates for review and exclude them from that viewer's latest calculation. The moving bound belongs in a write-time check, independent of the database session zone. No time zone field is required.

### Authorization and corrections

- Revoke broad defaults on the new objects. Give authenticated users row-filtered select and delete plus column-limited insert and update. The restrictive session policy requires a user ID and the explicit JSON boolean `false` for `is_anonymous`. Missing, null, anonymous and incorrectly typed claims fail closed, including the string `"false"`. The signed-out role has no access. No new privileged RPC.
- Current members, including owners, may read and add readings. Check session attribution on insert. Only a current member who created the reading or a current owner may correct it. Check both old and proposed rows. Only current owners may delete. Service edits retain existing maintenance permissions.
- Limit corrections to day, miles and notes. Ordinary clients cannot set audit fields or change identity or scope. A subsequent owner correction never transfers contributor rights. Removing a membership revokes access without changing attribution. Deleting an Auth account clears just the affected user references through `ON DELETE SET NULL`, consistent with document reviews. This exception does not restamp the record. Retain the timestamps. An orphaned reading is owner-correctable only.
- Filter corrections and deletions by garage, vehicle, reading UUID and the exact returned `updated_at` string, retaining microseconds. Require one matching returned row. Zero rows, lost access or stale data require refresh and renewed review. For uncertain inserts read back the stable ID and compare scope, author, date, miles and notes. Do not blindly upsert or infer success from matching miles alone.
- Corrections are in place. Only creation and last modification are retained. Deletion removes the independent source without a tombstone. No revision table is planned.

## Application boundaries and later extensions

Regenerate the public TypeScript types from an approved isolated local migration. Reuse the generated row, insert and update types. Define a display type with a discriminated manual or service source, ID, calendar day and miles. Keep merge, conflict detection and latest selection in one pure helper. Use [complete collection loading](../../lib/loadCollection.ts) for manual rows with deterministic ordering and the already-loaded maintenance snapshot for service rows. Publish an authoritative latest value only when both inputs are complete. Separate reads can race, so refresh on conflicting writes.

Keep the vehicle page responsible for orchestration. Add a small summary, reading form and paged list. Reuse the existing service-mileage parser, extracting it from the route when shared. Stable draft IDs, an in-flight submission guard and scoped returned-row checks should follow existing application patterns.

Later, a private odometer photo can propose a reading, date and unit for explicit human review. Keep uncertain fields unset. Review a same-vehicle source-document relationship and retention policy before storing photo provenance. A confirmed reading from a completed service should appear once even if its invoice is also reviewed.

For future reminders, use the confirmed service mileage plus an approved interval for that service. A digital sticker can show the resulting mileage target and optional due date. Compare the target only with a sufficiently recent, compatible observation. Show the observation date and request a fresh reading when stale. Never move the service baseline just because a newer observation arrives. Recompute when the underlying service or interval is corrected.

## Proposed sequence and verification

1. Review the proposed SQL, audit and deletion behavior, permission matrix and conflict examples.
2. Verify the migration checksum and proposed read-only checks. Preserve all nine historical migrations. No historical maintenance changes are needed.
3. After explicit local execution approval, use the unlinked replay worktree and verified loopback project. Capture the retained baseline. Apply only the approved migration, inspect grants and policies, regenerate types and compare the schema diff. Test with disposable local records and AI disabled.
4. Implement the read model and Overview, then manual entry and correction. Validate before requesting a production migration review. Verify the approved production schema before deploying dependent application code. Keep photos, assistants, estimates, reminders and stickers separate.
5. Roll back application code first if needed. The old app can ignore the additive table. Preserve saved readings and policies. Removing a populated table requires a separately reviewed recovery plan, backup and explicit approval.

### Local acceptance

- Check empty, zero, missing, future, maximum and invalid readings. Backdate across year, leap-day and daylight-saving boundaries. Compare service dates with History in multiple time zones.
- Exercise same-day matches and conflicts, unchanged readings on successive dates, out-of-order entry, a decreasing odometer and a replacement. Verify no invented estimate or automatic reset.
- Complete, correct, reopen, re-complete and delete disposable maintenance. Include shared invoices and several services at identical mileage. Verify provenance, latest selection and preservation of independent readings.
- Test owner, contributor, other member, removed member, anonymous and unrelated-garage access through the UI and direct requests. Attempt forged authors, scope changes, mismatched vehicle pairs and forbidden deletes. Confirm that canceled deletion leaves data intact and owner deletion removes one source only.
- Test double submit, lost responses, simultaneous identical inserts, competing corrections, partial retrieval and more than 1,000 observations. Verify draft retention, loading and retry states, narrow screens, all themes, keyboard navigation and focus restoration. Clean up only separately approved disposable fixtures and compare the retained baseline.
