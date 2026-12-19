const {test,after,before}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const PORT=31234, base='http://127.0.0.1:'+PORT, secret='test-only-key-not-for-deployment-123456789';
let child;
before(async()=>{ child=spawn(process.execPath,['server.js'],{env:{...process.env,DATABASE_URL:'',REPORT_STORE_PATH:'',PORT:String(PORT),ADMIN_TOKEN:secret,CHAT_ACCESS_MODE:'public',BETA_ACCESS_CODE:'legacy-code-not-required-1234',REQUIRE_ADULT_PASS:'1'},stdio:['ignore','pipe','inherit']});
  for(let i=0;i<60;i++){try{if((await fetch(base+'/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,50));}throw Error('Service did not start');
});
after(()=>child?.kill());
async function post(route,b={},token='',origin='https://www.stranzoo.com'){const r=await fetch(base+'/'+route,{method:'POST',headers:{'Content-Type':'application/json','Origin':origin,Authorization:'Bearer '+token},body:JSON.stringify(b)});return {status:r.status,...await r.json()};}
const join=async(origin)=>{const r=await post('join',{adult:true,rules:true},'',origin);assert.equal(r.status,200);return r.id;};
const pair=async(a,b,code='STRANZOO_TEST'.replace('_','0'))=>{
  assert.equal((await post('start',{country:'BH',mode:'BD',code},a)).status,200);
  assert.equal((await post('start',{country:'BD',mode:'BH',code,visible:true},b)).status,200);
  const A=await post('poll',{ack:0},a);const B=await post('poll',{ack:0},b);assert.equal(A.paired,true);assert.equal(B.paired,true);assert.equal(A.room,B.room);return [A,B];
};
test('direct adult entry ignores legacy access secrets and personal passes, custom origins only, consent required',async()=>{
  assert.deepEqual(await (await fetch(base+'/config')).json(),{betaInvite:false,adultPass:false,reportStorage:'memory'});
  for(const o of ['https://www.stranzoo.com','https://stranzoo.com','https://strangerx-demo.onrender.com'])await join(o);
  assert.equal((await post('join',{adult:true,rules:true},'','https://evil.invalid')).status,403);
  assert.equal((await post('join',{adult:true})).status,400);
});
test('public pages and favicon have headers, unknown paths 404, beta not indexed',async()=>{
  for(const p of ['/','/privacy','/terms','/guidelines','/contact','/admin','/favicon.png','/robots.txt','/app.js','/style.css']){
    const r=await fetch(base+p);assert.equal(r.status,200,p);assert.equal(r.headers.get('x-robots-tag'),'noindex, nofollow');
    assert.ok(r.headers.get('content-security-policy'));
  }assert.equal((await fetch(base+'/server.js')).status,404);
});
test('support contact is present in all relevant public documents',async()=>{
  for(const route of ['/contact','/privacy','/terms','/guidelines']){
    const r=await fetch(base+route);const html=await r.text();assert.match(html,/href="mailto:info@stranzoo\.com"/);assert.equal(r.headers.get('x-robots-tag'),'noindex, nofollow');
  }
  assert.equal((await (await fetch(base+'/health')).json()).version,'1.5.0');
});
test('country matching and synchronized game, private invites, duplicate messages, report evidence and block',async()=>{
  const a=await join(),b=await join();const [A,B]=await pair(a,b,'');
  assert.equal(A.peerCountry,'BD');assert.equal(B.peerCountry,null);assert.ok(A.online>=2);
  const msg={room:A.room,text:'Test <script> literal text',mid:'message-12345678'};
  assert.equal((await post('message',msg,a)).status,200);assert.equal((await post('message',msg,a)).status,200);
  const res=await post('poll',{ack:B.seq},b);assert.equal(res.events.filter(e=>e.type==='message').length,1);
  const X=A.mark==='X'?a:b,O=X===a?b:a;
  assert.equal((await post('move',{room:A.room,cell:0},O)).status,409);
  for(const [t,c] of [[X,0],[O,3],[X,1],[O,4],[X,2]])assert.equal((await post('move',{room:A.room,cell:c},t)).status,200);
  const win=await post('poll',{ack:0},a);assert.equal(win.board.status,'X wins');assert.equal(win.board.done,true);
  assert.equal((await post('reset',{room:A.room},a)).status,200);
  assert.equal((await post('leave',{},a)).status,200);
  const [C,D]=await pair(a,b,'PRIVATECODE1234');assert.notEqual(C.room,A.room);
  assert.equal((await post('message',msg,a)).status,409);
  assert.equal((await post('message',{room:C.room,text:'test evidence',mid:'msg-234567890'},b)).status,200);
  const report=await post('report',{room:C.room,reason:'harassment',include:true},a);assert.equal(report.status,200);assert.ok(report.reference);
  const queue=await post('admin/list',{},secret);assert.equal(queue.status,200);const evidence=queue.reports.find(r=>r.id===report.reference);assert.equal(evidence.evidence[0].text,'test evidence');assert.notEqual(evidence.target,b);
  await post('start',{code:'PRIVATECODE1234'},a);await post('start',{code:'PRIVATECODE1234'},b);
  const blocked=await post('poll',{ack:0},a);assert.equal(blocked.paired,false);
  assert.equal((await post('admin/action',{id:report.reference,action:'ban-session'},secret)).status,200);
  assert.equal((await post('poll',{ack:0},b)).status,401);
});
test('admin authorization and contact queue',async()=>{
  assert.equal((await post('admin/list',{},'bad')).status,403);
  const t=await join();const r=await post('feedback',{text:'test feedback'},t);assert.equal(r.status,200);
  const q=await post('admin/list',{},secret);assert.ok(q.reports.find(x=>x.id===r.reference));
  assert.equal((await post('admin/action',{id:r.reference,action:'resolve'},secret)).status,200);
});

test('report storage persists across reopen, reserves abuse capacity, prioritizes threats and expires records',()=>{
  const {makeStore,TTL}=require('./report-store');const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sz-test-'));let db;
  try {
    assert.throws(()=>makeStore('relative.sqlite',''));assert.throws(()=>makeStore(path.join(__dirname,'never.sqlite'),''));
    const file=path.join(dir,'reports.sqlite');
    db=makeStore(file,'');assert.equal(db.mode,'file');
    for(let i=0;i<100;i++)assert.equal(db.add({id:'feedback-'+i,created:Date.now(),kind:'feedback',reason:'contact request',status:'open'}),true);
    assert.equal(db.add({id:'overflow',created:Date.now(),kind:'feedback'}),false);
    assert.equal(db.add({id:'urgent',created:Date.now(),kind:'abuse',reason:'threat',status:'open'}),true);
    assert.equal(db.list()[0].id,'urgent');const urgent=db.get('urgent');urgent.status='resolve';urgent.reviewed=Date.now();db.update(urgent);
    db.close();db=makeStore(file,'');assert.equal(db.get('urgent').status,'resolve');assert.equal(db.list().length,101);
    db.prune(Date.now()+TTL+1000);assert.equal(db.list().length,0);
  } finally{db?.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('optional beta gate, feedback-only sessions, temporary device ban and admin throttling',async()=>{
  const port=31235, url='http://127.0.0.1:'+port, code='private-test-code-only-abcdef';
  const proc=spawn(process.execPath,['server.js'],{env:{...process.env,DATABASE_URL:'',REPORT_STORE_PATH:'',PORT:String(port),BETA_ACCESS_CODE:code,CHAT_ACCESS_MODE:'invite',ADMIN_TOKEN:secret},stdio:['ignore','pipe','inherit']});
  const send=async(route,b={},token='',cookie='')=>{
    const r=await fetch(url+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://www.stranzoo.com',Authorization:'Bearer '+token,Cookie:cookie},body:JSON.stringify(b)});
    return {status:r.status,cookie:r.headers.get('set-cookie')?.split(';')[0],...await r.json()};
  };
  try{
    let ready=false;for(let i=0;i<60;i++){try{if((await fetch(url+'/health')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,50));}assert.ok(ready);
    assert.deepEqual(await (await fetch(url+'/config')).json(),{betaInvite:true,adultPass:false,reportStorage:'memory'});
    const consent={adult:true,rules:true};assert.equal((await send('join',consent)).status,403);
    assert.equal((await send('join',{...consent,betaCode:'wrong'})).status,403);
    const feedback=await send('join',{...consent,purpose:'feedback'});assert.equal(feedback.status,200);
    assert.equal((await send('start',{},feedback.id)).status,403);
    assert.equal((await send('feedback',{text:'test',category:'privacy'},feedback.id)).status,200);
    const a=await send('join',{...consent,betaCode:code}),b=await send('join',{...consent,betaCode:code});assert.equal(a.status,200);assert.equal(b.status,200);assert.ok(b.cookie);
    await send('start',{},a.id);await send('start',{},b.id);const state=await send('poll',{ack:0},a.id);assert.ok(state.paired);
    const report=await send('report',{room:state.room,reason:'suspected minor'},a.id);assert.equal(report.status,200);
    for(let i=0;i<12;i++)assert.equal((await send('admin/list',{},'incorrect')).status,403);
    assert.equal((await send('admin/list',{},'incorrect')).status,429);
    const q=await send('admin/list',{},secret);assert.equal(q.status,200);assert.equal(q.reports[0].id,report.reference);
    assert.equal((await send('admin/action',{id:report.reference,action:'ban-device-24h'},secret)).status,200);
    assert.equal((await send('join',{...consent,betaCode:code},'',b.cookie)).status,403);
  } finally{proc.kill();}
});

test('encrypted payloads round-trip, reject tampering and invalid connection settings',()=>{
  const {encryption,postgresUrl}=require('./postgres-store');
  const crypto=require('node:crypto'),key=crypto.randomBytes(32).toString('hex');
  const codec=encryption(key),r={id:'0123456789abcdef0123',created:Date.now(),status:'open',reason:'harassment',kind:'abuse',evidence:[{sender:'test',text:'synthetic evidence'}]};
  const payload=codec.seal(r,1);assert.notEqual(payload,codec.seal(r,1));assert.ok(!payload.includes('synthetic evidence'));
  const row={id:r.id,created:String(r.created),priority:1,status:'open',reviewed:null,payload};
  assert.deepEqual(codec.open(row),r);
  assert.throws(()=>codec.open({...row,priority:0}));assert.throws(()=>encryption(crypto.randomBytes(32).toString('hex')).open(row));
  assert.throws(()=>encryption('short'));assert.throws(()=>postgresUrl('postgres://u:p@localhost/db'));
  assert.equal(new URL(postgresUrl('postgresql://user:password@example.neon.tech/db?sslmode=disable')).searchParams.get('sslmode'),'verify-full');
});

test('Postgres browser-ban transaction updates report and ban together; rejected review never creates a ban',async()=>{
  const {makePostgresStore}=require('./postgres-store');const {randomBytes}=require('node:crypto');
  const calls=[];let updated=1;
  const key=randomBytes(32).toString('hex'),device=randomBytes(32).toString('hex'),record={id:randomBytes(10).toString('hex'),created:Date.now(),kind:'abuse',reason:'harassment',status:'ban-device-24h',reviewed:Date.now()},ban={device,expires:Date.now()+86400000};
  let released=0;
  const client={query:async(sql,params)=>{calls.push({sql,params});if(sql.startsWith('UPDATE'))return {rowCount:updated};return {rowCount:1};},release:()=>released++};
  const pool={on(){},connect:async()=>client,query:async(sql,params)=>{calls.push({sql,params});if(sql.startsWith('SELECT device_hash,expires_at'))return {rows:[{device_hash:device,expires_at:String(ban.expires)}]};return {rows:[]};}};
  const store=makePostgresStore('postgresql://tester:test@synthetic.neon.tech/test',key,pool);
  assert.deepEqual(await store.activeBans(),[[device,ban.expires]]);
  calls.length=0;assert.equal(await store.update(record,ban),true);
  assert.deepEqual(calls.map(x=>x.sql.split(' ')[0]),['BEGIN','UPDATE','INSERT','COMMIT']);
  assert.deepEqual(calls[2].params,[device,ban.expires]);assert.equal(released,1);
  updated=0;calls.length=0;assert.equal(await store.update(record,ban),false);
  assert.deepEqual(calls.map(x=>x.sql.split(' ')[0]),['BEGIN','UPDATE','ROLLBACK']);
  assert.equal(released,2);
});

test('adult pass gate, one browser, owner-only access administration, individual moderator revocation, spam filtering and stats',async()=>{
  const port=31236,url='http://127.0.0.1:'+port,code='private-test-code-only-abcdef';
  const proc=spawn(process.execPath,['server.js'],{env:{...process.env,DATABASE_URL:'',REPORT_STORE_PATH:'',PORT:String(port),BETA_ACCESS_CODE:code,CHAT_ACCESS_MODE:'invite',REQUIRE_ADULT_PASS:'1',ADMIN_TOKEN:secret},stdio:['ignore','pipe','inherit']});
  const send=async(route,b={},token='',cookie='')=>{
    const r=await fetch(url+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://www.stranzoo.com',Authorization:'Bearer '+token,Cookie:cookie},body:JSON.stringify(b)});
    return {status:r.status,cookie:r.headers.get('set-cookie')?.split(';')[0],...await r.json()};
  };
  try{for(let i=0;i<60;i++){try{if((await fetch(url+'/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,50));}
    const consent={adult:true,rules:true,betaCode:code};assert.equal((await send('join',consent)).status,403);
    assert.equal((await send('admin/access/issue',{},secret)).status,400);
    const passA=await send('admin/access/issue',{confirmed:true},secret),passB=await send('admin/access/issue',{confirmed:true},secret);assert.equal(passA.status,200);
    const a=await send('join',{...consent,agePass:passA.token}),b=await send('join',{...consent,agePass:passB.token});assert.equal(a.status,200);assert.equal(b.status,200);
    assert.equal((await send('join',{...consent,agePass:passA.token})).status,403);
    await send('start',{},a.id);await send('start',{},b.id);const state=await send('poll',{ack:0},a.id);assert.ok(state.paired);
    for(const [i,t] of ['https://example.com','user@example.com','Call ১২৩৪৫৬৭৮৯','hello','hello','hello','hello'].entries()){const result=await send('message',{room:state.room,text:t,mid:'testmsg-'+i},a.id);assert.equal(result.status,i<3?400:i===6?429:200);}
    const report=await send('report',{room:state.room,reason:'scam or spam'},b.id);assert.equal(report.status,200);
    const mod=await send('admin/access/moderator',{username:'test-mod'},secret);assert.equal(mod.status,200);
    const queue=await send('admin/list',{},mod.token);assert.equal(queue.actor,'test-mod');assert.equal(queue.owner,false);assert.equal(queue.stats.filtered,4);assert.equal(queue.stats.messages,3);
    assert.equal((await send('admin/access/list',{},mod.token)).status,403);
    assert.equal((await send('admin/access/issue',{confirmed:true},mod.token)).status,403);
    assert.equal((await send('admin/action',{id:report.reference,action:'resolve'},mod.token)).status,200);
    assert.equal((await send('admin/list',{},secret)).reports.find(r=>r.id===report.reference).reviewedBy,'test-mod');
    assert.equal((await send('admin/access/revoke-moderator',{username:'test-mod'},secret)).status,200);
    assert.equal((await send('admin/list',{},mod.token)).status,403);
    assert.equal((await send('admin/access/revoke',{reference:passA.reference},secret)).status,200);
    assert.equal((await send('poll',{ack:0},a.id)).status,401);
    assert.equal((await send('join',{...consent,agePass:passA.token},'',a.cookie)).status,403);
    const again=await send('join',{...consent,agePass:passB.token},'',b.cookie);assert.equal(again.status,200);
    assert.equal((await send('poll',{ack:0},b.id)).status,401);
    const list=await send('admin/access/list',{},secret);assert.ok(list.passes.every(p=>!p.token&&!p.token_hash&&!p.device_hash));assert.ok(list.moderators.every(m=>!m.token&&!m.token_hash));
  }finally{proc.kill();}
});

test('V1.5 publication, active browser count, interests, multiplayer games and owner-reviewed restriction',async()=>{
 const send=async(route,body={},token='',cookie='')=>{const r=await fetch(base+'/'+route,{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://www.stranzoo.com',Authorization:'Bearer '+token,Cookie:cookie},body:JSON.stringify(body)});return {status:r.status,cookie:r.headers.get('set-cookie')?.split(';')[0],...await r.json()};};
 const first=await send('presence'),same=await send('presence',{},'',first.cookie),other=await send('presence');assert.equal(same.online,first.online);assert.equal(other.online,first.online+1);
 const a=(await send('join',{adult:true,rules:true},'',first.cookie)).id,b=(await send('join',{adult:true,rules:true},'',other.cookie)).id;
 await send('start',{country:'BH',mode:'BD',interests:['astronomy','music'],visible:true},a);
 await send('start',{country:'BD',mode:'BH',interests:['astronomy'],visible:true},b);
 const A=await send('poll',{ack:0},a),B=await send('poll',{ack:0},b);assert.equal(A.room,B.room);assert.deepEqual(A.interests,['astronomy']);
 assert.equal((await send('game-select',{room:A.room,kind:'connect-four'},a)).status,200);
 const g=(await send('poll',{ack:0},a)).board;assert.equal(g.cells.length,42);
 for(const [t,cell] of [[a,0],[b,1],[a,0],[b,1],[a,0],[b,1],[a,0]])assert.equal((await send('move',{room:A.room,round:g.round,cell},t)).status,200);
 assert.equal((await send('poll',{ack:0},b)).board.status,'X wins');
 assert.equal((await send('game-select',{room:A.room,kind:'rock-paper-scissors'},a)).status,200);
 const r=(await send('poll',{ack:0},a)).board;
 await send('move',{room:A.room,round:r.round,choice:'rock'},a);
 assert.equal((await send('poll',{ack:0},b)).board.peerChoice,null);
 await send('move',{room:A.room,round:r.round,choice:'scissors'},b);
 assert.equal((await send('poll',{ack:0},a)).board.status,'X wins');
 assert.equal((await send('admin/publish',{action:'announce',text:'local only'})).status,403);
 assert.equal((await send('admin/publish',{action:'announce',text:'local only'},secret)).status,200);
 assert.equal((await send('presence',{},'',first.cookie)).announcement.text,'local only');
 assert.equal((await send('admin/publish',{action:'social',instagram:'https://example.invalid/profile'},secret)).status,400);
 assert.equal((await send('admin/publish',{action:'social',instagram:'https://www.instagram.com/sample'},secret)).status,200);
 const image='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=';
 const p=await send('admin/publish',{action:'banner',data:image,title:'Local synthetic banner',sponsored:true,rights:true},secret);
 assert.equal(p.status,200);assert.equal(p.publication.banner.sponsored,true);assert.equal((await fetch(base+p.publication.banner.url)).headers.get('content-type'),'image/png');
 const m=await send('admin/publish',{action:'music',data:Buffer.from('ID3synthetic').toString('base64'),title:'Local range fixture',rights:true},secret);
 assert.equal(m.status,200);const range=await fetch(base+m.publication.music.url,{headers:{Range:'bytes=0-2'}});assert.equal(range.status,206);assert.equal(await range.text(),'ID3');
 await send('admin/publish',{action:'stop-music'},secret);
 assert.equal((await send('presence')).music.active,false);
 for(const action of ['clear-announcement','clear-music','clear-banner'])assert.equal((await send('admin/publish',{action},secret)).status,200);
 const contact=await send('message',{room:A.room,text:'https://example.invalid',mid:'blocked-link-01'},a);assert.equal(contact.status,400);
 // Synthetic prohibited-sales detection fixture; should never reach the other user.
 const flagged=await send('message',{room:A.room,text:'I am selling cocaine',mid:'local-flagged-01'},a);assert.equal(flagged.status,403);
 const reports=await send('admin/list',{},secret);const report=reports.reports.find(r=>r.reason==='illegal solicitation');assert.ok(report?.canRestrict);assert.equal(report.targetDevice,undefined);
 assert.equal((await send('admin/action',{id:report.id,action:'ban-device-indefinite',confirmed:true},secret)).status,200);
 const restriction=(await send('admin/restrictions',{},secret)).restrictions.find(r=>r.indefinite);assert.ok(restriction);
 assert.equal((await send('join',{adult:true,rules:true},'',first.cookie)).status,403);
 assert.equal((await send('admin/unrestrict',{reference:restriction.reference},secret)).status,200);
 assert.equal((await send('join',{adult:true,rules:true},'',first.cookie)).status,200);
});
