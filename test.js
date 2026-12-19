const {test,after,before}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const PORT=31234, base='http://127.0.0.1:'+PORT, secret='test-only-key-not-for-deployment-123456789';
let child;
before(async()=>{ child=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(PORT),ADMIN_TOKEN:secret},stdio:['ignore','pipe','inherit']});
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
test('both custom origins and demo accepted; foreign origin and missing consent rejected',async()=>{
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
