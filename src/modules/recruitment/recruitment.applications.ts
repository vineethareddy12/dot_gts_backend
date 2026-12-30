import { currentOnboarding } from './recruitment.onboarding';
import { currentOffer } from './recruitment.offers';
import { recruitmentEvents, reviewHistory, recordRecruitmentEvent } from './recruitment.interviews';
import { assignPipeline, getApplicationPipeline } from './recruitment.pipeline';
import { applicationRequirementsSchema, requiredValuePresent, type ApplicationRequirements, type DocumentKind } from './recruitment.requirements';
import { isApplicantPhone } from '../applicant/auth/applicant.phone';
import { randomUUID } from 'node:crypto';
import { getDatabasePool } from '../../database/connection';
import { readPagination, type PageRequest } from '../../shared/pagination';
import { docFields, profileFor, type ApplicantProfile, type DocumentSummary, type PrivateFile } from './recruitment.profile';
import { collectPage, lockApplicant, notFound, RecruitmentError, transaction, type Queryable } from './recruitment.shared';
import { employmentHistoryComplete, nextStatus, type ApplicationInput, type ApplicationStatus } from './recruitment.validation';

export interface ApplicationSummary {
  id: string; reference: string; status: ApplicationStatus; jobId: string; jobTitle: string;
  submittedAt: string; updatedAt: string;
  interviewStage?:string|null;interviewPosition?:number|null;interviewState?:string|null;recruitmentOutcome?:string|null;offerState?:string|null;onboardingState?:string|null;
}
export interface AdminApplicationSummary extends ApplicationSummary { fullName: string; email: string; interviewStage?: string | null; interviewPosition?:number|null; interviewState?:string|null; recruitmentOutcome?:string|null }
type Staff = { id: string; email: string; fullName: string; role: string };
export const dashboardStages = ['IN_PROCESS','SELECTED','OFFER_ISSUED','OFFER_ACCEPTED','ONBOARDING_PENDING','ONBOARDED'] as const;
export type DashboardStage = typeof dashboardStages[number];
export const stagePredicates: Record<DashboardStage,string> = {
  IN_PROCESS: "a.status='SHORTLISTED' AND NOT EXISTS(SELECT 1 FROM applicant_recruitment_processes r WHERE r.application_id=a.id AND r.outcome IN ('SELECTED','NOT_SELECTED'))",
  SELECTED: "EXISTS(SELECT 1 FROM applicant_recruitment_processes r WHERE r.application_id=a.id AND r.outcome='SELECTED')",
  OFFER_ISSUED: "EXISTS(SELECT 1 FROM applicant_offers o WHERE o.application_id=a.id AND o.released_at IS NOT NULL)",
  OFFER_ACCEPTED: "EXISTS(SELECT 1 FROM applicant_offers o WHERE o.application_id=a.id AND o.state='ACCEPTED')",
  ONBOARDING_PENDING: "EXISTS(SELECT 1 FROM applicant_onboarding o JOIN employees e ON e.id=o.employee_id WHERE o.application_id=a.id AND e.status='PENDING')",
  ONBOARDED: "EXISTS(SELECT 1 FROM applicant_onboarding o JOIN employees e ON e.id=o.employee_id WHERE o.application_id=a.id AND e.status='ACTIVE')"
};
type Filters = { jobId?: string; search?: string; status?: ApplicationStatus; stage?: DashboardStage };
const appFields = 'a.id, a.reference, a.status, a.job_id AS "jobId", a.job_title AS "jobTitle", ' +
  'a.submitted_at AS "submittedAt", a.updated_at AS "updatedAt"';
const appTrackingFields = appFields + `, (SELECT v.rounds->(p.current_round-1)->>'name' FROM applicant_recruitment_processes p JOIN job_recruitment_pipeline_versions v ON v.job_id=p.job_id AND v.version=p.pipeline_version WHERE p.application_id=a.id) AS "interviewStage",
 (SELECT p.current_round FROM applicant_recruitment_processes p WHERE p.application_id=a.id) AS "interviewPosition",
 (SELECT p.outcome FROM applicant_recruitment_processes p WHERE p.application_id=a.id) AS "recruitmentOutcome",
 (SELECT CASE WHEN i.state='CANCELLED' THEN 'READY_TO_SCHEDULE' ELSE COALESCE(i.result,i.state) END FROM applicant_interviews i JOIN applicant_recruitment_processes p ON p.application_id=i.application_id AND i.round_position=p.current_round WHERE p.application_id=a.id ORDER BY i.attempt DESC LIMIT 1) AS "interviewState"`;
const offerStateField=(admin:boolean)=>`, (SELECT CASE WHEN o.state='RELEASED' AND o.respond_by<=now() THEN 'EXPIRED' ELSE o.state END FROM applicant_offers o WHERE o.application_id=a.id ${admin?'':'AND o.released_at IS NOT NULL'} ORDER BY o.version DESC LIMIT 1) AS "offerState"`;
const onboardingStateField=`, (SELECT CASE WHEN o.status='SUBMITTED' THEN COALESCE(e.status,'EMPLOYEE_UNAVAILABLE') ELSE o.status END FROM applicant_onboarding o LEFT JOIN employees e ON e.id=o.employee_id WHERE o.application_id=a.id) AS "onboardingState"`;
const appOwnFields=appTrackingFields+offerStateField(false)+onboardingStateField;
const appAdminFields=appTrackingFields+offerStateField(true)+onboardingStateField+`, a.profile_snapshot->>'fullName' AS "fullName", a.profile_snapshot->>'email' AS email`;
const newest = readPagination(1, 10);

export function listOwnApplications(id: string, page: PageRequest) {
  return collectPage<ApplicationSummary>(getDatabasePool(), page, {
    from: 'applicant_applications a', where: 'a.applicant_id = $1', values: [id], select: appOwnFields,
    sort: 'a.submitted_at DESC, a.id ASC', sortColumn: 'submittedAt',
  });
}

export function listAdminApplications(filters: Filters, page: PageRequest) {
  const values: string[] = [];
  const clauses = ['TRUE'];
  const bind = (value: string) => '$' + values.push(value);
  if (filters.status) clauses.push('a.status = ' + bind(filters.status));
  if (filters.stage) clauses.push(stagePredicates[filters.stage]);
  if (filters.jobId) clauses.push('a.job_id = ' + bind(filters.jobId));
  if (filters.search) {
    const key = bind(filters.search);
    const candidates = ["a.reference", "a.job_title", "a.profile_snapshot->>'fullName'", "a.profile_snapshot->>'email'"];
    clauses.push('(' + candidates.map(field => 'strpos(lower(' + field + '), lower(' + key + ')) > 0').join(' OR ') + ')');
  }
  return collectPage<AdminApplicationSummary>(getDatabasePool(), page, {
    from: 'applicant_applications a', where: clauses.join(' AND '), values, select: appAdminFields,
    sort: 'a.submitted_at DESC, a.id ASC', sortColumn: 'submittedAt',
  });
}

async function applicationDocs(db: Queryable, appId: string) {
  const result = await db.query<DocumentSummary>(
    'SELECT ' + docFields + ', true AS attached FROM applicant_application_documents ad ' +
    'JOIN applicant_documents d ON d.id = ad.document_id AND d.applicant_id = ad.applicant_id ' +
    'WHERE ad.application_id = $1 ORDER BY ad.position ASC LIMIT 10', [appId],
  );
  return result.rows;
}

async function appDetails<T extends ApplicationSummary>(db: Queryable, id: string, applicantId?: string) {
  const scope = applicantId ? ' AND a.applicant_id = $2' : '';
  const values = applicantId ? [id, applicantId] : [id];
  const result = await db.query<T & { profile: ApplicantProfile; requirements: ApplicationRequirements }>(
    'SELECT ' + (applicantId ? appOwnFields : appAdminFields) + ', a.profile_snapshot AS profile, a.requirements_snapshot AS requirements ' +
    'FROM applicant_applications a WHERE a.id = $1' + scope, values,
  );
  if (!result.rows[0]) throw notFound('Application');
  return { ...result.rows[0], documents: await applicationDocs(db, id), pipeline: await getApplicationPipeline(db,id), recruitmentEvents:await recruitmentEvents(db,id,!applicantId), offer:await currentOffer(db,id,!applicantId),onboarding:await currentOnboarding(db,id) };
}

export const getOwnApplication = (id: string, applicantId: string) =>
  appDetails<ApplicationSummary>(getDatabasePool(), id, applicantId);

export function applyForJob(applicantId: string, input: ApplicationInput) {
  return transaction(async (client) => {
    await lockApplicant(client, applicantId);
    const existing = await client.query(
      'SELECT 1 FROM applicant_applications WHERE applicant_id = $1 AND job_id = $2', [applicantId, input.jobId],
    );
    if (existing.rows.length) throw duplicate();

    // A close or edit must finish before we decide visibility, or wait until submission commits.
    const job = await client.query<{ id: string; title: string; application_requirements: unknown }>(
      `SELECT id, title, application_requirements FROM job_postings WHERE id = $1 AND status = 'open'
       AND (deadline IS NULL OR deadline >= (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date) FOR SHARE`,
      [input.jobId],
    );
    if (!job.rows[0]) throw new RecruitmentError(409, 'JOB_NOT_OPEN', 'This job is no longer accepting applications.');

    const requirements = applicationRequirementsSchema.parse(job.rows[0].application_requirements);
    const profile = await profileFor(client, applicantId);
    if (!profile.fullName.trim() || !profile.email || !isApplicantPhone(profile.phone) || requirements.profileFields.some(field=>!requiredValuePresent(profile[field])) || !employmentHistoryComplete(profile.experienceYears, profile.employmentHistory)) {
      throw new RecruitmentError(400, 'PROFILE_INCOMPLETE', 'Complete the required profile fields before applying.');
    }

    const ids = [input.resumeId, ...input.certificateIds];
    const attached = await client.query<{ id: string; kind: DocumentKind }>(
      'SELECT id, COALESCE(document_category,kind) AS kind FROM applicant_documents WHERE applicant_id = $1 AND id = ANY($2::uuid[])', [applicantId, ids],
    );
    const kindById = new Map(attached.rows.map(row => [row.id, row.kind]));
    if (kindById.get(input.resumeId) !== 'RESUME' ||
        input.certificateIds.some(id => !kindById.has(id) || kindById.get(id) === 'RESUME')) {
      throw new RecruitmentError(400, 'INVALID_APPLICATION_DOCUMENTS', 'Select a résumé and any optional certificates from your own documents.');
    }

    const selectedKinds = new Set(input.certificateIds.map(id=>kindById.get(id)));
    if (requirements.documentKinds.some(kind=>kind==='CERTIFICATE' ? ![...selectedKinds].some(value=>value==='CERTIFICATE'||value?.endsWith('_CERTIFICATE')) : !selectedKinds.has(kind))) {
      throw new RecruitmentError(400, 'REQUIRED_DOCUMENTS_MISSING', 'Attach every document required for this role.');
    }
    const id = randomUUID();
    const reference = 'GTS-' + new Date().getUTCFullYear() + '-' + id.replace(/-/g, '').toUpperCase();
    const result = await client.query(
      `INSERT INTO applicant_applications (id, reference, applicant_id, job_id, job_title, profile_snapshot, requirements_snapshot)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb) ON CONFLICT (applicant_id, job_id) DO NOTHING RETURNING id`,
      [id, reference, applicantId, job.rows[0].id, job.rows[0].title, JSON.stringify(profile), JSON.stringify(requirements)],
    );
    if (!result.rows.length) throw duplicate();
    await client.query(
      `INSERT INTO applicant_application_documents (application_id, document_id, applicant_id, position)
       SELECT $1, d.document_id, $2, (d.position - 1)::smallint
       FROM unnest($3::uuid[]) WITH ORDINALITY AS d(document_id, position)`, [id, applicantId, ids],
    );
    await client.query(
      "INSERT INTO applicant_application_history (id, application_id, to_status) VALUES ($1, $2, 'SUBMITTED')",
      [randomUUID(), id],
    );
    await recordRecruitmentEvent(client,id,null,'APPLICATION_SUBMITTED','Your job application has been received. Track its progress in My Applications.');
    return appDetails<ApplicationSummary>(client, id, applicantId);
  });
}

const duplicate = () => new RecruitmentError(409, 'ALREADY_APPLIED', 'You have already applied for this job.');

interface ReviewNote { id: string; text: string; actorName: string; createdAt: string }
interface ReviewHistory { id: string; fromStatus: ApplicationStatus | null; toStatus: ApplicationStatus; actorName: string | null; createdAt: string }
const noteFields = 'id, text, actor_name AS "actorName", created_at AS "createdAt"';
const historyFields = 'id, from_status AS "fromStatus", to_status AS "toStatus", actor_name AS "actorName", created_at AS "createdAt"';

async function checkApplication(db: Queryable, id: string) {
  const result = await db.query('SELECT 1 FROM applicant_applications WHERE id = $1', [id]);
  if (!result.rows[0]) throw notFound('Application');
}

const pageTimeline = <T>(db: Queryable, id: string, page: PageRequest, table: string, select: string) =>
  collectPage<T>(db, page, {
    from: table, where: 'application_id = $1', values: [id], select,
    sort: 'created_at DESC, id ASC', sortColumn: 'createdAt',
  });

export async function listNotes(id: string, page: PageRequest) {
  const db = getDatabasePool();
  await checkApplication(db, id);
  return pageTimeline<ReviewNote>(db, id, page, 'applicant_application_notes', noteFields);
}

export async function listHistory(id: string, page: PageRequest) {
  const db = getDatabasePool();
  await checkApplication(db, id);
  return pageTimeline<ReviewHistory>(db, id, page, 'applicant_application_history', historyFields);
}

async function adminDetails(db: Queryable, id: string) {
  const app = await appDetails<AdminApplicationSummary>(db, id);
  const notes = await pageTimeline<ReviewNote>(db, id, newest, 'applicant_application_notes', noteFields);
  const history = await pageTimeline<ReviewHistory>(db, id, newest, 'applicant_application_history', historyFields);
  return {
    ...app, notes: notes.data, history: history.data, nextStatuses: nextStatus[app.status], interviewHistory:await reviewHistory(db,id),
    notesPagination: notes.pagination, historyPagination: history.pagination,
  };
}

export const getAdminApplication = (id: string) => adminDetails(getDatabasePool(), id);

async function lockReviewer(db: Queryable, actor: Staff) {
  const result = await db.query(
    `SELECT id FROM admin_users WHERE id = $1 AND lower(email) = lower($2) AND is_active
       AND role IN ('SUPER_ADMIN','HR_MANAGER','RECRUITER') FOR SHARE`, [actor.id, actor.email],
  );
  if (!result.rows[0]) throw new RecruitmentError(403, 'ADMIN_REQUIRED', 'An active recruitment administrator is required.');
}

export function updateStatus(id: string, status: ApplicationStatus, actor: Staff) {
  return transaction(async (client) => {
    await lockReviewer(client, actor);
    const row = (await client.query<{status: ApplicationStatus;job_id:string}>(
      'SELECT status,job_id FROM applicant_applications WHERE id = $1 FOR UPDATE', [id],
    )).rows[0];
    if (!row) throw notFound('Application');
    if (row.status === status) return adminDetails(client, id);
    if (!nextStatus[row.status].includes(status)) {
      throw new RecruitmentError(409, 'STATUS_TRANSITION', 'This application cannot move to the requested status.');
    }
    await client.query('UPDATE applicant_applications SET status = $2, updated_at = now() WHERE id = $1', [id, status]);
    await client.query(
      `INSERT INTO applicant_application_history (id, application_id, from_status, to_status, actor_id, actor_name)
       VALUES ($1, $2, $3, $4, $5, $6)`, [randomUUID(), id, row.status, status, actor.id, actor.fullName],
    );
    await recordRecruitmentEvent(client,id,null,'APPLICATION_'+status,status==='UNDER_REVIEW'?'Your application is under review.':status==='SHORTLISTED'?'You have been shortlisted. Your interview details will appear in My Applications.':'You were not selected for this role.');
    if(status==='SHORTLISTED')await assignPipeline(client,id,row.job_id,actor.id,false);
    return adminDetails(client, id);
  });
}

export function addNote(id: string, text: string, actor: Staff) {
  return transaction(async (client) => {
    await lockReviewer(client, actor);
    await checkApplication(client, id);
    const result = await client.query<ReviewNote>(
      `INSERT INTO applicant_application_notes (id, application_id, actor_id, actor_name, text)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${noteFields}`, [randomUUID(), id, actor.id, actor.fullName, text],
    );
    return result.rows[0];
  });
}

export async function getAttachedDocument(appId: string, docId: string): Promise<PrivateFile> {
  const result = await getDatabasePool().query<PrivateFile>(
    `SELECT d.file_name AS "fileName", d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes", d.content
       FROM applicant_application_documents ad JOIN applicant_documents d
       ON d.id = ad.document_id AND d.applicant_id = ad.applicant_id
       WHERE ad.application_id = $1 AND ad.document_id = $2`, [appId, docId],
  );
  if (!result.rows[0]) throw notFound('Document');
  return result.rows[0];
}
