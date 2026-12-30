# GTSInfo recruitment: profiles, documents and application review

This phase adds authenticated applicant profiles and private document storage, submission to a published job, and an authorized Admin Applications queue. It does not change Admin login, Employee Onboarding, offers, interviews, notifications, or Admin/Employee authentication; the Jobs API includes structured application requirements. Recruiters need persisted active Admin accounts and an existing recruitment role.

## Rollout

- Backend baseline: 78056c267afbde7dfdc0bf09cf4abc07e6fe4ed5. Back up the intended PostgreSQL environment before migration. Existing Admin, Applicant Accounts and Job Posting tables must be present. On a clean local database, follow the existing job migration in `database/migrations/001_public_careers_jobs.sql` after Admin initialization, then rerun the initializer.
- The existing startup migration and `npm run db:init` now run the additive, idempotent `initRecruitmentTables()` using the same pool. Nothing is seeded. Six tables: `applicant_profiles`, `applicant_documents`, `applicant_applications`, `applicant_application_documents`, `applicant_application_history`, and `applicant_application_notes`.
- A successful population of these new tables is not needed to preserve any existing data. No runtime dependency was added. This patch does not enable outgoing mail.
- Set the existing `FRONTEND_URL` to the trusted applicant site origin. Browser applicant calls use the host-only, HTTP-only Applicant Accounts cookie through the same-origin frontend API proxy. Applicant mutations require this exact Origin; JSON applies to POST and PATCH. Admin uses the existing Bearer authentication and persisted active roles.
- Phone number is required for new applicant registration, profile updates and job applications. It is stored once in applicant_profiles. Existing accounts with missing phone may sign in and add one before applying; earlier application snapshots remain unchanged. Highest qualification, college/university, graduation year, skills, total experience (zero is valid), current/previous employer (including explicit No previous employer), location and LinkedIn are required before applying or saving the profile. Notice period in days (0 = immediate joiner) is required; expected annual salary in INR is optional. Employment history (company, designation, start/end month or current employment, responsibilities) is required when total experience exceeds zero. GitHub and portfolio are optional for all jobs. Supporting document requirements remain role-specific. Existing applicants may sign in and complete their profile. New profile fields are additive; existing values are retained.

## Storage and data lifecycle

- Files use private PostgreSQL binary storage rather than Render's ephemeral disk. Raw size is **3 MiB/file** (so base64 stays within the current Vercel request limit), **20 files** and **20 MiB total** per applicant. Owner-locking makes these quotas concurrency-safe. A résumé is PDF. Educational, internship and experience certificates, general certificates and other supporting files allow PDF, JPG/JPEG and PNG. Legacy certificate metadata remains readable. Signature checks identify supported formats; they are not malware scanning. Don't enable inline previews or public URLs for these files.
- Upload JSON is `{kind,fileName,contentBase64}`; supply only canonical base64, not a data URL. Name and format must match. File bytes never appear in list or detail responses. Downloads enforce Applicant ownership or Admin attachment access and return a private no-store attachment with nosniff. Avoid logging document bodies, résumé bytes, or applicant personal information.
- An application retains its profile, job title and requirements at submit time. Any replacement upload creates a new document version; no API can replace attached bytes. Attached documents are retained and protected by foreign keys. Deleting an unattached document releases quota. A referenced job is retained in administrative history.
- Apply requires a current active applicant, valid signed-in session, one owned résumé plus up to nine owned supporting files, including any mandatory document categories, an open unexpired job (deadline inclusive in India), and explicit acknowledgement of the privacy notice. Admin job create/edit accepts applicationRequirements with profileFields and documentKinds; the effective profile policy always requires all profile fields except expected salary, GitHub and portfolio and conditionally requires employment history; document kinds vary by role. The public Jobs response exposes that configuration to candidates. Required fields and document categories are enforced at submission. The transaction locks the job and applicant, enforces one application per applicant/job, and assigns a unique reference. Invalid documents do not disclose the owner.
- Status and note records are internal except for the applicant-visible current status. Review lifecycle: Submitted → Under Review → Shortlisted or Rejected. A repeated identical status is idempotent. Transitions are audited, and notes stay Admin-only. Offers and interviews are not part of this phase.

## Routes (all under /api/v1)

| Method and path | Purpose |
|---|---|
| GET/PATCH `/applicant/profile` | Current account identity and optional profile; email stays read-only. |
| GET/POST `/applicant/documents` | Paged files or private upload. |
| GET `/applicant/documents/:id/download` | Download own file. |
| DELETE `/applicant/documents/:id` | Remove unattached own file. |
| GET/POST `/applicant/applications` | My Applications or submit a job. |
| GET `/applicant/applications/:id` | Application snapshot, attachment metadata, applicant-visible status. |
| GET `/admin/applications` | Paged review queue, with optional search, jobId and status. |
| GET `/admin/applications/:id` | Review details and bounded timeline excerpts. |
| PATCH `/admin/applications/:id/status` | Transition and audit. |
| GET/POST `/admin/applications/:id/notes` | Paged notes or create internal note. |
| GET `/admin/applications/:id/history` | Paged status history. |
| GET `/admin/applications/:id/documents/:documentId/download` | Download a file attached to this reviewed application. |

List responses use `{success,data,pagination:{page,pageSize,total,totalPages}}`, with a maximum of ten records per page. The detail returns only the latest ten notes and latest ten history records; use their dedicated paged endpoints for older records.

## Isolated checks

`npm run typecheck` and `PGLITE_MODULE=/path/to/@electric-sql/pglite node --import tsx tests/recruitment.integration.cjs` in the backend checkout. Use Node 22 or newer. This suite connects only to the local Express server and an in-memory PostgreSQL instance. It does not make live changes or send emails.

## Job-specific recruitment pipeline (phase 1)
Admins configure 1–12 ordered, uniquely named interview rounds from an existing job preview. Each save creates an immutable version only if changed. Existing job/applicant records are untouched. Shortlisting an application uses the latest configured version; already-shortlisted applications without a version may explicitly start the interview process. Configuration edits never change assigned candidates. Jobs with no configured pipeline preserve the existing shortlist behavior; shortlisted applicants see "recruitment team will confirm your interview process." Existing application review and document snapshots remain immutable. The Admin job setup shows actual per-job status counts. The candidate detail contains the same assigned timeline for authorized Admin and owning applicant, with the first round awaiting scheduling and other rounds upcoming. No result transitions, appointments, emails, offer releases or employee creation in phase 1.

New Admin endpoints (all under /api/v1/admin/applications):
- GET and PUT /jobs/:jobId/pipeline (PUT {expectedVersion,rounds:[{name}]}; conflicting edits return 409)
- POST /:id/pipeline/start (only shortlisted candidates, idempotent; configuration required)
- Existing application detail includes pipeline where assigned; Admin list includes the first interview stage. Future appointment and round-result state will be separate from the review state.

The additive schema initializes job_recruitment_pipeline_versions and applicant_recruitment_processes; no default interview rounds are seeded.

## Interview scheduling and selection (phase 2)
Interview appointments are append-only attempts linked to the assigned application round. An Admin schedules a future individual appointment with start time, duration, timezone, mode, location/link, panel and instructions. A bulk action assigns sequential, non-overlapping slots to up to ten selected candidates for the same job in one transaction. The candidate must respond to the exact current attempt; superseded or cancelled appointments cannot be accepted. Admin sees private feedback; it never appears in applicant detail. Passed rounds advance the current round, failed rounds mark not selected, no-show/on-hold require Admin follow-up. Final selection is allowed only after every configured round passes. No offer or employee is created here.

The portal saves events transactionally with the application/appointment update. Admin can preview and explicitly send individual event emails using the configured Brevo credentials; no actual mail is sent from tests or automatically by a deployment. Provider acceptance is recorded separately from confirmed delivery. A failed 4xx attempt may be retried manually up to five times; uncertain delivery or an in-flight send cannot be retried blindly. A superseded invitation is no longer available for pending email. Recent history and portal events are paginated at ten records.

## Offer letter management (phase 3)
A selected applicant may receive a private, versioned offer PDF. The recruitment team creates a draft (PDF up to 3 MiB, designation, joining date, response deadline, optional annual INR CTC), downloads it for review, then explicitly releases it. Drafts are inaccessible to applicants. Once released, the applicant can download their own letter and accept or decline before the server-enforced deadline; both portals retain the decision and earlier released versions. An outstanding offer may be withdrawn, with stale pending release emails disabled. Accepted offers cannot be overwritten. A new version may be prepared after withdrawal or decline. All file downloads require the application owner or an active recruitment administrator. No PDF byte content is included in summaries. Offer release/withdrawal generates portal notifications with the existing explicit email action; offer responses are portal-only. Job pipeline counts and application summaries include offer state. Onboarding is a separate next step; acceptance does not create an employee or issue an ID.

## Accepted offer to employee onboarding
An HR Manager or Super Admin can invite a selected candidate only after an accepted offer. HR confirms the existing department, ID-card designation, employment type, location, and optional manager; joining date is inherited from the accepted offer. Applicant name and email are bound to the application. The applicant submits a private JPG/PNG photo (max 3 MiB), phone, blood group, emergency phone and explicit consent in the signed-in dashboard. A transaction creates exactly one linked PENDING employee, with no code, verification token, card, or email on submission. Existing same-email employees and duplicate invitations conflict rather than merging. The employee directory approval/re-approval flow is preserved, and both dashboards expose the linked status and issued employee code. Linked employee mutations and ID issuance require HR permissions; pending or unissued public verification fails closed.

Employee digital-card mail supports the existing SMTP transport or Brevo HTTPS selected by EMPLOYEE_CARD_EMAIL_PROVIDER=brevo and optional private sender/key overrides. When no override is set, Brevo reuses the configured applicant provider. Test and reserved fictional addresses are suppressed. A simulated message is not marked sent; provider acceptance does not confirm inbox delivery. No credentials are stored in source. Existing recruitment portal notifications keep explicit email controls.

## Applicant directory, dashboard and My Offers
Recruitment administrators can browse registered applicants (including those without an application), filter by account status, job and application stage, and review the current profile and submitted application history with ten-record pagination. Attached documents remain authorized through application review. HR and super administrators can disable/re-enable an applicant account; deactivation revokes sessions and pending resets without removing recruitment history, and an audit record identifies the responsible administrator. The real recruitment overview uses database counts, not seeded metrics. The separate My Offers workspace lists only the applicant's latest issued offer per application, exposes immutable versions in application detail, and presents an identifiable offer reference and issued timestamp.
