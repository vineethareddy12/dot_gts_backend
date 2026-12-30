import {randomUUID} from 'node:crypto';
import {getDatabasePool} from '../../database/connection';
import type {PageRequest} from '../../shared/pagination';
import {collectPage,transaction,notFound,RecruitmentError} from './recruitment.shared';
import {profileFor} from './recruitment.profile';
import {listOwnApplications} from './recruitment.applications';
type Actor={id:string;email:string;fullName:string;role:string};
type Filters={search?:string;status?:'ACTIVE'|'DISABLED';jobId?:string;applicationStatus?:string};
const select='a.id,a.full_name AS "fullName",a.email,a.status,a.created_at AS "createdAt",p.location,p.education,p.phone,(SELECT count(*)::int FROM applicant_applications x WHERE x.applicant_id=a.id) AS "applicationCount"';
export function listApplicants(filters:Filters,page:PageRequest){
 const values:unknown[]=[],clauses=['TRUE'],bind=(v:unknown)=>'$'+values.push(v);
 if(filters.status)clauses.push('a.status='+bind(filters.status));
 if(filters.search){const q=bind(filters.search);clauses.push(`(strpos(lower(a.full_name),lower(${q}))>0 OR strpos(lower(a.email),lower(${q}))>0)`);}
 if(filters.jobId||filters.applicationStatus){
  const app=['x.applicant_id=a.id'];if(filters.jobId)app.push('x.job_id='+bind(filters.jobId));
  if(filters.applicationStatus){const v=filters.applicationStatus;if(v==='SELECTED')app.push("EXISTS (SELECT 1 FROM applicant_recruitment_processes r WHERE r.application_id=x.id AND r.outcome='SELECTED')");else if(v==='OFFER_ACCEPTED')app.push("EXISTS (SELECT 1 FROM applicant_offers o WHERE o.application_id=x.id AND o.state='ACCEPTED')");else app.push('x.status='+bind(v));}
  clauses.push('EXISTS (SELECT 1 FROM applicant_applications x WHERE '+app.join(' AND ')+')');
 }
 return collectPage(getDatabasePool(),page,{from:'applicant_accounts a LEFT JOIN applicant_profiles p ON p.applicant_id=a.id',where:clauses.join(' AND '),values,select,sort:'a.created_at DESC,a.id ASC',sortColumn:'createdAt'});
}
export async function applicantDetail(id:string){
 const db=getDatabasePool();const result=(await db.query('SELECT '+select+' FROM applicant_accounts a LEFT JOIN applicant_profiles p ON p.applicant_id=a.id WHERE a.id=$1',[id])).rows[0];if(!result)throw notFound('Applicant');
 return {...result,profile:await profileFor(db,id,true)};
}
export async function applicantApplications(id:string,page:PageRequest){await applicantDetail(id);return listOwnApplications(id,page);}
export function setApplicantStatus(id:string,status:'ACTIVE'|'DISABLED',actor:Actor){
 return transaction(async db=>{
 if(!(await db.query("SELECT id FROM admin_users WHERE id=$1 AND lower(email)=lower($2) AND is_active AND role IN ('SUPER_ADMIN','HR_MANAGER') FOR SHARE",[actor.id,actor.email])).rows[0])throw new RecruitmentError(403,'HR_REQUIRED','Only HR or a super administrator can manage account access.');
 const account=(await db.query<{status:string;full_name:string}>('SELECT status,full_name FROM applicant_accounts WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!account)throw notFound('Applicant');
 if(account.status===status)return;
 await db.query('UPDATE applicant_accounts SET status=$2,updated_at=now() WHERE id=$1',[id,status]);
 if(status==='DISABLED'){await db.query('UPDATE applicant_sessions SET revoked_at=now() WHERE applicant_id=$1 AND revoked_at IS NULL',[id]);await db.query('UPDATE applicant_password_resets SET used_at=now() WHERE applicant_id=$1 AND used_at IS NULL',[id]);}
 await db.query("INSERT INTO audit_logs(id,category,action,actor_id,actor_name,actor_role,target_type,target_id,target_title,details) VALUES($1,'APPLICATION',$2,$3,$4,$5,'APPLICANT',$6,$7,$8)",[randomUUID(),'APPLICANT_'+status,actor.id,actor.fullName,actor.role,id,account.full_name,account.status+' → '+status]);
 });
}
export async function overview(){
 const db=getDatabasePool();
 const r=await db.query(`SELECT
 (SELECT count(*)::int FROM applicant_accounts) AS "totalApplicants",
 (SELECT count(*)::int FROM applicant_accounts WHERE status='ACTIVE') AS "activeApplicants",
 (SELECT count(*)::int FROM job_postings) AS "totalJobs",
 (SELECT count(*)::int FROM job_postings WHERE status='open' AND (deadline IS NULL OR deadline >= (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date)) AS "openJobs",
 (SELECT count(*)::int FROM job_postings WHERE status='closed' OR (status='open' AND deadline < (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date)) AS "closedJobs",
 (SELECT count(*)::int FROM job_postings WHERE status='draft') AS "draftJobs",
 (SELECT count(*)::int FROM applicant_applications WHERE status='SUBMITTED') AS "submitted",
 (SELECT count(*)::int FROM applicant_applications WHERE status='UNDER_REVIEW') AS "underReview",
 (SELECT count(*)::int FROM applicant_applications a WHERE a.status='SHORTLISTED' AND NOT EXISTS(SELECT 1 FROM applicant_recruitment_processes r WHERE r.application_id=a.id AND r.outcome IN ('SELECTED','NOT_SELECTED'))) AS "shortlisted",
 (SELECT count(*)::int FROM applicant_recruitment_processes WHERE outcome='SELECTED') AS "selected",
 (SELECT count(*)::int FROM applicant_offers WHERE released_at IS NOT NULL) AS "issuedOfferVersions",
 (SELECT count(*)::int FROM applicant_offers WHERE state='ACCEPTED') AS "acceptedOffers",
 (SELECT count(*)::int FROM applicant_onboarding o JOIN employees e ON e.id=o.employee_id WHERE e.status='PENDING') AS "onboardingPending",
 (SELECT count(*)::int FROM applicant_onboarding o JOIN employees e ON e.id=o.employee_id WHERE e.status='ACTIVE') AS "employeesOnboarded"`);
 return r.rows[0];
}
