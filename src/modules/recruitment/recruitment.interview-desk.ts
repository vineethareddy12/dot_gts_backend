import { getDatabasePool } from '../../database/connection';
import { pageMetadata, type PageRequest } from '../../shared/pagination';

export const interviewDeskStages = ['READY','UPCOMING','IN_PROGRESS','AWAITING_OUTCOME','RESCHEDULE','FINAL_DECISION','COMPLETED','CANCELLED','HISTORY','START_PROCESS'] as const;
export type InterviewDeskStage = typeof interviewDeskStages[number];
export type InterviewDeskFilters = { search?: string; stage?: InterviewDeskStage; day?: string; mode?: 'ONLINE'|'IN_PERSON'|'TELEPHONE'; jobId?:string };

// Every appointment is preserved as its own row; the pending row is created only
// when the current round has no appointment. Use the same immutable pipeline version.
const desk = `
WITH appointments AS (
 SELECT i.*, row_number() OVER(PARTITION BY i.application_id,i.round_position ORDER BY i.attempt DESC) AS newest
 FROM applicant_interviews i
), base AS (
 SELECT i.id::text AS id, a.id AS "applicationId", a.reference, a.job_id AS "jobId", a.job_title AS "jobTitle",
   a.profile_snapshot->>'fullName' AS "fullName", i.round_position AS "roundPosition",
   COALESCE(v.rounds->(i.round_position-1)->>'name','Round '||i.round_position) AS "roundName",
   i.attempt, i.scheduled_at AS "scheduledAt", i.duration_minutes AS "durationMinutes", i.timezone,
   i.mode,i.location,i.interviewer,i.state,i.result,p.outcome AS "recruitmentOutcome",
   (i.newest=1 AND i.round_position=p.current_round AND p.outcome IN ('IN_PROGRESS','AWAITING_FINAL_SELECTION')) AS "canManage",
   CASE
    WHEN i.newest=1 AND i.round_position=p.current_round AND p.outcome='AWAITING_FINAL_SELECTION' THEN 'FINAL_DECISION'
    WHEN i.newest=1 AND i.round_position=p.current_round AND p.outcome='IN_PROGRESS' THEN
      CASE WHEN i.state='RESCHEDULE_REQUESTED' THEN 'RESCHEDULE'
           WHEN i.state='CANCELLED' OR (i.state='COMPLETED' AND i.result IN ('ON_HOLD','NO_SHOW')) THEN 'READY'
           WHEN i.state IN ('SCHEDULED','ACCEPTED') THEN CASE
             WHEN i.scheduled_at>now() THEN 'UPCOMING'
             WHEN i.scheduled_at+i.duration_minutes*interval '1 minute'>now() THEN 'IN_PROGRESS'
             ELSE 'AWAITING_OUTCOME' END
           ELSE 'HISTORY' END
    WHEN i.state='COMPLETED' THEN 'COMPLETED'
    WHEN i.state='CANCELLED' THEN 'CANCELLED'
    ELSE 'HISTORY' END AS stage,
   i.id AS "appointmentId",a.updated_at AS "updatedAt"
 FROM appointments i JOIN applicant_applications a ON a.id=i.application_id
 JOIN applicant_recruitment_processes p ON p.application_id=a.id
 JOIN job_recruitment_pipeline_versions v ON v.job_id=p.job_id AND v.version=p.pipeline_version
 UNION ALL
 SELECT 'pending-'||a.id::text,a.id,a.reference,a.job_id,a.job_title,a.profile_snapshot->>'fullName',
   p.current_round,COALESCE(v.rounds->(p.current_round-1)->>'name','Pipeline not started'),
   NULL::smallint,NULL::timestamptz,NULL::smallint,NULL::varchar,NULL::text,NULL::varchar,NULL::varchar,
   NULL::text,NULL::text,p.outcome,true,CASE WHEN p.application_id IS NULL THEN 'START_PROCESS' ELSE 'READY' END,
   NULL::uuid,a.updated_at
 FROM applicant_applications a LEFT JOIN applicant_recruitment_processes p ON p.application_id=a.id
 LEFT JOIN job_recruitment_pipeline_versions v ON v.job_id=p.job_id AND v.version=p.pipeline_version
 WHERE a.status='SHORTLISTED' AND (p.application_id IS NULL OR (
   p.outcome='IN_PROGRESS' AND NOT EXISTS(SELECT 1 FROM applicant_interviews i WHERE i.application_id=a.id AND i.round_position=p.current_round)))
)`;

export async function listInterviewDesk(filters:InterviewDeskFilters, page:PageRequest){
 const params:unknown[]=[];const bind=(v:unknown)=>'$'+params.push(v);
 const clauses:string[]=[];
 if(filters.search){const q=bind(filters.search);clauses.push(`(strpos(lower(COALESCE("fullName",'')),lower(${q}))>0 OR strpos(lower(reference),lower(${q}))>0 OR strpos(lower("jobTitle"),lower(${q}))>0 OR strpos(lower(COALESCE(interviewer,'')),lower(${q}))>0)`);}
 if(filters.jobId)clauses.push('"jobId"='+bind(filters.jobId));
 if(filters.day)clauses.push('("scheduledAt" AT TIME ZONE \'Asia/Kolkata\')::date='+bind(filters.day)+'::date');
 if(filters.mode)clauses.push('mode='+bind(filters.mode));
 const where=clauses.length?'WHERE '+clauses.join(' AND '):'';
 const stage=filters.stage?'WHERE stage='+bind(filters.stage):'';
 const limit=bind(page.pageSize),offset=bind(page.offset);
 const sql=desk+`, filtered AS (SELECT * FROM base ${where}),
 selected AS (SELECT * FROM filtered ${stage}),
 ranked AS (SELECT *,CASE stage WHEN 'IN_PROGRESS' THEN 0 WHEN 'AWAITING_OUTCOME' THEN 1 WHEN 'RESCHEDULE' THEN 2 WHEN 'UPCOMING' THEN 3 WHEN 'READY' THEN 4 WHEN 'START_PROCESS' THEN 5 WHEN 'FINAL_DECISION' THEN 6 ELSE 7 END AS priority FROM selected),
 paged AS (SELECT * FROM ranked ORDER BY priority,"scheduledAt" ASC NULLS LAST,"updatedAt" DESC,id LIMIT ${limit} OFFSET ${offset})
 SELECT COALESCE((SELECT jsonb_agg(to_jsonb(paged)-'priority' ORDER BY priority,"scheduledAt" ASC NULLS LAST,"updatedAt" DESC,id) FROM paged),'[]'::jsonb) AS data,
 (SELECT count(*)::int FROM selected) AS total,COALESCE((SELECT jsonb_object_agg(stage,count) FROM (SELECT stage,count(*)::int AS count FROM filtered GROUP BY stage) c),'{}'::jsonb) AS counts`;
 const {rows}=await getDatabasePool().query(sql,params);
 const row=rows[0];return {data:row.data,pagination:pageMetadata(page,row.total),counts:Object.fromEntries(interviewDeskStages.map(s=>[s,row.counts[s]??0]))};
}
