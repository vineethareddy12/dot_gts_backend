import { Router, type Response } from 'express';
import {
  authenticateAdmin, type AuthenticatedAdminRequest,
} from '../../../shared/middlewares/admin.auth.middleware';
import { requireRoles } from '../../../shared/middlewares/rbac.middleware';
import { readPagination, PaginationError } from '../../../shared/pagination';
import { jobFields, jobFilters } from './admin.jobs.validation';
import {
  createJobDraft, getAdminJob, JobsError, listAdminJobs, setJobVisibility,
  updateAdminJob, verifyJobsActor, type Actor,
} from './admin.jobs.service';

const router = Router();
router.use(authenticateAdmin, requireRoles(['SUPER_ADMIN', 'HR_MANAGER', 'RECRUITER']));

type Handler = (req: AuthenticatedAdminRequest, res: Response, actor: Actor) => Promise<void>;
const protectedHandler = (handler: Handler) => async (req: AuthenticatedAdminRequest, res: Response) => {
  res.set('Cache-Control', 'no-store');
  try {
    const actor = req.adminUser;
    if (!actor) throw new JobsError(401, 'Please sign in as an administrator.');
    // The legacy admin middleware has an in-memory fallback; jobs require a persisted admin account.
    await verifyJobsActor(actor);
    await handler(req, res, actor);
  } catch (error) {
    const known = error instanceof JobsError || error instanceof PaginationError;
    res.status(error instanceof JobsError ? error.status : error instanceof PaginationError ? error.statusCode : 503).json({
      message: known ? error.message : 'Job posting is temporarily unavailable.',
    });
  }
};
const jobId = (req: AuthenticatedAdminRequest) => {
  const id = req.params.id;
  if (typeof id !== 'string' || !id || id.length > 64) throw new JobsError(404, 'Job not found.');
  return id;
};
const editorBody = (req: AuthenticatedAdminRequest) => {
  const validation = jobFields.safeParse(req.body);
  if (!validation.success) {
    const error = validation.error.issues[0];
    const field = error.path.join('.');
    throw new JobsError(400, field ? `${field}: ${error.message}` : error.message);
  }
  return validation.data;
};

router.get('/', protectedHandler(async (req, res) => {
  const validation = jobFilters.safeParse(req.query);
  if (!validation.success) throw new JobsError(400, 'Invalid job filters.');
  res.json(await listAdminJobs(validation.data, readPagination(req.query.page, req.query.pageSize)));
}));
router.get('/:id', protectedHandler(async (req, res) => {
  const job = await getAdminJob(jobId(req));
  if (!job) throw new JobsError(404, 'Job not found.');
  res.json({ data: job });
}));
router.post('/', protectedHandler(async (req, res, actor) => {
  res.status(201).json({ data: await createJobDraft(actor, editorBody(req)) });
}));
router.patch('/:id', protectedHandler(async (req, res, actor) => {
  res.json({ data: await updateAdminJob(actor, jobId(req), editorBody(req)) });
}));
router.post('/:id/publish', protectedHandler(async (req, res, actor) => {
  res.json({ data: await setJobVisibility(actor, jobId(req), 'publish') });
}));
router.post('/:id/close', protectedHandler(async (req, res, actor) => {
  res.json({ data: await setJobVisibility(actor, jobId(req), 'close') });
}));

export default router;
