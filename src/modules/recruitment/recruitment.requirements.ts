import { z } from 'zod';

export const profileRequirementFields = [
  'education', 'college', 'graduationYear', 'skills', 'experienceYears', 'employer',
  'location', 'linkedinUrl', 'noticePeriodDays', 'githubUrl', 'portfolioUrl', 'expectedSalaryAnnual',
] as const;
// Company-wide applicant policy. Salary, GitHub and portfolio are optional for every role.
export const mandatoryProfileFields = profileRequirementFields.filter(field=>field!=='githubUrl'&&field!=='portfolioUrl'&&field!=='expectedSalaryAnnual');
export const publicRequirementsSql = `jsonb_set(application_requirements, '{profileFields}', '${JSON.stringify(mandatoryProfileFields)}'::jsonb, true)`;
export const supportingDocumentKinds = ['CERTIFICATE', 'EDUCATIONAL_CERTIFICATE', 'INTERNSHIP_CERTIFICATE', 'EXPERIENCE_CERTIFICATE', 'SUPPORTING_DOCUMENT'] as const;
export const documentKinds = ['RESUME', ...supportingDocumentKinds] as const;
export type DocumentKind = typeof documentKinds[number];
export const applicationRequirementsSchema = z.object({
  profileFields: z.array(z.enum(profileRequirementFields)).max(profileRequirementFields.length)
    .default([]).transform(()=>[...mandatoryProfileFields]),
  documentKinds: z.array(z.enum(supportingDocumentKinds)).max(supportingDocumentKinds.length)
    .transform(values=>Array.from(new Set(values))).default([]),
}).strict();
export type ApplicationRequirements = z.infer<typeof applicationRequirementsSchema>;
export const emptyRequirements = ():ApplicationRequirements => ({profileFields:[...mandatoryProfileFields],documentKinds:[]});
export function requiredValuePresent(value:unknown) {
  if (Array.isArray(value)) return value.some(item=>typeof item==='string' && item.trim().length>0);
  if (typeof value==='number') return Number.isFinite(value);
  return typeof value==='string' && value.trim().length>0;
}
