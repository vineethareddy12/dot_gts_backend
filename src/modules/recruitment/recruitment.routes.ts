import { interviewDeskStages, listInterviewDesk } from './recruitment.interview-desk';
import { listApplicants,applicantDetail,applicantApplications,setApplicantStatus,overview } from './recruitment.directory';
import { ownOfferDirectory } from './recruitment.offers';
import { onboardingInviteInput,onboardingSubmitInput,inviteOnboarding,cancelOnboarding,submitOnboarding } from './recruitment.onboarding';
import { offerInput,generatedOfferInput,offerDecision,createOffer,issueUploadedOffer,createGeneratedOffer,releaseOffer,withdrawOffer,respondOffer,listOffers,downloadOffer } from './recruitment.offers';
import { scheduleInput,bulkInput,responseInput,resultInput,finalInput,scheduleInterview,scheduleBulk,respondInterview,cancelInterview,recordResult,finalSelection,sendEventEmail,pageRecruitmentEvents,pageInterviewHistory } from './recruitment.interviews';
import { jobPipeline, pipelineInput, saveJobPipeline, startApplicationPipeline } from './recruitment.pipeline';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { getDatabasePool } from '../../database/connection';
import { authenticateAdmin, type AuthenticatedAdminRequest } from '../../shared/middlewares/admin.auth.middleware';
import { requireRoles } from '../../shared/middlewares/rbac.middleware';
import { PaginationError, queryString, readPagination } from '../../shared/pagination';
import { JobsError, verifyJobsActor } from '../admin/jobs/admin.jobs.service';
import { sessionCookie } from '../applicant/auth/applicant.auth.routes';
import { createApplicantAuthService, type ApplicantIdentity } from '../applicant/auth/applicant.auth.service';
import {
  addNote, applyForJob, getAdminApplication, getAttachedDocument, getOwnApplication, listAdminApplications, dashboardStages,
  listHistory, listNotes, listOwnApplications, updateStatus,
} from './recruitment.applications';
import {
  deleteDocument, getOwnDocument, getProfile, listDocuments, phoneRequired, updateProfile,
  uploadDocument, type PrivateFile,
} from './recruitment.profile';
import { applicantRequired, notFound, RecruitmentError } from './recruitment.shared';
import {
  applicationInput, applicationStatuses, documentInput, jobIdentifier, MAX_FILE_BYTES, noteInput, profilePatch,
  routeId, statusInput,
} from './recruitment.validation';

const auth = createApplicantAuthService({ getPool: getDatabasePool, appOrigin: env.FRONTEND_URL });
let origin: string | undefined;
try {
  const url = new URL(env.FRONTEND_URL);
  if (url.protocol === 'https:' || (url.protocol === 'http:' && env.NODE_ENV !== 'production')) origin = url.origin;
} catch { /* Misconfiguration fails closed for applicant writes. */ }

const nocache = (res: Response) => res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });

function sendError(error: unknown, res: Response) {
  if (error instanceof RecruitmentError) {
    res.status(error.status).json({ success: false, code: error.code, message: error.message });
  } else if (error instanceof PaginationError) {
    res.status(error.statusCode).json({ success: false, code: 'INVALID_PAGINATION', message: error.message });
  } else if (error instanceof JobsError) {
    res.status(error.status).json({ success: false, code: 'ADMIN_REQUIRED', message: error.message });
  } else {
    console.error('Recruitment request failed.');
    res.status(503).json({ success: false, code: 'UNAVAILABLE', message: 'Recruitment is temporarily unavailable.' });
  }
}

const applicantHandler = (handler: (req: Request, res: Response, identity: ApplicantIdentity) => Promise<void>) =>
  async (req: Request, res: Response) => {
    nocache(res);
    try {
      if (['POST', 'PATCH', 'DELETE'].includes(req.method) &&
          (!origin || req.get('origin') !== origin || (req.method !== 'DELETE' && !req.is('application/json')))) {
        throw new RecruitmentError(403, 'INVALID_ORIGIN', 'Request origin or content type is not allowed.');
      }
      const token = sessionCookie(req);
      const identity = token && await auth.me(token);
      if (!identity) throw applicantRequired();
      await handler(req, res, identity);
    } catch (error) { sendError(error, res); }
  };

type Staff = { id: string; email: string; fullName: string; role: string };
const adminHandler = (handler: (req: AuthenticatedAdminRequest, res: Response, actor: Staff) => Promise<void>) =>
  async (req: AuthenticatedAdminRequest, res: Response) => {
    nocache(res);
    try {
      if (!req.adminUser) throw new RecruitmentError(401, 'ADMIN_REQUIRED', 'Please sign in as an administrator.');
      const { id, email, name, role } = req.adminUser;
      const actor = { id, email, fullName: name, role };
      // Do not let the legacy in-memory Admin fallback access recruitment data.
      await verifyJobsActor(actor);
      await handler(req, res, actor);
    } catch (error) { sendError(error, res); }
  };

const page = (req: Request) => readPagination(req.query.page, req.query.pageSize);
function id(req: Request, field: string, label: string) {
  const checked = routeId.safeParse(req.params[field]);
  if (!checked.success) throw notFound(label);
  return checked.data;
}
function body<T>(value: unknown, schema: z.ZodType<T, z.ZodTypeDef, unknown>, message: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RecruitmentError(400, 'INVALID_FIELDS', message);
  return parsed.data;
}
function download(res: Response, file: PrivateFile) {
  const fallback = file.fileName.replace(/[^A-Za-z0-9 ._-]/g, '_') || 'attachment';
  const encoded = encodeURIComponent(file.fileName).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  res.set({
    'Content-Type': file.mimeType,
    'Content-Length': String(file.sizeBytes),
    'Content-Disposition': "attachment; filename=\"" + fallback + "\"; filename*=UTF-8''" + encoded,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  }).send(file.content);
}

export const applicantRecruitmentRoutes = Router();
applicantRecruitmentRoutes.get('/profile', applicantHandler(async (_req, res, identity) => {
  res.json({ success: true, data: await getProfile(identity.id), phoneRequired: phoneRequired() });
}));
applicantRecruitmentRoutes.patch('/profile', applicantHandler(async (req, res, identity) => {
  const input = body(req.body, profilePatch, 'Review your profile fields. A valid phone number is required; experience may be zero.');
  res.json({ success: true, data: await updateProfile(identity.id, input), phoneRequired: phoneRequired() });
}));

applicantRecruitmentRoutes.get('/documents', applicantHandler(async (req, res, identity) => {
  res.json({ success: true, ...await listDocuments(identity.id, page(req)) });
}));
applicantRecruitmentRoutes.post('/documents', applicantHandler(async (req, res, identity) => {
  if (typeof req.body?.contentBase64 === 'string' && req.body.contentBase64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) {
    throw new RecruitmentError(413, 'DOCUMENT_TOO_LARGE', 'The file exceeds the 3 MiB limit.');
  }
  const input = body(req.body, documentInput, 'Use a valid filename and file up to 3 MiB.');
  res.status(201).json({ success: true, data: await uploadDocument(identity.id, input) });
}));
applicantRecruitmentRoutes.get('/documents/:id/download', applicantHandler(async (req, res, identity) => {
  download(res, await getOwnDocument(identity.id, id(req, 'id', 'Document')));
}));
applicantRecruitmentRoutes.delete('/documents/:id', applicantHandler(async (req, res, identity) => {
  await deleteDocument(identity.id, id(req, 'id', 'Document'));
  res.json({ success: true });
}));

applicantRecruitmentRoutes.get('/applications', applicantHandler(async (req, res, identity) => {
  res.json({ success: true, ...await listOwnApplications(identity.id, page(req)) });
}));
applicantRecruitmentRoutes.post('/applications', applicantHandler(async (req, res, identity) => {
  const input = body(req.body, applicationInput, 'Select a job and résumé, review the application, and acknowledge the privacy notice.');
  res.status(201).json({ success: true, data: await applyForJob(identity.id, input) });
}));
applicantRecruitmentRoutes.get('/applications/:id', applicantHandler(async (req, res, identity) => {
  res.json({ success: true, data: await getOwnApplication(id(req, 'id', 'Application'), identity.id) });
}));

applicantRecruitmentRoutes.get('/applications/:id/recruitment-events',applicantHandler(async(req,res,identity)=>{
 res.json({success:true,...await pageRecruitmentEvents(id(req,'id','Application'),page(req),false,identity.id)});
}));
applicantRecruitmentRoutes.post('/applications/:id/interviews/:interviewId/respond',applicantHandler(async(req,res,identity)=>{
 const applicationId=id(req,'id','Application'),interviewId=id(req,'interviewId','Interview');
 const input=body(req.body,responseInput,'Choose acceptance or provide a reason for requesting a new time.');
 await respondInterview(applicationId,interviewId,input,identity.id);
 res.json({success:true,data:await getOwnApplication(applicationId,identity.id)});
}));
applicantRecruitmentRoutes.get('/applications/:id/offers',applicantHandler(async(req,res,identity)=>{
 res.json({success:true,...await listOffers(id(req,'id','Application'),page(req),identity.id)});
}));
applicantRecruitmentRoutes.get('/applications/:id/offers/:offerId/download',applicantHandler(async(req,res,identity)=>{
 download(res,await downloadOffer(id(req,'id','Application'),id(req,'offerId','Offer'),identity.id));
}));
applicantRecruitmentRoutes.post('/applications/:id/offers/:offerId/respond',applicantHandler(async(req,res,identity)=>{
 const app=id(req,'id','Application');
 await respondOffer(app,id(req,'offerId','Offer'),body(req.body,offerDecision,'Choose accept or decline.'),identity.id);
 res.json({success:true,data:await getOwnApplication(app,identity.id)});
}));
applicantRecruitmentRoutes.post('/applications/:id/onboarding/submit',applicantHandler(async(req,res,identity)=>{
 const app=id(req,'id','Application');
 if(typeof req.body?.contentBase64==='string'&&req.body.contentBase64.length>Math.ceil(MAX_FILE_BYTES/3)*4)throw new RecruitmentError(413,'DOCUMENT_TOO_LARGE','The photo exceeds the 3 MiB limit.');
 await submitOnboarding(app,body(req.body,onboardingSubmitInput,'Complete the phone, emergency contact, blood group, photo and consent fields.'),identity.id);
 res.json({success:true,data:await getOwnApplication(app,identity.id)});
}));
applicantRecruitmentRoutes.get('/offers',applicantHandler(async(req,res,identity)=>{
 res.json({success:true,...await ownOfferDirectory(identity.id,page(req))});
}));
export const adminApplicantDirectoryRoutes=Router();
adminApplicantDirectoryRoutes.use(authenticateAdmin,requireRoles(['SUPER_ADMIN','HR_MANAGER','RECRUITER']));
adminApplicantDirectoryRoutes.get('/',adminHandler(async(req,res)=>{
 const filters=body({search:queryString(req.query.search,'search',100),status:queryString(req.query.status,'status',20),jobId:queryString(req.query.jobId,'jobId',64),applicationStatus:queryString(req.query.applicationStatus,'applicationStatus',30)},z.object({search:z.string().optional(),status:z.enum(['ACTIVE','DISABLED']).optional(),jobId:jobIdentifier.optional(),applicationStatus:z.enum(['SUBMITTED','UNDER_REVIEW','SHORTLISTED','REJECTED','SELECTED','OFFER_ACCEPTED']).optional()}),'Invalid applicant filters.');
 res.json({success:true,...await listApplicants(filters,page(req))});
}));
adminApplicantDirectoryRoutes.get('/:id',adminHandler(async(req,res)=>{res.json({success:true,data:await applicantDetail(id(req,'id','Applicant'))});}));
adminApplicantDirectoryRoutes.get('/:id/applications',adminHandler(async(req,res)=>{res.json({success:true,...await applicantApplications(id(req,'id','Applicant'),page(req))});}));
adminApplicantDirectoryRoutes.patch('/:id/status',adminHandler(async(req,res,actor)=>{
 const applicant=id(req,'id','Applicant'),input=body(req.body,z.object({status:z.enum(['ACTIVE','DISABLED'])}).strict(),'Choose account status.');
 await setApplicantStatus(applicant,input.status,actor);res.json({success:true,data:await applicantDetail(applicant)});
}));
export const adminRecruitmentRoutes = Router();
adminRecruitmentRoutes.use((_req, res, next) => { nocache(res); next(); });
adminRecruitmentRoutes.use(authenticateAdmin, requireRoles(['SUPER_ADMIN', 'HR_MANAGER', 'RECRUITER']));

adminRecruitmentRoutes.get('/interviews',adminHandler(async(req,res)=>{
 const calendarDay=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;});
 const input=body({search:queryString(req.query.search,'search',100),stage:queryString(req.query.stage,'stage',30),day:queryString(req.query.day,'day',10),mode:queryString(req.query.mode,'mode',20),jobId:queryString(req.query.jobId,'jobId',64)},z.object({search:z.string().optional(),stage:z.enum(interviewDeskStages).optional(),day:calendarDay.optional(),mode:z.enum(['ONLINE','IN_PERSON','TELEPHONE']).optional(),jobId:jobIdentifier.optional()}),'Invalid interview filters.');
 res.json({success:true,...await listInterviewDesk(input,page(req))});
}));
adminRecruitmentRoutes.get('/overview',adminHandler(async(_req,res)=>{res.json({success:true,data:await overview()});}));
adminRecruitmentRoutes.get('/', adminHandler(async (req, res) => {
  const filters = body({
    jobId: queryString(req.query.jobId, 'jobId', 64),
    status: queryString(req.query.status, 'status', 30),
    stage: queryString(req.query.stage, 'stage', 30),
    search: queryString(req.query.search, 'search', 100),
  }, z.object({ jobId: jobIdentifier.optional(), status: z.enum(applicationStatuses).optional(), stage: z.enum(dashboardStages).optional(), search: z.string().optional() }),
  'Invalid application filters.');
  res.json({ success: true, ...await listAdminApplications(filters, page(req)) });
}));
adminRecruitmentRoutes.get('/jobs/:jobId/pipeline',adminHandler(async(req,res)=>{
  const jobId=body(req.params.jobId,jobIdentifier,'Invalid job.');
  res.json({success:true,data:await jobPipeline(jobId)});
}));
adminRecruitmentRoutes.put('/jobs/:jobId/pipeline',adminHandler(async(req,res,actor)=>{
  const jobId=body(req.params.jobId,jobIdentifier,'Invalid job.');
  const input=body(req.body,pipelineInput,'Enter 1 to 12 distinct round names.');
  res.json({success:true,data:await saveJobPipeline(jobId,input,actor)});
}));
adminRecruitmentRoutes.post('/:id/pipeline/start',adminHandler(async(req,res,actor)=>{
  await startApplicationPipeline(id(req,'id','Application'),actor);
  res.json({success:true,data:await getAdminApplication(id(req,'id','Application'))});
}));
adminRecruitmentRoutes.post('/jobs/:jobId/interviews/bulk',adminHandler(async(req,res,actor)=>{
 const jobId=body(req.params.jobId,jobIdentifier,'Invalid job.');
 const input=body(req.body,bulkInput,'Select up to 10 candidates with distinct individual interview slots.');
 res.json({success:true,data:await scheduleBulk(jobId,input.items,actor)});
}));
adminRecruitmentRoutes.get('/:id/recruitment-events',adminHandler(async(req,res)=>{
 res.json({success:true,...await pageRecruitmentEvents(id(req,'id','Application'),page(req),true)});
}));
adminRecruitmentRoutes.get('/:id/interview-history',adminHandler(async(req,res)=>{
 res.json({success:true,...await pageInterviewHistory(id(req,'id','Application'),page(req))});
}));
adminRecruitmentRoutes.post('/:id/interviews',adminHandler(async(req,res,actor)=>{
 const applicationId=id(req,'id','Application');
 await scheduleInterview(applicationId,body(req.body,scheduleInput,'Check the interview date, mode, duration and details.'),actor);
 res.json({success:true,data:await getAdminApplication(applicationId)});
}));
adminRecruitmentRoutes.post('/:id/interviews/:interviewId/cancel',adminHandler(async(req,res,actor)=>{
 const applicationId=id(req,'id','Application');
 await cancelInterview(applicationId,id(req,'interviewId','Interview'),actor);
 res.json({success:true,data:await getAdminApplication(applicationId)});
}));
adminRecruitmentRoutes.post('/:id/interviews/:interviewId/result',adminHandler(async(req,res,actor)=>{
 const applicationId=id(req,'id','Application');
 await recordResult(applicationId,id(req,'interviewId','Interview'),body(req.body,resultInput,'Choose an outcome and enter private interview feedback.'),actor);
 res.json({success:true,data:await getAdminApplication(applicationId)});
}));
adminRecruitmentRoutes.post('/:id/final-selection',adminHandler(async(req,res,actor)=>{
 const applicationId=id(req,'id','Application');
 await finalSelection(applicationId,body(req.body,finalInput,'Choose final selection outcome.').outcome,actor);
 res.json({success:true,data:await getAdminApplication(applicationId)});
}));
adminRecruitmentRoutes.post('/:id/recruitment-events/:eventId/email',adminHandler(async(req,res,actor)=>{
 const applicationId=id(req,'id','Application');
 await sendEventEmail(applicationId,id(req,'eventId','Notification'),actor);
 res.json({success:true,data:await getAdminApplication(applicationId)});
}));
adminRecruitmentRoutes.get('/:id/offers',adminHandler(async(req,res)=>{
 res.json({success:true,...await listOffers(id(req,'id','Application'),page(req))});
}));
adminRecruitmentRoutes.post('/:id/offers',adminHandler(async(req,res,actor)=>{
 const app=id(req,'id','Application');
 if(typeof req.body?.contentBase64==='string'&&req.body.contentBase64.length>Math.ceil(MAX_FILE_BYTES/3)*4)throw new RecruitmentError(413,'DOCUMENT_TOO_LARGE','The offer exceeds the 3 MiB limit.');
 await createOffer(app,body(req.body,offerInput,'Check the role, joining date, response deadline, salary and PDF.'),actor);
 res.status(201).json({success:true,data:await getAdminApplication(app)});
}));
adminRecruitmentRoutes.post('/:id/offers/issue-upload',adminHandler(async(req,res,actor)=>{
 const app=id(req,'id','Application');
 if(typeof req.body?.contentBase64==='string'&&req.body.contentBase64.length>Math.ceil(MAX_FILE_BYTES/3)*4)throw new RecruitmentError(413,'DOCUMENT_TOO_LARGE','The offer exceeds the 3 MiB limit.');
 await issueUploadedOffer(app,body(req.body,offerInput,'Check the joining date, response deadline and approved offer PDF.'),actor);
 res.status(201).json({success:true,data:await getAdminApplication(app)});
}));
adminRecruitmentRoutes.post('/:id/offers/generate',adminHandler(async(req,res,actor)=>{const app=id(req,'id','Application');await createGeneratedOffer(app,body(req.body,generatedOfferInput,'Check all mandatory template details, compensation, terms and signatory.'),actor);res.status(201).json({success:true,data:await getAdminApplication(app)});}));
adminRecruitmentRoutes.get('/:id/offers/:offerId/download',adminHandler(async(req,res)=>{
 download(res,await downloadOffer(id(req,'id','Application'),id(req,'offerId','Offer')));
}));
adminRecruitmentRoutes.post('/:id/offers/:offerId/release',adminHandler(async(req,res,actor)=>{
 const app=id(req,'id','Application');await releaseOffer(app,id(req,'offerId','Offer'),actor);
 res.json({success:true,data:await getAdminApplication(app)});
}));
adminRecruitmentRoutes.post('/:id/offers/:offerId/withdraw',adminHandler(async(req,res,actor)=>{
 const app=id(req,'id','Application');await withdrawOffer(app,id(req,'offerId','Offer'),actor);
 res.json({success:true,data:await getAdminApplication(app)});
}));
adminRecruitmentRoutes.post('/:id/onboarding/invite',adminHandler(async(req,res,actor)=>{
 const app=id(req,'id','Application');await inviteOnboarding(app,body(req.body,onboardingInviteInput,'Check the employee department, designation, location, and employment type.'),actor);
 res.json({success:true,data:await getAdminApplication(app)});
}));
adminRecruitmentRoutes.post('/:id/onboarding/cancel',adminHandler(async(req,res,actor)=>{
 const app=id(req,'id','Application');await cancelOnboarding(app,actor);
 res.json({success:true,data:await getAdminApplication(app)});
}));
adminRecruitmentRoutes.get('/:id', adminHandler(async (req, res) => {
  res.json({ success: true, data: await getAdminApplication(id(req, 'id', 'Application')) });
}));
adminRecruitmentRoutes.patch('/:id/status', adminHandler(async (req, res, actor) => {
  const input = body(req.body, statusInput, 'Select a supported application status.');
  res.json({ success: true, data: await updateStatus(id(req, 'id', 'Application'), input.status, actor) });
}));
adminRecruitmentRoutes.get('/:id/notes', adminHandler(async (req, res) => {
  res.json({ success: true, ...await listNotes(id(req, 'id', 'Application'), page(req)) });
}));
adminRecruitmentRoutes.post('/:id/notes', adminHandler(async (req, res, actor) => {
  const input = body(req.body, noteInput, 'An internal note must be 1 to 1000 characters.');
  res.status(201).json({ success: true, data: await addNote(id(req, 'id', 'Application'), input.text, actor) });
}));
adminRecruitmentRoutes.get('/:id/history', adminHandler(async (req, res) => {
  res.json({ success: true, ...await listHistory(id(req, 'id', 'Application'), page(req)) });
}));
adminRecruitmentRoutes.get('/:id/documents/:documentId/download', adminHandler(async (req, res) => {
  download(res, await getAttachedDocument(id(req, 'id', 'Application'), id(req, 'documentId', 'Document')));
}));
