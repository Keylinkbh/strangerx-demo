'use strict';
const $=id=>document.getElementById(id);
let token=sessionStorage.getItem('szToken')||'',ack=Number(sessionStorage.getItem('szAck'))||0;
let room=null,connected=false,running=false,busy=false,chatBusy=false,attempt=0,paired=false,waiting=false,pending=null,ended=false,stage=false,lastGame=null,transcript=[],interests=[],lastPublication=null,lastAnnouncement='',dismissed='',musicId='',musicWanted=false,audioContext=null,lastPeerCountry=null,viewEpoch=0,transitioning=false;
let notifications=localStorage.getItem('szNotifications')!=='off';
try{interests=JSON.parse(sessionStorage.getItem('sz-interests')||'[]').slice(0,5);}catch{}
const status=t=>{$('status').dataset.raw=t;$('status').textContent=tr(t);$('status').classList.toggle('connected',t==='Connected');};
function network(t=''){$('network').hidden=!t;$('network').dataset.raw=t;$('network').textContent=tr(t);}
function setStage(on){stage=on;$('main').classList.toggle('chat-stage',on);}
function countOnline(count){if(Number.isInteger(count)){for(const id of ['online','chatOnline'])$(id).textContent=count.toLocaleString(document.documentElement.lang)+' '+tr('online now');}}
function peerMeta(country,shared=[]){
 lastPeerCountry=country;
 let name=null;try{if(country&&country!=='XX')name=new Intl.DisplayNames([document.documentElement.lang],{type:'region'}).of(country);}catch{}
 $('peerLocation').textContent=name?tr('Chatting with')+' '+name:tr('Country not shared');
 $('sharedInterest').hidden=!shared.length;$('sharedInterest').textContent=shared.length?tr('Shared interests')+': '+shared.join(', '):'';
}
async function api(path,data={}){
 const r=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(data),signal:AbortSignal.timeout(25000)});
 const v=await r.json().catch(()=>({error:'Service starting or unavailable. Try again.'}));
 if(!r.ok){const err=Error(v.error||'Request failed');err.code=r.status;throw err;}return v;
}
fetch('/config',{cache:'no-store'}).then(r=>r.json()).then(config=>{$('betaAccess').hidden=!config.betaInvite;$('adultAccess').hidden=!config.adultPass;}).catch(()=>{});
function clearSession(){token='';ack=0;room=null;connected=paired=waiting=false;pending=null;sessionStorage.removeItem('szToken');sessionStorage.removeItem('szAck');controls();}
async function join(){
 if(!$('adult').checked||!$('rules').checked)throw Error('Confirm age and accept the rules first.');
 if(!token){token=(await api('join',{adult:true,rules:true,betaCode:$('betaCode').value,agePass:$('agePass').value})).id;ack=0;sessionStorage.setItem('szToken',token);sessionStorage.setItem('szAck','0');$('betaCode').value='';$('agePass').value='';}
}
function controls(){
 $('start').textContent=tr(paired?'Next stranger':waiting?'Restart search':'Start chat');$('start').disabled=busy;
 $('leave').disabled=!(paired||waiting)||busy;$('chatNext').disabled=busy;$('chatHome').disabled=busy;
 $('block').disabled=!paired||busy;$('report').disabled=!paired||busy;
 $('message').disabled=!paired;$('send').disabled=!connected||chatBusy;
 $('saveChat').disabled=transcript.length===0;$('openGames').disabled=!paired;
 for(const button of document.querySelectorAll('.game-card'))button.disabled=!paired;
 $('chatOver').hidden=!ended;
}
function renderInterest(){const root=$('interestTags');root.replaceChildren();for(const value of interests){const b=document.createElement('button');b.type='button';b.textContent=value+' ×';b.setAttribute('aria-label','Remove '+value);b.onclick=()=>{interests=interests.filter(i=>i!==value);renderInterest();};root.append(b);}sessionStorage.setItem('sz-interests',JSON.stringify(interests));}
function addInterest(value){value=String(value||'').trim().slice(0,32);if(value.length<2||interests.length>=5||interests.some(v=>v.toLowerCase()===value.toLowerCase()))return;interests.push(value);renderInterest();}
$('interestChoice').onchange=e=>{if(!e.target.value){interests=[];renderInterest();return;}addInterest(e.target.value);e.target.value='';};
$('addInterest').onclick=()=>{addInterest($('interestCustom').value);$('interestCustom').value='';};
$('interestCustom').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('addInterest').click();}};
function beep(){if(!notifications||!audioContext||audioContext.state!=='running')return;try{const oscillator=audioContext.createOscillator(),gain=audioContext.createGain();oscillator.type='sine';oscillator.frequency.value=660;gain.gain.setValueAtTime(.045,audioContext.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+.14);oscillator.connect(gain).connect(audioContext.destination);oscillator.start();oscillator.stop(audioContext.currentTime+.16);}catch{}}
document.addEventListener('pointerdown',()=>{try{audioContext ||= new (window.AudioContext||window.webkitAudioContext)();if(audioContext.state==='suspended')audioContext.resume().catch(()=>{});}catch{}},{once:true});
function notificationUI(){$('notifications').setAttribute('aria-pressed',String(notifications));$('notifications').textContent=notifications?'🔔':'🔕';$('notifications').title=tr(notifications?'Notifications on':'Notifications off');if(!notifications)$('announcement').hidden=true;else if(lastPublication?.announcement&&lastPublication.announcement.id!==dismissed)$('announcement').hidden=false;}
$('notifications').onclick=()=>{notifications=!notifications;localStorage.setItem('szNotifications',notifications?'on':'off');notificationUI();};
$('dismissAnnouncement').onclick=()=>{dismissed=lastPublication?.announcement?.id||'';$('announcement').hidden=true;};
function renderPublication(v){
 if(!v||!v.ready)return;lastPublication=v;
 const a=v.announcement;
 if(a&&a.id!==lastAnnouncement){if(lastAnnouncement)beep();lastAnnouncement=a.id;$('announcementText').textContent=a.text;}
 $('announcement').hidden=!(notifications&&a&&a.id!==dismissed);
 const banner=v.banner;if(banner){if($('bannerImage').getAttribute('src')!==banner.url)$('bannerImage').src=banner.url;$('bannerImage').alt=banner.title;$('bannerTitle').textContent=banner.title;$('sponsored').hidden=!banner.sponsored;}
 else $('bannerImage').removeAttribute('src');
 $('banner').hidden=!banner;
 const social=$('socialLinks');const key=JSON.stringify(v.social||{});if(social.dataset.key!==key){social.dataset.key=key;social.replaceChildren();for(const [name,url] of Object.entries(v.social||{})){const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=({instagram:'Instagram',facebook:'Facebook',tiktok:'TikTok'})[name]||name;social.append(a);}}
 const m=v.music, audio=$('musicAudio');$('musicBar').hidden=!m?.active;
 if(!m?.active){audio.pause();musicWanted=false;musicId='';$('musicToggle').textContent=tr('Play music');return;}
 $('musicTitle').textContent=m.title;
 if(m.id!==musicId||audio.dataset.started!==String(m.startedAt)){musicId=m.id;audio.dataset.started=String(m.startedAt);audio.src=m.url;audio.onloadedmetadata=()=>{if(Number.isFinite(audio.duration)&&audio.duration>0)audio.currentTime=Math.max(0,(Date.now()-m.startedAt)/1000)%audio.duration;};if(musicWanted)audio.play().catch(()=>{musicWanted=false;});}
 $('musicToggle').textContent=tr(musicWanted&&!audio.paused?'Stop music':'Play music');
}
$('musicToggle').onclick=async()=>{const audio=$('musicAudio'),m=lastPublication?.music;if(!m?.active)return;if(!audio.paused){audio.pause();musicWanted=false;}else{try{if(Number.isFinite(audio.duration)&&audio.duration>0)audio.currentTime=Math.max(0,(Date.now()-m.startedAt)/1000)%audio.duration;await audio.play();musicWanted=true;}catch{musicWanted=false;}}$('musicToggle').textContent=tr(musicWanted?'Stop music':'Play music');};
let presenceBusy=false;
async function presence(){if(presenceBusy||!navigator.onLine||document.visibilityState==='hidden')return;presenceBusy=true;try{const v=await api('presence');countOnline(v.online);renderPublication(v);}catch{}finally{presenceBusy=false;}}
function line(t,self){$('messages').querySelector('.empty')?.remove();const p=document.createElement('p');p.className=self?'self':'';p.dir='auto';p.textContent=t;$('messages').append(p);transcript.push({text:t,self,at:Date.now()});
 while(transcript.length>100)transcript.shift();while($('messages').children.length>100)$('messages').firstElementChild.remove();$('messages').scrollTop=$('messages').scrollHeight;if(!self)beep();controls();}
function clearChat(){ $('messages').replaceChildren();const p=document.createElement('p');p.className='empty';p.textContent=tr('Your conversation appears here.');$('messages').append(p);transcript=[];pending=null;$('message').value='';ended=false;$('safetyStatus').textContent='';}
function endChat(){if($('gameDialog').open)$('gameDialog').close();const was=paired||waiting||stage;connected=paired=waiting=false;room=null;pending=null;$('message').value='';if(was){ended=true;status('Chat over — Talk to someone');setStage(true);beep();}else status('Ready to connect');peerMeta(null);lastGame=null;renderGame();controls();}
function renderGame(){
 const g=lastGame,el=$('board');el.replaceChildren();el.className='';$('reset').disabled=!g?.done||!connected;
 if(!g){$('game').textContent=tr('Match to play');return;}
 $('gameSelect').value=g.kind;$('game').textContent=tr('You are')+' '+g.mark+' · '+tr(g.status)+(g.choice?' · '+tr(g.choice):'')+(g.peerChoice?' / '+tr(g.peerChoice):'');
 if(g.kind==='rock-paper-scissors'){el.className='rps';for(const [choice,emoji] of [['rock','✊'],['paper','✋'],['scissors','✌']]){const b=document.createElement('button');b.textContent=emoji+' '+tr(choice);b.disabled=!connected||!g.canPlay;b.onclick=()=>perform('move',{choice,room,round:g.round});el.append(b);}return;}
 if(g.kind==='connect-four')el.className='connect-four';
 for(let i=0;i<g.cells.length;i++){const b=document.createElement('button');b.textContent=g.cells[i]||(g.kind==='connect-four'?'○':'·');b.className=g.cells[i]?'game-'+g.cells[i].toLowerCase():'';b.setAttribute('aria-label',(g.kind==='connect-four'?'Column '+(i%7+1):'Square '+(i+1))+(g.cells[i]?' '+g.cells[i]:' empty'));b.disabled=!connected||!g.canPlay||(g.kind==='connect-four'?!!g.cells[i%7]:!!g.cells[i]);b.onclick=()=>perform('move',{cell:g.kind==='connect-four'?i%7:i,room,round:g.round});el.append(b);}
}
async function perform(action,data){if(busy)return;busy=true;controls();try{await api(action,data);if(action==='block')$('safetyStatus').textContent='Current session blocked. This does not prevent a new browser session.';if(action==='leave'||action==='block')endChat();}
 catch(e){status(e.message);if(e.code===401){endChat();clearSession();}}finally{busy=false;controls();}}
$('invite').onclick=()=>{$('code').value=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();sessionStorage.setItem('sz-code',$('code').value);};
$('copy').onclick=async()=>{try{if(!$('code').value)throw Error();await navigator.clipboard.writeText($('code').value);status('Invite code copied');}catch{status('Copy the invite code manually.');}};
async function startChat(){
 if(busy)return;busy=true;transitioning=true;viewEpoch++;controls();
 try{await join();clearChat();room=null;paired=connected=false;waiting=true;setStage(true);status('Looking for a match…');const payload={mode:$('mode').value,country:$('country').value,visible:$('visible').checked,code:$('code').value,interests};
  try{await api('start',payload);}catch(e){if(e.code!==401)throw e;clearSession();throw Error('Session ended. Start chat again.');}poll();
 }catch(e){if(!paired)waiting=false;status(e.message);if(!token)setStage(false);}finally{busy=false;transitioning=false;controls();}
}
$('start').onclick=startChat;function newStranger(){$('code').value='';sessionStorage.removeItem('sz-code');startChat();}$('chatNext').onclick=newStranger;$('nextAfter').onclick=newStranger;
async function home(){if(busy)return;viewEpoch++;transitioning=true;try{if(paired||waiting)await perform('leave',{});if(paired||waiting)return;setStage(false);ended=false;status('Ready to connect');clearChat();controls();}finally{transitioning=false;}}
$('chatHome').onclick=home;$('homeAfter').onclick=home;$('leave').onclick=()=>perform('leave',{});$('block').onclick=()=>perform('block',{room});
$('reset').onclick=()=>perform('reset',{room});
function openGame(kind){if(!paired)return;if(!$('gameDialog').open)$('gameDialog').showModal();if(kind&&kind!==lastGame?.kind)perform('game-select',{room,kind});}
$('openGames').onclick=()=>openGame();$('closeGames').onclick=()=>$('gameDialog').close();$('gameSelect').onchange=e=>perform('game-select',{room,kind:e.target.value});
for(const b of document.querySelectorAll('.game-card'))b.onclick=()=>openGame(b.dataset.game);
$('saveChat').onclick=()=>$('saveDialog').showModal();$('closeSave').onclick=()=>$('saveDialog').close();
for(const [id,format] of [['savePDF','pdf'],['saveImage','png']])$(id).onclick=async()=>{try{$('exportStatus').textContent=tr('Preparing download…');await window.saveTranscript(transcript,format);$('exportStatus').textContent=tr('Download ready');}catch(e){$('exportStatus').textContent=e.message;}};
$('report').onclick=()=>$('reportDialog').showModal();$('cancelReport').onclick=()=>$('reportDialog').close();
$('reportForm').onsubmit=async e=>{e.preventDefault();const refRoom=room;if(!refRoom)return $('reportDialog').close();busy=true;controls();try{const result=await api('report',{reason:$('reason').value,include:$('evidence').checked,room:refRoom});$('safetyStatus').textContent='Report received (reference '+result.reference+'). User blocked.';endChat();}catch(e){$('safetyStatus').textContent=e.message;}finally{$('reportDialog').close();$('evidence').checked=false;busy=false;controls();}};
$('chat').onsubmit=async e=>{e.preventDefault();if(!connected||chatBusy||!room)return;const message=$('message').value.trim();if(!message)return;
 if(!pending||pending.text!==message||pending.room!==room)pending={text:message,mid:crypto.randomUUID(),room};
 const payload=pending;chatBusy=true;controls();
 try{await api('message',payload);if(pending===payload){pending=null;if($('message').value.trim()===message)$('message').value='';}}
 catch(e){if(e.code===401||e.code===403){endChat();clearSession();$('safetyStatus').textContent=e.message;}else $('safetyStatus').textContent=e.code===400||e.code===429?e.message:'Message may not have arrived. Send again to retry.';}
 finally{chatBusy=false;controls();}
};
async function poll(){
 if(running)return;running=true;
 while(token){
  if(transitioning){await new Promise(r=>setTimeout(r,100));continue;}
  if(!navigator.onLine){connected=false;controls();network('You are offline. Reconnect to the internet.');await new Promise(r=>setTimeout(r,1200));continue;}
  const currentToken=token,currentEpoch=viewEpoch;
  try{const v=await api('poll',{ack});if(currentToken!==token||currentEpoch!==viewEpoch)continue;attempt=0;network();countOnline(v.online);renderPublication(v.publication);
   const previousRoom=room,wasActive=paired||waiting;
   if(v.room&&v.room!==previousRoom){clearChat();room=v.room;setStage(true);beep();}
   else if(!v.room&&previousRoom){endChat();}
   paired=v.paired;waiting=v.waiting;connected=paired&&v.peerOnline;
   if(paired||waiting){setStage(true);ended=false;}
   for(const e of v.events){if(e.seq<=ack)continue;if(e.room===room&&(e.type==='message'||e.type==='sent'))line(e.text,e.type==='sent');if(e.type==='left'&&!v.paired&&!v.waiting&&wasActive&&!ended)endChat();ack=e.seq;}
   ack=Math.max(ack,v.seq);sessionStorage.setItem('szAck',String(ack));
   peerMeta(v.peerCountry,v.interests||[]);
   status(v.paired?(v.peerOnline?'Connected':'Match reconnecting…'):v.waiting?'Looking for a match…':ended?'Chat over — Talk to someone':'Ready to connect');
   lastGame=v.board?{...v.board,mark:v.mark}:null;renderGame();controls();
  }catch(e){if(currentToken!==token||currentEpoch!==viewEpoch)continue;connected=false;controls();if(e.code===401){endChat();clearSession();status('Session ended. Start chat again.');break;}
   network('Connection interrupted. Your draft is safe while the match remains.');status('Reconnecting…');await new Promise(r=>setTimeout(r,Math.min(8000,1000*2**Math.min(attempt++,3))+Math.random()*500));
  }
 }running=false;
}
const names=new Intl.DisplayNames(["en"],{type:"region"}); for(const id of ["country","mode"]){const el=$(id);const codes=["AW", "AF", "AO", "AI", "AX", "AL", "AD", "AE", "AR", "AM", "AS", "AQ", "TF", "AG", "AU", "AT", "AZ", "BI", "BE", "BJ", "BQ", "BF", "BD", "BG", "BH", "BS", "BA", "BL", "BY", "BZ", "BM", "BO", "BR", "BB", "BN", "BT", "BV", "BW", "CF", "CA", "CC", "CH", "CL", "CN", "CI", "CM", "CD", "CG", "CK", "CO", "KM", "CV", "CR", "CU", "CW", "CX", "KY", "CY", "CZ", "DE", "DJ", "DM", "DK", "DO", "DZ", "EC", "EG", "ER", "EH", "ES", "EE", "ET", "FI", "FJ", "FK", "FR", "FO", "FM", "GA", "GB", "GE", "GG", "GH", "GI", "GN", "GP", "GM", "GW", "GQ", "GR", "GD", "GL", "GT", "GF", "GU", "GY", "HK", "HM", "HN", "HR", "HT", "HU", "ID", "IM", "IN", "IO", "IE", "IR", "IQ", "IS", "IL", "IT", "JM", "JE", "JO", "JP", "KZ", "KE", "KG", "KH", "KI", "KN", "KR", "KW", "LA", "LB", "LR", "LY", "LC", "LI", "LK", "LS", "LT", "LU", "LV", "MO", "MF", "MA", "MC", "MD", "MG", "MV", "MX", "MH", "MK", "ML", "MT", "MM", "ME", "MN", "MP", "MZ", "MR", "MS", "MQ", "MU", "MW", "MY", "YT", "NA", "NC", "NE", "NF", "NG", "NI", "NU", "NL", "NO", "NP", "NR", "NZ", "OM", "PK", "PA", "PN", "PE", "PH", "PW", "PG", "PL", "PR", "KP", "PT", "PY", "PS", "PF", "QA", "RE", "RO", "RU", "RW", "SA", "SD", "SN", "SG", "GS", "SH", "SJ", "SB", "SL", "SV", "SM", "SO", "PM", "RS", "SS", "ST", "SR", "SK", "SI", "SE", "SZ", "SX", "SC", "SY", "TC", "TD", "TG", "TH", "TJ", "TK", "TM", "TL", "TO", "TT", "TN", "TR", "TV", "TW", "TZ", "UG", "UA", "UM", "UY", "US", "UZ", "VA", "VC", "VE", "VG", "VI", "VN", "VU", "WF", "WS", "YE", "ZA", "ZM", "ZW"];for(const c of codes.sort((a,b)=>names.of(a).localeCompare(names.of(b)))){const o=new Option(String.fromCodePoint(...[...c].map(x=>127397+x.charCodeAt(0)))+" "+names.of(c),c);el.add(o)}}
$('theme').onclick=()=>{document.documentElement.classList.toggle('light');localStorage.setItem('szTheme',document.documentElement.classList.contains('light')?'light':'dark');};
if(localStorage.getItem('szTheme')==='light')document.documentElement.classList.add('light');
for(const key of ['country','mode','code','visible']){const el=$(key),val=sessionStorage.getItem('sz-'+key);if(val!==null){if(key==='visible')el.checked=val==='true';else el.value=val;}el.addEventListener('change',()=>sessionStorage.setItem('sz-'+key,key==='visible'?String(el.checked):el.value));}
window.addEventListener('offline',()=>{connected=false;controls();network('You are offline. Reconnect to the internet.');});
window.addEventListener('online',()=>{network('Reconnecting…');poll();presence();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')presence();});
window.addEventListener('stranzoo-language',()=>{controls();notificationUI();if($('status').dataset.raw)status($('status').dataset.raw);if($('network').dataset.raw)network($('network').dataset.raw);peerMeta(lastPeerCountry);renderGame();if(lastPublication)renderPublication(lastPublication);});
renderInterest();renderGame();controls();notificationUI();window.applyLanguage();presence();setInterval(presence,5000);
if(token){$('adult').checked=true;$('rules').checked=true;poll();}
