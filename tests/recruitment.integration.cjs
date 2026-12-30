/* NODE_ENV=test PGLITE_MODULE=<isolated @electric-sql/pglite path> node --import tsx tests/recruitment.integration.cjs */
'use strict';
process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'http://localhost:3000';
delete process.env.APPLICANT_PROFILE_REQUIRE_PHONE;
delete process.env.APPLICANT_RESET_EMAIL_ENABLED;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<</Type/Catalog>>\nendobj\ntrailer\n<</Root 1 0 R>>\n%%EOF\n').toString('base64');
const origin = 'http://localhost:3000';
const adminId = 'fixture-reviewer';
const adminEmail = 'reviewer@example.test';
const password = 'FixtureApplicantPass1!';

function singleConnectionPool(db) {
  let tail = Promise.resolve();
  async function connect() {
    const prior = tail;
    let release;
    tail = new Promise(resolve => { release = resolve; });
    await prior;
    return {
      query: async (sql, ...parameters) => {
        const result = await db.query(sql, ...parameters);
        return { rows: result.rows.map(row => {
          if (row.content instanceof Uint8Array) row.content = Buffer.from(row.content);
          return row;
        }), rowCount: result.affectedRows ?? result.rows.length };
      },
      release,
    };
  }
  return {
    connect,
    async query(sql, ...parameters) {
      const client = await connect();
      try { return await client.query(sql, ...parameters); } finally { client.release(); }
    },
  };
}

async function run() {
  const db = new PGlite();
  const pool = singleConnectionPool(db);
  const dbModule = require.resolve('../src/database/connection.ts');
  require.cache[dbModule] = { id: dbModule, filename: dbModule, loaded: true,
    exports: { getDatabasePool: () => pool } };
  const { createApp } = require('../src/app.ts');
  const { env } = require('../src/config/env.ts');
  const { applicantAuthSchema } = require('../src/modules/applicant/auth/applicant.auth.table.ts');
  const { recruitmentSchema } = require('../src/modules/recruitment/recruitment.table.ts');
  await db.exec('CREATE TABLE admin_users (id varchar(64) PRIMARY KEY, name varchar(120), email varchar(180), password_hash varchar(255), role varchar(32), avatar_url text, is_active boolean, last_login_at timestamptz, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());');
  await db.exec(fs.readFileSync('database/migrations/001_public_careers_jobs.sql', 'utf8'));
  await db.exec(applicantAuthSchema);
  await db.exec(fs.readFileSync('src/modules/admin/employees/admin.employees.table.ts','utf8').split('const ddl = `')[1].split('`;')[0]);
  await db.exec("INSERT INTO departments(id,name,code) VALUES ('qa-eng','Software Engineering','ENG')");
  await db.exec(fs.readFileSync('src/modules/admin/dashboard/admin.dashboard.table.ts','utf8').split('const sql = `')[1].split('`;')[0]);
  await db.exec(recruitmentSchema);
  await db.exec(recruitmentSchema);
  await pool.query("INSERT INTO admin_users (id,name,email,password_hash,role,is_active) VALUES ($1,'QA Reviewer',$2,'fixture','RECRUITER',true)", [adminId, adminEmail]);
  const staffToken = jwt.sign({ id: adminId, email: adminEmail, role: 'RECRUITER' }, env.JWT_SECRET);
  const server = await new Promise(resolve => {
    const instance = createApp().listen(0, '127.0.0.1', () => resolve(instance));
  });

  const call = async (path, expected, options = {}) => {
    const { method = 'GET', body, cookie, admin, binary = false, source = origin } = options;
    const headers = {};
    if (source) headers.Origin = source;
    if (cookie) headers.Cookie = cookie;
    if (admin) headers.Authorization = 'Bearer ' + staffToken;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = binary ? Buffer.from(await res.arrayBuffer()) : await res.json();
    if (Array.isArray(expected)) assert.ok(expected.includes(res.status), path + ' status ' + res.status);
    else assert.equal(res.status, expected, path + ' status ' + res.status + ' ' + (binary ? '' : JSON.stringify(value)));
    return { value, status: res.status, headers: res.headers };
  };
  const register = async (email, fullName) => {
    await call('/applicant/auth/register', 201, { method: 'POST', body: { email, fullName, password, phone: "+919876543210" } });
    const result = await call('/applicant/auth/login', 200, { method: 'POST', body: { email, password } });
    return { id: result.value.data.id, cookie: result.headers.get('set-cookie').split(';')[0] };
  };
  const upload = (cookie, kind, fileName, contentBase64, expected = 201) => call('/applicant/documents', expected, {
    method: 'POST', cookie, body: { kind, fileName, contentBase64 },
  });
  const newJob = async (slug, state, yesterday = false) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO job_postings (id, slug, title, department, experience, status, summary, deadline)
       VALUES ($1,$2,'Test Engineer','Quality Assurance','0–2 years',$3,'QA test job',
       CASE WHEN $4::boolean THEN ((now() AT TIME ZONE 'Asia/Kolkata')::date - 1) ELSE NULL END)`,
      [id, slug, state, yesterday],
    );
    return id;
  };

  try {
    await call('/applicant/profile', 401);
    await call('/applicant/applications', 401);
    const a = await register('first@example.test', 'First Candidate');
    const b = await register('second@example.test', 'Second Candidate');
    const first = await call('/applicant/profile', 200, { cookie: a.cookie });
    assert.equal(first.value.phoneRequired, true);
    assert.equal(first.value.data.email, 'first@example.test');
    assert.equal(first.value.data.phone, '+919876543210');
    assert.deepEqual(first.value.data.skills, []);
    await call('/applicant/profile', 400, { method: 'PATCH', cookie: a.cookie, body: { email: 'other@example.test' } });
    await call('/applicant/profile', 403, { method: 'PATCH', cookie: a.cookie, source: null, body: { experienceYears: 0 } });
    const completeProfile = {education:'B.Tech',college:'Fixture University',graduationYear:2024,experienceYears:0,skills:['Testing','testing'],location:'Hyderabad',employer:'No previous employer',linkedinUrl:'https://www.linkedin.com/in/fixture',noticePeriodDays:0};
    await call('/applicant/profile',400,{method:'PATCH',cookie:a.cookie,body:{...completeProfile,noticePeriodDays:null}});
    await call('/applicant/profile',400,{method:'PATCH',cookie:a.cookie,body:{...completeProfile,noticePeriodDays:-1}});
    await call('/applicant/profile',400,{method:'PATCH',cookie:a.cookie,body:{...completeProfile,expectedSalaryAnnual:-1}});
    const missingHistory=await call('/applicant/profile',400,{method:'PATCH',cookie:b.cookie,body:{...completeProfile,experienceYears:2,employer:'Fixture Inc.'}});
    assert.equal(missingHistory.value.code,'EMPLOYMENT_HISTORY_REQUIRED');
    const history=[{company:'Fixture Inc.',designation:'Engineer',startMonth:'2024-01',endMonth:'2025-12',current:false,responsibilities:'Testing and development.'}];
    await call('/applicant/profile',400,{method:'PATCH',cookie:b.cookie,body:{...completeProfile,experienceYears:2,employer:'Fixture Inc.',employmentHistory:[{...history[0],endMonth:'2023-12'}]}});
    const experienced=await call('/applicant/profile',200,{method:'PATCH',cookie:b.cookie,body:{...completeProfile,experienceYears:2,employer:'Fixture Inc.',employmentHistory:history,noticePeriodDays:30,expectedSalaryAnnual:600000}});
    assert.deepEqual(experienced.value.data.employmentHistory,history);
    assert.equal(experienced.value.data.expectedSalaryAnnual,600000);
    const updated = await call('/applicant/profile', 200, {method:'PATCH',cookie:a.cookie,body:completeProfile});
    assert.equal(updated.value.data.noticePeriodDays,0);
    assert.equal(updated.value.data.expectedSalaryAnnual,null);
    assert.deepEqual(updated.value.data.employmentHistory,[]);
    assert.equal(updated.value.data.experienceYears, 0);
    assert.equal(updated.value.data.skills.length, 1);

    const resumeId = (await upload(a.cookie, 'RESUME', 'resume.pdf', pdf)).value.data.id;
    const certId = (await upload(a.cookie, 'CERTIFICATE', 'certificate.png', png)).value.data.id;
    const ownOther = (await upload(a.cookie, 'CERTIFICATE', 'old-unused.pdf', pdf)).value.data.id;
    const bDoc = (await upload(b.cookie, 'RESUME', 'other.pdf', pdf)).value.data.id;
    await upload(a.cookie, 'RESUME', 'wrong.pdf', png, 400);
    await upload(a.cookie, 'CERTIFICATE', 'bad.txt', pdf, 400);
    await upload(a.cookie, 'RESUME', 'oversize.pdf', Buffer.alloc(3 * 1024 * 1024 + 1).toString('base64'), 413);
    const download = await call('/applicant/documents/' + resumeId + '/download', 200, { cookie: a.cookie, binary: true });
    assert.equal(download.value.toString('base64'), pdf);
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
    assert.match(download.headers.get('content-disposition'), /^attachment;/);
    assert.match(download.headers.get('cache-control'), /no-store/);
    await call('/applicant/documents/' + resumeId + '/download', 404, { cookie: b.cookie });
    await call('/admin/applications', 401, { cookie: a.cookie });
    await call('/admin/applications', 401);
    await call('/applicant/profile', 401, { admin: true });

    const open = await newJob('test-open', 'open');
    const pipelinePath='/admin/applications/jobs/'+open+'/pipeline';
    await call(pipelinePath,401);
    const setup=(expectedVersion,rounds,expected=200)=>call(pipelinePath,expected,{admin:true,method:'PUT',body:{expectedVersion,rounds}});
    assert.equal((await call(pipelinePath,200,{admin:true})).value.data.version,0);
    await setup(0,[],400);
    await setup(0,[{name:'Tech'},{name:'tech'}],400);
    const firstPipeline=(await setup(0,[{name:'Technical round'},{name:'HR interview'}])).value.data;
    assert.equal(firstPipeline.version,1);
    await setup(0,[{name:'Stale edit'}],409);
    assert.equal((await setup(1,firstPipeline.rounds)).value.data.version,1);
    const closed = await newJob('test-closed', 'closed');
    const expired = await newJob('test-expired', 'open', true);
    const draft = await newJob('test-draft', 'draft');
    const publicList = await call('/public/jobs', 200);
    assert.deepEqual(publicList.value.data.map(j => j.id), [open]);
    const request = { jobId: open, resumeId, certificateIds: [certId], privacyAcknowledged: true };
    const submit = (body, expected, cookie = a.cookie) =>
      call('/applicant/applications', expected, { method: 'POST', cookie, body });

    await submit({ ...request, privacyAcknowledged: false }, 400);
    await submit({ ...request, resumeId: bDoc }, 400);
    await submit({ ...request, resumeId: certId, certificateIds: [] }, 400);
    await submit({ ...request, certificateIds: [certId, certId] }, 400);
    for (const jobId of [closed, expired, draft]) {
      assert.equal((await submit({ ...request, jobId }, 409)).value.code, 'JOB_NOT_OPEN');
    }
    await pool.query('UPDATE applicant_profiles SET notice_period_days=NULL WHERE applicant_id=$1',[a.id]);
    assert.equal((await submit(request, 400)).value.code, 'PROFILE_INCOMPLETE');
    await pool.query('UPDATE applicant_profiles SET notice_period_days=0 WHERE applicant_id=$1',[a.id]);
    await pool.query("UPDATE applicant_profiles SET employment_history='[]'::jsonb WHERE applicant_id=$1",[b.id]);
    assert.equal((await submit({...request,resumeId:bDoc,certificateIds:[]},400,b.cookie)).value.code,'PROFILE_INCOMPLETE');
    await call('/applicant/profile',200,{method:'PATCH',cookie:b.cookie,body:{employmentHistory:history}});


    const parallel = await Promise.all([submit(request, [201, 409]), submit(request, [201, 409])]);
    assert.deepEqual(parallel.map(r => r.status).sort(), [201, 409]);
    assert.equal(parallel.find(r => r.status === 409).value.code, 'ALREADY_APPLIED');
    const application = parallel.find(r => r.status === 201).value.data;
    assert.match(application.reference, /^GTS-\d{4}-[0-9A-F]{32}$/);
    assert.equal(application.profile.experienceYears, 0);
    assert.equal(application.profile.noticePeriodDays,0);
    assert.equal(application.profile.expectedSalaryAnnual,null);
    assert.deepEqual(application.documents.map(d => d.id), [resumeId, certId]);
    assert.ok(application.documents.every(d => d.attached && !('content' in d)));
    await call('/applicant/applications/' + application.id, 404, { cookie: b.cookie });
    await call('/applicant/documents/' + resumeId, 409, { method: 'DELETE', cookie: a.cookie });
    await call('/applicant/documents/' + ownOther, 200, { method: 'DELETE', cookie: a.cookie });
    await call('/applicant/profile', 200, { method: 'PATCH', cookie: a.cookie, body: { fullName: 'Updated Name', location: 'Bengaluru', noticePeriodDays:30, expectedSalaryAnnual:500000 } });

    const adminPath = '/admin/applications/' + application.id;
    const summary = await call('/admin/applications?status=SUBMITTED&search=first&jobId=' + open, 200, { admin: true });
    assert.equal(summary.value.pagination.total, 1);
    assert.equal(summary.value.data[0].fullName, 'First Candidate');
    const detail = await call(adminPath, 200, { admin: true });
    assert.deepEqual(detail.value.data.nextStatuses, ['UNDER_REVIEW']);
    assert.deepEqual(detail.value.data.history.map(e => e.toStatus), ['SUBMITTED']);
    const attachment = await call(adminPath + '/documents/' + certId + '/download', 200, { admin: true, binary: true });
    assert.equal(attachment.value.toString('base64'), png);
    await call(adminPath + '/documents/' + bDoc + '/download', 404, { admin: true });

    const change = (status, expected) => call(adminPath + '/status', expected, { admin: true, method: 'PATCH', body: { status } });
    await change('SHORTLISTED', 409);
    await change('UNDER_REVIEW', 200);
    await change('UNDER_REVIEW', 200);
    const shortlisted=await change('SHORTLISTED', 200);
    assert.equal(shortlisted.value.data.pipeline.version,1);
    assert.deepEqual(shortlisted.value.data.pipeline.rounds.map(r=>[r.name,r.status]),[['Technical round','READY_TO_SCHEDULE'],['HR interview','UPCOMING']]);
    const newVersion=(await setup(1,[{name:'Single final interview'}])).value.data;
    assert.equal(newVersion.version,2);
    const unchanged=(await call(adminPath,200,{admin:true})).value.data.pipeline;
    assert.equal(unchanged.version,1); assert.equal(unchanged.rounds.length,2);
    const repeated=await call(adminPath+'/pipeline/start',200,{admin:true,method:'POST',body:{}});
    assert.equal(repeated.value.data.pipeline.version,1);
    assert.equal((await call(pipelinePath,200,{admin:true})).value.data.interviewProcesses,1);
    await change('REJECTED', 409);
    const statusHistory = await call(adminPath + '/history', 200, { admin: true });
    assert.deepEqual(statusHistory.value.data.map(e => e.toStatus), ['SHORTLISTED', 'UNDER_REVIEW', 'SUBMITTED']);
    await call(adminPath + '/notes', 201, { admin: true, method: 'POST', body: { text: 'Internal fixture note' } });
    assert.equal((await call(adminPath + '/notes', 200, { admin: true })).value.data[0].text, 'Internal fixture note');
    const applicantDetail = await call('/applicant/applications/' + application.id, 200, { cookie: a.cookie });
    assert.equal(applicantDetail.value.data.status, 'SHORTLISTED');
    assert.equal(applicantDetail.value.data.pipeline.version,1);
    assert.equal(applicantDetail.value.data.pipeline.rounds[0].name,'Technical round');
    assert.equal(applicantDetail.value.data.profile.fullName, 'First Candidate');
    assert.equal(applicantDetail.value.data.profile.location, 'Hyderabad');
    assert.equal(applicantDetail.value.data.profile.noticePeriodDays,0);
    assert.equal(applicantDetail.value.data.profile.expectedSalaryAnnual,null);
    assert.equal(detail.value.data.profile.noticePeriodDays,0);
    assert.equal('notes' in applicantDetail.value.data, false);
    assert.equal('history' in applicantDetail.value.data, false);

    const later=(await submit({jobId:open,resumeId:bDoc,certificateIds:[],privacyAcknowledged:true},201,b.cookie)).value.data;
    const laterPath='/admin/applications/'+later.id;
    await call(laterPath+'/status',200,{admin:true,method:'PATCH',body:{status:'UNDER_REVIEW'}});
    const laterShortlist=await call(laterPath+'/status',200,{admin:true,method:'PATCH',body:{status:'SHORTLISTED'}});
    assert.equal(laterShortlist.value.data.pipeline.version,2);
    assert.equal(laterShortlist.value.data.pipeline.rounds[0].name,'Single final interview');
    assert.equal((await call(adminPath,200,{admin:true})).value.data.pipeline.version,1);
    const legacyJob=await newJob('legacy-no-pipeline','open');
    const legacy=(await submit({jobId:legacyJob,resumeId:bDoc,certificateIds:[],privacyAcknowledged:true},201,b.cookie)).value.data;
    const legacyPath='/admin/applications/'+legacy.id;
    await call(legacyPath+'/status',200,{admin:true,method:'PATCH',body:{status:'UNDER_REVIEW'}});
    assert.equal((await call(legacyPath+'/status',200,{admin:true,method:'PATCH',body:{status:'SHORTLISTED'}})).value.data.pipeline,null);
    await call(legacyPath+'/pipeline/start',409,{admin:true,method:'POST',body:{}});
    await call('/admin/applications/jobs/'+legacyJob+'/pipeline',200,{admin:true,method:'PUT',body:{expectedVersion:0,rounds:[{name:'HR'}]}});
    const legacyStarted=await call(legacyPath+'/pipeline/start',200,{admin:true,method:'POST',body:{}});
    assert.equal(legacyStarted.value.data.pipeline.rounds[0].name,'HR');
    const experiencedJob=await newJob('experienced-open','open');
    const otherPipelinePath='/admin/applications/jobs/'+experiencedJob+'/pipeline';
    await call(otherPipelinePath,200,{admin:true,method:'PUT',body:{expectedVersion:0,rounds:[{name:'HR interview'}]}});
    const experiencedApplication=(await submit({jobId:experiencedJob,resumeId:bDoc,certificateIds:[],privacyAcknowledged:true},201,b.cookie)).value.data;
    assert.equal(experiencedApplication.profile.noticePeriodDays,30);
    assert.equal(experiencedApplication.profile.expectedSalaryAnnual,600000);
    assert.deepEqual(experiencedApplication.profile.employmentHistory,history);
    const otherAppPath='/admin/applications/'+experiencedApplication.id;
    await call(otherAppPath+'/pipeline/start',409,{admin:true,method:'POST',body:{}});
    await call(otherAppPath+'/status',200,{admin:true,method:'PATCH',body:{status:'UNDER_REVIEW'}});
    await call(otherAppPath+'/status',200,{admin:true,method:'PATCH',body:{status:'SHORTLISTED'}});
    const experiencedAdmin=(await call(otherAppPath,200,{admin:true})).value.data;
    assert.equal(experiencedAdmin.pipeline.rounds.length,1);
    assert.equal(experiencedAdmin.pipeline.rounds[0].name,'HR interview');
    assert.equal((await call('/applicant/applications/'+experiencedApplication.id,200,{cookie:b.cookie})).value.data.pipeline.rounds[0].name,'HR interview');
    await call('/applicant/applications/'+experiencedApplication.id,404,{cookie:a.cookie});
    assert.deepEqual(experiencedAdmin.profile.employmentHistory,history);
    await call('/applicant/profile',200,{method:'PATCH',cookie:b.cookie,body:{noticePeriodDays:60,expectedSalaryAnnual:null}});
    const immutableExperienced=(await call('/applicant/applications/'+experiencedApplication.id,200,{cookie:b.cookie})).value.data;
    assert.equal(immutableExperienced.profile.noticePeriodDays,30);
    assert.equal(immutableExperienced.profile.expectedSalaryAnnual,600000);

    // Provider outcomes without contacting actual mail services.
    const {deliverRecruitmentEmail}=require('../src/modules/recruitment/recruitment.interviews.ts');
    const mailFixture={key:'fixture',senderEmail:'sender@example.test',senderName:'Fixture',email:'candidate@example.test',jobTitle:'QA',reference:'TEST',message:'Portal update',origin:'https://example.test'};
    const mailAccepted=await deliverRecruitmentEmail(mailFixture,async(url,opts)=>{
      assert.equal(url,'https://api.brevo.com/v3/smtp/email');
      const data=JSON.parse(opts.body);assert.deepEqual(data.to,[{email:mailFixture.email}]);assert.ok(data.textContent.includes('/applicant/dashboard/applications'));return new Response(JSON.stringify({messageId:'fixture-message'}),{status:201});
    });
    assert.equal(mailAccepted.status,'ACCEPTED');
    assert.equal((await deliverRecruitmentEmail(mailFixture,async()=>new Response(null,{status:400}))).status,'FAILED');
    assert.equal((await deliverRecruitmentEmail(mailFixture,async()=>{throw Error('Network failure')})).status,'UNKNOWN');
    // Schedule, reschedule, candidate responses, results and final selection.
    const interview=(requestId,roundPosition,offset=60,replacesId=null)=>({requestId,roundPosition,replacesId,scheduledAt:new Date(Date.now()+offset*60000).toISOString(),durationMinutes:30,timezone:'Asia/Kolkata',mode:'ONLINE',location:'https://example.test/interview',interviewer:'QA Panel',instructions:'Join five minutes early.'});
    const schedulePath=adminPath+'/interviews';
    const firstInterviewId=randomUUID(),firstSchedule=interview(firstInterviewId,1);
    await call(schedulePath,400,{admin:true,method:'POST',body:{...firstSchedule,location:'javascript:bad'}});
    await call(schedulePath,409,{admin:true,method:'POST',body:{...firstSchedule,roundPosition:2}});
    const scheduled=await call(schedulePath,200,{admin:true,method:'POST',body:firstSchedule});
    assert.equal(scheduled.value.data.pipeline.rounds[0].appointment.id,firstInterviewId);
    assert.equal(scheduled.value.data.pipeline.rounds[0].status,'SCHEDULED');
    const deskPath='/admin/applications/interviews';
    await call(deskPath,401,{cookie:a.cookie});
    await call(deskPath+'?stage=INVALID',400,{admin:true});
    await call(deskPath+'?day=2026-02-30',400,{admin:true});
    const deskUpcoming=(await call(deskPath+'?stage=UPCOMING&jobId='+open,200,{admin:true})).value;
    assert.ok(deskUpcoming.data.some(i=>i.appointmentId===firstInterviewId&&i.stage==='UPCOMING'&&i.canManage));
    assert.equal(deskUpcoming.pagination.total,deskUpcoming.counts.UPCOMING);
    assert.equal(deskUpcoming.pagination.pageSize,10);
    assert.ok(deskUpcoming.data.every(i=>!('feedback' in i)&&!('email' in i)));
    const dateIST=new Date(new Date(firstSchedule.scheduledAt).getTime()+330*60000).toISOString().slice(0,10);
    const dateDesk=(await call(deskPath+'?day='+dateIST+'&mode=ONLINE',200,{admin:true})).value;
    assert.ok(dateDesk.data.some(i=>i.appointmentId===firstInterviewId));

    const repeatedSchedule=await call(schedulePath,200,{admin:true,method:'POST',body:firstSchedule});
    assert.equal(repeatedSchedule.value.data.interviewHistory.length,1);
    const candidatePath='/applicant/applications/'+application.id+'/interviews/';
    await call(candidatePath+firstInterviewId+'/respond',404,{cookie:b.cookie,method:'POST',body:{action:'ACCEPT'}});
    const accepted=await call(candidatePath+firstInterviewId+'/respond',200,{cookie:a.cookie,method:'POST',body:{action:'ACCEPT'}});
    assert.equal(accepted.value.data.pipeline.rounds[0].status,'ACCEPTED');
    await call(candidatePath+firstInterviewId+'/respond',200,{cookie:a.cookie,method:'POST',body:{action:'REQUEST_RESCHEDULE',note:'Another time please'}});
    const replacementId=randomUUID();
    const replacement=await call(schedulePath,200,{admin:true,method:'POST',body:interview(replacementId,1,150,firstInterviewId)});
    assert.equal(replacement.value.data.pipeline.rounds[0].appointment.id,replacementId);
    assert.equal(replacement.value.data.interviewHistory.find(i=>i.id===firstInterviewId).state,'SUPERSEDED');
    const historyDesk=(await call(deskPath+'?stage=HISTORY',200,{admin:true})).value;
    assert.ok(historyDesk.data.some(i=>i.appointmentId===firstInterviewId&&!i.canManage));

    await call(candidatePath+firstInterviewId+'/respond',409,{cookie:a.cookie,method:'POST',body:{action:'ACCEPT'}});
    const eventId=replacement.value.data.recruitmentEvents.find(e=>e.kind==='INTERVIEW_RESCHEDULED').id;
    await call(adminPath+'/recruitment-events/'+eventId+'/email',503,{admin:true,method:'POST',body:{}});
    await call(schedulePath+'/'+replacementId+'/result',409,{admin:true,method:'POST',body:{result:'PASSED',feedback:'Private review'}});
    // Bulk schedules the second candidate's distinct individual slot and is idempotent.
    const bulkId=randomUUID(),bulkSchedule=interview(bulkId,1,260);
    const bulkPath='/admin/applications/jobs/'+open+'/interviews/bulk';
    await call(bulkPath,409,{admin:true,method:'POST',body:{items:[{applicationId:experiencedApplication.id,schedule:bulkSchedule}]}});
    await call(bulkPath,200,{admin:true,method:'POST',body:{items:[{applicationId:later.id,schedule:bulkSchedule}]}});
    await call(bulkPath,200,{admin:true,method:'POST',body:{items:[{applicationId:later.id,schedule:bulkSchedule}]}});
    const candidateB=(await call('/applicant/applications/'+later.id,200,{cookie:b.cookie})).value.data;
    assert.equal(candidateB.pipeline.rounds[0].appointment.id,bulkId);
    await call(otherAppPath+'/interviews',409,{admin:true,method:'POST',body:{...interview(randomUUID(),1,260),scheduledAt:bulkSchedule.scheduledAt}});
    await call(laterPath+'/interviews/'+bulkId+'/cancel',200,{admin:true,method:'POST',body:{}});
    assert.equal((await call(laterPath,200,{admin:true})).value.data.pipeline.rounds[0].appointment.state,'CANCELLED');
    // Use the disposable database to simulate elapsed interview time.
    await call(candidatePath+replacementId+'/respond',200,{cookie:a.cookie,method:'POST',body:{action:'ACCEPT'}});
    await pool.query("UPDATE applicant_interviews SET scheduled_at=now()-interval '1 hour' WHERE id=$1",[replacementId]);
    const passed=await call(schedulePath+'/'+replacementId+'/result',200,{admin:true,method:'POST',body:{result:'PASSED',feedback:'Private fixture feedback'}});
    assert.equal(passed.value.data.pipeline.currentRound,2);
    assert.equal(passed.value.data.pipeline.rounds[0].status,'PASSED');
    assert.equal(passed.value.data.pipeline.rounds[1].status,'READY_TO_SCHEDULE');
    const readyDesk=(await call(deskPath+'?stage=READY',200,{admin:true})).value;
    assert.ok(readyDesk.data.some(i=>i.applicationId===application.id&&i.roundPosition===2&&i.appointmentId===null));

    await call(adminPath+'/final-selection',409,{admin:true,method:'POST',body:{outcome:'SELECTED'}});
    const secondId=randomUUID();
    await call(schedulePath,200,{admin:true,method:'POST',body:interview(secondId,2,300)});
    await pool.query("UPDATE applicant_interviews SET scheduled_at=now()-interval '1 hour' WHERE id=$1",[secondId]);
    const allPassed=await call(schedulePath+'/'+secondId+'/result',200,{admin:true,method:'POST',body:{result:'PASSED',feedback:'Private round 2 feedback'}});
    assert.equal(allPassed.value.data.pipeline.outcome,'AWAITING_FINAL_SELECTION');
    const finalDesk=(await call(deskPath+'?stage=FINAL_DECISION',200,{admin:true})).value;
    assert.ok(finalDesk.data.some(i=>i.applicationId===application.id&&i.appointmentId===secondId&&i.canManage));

    const selected=await call(adminPath+'/final-selection',200,{admin:true,method:'POST',body:{outcome:'SELECTED'}});
    assert.equal(selected.value.data.pipeline.outcome,'SELECTED');
    const ownSelected=(await call('/applicant/applications/'+application.id,200,{cookie:a.cookie})).value.data;
    assert.equal(ownSelected.pipeline.outcome,'SELECTED');
    assert.ok(!JSON.stringify(ownSelected).includes('Private fixture feedback'));
    assert.ok(!('interviewHistory' in ownSelected)&&ownSelected.recruitmentEvents.every(e=>!('emailStatus' in e)));
    const userUpdates=await call('/applicant/applications/'+application.id+'/recruitment-events?page=1&pageSize=10',200,{cookie:a.cookie});
    assert.ok(userUpdates.value.data.every(e=>!('emailStatus' in e)));
    assert.equal(userUpdates.value.pagination.pageSize,10);
    await call('/applicant/applications/'+application.id+'/recruitment-events',404,{cookie:b.cookie});
    await call(adminPath+'/recruitment-events',401,{cookie:a.cookie});
    const adminUpdates=await call(adminPath+'/recruitment-events?page=1&pageSize=10',200,{admin:true});
    assert.ok(adminUpdates.value.data.some(e=>'emailStatus' in e));
    const historyPage=await call(adminPath+'/interview-history?page=1&pageSize=10',200,{admin:true});
    assert.ok(historyPage.value.data.some(e=>e.feedback==='Private fixture feedback'));


    const {siteSchema,seedSite}=require('../src/modules/site/site.table.ts');
    const legacyContactSchema=fs.readFileSync('database/schema.sql','utf8').split('CREATE TABLE IF NOT EXISTS contact_enquiries (')[1].split(');')[0];
    await db.exec('CREATE TABLE IF NOT EXISTS contact_enquiries ('+legacyContactSchema+');');
    await db.exec("INSERT INTO contact_enquiries(id,enquiry_number,name,email,subject,message,status) VALUES('legacy-enquiry','LEGACY-001','QA Legacy','legacy@example.test','QA old record','Legacy record retained','CLOSED')");
    await db.exec(siteSchema);await db.exec(siteSchema);await seedSite(pool);await seedSite(pool);
    // Offer letter lifecycle on the selected fictional application; no mail provider calls.
    const offerPath=adminPath+'/offers', ownOfferPath='/applicant/applications/'+application.id+'/offers';
    const offerPayload=(id)=>({requestId:id,designation:'QA Engineer',joiningDate:new Date(Date.now()+86400000*10).toISOString().slice(0,10),respondBy:new Date(Date.now()+86400000).toISOString(),annualCtc:450000,fileName:'qa-offer.pdf',contentBase64:pdf,revisionReason:'QA version change'});
    const offer1=randomUUID(),offer2=randomUUID(),offer3=randomUUID();
    const createOffer=(id,expected=201,path=offerPath,override={})=>call(path,expected,{admin:true,method:'POST',body:{...offerPayload(id),...override}});
    const actionOffer=(id,action,expected=200)=>call(offerPath+'/'+id+'/'+action,expected,{admin:true,method:'POST',body:{}});
    const respondOffer=(id,action,expected=200,cookie=a.cookie)=>call(ownOfferPath+'/'+id+'/respond',expected,{cookie,method:'POST',body:{action,note:'Synthetic QA response'}});
    await createOffer(randomUUID(),409,laterPath+'/offers');
    await createOffer(randomUUID(),400,offerPath,{fileName:'not.pdf',contentBase64:png});
    await createOffer(randomUUID(),400,offerPath,{respondBy:new Date(Date.now()-86400000).toISOString()});
    const draftOffer=await createOffer(offer1);
    assert.equal(draftOffer.value.data.offer.state,'DRAFT');
    assert.equal(draftOffer.value.data.offer.version,1);
    assert.ok(!('content' in draftOffer.value.data.offer));
    await createOffer(offer1);await createOffer(randomUUID(),409);
    assert.equal((await call('/applicant/applications/'+application.id,200,{cookie:a.cookie})).value.data.offer,null);
    assert.equal((await call(ownOfferPath,200,{cookie:a.cookie})).value.data.length,0);
    await call(ownOfferPath+'/'+offer1+'/download',404,{cookie:a.cookie});
    await respondOffer(offer1,'ACCEPT',404);
    const adminDownload=await call(offerPath+'/'+offer1+'/download',200,{admin:true,binary:true});
    assert.equal(adminDownload.value.toString('base64'),pdf);
    await call(offerPath+'/'+offer1+'/download',401,{cookie:a.cookie});
    await actionOffer(offer1,'release');await actionOffer(offer1,'release');
    const released=(await call('/applicant/applications/'+application.id,200,{cookie:a.cookie})).value.data;
    assert.equal(released.offer.state,'RELEASED');
    assert.equal(released.recruitmentEvents.filter(e=>e.kind==='OFFER_RELEASED').length,1);
    assert.ok(released.recruitmentEvents.every(e=>!('emailStatus' in e)));
    await call(ownOfferPath+'/'+offer1+'/download',404,{cookie:b.cookie});
    await respondOffer(offer1,'ACCEPT',404,b.cookie);
    const downloaded=await call(ownOfferPath+'/'+offer1+'/download',200,{cookie:a.cookie,binary:true});
    assert.equal(downloaded.value.toString('base64'),pdf);
    assert.equal(downloaded.headers.get('x-content-type-options'),'nosniff');
    assert.match(downloaded.headers.get('cache-control'),/no-store/);
    await actionOffer(offer1,'withdraw');await respondOffer(offer1,'ACCEPT',409);
    await createOffer(offer2);await actionOffer(offer2,'release');
    await pool.query("UPDATE applicant_offers SET respond_by=now()-interval '1 minute' WHERE id=$1",[offer2]);
    await respondOffer(offer2,'ACCEPT',409);await actionOffer(offer2,'withdraw');
    const genBody={requestId:offer3,designation:'QA Engineer',joiningDate:offerPayload(offer3).joiningDate,respondBy:offerPayload(offer3).respondBy,revisionReason:'QA generated offer revision',terms:{department:'Software Engineering',employmentType:'Full-Time',compensationBasis:'ANNUAL_CTC',compensationAmount:450000,location:'Hyderabad',workMode:'Hybrid',probation:'3 months',terms:'Fictional QA fixture. Not a real employment offer.',signatoryName:'QA Signatory',signatoryDesignation:'HR Manager',applicantAddress:''}};
    await call(offerPath+'/generate',400,{admin:true,method:'POST',body:{...genBody,revisionReason:''}});
    const generated=await call(offerPath+'/generate',201,{admin:true,method:'POST',body:genBody});
    assert.equal(generated.value.data.offer.generated,true);assert.equal(generated.value.data.offer.revisionReason,'QA generated offer revision');
    const preview=(await call(offerPath+'/'+offer3+'/download',200,{admin:true,binary:true})).value;assert.ok(preview.subarray(0,4).toString()==='%PDF');
    await call(ownOfferPath+'/'+offer3+'/download',404,{cookie:a.cookie});
    await actionOffer(offer3,'release');
    const issuedPdf=(await call(ownOfferPath+'/'+offer3+'/download',200,{cookie:a.cookie,binary:true})).value;assert.ok(issuedPdf.subarray(0,4).toString()==='%PDF');assert.notDeepEqual(preview,issuedPdf);
    const brandBefore=(await pool.query('SELECT data FROM site_company WHERE id=1')).rows[0].data;
    await pool.query("UPDATE site_company SET data=jsonb_set(data,'{email}',to_jsonb('qa-change@example.test'::text)) WHERE id=1");
    const downloadedAgain=(await call(ownOfferPath+'/'+offer3+'/download',200,{cookie:a.cookie,binary:true})).value;assert.deepEqual(issuedPdf,downloadedAgain);
    await pool.query('UPDATE site_company SET data=$1::jsonb WHERE id=1',[JSON.stringify(brandBefore)]);
    assert.ok(!('revisionReason' in (await call('/applicant/applications/'+application.id,200,{cookie:a.cookie})).value.data.offer));
    fs.writeFileSync('/tmp/gts-template-preview.pdf',preview);fs.writeFileSync('/tmp/gts-template-issuedPdf.pdf',issuedPdf);
    await respondOffer(offer3,'DECLINE');await respondOffer(offer3,'DECLINE');
    await respondOffer(offer3,'ACCEPT',409);
    const offer4=randomUUID(),directPath=offerPath+'/issue-upload';
    await call(directPath,401,{cookie:a.cookie,method:'POST',body:offerPayload(offer4)});
    await call(directPath,400,{admin:true,method:'POST',body:{...offerPayload(offer4),fileName:'not.pdf',contentBase64:png}});
    const direct=await call(directPath,201,{admin:true,method:'POST',body:offerPayload(offer4)});
    assert.equal(direct.value.data.offer.state,'RELEASED');assert.equal(direct.value.data.offer.id,offer4);
    const applicantDirect=(await call('/applicant/applications/'+application.id,200,{cookie:a.cookie})).value.data;
    assert.equal(applicantDirect.offer.id,offer4);assert.equal(applicantDirect.offer.state,'RELEASED');
    await call(directPath,201,{admin:true,method:'POST',body:offerPayload(offer4)});
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM applicant_recruitment_events WHERE offer_id=$1 AND kind='OFFER_RELEASED'",[offer4])).rows[0].count,1);
    await call(directPath,409,{admin:true,method:'POST',body:offerPayload(randomUUID())});

    const acceptedOffer=await respondOffer(offer4,'ACCEPT');
    assert.equal(acceptedOffer.value.data.offer.state,'ACCEPTED');
    await respondOffer(offer4,'ACCEPT');await actionOffer(offer4,'withdraw',409);await createOffer(randomUUID(),409);
    assert.equal((await call(offerPath,200,{admin:true})).value.data.length,4);
    assert.equal((await call(ownOfferPath,200,{cookie:a.cookie})).value.data.length,4);
    assert.equal((await call(offerPath+'?pageSize=11',400,{admin:true})).status,400);
    assert.equal((await call(ownOfferPath,404,{cookie:b.cookie})).status,404);
    console.log('PASS: draft private, release idempotent, protected PDF downloads, version history, withdrawal, expiration, decline and accept, valid selection and mail state.');

    // Recruitment-to-employee handoff on the accepted, fictional offer.
    const inviteBody={department:'Software Engineering',designation:'QA Engineer',location:'Hyderabad',employmentType:'Full-Time',reportingManager:'QA Manager'};
    const invitePath=adminPath+'/onboarding/invite', cancelPath=adminPath+'/onboarding/cancel';
    const submitPath='/applicant/applications/'+application.id+'/onboarding/submit';
    const form={phone:'+919000000001',bloodGroup:'Unknown',emergencyContact:'+919000000002',fileName:'qa.png',contentBase64:png,consent:true};
    await call(invitePath,403,{method:'POST',admin:true,body:inviteBody});
    await pool.query("UPDATE admin_users SET role='HR_MANAGER' WHERE id=$1",[adminId]);
    await call(laterPath+'/onboarding/invite',409,{method:'POST',admin:true,body:inviteBody});
    await call(invitePath,400,{method:'POST',admin:true,body:{...inviteBody,department:'Not a department'}});
    await call(submitPath,409,{method:'POST',cookie:a.cookie,body:form});
    await pool.query("INSERT INTO employees(id,full_name,email,department,designation,joining_date,status) VALUES('existing-fixture','Existing QA','FIRST@EXAMPLE.TEST','Software Engineering','QA',CURRENT_DATE,'PENDING')");
    await call(invitePath,409,{method:'POST',admin:true,body:inviteBody});
    await pool.query("DELETE FROM employees WHERE id='existing-fixture'");
    const invited=await call(invitePath,200,{method:'POST',admin:true,body:inviteBody});
    const iid=invited.value.data.onboarding.id;
    assert.equal(invited.value.data.onboarding.status,'INVITED');assert.equal(invited.value.data.onboarding.employeeCode,null);
    assert.equal((await call(invitePath,200,{method:'POST',admin:true,body:inviteBody})).value.data.onboarding.id,iid);
    await call(invitePath,409,{method:'POST',admin:true,body:{...inviteBody,location:'Bengaluru'}});
    await call(cancelPath,200,{method:'POST',admin:true,body:{}});
    await call(submitPath,409,{method:'POST',cookie:a.cookie,body:form});
    await call(invitePath,200,{method:'POST',admin:true,body:inviteBody});
    await call(submitPath,404,{method:'POST',cookie:b.cookie,body:form});
    await call(submitPath,400,{method:'POST',cookie:a.cookie,body:{...form,consent:false}});
    await call(submitPath,400,{method:'POST',cookie:a.cookie,body:{...form,fileName:'fake.pdf',contentBase64:pdf}});
    const dual=await Promise.all([call(submitPath,200,{method:'POST',cookie:a.cookie,body:form}),call(submitPath,200,{method:'POST',cookie:a.cookie,body:form})]);
    const er=dual[0].value.data.onboarding;assert.equal(er.id,iid);assert.equal(er.employeeId,dual[1].value.data.onboarding.employeeId);assert.equal(er.employeeStatus,'PENDING');assert.equal(er.employeeCode,null);
    const saved=(await pool.query('SELECT * FROM employees WHERE id=$1',[er.employeeId])).rows[0];
    assert.equal(saved.status,'PENDING');assert.equal(saved.employee_code,null);assert.equal(saved.verification_token,null);assert.equal(saved.id_card_status,'NOT_GENERATED');assert.equal(saved.email_status,'NOT_SENT');
    assert.equal((await pool.query("SELECT count(*)::int AS total FROM employees WHERE lower(email)='first@example.test'")).rows[0].total,1);
    await call(cancelPath,409,{method:'POST',admin:true,body:{}});
    const pending=await call('/admin/employees?status=PENDING&page=1&pageSize=10',200,{admin:true});assert.ok(JSON.stringify(pending.value).includes(er.employeeId));
    await call('/admin/employees/'+er.employeeId+'/assign-code',409,{method:'POST',admin:true,body:{customCode:'PREMATURE'}});
    await pool.query("UPDATE employees SET verification_token='legacy-unissued-token' WHERE id=$1",[er.employeeId]);
    const {adminEmployeeService}=require('../src/modules/admin/employees/admin.employees.service.ts');
    assert.equal((await adminEmployeeService.verifyCardByToken('legacy-unissued-token')).verified,false);
    await pool.query("UPDATE admin_users SET role='RECRUITER' WHERE id=$1",[adminId]);
    await call('/admin/employees/'+er.employeeId+'/approve',403,{method:'POST',admin:true,body:{}});
    await pool.query("UPDATE admin_users SET role='HR_MANAGER' WHERE id=$1",[adminId]);
    const {mailService,sendEmployeeBrevo}=require('../src/shared/services/mail.service.ts');let emailCalls=0;
    const sendInput={to:'fictional@example.test',subject:'QA',html:'<p>QA</p>',key:'fixture',senderEmail:'sender@example.test',senderName:'QA'};
    const provider=await sendEmployeeBrevo(sendInput,async(url,opts)=>{assert.equal(url,'https://api.brevo.com/v3/smtp/email');assert.equal(JSON.parse(opts.body).to[0].email,sendInput.to);return new Response(JSON.stringify({messageId:'fake-receipt'}),{status:201});});
    assert.equal(provider.success,true);assert.equal(provider.mode,'LIVE_BREVO');
    assert.equal((await sendEmployeeBrevo(sendInput,async()=>new Response(null,{status:400}))).success,false);
    assert.equal((await sendEmployeeBrevo(sendInput,async()=>{throw Error('fixture connection error')})).success,false);

    mailService.sendDigitalIdCardEmail=async()=>{emailCalls++;return {success:true,mode:'DEV_CONSOLE'};};
    const issued=await call('/admin/employees/'+er.employeeId+'/approve',200,{method:'POST',admin:true,body:{customCode:'GTS-QA-ONBOARDING'}});
    assert.equal(emailCalls,1);assert.equal(issued.value.data.employeeCode,'GTS-QA-ONBOARDING');assert.equal(issued.value.data.emailStatus,'NOT_SENT');
    assert.equal((await adminEmployeeService.verifyCardByToken(issued.value.data.verificationToken)).verified,true);
    const afterApproval=(await call('/applicant/applications/'+application.id,200,{cookie:a.cookie})).value.data.onboarding;
    assert.equal(afterApproval.employeeStatus,'ACTIVE');assert.equal(afterApproval.employeeCode,'GTS-QA-ONBOARDING');
    assert.ok(!('verificationToken' in afterApproval));
    const jobCounts=(await call(pipelinePath,200,{admin:true})).value.data.onboardingCounts;assert.equal(jobCounts.ACTIVE,1);
    await call('/admin/employees/'+er.employeeId+'/reject',200,{method:'POST',admin:true,body:{reason:'QA test recovery'}});
    const afterReject=await adminEmployeeService.verifyCardByToken(issued.value.data.verificationToken);assert.equal(afterReject.verified,false);
    const reapproved=await call('/admin/employees/'+er.employeeId+'/approve',200,{method:'POST',admin:true,body:{customCode:'GTS-QA-ONBOARDING'}});
    assert.equal(reapproved.value.data.id,er.employeeId);
    console.log('PASS: accepted offer, HR gate, same-email conflict, invite cancel, protected upload, concurrent idempotent pending employee, unissued verification, HR approval, same-record recovery, applicant state and job counts.');
    // Populate bounded metadata to test server-side record cap and stable order.
    for (let i = 0; i < 18; i++) {
      await pool.query(
        `INSERT INTO applicant_documents (id,applicant_id,kind,file_name,mime_type,size_bytes,content)
         VALUES ($1,$2,'CERTIFICATE',$3,'application/pdf',$4,$5)`,
        [randomUUID(), a.id, 'fixture-' + i + '.pdf', Buffer.from(pdf, 'base64').length, Buffer.from(pdf, 'base64')],
      );
    }
    const d1 = await call('/applicant/documents?page=1&pageSize=10', 200, { cookie: a.cookie });
    const d2 = await call('/applicant/documents?page=2&pageSize=10', 200, { cookie: a.cookie });
    assert.equal(d1.value.data.length, 10); assert.equal(d2.value.data.length, 10);
    assert.equal(d2.value.pagination.total, 20);
    assert.equal(new Set([...d1.value.data, ...d2.value.data].map(doc => doc.id)).size, 20);
    assert.ok([...d1.value.data, ...d2.value.data].every(doc => !('content' in doc)));
    await call('/applicant/documents?pageSize=11', 400, { cookie: a.cookie });
    assert.equal((await upload(a.cookie, 'RESUME', 'quota.pdf', pdf, 409)).value.code, 'DOCUMENT_QUOTA');
    await call('/admin/applications?pageSize=11', 400, { admin: true });

    // Directory and recruitment overview: no account credentials or unattached file bytes.
    await call('/admin/applicants',401);
    const list=await call('/admin/applicants?page=1&pageSize=10',200,{admin:true});
    assert.ok(list.value.data.some(r=>r.id===a.id));assert.ok(list.value.data.every(r=>!('password_hash' in r)));
    const filtered=await call('/admin/applicants?search=first&jobId='+open+'&applicationStatus=OFFER_ACCEPTED',200,{admin:true});
    assert.equal(filtered.value.data.length,1);assert.equal(filtered.value.data[0].id,a.id);
    const profile=await call('/admin/applicants/'+a.id,200,{admin:true});assert.equal(profile.value.data.profile.email,'first@example.test');
    assert.ok((await call('/admin/applicants/'+a.id+'/applications?page=1&pageSize=10',200,{admin:true})).value.data.some(x=>x.id===application.id));
    const ownOffers=await call('/applicant/offers?page=1&pageSize=10',200,{cookie:a.cookie});
    assert.equal(ownOffers.value.data[0].id,offer4);assert.equal(ownOffers.value.data[0].state,'ACCEPTED');
    assert.equal((await call('/applicant/offers',200,{cookie:b.cookie})).value.data.length,0);
    assert.equal((await call('/admin/applications/overview',200,{admin:true})).value.data.acceptedOffers,1);
    const kpis=(await call('/admin/applications/overview',200,{admin:true})).value.data;
    for(const [key,stage] of Object.entries({shortlisted:'IN_PROCESS',selected:'SELECTED',issuedApplications:'OFFER_ISSUED',acceptedOffers:'OFFER_ACCEPTED',onboardingPending:'ONBOARDING_PENDING',employeesOnboarded:'ONBOARDED'})){
      const list=(await call('/admin/applications?stage='+stage+'&page=1&pageSize=10',200,{admin:true})).value;
      assert.equal(list.pagination.total,kpis[key],key+' matches drilldown records');
      assert.ok(list.data.length<=10);
    }
    await call('/admin/applications?stage=INVALID',400,{admin:true});
    console.log('PASS: recruitment overview KPI counts match every stage-filtered list and invalid filters are rejected.');

    await pool.query("UPDATE admin_users SET role='RECRUITER' WHERE id=$1",[adminId]);
    await call('/admin/applicants/'+b.id+'/status',403,{method:'PATCH',admin:true,body:{status:'DISABLED'}});
    await pool.query("UPDATE admin_users SET role='HR_MANAGER' WHERE id=$1",[adminId]);
    await call('/admin/applicants/'+b.id+'/status',200,{method:'PATCH',admin:true,body:{status:'DISABLED'}});
    await call('/applicant/profile',401,{cookie:b.cookie});
    assert.equal((await call('/admin/applicants/'+b.id,200,{admin:true})).value.data.status,'DISABLED');
    assert.ok((await call('/admin/applicants/'+b.id+'/applications',200,{admin:true})).value.data.length>0);
    await call('/admin/applicants/'+b.id+'/status',200,{method:'PATCH',admin:true,body:{status:'ACTIVE'}});
    await call('/applicant/profile',401,{cookie:b.cookie});
    const bAgain=await call('/applicant/auth/login',200,{method:'POST',body:{email:'second@example.test',password}});
    await call('/applicant/profile',200,{cookie:bAgain.headers.get('set-cookie').split(';')[0]});
    const accountAudit=await pool.query("SELECT count(*)::int AS total FROM audit_logs WHERE target_id=$1 AND action IN ('APPLICANT_DISABLED','APPLICANT_ACTIVE')",[b.id]);assert.equal(accountAudit.rows[0].total,2);
    await call('/admin/applicants?pageSize=11',400,{admin:true});
    console.log('PASS: applicant directory, same-job/stage filtering, account deactivation and session revocation, active re-login, audit, applicant-only offers and real recruitment metrics.');
    // Company content, services and contact enquiry persistence: isolated DB only.
    await db.exec(siteSchema);await seedSite(pool);await seedSite(pool);
    const publicCompany=await call('/public/company',200);assert.equal(publicCompany.value.data.name,'GTSInfo');
    const catalog=await call('/public/services?page=1&pageSize=10',200);assert.equal(catalog.value.pagination.total,6);
    await call('/admin/content/company',403,{admin:true});await call('/admin/enquiries',401);
    await pool.query("UPDATE admin_users SET role='SUPER_ADMIN' WHERE id=$1",[adminId]);
    const legacyEnquiry=(await call('/admin/enquiries/legacy-enquiry',200,{admin:true})).value.data;assert.equal(legacyEnquiry.fullName,'QA Legacy');assert.equal(legacyEnquiry.status,'RESOLVED');assert.equal(legacyEnquiry.version,1);
    const legacyList=(await call('/admin/enquiries?search=QA%20old%20record&status=RESOLVED',200,{admin:true})).value;assert.equal(legacyList.pagination.total,1);
    const company=(await call('/admin/content/company',200,{admin:true})).value.data;
    const changed=await call('/admin/content/company',200,{admin:true,method:'PUT',body:{version:company.version,data:{...company.data,mission:'QA mission content'}}});
    assert.equal((await call('/public/company',200)).value.data.mission,'QA mission content');
    await call('/admin/content/company',409,{admin:true,method:'PUT',body:{version:company.version,data:company.data}});
    await call('/admin/content/company',200,{admin:true,method:'PUT',body:{version:changed.value.data.version,data:company.data}});
    const svcBody={slug:'qa-catalog-fixture',title:'QA Catalog Fixture',category:'QA Testing',iconName:'Code2',shortDescription:'Fictional QA',fullDescription:'Fictional test only',capabilities:['QA'],technologies:['Fixture'],isPlaceholderNotice:'QA only',displayOrder:1};
    let svc=(await call('/admin/content/services',201,{admin:true,method:'POST',body:svcBody})).value.data;
    assert.equal(svc.status,'draft');assert.equal((await call('/public/services?search=QA%20Catalog%20Fixture',200)).value.pagination.total,0);
    let image=(await call('/admin/content/services/'+svc.id+'/image',200,{admin:true,method:'PUT',body:{version:svc.version,fileName:'qa.png',contentBase64:png}})).value.data;assert.equal(image.hasImage,true);
    await call('/public/services/'+svc.id+'/image',404);
    await call('/admin/content/services/'+svc.id+'/image',401);
    svc=(await call('/admin/content/services/'+svc.id+'/status',200,{admin:true,method:'PATCH',body:{version:image.version,status:'published'}})).value.data;
    const visible=(await call('/public/services?category=QA%20Testing&pageSize=10',200)).value.data;assert.equal(visible[0].id,svc.id);assert.equal(visible[0].hasImage,true);assert.ok(!('version' in visible[0])&&!('image' in visible[0]));
    const loadedImg=await call('/public/services/'+svc.id+'/image',200,{binary:true});assert.equal(loadedImg.value.toString('base64'),png);
    await call('/admin/content/services/'+svc.id,409,{admin:true,method:'PUT',body:{...Object.fromEntries(Object.entries(svcBody).filter(([k])=>k!=='slug')),version:image.version}});
    svc=(await call('/admin/content/services/'+svc.id+'/status',200,{admin:true,method:'PATCH',body:{version:svc.version,status:'draft'}})).value.data;
    await call('/public/services/'+svc.id+'/image',404);
    svc=(await call('/admin/content/services/'+svc.id+'/status',200,{admin:true,method:'PATCH',body:{version:svc.version,status:'archived'}})).value.data;
    await seedSite(pool);assert.equal((await call('/public/services?search=QA%20Catalog%20Fixture',200)).value.pagination.total,0);
    await call('/public/services?pageSize=11',400);await call('/admin/content/services?pageSize=11',400,{admin:true});
    const enquiry={requestId:randomUUID(),name:'QA Enquirer',email:'enquiry@example.test',phone:'',subject:'QA enquiry only',message:'Fictional testing of the contact storage.',website:''};
    await call('/public/contact',403,{method:'POST',source:null,body:enquiry});
    await call('/public/contact',400,{method:'POST',body:{...enquiry,message:'x'}});
    const c1=await call('/public/contact',201,{method:'POST',body:enquiry});
    await call('/public/contact',201,{method:'POST',body:enquiry});await call('/public/contact',409,{method:'POST',body:{...enquiry,subject:'Changed'}});
    assert.equal((await call('/admin/enquiries?search=QA%20enquiry%20only',200,{admin:true})).value.pagination.total,1);
    const ce=(await call('/admin/enquiries/'+c1.value.reference,200,{admin:true})).value.data;
    assert.equal((await call('/admin/enquiries?search='+ce.id,200,{admin:true})).value.pagination.total,1);
    const progressed=(await call('/admin/enquiries/'+ce.id+'/status',200,{admin:true,method:'PATCH',body:{version:ce.version,status:'IN_PROGRESS',remarks:'Internal QA note'}})).value.data;
    await call('/admin/enquiries/'+ce.id+'/status',409,{admin:true,method:'PATCH',body:{version:ce.version,status:'RESOLVED',remarks:''}});
    await call('/admin/enquiries/'+ce.id+'/status',200,{admin:true,method:'PATCH',body:{version:progressed.version,status:'RESOLVED',remarks:'QA closed'}});
    const enquiryHistory=(await call('/admin/enquiries/'+ce.id+'/history?pageSize=10',200,{admin:true})).value;assert.equal(enquiryHistory.pagination.total,2);
    await call('/admin/enquiries/'+ce.id,401);await call('/public/contact',404);
    for(let i=0;i<4;i++)await call('/public/contact',201,{method:'POST',body:{...enquiry,requestId:randomUUID()}});
    await call('/public/contact',429,{method:'POST',body:{...enquiry,requestId:randomUUID()}});
    await pool.query("UPDATE admin_users SET role='RECRUITER' WHERE id=$1",[adminId]);await call('/admin/enquiries',403,{admin:true});await call('/admin/content/services',403,{admin:true});
    await pool.query("UPDATE admin_users SET role='HR_MANAGER' WHERE id=$1",[adminId]);
    console.log('PASS: idempotent original catalog, versioned company content, draft/publish/unpublish/archive, image ownership and public visibility, ten-per-page, validated persisted contact, idempotency rate limit, private enquiry notes/history, role gates.');
    await pool.query('UPDATE admin_users SET is_active=false WHERE id=$1', [adminId]);
    await call('/admin/applications', [401, 403], { admin: true });
    // Auto-email outbox: committed new notifications only. All addresses and
    // transport are isolated fixtures; the injected delivery function never contacts Brevo.
    const {drainRecruitmentEmailQueue}=require('../src/modules/recruitment/recruitment.email-worker.ts');
    const {recordRecruitmentEvent}=require('../src/modules/recruitment/recruitment.interviews.ts');
    await pool.query('UPDATE applicant_recruitment_events SET email_auto_queued=false');
    await pool.query("UPDATE applicant_accounts SET email='first@fixture-mail.localdomain',status='ACTIVE' WHERE id=$1",[a.id]);
    for(const kind of ['QA_AUTO_ACCEPT','QA_AUTO_FAIL','QA_AUTO_UNKNOWN'])await recordRecruitmentEvent(pool,application.id,null,kind,kind,true);
    const oldMailId=randomUUID(),staleMailId=randomUUID();
    await pool.query("INSERT INTO applicant_recruitment_events(id,application_id,kind,message,email_status,email_auto_queued) VALUES($1,$2,'QA_LEGACY','Old pending notification','PENDING',false)",[oldMailId,application.id]);
    await pool.query("INSERT INTO applicant_recruitment_events(id,application_id,kind,message,email_status,email_auto_queued,email_attempts,email_claimed_at) VALUES($1,$2,'QA_STALE','Interrupted notification','SENDING',true,1,now()-interval '3 minutes')",[staleMailId,application.id]);
    await recordRecruitmentEvent(pool,later.id,null,'QA_RESERVED','Synthetic recipient must be suppressed',true);
    const sent=[];
    const deliver=async m=>{sent.push(m.message);return {status:m.message==='QA_AUTO_ACCEPT'?'ACCEPTED':m.message==='QA_AUTO_FAIL'?'FAILED':'UNKNOWN',providerId:'fixture-provider'};};
    assert.equal(await drainRecruitmentEmailQueue(deliver),3);
    assert.equal(await drainRecruitmentEmailQueue(deliver),0);
    assert.equal(sent.length,3);
    const mailRows=(await pool.query("SELECT kind,email_status,email_attempts FROM applicant_recruitment_events WHERE kind LIKE 'QA_%'")).rows;
    const state=Object.fromEntries(mailRows.map(x=>[x.kind,x.email_status]));
    assert.equal(state.QA_AUTO_ACCEPT,'ACCEPTED');assert.equal(state.QA_AUTO_FAIL,'FAILED');assert.equal(state.QA_AUTO_UNKNOWN,'UNKNOWN');
    assert.equal(state.QA_LEGACY,'PENDING');assert.equal(state.QA_STALE,'UNKNOWN');assert.equal(state.QA_RESERVED,'NOT_APPLICABLE');
    console.log('PASS: auto-email queue sends newly committed items once; rejected/uncertain sends independently tracked; legacy, stale and reserved-recipient protections.');
    console.log('PASS: actual Express and isolated PostgreSQL; applicant profile, zero experience, phone gate, private uploads/ownership and download headers, limits/pagination, closed/expired/draft, concurrent duplicates, retained profile/docs, private notes, admin review/history, disabled admin, job-specific versioned pipelines and independent candidate tracking, interview schedules, stale responses, bulk, private feedback and final selection.');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await db.close();
  }
}
void run().catch(error => { console.error(error); process.exitCode = 1; });
