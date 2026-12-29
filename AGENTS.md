# AGENTS.md

## Project overview

Digital Glovebox is a Next.js App Router application for shared garages, vehicle maintenance, and private vehicle documents, backed by Supabase.

Core technologies:

- Next.js 16
- React 19
- TypeScript in strict mode
- Supabase Auth and Postgres
- Tailwind CSS 4, CSS Modules, and inline React styles on existing routes
- npm and `package-lock.json`

The application is garage-scoped. Users access vehicles, maintenance items, documents, members, and ideas through their garage membership. New users receive a garage and owner membership automatically.

Consult [ROADMAP.md](ROADMAP.md) for product context and provisional priorities. The guardrails in this file remain authoritative, and roadmap items require separate approval before implementation or database changes.

## Repository map

- `app/page.tsx`: authenticated garage dashboard
- `app/login/page.tsx`: password sign-in and sign-up
- `app/profile/page.tsx`: Auth metadata profile editing
- `app/members/page.tsx`: garage membership and role management
- `app/ideas/page.tsx`: garage-scoped idea tracker
- `app/vehicle/[id]/page.tsx`: vehicle maintenance and document workflows
- `app/api/documents/analyze/route.ts`: authenticated server-side OpenAI document analysis
- `components/documents/`: private uploads, document review, and invoice-to-maintenance linking
- `components/maintenance/`: maintenance cards and actions
- `components/ui/`: shared responsive UI and theme primitives
- `app/uiStyles.ts`: shared inline style primitives
- `app/globals.css`: Tailwind import and global styles
- `lib/supabaseClient.ts`: browser Supabase client
- `lib/garageSetup.ts`: authenticated garage setup and selection
- `lib/database.types.ts`: generated Supabase database types
- `supabase/baseline/` and `supabase/migrations/`: public schema snapshot and incremental migrations
- `public/`: static assets

The project currently has no middleware or automated test suite. Local migration replay and Windows loopback-only Supabase access are verified with Docker Desktop's Localhost default.

## Commands

Use npm because `package-lock.json` is authoritative. Use the local Node version in `.node-version`. npm 11.17.0 was verified with that version.

- Install: `npm ci`
- Develop against an already running local stack: `npm run dev`
- Explicit hosted development: `npm run dev:hosted`
- Lint: `npm run lint`
- Production build: `npm run build`
- Start production build: `npm run start`

Before completing a code change, run the narrowest relevant checks and normally run `npm run lint`. Run `npm run build` for changes affecting routing, rendering, configuration, types, or production behavior.

The lint baseline may already contain known failures. Do not silently fix unrelated warnings or errors; report baseline issues separately from issues introduced by the change.

## Environment and secrets

The browser client requires:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Document analysis requires the server-only `OPENAI_API_KEY`. Keep it out of browser code and `NEXT_PUBLIC_*` variables.

The development launcher reads ignored local and hosted profiles, supplies the app's environment to the Next.js child process, and defaults to local Supabase. AI requires an explicit `--ai` option and a development key. Keep the existing `.env.local` separate from these profiles.

Never print, commit, copy, or expose values from `.env.local` or other `.env*` files.

Never introduce a Supabase service-role key into browser code or any `NEXT_PUBLIC_*` variable. Administrative operations belong in a trusted server environment.

## Supabase safety

Client components call Supabase directly. The document analysis route validates the user's token and uses their authorization for document access. Treat Row Level Security, Storage policies, and reviewed database functions as the security boundary.

Tables currently referenced:

- `garage_members`
- `garages`
- `profiles`
- `vehicles`
- `maintenance_items`
- `ideas`
- `vehicle_documents`
- `vehicle_document_reviews`
- `maintenance_item_documents`
- `vehicle_odometer_readings` (validated locally and in production)

Key RPCs used by the application:

- `ensure_user_setup`
- `set_garage_member_role`
- `is_garage_owner`

Before changing queries or mutations:

1. Preserve garage scoping and vehicle scoping for vehicle-specific data.
2. Preserve authenticated-user ownership fields such as `created_by`.
3. Do not assume client-side checks provide authorization.
4. Verify that sensitive writes are protected by RLS or a security-reviewed RPC.
5. Avoid broad unscoped selects, updates, or deletes.
6. Do not invent schema fields, policies, triggers, or RPC behavior that are not documented or represented in migrations.
7. If a task depends on unknown database behavior, state the assumption and ask for the schema or Supabase migration source.

Any schema or RLS change should be represented by a reviewed migration rather than described only as a dashboard operation.

The seven migrations were verified on fresh local PostgreSQL 17 and on an explicitly local reset. The baseline is for reconstructing a fresh local database. Never apply it to the existing hosted database. Manage `digital-glovebox-local` from the unlinked replay worktree with the local Docker engine, verify actual port bindings, and preserve its named data volumes when stopping it. Follow the README procedure for synchronizing reviewed files. The app launcher has no database administration role.

Do not execute or propose executing schema changes, RLS or Storage policy changes, SQL, RPC changes, or destructive database operations without first explaining the change and receiving explicit user approval. Provide SQL separately for review before it is run.

## Current domain assumptions

- A user can have one or more `garage_members` rows.
- `ensure_user_setup` selects the earliest membership as the active garage and fills in missing setup as needed.
- Vehicles and ideas belong to a garage.
- Maintenance items belong to both a garage and a vehicle.
- Roles currently used by the UI are `owner` and `member`.
- Idea statuses currently used are `open`, `planned`, and `done`.
- A maintenance item is completed when `completed_at` is non-null.
- Completed records support historical service dates, service mileage, and a provider or self-performed work.
- Combine independent readings with completed service mileage using the History completion-day helper. Preserve zero and all matching sources. Never copy service readings into the odometer table, infer current mileage or select a winner on a conflicting latest day. Require complete scoped collections and check both neighboring days for decreases.
- Members may record independent readings. Only their contributor or an owner can correct them, and deletion requires an owner and explicit confirmation. Keep actor and timestamp fields database-managed. Match writes by garage, vehicle, ID and exact original `updated_at` string including microseconds. Require one returned row. Recover inserts only by stable UUID and exact authorized payload and contributor match.
- Only garage owners can delete maintenance after explicit confirmation. Check the returned row before reporting success. The existing cascade removes document links while preserving original documents, saved reviews, and Storage objects.
- Add Maintenance prevents overlapping submissions. Identical titles are valid for recurring work.
- An incomplete item is overdue before today and upcoming when due within 30 days.

Do not change these rules incidentally. If business behavior must change, make it explicit and keep all screens consistent.

## Documents and AI

- Keep originals in private Supabase Storage and use short-lived signed URLs for authorized access.
- Keep OpenAI requests server-side. Treat extraction as an editable proposal and require explicit human review and confirmation before persisting reviewed information.
- Preserve saved reviews and unsaved edits when re-analyzing a document. Present the result separately and require confirmation before replacing unsaved edits.
- Allow authorized members to attach general documents to open or completed maintenance on the same vehicle. Reuse the existing relationship from either direction. After an uncertain insert, verify the exact vehicle, document and maintenance IDs before reporting recovery. Retry a failed link without uploading the original again.
- Reserve invoice-specific creation and detail application for saved repair invoice reviews. Applying reviewed fields requires an explicit user action. Never create maintenance records or synchronize maintenance data automatically from AI output.

## Authentication and routing

Protected routes currently perform client-side authentication checks and redirect to `/login`.

When editing authentication:

- Preserve redirect behavior unless the task changes it.
- Avoid exposing protected data during loading.
- Keep sign-out behavior consistent.
- Remember that route guards improve UX but do not replace RLS.
- Do not add middleware or server-side auth architecture as an incidental refactor.

Page routes:

- `/login`
- `/`
- `/profile`
- `/members`
- `/ideas`
- `/vehicle/[id]`

The document analysis API is `POST /api/documents/analyze`.

## UI conventions

Show essential information first and reveal supporting details on demand. Keep the primary next action visible. Group secondary record actions in a consistent header overflow menu that works when the record is collapsed. Keep document editing in the header menu and relationship actions beside each linked record. Group closely related choices behind one action such as **Link maintenance**. Require explicit human confirmation for consequential changes. Preserve unfinished work and retry information across navigation, filtering and collapse.

The existing UI uses:

- System, Light, and Dark themes
- Responsive desktop and mobile layouts
- CSS Modules, shared theme tokens, and components from `components/ui/`
- Inline `CSSProperties` and primitives from `app/uiStyles.ts` on existing routes
- Rounded panels, inputs, and buttons
- Red/amber maintenance urgency states

For small changes, follow the existing visual language and reuse the shared components, theme tokens, and `app/uiStyles.ts` where appropriate.

Do not introduce a new component library, state library, form library, or styling system without explicit approval. Tailwind is installed, but converting existing inline styles to Tailwind should be treated as a deliberate migration.

When a pattern repeats across multiple pages, prefer a small typed reusable component or helper over another copied implementation, provided the task scope allows refactoring.

Maintain keyboard usability, visible focus behavior, semantic labels, and mobile layouts. Modals should include dialog semantics and focus handling.

## TypeScript and code quality

- Keep strict TypeScript enabled.
- Avoid introducing new `any` types when practical. Do not perform unrelated type cleanup solely to remove existing `any` usage.
- Prefer shared domain types or generated Supabase types over repeated casts.
- Keep route components focused; extract reusable business logic, hooks, or components when repetition becomes material.
- Do not suppress ESLint rules without a specific documented reason.
- Preserve the `@/*` path alias.
- Avoid unrelated formatting or broad cleanup.
- Do not edit generated files such as `next-env.d.ts` or `.next/**`.

## Data and date handling

Supabase date-only values are represented as `YYYY-MM-DD`; timestamps are ISO strings.

Be careful when parsing date-only values with JavaScript because timezone conversion can shift calendar dates. Use getStatus in lib/maintenanceDates.ts for the dashboard and vehicle view. Compare date-only due dates against the local calendar, including today through day 30 as upcoming.

Use lib/loadCollection.ts for vehicle collections and dashboard counts. Preserve authorization filters, deterministic unique ordering and exact counts on every page. Keep display limits separate from search, relationship counts and shared-invoice checks. Never treat an incomplete fetch as an empty collection. Invoice match feedback describes value equality only.

Avoid destructive mutations without confirmation in the UI. Deletes must remain scoped to the intended record and rely on RLS authorization.

## Testing expectations

There is no automated test suite yet.

The [local fixture checklist](docs/testing/local-supabase/fixture-checklist.md) records the verified owner, member, anonymous, and cross-garage checks. Use synthetic data and keep fixture passwords private. A membership fixture SQL statement requires separate approval for the exact statement and verified local target.

For changes:

- Exercise affected routes manually.
- Check unauthenticated redirects.
- Check loading, empty, success, and error states.
- Check garage isolation assumptions.
- For mutations, verify both the UI result and persisted Supabase result.
- Run lint and, when appropriate, a production build.

If adding tests, keep setup narrowly scoped and document the command in `README.md` and `package.json`.

## Change discipline

- Inspect `git status` before and after work.
- Preserve user changes and unrelated worktree modifications.
- Make the smallest coherent change that satisfies the request.
- Do not modify Supabase production data during repository validation.
- Do not deploy, change Vercel settings, or alter remote Supabase configuration unless explicitly requested.
- Do not regenerate the lockfile unless dependencies actually change.
- Clearly report files changed, checks run, known failures, and any database assumptions.

Do not commit, push, merge, or deploy changes unless explicitly requested. Local code changes and validation should normally happen before any Git or Vercel action.

## Documentation

Update `README.md` when changing:

- setup or required environment variables
- routes or user-visible features
- scripts or validation steps
- Supabase schema/RPC prerequisites
- deployment requirements
- important architectural conventions

Never place real credentials, project URLs intended to remain private, or user data in documentation.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
