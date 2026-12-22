import { Router } from 'express';
import { publicJobsDetail, publicJobsFacets, publicJobsList } from './public.jobs.controller';

const router = Router();
router.get('/', publicJobsList);
router.get('/facets/options', publicJobsFacets);
router.get('/:identifier', publicJobsDetail);
export default router;
