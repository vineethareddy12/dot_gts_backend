import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {applicantPhoneSchema} from '../applicant/auth/applicant.phone';
import {documentInput,readDocument} from './recruitment.validation';
import {notFound,RecruitmentError,transaction,type Queryable} from './recruitment.shared';
import {recordRecruitmentEvent} from './recruitment.interviews';
const line=(n:number)=>z.string().trim().min(1).max(n).refine(s=>!/[\x00-\x1f\x7f]/.test(s));
export const onboardingInviteInput=z.object({department:line(120),designation:line(120),location:line(120),employmentType:z.enum(['Full-Time','Part-Time','Contract','Intern']),reportingManager:z.string().trim().max(180).refine(s=>!/[\x00-\x1f\x7f]/.test(s)).default('')}).strict();
export const onboardingSubmitInput=documentInput.omit({kind:true}).extend({phone:applicantPhoneSchema,bloodGroup:z.enum(['A+','A-','B+','B-','AB+','AB-','O+','O-','Unknown']),emergencyContact:applicantPhoneSchema,consent:z.literal(true)}).strict();
type Staff={id:string;email:string;role:string};
type Invite=z.infer<typeof onboardingInviteInput>;
export type Onboarding={id:string;status:'INVITED'|'SUBMITTED'|'CANCELLED';designation:string;department:string;location:string;employmentType:string;reportingManager:string|null;joiningDate:string;invitedAt:string;submittedAt:string|null;employeeId:string|null;employeeStatus:string|null;employeeCode:string|null;fullName:string;email:string;phone:string|null};
const conflict=(code:string,message:string)=>new RecruitmentError(409,code,message);
async function hr(db:Queryable,a:Staff){if(!(await db.query("SELECT 1 FROM admin_users WHERE id=$1 AND lower(email)=lower($2) AND is_active AND role IN ('SUPER_ADMIN','HR_MANAGER') FOR SHARE",[a.id,a.email])).rows.length)throw new RecruitmentError(403,'HR_REQUIRED','An HR manager or super administrator is required.');}
async function lockApplication(db:Queryable,id:string,owner?:string){
 // Lock the account before the application so simultaneous invitations and submissions for different jobs serialize without deadlock.
 const a=(await db.query<{applicant_id:string;email:string;full_name:string}>("SELECT a.applicant_id,ac.email,a.profile_snapshot->>'fullName' AS full_name FROM applicant_applications a JOIN applicant_accounts ac ON ac.id=a.applicant_id AND ac.status='ACTIVE' WHERE a.id=$1"+(owner?' AND a.applicant_id=$2':''),owner?[id,owner]:[id])).rows[0];
 if(!a)throw notFound('Application');
 if(!(await db.query("SELECT id FROM applicant_accounts WHERE id=$1 AND status='ACTIVE' FOR UPDATE",[a.applicant_id])).rows[0])throw notFound('Application');
 await db.query('SELECT id FROM applicant_applications WHERE id=$1 FOR UPDATE',[id]);
 const offer=(await db.query<{id:string;joining_date:string}>("SELECT id,joining_date::text AS joining_date FROM applicant_offers WHERE application_id=$1 AND state='ACCEPTED' FOR SHARE",[id])).rows[0];
 if(!offer)throw conflict('ACCEPTED_OFFER_REQUIRED','The candidate must accept the offer before employee onboarding.');
 return {...a,offer};
}
async function lockInvitation(db:Queryable,id:string){return (await db.query<{id:string;status:string;offer_id:string;department:string;designation:string;location:string;employment_type:string;reporting_manager:string|null;joining_date:string;employee_id:string|null}>('SELECT id,status,offer_id,department,designation,location,employment_type,reporting_manager,joining_date::text AS joining_date,employee_id FROM applicant_onboarding WHERE application_id=$1 FOR UPDATE',[id])).rows[0];}
async function employeeExists(db:Queryable,email:string){return Boolean((await db.query('SELECT 1 FROM employees WHERE lower(email)=lower($1) LIMIT 1',[email])).rows[0]);}
async function stopInvitationMail(db:Queryable,app:string){await db.query("UPDATE applicant_recruitment_events SET email_status='NOT_APPLICABLE' WHERE application_id=$1 AND kind IN ('ONBOARDING_INVITED','ONBOARDING_CANCELLED') AND email_status IN ('PENDING','FAILED')",[app]);}
export async function currentOnboarding(db:Queryable,id:string):Promise<Onboarding|null>{
 return (await db.query<Onboarding>(`SELECT o.id,o.status,o.designation,o.department,o.location,o.employment_type AS "employmentType",o.reporting_manager AS "reportingManager",o.joining_date::text AS "joiningDate",o.invited_at AS "invitedAt",o.submitted_at AS "submittedAt",o.employee_id AS "employeeId",e.status AS "employeeStatus",CASE WHEN e.status='ACTIVE' AND e.id_card_status='GENERATED' THEN e.employee_code ELSE NULL END AS "employeeCode",a.profile_snapshot->>'fullName' AS "fullName",ac.email,a.profile_snapshot->>'phone' AS phone FROM applicant_onboarding o JOIN applicant_applications a ON a.id=o.application_id JOIN applicant_accounts ac ON ac.id=a.applicant_id LEFT JOIN employees e ON e.id=o.employee_id WHERE o.application_id=$1`,[id])).rows[0]??null;
}
export function inviteOnboarding(id:string,input:Invite,actor:Staff){return transaction(async db=>{
 await hr(db,actor);const a=await lockApplication(db,id);const old=await lockInvitation(db,id);
 if(old?.status==='SUBMITTED')throw conflict('ONBOARDING_SUBMITTED','An employee submission already exists.');
 if(old?.status==='INVITED'){if(old.department===input.department&&old.designation===input.designation&&old.location===input.location&&old.employment_type===input.employmentType&&(old.reporting_manager??'')===input.reportingManager)return;throw conflict('ONBOARDING_ALREADY_INVITED','Cancel the outstanding invitation before changing details.');}
 if(await employeeExists(db,a.email))throw conflict('EMPLOYEE_EXISTS','An employee with this email already exists. Review the Employee Directory; no duplicate was created.');
 if((await db.query("SELECT 1 FROM applicant_onboarding WHERE applicant_id=$1 AND status IN ('INVITED','SUBMITTED') AND application_id<>$2",[a.applicant_id,id])).rows[0])throw conflict('ONBOARDING_ALREADY_EXISTS','The applicant has a separate onboarding record.');
 if(!(await db.query('SELECT 1 FROM departments WHERE name=$1',[input.department])).rows[0])throw new RecruitmentError(400,'INVALID_DEPARTMENT','Select an existing department.');
 await stopInvitationMail(db,id);
 await db.query(`INSERT INTO applicant_onboarding(id,application_id,applicant_id,offer_id,designation,department,location,employment_type,reporting_manager,joining_date,status,invited_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'INVITED',$11)
 ON CONFLICT(application_id) DO UPDATE SET designation=EXCLUDED.designation,department=EXCLUDED.department,location=EXCLUDED.location,employment_type=EXCLUDED.employment_type,reporting_manager=EXCLUDED.reporting_manager,joining_date=EXCLUDED.joining_date,status='INVITED',invited_by=EXCLUDED.invited_by,invited_at=now(),cancelled_at=NULL`,[randomUUID(),id,a.applicant_id,a.offer.id,input.designation,input.department,input.location,input.employmentType,input.reportingManager||null,a.offer.joining_date,actor.id]);
 await recordRecruitmentEvent(db,id,null,'ONBOARDING_INVITED','Your employee onboarding form is ready. Sign in to My Applications to submit the remaining details and photo.');
});}
export function cancelOnboarding(id:string,actor:Staff){return transaction(async db=>{
 await hr(db,actor);await lockApplication(db,id);const i=await lockInvitation(db,id);
 if(i?.status==='CANCELLED')return;if(i?.status!=='INVITED')throw conflict('ONBOARDING_NOT_PENDING','Only an outstanding invitation can be cancelled.');
 await db.query("UPDATE applicant_onboarding SET status='CANCELLED',cancelled_at=now() WHERE id=$1",[i.id]);await stopInvitationMail(db,id);await recordRecruitmentEvent(db,id,null,'ONBOARDING_CANCELLED','Your employee onboarding invitation has been cancelled. Check My Applications for updates.');
});}
export function submitOnboarding(id:string,input:z.infer<typeof onboardingSubmitInput>,owner:string){
 const photo=readDocument({kind:'SUPPORTING_DOCUMENT',fileName:input.fileName,contentBase64:input.contentBase64});
 if(!photo||!['image/jpeg','image/png'].includes(photo.mimeType))throw new RecruitmentError(400,'INVALID_PHOTO','Upload a valid JPG or PNG photograph, up to 3 MiB.');
 return transaction(async db=>{
  const a=await lockApplication(db,id,owner);const i=await lockInvitation(db,id);
  if(i?.status==='SUBMITTED')return;if(!i||i.status!=='INVITED'||i.offer_id!==a.offer.id)throw conflict('ONBOARDING_NOT_INVITED','An active onboarding invitation is required.');
  if(await employeeExists(db,a.email))throw conflict('EMPLOYEE_EXISTS','An employee record already exists. Contact HR rather than submitting another.');
  const photoUrl='data:'+photo.mimeType+';base64,'+photo.content.toString('base64'),employeeId='emp_'+randomUUID();
  try{await db.query(`INSERT INTO employees(id,employee_code,full_name,email,phone,department,designation,employment_type,joining_date,location,reporting_manager,blood_group,emergency_contact,avatar_url,status,id_card_status,email_status,verification_token)
  VALUES($1,NULL,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'PENDING','NOT_GENERATED','NOT_SENT',NULL)`,[employeeId,a.full_name,a.email.trim().toLowerCase(),input.phone,i.department,i.designation,i.employment_type,i.joining_date,i.location,i.reporting_manager,input.bloodGroup,input.emergencyContact,photoUrl]);}catch(e){if((e as {code?:string}).code==='23505')throw conflict('EMPLOYEE_EXISTS','An employee record already exists. Contact HR.');throw e;}
  await db.query("UPDATE applicant_onboarding SET status='SUBMITTED',employee_id=$2,submitted_at=now() WHERE id=$1",[i.id,employeeId]);await stopInvitationMail(db,id);
  await recordRecruitmentEvent(db,id,null,'ONBOARDING_SUBMITTED','Your employee onboarding was submitted to HR. Your employee ID will be issued only after approval.',false);
 });
}
