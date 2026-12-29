import { z } from 'zod';
import { applicantPhoneSchema } from '../applicant/auth/applicant.phone';
import { documentKinds } from './recruitment.requirements';

export const MAX_FILE_BYTES = 3 * 1024 * 1024;
export const MAX_DOCUMENTS = 20;
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

export const applicationStatuses = ['SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'REJECTED'] as const;
export type ApplicationStatus = typeof applicationStatuses[number];
export const nextStatus: Record<ApplicationStatus, ApplicationStatus[]> = {
  SUBMITTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['SHORTLISTED', 'REJECTED'],
  SHORTLISTED: [],
  REJECTED: [],
};
export const routeId = z.string().uuid().transform((input) => input.toLowerCase());
// The job table uses a legacy VARCHAR(64) primary key. Preserve compatibility.
export const jobIdentifier = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const line = (max: number) => z.string().trim().max(max).refine(value => !/[\x00-\x1f\x7f]/.test(value));
const para = (max: number) => z.string().trim().max(max).refine(value => !/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/.test(value));
const webUrl = line(500).refine(value => { if (!value) return true; try {const u=new URL(value);return u.protocol==='https:' && !u.username && !u.password && Boolean(u.hostname);} catch {return false;} }, 'Enter a valid HTTPS URL.');
const optionalText = (schema: z.ZodType<string>) => schema.nullable().optional().transform(value => value === '' ? null : value);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).refine(value=>value >= '1900-01' && value <= new Date().toISOString().slice(0,7), 'Enter a valid employment month.');
export const employmentEntry = z.object({
  company: line(250).refine(value=>value.length>0),
  designation: line(150).refine(value=>value.length>0),
  startMonth: month,
  endMonth: month.nullable(),
  current: z.boolean(),
  responsibilities: para(2000).refine(value=>value.length>0),
}).strict().refine(value=>value.current ? value.endMonth===null : value.endMonth!==null && value.endMonth>=value.startMonth, 'Enter valid employment dates.');
export type EmploymentEntry = z.infer<typeof employmentEntry>;
export const employmentHistorySchema = z.array(employmentEntry).max(20);
export function employmentHistoryComplete(experienceYears:number|null,history:unknown) {
  const parsed=employmentHistorySchema.safeParse(history);
  return parsed.success && (!(experienceYears!==null&&experienceYears>0) || parsed.data.length>0);
}
export const profilePatch = z.object({
  fullName: z.string().trim().min(2).max(100).refine(value => !/[\x00-\x1f\x7f]/.test(value)).optional(),
  phone: applicantPhoneSchema.optional(),
  education: optionalText(para(500)),
  college: optionalText(line(250)),
  graduationYear: z.number().int().min(1900).max(2100).nullable().optional(),
  employer: optionalText(line(250)),
  linkedinUrl: optionalText(webUrl),
  githubUrl: optionalText(webUrl),
  portfolioUrl: optionalText(webUrl),
  skills: z.array(z.string().trim().min(1).max(60).refine(value => !/[\x00-\x1f\x7f]/.test(value))).max(30).optional()
    .transform(value => value && Array.from(new Map(value.map(skill => [skill.toLowerCase(), skill])).values())),
  experienceYears: z.number().min(0).max(60).multipleOf(0.1).nullable().optional(),
  location: optionalText(line(150)),
  noticePeriodDays: z.number().int().min(0).max(365).nullable().optional(),
  expectedSalaryAnnual: z.number().int().min(1).max(100000000).nullable().optional(),
  employmentHistory: employmentHistorySchema.optional(),
}).strict();
export type ProfilePatch = z.infer<typeof profilePatch>;

export const documentInput = z.object({
  kind: z.enum(documentKinds),
  fileName: z.string().trim().min(1).max(150).refine(value => !/[\\/\x00-\x1f\x7f]/.test(value) && value !== '.' && value !== '..'),
  contentBase64: z.string().min(4).max(Math.ceil(MAX_FILE_BYTES / 3) * 4)
    .refine(value => value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)),
}).strict();
export type DocumentInput = z.infer<typeof documentInput>;

export const applicationInput = z.object({
  jobId: jobIdentifier, resumeId: routeId, certificateIds: z.array(routeId).max(9).default([]),
  privacyAcknowledged: z.literal(true),
}).strict().refine(value => new Set([value.resumeId, ...value.certificateIds]).size === 1 + value.certificateIds.length);
export type ApplicationInput = z.infer<typeof applicationInput>;
export const statusInput = z.object({ status: z.enum(applicationStatuses) }).strict();
export const noteInput = z.object({ text: para(1000).refine(value => value.length > 0) }).strict();

export function readDocument(input: DocumentInput) {
  const content = Buffer.from(input.contentBase64, 'base64');
  if (content.length > MAX_FILE_BYTES || content.toString('base64') !== input.contentBase64) return null;
  const name = input.fileName.toLowerCase();
  const isPdf = /^%PDF-[12]\.\d[\r\n]/.test(content.subarray(0, 16).toString('ascii')) &&
    /%%EOF\s*$/.test(content.subarray(-1024).toString('latin1'));
  if (isPdf && name.endsWith('.pdf')) return { mimeType: 'application/pdf', content };
  if (input.kind === 'RESUME') return null;

  const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const pngEnd = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  if (name.endsWith('.png') && content.length >= 45 && content.subarray(0, 8).equals(pngHead) &&
      content.readUInt32BE(8) === 13 && content.subarray(12, 16).toString('ascii') === 'IHDR' &&
      content.readUInt32BE(16) > 0 && content.readUInt32BE(20) > 0 && content.subarray(-12).equals(pngEnd)) {
    return { mimeType: 'image/png', content };
  }
  if (/\.jpe?g$/.test(name) && content.length >= 10 && content[0] === 0xff && content[1] === 0xd8 &&
      content[2] === 0xff && content[content.length - 2] === 0xff && content[content.length - 1] === 0xd9) {
    return { mimeType: 'image/jpeg', content };
  }
  return null;
}
