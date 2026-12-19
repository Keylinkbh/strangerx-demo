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
const access=require('./access-store').createAccessStore(reportStore.accessPool);
const publication=require('./publication').createPublication(reportStore.accessPool);
const games=require('./games'), safety=require('./safety');
const PERMANENT=253402300799000, visitors=new Map();
// Direct adult access is the default. Set CHAT_ACCESS_MODE=invite to restore private access.
const INVITE_ONLY=process.env.CHAT_ACCESS_MODE==='invite';
const REQUIRE_PASS=INVITE_ONLY&&(!!process.env.RENDER||process.env.REQUIRE_ADULT_PASS==='1');
if(process.env.RENDER&&reportStore.mode!=='postgres')throw Error('Persistent moderation database required for hosted chat');
const metrics={joins:0,matches:0,messages:0,filtered:0,reports:0,rateLimited:0};
const MAX_USERS = 500, ACTIVE = 35000, GRACE = 180000, EXPIRE = 420000;
const BETA_CODE=INVITE_ONLY?(process.env.BETA_ACCESS_CODE||''):'';
if(BETA_CODE&&BETA_CODE.length<16)throw Error('BETA_ACCESS_CODE must be at least 16 characters');
if(process.env.DEVICE_SECRET&&process.env.DEVICE_SECRET.length<32)throw Error('DEVICE_SECRET must be at least 32 characters');
const deviceKey=process.env.DEVICE_SECRET||crypto.randomBytes(32).toString('hex');
const deviceJoins=new Map(), deviceBans=new Map();
let bansLoaded=reportStore.mode!=='postgres',banLoad=null;
async function loadBans(){
  if(bansLoaded)return;
  if(!banLoad)banLoad=(async()=>{try{await reportStore.check();await access.check();for(const [device,expires] of await reportStore.activeBans())deviceBans.set(device,expires);bansLoaded=true;}finally{banLoad=null;}})();
  return banLoad;
}
if(process.env.RENDER&&reportStore.mode==='postgres'&&!process.env.DEVICE_SECRET)throw Error('DEVICE_SECRET is required to enforce device restrictions across restarts');
if(INVITE_ONLY&&!BETA_CODE)throw Error('BETA_ACCESS_CODE is required in restricted access mode');
// Per-source throttling is limited to the connection address; behind a reverse proxy this may represent shared traffic.
const failedAdmin=new Map();const networkKey=req=>hashDevice(String(req.socket.remoteAddress||'unknown'));
const hashDevice=x=>crypto.createHmac('sha256',deviceKey).update(x).digest('hex');
function readDevice(req,res){const raw=String(req.headers.cookie||'').split(';').map(c=>c.trim()).find(c=>c.startsWith('sz_device='))?.slice(10);let device;const [value,signature]=(raw||'').split('.');if(/^[a-f0-9]{32}$/.test(value||'')&&safe(signature,hashDevice(value)))device=value;else{device=id(16);}res.setHeader('Set-Cookie','sz_device='+device+'.'+hashDevice(device)+'; Path=/; Max-Age=15552000; HttpOnly; SameSite=Strict'+(process.env.RENDER?'; Secure':''));return hashDevice(device);}
const id = (n=32) => crypto.randomBytes(n).toString('hex');
const active = u => Date.now()-u.last < ACTIVE;
const paired = u => u.peer && users.get(u.peer);
const online = () => new Set([...visitors].filter(([d,t])=>Date.now()-t<ACTIVE&&!deviceBans.has(d)).map(([d])=>d).concat([...users.values()].filter(u=>!u.banned&&!deviceBans.has(u.device)&&Date.now()-(u.lastPresence||0)<ACTIVE).map(u=>u.device))).size;
function publicState(){return {online:online(),...publication.view()};}
function restrictDevice(device,expires){deviceBans.set(device,Math.max(expires,deviceBans.get(device)||0));for(const user of users.values())if(user.device===device){user.banned=true;split(user,'moderation action');}}
function publicReport(r){const {targetDevice,...safe}=r;return {...safe,canRestrict:!!targetDevice||[...users.values()].some(u=>u.publicId===r.target)};}
const safe = (a,b) => typeof a==='string' && typeof b==='string' && crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
let joins=[];
const staticFiles = Object.fromEntries([
  ['/', 'index.html','text/html; charset=utf-8'], ['/app.js','app.js','application/javascript; charset=utf-8'], ['/locale.js','locale.js','application/javascript; charset=utf-8'],
  ['/export.js','export.js','application/javascript; charset=utf-8'], ['/style.css','style.css','text/css; charset=utf-8'], ['/favicon.png','favicon.png','image/png'],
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
    board:games.snapshot(g,u.publicId,p?.publicId),interests:g?.interests||[],publication:publication.view(),events:u.events,seq:u.seq};
}
function flush(u){
  if(!u.wait)return;
  const w=u.wait;u.wait=null;clearTimeout(w.timer);reply(w.res,200,snapshot(u));
}
function emit(u,event){
  u.events.push({...event,seq:++u.seq});if(u.events.length>200)u.events.shift();flush(u);
}
function split(u,reason='left',notifySelf=true){
  const p=paired(u);
  u.peer=null;u.queue=false;u.room=null;u.events=[];u.seen.clear();
  if(p){p.peer=null;p.queue=false;p.room=null;p.events=[];p.seen.clear();emit(p,{type:'left',reason});}
  if(notifySelf)emit(u,{type:'left',reason});
}
function game(x){
  const g={id:id(16),messages:[],interests:[]};games.init(g,'tic-tac-toe',x.publicId);return g;
}
function match(u){
  if(!u.queue||u.peer||u.banned||!active(u)||u.approval?.expires<=Date.now())return;
  for(const p of users.values()){
    if(p===u||p.approval?.expires<=Date.now()||!p.queue||p.peer||p.banned||!active(p)||p.code!==u.code||p.block.has(u.publicId)||u.block.has(p.publicId)||p.skip===u.publicId||u.skip===p.publicId)continue;
    if(!u.code&&((u.mode!=='global'&&u.mode!==p.country)||(p.mode!=='global'&&p.mode!==u.country)))continue;
    const shared=(u.interests||[]).filter(i=>(p.interests||[]).includes(i));
    if(!u.code&&((u.interests?.length||p.interests?.length)&&!shared.length))continue;
    metrics.matches++;u.peer=p.token;p.peer=u.token;u.queue=p.queue=false;u.room=p.room=game(u);u.room.interests=shared;
    u.events=[];p.events=[];u.seen.clear();p.seen.clear();
    emit(u,{type:'matched',room:u.room.id});emit(p,{type:'matched',room:u.room.id});return;
  }
}
function prune(){
  const now=Date.now();
  for(const [k,u] of users){
    if(u.approval?.expires<=now&&!u.banned){u.banned=true;split(u,'approval expired');}
    if(u.peer&&now-u.last>GRACE)split(u,'connection expired');
    if(now-u.last>EXPIRE){flush(u);users.delete(k);}
  }
  if(reportStore.mode!=='postgres'){try{reportStore.prune(now);}catch{console.error('Report store pruning unavailable');}}
  for(const [k,v] of visitors)if(now-v>=ACTIVE)visitors.delete(k);
  for(const [k,v] of deviceJoins)if(!v.length||now-v[v.length-1]>60000)deviceJoins.delete(k);
  for(const [k,v] of failedAdmin)if(!v.length||now-v[v.length-1]>60000)failedAdmin.delete(k);
  for(const [k,v] of deviceBans)if(now>=v)deviceBans.delete(k);
}
const reportReasons=new Set(['harassment','sexual content','suspected minor','threat','scam or spam','illegal solicitation','other']);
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
  if(req.method==='GET'&&url==='/health')return reply(res,200,{ok:true,version:'1.5.0'});
  if(req.method==='GET'&&url==='/config')return reply(res,200,{betaInvite:!!BETA_CODE,adultPass:REQUIRE_PASS,reportStorage:reportStore.mode});
  if(req.method==='GET'&&/^\/media\/(banner|music)\/[a-f0-9]{24}$/.test(url)){
    const [, ,kind,rev]=url.split('/'), media=publication.getMedia(kind,rev);
    if(!media)return reply(res,404,{error:'Media not found'});
    res.setHeader('Content-Type',media.type);res.setHeader('Cache-Control','public, max-age=3600, immutable');
    const range=req.headers.range;let start=0,end=media.data.length-1;
    if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':'bytes */'+media.data.length});return res.end();}
      if(!m[1])start=Math.max(0,media.data.length-Number(m[2]));else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=media.data.length){res.writeHead(416,{'Content-Range':'bytes */'+media.data.length});return res.end();}
      res.writeHead(206,{'Content-Range':'bytes '+start+'-'+end+'/'+media.data.length,'Accept-Ranges':'bytes','Content-Length':end-start+1});return res.end(media.data.subarray(start,end+1));}
    res.writeHead(200,{'Accept-Ranges':'bytes','Content-Length':media.data.length});return res.end(media.data);
  }
  if((req.method==='GET'||req.method==='HEAD')&&staticFiles[url]){
    const f=staticFiles[url];res.writeHead(200,{'Content-Type':f.mime});return res.end(req.method==='HEAD'?undefined:f.body);
  }
  if(req.method!=='POST')return reply(res,404,{error:'Not found'});
  if(!origins.has(req.headers.origin))return reply(res,403,{error:'Origin not allowed'});
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return reply(res,415,{error:'JSON required'});
  try{
    const mediaUpload=url==='/admin/publish';
    if(mediaUpload&&(!process.env.ADMIN_TOKEN||process.env.ADMIN_TOKEN.length<32||!safe(bearer(req),process.env.ADMIN_TOKEN)))return reply(res,403,{error:'Owner authorization required'});
    let total=0,parts=[];
    for await(const c of req){total+=c.length;if(total>(mediaUpload?6*1024*1024:8192))return reply(res,413,{error:'Too large'});parts.push(c);}
    const b=JSON.parse(Buffer.concat(parts).toString()||'{}');
    if(!b||typeof b!=='object'||Array.isArray(b))return reply(res,400,{error:'Invalid request'});
    if(url==='/presence'){const device=readDevice(req,res);if(!deviceBans.has(device)&&(visitors.has(device)||visitors.size<5000))visitors.set(device,Date.now());return reply(res,200,publicState());}
    if(url.startsWith('/admin/')){
      const secret=process.env.ADMIN_TOKEN,k=networkKey(req),attempts=failedAdmin.get(k)||[];
      const owner=!!secret&&secret.length>=32&&safe(bearer(req),secret);
      if(!owner&&attempts.filter(t=>t>Date.now()-60000).length>=12)return reply(res,429,{error:'Too many attempts'});
      const actor=owner?'owner':await access.authenticate(bearer(req));
      if(!actor){if(failedAdmin.size<2000||failedAdmin.has(k)){failedAdmin.set(k,attempts);rate(attempts,60000,12);}return reply(res,403,{error:'Access denied'});}
      prune();
      if(url==='/admin/list'){const reports=await reportStore.list();return reply(res,200,{actor,owner,online:online(),waiting:[...users.values()].filter(u=>u.queue&&active(u)).length,storage:reportStore.mode,betaInvite:!!BETA_CODE,adultPass:REQUIRE_PASS,reports:reports.map(publicReport),publication:owner?publication.view():undefined,stats:{...metrics,uptimeSeconds:Math.floor(process.uptime()),open:reports.filter(r=>r.status==='open').length,urgent:reports.filter(r=>r.status==='open'&&['suspected minor','threat','illegal solicitation'].includes(r.reason)).length,browserRestrictions:deviceBans.size}});}
      if(url==='/admin/publish'){
        if(!owner)return reply(res,403,{error:'Owner authorization required'});
        const result=await publication.change(b);if(result.error)return reply(res,400,result);
        for(const user of users.values())if(!user.banned)flush(user);
        return reply(res,200,result);
      }
      if(url==='/admin/restrictions'){
        if(!owner)return reply(res,403,{error:'Owner authorization required'});
        return reply(res,200,{restrictions:[...deviceBans].slice(0,1000).map(([reference,expires])=>({reference,expires,indefinite:expires===PERMANENT}))});
      }
      if(url==='/admin/unrestrict'){
        if(!owner)return reply(res,403,{error:'Owner authorization required'});
        if(typeof b.reference!=='string'||!deviceBans.has(b.reference))return reply(res,404,{error:'Restriction not found'});
        if(reportStore.mode==='postgres')await reportStore.unbanDevice(b.reference);
        deviceBans.delete(b.reference);return reply(res,200,{ok:true});
      }
      if(url.startsWith('/admin/access/')){
        if(!owner)return reply(res,403,{error:'Owner authorization required'});
        if(url==='/admin/access/list')return reply(res,200,{passes:await access.listPasses(),moderators:await access.listMods()});
        if(url==='/admin/access/issue'){if(b.confirmed!==true)return reply(res,400,{error:'Confirm the tester is a known adult first'});const pass=await access.issue();return reply(res,pass?200:429,pass||{error:'Pass capacity reached'});}
        if(url==='/admin/access/revoke'){if(typeof b.reference!=='string'||!await access.revokePass(b.reference))return reply(res,404,{error:'Pass not found'});for(const u of users.values())if(u.approval?.reference===b.reference){u.banned=true;split(u,'approval revoked');}return reply(res,200,{ok:true});}
        if(url==='/admin/access/moderator'){const mod=await access.createModerator(b.username);return reply(res,mod?200:409,mod||{error:'Choose an unused moderator username'});}
        if(url==='/admin/access/revoke-moderator'){if(typeof b.username!=='string'||!await access.revokeMod(b.username))return reply(res,404,{error:'Moderator not found'});return reply(res,200,{ok:true});}
      }
      if(url==='/admin/action'){
        const report=typeof b.id==='string'?await reportStore.get(b.id):null;if(!report)return reply(res,404,{error:'Report not found'});
        if(report.status!=='open')return reply(res,409,{error:'Report already reviewed'});
        if(!['resolve','dismiss','ban-session','ban-device-24h','ban-device-indefinite'].includes(b.action))return reply(res,400,{error:'Invalid action'});
        const indefinite=b.action==='ban-device-indefinite';
        if(indefinite&&(!owner||b.confirmed!==true))return reply(res,403,{error:'Owner confirmation required'});
        const target=[...users.values()].find(u=>u.publicId===report.target);
        if(b.action==='ban-session'&&!target)return reply(res,409,{error:'Target session is no longer active'});
        const device=target?.device||report.targetDevice;
        if((indefinite||b.action==='ban-device-24h')&&!device)return reply(res,409,{error:'Target browser is no longer available'});
        const updated={...report,status:indefinite?'resolve':b.action,reviewed:Date.now(),reviewedBy:actor,...(indefinite?{restriction:'Indefinite browser restriction'}:{})};
        const ban=(indefinite||b.action==='ban-device-24h')?{device,expires:indefinite?PERMANENT:Date.now()+86400000}:null;
        if(!await reportStore.update(updated,ban))return reply(res,409,{error:'Report expired or already reviewed'});
        if(ban)restrictDevice(device,ban.expires);
        else if(target&&b.action==='ban-session'){target.banned=true;split(target,'moderation action');}
        return reply(res,200,{ok:true});
      }
      return reply(res,404,{error:'Not found'});
    }
    if(url==='/join'){
      prune();
      if(b.adult!==true||b.rules!==true)return reply(res,400,{error:'Confirm age and rules'});
      const feedbackOnly=b.purpose==='feedback';
      if(!feedbackOnly&&BETA_CODE&&!safe(b.betaCode,BETA_CODE))return reply(res,403,{error:'A valid restricted-access code is required'});
      if(!feedbackOnly&&!bansLoaded){try{await loadBans();}catch{return reply(res,503,{error:'Safety controls are temporarily unavailable. Try later.'});}}
      const device=readDevice(req,res);if(deviceBans.has(device))return reply(res,403,{error:'Access temporarily blocked'});
      const attempts=deviceJoins.get(device)||[];if(deviceJoins.size>=2000&&!deviceJoins.has(device))return reply(res,429,{error:'Chat capacity reached; try later'});deviceJoins.set(device,attempts);
      if(!rate(attempts,60000,8)||!rate(joins,60000,100)||users.size>=MAX_USERS)return reply(res,429,{error:'Chat capacity reached; try later'});
      let approval=null;
      if(!feedbackOnly&&REQUIRE_PASS){approval=await access.redeem(b.agePass,device);if(!approval)return reply(res,403,{error:'A valid personal access pass is required'});}
      if(approval)for(const [key,old] of users)if(old.approval?.reference===approval.reference){old.banned=true;split(old,'session replaced');users.delete(key);}
      const token=id();
      if(!feedbackOnly)metrics.joins++;
      users.set(token,{token,device,feedbackOnly,approval,repeats:[],searchRate:[],publicId:id(12),last:Date.now(),events:[],seq:0,block:new Set(),seen:new Set(),rate:[],messagesRate:[],reportRate:[],skip:null});
      return reply(res,200,{id:token});
    }
    const u=users.get(bearer(req));
    if(!u||u.banned||u.approval?.expires<=Date.now()||deviceBans.has(u.device)||Date.now()-u.last>EXPIRE)return reply(res,401,{error:'Session expired'});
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
      if(!rate(u.searchRate,30000,8)){metrics.rateLimited++;return reply(res,429,{error:'Too many searches. Wait a moment.'});}
      const code=typeof b.code==='string'?b.code.trim().toUpperCase():'';
      if(code&&!/^[A-Z0-9]{12,32}$/.test(code))return reply(res,400,{error:'Use a 12–32 character invite code'});
      u.skip=code?null:p?.publicId||u.skip;
      if(code){for(const other of users.values())if(other.code===code&&other.skip===u.publicId)other.skip=null;}
      split(u,'left',false);u.country=/^[A-Z]{2}$/.test(b.country)&&typeof b.country==='string'?b.country:'XX';
      u.mode=code?'private':typeof b.mode==='string'&&/^[A-Z]{2}$/.test(b.mode)?b.mode:'global';
      u.visible=b.visible===true;u.code=code;u.interests=safety.interests(b.interests);u.queue=true;match(u);flush(u);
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
      const entry={kind:'abuse',reason:b.reason,reporter:u.publicId,target:p.publicId,targetDevice:p.device,evidence};
      u.block.add(p.publicId);split(u,'blocked');
      const key=await addReport(entry);if(key)metrics.reports++;
      if(!key)return reply(res,503,{error:'User blocked, but report queue unavailable or full; use info@stranzoo.com if needed'});
      return reply(res,200,{ok:true,reference:key});
    }else if(url==='/block'){
      if(!p||!g||b.room!==g.id)return reply(res,409,{error:'No current match'});
      u.block.add(p.publicId);split(u,'blocked');
    }else if(url==='/message'){
      if(!p||!g||b.room!==g.id)return reply(res,409,{error:'Chat changed; message not sent'});
      if(typeof b.text!=='string'||!b.text.trim()||b.text.length>500||typeof b.mid!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(b.mid))return reply(res,400,{error:'Invalid message'});
      if(!u.seen.has(b.mid)){
        if(!rate(u.messagesRate,10000,12)){metrics.rateLimited++;return reply(res,429,{error:'Message limit reached'});}
        const normalized=safety.norm(b.text);
        if(safety.illegalSolicitation(b.text)){
          metrics.filtered++;const expires=Date.now()+86400000;
          restrictDevice(u.device,expires);
          // Automatic report contains the suspicious attempted message for human review, not unrelated conversation.
          try{if(reportStore.mode==='postgres')await reportStore.banDevice(u.device,expires);}catch{console.error('Restriction persistence unavailable');}
          const reference=await addReport({kind:'abuse',reason:'illegal solicitation',reporter:'automated safety filter',target:u.publicId,targetDevice:u.device,evidence:[{sender:'flagged message',text:b.text.trim()}]});if(reference)metrics.reports++;
          return reply(res,403,{error:'Prohibited sales are not allowed. Access restricted pending moderation.'});
        }
        if(safety.blockedContact(b.text)){metrics.filtered++;return reply(res,400,{error:'Links and contact details are not allowed in chat'});}
        const digest=hashDevice(normalized.replace(/\s+/g,' ').trim()),now=Date.now();u.repeats=u.repeats.filter(x=>now-x.time<30000);
        if(u.repeats.filter(x=>x.digest===digest).length>=3){metrics.filtered++;return reply(res,429,{error:'Repeated message blocked. Please slow down.'});}
        u.repeats.push({digest,time:now});metrics.messages++;

        u.seen.add(b.mid);if(u.seen.size>200)u.seen.delete(u.seen.values().next().value);
        const message=b.text.trim();g.messages.push({sender:u.publicId,text:message});if(g.messages.length>12)g.messages.shift();
        emit(p,{type:'message',text:message,room:g.id});emit(u,{type:'sent',text:message,room:g.id});
      }
    }else if(url==='/game-select'){
      if(!p||!g||b.room!==g.id||!games.KINDS.has(b.kind))return reply(res,409,{error:'Game unavailable'});
      if(g.kind!==b.kind){games.init(g,b.kind,u.publicId);emit(u,{type:'game',room:g.id});emit(p,{type:'game',room:g.id});}
    }else if(url==='/move'){
      if(!p||!g||b.room!==g.id||(b.round!==undefined&&b.round!==g.round)||!games.move(g,u.publicId,p.publicId,b))return reply(res,409,{error:'Move unavailable'});
      emit(u,{type:'game',room:g.id});emit(p,{type:'game',room:g.id});
    }else if(url==='/reset'){
      if(!p||!g||b.room!==g.id||!g.done)return reply(res,409,{error:'Game not finished'});
      games.init(g,g.kind,p.publicId);emit(u,{type:'game',room:g.id});emit(p,{type:'game',room:g.id});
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
  setInterval(()=>Promise.all([reportStore.prune(),access.prune()]).catch(()=>console.error('Moderation database cleanup unavailable')),6*60*60*1000).unref();
}
publication.load().catch(()=>console.error('Publication settings unavailable'));
server.listen(PORT,()=>console.log('STRANZOO beta listening on '+PORT));
