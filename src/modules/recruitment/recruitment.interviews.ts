import { autoQueueRecruitmentEmail } from './recruitment-mail.config';
import type { PageRequest } from '../../shared/pagination';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { getDatabasePool } from '../../database/connection';
import { notFound, RecruitmentError, transaction, collectPage, type Queryable } from './recruitment.shared';
import { routeId } from './recruitment.validation';
import { env } from '../../config/env';

const line=(n:number)=>z.string().trim().min(1).max(n).refine(v=>!/[\x00-\x1f\x7f]/.test(v));
const optional=(n:number)=>z.string().trim().max(n).refine(v=>!/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/.test(v)).default('');
const zone=z.string().max(80).refine(v=>{try{new Intl.DateTimeFormat('en',{timeZone:v});return true;}catch{return false;}});
export const scheduleInput=z.object({requestId:routeId,roundPosition:z.number().int().min(1).max(12),replacesId:routeId.nullable().default(null),
  scheduledAt:z.string().datetime({offset:true}),durationMinutes:z.number().int().min(5).max(240),timezone:zone,mode:z.enum(['ONLINE','IN_PERSON','TELEPHONE']),
  location:line(500),interviewer:line(200),instructions:optional(2000),
}).strict().refine(v=>v.mode!=='ONLINE'||(()=>{try{const u=new URL(v.location);return u.protocol==='https:'&&!!u.hostname&&!u.username&&!u.password;}catch{return false;}})(),'Online interviews require an HTTPS meeting link.');
export type ScheduleInput=z.infer<typeof scheduleInput>;
export const bulkInput=z.object({items:z.array(z.object({applicationId:routeId,schedule:scheduleInput}).strict()).min(1).max(10)}).strict()
  .refine(v=>new Set(v.items.map(i=>i.applicationId)).size===v.items.length&&new Set(v.items.map(i=>i.schedule.requestId)).size===v.items.length,'Each candidate must be listed once.');
export const responseInput=z.object({action:z.enum(['ACCEPT','REQUEST_RESCHEDULE']),note:optional(1000)}).strict().refine(v=>v.action==='ACCEPT'||v.note.length>0,'Give a reason for requesting rescheduling.');
export const resultInput=z.object({result:z.enum(['PASSED','FAILED','ON_HOLD','NO_SHOW']),feedback:optional(2000).refine(v=>v.length>0)}).strict();
export const finalInput=z.object({outcome:z.enum(['SELECTED','NOT_SELECTED'])}).strict();
type Staff={id:string;email:string;role:string};
type Process={application_id:string;applicant_id:string;job_id:string;job_title:string;status:string;current_round:number;outcome:string;rounds:{name:string}[]};
export const appointmentFields='id, round_position AS "roundPosition", attempt, scheduled_at AS "scheduledAt", duration_minutes AS "durationMinutes", timezone, mode, location, interviewer, instructions, state, result, response_note AS "responseNote"';
export interface Appointment {id:string;roundPosition:number;attempt:number;scheduledAt:string;durationMinutes:number;timezone:string;mode:string;location:string;interviewer:string;instructions:string;state:string;result:string|null;responseNote:string|null}
const fail=(code:string,msg:string)=>new RecruitmentError(409,code,msg);
async function staff(db:Queryable,a:Staff){if(!(await db.query("SELECT 1 FROM admin_users WHERE id=$1 AND lower(email)=lower($2) AND is_active AND role IN ('SUPER_ADMIN','HR_MANAGER','RECRUITER') FOR SHARE",[a.id,a.email])).rows.length)throw new RecruitmentError(403,'ADMIN_REQUIRED','An active recruitment administrator is required.');}
async function lockProcess(db:Queryable,id:string,owner?:string):Promise<Process>{
  const app=await db.query<{id:string;applicant_id:string;job_id:string;job_title:string;status:string}>('SELECT id,applicant_id,job_id,job_title,status FROM applicant_applications WHERE id=$1'+(owner?' AND applicant_id=$2':'')+' FOR UPDATE',owner?[id,owner]:[id]);
  if(!app.rows[0])throw notFound('Application');
  const p=await db.query<{current_round:number;outcome:string;rounds:{name:string}[]}>(`SELECT p.current_round,p.outcome,v.rounds FROM applicant_recruitment_processes p JOIN job_recruitment_pipeline_versions v ON v.job_id=p.job_id AND v.version=p.pipeline_version WHERE p.application_id=$1 FOR UPDATE OF p`,[id]);
  if(!p.rows[0]||app.rows[0].status!=='SHORTLISTED')throw fail('PIPELINE_REQUIRED','Start the interview process for this shortlisted application first.');
  return {...app.rows[0],application_id:id,...p.rows[0]};
}
export async function latestAppointment(db:Queryable,id:string,position:number):Promise<Appointment|null>{
  return (await db.query<Appointment>('SELECT '+appointmentFields+' FROM applicant_interviews WHERE application_id=$1 AND round_position=$2 ORDER BY attempt DESC LIMIT 1',[id,position])).rows[0]??null;
}
export async function recordRecruitmentEvent(db:Queryable,applicationId:string,interviewId:string|null,kind:string,message:string,mail=true){
  await db.query('INSERT INTO applicant_recruitment_events(id,application_id,interview_id,kind,message,email_status,email_auto_queued) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),applicationId,interviewId,kind,message,mail?'PENDING':'NOT_APPLICABLE',mail&&autoQueueRecruitmentEmail()]);
}
function active(p:Process,position:number){
  if(p.outcome!=='IN_PROGRESS'||position!==p.current_round)throw fail('ROUND_NOT_ACTIVE','This is not the active interview round.');
}
async function scheduleLocked(db:Queryable,p:Process,input:ScheduleInput,actor:Staff){
  const replay=await db.query<Appointment>('SELECT '+appointmentFields+' FROM applicant_interviews WHERE id=$1 AND application_id=$2',[input.requestId,p.application_id]);
  if(replay.rows[0])return replay.rows[0];
  active(p,input.roundPosition);
  const start=new Date(input.scheduledAt);
  if(start.getTime()<=Date.now()||start.getTime()>Date.now()+366*86400000)throw new RecruitmentError(400,'INVALID_SCHEDULE','Choose a future interview time within one year.');
  const prior=await latestAppointment(db,p.application_id,p.current_round);
  if((prior?.id??null)!==input.replacesId)throw fail('SCHEDULE_CHANGED','The interview changed; refresh before scheduling.');
  if(prior&&prior.result==='PASSED')throw fail('ROUND_COMPLETED','This round has completed.');
  if(prior&&prior.attempt>=20)throw fail('ATTEMPT_LIMIT','This round has reached its rescheduling limit.');
  // Serialize appointment writes; prevent two simultaneous requests from booking
  // the same applicant or identical named panel for overlapping times.
  await db.query('LOCK TABLE applicant_interviews IN SHARE ROW EXCLUSIVE MODE');
  const conflict=await db.query(`SELECT 1 FROM applicant_interviews i JOIN applicant_applications a ON a.id=i.application_id
    WHERE i.state IN ('SCHEDULED','ACCEPTED','RESCHEDULE_REQUESTED')
    AND ($1::uuid IS NULL OR i.id<>$1)
    AND (a.applicant_id=$2 OR lower(btrim(i.interviewer))=lower(btrim($3)))
    AND i.scheduled_at < $4::timestamptz
    AND i.scheduled_at+(i.duration_minutes * interval '1 minute') > $5::timestamptz LIMIT 1`,
    [prior?.id??null,p.applicant_id,input.interviewer,new Date(start.getTime()+input.durationMinutes*60000).toISOString(),start.toISOString()]);
  if(conflict.rows.length)throw fail('SCHEDULE_CONFLICT','The applicant or interviewer already has an overlapping appointment.');

  // Preserve previous appointments as history. Only the latest can be responded to.
  if(prior&&['SCHEDULED','ACCEPTED','RESCHEDULE_REQUESTED'].includes(prior.state)){
    await db.query("UPDATE applicant_interviews SET state='SUPERSEDED',updated_at=now() WHERE id=$1",[prior.id]);
    // A superseded event must not be mailed as a current invitation.
    await db.query("UPDATE applicant_recruitment_events SET email_status='NOT_APPLICABLE' WHERE interview_id=$1 AND email_status IN ('PENDING','FAILED')",[prior.id]);
  }
  const r=await db.query<Appointment>(`INSERT INTO applicant_interviews(id,application_id,round_position,attempt,scheduled_at,duration_minutes,timezone,mode,location,interviewer,instructions,state,created_by)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'SCHEDULED',$12) RETURNING `+appointmentFields,[input.requestId,p.application_id,p.current_round,(prior?.attempt??0)+1,start.toISOString(),input.durationMinutes,input.timezone,input.mode,input.location,input.interviewer,input.instructions,actor.id]);
  await recordRecruitmentEvent(db,p.application_id,input.requestId,prior?'INTERVIEW_RESCHEDULED':'INTERVIEW_SCHEDULED',p.rounds[p.current_round-1].name+' '+(prior?'has been rescheduled.':'has been scheduled.')+' Open My Applications for the latest interview details.');
  return r.rows[0];
}
export function scheduleInterview(id:string,input:ScheduleInput,actor:Staff){return transaction(async db=>{await staff(db,actor);return scheduleLocked(db,await lockProcess(db,id),input,actor);});}
export function scheduleBulk(jobId:string,items:z.infer<typeof bulkInput>['items'],actor:Staff){return transaction(async db=>{
  await staff(db,actor);
  const ordered=[...items].sort((a,b)=>a.applicationId.localeCompare(b.applicationId));
  const locked:Process[]=[];
  for(const item of ordered){const p=await lockProcess(db,item.applicationId);if(p.job_id!==jobId)throw fail('WRONG_JOB','Every candidate must belong to the selected job.');locked.push(p);}
  const times=items.map(i=>({start:new Date(i.schedule.scheduledAt).getTime(),end:new Date(i.schedule.scheduledAt).getTime()+i.schedule.durationMinutes*60000})).sort((a,b)=>a.start-b.start);
  if(times.some((t,i)=>i>0&&t.start<times[i-1].end))throw fail('OVERLAPPING_SLOTS','Bulk individual interview slots cannot overlap.');
  const results=[];for(let i=0;i<ordered.length;i++)results.push(await scheduleLocked(db,locked[i],ordered[i].schedule,actor));
  return results;
});}
async function exactCurrent(db:Queryable,p:Process,interviewId:string){
  active(p,p.current_round);
  const latest=await latestAppointment(db,p.application_id,p.current_round);
  if(!latest||latest.id!==interviewId)throw fail('SCHEDULE_CHANGED','This interview was replaced. Refresh to see the current schedule.');
  return latest;
}
export function respondInterview(id:string,interviewId:string,input:z.infer<typeof responseInput>,owner:string){return transaction(async db=>{
  const p=await lockProcess(db,id,owner),a=await exactCurrent(db,p,interviewId);
  const target=input.action==='ACCEPT'?'ACCEPTED':'RESCHEDULE_REQUESTED';
  if(a.state===target)return a;
  if(a.state!=='SCHEDULED'&&!(a.state==='ACCEPTED'&&target==='RESCHEDULE_REQUESTED'))throw fail('INVALID_INTERVIEW_STATE','This appointment no longer accepts a response.');
  if(new Date(a.scheduledAt).getTime()<=Date.now())throw fail('INTERVIEW_STARTED','This appointment has already started.');
  await db.query('UPDATE applicant_interviews SET state=$2,response_note=$3,updated_at=now() WHERE id=$1',[a.id,target,input.note||null]);
  await recordRecruitmentEvent(db,id,a.id,target,input.action==='ACCEPT'?'Your interview invitation was accepted.':'Your rescheduling request was recorded.',true);
  return latestAppointment(db,id,p.current_round);
});}
export function cancelInterview(id:string,interviewId:string,actor:Staff){return transaction(async db=>{
  await staff(db,actor);const p=await lockProcess(db,id),a=await exactCurrent(db,p,interviewId);
  if(a.state==='CANCELLED')return a;
  if(!['SCHEDULED','ACCEPTED','RESCHEDULE_REQUESTED'].includes(a.state))throw fail('INVALID_INTERVIEW_STATE','This interview cannot be cancelled.');
  await db.query("UPDATE applicant_interviews SET state='CANCELLED',updated_at=now() WHERE id=$1",[a.id]);
  await db.query("UPDATE applicant_recruitment_events SET email_status='NOT_APPLICABLE' WHERE interview_id=$1 AND email_status IN ('PENDING','FAILED')",[a.id]);
  await recordRecruitmentEvent(db,id,a.id,'INTERVIEW_CANCELLED','Your '+p.rounds[p.current_round-1].name+' appointment was cancelled. The recruitment team will update the portal.');
  return latestAppointment(db,id,p.current_round);
});}
export function recordResult(id:string,interviewId:string,input:z.infer<typeof resultInput>,actor:Staff){return transaction(async db=>{
  await staff(db,actor);const p=await lockProcess(db,id);
  const previous=await db.query<{result:string|null}>('SELECT result FROM applicant_interviews WHERE id=$1 AND application_id=$2',[interviewId,id]);
  if(previous.rows[0]?.result===input.result)return;
  const a=await exactCurrent(db,p,interviewId);
  if(!['SCHEDULED','ACCEPTED'].includes(a.state)||new Date(a.scheduledAt).getTime()>Date.now())throw fail('INTERVIEW_NOT_COMPLETED','Record the result after the interview time, not before.');
  await db.query("UPDATE applicant_interviews SET state='COMPLETED',result=$2,feedback=$3,updated_at=now() WHERE id=$1",[a.id,input.result,input.feedback]);
  await db.query("UPDATE applicant_recruitment_events SET email_status='NOT_APPLICABLE' WHERE interview_id=$1 AND email_status IN ('PENDING','FAILED')",[a.id]);
  if(input.result==='PASSED'){
    if(p.current_round<p.rounds.length)await db.query('UPDATE applicant_recruitment_processes SET current_round=current_round+1 WHERE application_id=$1',[id]);
    else await db.query("UPDATE applicant_recruitment_processes SET outcome='AWAITING_FINAL_SELECTION' WHERE application_id=$1",[id]);
  }else if(input.result==='FAILED')await db.query("UPDATE applicant_recruitment_processes SET outcome='NOT_SELECTED' WHERE application_id=$1",[id]);
  await recordRecruitmentEvent(db,id,a.id,'ROUND_RESULT',p.rounds[p.current_round-1].name+': '+({PASSED:'Passed',FAILED:'Not selected',ON_HOLD:'On hold',NO_SHOW:'Attendance not recorded'} as const)[input.result]+'. Check My Applications for your next step.');
});}
export function finalSelection(id:string,outcome:'SELECTED'|'NOT_SELECTED',actor:Staff){return transaction(async db=>{
  await staff(db,actor);const p=await lockProcess(db,id);
  if(p.outcome===outcome)return;
  if(p.outcome!=='AWAITING_FINAL_SELECTION')throw fail('ROUNDS_INCOMPLETE','All required rounds must pass before making the final selection.');
  await db.query('UPDATE applicant_recruitment_processes SET outcome=$2 WHERE application_id=$1',[id,outcome]);
  await recordRecruitmentEvent(db,id,null,'FINAL_SELECTION',outcome==='SELECTED'?'You have been selected. The recruitment team will update the offer details.':'You were not selected for this role.');
});}
export async function recruitmentEvents(db:Queryable,id:string,admin:boolean){
  const fields='id, kind, message, created_at AS "createdAt"'+(admin?', email_status AS "emailStatus", email_attempts AS "emailAttempts", emailed_at AS "emailedAt", email_auto_queued AS "autoQueued"':'');
  return (await db.query('SELECT '+fields+' FROM applicant_recruitment_events WHERE application_id=$1 ORDER BY created_at DESC,id DESC LIMIT 10',[id])).rows;
}
export async function reviewHistory(db:Queryable,id:string){
  return (await db.query('SELECT '+appointmentFields+',feedback FROM applicant_interviews WHERE application_id=$1 ORDER BY created_at DESC,id DESC LIMIT 10',[id])).rows;
}
export async function sendEventEmail(applicationId:string,eventId:string,actor:Staff){
  // Admin invokes this explicitly after reviewing a portal event. Never send in tests.
  const key=process.env.APPLICANT_RESET_BREVO_API_KEY?.trim(),raw=process.env.APPLICANT_RESET_EMAIL_FROM?.trim()??'';
  const match=/^([^<>]*)<([^<>]+)>$/.exec(raw);
  const senderEmail=(match?.[2]??raw).trim();
  if(env.NODE_ENV==='test'||!key||!z.string().email().safeParse(senderEmail).success)throw new RecruitmentError(503,'EMAIL_NOT_CONFIGURED','Recruitment email is not configured.');
  const claimed=await transaction(async db=>{
    await staff(db,actor);
    const row=(await db.query<{id:string;message:string;email_status:string;email_attempts:number;email:string;job_title:string;reference:string}>(`SELECT e.id,e.message,e.email_status,e.email_attempts,ac.email,a.job_title,a.reference FROM applicant_recruitment_events e JOIN applicant_applications a ON a.id=e.application_id JOIN applicant_accounts ac ON ac.id=a.applicant_id WHERE e.id=$1 AND a.id=$2 AND ac.status='ACTIVE' AND (e.kind<>'OFFER_RELEASED' OR EXISTS (SELECT 1 FROM applicant_offers o WHERE o.id=e.offer_id AND o.state='RELEASED' AND o.respond_by>clock_timestamp())) AND (e.kind<>'ONBOARDING_INVITED' OR EXISTS (SELECT 1 FROM applicant_onboarding n WHERE n.application_id=a.id AND n.status='INVITED')) FOR UPDATE OF e`,[eventId,applicationId])).rows[0];
    if(!row)throw notFound('Notification');
    if(!['PENDING','FAILED'].includes(row.email_status))throw fail('EMAIL_ALREADY_HANDLED','This email has already been sent, is pending confirmation, or is no longer applicable.');
    if(row.email_attempts>=5)throw fail('EMAIL_ATTEMPT_LIMIT','Email retry limit reached. Check the provider before trying again.');
    await db.query("UPDATE applicant_recruitment_events SET email_status='SENDING',email_attempts=email_attempts+1,email_claimed_at=now() WHERE id=$1",[eventId]);
    return row;
  });
  const {status,providerId}=await deliverRecruitmentEmail({key,senderEmail,senderName:match?.[1].trim()||'GTSInfo Careers',email:claimed.email,jobTitle:claimed.job_title,reference:claimed.reference,message:claimed.message,origin:env.FRONTEND_URL});
  await getDatabasePool().query("UPDATE applicant_recruitment_events SET email_status=$2,email_message_id=$3,email_claimed_at=null,emailed_at=CASE WHEN $2='ACCEPTED' THEN now() ELSE null END WHERE id=$1 AND email_status='SENDING'",[eventId,status,providerId]);
  return {status};
}

export async function deliverRecruitmentEmail(input:{key:string;senderEmail:string;senderName:string;email:string;jobTitle:string;reference:string;message:string;origin:string;subject?:string;portalPath?:'/applicant/dashboard/applications'|'/applicant/dashboard/offers'},request:typeof fetch=fetch){
  let status='UNKNOWN',providerId:string|null=null;
  try{
    const response=await request('https://api.brevo.com/v3/smtp/email',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'api-key':input.key,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({sender:{name:input.senderName,email:input.senderEmail},to:[{email:input.email}],subject:input.subject??'GTSInfo recruitment update',textContent:input.message+'\n\nJob: '+input.jobTitle+'\nApplication: '+input.reference+'\nSign in: '+new URL(input.portalPath??'/applicant/dashboard/applications',input.origin).href})});
    if(response.ok){const payload=await response.json();if(typeof payload.messageId==='string'&&payload.messageId){status='ACCEPTED';providerId=payload.messageId.slice(0,200);}}
    else if(response.status>=400&&response.status<500)status='FAILED';
  }catch{/* Network errors have uncertain delivery; prevent automatic duplicate sends. */}
  return {status,providerId};
}

export async function pageRecruitmentEvents(id:string,page:PageRequest,admin:boolean,owner?:string){
 const db=getDatabasePool();
 if(!(await db.query('SELECT 1 FROM applicant_applications WHERE id=$1'+(owner?' AND applicant_id=$2':''),owner?[id,owner]:[id])).rows.length)throw notFound('Application');
 const fields='id,kind,message,created_at AS "createdAt"'+(admin?',email_status AS "emailStatus",email_attempts AS "emailAttempts",emailed_at AS "emailedAt",email_auto_queued AS "autoQueued"':'');
 return collectPage(db,page,{select:fields,from:'applicant_recruitment_events',where:'application_id=$1',values:[id],sort:'created_at DESC,id ASC',sortColumn:'createdAt'});
}
export async function pageInterviewHistory(id:string,page:PageRequest){
 const db=getDatabasePool();
 if(!(await db.query('SELECT 1 FROM applicant_applications WHERE id=$1',[id])).rows.length)throw notFound('Application');
 return collectPage(db,page,{select:appointmentFields+',feedback,created_at AS "createdAt"',from:'applicant_interviews',where:'application_id=$1',values:[id],sort:'created_at DESC,id ASC',sortColumn:'createdAt'});
}
