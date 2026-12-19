'use strict';
// Synthetic localhost-only benchmark; never point at the live public service.
const {spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {randomUUID}=require('node:crypto');
const PORT=31371, base='http://127.0.0.1:'+PORT, secret='load-test-only-admin-token-0123456789', beta='load-test-only-beta-code-0123456789';
const count=80;const latencies=[];
const child=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(PORT),DATABASE_URL:'',REPORT_STORE_PATH:'',ADMIN_TOKEN:secret,BETA_ACCESS_CODE:beta,CHAT_ACCESS_MODE:'invite',DEVICE_SECRET:'load-test-only-device-secret-0123456789'},stdio:['ignore','ignore','inherit']});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,b={},token=''){
  const r=await fetch(base+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://www.stranzoo.com',Authorization:'Bearer '+token},body:JSON.stringify(b),signal:AbortSignal.timeout(20000)});
  return {status:r.status,...await r.json()};
}
const ok=(r,label)=>{assert.equal(r.status,200,label+': '+JSON.stringify(r));return r;};
const pct=(v,p)=>Number(v[Math.max(0,Math.min(v.length-1,Math.ceil(v.length*p)-1))].toFixed(2));
(async()=>{
 for(let i=0;i<80;i++){try{if((await fetch(base+'/health')).ok)break;}catch{}if(i===79)throw Error('Server not ready');await pause(50);}
 assert.equal((await post('join',{adult:true,rules:true})).status,403);
 assert.equal((await post('join',{adult:false,rules:true,betaCode:beta})).status,400);
 assert.equal((await post('admin/list',{},'incorrect')).status,403);
 const t0=performance.now();
 const clients=await Promise.all(Array.from({length:count},async()=>ok(await post('join',{adult:true,rules:true,betaCode:beta}),'join').id));
 assert.equal(new Set(clients).size,count);
 const pairs=Array.from({length:count/2},(_,i)=>({a:clients[2*i],b:clients[2*i+1],code:'LOADTESTPAIR'+i.toString().padStart(4,'0')}));
 await Promise.all(pairs.map(async({a,b,code})=>{ok(await post('start',{country:'BH',mode:'BD',code,visible:true},a),'start a');ok(await post('start',{country:'BD',mode:'BH',code,visible:true},b),'start b');}));
 await Promise.all(pairs.map(async p=>{const [A,B]=await Promise.all([post('poll',{ack:0},p.a),post('poll',{ack:0},p.b)]);ok(A,'poll A');ok(B,'poll B');assert.ok(A.paired&&B.paired);assert.equal(A.room,B.room);assert.equal(A.peerCountry,'BD');assert.equal(B.peerCountry,'BH');p.room=A.room;p.ack=B.seq;p.aAck=A.seq;p.mark=B.mark;}));
 assert.equal(new Set(pairs.map(p=>p.room)).size,pairs.length);
 assert.equal((await post('admin/list',{},secret)).online,count);
 const joinMatchMs=performance.now()-t0;
 // Every recipient receives exactly its own partner's unique message for three rounds.
 for(let n=0;n<3;n++)await Promise.all(pairs.map(async(p,i)=>{
   const message='SYNTHETIC ONLY pair '+i+' / round '+n;
   const begin=performance.now();const poll=post('poll',{ack:p.ack},p.b);
   ok(await post('message',{room:p.room,text:message,mid:randomUUID()},p.a),'send');
   const r=ok(await poll,'delivery poll');assert.equal(r.events.filter(e=>e.type==='message').length,1);assert.equal(r.events.find(e=>e.type==='message').text,message);p.ack=r.seq;latencies.push(performance.now()-begin);
 }));
 assert.equal((await post('message',{room:pairs[1].room,text:'isolation test',mid:randomUUID()},pairs[0].a)).status,409);
 const p=pairs[0],X=p.mark==='X'?p.b:p.a,O=X===p.a?p.b:p.a;
 for(const [t,c] of [[X,0],[O,3],[X,1],[O,4],[X,2]])ok(await post('move',{room:p.room,cell:c},t),'move');
 const game=ok(await post('poll',{ack:0},p.a),'game poll');assert.equal(game.board.status,'X wins');
 const report=ok(await post('report',{room:p.room,reason:'other',include:true},p.b),'report');
 const queue=ok(await post('admin/list',{},secret),'admin');
 assert.ok(queue.reports.find(r=>r.id===report.reference).evidence.every(e=>e.text.startsWith('SYNTHETIC ONLY')));
 ok(await post('admin/action',{id:report.reference,action:'resolve'},secret),'review');
 const s=ok(await post('poll',{ack:0},p.a),'blocked poll');assert.equal(s.paired,false);
 const sorted=latencies.sort((a,b)=>a-b);
 console.log(JSON.stringify({clients:count,isolatedPairs:pairs.length,deliveredMessages:sorted.length,failedMessages:0,joinMatchMs:Math.round(joinMatchMs),deliveryMs:{min:pct(sorted,0),p50:pct(sorted,.5),p95:pct(sorted,.95),p99:pct(sorted,.99),max:pct(sorted,1)},crossRoomIsolation:'PASS',game:'PASS',reportBlockReview:'PASS',betaGate:'PASS',scope:'localhost only; memory store, not Render or international network'},null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>child.kill());
