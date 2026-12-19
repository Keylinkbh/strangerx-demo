// Run only on the isolated Neon test branch, with DATABASE_URL and REPORT_ENCRYPTION_KEY injected.
'use strict';
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {makePostgresStore,postgresUrl}=require('./postgres-store');
const {Pool}=require('pg');
const port=31236,base='http://127.0.0.1:'+port,secret=randomBytes(32).toString('hex');
let child,store,pool;
async function start(){
  child=spawn(process.execPath,['server.js'],{env:{...process.env,REPORT_STORE_PATH:'',PORT:String(port),ADMIN_TOKEN:secret,BETA_ACCESS_CODE:''},stdio:'ignore'});
  for(let i=0;i<100;i++){try{if((await fetch(base+'/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}
  throw Error('Application did not start');
}
async function stop(){if(child&&!child.killed){await new Promise(resolve=>{child.once('exit',resolve);child.kill();});}child=null;}
async function post(route,data={},token=''){
  const r=await fetch(base+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://www.stranzoo.com',Authorization:'Bearer '+token},body:JSON.stringify(data)});
  return {status:r.status,...await r.json()};
}
async function main(){
  // Prevent accidentally targeting the production branch.
  assert.ok(process.env.TEST_BRANCH_HOST && new URL(process.env.DATABASE_URL).hostname===process.env.TEST_BRANCH_HOST,'Explicit test branch host required');
  store=makePostgresStore(process.env.DATABASE_URL,process.env.REPORT_ENCRYPTION_KEY);
  await store.check();
  pool=new Pool({connectionString:postgresUrl(process.env.DATABASE_URL),max:1,connectionTimeoutMillis:8000,enableChannelBinding:true});
  console.log('Verified TLS connection and schema access');
  await start();
  assert.deepEqual(await (await fetch(base+'/config')).json(),{betaInvite:false,reportStorage:'postgres'});
  const a=(await post('join',{adult:true,rules:true})).id,b=(await post('join',{adult:true,rules:true})).id;
  const code='DEMODATABASE'+randomBytes(6).toString('hex').toUpperCase();
  assert.equal((await post('start',{code},a)).status,200);assert.equal((await post('start',{code},b)).status,200);
  const match=await post('poll',{ack:0},a);assert.ok(match.paired);
  const marker='synthetic-report-'+randomBytes(6).toString('hex');
  assert.equal((await post('message',{room:match.room,text:marker,mid:'test-'+randomBytes(6).toString('hex')},b)).status,200);
  const report=await post('report',{room:match.room,reason:'harassment',include:true},a);
  assert.equal(report.status,200);assert.ok(report.reference);
  const f=await post('join',{adult:true,rules:true,purpose:'feedback'});
  const feedback=await post('feedback',{text:'synthetic contact verification',category:'bug'},f.id);
  assert.equal(feedback.status,200);assert.ok(feedback.reference);
  const raw=await pool.query('SELECT payload,status FROM moderation.reports WHERE id=$1',[report.reference]);
  assert.equal(raw.rowCount,1);assert.ok(!raw.rows[0].payload.includes(marker));assert.equal((await store.get(report.reference)).evidence[0].text,marker);
  assert.equal((await post('admin/list',{},'invalid')).status,403);
  const rows=await post('admin/list',{},secret);assert.equal(rows.status,200);
  assert.equal(rows.reports.find(r=>r.id===report.reference).evidence[0].text,marker);
  const race=await Promise.all([post('admin/action',{id:feedback.reference,action:'resolve'},secret),post('admin/action',{id:feedback.reference,action:'dismiss'},secret)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const reviewed=(await store.get(feedback.reference)).status;assert.ok(['resolve','dismiss'].includes(reviewed));
  await stop();await start();
  const restored=await post('admin/list',{},secret);
  assert.equal(restored.status,200);assert.equal(restored.reports.find(r=>r.id===report.reference).evidence[0].text,marker);assert.equal(restored.reports.find(r=>r.id===feedback.reference).status,reviewed);
  const expired={id:randomBytes(10).toString('hex'),created:Date.now()-86400001,status:'open',kind:'feedback',reason:'contact request',text:'synthetic expired record'};
  assert.equal(await store.add(expired),true);assert.equal(await store.get(expired.id),null);
  await store.prune();assert.equal((await pool.query('SELECT id FROM moderation.reports WHERE id=$1',[expired.id])).rowCount,0);
  console.log('PASS: live test-branch report, feedback, encrypted evidence, admin authorization, atomic review, process restart persistence and expiry cleanup');
}
main().catch(e=>{console.error('Integration test failed:',e.code||e.name, /AssertionError/.test(e.name)?e.message:'database or application connection unavailable');process.exitCode=1;}).finally(async()=>{await stop();await store?.close();await pool?.end();});
