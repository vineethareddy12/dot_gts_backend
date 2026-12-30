import { appointmentFields, type Appointment } from './recruitment.interviews';
import { z } from 'zod';
import { getDatabasePool } from '../../database/connection';
import { notFound, RecruitmentError, transaction, type Queryable } from './recruitment.shared';

export const roundTemplate = z.object({
  name: z.string().trim().min(1).max(80).refine(v=>!/[\x00-\x1f\x7f]/.test(v)),
}).strict();
export const pipelineInput = z.object({
  expectedVersion: z.number().int().min(0),
  rounds: z.array(roundTemplate).min(1).max(12),
}).strict().refine(v=>new Set(v.rounds.map(r=>r.name.toLowerCase())).size===v.rounds.length,'Round names must be unique.');
export type PipelineInput = z.infer<typeof pipelineInput>;
export type RoundTemplate = z.infer<typeof roundTemplate>;
export type PipelineTemplate = {version:number;rounds:RoundTemplate[];createdAt:string|null};
export type ApplicationPipeline = {version:number;startedAt:string;outcome:string;currentRound:number;rounds:Array<RoundTemplate & {position:number;status:string;appointment:Appointment|null}>};
type Staff = {id:string;email:string;role:string};
async function assertStaff(db:Queryable,actor:Staff) {
  const result=await db.query("SELECT 1 FROM admin_users WHERE id=$1 AND lower(email)=lower($2) AND is_active AND role IN ('SUPER_ADMIN','HR_MANAGER','RECRUITER') FOR SHARE",[actor.id,actor.email]);
  if(!result.rows.length)throw new RecruitmentError(403,'ADMIN_REQUIRED','An active recruitment administrator is required.');
}
async function latest(db:Queryable,jobId:string):Promise<PipelineTemplate>{
  const result=await db.query<PipelineTemplate>('SELECT version, rounds, created_at AS "createdAt" FROM job_recruitment_pipeline_versions WHERE job_id=$1 ORDER BY version DESC LIMIT 1',[jobId]);
  return result.rows[0]??{version:0,rounds:[],createdAt:null};
}
export async function jobPipeline(jobId:string) {
  const db=getDatabasePool();
  const job=await db.query<{id:string;title:string}>('SELECT id,title FROM job_postings WHERE id=$1',[jobId]);
  if(!job.rows[0])throw notFound('Job');
  const current=await latest(db,jobId);
  const counts=await db.query<{status:string;total:string}>('SELECT status,count(*)::text AS total FROM applicant_applications WHERE job_id=$1 GROUP BY status',[jobId]);
  const started=await db.query<{total:string}>('SELECT count(*)::text AS total FROM applicant_recruitment_processes WHERE job_id=$1',[jobId]);
  const recruitmentCounts=await db.query<{outcome:string;total:string}>('SELECT outcome,count(*)::text AS total FROM applicant_recruitment_processes WHERE job_id=$1 GROUP BY outcome',[jobId]);
  const offers=await db.query<{state:string;total:string}>(`SELECT state,count(*)::text AS total FROM (SELECT DISTINCT ON (o.application_id) CASE WHEN o.state='RELEASED' AND o.respond_by<=now() THEN 'EXPIRED' ELSE o.state END AS state FROM applicant_offers o JOIN applicant_applications a ON a.id=o.application_id WHERE a.job_id=$1 ORDER BY o.application_id,o.version DESC) newest GROUP BY state`,[jobId]);
  const onboarding=await db.query<{state:string;total:string}>(`SELECT CASE WHEN o.status='SUBMITTED' THEN COALESCE(e.status,'EMPLOYEE_UNAVAILABLE') ELSE o.status END AS state,count(*)::text AS total FROM applicant_onboarding o JOIN applicant_applications a ON a.id=o.application_id LEFT JOIN employees e ON e.id=o.employee_id WHERE a.job_id=$1 GROUP BY 1`,[jobId]);
  return {...job.rows[0],...current,onboardingCounts:Object.fromEntries(onboarding.rows.map(r=>[r.state,Number(r.total)])),offerCounts:Object.fromEntries(offers.rows.map(r=>[r.state,Number(r.total)])),recruitmentCounts:Object.fromEntries(recruitmentCounts.rows.map(r=>[r.outcome,Number(r.total)])),counts:Object.fromEntries(counts.rows.map(r=>[r.status,Number(r.total)])),interviewProcesses:Number(started.rows[0].total)};
}
export async function saveJobPipeline(jobId:string,input:PipelineInput,actor:Staff){
  await transaction(async db=>{
    await assertStaff(db,actor);
    // Serializes concurrent edits and assignment of a version at shortlisting.
    const job=await db.query('SELECT id FROM job_postings WHERE id=$1 FOR UPDATE',[jobId]);
    if(!job.rows.length)throw notFound('Job');
    const current=await latest(db,jobId);
    if(input.expectedVersion!==current.version)throw new RecruitmentError(409,'PIPELINE_VERSION_CONFLICT','The pipeline changed. Reload before editing.');
    if(JSON.stringify(input.rounds)===JSON.stringify(current.rounds))return;
    await db.query('INSERT INTO job_recruitment_pipeline_versions(job_id,version,rounds,created_by) VALUES($1,$2,$3::jsonb,$4)',[jobId,current.version+1,JSON.stringify(input.rounds),actor.id]);
  });
  return jobPipeline(jobId);
}
export async function getApplicationPipeline(db:Queryable,applicationId:string):Promise<ApplicationPipeline|null>{
  const r=await db.query<{version:number;rounds:RoundTemplate[];startedAt:string;currentRound:number;outcome:string}>(`SELECT p.pipeline_version AS version,v.rounds,p.started_at AS "startedAt",p.current_round AS "currentRound",p.outcome
     FROM applicant_recruitment_processes p JOIN job_recruitment_pipeline_versions v ON v.job_id=p.job_id AND v.version=p.pipeline_version WHERE p.application_id=$1`,[applicationId]);
  const row=r.rows[0]; if(!row)return null;
  const appointments=(await db.query<Appointment>('SELECT DISTINCT ON (round_position) '+appointmentFields+' FROM applicant_interviews WHERE application_id=$1 ORDER BY round_position,attempt DESC',[applicationId])).rows;
  const roundMap=new Map(appointments.map(a=>[a.roundPosition,a]));
  return {version:row.version,startedAt:row.startedAt,outcome:row.outcome,currentRound:row.currentRound,rounds:row.rounds.map((round,i)=>{
    const position=i+1,appointment=roundMap.get(position)??null;
    const status=row.outcome==='NOT_SELECTED'&&position>row.currentRound?'SKIPPED':appointment?.result??(appointment?.state==='CANCELLED'?'READY_TO_SCHEDULE':appointment?.state)??(position===row.currentRound&&row.outcome==='IN_PROGRESS'?'READY_TO_SCHEDULE':'UPCOMING');
    return {...round,position,status,appointment};
  })};
}
// Caller must hold application row lock. A configuration change never changes an assigned version.
export async function assignPipeline(db:Queryable,applicationId:string,jobId:string,actorId:string,required:boolean){
  const existing=await getApplicationPipeline(db,applicationId);
  if(existing)return existing;
  await db.query('SELECT id FROM job_postings WHERE id=$1 FOR SHARE',[jobId]);
  const template=await latest(db,jobId);
  if(template.version===0){
    if(required)throw new RecruitmentError(409,'PIPELINE_NOT_CONFIGURED','Configure interview rounds for this job first.');
    return null;
  }
  await db.query('INSERT INTO applicant_recruitment_processes(application_id,job_id,pipeline_version,started_by) VALUES($1,$2,$3,$4) ON CONFLICT(application_id) DO NOTHING',[applicationId,jobId,template.version,actorId]);
  return getApplicationPipeline(db,applicationId);
}
export async function startApplicationPipeline(applicationId:string,actor:Staff){
  return transaction(async db=>{
    await assertStaff(db,actor);
    const r=await db.query<{job_id:string;status:string}>('SELECT job_id,status FROM applicant_applications WHERE id=$1 FOR UPDATE',[applicationId]);
    const app=r.rows[0];if(!app)throw notFound('Application');
    if(app.status!=='SHORTLISTED')throw new RecruitmentError(409,'APPLICATION_NOT_SHORTLISTED','Only shortlisted applicants may enter the interview process.');
    return assignPipeline(db,applicationId,app.job_id,actor.id,true);
  });
}
