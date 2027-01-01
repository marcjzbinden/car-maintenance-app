# Digital Glovebox product roadmap

**Your vehicles. Your history. Your personal service advisor.**

Digital Glovebox is evolving from a maintenance tracker into an intelligent vehicle ownership assistant. It simplifies maintenance, preserves vehicle history, anticipates upcoming needs, and helps owners and drivers make informed decisions through natural conversation, intelligent capture, and proactive reminders.

Our north star is an assistant that helps people maintain their vehicles and reduces the work of maintaining the software itself. The current data and authorization architecture is the foundation for that work. Each capability adds a useful way to capture, use, or act on information the garage already keeps.

This is a living strategy and prioritized backlog. [README.md](README.md) describes current functionality, architecture, and development procedures. [AGENTS.md](AGENTS.md) governs development and security. Implementation, automation, and database changes require their own approvals. Phase numbers group capabilities and carry no delivery dates or commitments.

## Product principles

| Principle | Practical implication |
| --- | --- |
| Extend the current foundation | Build incrementally on shared garages, vehicle records, maintenance, and private documents. Preserve the value of existing data and workflows. |
| Make AI a primary interaction option | Develop conversation and intelligent capture alongside traditional forms and dashboards. Keep essential workflows usable without AI. |
| Keep people in control | Let AI prepare additions, updates, and deletions for explicit user authorization. |
| Capture once, use many times | Reuse a confirmed reading, invoice, or conversation across related workflows, preserving its source and avoiding duplicate records or charges. |
| Make the common case effortless and the complex case possible | Use confirmed information to fill the usual fields and surface extra decisions only when needed. |
| Remember vehicle context | Recall the relevant vehicle, modifications, preferences, and service history so users can build on what they have already entered. |
| Keep structured records authoritative | Persist confirmed facts and preferences in application records. Conversation can provide context and provenance. |
| Make reminders useful | Give the right recipient actionable information and control over timing, frequency, and channel. |
| Design for authorization | Apply the same authenticated garage and vehicle boundaries to forms, capture, and AI-assisted actions. |
| Deliver value incrementally | Release independently useful workflows and bring capabilities forward when they complete a valuable end-to-end experience. |
| Reduce administrative effort | Prioritize work by the time, repeated entry, and decisions it saves owners and drivers. |

## Conceptual target architecture

| Layer | Responsibilities |
| --- | --- |
| Interaction | Traditional forms and dashboards, intelligent photo and document capture, conversational AI, and eventual voice interaction. |
| Application and intelligence services | Document understanding, vehicle-specific context retrieval, maintenance history and recommendations, recurring service rules, reminder scheduling, and narrowly scoped record operations. |
| Authorization and confirmation | Authenticated user context, garage membership, vehicle scope, owner permissions, server-side validation, and database RLS. Require explicit approval of AI-proposed changes, surface duplicates, enforce data integrity, and retain source attribution and auditability where appropriate. |
| Persistent data | Existing garages, memberships, vehicles, maintenance, private documents, structured document reviews, and document-to-maintenance links. Future additions include mileage history, service preferences, structured expenses, vehicle profiles, driver assignments, and reminders. |

Traditional UI and AI-assisted workflows follow the same application rules and authorization boundaries. AI must never receive unrestricted database access, bypass RLS, or execute arbitrary SQL. The target layers describe responsibilities for future designs.

### One review workflow for conversation and forms

In a real-world trial, a driver used an external ChatGPT conversation to help submit a Jeep repair invoice and maintenance information through the existing Digital Glovebox interface. The useful part was carrying the document and the driver's explanation through to a reviewable service record. The trial used the existing UI. Digital Glovebox has no direct external assistant integration today.

Start with an assistant inside Digital Glovebox. A future external assistant could hand off a selected file and a structured proposal after the user authorizes a limited, revocable connection. Keep the same review and save operations for both entry points.

1. **Choose the context.** Identify the authenticated user and let them confirm the garage, vehicle and files. Ask when the vehicle or intended operation is ambiguous. Share only the context needed for this request. Exclude unrelated documents and conversation history.
2. **Transfer the original deliberately.** Preview the filename and destination. Require permission before transfer, check type and size, and reuse a private document when the user identifies a match. Otherwise use the existing private upload workflow. Treat file content as evidence, never as authorization. Keep credentials and durable file URLs out of prompts and logs.
3. **Propose specific actions.** Show the source, target, proposed fields, unknowns and changes to existing values. Distinguish completed work from recommendations. Offer a saved review, a link to existing work or creation of one completed service from a reviewed invoice. Applying details is a separate choice. A future mileage action should reuse the same dated observation workflow and flag service mileage already represented.
4. **Confirm and validate.** Show an editable preview in Digital Glovebox. Let the user approve a coherent group or omit actions. Require explicit confirmation before consequential writes. Recheck membership, owner permissions, vehicle scope, current revisions, existing links and shared costs at execution. Bind approval to the exact proposed changes and require renewed review if evidence or targets change. Keep RLS and private Storage policies authoritative.
5. **Report the outcome.** Reuse stable request identifiers and existing atomic operations where available. Check exact saved results after an uncertain response. If upload succeeds but linking fails, retain the file and retry only the link. Show what succeeded, what still needs attention and how to resume without duplicating records or charges.

The first external milestone should be an authenticated handoff into the existing review screen. Provider selection, delegated permissions, transfer and retention rules, revocation and any additional write access require separate review.

## Strategic capability phases

### Phase 1 — Digital glovebox foundation · implemented

- Multi-user garages, vehicle management, and open and completed maintenance, with historical service dates, service mileage, and provider or self-performed tracking.
- Private vehicle document storage, AI document analysis, human-reviewed structured information, and protected re-analysis.
- Document-to-maintenance linking and selective application of reviewed invoice details.
- Owner-only maintenance deletion and duplicate-submission protection.
- Responsive desktop and mobile interface with System, Light, and Dark themes.

### Phase 2 — Development foundation · implemented

- Dependency security remediation and a clean lint and production build baseline.
- Reproducible local Supabase initialization, repeatable replay of all seven migrations and local reset, and verified Windows network isolation.
- Safe local launcher, explicit hosted development selection, and opt-in local AI.
- Synthetic garages and fixtures, behavioral authorization tests for owners, members, anonymous users, and unrelated garages, and a standardized Node.js development version.

Automated regression testing, macOS validation where needed, and deliberate LAN and mobile development access remain future work.

### Phase 3 — Intelligent maintenance records · near term

- Implemented workflows include structured service costs, applying reviewed invoice details, creating completed maintenance from a reviewed invoice, and entering the first document review without AI.
- [Mileage history](docs/design/vehicle-mileage-history.md) is approved for release. Overview combines independent readings and completed services, groups matching sources, flags conflicts and supports corrections. The production migration passed validation. Service and warranty history improvements remain planned.
- Vehicle-specific recurring maintenance preferences, preferred parts and fluids, and mileage-based or time-based intervals.
- Intelligent preventive maintenance planning. Use AI to propose a plan from manufacturer schedules, the latest recorded mileage and its age, existing service history, and owner preferences. Show the basis for each proposal and require human approval before adding maintenance items.
- Digital service stickers that display the next service target.

### Optional vehicle profile photos · planned

Allow users to upload, replace or remove a vehicle photo. Keep profile images private, enforce garage authorization and store them separately from maintenance documents. Show responsive thumbnails on garage cards and a small photo beside the vehicle name in the detail header. Future AI-assisted identification could suggest vehicle details from a photo for human review before saving.

### Phase 4 — Intelligent capture · planned

- A universal camera capture entry point with automatic recognition of the information type.
- Recognition of odometer readings, inspection sticker expiration, license plates, registration state and visible expiration, and oil change stickers.
- Invoice and receipt understanding and capture of dashboard warning indicators.
- Proposed vehicle and maintenance updates, user-confirmed matching of documents to existing maintenance, and preserved sources. Ask users to resolve ambiguous or uncertain values.

### Phase 5 — Conversational AI assistant · planned

- Start inside Digital Glovebox with the [proposed shared review workflow](#one-review-workflow-for-conversation-and-forms). Keep the same tasks available through forms.
- Garage-aware conversations with vehicle-specific context and preferences, including search of service history and supporting documents.
- Conversational maintenance entry and vehicle updates, plus diagnostic discussions informed by recorded history.
- Multiple related actions from one request, presented for grouped confirmation.
- Persistent conversation history where useful, with recorded facts, user preferences, and AI inferences clearly identified.

### Phase 6 — Proactive vehicle ownership · planned

- Vehicle driver assignments, configurable reminder recipients, and email and push notifications.
- Inspection, registration, and warranty expiration reminders, plus mileage-based and time-based service reminders.
- Maintenance forecasts, requests for updated odometer readings, and garage health briefings.
- Road trip and track preparation and ownership cost reporting.

Mileage-based reminders use the latest known odometer observation and its age. Stale observations can prompt a request for a fresh reading. Describe mileage as continuously tracked only when a supported integration supplies continuous data.

### Phase 7 — Extended integrations · exploratory

- Authenticated handoff from external conversational assistants, potentially including ChatGPT, subject to supported capabilities and privacy review.
- Calendar integration.
- OBD-II diagnostic data imports and automatic mileage collection where supported.
- Exportable service history and ownership transfer records.

## First end-to-end AI milestone — intelligent oil change

In this fictitious example, the owner photographs the odometer after an oil change at **165,760 miles** and tells the assistant the service is complete.

1. Identify the vehicle within the authorized garage and extract the odometer reading. Ask for clarification if the vehicle or reading is uncertain.
2. Retrieve prior oil changes and established oil, filter, and interval preferences. Present prior service details and preferences as suggestions for confirmation. Keep unknown details unset until the owner supplies or confirms them.
3. Prepare a completed maintenance record with the confirmed service mileage and optional structured expenses if supplied. Show that reading in mileage history once. Propose a separate observation only for a distinct reading. Surface possible duplicates.
4. Use the owner’s confirmed **5,000-mile** interval to calculate the next service target. Present all proposed record changes together so the owner can review, correct, and confirm them.
5. Persist only the approved changes through authorized application operations. Display a digital service sticker showing the next oil change at **170,760 miles**. As reminder delivery becomes available, notify the appropriate driver as service approaches, using the latest available mileage and its age.

The **odometer observation** records a reading and when it was observed. The **completed service record** preserves what happened and when. The **recurring service rule** holds the confirmed interval and preferences. The **generated reminder** is a derived follow-up based on that rule, service history, and available observations.

## Human confirmation and AI authority

- Invoice analysis produces a proposal. A conversational request to record service prepares a reviewable action.
- AI must never silently create, update, delete, or overwrite records. A person can confirm a coherent group of related changes together. The application validates scope and permissions for every resulting operation.
- Ask for clarification when vehicle identity or extracted information is uncertain. Show possible duplicates for review before inserting or removing records.
- Confirmed structured service rules can drive deterministic reminder calculations. Any future configurable automation requires separate evaluation and approval.

## Provisional near-term priorities

This sequence is subject to product owner review. Each manual workflow should deliver value independently before conversational automation builds on it.

1. **Structured maintenance service costs · live in production.** Completed maintenance can record an optional USD cost. Invoice totals stay on the source review. Future allocation must make attribution explicit so the same total cannot silently become multiple service expenses.
2. **Invoice-to-maintenance detail application · live in production.** Maintenance forms fill editable fields in one action with Undo. Shared invoice costs require a separate choice. Document actions support selective application.
3. **Create completed maintenance directly from reviewed invoices · live in production.** Require an explicit action and keep the source invoice linked.
4. **Create the first document review manually · implemented.** Use the shared review form and invoice workflows without AI.
5. **Vehicle detail redesign · live in production.** Overview, History and Documents organize upcoming work, past services and supporting files on mobile and desktop.
6. **Vehicle odometer and mileage history · approved for release.** Show the last recorded reading, support corrections and flag conflicting observations. Keep forecasts separate.
7. **Recurring maintenance preferences.** Record vehicle-specific intervals, preferred parts, and fluids.
8. **Mileage-based reminders and digital service stickers.** Use approved rules and account for aging mileage observations.
9. **AI odometer photo capture.** Propose a reading for review, retaining its source.
10. **Conversational maintenance entry.** Present related record changes together for explicit confirmation.

### Vehicle detail redesign · live in production

Phase 1 introduced Overview, History and Documents tabs with shared maintenance and upload actions. Overview includes open work in urgency order, the three latest completed services and a shortcut to documents awaiting review.

Phase 2 introduced compact maintenance rows. Overview and History share expandable details and actions. History groups completed services by year. Completed rows offer direct access to a linked original or a chooser for multiple documents.

Phase 3 introduced the compact document library. Expand a filename to review or link a document. Type and review-status filters work with filename and saved-metadata search. Review forms prioritize relevant fields while retaining populated values.

Phase 4 introduced bidirectional attachments. Header menus group secondary actions. Open and completed maintenance accept new and existing vehicle documents, including unreviewed images. **Link maintenance** offers searchable maintenance selection and, for eligible reviewed invoices, completed record creation. Link recovery preserves uploaded files and verifies the intended relationship.

Phase 5 added paged history, complete library and maintenance selection searches, shared calendar-date urgency, consistent maintenance dialogs and invoice match feedback. All five phases passed manual acceptance. The [release documentation](README.md#large-collections-and-calendar-dates) describes memory use and the limits of concurrent reads.

The remaining work requires separate approval.

- **Maintenance history.** Add search, sorting, date-range filters and expense summaries. Distinguish missing costs from recorded zeroes and avoid counting an invoice total again alongside recorded service costs.
- **Final visual refinement.** Consider consistent on-demand dialogs for adding and editing records.
- **Future enhancements.** Explore optional custom tags and AI-assisted categorization. Neither should be required to upload, find or review a document.

Design for mobile first. Tabs should organize information without restricting workflows. Keep maintenance records distinct from their supporting documents. Use compact summaries with expandable details to reduce scrolling.

- **Overview** highlights maintenance that needs action and recent service history.
- **History** provides a dedicated, compact maintenance history with direct access to linked invoices.
- **Documents** provides a compact vehicle document library. Show review fields relevant to the document type and let users expand saved reviews.

Preserve these attachment workflows through future redesign work.

- **From open or completed maintenance**, keep the item selected while the user uploads a new document or chooses an existing document for that vehicle.
- **From Documents**, offer a searchable maintenance list grouped into open and completed items. Show due or completion dates and mileage when available to help distinguish similar records.
- Preserve the option to create completed maintenance directly from a reviewed invoice. Require explicit confirmation before applying invoice details to existing maintenance.
- Reuse the existing document links and garage and vehicle authorization checks in both directions. Share the same attachment logic and avoid duplicating records or files.

## Future backlog and decisions

- **Membership and onboarding.** Add garage invitations and improve membership management. Before wider access, re-enable email verification and support both instant-session and confirmation-required signup flows. Email verification establishes control of an address. Evaluate separate abuse controls, including invite-only or approved-email beta access, invite codes, bot or CAPTCHA protection, signup rate limits, account and garage resource limits, and abuse monitoring. Preserve garage isolation and keep onboarding simple. Revisit site-wide administration only when usage demonstrates a need.
- **AI reliability and costs.** Evaluate usage limits and spending controls. Improve analysis retries, durable processing status, and operational monitoring. Extend analysis to HEIC/HEIF, which the app currently accepts for storage.
- **Document access.** Evaluate authenticated document serving as a possible security enhancement to the current short-lived signed URL workflow.
- **Development coverage.** Add automated regression tests, validate macOS where needed, and design a deliberate mobile and LAN workflow.

Open design decisions include allocating invoice totals and handling partial expense attribution, whether to retain a full revision history beyond in-place odometer corrections, handling an incomplete or conflicting group of proposed changes, choosing reminder freshness thresholds and delivery preferences, and setting AI usage limits. Integration choices and any configurable automation remain subject to separate review.
