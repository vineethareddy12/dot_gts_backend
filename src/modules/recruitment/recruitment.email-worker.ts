import { getDatabasePool } from '../../database/connection';
import { env } from '../../config/env';
import { transaction } from './recruitment.shared';
import { deliverRecruitmentEmail } from './recruitment.interviews';
import { autoQueueRecruitmentEmail } from './recruitment-mail.config';
import {z} from 'zod';

type Message={id:string;kind:string;message:string;email:string;job_title:string;reference:string;scheduled_at:Date|string|null;duration_minutes:number|null;mode:string|null};
type Delivery={status:string;providerId:string|null};
type MailFn=(m:Message)=>Promise<Delivery>;

const deliveryPredicate=`
 ac.status='ACTIVE'
 AND lower(ac.email) !~ '[.](test|invalid|example|localhost)$'
 AND lower(ac.email) !~ '@example[.](com|org|net)$'
 AND (e.kind<>'OFFER_RELEASED' OR EXISTS(SELECT 1 FROM applicant_offers o WHERE o.id=e.offer_id AND o.state='RELEASED' AND o.respond_by>clock_timestamp()))
 AND (e.kind<>'ONBOARDING_INVITED' OR EXISTS(SELECT 1 FROM applicant_onboarding n WHERE n.application_id=a.id AND n.status='INVITED'))
`;

// Claim one committed, newly queued event at a time. Never resend a handled event;
// if the process dies after a send, the claim becomes UNKNOWN, not PENDING.
export async function drainRecruitmentEmailQueue(deliver:MailFn,limit=10){
 const pool=getDatabasePool();
 await pool.query("UPDATE applicant_recruitment_events SET email_status='UNKNOWN',email_claimed_at=null WHERE email_auto_queued AND email_status='SENDING' AND email_claimed_at<now()-interval '2 minutes'");
 await pool.query(`UPDATE applicant_recruitment_events e SET email_status='NOT_APPLICABLE'
   FROM applicant_applications a JOIN applicant_accounts ac ON ac.id=a.applicant_id
   WHERE e.application_id=a.id AND e.email_auto_queued AND e.email_status='PENDING' AND e.email_attempts=0
   AND NOT (${deliveryPredicate})`);
 let processed=0;
 for(let i=0;i<limit;i++){
  const message=await transaction(async db=>{
   const r=await db.query<Message>(`SELECT e.id,e.kind,e.message,ac.email,a.job_title,a.reference,i.scheduled_at,i.duration_minutes,i.mode
     FROM applicant_recruitment_events e JOIN applicant_applications a ON a.id=e.application_id JOIN applicant_accounts ac ON ac.id=a.applicant_id LEFT JOIN applicant_interviews i ON i.id=e.interview_id
     WHERE e.email_auto_queued AND e.email_status='PENDING' AND e.email_attempts=0 AND ${deliveryPredicate}
     ORDER BY e.created_at,e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED`);
   const row=r.rows[0];if(!row)return null;
   await db.query("UPDATE applicant_recruitment_events SET email_status='SENDING',email_attempts=email_attempts+1,email_claimed_at=now() WHERE id=$1",[row.id]);
   return row;
  });
  if(!message)break;
  let result:Delivery;
  try{result=await deliver(message);}catch{result={status:'UNKNOWN',providerId:null};}
  const status=['ACCEPTED','FAILED','UNKNOWN'].includes(result.status)?result.status:'UNKNOWN';
  await pool.query("UPDATE applicant_recruitment_events SET email_status=$2,email_message_id=$3,email_claimed_at=null,emailed_at=CASE WHEN $2='ACCEPTED' THEN now() ELSE null END WHERE id=$1 AND email_status='SENDING'",[message.id,status,result.providerId]);
  processed++;
 }
 return processed;
}

export function recruitmentMailContent(m:Message){
 const schedule=['INTERVIEW_SCHEDULED','INTERVIEW_RESCHEDULED'].includes(m.kind)&&m.scheduled_at;
 const subject=m.kind==='OFFER_RELEASED'?'GTSInfo: Your offer letter is issued':m.kind==='INTERVIEW_SCHEDULED'?'GTSInfo: Interview scheduled':m.kind==='INTERVIEW_RESCHEDULED'?'GTSInfo: Interview rescheduled':m.kind==='ROUND_RESULT'?'GTSInfo: Interview result update':m.kind==='ONBOARDING_INVITED'?'GTSInfo: Complete employee onboarding':'GTSInfo recruitment update';
 const detail=schedule?'\n\nInterview: '+new Date(m.scheduled_at!).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'})+' IST · '+m.duration_minutes+' minutes · '+(m.mode==='ONLINE'?'Online':m.mode==='IN_PERSON'?'In person':'Telephone'):'';
 const portalPath=m.kind.startsWith('OFFER_')?'/applicant/dashboard/offers' as const:'/applicant/dashboard/applications' as const;
 return {subject,message:m.message+detail,portalPath};
}
export function startRecruitmentEmailWorker(){
 if(env.NODE_ENV==='test'||!autoQueueRecruitmentEmail())return ()=>{};
 const key=process.env.APPLICANT_RESET_BREVO_API_KEY?.trim(),raw=process.env.APPLICANT_RESET_EMAIL_FROM?.trim()??'';
 const match=/^([^<>]*)<([^<>]+)>$/.exec(raw),senderEmail=(match?.[2]??raw).trim();
 if(!key||!z.string().email().safeParse(senderEmail).success){console.warn('Recruitment mail worker not started: email provider is not configured. New events remain queued.');return ()=>{};}
 let running=false,stopped=false;
 const run=async()=>{if(running||stopped)return;running=true;
  try{await drainRecruitmentEmailQueue(m=>deliverRecruitmentEmail({key,senderEmail,senderName:match?.[1].trim()||'GTSInfo Careers',email:m.email,jobTitle:m.job_title,reference:m.reference,...recruitmentMailContent(m),origin:env.FRONTEND_URL}));}
  catch{console.warn('Recruitment mail worker encountered a transient database error.');}
  finally{running=false;}
 };
 console.log('Recruitment email worker enabled for newly queued applicant notifications.');
 const timer=setInterval(()=>void run(),5000);timer.unref();void run();
 return()=>{stopped=true;clearInterval(timer);};
}
