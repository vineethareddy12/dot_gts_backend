import type { Request, Response } from 'express';
import { z } from 'zod';
import { getPublicJob, listPublicJobs } from './public.jobs.service';

const filter = z.string().trim().max(150).optional();
const filters = z.object({
  q: filter, department: filter, employmentType: filter, location: filter, workMode: filter,
  featured: z.enum(['true', 'false']).optional(),
});

export async function publicJobsList(req: Request, res: Response): Promise<void> {
  const result = filters.safeParse(req.query);
  if (!result.success) {
    res.status(400).json({ message: 'Invalid job filters.' });
    return;
  }
  const { featured, ...fields } = result.data;
  try {
    res.set('Cache-Control', 'no-store').json({ data: await listPublicJobs({ ...fields, featured: featured === 'true' }) });
  } catch {
    res.status(503).json({ message: 'Job listings are temporarily unavailable.' });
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
