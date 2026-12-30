import {z} from 'zod';
import {createHmac,randomUUID} from 'node:crypto';
import {env} from '../../config/env';
import {getDatabasePool} from '../../database/connection';
import {pageMetadata,type PageRequest} from '../../shared/pagination';
import {transaction,notFound,RecruitmentError,collectPage,type Queryable} from '../recruitment/recruitment.shared';
import {documentInput,readDocument} from '../recruitment/recruitment.validation';
const line=(n:number)=>z.string().trim().min(1).max(n).refine(x=>!/[\x00-\x1f\x7f]/.test(x));
const para=(n:number)=>z.string().trim().min(1).max(n).refine(x=>!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x));
const optional=(n:number)=>z.string().trim().max(n).default('');
const maps=z.string().url().max(500).refine(v=>{const u=new URL(v);return u.protocol==='https:'&&u.hostname==='www.google.com'&&u.pathname.startsWith('/maps');},'Enter a Google Maps HTTPS link.');
const address=z.object({title:line(120),line1:line(180),line2:optional(180),city:line(80),state:line(80),pincode:line(20),country:line(80),full:line(500),mapsUrl:maps}).strict();
export const companyInput=z.object({name:z.literal("GTSInfo"),shortName:z.literal("GTS"),industry:line(120),tagline:line(200),email:z.string().trim().email().max(254),address,secondaryAddress:address.optional().nullable(),mapsUrl:maps,mission:para(1000),vision:para(1000),coreValues:z.array(z.object({title:line(120),description:para(600)}).strict()).min(1).max(8),overviewTitle:line(200),overviewParagraphs:z.array(para(1000)).min(1).max(4)}).strict();
export const serviceInput=z.object({title:line(150),category:line(100),iconName:z.enum(['Code2','Cloud','Database','ShieldCheck','Compass','Layout','Layers','Activity']),shortDescription:para(400),fullDescription:para(4000),capabilities:z.array(line(240)).max(20),technologies:z.array(line(100)).max(20),isPlaceholderNotice:optional(500),displayOrder:z.number().int().min(1).max(100000)}).strict();
export const serviceCreate=serviceInput.extend({slug:z.string().trim().min(2).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)}).strict();
export const serviceUpdate=serviceInput.extend({version:z.number().int().positive()}).strict();
export const serviceStatus=z.object({status:z.enum(['draft','published','archived']),version:z.number().int().positive()}).strict();
export const serviceImage=documentInput.omit({kind:true}).extend({version:z.number().int().positive()}).strict();
export const contactInput=z.object({requestId:z.string().uuid(),name:line(100),email:z.string().trim().toLowerCase().email().max(254),phone:z.string().trim().max(24).refine(v=>!v||/^[+0-9 ()-]{7,24}$/.test(v)).default(''),subject:line(160),message:para(4000).refine(v=>v.length>=10),website:z.string().max(100).default('')}).strict();
export const contactUpdate=z.object({status:z.enum(['NEW','IN_PROGRESS','RESOLVED']),remarks:z.string().trim().max(1000).default(''),version:z.number().int().positive()}).strict();
type Staff={id:string;email:string;fullName:string;role:string};
const db=()=>getDatabasePool(),conflict=(message:string)=>new RecruitmentError(409,'CONFLICT',message);
async function audit(c:Queryable,actor:Staff,category:string,action:string,targetType:string,id:string,title:string,details:string){
 await c.query('INSERT INTO audit_logs(id,category,action,actor_id,actor_name,actor_role,target_type,target_id,target_title,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[randomUUID(),category,action,actor.id,actor.fullName,actor.role,targetType,id,title,details]);
}
export async function readCompany(admin=false){const row=(await db().query('SELECT data,version,updated_at AS "updatedAt" FROM site_company WHERE id=1')).rows[0];if(!row)throw notFound('Company content');return admin?row:row.data;}
export function updateCompany(data:z.infer<typeof companyInput>,version:number,actor:Staff){return transaction(async c=>{
 const r=await c.query('UPDATE site_company SET data=$2::jsonb,version=version+1,updated_at=now() WHERE id=1 AND version=$1 RETURNING data,version,updated_at AS "updatedAt"',[version,JSON.stringify(data)]);
 if(!r.rows[0])throw conflict('Company content was changed. Reload and review before saving.');
 await audit(c,actor,'SERVICE','COMPANY_CONTENT_UPDATED','COMPANY','1',data.name,'Company content version updated');return r.rows[0];
});}
const serviceFields='id,slug,data,status,display_order AS "displayOrder",version,(image IS NOT NULL) AS "hasImage"';
function view(s:any,admin:boolean){const {data,version,...rest}=s;return {...data,...rest,...(admin?{version}:{})};}
async function findService(c:Queryable,id:string,admin=true){const s=(await c.query('SELECT '+serviceFields+' FROM site_services WHERE id=$1'+(admin?'':" AND status='published'"),[id])).rows[0];if(!s)throw notFound('Service');return view(s,admin);}
export async function listServices(page:PageRequest,filters:{search?:string;category?:string;status?:string},admin=false){
 const v:unknown[]=[],where=[admin?'TRUE':"status='published'"],bind=(x:unknown)=>'$'+v.push(x);
 if(admin&&filters.status)where.push('status='+bind(filters.status));
 if(filters.category)where.push("data->>'category'="+bind(filters.category));
 if(filters.search){const p=bind(filters.search);where.push(`(strpos(lower(data->>'title'),lower(${p}))>0 OR strpos(lower(data->>'category'),lower(${p}))>0)`);}
 const predicate=where.join(' AND ');const [rows,total,cats]=await Promise.all([db().query('SELECT '+serviceFields+' FROM site_services WHERE '+predicate+' ORDER BY display_order,id LIMIT $'+(v.length+1)+' OFFSET $'+(v.length+2),[...v,page.pageSize,page.offset]),db().query('SELECT count(*)::int AS total FROM site_services WHERE '+predicate,v),db().query("SELECT DISTINCT data->>'category' AS category FROM site_services WHERE "+(admin?"status<>'archived'":"status='published'")+' ORDER BY category LIMIT 100')]);
 return {data:rows.rows.map(s=>view(s,admin)),pagination:pageMetadata(page,total.rows[0].total),categories:cats.rows.map(c=>c.category)};
}
export function createService(input:z.infer<typeof serviceCreate>,actor:Staff){return transaction(async c=>{
 const {slug,displayOrder,...data}=input;const id=randomUUID();try{await c.query("INSERT INTO site_services(id,slug,data,status,display_order) VALUES($1,$2,$3::jsonb,'draft',$4)",[id,slug,JSON.stringify(data),displayOrder]);}catch(e){if((e as any).code==='23505')throw conflict('Service slug already exists.');throw e;}
 await audit(c,actor,'SERVICE','SERVICE_CREATED','SERVICE',id,data.title,'Created as draft');return findService(c,id);
});}
export function changeService(id:string,input:z.infer<typeof serviceUpdate>,actor:Staff){return transaction(async c=>{
 const {version,displayOrder,...data}=input;
 if(!(await c.query("UPDATE site_services SET data=$3::jsonb,display_order=$4,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 AND status<>'archived' RETURNING id",[id,version,JSON.stringify(data),displayOrder])).rows[0])throw conflict('Service changed or archived. Reload first.');
 await audit(c,actor,'SERVICE','SERVICE_UPDATED','SERVICE',id,data.title,'Edited service content/order');return findService(c,id);
});}
export function setServiceStatus(id:string,input:z.infer<typeof serviceStatus>,actor:Staff){return transaction(async c=>{
 const r=await c.query("UPDATE site_services SET status=$3,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 AND status<>'archived' RETURNING data->>'title' AS title",[id,input.version,input.status]);if(!r.rows[0])throw conflict('Service changed or archived. Reload first.');
 await audit(c,actor,'SERVICE','SERVICE_'+input.status.toUpperCase(),'SERVICE',id,r.rows[0].title,'Visibility changed');return findService(c,id);
});}
export function setImage(id:string,input:z.infer<typeof serviceImage>,actor:Staff){
 const pic=readDocument({kind:'SUPPORTING_DOCUMENT',fileName:input.fileName,contentBase64:input.contentBase64});if(!pic||!['image/jpeg','image/png'].includes(pic.mimeType))throw new RecruitmentError(400,'INVALID_IMAGE','Upload JPG or PNG, up to 3 MiB.');
 return transaction(async c=>{
 const r=await c.query("UPDATE site_services SET image=$3,image_mime=$4,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 AND status<>'archived' RETURNING data->>'title' AS title",[id,input.version,pic.content,pic.mimeType]);if(!r.rows[0])throw conflict('Service changed or archived. Reload first.');await audit(c,actor,'SERVICE','SERVICE_IMAGE_SET','SERVICE',id,r.rows[0].title,'Uploaded image');return findService(c,id);
 });
}
export function clearImage(id:string,version:number,actor:Staff){return transaction(async c=>{
 const r=await c.query("UPDATE site_services SET image=NULL,image_mime=NULL,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 AND status<>'archived' RETURNING data->>'title' AS title",[id,version]);if(!r.rows[0])throw conflict('Service changed or archived. Reload first.');await audit(c,actor,'SERVICE','SERVICE_IMAGE_REMOVED','SERVICE',id,r.rows[0].title,'Reverted to icon');return findService(c,id);
});}
export async function getImage(id:string,admin=false){const r=(await db().query('SELECT image,image_mime AS mime FROM site_services WHERE id=$1 AND image IS NOT NULL'+(admin?'':" AND status='published'"),[id])).rows[0];if(!r)throw notFound('Service image');return {mime:r.mime,image:Buffer.from(r.image)};}
const contactFields=`id,name AS "fullName",email,phone,subject,message,CASE WHEN status='CLOSED' THEN 'RESOLVED' ELSE status END AS status,version,created_at AS "createdAt",updated_at AS "updatedAt"`;
async function rate(c:Queryable,key:string,bucket:number,limit:number){
 const r=await c.query('INSERT INTO contact_rate_limits(rate_key,bucket,hits) VALUES($1,$2,1) ON CONFLICT(rate_key) DO UPDATE SET bucket=EXCLUDED.bucket,hits=CASE WHEN contact_rate_limits.bucket<>EXCLUDED.bucket THEN 1 ELSE contact_rate_limits.hits+1 END WHERE contact_rate_limits.bucket<>EXCLUDED.bucket OR contact_rate_limits.hits<$3 RETURNING hits',[key,bucket,limit]);if(!r.rows[0])throw new RecruitmentError(429,'RATE_LIMITED','Too many enquiries. Please try later.');
}
export function submitContact(input:z.infer<typeof contactInput>,ip:string){
 if(input.website)throw new RecruitmentError(400,'INVALID_FIELDS','Invalid enquiry.');
 return transaction(async c=>{
  const same=(await c.query('SELECT id,name,email,phone,subject,message FROM contact_enquiries WHERE id=$1',[input.requestId])).rows[0];
  if(same){if(same.email!==input.email||same.name!==input.name||same.subject!==input.subject||same.message!==input.message||String(same.phone??'')!==input.phone)throw conflict('Enquiry request id has already been used.');return {id:same.id};}
  const bucket=Math.floor(Date.now()/3600000),digest=(s:string)=>createHmac('sha256',env.JWT_SECRET).update(s).digest('hex');
  await rate(c,digest('mail:'+input.email),bucket,5);await rate(c,digest('ip:'+ip),bucket,50);
  const r=await c.query("INSERT INTO contact_enquiries(id,enquiry_number,name,email,phone,subject,message) VALUES($1,$7,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING RETURNING id",[input.requestId,input.name,input.email,input.phone||null,input.subject,input.message,input.requestId.replace(/-/g,'')]);
  if(!r.rows[0]){const row=(await c.query('SELECT name,email,phone,subject,message FROM contact_enquiries WHERE id=$1',[input.requestId])).rows[0];if(!row||row.email!==input.email||row.name!==input.name||row.subject!==input.subject||row.message!==input.message||String(row.phone??'')!==input.phone)throw conflict('Enquiry request id has already been used.');}
  return {id:input.requestId};
 });
}
export function listContacts(page:PageRequest,search?:string,status?:string){
 const values:string[]=[],where=['TRUE'],bind=(x:string)=>'$'+values.push(x);if(status)where.push(status==='RESOLVED'?"status IN ('RESOLVED','CLOSED')":'status='+bind(status));if(search){const p=bind(search);where.push(`(lower(id)=lower(${p}) OR strpos(lower(name),lower(${p}))>0 OR strpos(lower(email),lower(${p}))>0 OR strpos(lower(subject),lower(${p}))>0)`);}
 return collectPage(db(),page,{from:'contact_enquiries',where:where.join(' AND '),values,select:contactFields,sort:'created_at DESC,id ASC',sortColumn:'createdAt'});
}
export async function readContact(id:string){const r=(await db().query('SELECT '+contactFields+' FROM contact_enquiries WHERE id=$1',[id])).rows[0];if(!r)throw notFound('Enquiry');return r;}
export function contactHistory(id:string,page:PageRequest){return collectPage(db(),page,{from:'contact_enquiry_history',where:'enquiry_id=$1',values:[id],select:'id,old_status AS "oldStatus",new_status AS "newStatus",remarks,actor_name AS "actorName",created_at AS "createdAt"',sort:'created_at DESC,id ASC',sortColumn:'createdAt'});}
export function updateContact(id:string,input:z.infer<typeof contactUpdate>,actor:Staff){return transaction(async c=>{
 const old=(await c.query('SELECT status,version,subject FROM contact_enquiries WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!old)throw notFound('Enquiry');if(old.version!==input.version)throw conflict('Enquiry changed. Reload first.');
 const r=await c.query('UPDATE contact_enquiries SET status=$2,version=version+1,updated_at=now() WHERE id=$1 RETURNING '+contactFields,[id,input.status]);
 await c.query('INSERT INTO contact_enquiry_history(id,enquiry_id,old_status,new_status,remarks,actor_id,actor_name) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),id,old.status,input.status,input.remarks,actor.id,actor.fullName]);await audit(c,actor,'ENQUIRY','ENQUIRY_UPDATED','ENQUIRY',id,old.subject,old.status+' → '+input.status);return r.rows[0];
});}
