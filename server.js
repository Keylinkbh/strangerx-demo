'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const origins = new Set(['https://www.stranzoo.com','https://stranzoo.com','https://strangerx-demo.onrender.com',
  'http://localhost:'+PORT,'http://127.0.0.1:'+PORT,process.env.ORIGIN,process.env.RENDER_EXTERNAL_URL].filter(Boolean));
const {makeStore}=require('./report-store');
const users = new Map(), reportStore = makeStore();
const MAX_USERS = 500, ACTIVE = 35000, GRACE = 120000, EXPIRE = 300000;
const BETA_CODE=process.env.BETA_ACCESS_CODE||'';
if(BETA_CODE&&BETA_CODE.length<16)throw Error('BETA_ACCESS_CODE must be at least 16 characters');
if(process.env.DEVICE_SECRET&&process.env.DEVICE_SECRET.length<32)throw Error('DEVICE_SECRET must be at least 32 characters');
const deviceKey=process.env.DEVICE_SECRET||crypto.randomBytes(32).toString('hex');
const deviceJoins=new Map(), deviceBans=new Map();
let bansLoaded=reportStore.mode!=='postgres',banLoad=null;
async function loadBans(){
  if(bansLoaded)return;
  if(!banLoad)banLoad=(async()=>{try{await reportStore.check();for(const [device,expires] of await reportStore.activeBans())deviceBans.set(device,expires);bansLoaded=true;}finally{banLoad=null;}})();
  return banLoad;
}
if(process.env.RENDER&&reportStore.mode==='postgres'&&!process.env.DEVICE_SECRET)throw Error('DEVICE_SECRET is required to enforce device restrictions across restarts');
if(process.env.RENDER&&!BETA_CODE)throw Error('BETA_ACCESS_CODE is required while STRANZOO is in controlled beta');
// Per-source throttling is limited to the connection address; behind a reverse proxy this may represent shared traffic.
const failedAdmin=new Map();const networkKey=req=>hashDevice(String(req.socket.remoteAddress||'unknown'));
const hashDevice=x=>crypto.createHmac('sha256',deviceKey).update(x).digest('hex');
function readDevice(req,res){const raw=String(req.headers.cookie||'').split(';').map(c=>c.trim()).find(c=>c.startsWith('sz_device='))?.slice(10);let device;const [value,signature]=(raw||'').split('.');if(/^[a-f0-9]{32}$/.test(value||'')&&safe(signature,hashDevice(value)))device=value;else{device=id(16);res.setHeader('Set-Cookie','sz_device='+device+'.'+hashDevice(device)+'; Path=/; Max-Age=86400; HttpOnly; SameSite=Strict'+(process.env.RENDER?'; Secure':''));}return hashDevice(device);}
const id = (n=32) => crypto.randomBytes(n).toString('hex');
const active = u => Date.now()-u.last < ACTIVE;
const paired = u => u.peer && users.get(u.peer);
const online = () => new Set([...users.values()].filter(u=>!u.banned&&Date.now()-(u.lastPresence||0)<ACTIVE).map(u=>u.device)).size;
const safe = (a,b) => typeof a==='string' && typeof b==='string' && crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
let joins=[];
const staticFiles = Object.fromEntries([
  ['/', 'index.html','text/html; charset=utf-8'], ['/app.js','app.js','application/javascript; charset=utf-8'],
  ['/style.css','style.css','text/css; charset=utf-8'], ['/favicon.png','favicon.png','image/png'],
  ['/privacy','privacy.html','text/html; charset=utf-8'], ['/terms','terms.html','text/html; charset=utf-8'],
  ['/guidelines','guidelines.html','text/html; charset=utf-8'], ['/contact','contact.html','text/html; charset=utf-8'],
  ['/admin','admin.html','text/html; charset=utf-8'], ['/admin.js','admin.js','application/javascript; charset=utf-8'],
  ['/contact.js','contact.js','application/javascript; charset=utf-8'], ['/robots.txt','robots.txt','text/plain; charset=utf-8']
].map(([url,f,mime])=>[url,{body:fs.readFileSync(path.join(__dirname,f)),mime}]));
function reply(res,status,data){
  if(res.destroyed||res.writableEnded)return;
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}
function snapshot(u){
  const p=paired(u),g=u.room;
  return {online:online(),paired:!!p,waiting:!!u.queue,peerOnline:!!p&&active(p),
    peerCountry:p?.visible?p.country:null,room:g?.id||null,
    mark:g?(g.x===u.publicId?'X':'O'):null,
    board:g?{cells:g.cells,done:g.done,status:g.status}:null,events:u.events,seq:u.seq};
}
function flush(u){
  if(!u.wait)return;
  const w=u.wait;u.wait=null;clearTimeout(w.timer);reply(w.res,200,snapshot(u));
}
function emit(u,event){
  u.events.push({...event,seq:++u.seq});if(u.events.length>200)u.events.shift();flush(u);
}
function split(u,reason='left'){
  const p=paired(u);
  u.peer=null;u.queue=false;u.room=null;u.events=[];u.seen.clear();
  if(p){p.peer=null;p.queue=false;p.room=null;p.events=[];p.seen.clear();emit(p,{type:'left',reason});}
  emit(u,{type:'left',reason});
}
function game(x){
  return {id:id(16),cells:Array(9).fill(''),x:x.publicId,turn:x.publicId,done:false,status:'X turn',messages:[]};
}
function match(u){
  if(!u.queue||u.peer||u.banned||!active(u))return;
  for(const p of users.values()){
    if(p===u||!p.queue||p.peer||p.banned||!active(p)||p.code!==u.code||p.block.has(u.publicId)||u.block.has(p.publicId)||p.skip===u.publicId||u.skip===p.publicId)continue;
    if(!u.code&&((u.mode!=='global'&&u.mode!==p.country)||(p.mode!=='global'&&p.mode!==u.country)))continue;
    u.peer=p.token;p.peer=u.token;u.queue=p.queue=false;u.room=p.room=game(u);
    u.events=[];p.events=[];u.seen.clear();p.seen.clear();
    emit(u,{type:'matched',room:u.room.id});emit(p,{type:'matched',room:u.room.id});return;
  }
}
function prune(){
  const now=Date.now();
  for(const [k,u] of users){
    if(u.peer&&now-u.last>GRACE)split(u,'connection expired');
    if(now-u.last>EXPIRE){flush(u);users.delete(k);}
  }
  if(reportStore.mode!=='postgres'){try{reportStore.prune(now);}catch{console.error('Report store pruning unavailable');}}
  for(const [k,v] of deviceJoins)if(!v.length||now-v[v.length-1]>60000)deviceJoins.delete(k);
  for(const [k,v] of failedAdmin)if(!v.length||now-v[v.length-1]>60000)failedAdmin.delete(k);
  for(const [k,v] of deviceBans)if(now>=v)deviceBans.delete(k);
}
const reportReasons=new Set(['harassment','sexual content','suspected minor','threat','scam or spam','other']);
async function addReport(entry){
  const key=id(10);try{return await reportStore.add({id:key,created:Date.now(),status:'open',...entry})?key:null;}catch{console.error('Report store write unavailable');return null;}
}
function bearer(req){return req.headers.authorization?.startsWith('Bearer ')?req.headers.authorization.slice(7):'';}
const rate=(list,ms,cap)=> {const cutoff=Date.now()-ms;while(list.length&&list[0]<cutoff)list.shift();if(list.length>=cap)return false;list.push(Date.now());return true;};
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  if(process.env.RENDER)res.setHeader('Strict-Transport-Security','max-age=31536000');
  const url=req.url.split('?')[0];
  if(req.method==='GET'&&url==='/health')return reply(res,200,{ok:true,version:'1.3.0-beta'});
  if(req.method==='GET'&&url==='/config')return reply(res,200,{betaInvite:!!BETA_CODE,reportStorage:reportStore.mode});
  if((req.method==='GET'||req.method==='HEAD')&&staticFiles[url]){
    const f=staticFiles[url];res.writeHead(200,{'Content-Type':f.mime});return res.end(req.method==='HEAD'?undefined:f.body);
  }
  if(req.method!=='POST')return reply(res,404,{error:'Not found'});
  if(!origins.has(req.headers.origin))return reply(res,403,{error:'Origin not allowed'});
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return reply(res,415,{error:'JSON required'});
  try{
    let total=0,parts=[];
    for await(const c of req){total+=c.length;if(total>8192)return reply(res,413,{error:'Too large'});parts.push(c);}
    const b=JSON.parse(Buffer.concat(parts).toString()||'{}');
    if(!b||typeof b!=='object'||Array.isArray(b))return reply(res,400,{error:'Invalid request'});
    if(url.startsWith('/admin/')){
      const secret=process.env.ADMIN_TOKEN;
      if(!secret||secret.length<32||!safe(bearer(req),secret)){const k=networkKey(req), attempts=failedAdmin.get(k)||[];if(failedAdmin.size<2000||failedAdmin.has(k))failedAdmin.set(k,attempts);if(!rate(attempts,60000,12))return reply(res,429,{error:'Too many attempts'});return reply(res,403,{error:'Access denied'});}
      prune();
      if(url==='/admin/list')return reply(res,200,{online:online(),waiting:[...users.values()].filter(u=>u.queue&&active(u)).length,storage:reportStore.mode,betaInvite:!!BETA_CODE,reports:await reportStore.list()});
      if(url==='/admin/action'){
        const report=typeof b.id==='string'?await reportStore.get(b.id):null;if(!report)return reply(res,404,{error:'Report not found'});
        if(report.status!=='open')return reply(res,409,{error:'Report already reviewed'});
        if(!['resolve','dismiss','ban-session','ban-device-24h'].includes(b.action))return reply(res,400,{error:'Invalid action'});
        let target=null;
        if(b.action==='ban-session'||b.action==='ban-device-24h'){
          target=[...users.values()].find(u=>u.publicId===report.target);
          if(!target)return reply(res,409,{error:'Target session is no longer active'});
        }
        const updated={...report,status:b.action,reviewed:Date.now()};
        const ban=target&&b.action==='ban-device-24h'?{device:target.device,expires:Date.now()+86400000}:null;
        if(!await reportStore.update(updated,ban))return reply(res,409,{error:'Report expired or already reviewed'});
        if(target){
          if(b.action==='ban-device-24h'){deviceBans.set(target.device,ban.expires);for(const user of users.values())if(user.device===target.device){user.banned=true;split(user,'moderation action');}}else{target.banned=true;split(target,'moderation action');}
        }
        return reply(res,200,{ok:true});
      }
      return reply(res,404,{error:'Not found'});
    }
    if(url==='/join'){
      prune();
      if(b.adult!==true||b.rules!==true)return reply(res,400,{error:'Confirm age and rules'});
      const feedbackOnly=b.purpose==='feedback';
      if(!feedbackOnly&&BETA_CODE&&!safe(b.betaCode,BETA_CODE))return reply(res,403,{error:'A valid beta access code is required'});
      if(!feedbackOnly&&!bansLoaded){try{await loadBans();}catch{return reply(res,503,{error:'Safety controls are temporarily unavailable. Try later.'});}}
      const device=readDevice(req,res);if(deviceBans.has(device))return reply(res,403,{error:'Access temporarily blocked'});
      const attempts=deviceJoins.get(device)||[];if(deviceJoins.size>=2000&&!deviceJoins.has(device))return reply(res,429,{error:'Beta capacity reached; try later'});deviceJoins.set(device,attempts);
      if(!rate(attempts,60000,8)||!rate(joins,60000,100)||users.size>=MAX_USERS)return reply(res,429,{error:'Beta capacity reached; try later'});
      const token=id();
      users.set(token,{token,device,feedbackOnly,publicId:id(12),last:Date.now(),events:[],seq:0,block:new Set(),seen:new Set(),rate:[],messagesRate:[],reportRate:[],skip:null});
      return reply(res,200,{id:token});
    }
    const u=users.get(bearer(req));
    if(!u||u.banned||deviceBans.has(u.device)||Date.now()-u.last>EXPIRE)return reply(res,401,{error:'Session expired'});
    if(u.feedbackOnly&&url!=='/feedback')return reply(res,403,{error:'Feedback session only'});
    if(!rate(u.rate,10000,50))return reply(res,429,{error:'Slow down'});
    u.last=Date.now();
    if(url==='/poll'||url==='/start')u.lastPresence=u.last;
    let p=paired(u),g=u.room;
    if(url==='/poll'){
      if(u.wait)flush(u);
      if(u.queue)match(u);
      const ack=Number.isSafeInteger(b.ack)?Math.max(0,Math.min(b.ack,u.seq)):0;
      u.events=u.events.filter(e=>e.seq>ack);
      if(u.events.length)return reply(res,200,snapshot(u));
      const w={res,timer:setTimeout(()=>flush(u),8000)};u.wait=w;
      res.on('close',()=>{if(u.wait===w){clearTimeout(w.timer);u.wait=null;}});
      return;
    }
    if(url==='/start'){
      const code=typeof b.code==='string'?b.code.trim().toUpperCase():'';
      if(code&&!/^[A-Z0-9]{12,32}$/.test(code))return reply(res,400,{error:'Use a 12–32 character invite code'});
      u.skip=code?null:p?.publicId||u.skip;
      if(code){for(const other of users.values())if(other.code===code&&other.skip===u.publicId)other.skip=null;}
      split(u);u.country=/^[A-Z]{2}$/.test(b.country)&&typeof b.country==='string'?b.country:'XX';
      u.mode=code?'private':typeof b.mode==='string'&&/^[A-Z]{2}$/.test(b.mode)?b.mode:'global';
      u.visible=b.visible===true;u.code=code;u.queue=true;match(u);flush(u);
    }else if(url==='/leave'){
      split(u);
    }else if(url==='/feedback'){
      if(typeof b.text!=='string'||!b.text.trim()||b.text.length>1000)return reply(res,400,{error:'Enter a message of 1–1000 characters'});
      if(!rate(u.reportRate,60000,3))return reply(res,429,{error:'Too many reports'});
      const category=['bug','privacy','safety','other'].includes(b.category)?b.category:'other';
      const key=await addReport({kind:'feedback',category,text:b.text.trim(),reason:'contact request',reporter:u.publicId});
      if(!key)return reply(res,503,{error:'Feedback queue unavailable or full; use info@stranzoo.com if needed'});
      return reply(res,200,{ok:true,reference:key});
    }else if(url==='/report'){
      if(!p||!g||b.room!==g.id)return reply(res,409,{error:'No current match'});
      if(!reportReasons.has(b.reason))return reply(res,400,{error:'Choose a reason'});
      if(!rate(u.reportRate,60000,3))return reply(res,429,{error:'Too many reports'});
      const evidence=b.include===true?g.messages.slice(-12):[];
      const entry={kind:'abuse',reason:b.reason,reporter:u.publicId,target:p.publicId,evidence};
      u.block.add(p.publicId);split(u,'blocked');
      const key=await addReport(entry);
      if(!key)return reply(res,503,{error:'User blocked, but report queue unavailable or full; use info@stranzoo.com if needed'});
      return reply(res,200,{ok:true,reference:key});
    }else if(url==='/block'){
      if(!p||!g||b.room!==g.id)return reply(res,409,{error:'No current match'});
      u.block.add(p.publicId);split(u,'blocked');
    }else if(url==='/message'){
      if(!p||!g||b.room!==g.id)return reply(res,409,{error:'Chat changed; message not sent'});
      if(typeof b.text!=='string'||!b.text.trim()||b.text.length>500||typeof b.mid!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(b.mid))return reply(res,400,{error:'Invalid message'});
      if(!u.seen.has(b.mid)){
        if(!rate(u.messagesRate,10000,12))return reply(res,429,{error:'Message limit reached'});
        u.seen.add(b.mid);if(u.seen.size>200)u.seen.delete(u.seen.values().next().value);
        const message=b.text.trim();g.messages.push({sender:u.publicId,text:message});if(g.messages.length>12)g.messages.shift();
        emit(p,{type:'message',text:message,room:g.id});emit(u,{type:'sent',text:message,room:g.id});
      }
    }else if(url==='/move'){
      if(!p||!g||b.room!==g.id||g.done||g.turn!==u.publicId||!Number.isInteger(b.cell)||b.cell<0||b.cell>8||g.cells[b.cell])return reply(res,409,{error:'Move unavailable'});
      const mark=g.x===u.publicId?'X':'O';g.cells[b.cell]=mark;
      const win=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]].some(a=>a.every(i=>g.cells[i]===mark));
      g.done=win||g.cells.every(Boolean);g.turn=p.publicId;g.status=win?mark+' wins':g.done?'Draw':(g.turn===g.x?'X':'O')+' turn';
      emit(u,{type:'game',room:g.id});emit(p,{type:'game',room:g.id});
    }else if(url==='/reset'){
      if(!p||!g||b.room!==g.id||!g.done)return reply(res,409,{error:'Game not finished'});
      g.cells=Array(9).fill('');g.x=p.publicId;g.turn=p.publicId;g.done=false;g.status='X turn';
      emit(u,{type:'game',room:g.id});emit(p,{type:'game',room:g.id});
    }else return reply(res,404,{error:'Not found'});
    return reply(res,200,{ok:true});
  }catch(err){ if(err instanceof SyntaxError)return reply(res,400,{error:'Invalid request'});
    console.error('Request failed without recording user content');return reply(res,503,{error:'Service temporarily unavailable'}); }
});
setInterval(prune,5000).unref();
server.requestTimeout=30000;server.headersTimeout=10000;
// Never query Neon on match, game, chat polling or health checks. Let idle compute sleep.
if(reportStore.mode==='postgres'){
  loadBans().then(()=>console.log('Moderation database and active browser restrictions verified')).catch(()=>console.error('Moderation database unavailable; report submissions will fail safely'));
  setInterval(()=>reportStore.prune().catch(()=>console.error('Moderation database cleanup unavailable')),6*60*60*1000).unref();
}
server.listen(PORT,()=>console.log('STRANZOO beta listening on '+PORT));
