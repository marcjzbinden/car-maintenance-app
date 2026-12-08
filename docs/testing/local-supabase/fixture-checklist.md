# Local Supabase synthetic fixture checklist

Use this checklist with the [isolated local startup procedure](../../../README.md#start-and-stop-the-local-environment). It covers the synthetic owner, member, and authorization checks verified in Phase 5. Use the local stack with AI disabled. Start from an empty fixture database when recreating the full dataset after a separately approved reset.

## Accounts and local credentials

| Account | Garage | Role |
| --- | --- | --- |
| `dg.owner.a@example.test` | Garage A | Owner |
| `dg.member.a@example.test` | Garage A | Member |
| `dg.owner.b@example.test` | Garage B | Owner |

Garage A and Garage B are labels for two independent garages. The app can display both as `My Garage`.

Generate a different synthetic password for each account and keep it in a private password manager labeled for the loopback environment. Sign into the [local app](http://127.0.0.1:3001/login) from separate browser profiles. Keep credentials, access tokens, and populated environment files out of Git, command history, and screenshots.

For an existing fixture with a lost password, verify the engine, project ID, loopback bindings, and synthetic email in [local Studio Auth](http://127.0.0.1:54323). Obtain the account's current Auth user ID. In a trusted private local process, use the Supabase Auth admin `updateUserById(userId, { password })` operation against `http://127.0.0.1:54321` and save the new password in the password manager. Use only the local service-role credential from the private CLI status output for this one administrative operation. Do not place that credential in a browser, a saved script, or an environment profile. This preserves the existing account ID and relationships. The app login page offers sign-in and signup.

## Recreate the dataset

1. Sign up Owner A and Owner B through the app. Verify each is provisioned with one profile, one garage, and an owner membership. Sign in again and verify the same garage is selected.
2. Create Member A through local Studio Auth before their first application sign-in. Use the synthetic email and a private generated password. Confirm the Auth account is usable locally and has no garage memberships.
3. Review the membership fixture transaction described below. Execute only the exact statement separately approved for the current local target and IDs.
4. Sign in as Member A. Confirm Garage A is selected on first and repeat sign-in, with two people on its roster and no third garage or duplicate profile or membership.
5. Create the vehicles and maintenance records through the app. Set open due dates relative to the test day so Garage A can show an overdue item and Garage B an upcoming one.

| Garage | Vehicle | Maintenance | Values |
| --- | --- | --- | --- |
| A | Test Wagon | Brake service | Open. Set the due date a few days in the past. |
| A | Test Wagon | Oil change | Completed November 5, 2026 at 42,120 mi. Provider is Example Auto. |
| A | Test Wagon | Wiper replacement | Completed November 22, 2026 at 42,500 mi. Mark it self-performed. |
| B | Test Sedan | Garage B tire rotation | Open. Set the due date within the next 30 days. |

6. As Owner A, upload the [synthetic Example Auto invoice](example-auto-brake-invoice.pdf) to Test Wagon as a repair invoice dated December 2, 2026. Open it and confirm authorized retrieval.
7. Create the first saved review with the authenticated REST request below. In the app, edit the recommendation to “Check rear brake wear at next scheduled service.” Link the saved repair invoice to **Brake service**. Verify linking alone leaves maintenance unchanged. Use **Apply invoice details** and select only the provider. Brake service stays open with Example Auto as the provider.

### Review procedure for the membership transaction

The transaction verified in Phase 5B inserted one `public.garage_members` row. On each fresh fixture run, obtain the new Garage A, Owner A, and Member A IDs from the verified local stack. Check the unlinked replay worktree, the Docker Desktop Linux engine, the exact database container `supabase_db_digital-glovebox-local`, and all four loopback bindings.

Prepare one transaction for separate review. Use a short lock timeout and lock `public.garage_members` in `SHARE ROW EXCLUSIVE` mode. Within the transaction, verify the nominated Owner A Auth ID and synthetic email, Garage A's ID and creator, and Owner A's existing `owner` membership. Verify Member A's nominated Auth ID and synthetic email and confirm Member A has no existing memberships. Abort if any check fails. Insert only `(garage_id, user_id, role)` with the fresh Garage A and Member A IDs and role `member`. Require exactly one inserted row before committing. Compare the membership inventory afterward and confirm the existing owner rows and other application data are unchanged.

Submit the exact resulting SQL and target for explicit approval before execution. This checklist is a review procedure. It does not serve as approval for SQL or a reset.

### Initial saved review with AI disabled

Use Owner A's ordinary authenticated session to send `POST http://127.0.0.1:54321/rest/v1/vehicle_document_reviews`. Set `apikey` to the local publishable or anon key, `Authorization` to the current Owner A bearer token, `Content-Type` to `application/json`, and `Prefer` to `return=representation`. Supply the headers privately in a trusted local client. Use the document ID for the newly uploaded invoice in Owner A's authenticated vehicle document request.

```json
{
  "document_id": "<fresh local invoice ID>",
  "document_type": "repair_invoice",
  "document_date": "2026-12-02",
  "mileage": 42600,
  "provider": "Example Auto",
  "total_cost": 245,
  "completed_work": ["Replaced front brake pads", "Inspected and cleaned front rotors"],
  "recommendations": ["Check rear brake wear at next service."]
}
```

Expect HTTP 201. Confirm the database stamps `reviewed_by` and `reviewed_at`, and confirm the app shows the review and $245.00 invoice total after reload. The application UI starts first reviews from an AI proposal. This ordinary authenticated request exercises the existing review policy while AI is disabled.

## Behavioral checks and verified results

| Actor or workflow | Verified outcome |
| --- | --- |
| Signed-out visitor | Protected routes redirect to sign-in. Anonymous requests cannot read Garage A data, change maintenance, retrieve a private original, or mint a signed URL. The analysis API returns HTTP 401. |
| Owner A | Create and edit open and completed maintenance. Historical dates, mileage, shop, and self-performed values survive reload. Reopening works. Overlapping submissions insert once, and two deliberate same-title submissions both succeed. |
| Owner A deletion | Canceling preserves maintenance. Confirming deletion removes a disposable item and its document links while preserving the invoice, review, and original file. A separate disposable invoice can be deleted with its metadata, review, and original. |
| Member A permitted actions | View the shared dashboard, maintenance, invoice, and saved review. Create, edit, complete, and reopen maintenance. Edit the review and link or unlink same-vehicle maintenance. Restore representative values after testing. |
| Member A restricted actions | Delete controls are hidden for maintenance and Owner A's document. Membership role controls are absent. Direct maintenance DELETE, metadata DELETE, and Storage removal affect zero rows. Role changes and removal are denied. |
| Cross-garage isolation | Owner B cannot access Garage A, and Member A cannot access Garage B. Test a direct vehicle URL, reads and writes through REST, and private original retrieval and signed URL creation. The unrelated analysis request returns HTTP 404. |
| Integrity and AI | Mismatched vehicle links are rejected. A final owner cannot be demoted or removed. For an authorized document, analysis returns the expected HTTP 503 with AI disabled. |

Use ordinary user sessions and a publishable or anon key for authorization checks. Inspect affected rows and verify persisted values with the owning account. An HTTP 200 with zero affected rows can represent a denied write. Use a disposable private PDF in the other garage for the Storage check, and remove disposable records through their owners' normal workflows.

## Expected retained dataset

Three synthetic Auth accounts and profiles, two garages, two owners and one non-owner member, Test Wagon and Test Sedan, four maintenance records, and one private Example Auto PDF with its saved review and Brake service link. No automatic seed is required.
