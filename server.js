'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const origins = new Set(['https://www.stranzoo.com','https://stranzoo.com','https://strangerx-demo.onrender.com',
  'http://localhost:'+PORT,'http://127.0.0.1:'+PORT,process.env.ORIGIN,process.env.RENDER_EXTERNAL_URL].filter(Boolean));
const users = new Map(), reports = new Map();
const MAX_USERS = 500, ACTIVE = 35000, GRACE = 120000, EXPIRE = 300000;
const REPORT_TTL = 86400000, MAX_REPORTS = 500;
const id = (n=32) => crypto.randomBytes(n).toString('hex');
const active = u => Date.now()-u.last < ACTIVE;
const paired = u => u.peer && users.get(u.peer);
const online = () => [...users.values()].filter(u=>!u.banned&&Date.now()-(u.lastPresence||0)<ACTIVE).length;
const safe = (a,b) => typeof a==='string' && typeof b==='string' && crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
let joins=[], adminAttempts=[];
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
  for(const [k,r] of reports)if(now-r.created>REPORT_TTL)reports.delete(k);
}
const reportReasons=new Set(['harassment','sexual content','suspected minor','threat','scam or spam','other']);
function addReport(entry){
  prune();if(reports.size>=MAX_REPORTS)return null;
  const key=id(10);reports.set(key,{id:key,created:Date.now(),status:'open',...entry});return key;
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
  if(req.method==='GET'&&url==='/health')return reply(res,200,{ok:true,version:'1.0.0-beta'});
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
      if(!rate(adminAttempts,60000,60))return reply(res,429,{error:'Too many requests'});
      const secret=process.env.ADMIN_TOKEN;
      if(!secret||secret.length<32||!safe(bearer(req),secret))return reply(res,403,{error:'Access denied'});
      prune();
      if(url==='/admin/list')return reply(res,200,{online:online(),waiting:[...users.values()].filter(u=>u.queue&&active(u)).length,reports:[...reports.values()].reverse()});
      if(url==='/admin/action'){
        const report=reports.get(b.id);if(!report)return reply(res,404,{error:'Report not found'});
        if(!['resolve','dismiss','ban-session'].includes(b.action))return reply(res,400,{error:'Invalid action'});
        if(b.action==='ban-session'){
          const target=[...users.values()].find(u=>u.publicId===report.target);
          if(target){target.banned=true;split(target,'moderation action');}
        }
        report.status=b.action;return reply(res,200,{ok:true});
      }
      return reply(res,404,{error:'Not found'});
    }
    if(url==='/join'){
      prune();
      if(b.adult!==true||b.rules!==true)return reply(res,400,{error:'Confirm age and rules'});
      if(!rate(joins,60000,100)||users.size>=MAX_USERS)return reply(res,429,{error:'Beta capacity reached; try later'});
      const token=id();
      users.set(token,{token,publicId:id(12),last:Date.now(),events:[],seq:0,block:new Set(),seen:new Set(),rate:[],messagesRate:[],reportRate:[],skip:null});
      return reply(res,200,{id:token});
    }
    const u=users.get(bearer(req));
    if(!u||u.banned||Date.now()-u.last>EXPIRE)return reply(res,401,{error:'Session expired'});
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
      const key=addReport({kind:'feedback',text:b.text.trim(),reason:'contact request',reporter:u.publicId});
      if(!key)return reply(res,503,{error:'Feedback queue full, try later'});
      return reply(res,200,{ok:true,reference:key});
    }else if(url==='/report'){
      if(!p||!g||b.room!==g.id)return reply(res,409,{error:'No current match'});
      if(!reportReasons.has(b.reason))return reply(res,400,{error:'Choose a reason'});
      if(!rate(u.reportRate,60000,3))return reply(res,429,{error:'Too many reports'});
      const evidence=b.include===true?g.messages.slice(-12):[];
      const key=addReport({kind:'abuse',reason:b.reason,reporter:u.publicId,target:p.publicId,evidence});
      u.block.add(p.publicId);split(u,'blocked');
      if(!key)return reply(res,503,{error:'User blocked, but report queue full'});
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
  }catch{ return reply(res,400,{error:'Invalid request'}); }
});
setInterval(prune,5000).unref();
server.requestTimeout=30000;server.headersTimeout=10000;
server.listen(PORT,()=>console.log('STRANZOO beta listening on '+PORT));
