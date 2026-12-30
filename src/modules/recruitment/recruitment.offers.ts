import { autoQueueRecruitmentEmail } from './recruitment-mail.config';
import { makeOfferPdf, offerReference, type OfferSnapshot } from './offer-pdf';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDatabasePool } from '../../database/connection';
import { collectPage, notFound, RecruitmentError, transaction, type Queryable } from './recruitment.shared';
import { documentInput, readDocument, routeId } from './recruitment.validation';
import type { PrivateFile } from './recruitment.profile';
import type { PageRequest } from '../../shared/pagination';

const nonblank=(max:number)=>z.string().trim().min(1).max(max).refine(s=>!/[\x00-\x1f\x7f]/.test(s));
export const offerInput=documentInput.omit({kind:true}).extend({
 requestId:routeId, designation:nonblank(150), joiningDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;}),
 respondBy:z.string().datetime({offset:true}), annualCtc:z.number().int().positive().max(100000000).nullable(),revisionReason:z.string().trim().max(500).optional(),
}).strict();
export const generatedOfferInput=offerInput.omit({fileName:true,contentBase64:true,annualCtc:true}).extend({
 terms:z.object({department:nonblank(120),employmentType:z.enum(['Full-Time','Part-Time','Contract','Internship']),compensationBasis:z.enum(['ANNUAL_CTC','MONTHLY_SALARY','MONTHLY_STIPEND']),compensationAmount:z.number().int().positive().max(100000000),location:nonblank(180),workMode:z.enum(['On-site','Hybrid','Remote']),probation:z.string().trim().max(150),terms:z.string().trim().min(10).max(6000).refine(s=>!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)),signatoryName:nonblank(150),signatoryDesignation:nonblank(150),applicantAddress:z.string().trim().max(400).optional()}).strict()
}).strict().refine(v=>v.terms.employmentType==='Internship'?v.terms.compensationBasis==='MONTHLY_STIPEND':v.terms.compensationBasis!=='MONTHLY_STIPEND','Select compensation appropriate to the employment type.');
export const offerDecision=z.object({action:z.enum(['ACCEPT','DECLINE']),note:z.string().trim().max(1000).default('')}).strict();
export type OfferInput=z.infer<typeof offerInput>;
type Staff={id:string;email:string;role:string};
type State='DRAFT'|'RELEASED'|'ACCEPTED'|'DECLINED'|'WITHDRAWN';
export type Offer={id:string;version:number;designation:string;joiningDate:string;respondBy:string;annualCtc:number|null;fileName:string;sizeBytes:number;state:State;createdAt:string;releasedAt:string|null;respondedAt:string|null;responseNote:string|null;expired:boolean};
const fields=`id,version,designation,joining_date::text AS "joiningDate",respond_by AS "respondBy",annual_ctc AS "annualCtc",file_name AS "fileName",size_bytes AS "sizeBytes",state,created_at AS "createdAt",released_at AS "releasedAt",responded_at AS "respondedAt",response_note AS "responseNote", (state=\'RELEASED\' AND respond_by<=now()) AS expired`;
const adminFields=fields+',revision_reason AS "revisionReason",(generated_snapshot IS NOT NULL) AS generated,(SELECT name FROM admin_users WHERE id=applicant_offers.created_by) AS "preparedBy",(SELECT name FROM admin_users WHERE id=applicant_offers.released_by) AS "issuedBy"';
const conflict=(code:string,message:string)=>new RecruitmentError(409,code,message);
async function staff(db:Queryable,a:Staff){
 if(!(await db.query("SELECT 1 FROM admin_users WHERE id=$1 AND lower(email)=lower($2) AND is_active AND role IN ('SUPER_ADMIN','HR_MANAGER','RECRUITER') FOR SHARE",[a.id,a.email])).rows.length)throw new RecruitmentError(403,'ADMIN_REQUIRED','An active recruitment administrator is required.');
}
async function lockSelection(db:Queryable,id:string,owner?:string){
 const app=(await db.query('SELECT id FROM applicant_applications WHERE id=$1'+(owner?' AND applicant_id=$2':'')+' FOR UPDATE',owner?[id,owner]:[id])).rows[0];
 if(!app)throw notFound('Application');
 const p=(await db.query<{outcome:string}>('SELECT outcome FROM applicant_recruitment_processes WHERE application_id=$1 FOR UPDATE',[id])).rows[0];
 if(p?.outcome!=='SELECTED')throw conflict('OFFER_NOT_ELIGIBLE','Finalize selection before releasing an offer.');
}
async function latest(db:Queryable,id:string,visibleOnly=false):Promise<Offer|null>{
 return (await db.query<Offer>('SELECT '+fields+' FROM applicant_offers WHERE application_id=$1'+(visibleOnly?" AND released_at IS NOT NULL":"")+' ORDER BY version DESC LIMIT 1',[id])).rows[0]??null;
}
export const currentOffer=async(db:Queryable,id:string,admin:boolean)=>admin?((await db.query('SELECT '+adminFields+' FROM applicant_offers WHERE application_id=$1 ORDER BY version DESC LIMIT 1',[id])).rows[0]??null):latest(db,id,true);
function dateValid(input:{respondBy:string;joiningDate:string}){
 if(new Date(input.respondBy).getTime()<=Date.now())throw new RecruitmentError(400,'OFFER_DEADLINE','Choose a future response deadline.');
 if(input.joiningDate<new Date(new Date(input.respondBy).getTime()+19800000).toISOString().slice(0,10))throw new RecruitmentError(400,'OFFER_JOINING_DATE','Joining date must not precede the response deadline.');
}
async function event(db:Queryable,applicationId:string,offerId:string,kind:string,message:string,mail:boolean){
 await db.query('INSERT INTO applicant_recruitment_events(id,application_id,offer_id,kind,message,email_status,email_auto_queued) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),applicationId,offerId,kind,message,mail?'PENDING':'NOT_APPLICABLE',mail&&autoQueueRecruitmentEmail()]);
}
async function auditOffer(db:Queryable,actor:Staff,id:string,action:string,title:string,details:string){
 await db.query("INSERT INTO audit_logs(id,category,action,actor_id,actor_name,actor_role,target_type,target_id,target_title,details) SELECT $1,'OFFER',$2,id,name,role,'OFFER',$3,$4,$5 FROM admin_users WHERE id=$6",[randomUUID(),action,id,title,details,actor.id]);
}
async function stopOldMail(db:Queryable,id:string){
 await db.query("UPDATE applicant_recruitment_events SET email_status='NOT_APPLICABLE' WHERE offer_id=$1 AND kind='OFFER_RELEASED' AND email_status IN ('PENDING','FAILED')",[id]);
}
export function createOffer(applicationId:string,input:OfferInput,actor:Staff){return uploadedOffer(applicationId,input,actor,false);}
export function issueUploadedOffer(applicationId:string,input:OfferInput,actor:Staff){return uploadedOffer(applicationId,input,actor,true);}
function uploadedOffer(applicationId:string,input:OfferInput,actor:Staff,issue:boolean){
 const doc=readDocument({kind:'RESUME',fileName:input.fileName,contentBase64:input.contentBase64});
 if(!doc)throw new RecruitmentError(400,'INVALID_OFFER_PDF','Upload a valid PDF offer letter, up to 3 MiB.');
 return transaction(async db=>{
  await staff(db,actor);await lockSelection(db,applicationId);
  const replay=(await db.query('SELECT id,released_at FROM applicant_offers WHERE application_id=$1 AND id=$2',[applicationId,input.requestId])).rows[0];
  if(replay){if(issue&&!replay.released_at)throw conflict('OFFER_EXISTS','This request is already a private draft. Review and issue that draft.');return;}
  dateValid(input);
  const old=await latest(db,applicationId);
  if(old&&['DRAFT','RELEASED','ACCEPTED'].includes(old.state))throw conflict('OFFER_EXISTS','Withdraw the current draft or outstanding offer before preparing another. An accepted offer cannot be overwritten.');
  const version=(old?.version??0)+1;
  if(old&&!input.revisionReason?.trim())throw new RecruitmentError(400,'REVISION_REASON_REQUIRED','Enter a reason for the new offer version.');
  if(version>10)throw conflict('OFFER_VERSION_LIMIT','Maximum 10 offer versions per application.');
  await db.query("INSERT INTO applicant_offers(id,application_id,version,designation,joining_date,respond_by,annual_ctc,file_name,size_bytes,content,state,created_by,revision_reason,released_at,released_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$13,$11,$12,CASE WHEN $13::text='RELEASED' THEN now() ELSE null END,$14)",[input.requestId,applicationId,version,input.designation,input.joiningDate,input.respondBy,input.annualCtc,input.fileName,doc.content.length,doc.content,actor.id,input.revisionReason||null,issue?'RELEASED':'DRAFT',issue?actor.id:null]);
  await auditOffer(db,actor,input.requestId,issue?'OFFER_ISSUED':'OFFER_DRAFT_CREATED',input.designation,'Version '+version+(issue?' uploaded and issued':' uploaded as private draft'));
  if(issue)await event(db,applicationId,input.requestId,'OFFER_RELEASED','Your offer letter is available. Sign in to review the PDF and respond before the deadline.',true);
 });
}
export function createGeneratedOffer(applicationId:string,input:z.infer<typeof generatedOfferInput>,actor:Staff){
 return transaction(async db=>{
  await staff(db,actor);await lockSelection(db,applicationId);
  if((await db.query('SELECT id FROM applicant_offers WHERE application_id=$1 AND id=$2',[applicationId,input.requestId])).rows.length)return;
  dateValid(input);const old=await latest(db,applicationId);
  if(old&&['DRAFT','RELEASED','ACCEPTED'].includes(old.state))throw conflict('OFFER_EXISTS','Withdraw an outstanding offer before creating another version. Accepted offers cannot be overwritten.');
  const version=(old?.version??0)+1;
  if(version>10)throw conflict('OFFER_VERSION_LIMIT','Maximum 10 offer versions per application.');
  if(old&&!input.revisionReason?.trim())throw new RecruitmentError(400,'REVISION_REASON_REQUIRED','Enter a reason for the revision.');
  const row=(await db.query("SELECT reference,job_title,profile_snapshot->>'fullName' AS name FROM applicant_applications WHERE id=$1",[applicationId])).rows[0];
  const brand=(await db.query('SELECT data FROM site_company WHERE id=1')).rows[0]?.data;
  if(!brand?.address?.full||!brand?.email||!row?.name)throw new RecruitmentError(409,'OFFER_TEMPLATE_UNAVAILABLE','Confirm applicant identity and company content before preparing the offer.');
  const snapshot:OfferSnapshot={templateVersion:1,company:{name:brand.name,address:brand.address.full,email:brand.email},applicantName:row.name,applicationReference:row.reference,jobTitle:row.job_title,designation:input.designation,joiningDate:input.joiningDate,respondBy:input.respondBy,terms:input.terms};
  const bytes=await makeOfferPdf(snapshot,input.requestId,version);
  const fileName=offerReference(input.requestId)+'.pdf';
  await db.query("INSERT INTO applicant_offers(id,application_id,version,designation,joining_date,respond_by,annual_ctc,file_name,size_bytes,content,state,created_by,generated_snapshot,revision_reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'DRAFT',$11,$12,$13)",[input.requestId,applicationId,version,input.designation,input.joiningDate,input.respondBy,input.terms.compensationBasis==='ANNUAL_CTC'?input.terms.compensationAmount:null,fileName,bytes.length,bytes,actor.id,JSON.stringify(snapshot),input.revisionReason||null]);
  await auditOffer(db,actor,input.requestId,'OFFER_DRAFT_CREATED',input.designation,'Version '+version+' generated as private draft');
 });
}
export function releaseOffer(applicationId:string,offerId:string,actor:Staff){
 return transaction(async db=>{
  await staff(db,actor);await lockSelection(db,applicationId);
  const offer=await latest(db,applicationId);
  if(!offer||offer.id!==offerId)throw conflict('STALE_OFFER','The current offer has changed. Refresh the application.');
  if(offer.state==='RELEASED')return;
  if(offer.state!=='DRAFT')throw conflict('OFFER_STATE','Only a draft offer can be released.');
  dateValid(offer);
  const saved=(await db.query('SELECT generated_snapshot FROM applicant_offers WHERE id=$1',[offerId])).rows[0]?.generated_snapshot as OfferSnapshot|null;
  if(saved){const issuedAt=new Date().toISOString();const bytes=await makeOfferPdf(saved,offerId,offer.version,issuedAt);await db.query("UPDATE applicant_offers SET state='RELEASED',released_at=$3,released_by=$2,content=$4,size_bytes=$5 WHERE id=$1",[offerId,actor.id,issuedAt,bytes,bytes.length]);}
  else await db.query("UPDATE applicant_offers SET state='RELEASED',released_at=now(),released_by=$2 WHERE id=$1",[offerId,actor.id]);
  await auditOffer(db,actor,offerId,'OFFER_ISSUED',offer.designation,'Version '+offer.version+' issued');
  await event(db,applicationId,offerId,'OFFER_RELEASED','Your offer letter is available. Sign in to review the PDF and respond before the deadline.',true);
 });
}
export function withdrawOffer(applicationId:string,offerId:string,actor:Staff){
 return transaction(async db=>{
  await staff(db,actor);await lockSelection(db,applicationId);
  const offer=await latest(db,applicationId);
  if(!offer||offer.id!==offerId)throw conflict('STALE_OFFER','The current offer has changed. Refresh the application.');
  if(offer.state==='WITHDRAWN')return;
  if(!['DRAFT','RELEASED'].includes(offer.state))throw conflict('OFFER_STATE','Only a draft or outstanding offer can be withdrawn.');
  await db.query("UPDATE applicant_offers SET state='WITHDRAWN',withdrawn_at=now(),withdrawn_by=$2 WHERE id=$1",[offerId,actor.id]);
  await auditOffer(db,actor,offerId,'OFFER_WITHDRAWN',offer.designation,'Version '+offer.version+' withdrawn');
  if(offer.releasedAt){await stopOldMail(db,offerId);await event(db,applicationId,offerId,'OFFER_WITHDRAWN','The recruitment team withdrew your outstanding offer. Check My Applications for updates.',true);}
 });
}
export function respondOffer(applicationId:string,offerId:string,input:z.infer<typeof offerDecision>,owner:string){
 return transaction(async db=>{
  await lockSelection(db,applicationId,owner);
  const offer=await latest(db,applicationId);
  if(!offer||offer.id!==offerId||!offer.releasedAt)throw notFound('Offer');
  const state=input.action==='ACCEPT'?'ACCEPTED':'DECLINED';
  if(offer.state===state)return;
  if(offer.state!=='RELEASED'||offer.expired)throw conflict('OFFER_CLOSED','This offer is no longer open for a response.');
  // Database-time predicate is authoritative even if the deadline passes while processing.
  const done=await db.query("UPDATE applicant_offers SET state=$2,responded_at=now(),response_note=$3 WHERE id=$1 AND state='RELEASED' AND respond_by>clock_timestamp()",[offerId,state,input.note||null]);
  if(!done.rowCount)throw conflict('OFFER_CLOSED','This offer is no longer open for a response.');
  await stopOldMail(db,offerId);
  await event(db,applicationId,offerId,'OFFER_'+state,'Offer '+state.toLowerCase()+'. Your response is recorded in the portal.',true);
 });
}
export async function listOffers(id:string,page:PageRequest,owner?:string){
 const db=getDatabasePool();
 if(!(await db.query('SELECT 1 FROM applicant_applications WHERE id=$1'+(owner?' AND applicant_id=$2':''),owner?[id,owner]:[id])).rows.length)throw notFound('Application');
 return collectPage<Offer>(db,page,{from:'applicant_offers',where:'application_id=$1'+(owner?' AND released_at IS NOT NULL':''),select:owner?fields:adminFields,values:[id],sort:'created_at DESC,id ASC',sortColumn:'createdAt'});
}
export async function downloadOffer(applicationId:string,offerId:string,owner?:string):Promise<PrivateFile>{
 const db=getDatabasePool();
 const r=(await db.query<PrivateFile>('SELECT o.file_name AS "fileName",o.size_bytes AS "sizeBytes",o.content,\'application/pdf\' AS "mimeType" FROM applicant_offers o JOIN applicant_applications a ON a.id=o.application_id WHERE o.id=$1 AND a.id=$2'+(owner?' AND a.applicant_id=$3 AND o.released_at IS NOT NULL':''),owner?[offerId,applicationId,owner]:[offerId,applicationId])).rows[0];
 if(!r)throw notFound('Offer');
 return r;
}

export function ownOfferDirectory(owner:string,page:PageRequest){
 const fieldsAll=`o.id,o.application_id AS "applicationId",a.reference,a.job_title AS "jobTitle",o.version,o.designation,o.joining_date::text AS "joiningDate",o.respond_by AS "respondBy",o.annual_ctc AS "annualCtc",o.file_name AS "fileName",o.size_bytes AS "sizeBytes",o.state,o.created_at AS "createdAt",o.released_at AS "releasedAt",o.responded_at AS "respondedAt",o.response_note AS "responseNote",(o.state='RELEASED' AND o.respond_by<=now()) AS expired`;
 return collectPage(getDatabasePool(),page,{from:'applicant_offers o JOIN applicant_applications a ON a.id=o.application_id',where:'a.applicant_id=$1 AND o.released_at IS NOT NULL AND o.version=(SELECT max(v.version) FROM applicant_offers v WHERE v.application_id=o.application_id AND v.released_at IS NOT NULL)',values:[owner],select:fieldsAll,sort:'o.created_at DESC,o.id ASC',sortColumn:'createdAt'});
}
