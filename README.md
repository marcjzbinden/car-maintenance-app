# Digital Glovebox

A responsive web app for households and other shared garages to track vehicles, maintenance, and private vehicle documents on desktop and mobile.

## Current features

| Route | Purpose |
|---|---|
| `/login` | Sign in or create an account with email and password |
| `/` | View the garage dashboard, maintenance alerts, and vehicles |
| `/vehicle/[id]` | Manage scheduled and historical maintenance, upload and review vehicle documents, and link reviewed invoices to maintenance |
| `/profile` | Update the signed-in user's display name |
| `/members` | View the garage roster and manage member roles where authorized |
| `/ideas` | Track garage-scoped ideas with `open`, `planned`, and `done` statuses |

Protected routes check authentication in the browser and redirect signed-out users to `/login`.

The authenticated account menu includes System, Light, and Dark theme preferences. The choice is stored only in the browser, and System follows the device color-scheme preference.

New users are provisioned with a garage and an owner membership automatically. Garages support multiple users with `owner` and `member` roles. The app opens the earliest membership returned by `ensure_user_setup`. Garage selection is currently automatic. Supabase policies restrict access to each garage's data to authorized users.

Maintenance records support historical completion dates, service mileage, and either a service provider or self-performed work. Owners can explicitly confirm deletion from a maintenance card's overflow menu. Deletion removes the maintenance record and its links, leaving the original vehicle documents and saved reviews available. The Add Maintenance form prevents overlapping submissions and allows recurring work with identical titles.

## Technology

- Next.js 16 with the App Router
- React 19
- TypeScript with strict mode
- Supabase Auth and Postgres
- Supabase JavaScript client
- CSS Modules, shared theme tokens and UI components, inline styles on some routes, and Tailwind CSS 4
- npm
- Vercel deployment

## Prerequisites

Install:

- Git
- Node.js and npm
- Access to the project's Supabase configuration

The repository does not currently pin a Node.js version. Use a currently supported Node.js version compatible with Next.js 16, and record the chosen version here if the project standardizes one.

Development currently requires an existing Supabase backend with the expected schema, policies, RPCs, and private document bucket. A reproducible local backend setup remains on the roadmap.

## Development setup

### Windows

In PowerShell:

```powershell
git clone <repository-url>
Set-Location car-maintenance-app
npm ci
Copy-Item .env.local.example .env.local
npm run dev
```

If PowerShell blocks `npm.ps1`, run:

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

Then close and reopen PowerShell before retrying the npm command.

### macOS

In Terminal:

```bash
git clone <repository-url>
cd car-maintenance-app
npm ci
cp .env.local.example .env.local
npm run dev
```

## Environment variables

Copy `.env.local.example` to `.env.local`, then supply the project-specific values:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
OPENAI_API_KEY=
```

Obtain the Supabase values from the project's Supabase configuration. `OPENAI_API_KEY` is used only by the server-side document-analysis route and must never be prefixed with `NEXT_PUBLIC_`. Never commit `.env.local` or expose a Supabase service-role key through a `NEXT_PUBLIC_*` variable.

## Running locally

Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Other commands:

```bash
npm run lint
npm run build
npm run start
npm audit
npm audit --omit=dev
```

`npm run start` requires a successful `npm run build` first.

The repository has no automated test suite yet. Run lint and the production build, then smoke-test affected workflows against a non-production backend.

## Supabase dependency and security

The browser communicates directly with Supabase for authentication and application data. Row Level Security, Storage policies, and reviewed database functions enforce authorization. Client-side checks control the interface. The server-side document analysis route also uses the signed-in user's Supabase credentials so the same policies govern document access.

The application uses `garages`, `garage_members`, `profiles`, `vehicles`, `maintenance_items`, `ideas`, `vehicle_documents`, `vehicle_document_reviews`, and `maintenance_item_documents`. The `ensure_user_setup` RPC resolves the active garage and repairs missing initial setup. Role management uses `set_garage_member_role`, and the vehicle page uses `is_garage_owner` to decide whether to offer owner actions.

The public schema snapshot is in `supabase/baseline/`, incremental migrations are in `supabase/migrations/`, and generated types are in `lib/database.types.ts`. The snapshot sits outside the migration directory, and the CLI config references an untracked `seed.sql`. The full clean-start sequence still needs to be documented and verified.

Before changing schema, SQL, RPCs, RLS policies, or production data, explain the proposed change and obtain explicit approval. Provide SQL separately for review before running it.

## Git workflow

The current workflow is to work directly on `main`.

Before starting work:

```bash
git status
git switch main
git pull
```

Make focused local changes, then review and validate them:

```bash
git status
git diff
npm run lint
npm run build
```

Commit and push intentionally after validation:

```bash
git add <files>
git commit -m "Describe the change"
git push origin main
```

Feature branches are optional and may be useful for larger or experimental work.

Do not commit, push, merge, or deploy unless that action is explicitly intended. Local implementation and validation should normally happen first.

## Vercel deployment

GitHub is connected to the existing Vercel `car-maintenance-app` project. Pushes to `main` currently trigger a production deployment.

The required Supabase variables and server-only `OPENAI_API_KEY` must be configured in the Vercel project's environment settings. Assign them to the appropriate Development, Preview, and Production environments when those environments are used.

The repository does not contain a tracked `vercel.json`; deployment behavior beyond the existing GitHub integration is controlled through the Vercel project settings.

Run `npm run build` locally before intentionally pushing a production change.

## Returning to the project later

1. Read `README.md` and `AGENTS.md`.
2. Run `git status`, switch to `main`, and run `git pull` before changing anything.
3. Review recent commits to recall the current state.
4. Confirm `.env.local` exists without displaying or sharing its values.
5. Check the Supabase project status before troubleshooting application code; Supabase may pause the project after prolonged inactivity.
6. Run `npm ci` if dependencies may have changed.
7. Start the app with `npm run dev`.
8. Verify sign-in, garage access, and the affected route.
9. Run lint and a production build before shipping.
10. Review Supabase and Vercel settings before any backend or deployment action.

## Vehicle documents and AI review

Originals are saved to private Supabase Storage. Authorized users open or download them using short-lived signed URLs. The server-side `POST /api/documents/analyze` route validates the user's session, reads the authorized file, and asks OpenAI for a structured proposal. Analysis supports PDF, JPEG, PNG, and WebP.

Users can compare the original with proposed fields such as expiration date, service date, mileage, provider, completed work, recommendations, and invoice total. Users can also enter a review manually. A review is editable and persists when the user explicitly saves it. Re-analysis preserves the saved review and any open draft, presenting the new result separately. Replacing unsaved edits with that proposal requires confirmation.

Users can link a saved repair-invoice review to existing maintenance on the same vehicle and explicitly apply selected date, mileage, and provider fields during or after linking. AI output remains a proposal. Maintenance creation and synchronization always require a separate user action.

## Development roadmap

- Make local Supabase reproducible with a verified snapshot and migration sequence, seed handling, generated types, and garage-isolation checks.
- Add optional structured service cost to maintenance records. Invoice totals are currently stored on document reviews.
- Improve field-by-field application of reviewed invoices to existing maintenance and support explicit creation of a completed record with its source invoice linked.
- Suggest possible maintenance matches with AI and require users to confirm each match.
- Add registration and inspection expiration reminders, vehicle odometer history, and mileage-based reminders.
- Make saved document reviews compact and collapsible.
- Evaluate authenticated document serving as an alternative to short-lived signed URLs.
- Improve analysis retry handling, durable processing status, and operational monitoring.

Any required database schema, SQL, Storage policy, RLS policy, or RPC changes must be designed and reviewed separately before implementation.

## Future registration and abuse protection

Before Digital Glovebox is opened to broader external use:

- Re-enable email confirmation. The signup flow should continue supporting both an immediate authenticated session and an email-confirmation flow.
- Treat email confirmation as identity verification, not complete abuse prevention; it does not stop arbitrary account creation by itself.
- Evaluate bot or CAPTCHA protection, signup rate limiting, reasonable account/garage/resource limits, and abuse monitoring.
- Consider a controlled beta using invite-only registration, invite codes, or an approved-email mechanism instead of unrestricted public signup.
- Avoid building a site-wide administration console unless actual usage demonstrates a need for one.
- Keep external-user onboarding simple while preserving complete isolation between unrelated garages.

This is future work and is not implemented yet.

## Known project gaps

- No pinned Node.js version
- No verified clean-start Supabase workflow
- No automated tests
- No centralized server-side authentication guard
