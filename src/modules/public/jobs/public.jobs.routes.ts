import { Router } from 'express';
import { publicJobsDetail, publicJobsList } from './public.jobs.controller';

const router = Router();
router.get('/', publicJobsList);
router.get('/:identifier', publicJobsDetail);
export default router;
