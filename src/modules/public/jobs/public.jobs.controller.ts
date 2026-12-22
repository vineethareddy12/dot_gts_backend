import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  getPublicJob, getPublicJobFacets, listPublicJobs, MAX_PUBLIC_JOB_PAGE, PUBLIC_JOB_PAGE_SIZE,
} from './public.jobs.service';

const filter = z.string().trim().max(150).optional();
const positiveInteger = (max: number) =>
  z.string().regex(/^[1-9][0-9]{0,6}$/).transform(Number).pipe(z.number().int().min(1).max(max));
const filters = z.object({
  q: filter, department: filter, employmentType: filter, location: filter, workMode: filter,
  featured: z.enum(['true', 'false']).optional(),
  page: positiveInteger(MAX_PUBLIC_JOB_PAGE).optional(),
  pageSize: positiveInteger(PUBLIC_JOB_PAGE_SIZE).optional(),
});

export async function publicJobsList(req: Request, res: Response): Promise<void> {
  const result = filters.safeParse(req.query);
  if (!result.success) {
    res.status(400).json({ message: 'Invalid job filters or pagination. Page size must be between 1 and 10.' });
    return;
  }
  const { featured, ...fields } = result.data;
  try {
    const result = await listPublicJobs({ ...fields, featured: featured === undefined ? undefined : featured === 'true' });
    res.set('Cache-Control', 'no-store').json(result);
  } catch {
    res.status(503).json({ message: 'Job listings are temporarily unavailable.' });
  }
}

export async function publicJobsFacets(_req: Request, res: Response): Promise<void> {
  try {
    res.set('Cache-Control', 'no-store').json({ data: await getPublicJobFacets() });
  } catch {
    res.status(503).json({ message: 'Job filter suggestions are temporarily unavailable.' });
  }
}

export async function publicJobsDetail(req: Request, res: Response): Promise<void> {
  const { identifier } = req.params;
  if (typeof identifier !== 'string' || identifier.length > 120) {
    res.status(404).json({ message: 'Job not found.' });
    return;
  }
  try {
    const job = await getPublicJob(identifier);
    res.set('Cache-Control', 'no-store');
    if (!job) {
      res.status(404).json({ message: 'Job not found.' });
      return;
    }
    res.json({ data: job });
  } catch {
    res.status(503).json({ message: 'Job details are temporarily unavailable.' });
  }
}
