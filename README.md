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

Users can record an optional USD total when adding, completing, or editing completed maintenance. Completed cards display recorded costs, including $0.00. Reopening preserves the cost for the next completion, and invoice totals remain separate.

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
- Node.js 24.19.0 and npm for the development workflow
- Docker Desktop or a compatible local Docker engine for local Supabase

Use the version recorded in [`.node-version`](.node-version) in your local Node version manager or installer. Verify it with `node --version`. npm 11.17.0 was verified with this setup. The package manifest leaves runtime selection to the existing Vercel project settings.

The development launcher uses the existing local Supabase stack. The app and stack have separate startup commands.

## Development setup

### Windows

Use PowerShell from the normal checkout for the app. On first setup, install the locked dependencies with `npm ci` and copy `.env.glovebox.local.example` to `.env.glovebox.local` if the profile is missing. If PowerShell blocks `npm.ps1`, use `npm.cmd` with the same arguments. Follow [the local startup procedure](#start-and-stop-the-local-environment) before filling in the local publishable key.

### macOS

Use `npm ci` on first setup and `cp .env.glovebox.local.example .env.glovebox.local` if the profile is missing. Use an unlinked local stack, verify loopback-only host listeners, and fill in the local publishable key before launching. The Windows Docker Desktop procedure below is the verified stack setup for this project.

## Environment variables

For local development, use the ignored `.env.glovebox.local` profile:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:34321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
OPENAI_API_KEY=
```

Once the existing stack is safely running, use the repository Supabase CLI to run `supabase status` from the unlinked stack checkout in a private terminal. Enter only the **Publishable** key (or legacy **anon** key) in the local profile. The status output also contains secrets. Keep it out of shared logs, and keep secret and service-role keys out of browser variables.

The launcher explicitly sets the application variables before Next.js loads dotenv files, preserving the existing `.env.local`. Keep populated profiles and environment files out of Git. Vercel production uses its existing project settings.

## Running locally

From the normal development checkout, with the isolated Supabase stack already running:

```bash
npm run dev
```

Open [the local login page](http://127.0.0.1:3001/login) and check for **Local development**. Use the accounts and private credential procedure in the [synthetic fixture checklist](docs/testing/local-supabase/fixture-checklist.md). The launcher checks Auth readiness at `http://127.0.0.1:34321` before starting Next.js and exits if the local profile, key, or gateway fails validation. It has no database administration commands.

AI is off by default. To test it deliberately, stop Next.js with Ctrl+C, add a development `OPENAI_API_KEY` to the ignored `.env.glovebox.local` profile, and run `npm run dev -- --ai`. Use synthetic documents. The server-side analysis route sends authorized document content to OpenAI. To return to the AI-disabled workflow, stop Next.js and run `npm run dev`.

For deliberate hosted development, copy `.env.glovebox.hosted.example` to `.env.glovebox.hosted` if the profile is missing. Set `GLOVEBOX_EXPECTED_HOSTED_ORIGIN` and `NEXT_PUBLIC_SUPABASE_URL` to the exact approved HTTPS project origin without a trailing slash, and use that project's publishable key. Stop the local Next.js process and run `npm run dev:hosted`. Check for the **Hosted development — real data** banner before using the app. Prefer a non-production project. Hosted mode also requires `-- --ai` and a key in its own profile to enable AI.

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

The historical public schema snapshot is in `supabase/baseline/`, and generated types are in `lib/database.types.ts`. The first file in `supabase/migrations/` reconstructs that snapshot in a fresh, initialized local Supabase PostgreSQL 17 database. The six incremental migrations follow in timestamp order. All seven migrations were verified on a fresh local stack and again with an explicitly local reset. The generated public schema matched the checked-in types.

The stack uses Docker project ID `digital-glovebox-local`. The local ports are `34321` for API and Auth, `34322` for PostgreSQL, `34323` for Studio, and `34324` for mail capture. Seeding and optional analytics are disabled. Use an unlinked checkout with local-only configuration and synthetic test data.

### Start and stop the local environment

Open Docker Desktop and wait for its Linux engine to be ready. On Windows, verify the default port-binding behavior is **Localhost**. The dedicated `digital-glovebox-loopback` bridge alone did not restrict the Windows listeners. With the Docker Desktop setting in place, API, PostgreSQL, Studio, and mail capture were verified on both `127.0.0.1` and `::1`.

Use a dedicated PowerShell session. From the normal checkout, enter the existing detached, unlinked replay worktree and select the local engine.

```powershell
Set-Location -LiteralPath '..\digital-glovebox-local-replay'
Get-ChildItem Env: | Where-Object {
  $_.Name -match '^(SUPABASE_|NEXT_PUBLIC_SUPABASE_|OPENAI_|PG|POSTGRES_|DOCKER_)' -or
  $_.Name -in @('DATABASE_URL', 'DIRECT_URL', 'DB_URL')
} | ForEach-Object { Remove-Item -LiteralPath "Env:$($_.Name)" }
$env:DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine'
$engine = docker version --format '{{.Server.Os}}'
if ($LASTEXITCODE -ne 0 -or $engine -ne 'linux') { throw 'Local Docker Desktop Linux engine unavailable' }
docker ps --filter 'label=com.supabase.cli.project=digital-glovebox-local'
```

To resume the preserved stack without running migrations or seeds, start it with a temporary configuration that uses the same project ID and ports but contains no migration files. Run this in the verified replay shell. Startup output contains local credentials, so use a private terminal.

```powershell
$startupDir = Join-Path $env:TEMP ('glovebox-start-' + [Guid]::NewGuid().ToString('N'))
$config = Get-Content -Raw -LiteralPath 'supabase/config.toml'
$migrations = '(?m)(^\[db\.migrations\]\r?\n(?:#[^\r\n]*\r?\n)*enabled = )true\b'
$seedDisabled = '(?m)^\[db\.seed\]\r?\n(?:#[^\r\n]*\r?\n)*enabled = false'
$startupConfig = [regex]::Replace($config, $migrations, '${1}false')
if ($startupConfig -eq $config -or $config -notmatch $seedDisabled) { throw 'Migration and seed startup guard failed' }
New-Item -ItemType Directory -Path (Join-Path $startupDir 'supabase') | Out-Null
[IO.File]::WriteAllText((Join-Path $startupDir 'supabase/config.toml'), $startupConfig)
.\node_modules\.bin\supabase.cmd start --workdir $startupDir --network-id digital-glovebox-loopback --exclude logflare,vector
```

Check the Docker publications and actual Windows listeners, including when reusing a running stack.

```powershell
docker port supabase_kong_digital-glovebox-local
docker port supabase_db_digital-glovebox-local
docker port supabase_studio_digital-glovebox-local
docker port supabase_inbucket_digital-glovebox-local
Get-NetTCPConnection -State Listen -LocalPort 34321,34322,34323,34324 |
  Sort-Object LocalPort, LocalAddress |
  Select-Object LocalPort, LocalAddress
```

Require `127.0.0.1` and `::1` on all four ports. If any binding is missing or exposes a non-loopback address, stop the stack with the command below and investigate before starting the app. Once the bindings pass, run `npm run dev` from the normal checkout in a separate terminal and sign in with a synthetic account.

At the end of the day, stop Next.js with Ctrl+C in the app terminal. To stop Supabase, use the same replay worktree and verified Docker Desktop Linux engine.

```powershell
.\node_modules\.bin\supabase.cmd stop --project-id digital-glovebox-local
```

This preserves the database and Storage volumes. Omit `--no-backup` and keep the same project ID, ports, and Docker bridge on the next startup. To resume, open Docker Desktop, repeat the engine and listener checks, and start the app again.

### Keep the replay worktree synchronized

Keep the source checkout as the place to review configuration and migrations. Before any approved database operation, compare `supabase/config.toml` and the migration filenames and contents in the source checkout with those in `digital-glovebox-local-replay`. From the source checkout, `git diff --no-index -- supabase/migrations ../digital-glovebox-local-replay/supabase/migrations` shows the file differences. Use the same command with the two `supabase/config.toml` paths to compare configuration.

Copy only the explicitly reviewed new migration files and any approved local configuration changes to the matching paths in the replay worktree. Recheck the diff and keep the worktree unlinked. Keep the baseline and historical migrations unchanged. Leave environment profiles and Supabase project-link metadata in their original checkouts. Synchronizing files is separate from applying migrations, which requires approval. Retain the existing replay worktree and Docker volumes for local database operations.

Do not apply the baseline to the existing hosted database, which already contains the baseline schema. Historical production migrations were applied through the SQL Editor. Any future reconciliation of hosted CLI migration history requires separate review and approval.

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

The [service-cost and invoice assistance release guide](docs/releases/maintenance-service-cost/README.md) records the completed production migration, its validation, and the deployment checks.

## Returning to the project later

1. Read `README.md` and `AGENTS.md`. Use `git status` and recent commits to identify the branch and preserve any work in progress.
2. Verify the local Node version and run `npm ci` if dependencies have changed.
3. Follow [the local startup procedure](#start-and-stop-the-local-environment) and use the ignored local profile.
4. Verify synthetic sign-in, garage access, and the affected route. Run lint and a production build before release.
5. Obtain explicit approval before changing hosted Supabase, merging, pushing, or deploying.

## Vehicle documents and AI review

Originals are saved to private Supabase Storage. Authorized users open or download them using short-lived signed URLs. The server-side `POST /api/documents/analyze` route validates the user's session, reads the authorized file, and asks OpenAI for a structured proposal. Analysis supports PDF, JPEG, PNG, and WebP.

For a document without a saved review, choose **Enter details manually** or **Analyze**. Manual entry opens the same review form with the document type and document date filled only when already recorded. Users compare the form with the original, enter or correct details such as expiration date, mileage, provider, completed work, recommendations, and total, then select **Save review**. Both paths save the same structured review and support the existing invoice workflows. If another session saves a review first, the draft stays open and the saved review appears for comparison. Users can edit saved reviews. Re-analysis presents a separate proposal and preserves the saved review and open draft. Replacing unsaved edits requires confirmation.

Users can link a saved repair-invoice review to existing maintenance on the same vehicle and explicitly apply selected date, mileage, and provider fields during or after linking. AI output remains a proposal. Maintenance creation and synchronization always require a separate user action.

Mark done and Edit maintenance display a compact summary of a linked reviewed repair invoice. Select a source when several reviews are available. **Use invoice details** fills applicable date, mileage, provider, and cost fields in one action. Replacing existing or manually entered values requires one confirmation. The fields remain editable, and **Undo** restores the latest autofill while keeping later manual edits. For shared invoices, autofill leaves the cost as entered. The cost field offers a warning with an expandable list of other recorded maintenance costs, and the full total can be applied separately. Open maintenance stays open when edited. Document-side actions still allow users to link only or apply selected details.

**Create maintenance record** on a saved repair invoice opens the existing completed maintenance form. Review the editable suggestions and choose **Create maintenance & link**. An already-linked invoice offers **Create another maintenance record**, lists its existing links, and leaves the new service cost blank. A single database call saves the item and its original document link together. See the [invoice creation release guide](docs/releases/maintenance-from-invoice/README.md) for the production SQL checks, reviewed migration, and deployment procedure.

Invoice-assisted saves check the review revision and link before updating the selected maintenance fields. If autofill supplied the full invoice cost, saving also checks whether another maintenance record now shares that invoice. The checks and update use separate requests, so a review or link can still change between them. Maintenance updates check the original values of the fields they write. If a new link succeeds but the update fails, the link is kept and the form reports that the selected details were unsaved.

## Product roadmap

See [ROADMAP.md](ROADMAP.md) for the product vision, planned capabilities, and provisional priorities. [AGENTS.md](AGENTS.md) remains authoritative for development and security. Roadmap items require separate implementation and database approvals.

## Known project gaps

- iPhone and LAN testing need a separately reviewed access strategy
- No automated tests
- No centralized server-side authentication guard
