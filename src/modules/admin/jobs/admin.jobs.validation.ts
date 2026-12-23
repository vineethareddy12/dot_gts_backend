import { z } from 'zod';
import { applicationRequirementsSchema } from '../../recruitment/recruitment.requirements';

const itemList = z.array(z.string().trim().min(1).max(600)).max(30).default([]);
const validDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const jobFields = z.object({
  title: z.string().trim().min(1).max(150),
  department: z.string().trim().min(1).max(100),
  employmentType: z.enum(['Full-time', 'Internship', 'Part-time', 'Contract']),
  location: z.string().trim().min(1).max(100),
  workMode: z.enum(['Hybrid', 'On-site', 'Remote']),
  experience: z.string().trim().min(1).max(60),
  openings: z.number().int().min(1).max(10_000),
  salaryRange: z.string().trim().min(1).max(80).nullable().default(null),
  deadline: z.string().refine(validDate, 'Enter a valid YYYY-MM-DD date.').nullable().default(null),
  isFeatured: z.boolean().default(false),
  summary: z.string().trim().min(1).max(6000),
  responsibilities: itemList,
  qualifications: itemList,
  technicalSkills: itemList,
  applicationRequirements: applicationRequirementsSchema.optional(),
}).strict();

export const jobFilters = z.object({
  q: z.string().trim().max(150).optional(),
  status: z.enum(['draft', 'published', 'expired', 'closed']).optional(),
  department: z.string().trim().max(100).optional(),
  employmentType: z.string().trim().max(25).optional(),
  workMode: z.string().trim().max(25).optional(),
  location: z.string().trim().max(100).optional(),
  featured: z.enum(['true', 'false']).optional(),
});
export type JobFields = z.infer<typeof jobFields>;
export type JobFilters = z.infer<typeof jobFilters>;
