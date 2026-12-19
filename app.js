'use strict';
const $=id=>document.getElementById(id);
let token=sessionStorage.getItem('szToken')||'',ack=Number(sessionStorage.getItem('szAck'))||0;
fetch('/config',{cache:'no-store'}).then(r=>r.json()).then(config=>{$('betaAccess').hidden=!config.betaInvite;$('adultAccess').hidden=!config.adultPass;}).catch(()=>{$('betaAccess').hidden=false;$('adultAccess').hidden=false;});
let room=null,connected=false,running=false,busy=false,chatBusy=false,attempt=0,paired=false,waiting=false,pending=null;
const status=t=>{$('status').dataset.raw=t;$('status').textContent=window.tr(t);};
function network(t=''){$('network').hidden=!t;$('network').dataset.raw=t;$('network').textContent=window.tr(t);}
function clearSession(){token='';ack=0;room=null;connected=paired=waiting=false;pending=null;sessionStorage.removeItem('szToken');sessionStorage.removeItem('szAck');controls();}
async function api(path,data={}){
  const r=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(data),signal:AbortSignal.timeout(25000)});
  const v=await r.json().catch(()=>({error:'Service starting or unavailable. Try again.'}));
  if(!r.ok){const err=Error(v.error||'Request failed');err.code=r.status;throw err;}return v;
}
async function join(){
  if(!$('adult').checked||!$('rules').checked)throw Error('Confirm age and accept the rules first.');
  if(!token){token=(await api('join',{adult:true,rules:true,betaCode:$('betaCode').value,agePass:$('agePass').value})).id;ack=0;sessionStorage.setItem('szToken',token);sessionStorage.setItem('szAck','0');$('betaCode').value='';$('agePass').value='';}
}
function controls(){
  $('start').textContent=tr(paired?'Next stranger':waiting?'Restart search':'Start chat');$('start').disabled=busy;
  $('leave').disabled=!(paired||waiting)||busy;
  $('block').disabled=!paired||busy;$('report').disabled=!paired||busy;
  $('message').disabled=!paired;$('send').disabled=!connected||chatBusy;
}
function line(t,self){
  $('messages').querySelector('.empty')?.remove();const p=document.createElement('p');p.className=self?'self':'';p.textContent=t;$('messages').append(p);
  while($('messages').children.length>100)$('messages').firstElementChild.remove();$('messages').scrollTop=$('messages').scrollHeight;
}
function clearChat(){ $('messages').replaceChildren(); pending=null; $('message').value=''; }
function board(cells=[],enabled=false){
  const el=$('board');el.replaceChildren();
  for(let i=0;i<9;i++){const b=document.createElement('button');b.textContent=cells[i]||'·';b.setAttribute('aria-label','Square '+(i+1)+(cells[i]?' '+cells[i]:' empty'));b.disabled=!enabled||!!cells[i];b.onclick=()=>perform('move',{cell:i,room});el.append(b);}
}
async function perform(action,data){
  if(busy)return;busy=true;controls();try{await api(action,data);if(action==='block')$('safetyStatus').textContent='Current session blocked. This does not prevent a new browser session.';if(action==='leave'||action==='block'||action==='report'){connected=paired=waiting=false;room=null;clearChat();board();}}
  catch(e){status(e.message);if(e.code===401)clearSession();}finally{busy=false;controls();}
}
$('invite').onclick=()=>{$('code').value=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();};
$('copy').onclick=async()=>{try{if(!$('code').value)throw Error('Generate a code first');await navigator.clipboard.writeText($('code').value);status('Invite code copied');}catch(e){status('Copy the invite code manually.');}};
$('start').onclick=async()=>{
  if(busy)return;busy=true;controls();
  try{await join();clearChat();room=null;paired=connected=false;waiting=true;status('Looking for a match…');const payload={mode:$('mode').value,country:$('country').value,visible:$('visible').checked,code:$('code').value};
    try{await api('start',payload);}catch(e){if(e.code!==401)throw e;clearSession();throw Error('Session ended. Enter your beta codes again.');}
    poll();
  }catch(e){if(!paired)waiting=false;status(e.message);}finally{busy=false;controls();}
};
$('leave').onclick=()=>perform('leave',{});$('block').onclick=()=>perform('block',{room});$('reset').onclick=()=>perform('reset',{room});
$('report').onclick=()=>$('reportDialog').showModal();$('cancelReport').onclick=()=>$('reportDialog').close();
$('reportForm').onsubmit=async e=>{e.preventDefault();const refRoom=room;if(!refRoom)return $('reportDialog').close();busy=true;controls();try{
  const result=await api('report',{reason:$('reason').value,include:$('evidence').checked,room:refRoom});
  $('safetyStatus').textContent='Report received (temporary reference '+result.reference+'). User blocked.';}catch(e){$('safetyStatus').textContent=e.message;}
  finally{$('reportDialog').close();$('evidence').checked=false;busy=false;controls();}
};
$('chat').onsubmit=async e=>{
  e.preventDefault();if(!connected||chatBusy||!room)return;const message=$('message').value.trim();if(!message)return;
  if(!pending||pending.text!==message||pending.room!==room)pending={text:message,mid:crypto.randomUUID(),room};
  const payload=pending;chatBusy=true;controls();
  try{await api('message',payload);if(pending===payload){pending=null;if($('message').value.trim()===message)$('message').value='';}}
  catch(e){if(e.code===401)clearSession();else status('Message may not have arrived. Send again to retry. '+e.message);}
  finally{chatBusy=false;controls();}
};
async function poll(){
  if(running)return;running=true;
  while(token){
    if(!navigator.onLine){connected=false;controls();network('You are offline. Reconnect to the internet.');await new Promise(r=>setTimeout(r,1200));continue;}
    const currentToken=token;
    try{
      const v=await api('poll',{ack});if(currentToken!==token)continue;attempt=0;network();
      if(room!==v.room){clearChat();room=v.room;}
      paired=v.paired;waiting=v.waiting;connected=paired&&v.peerOnline;
      $('online').textContent=v.online+' '+tr('active');
      for(const e of v.events){if(e.seq<=ack)continue;if(e.room===room&&(e.type==='message'||e.type==='sent'))line(e.text,e.type==='sent');ack=e.seq;}
      ack=Math.max(ack,v.seq);sessionStorage.setItem('szAck',String(ack));
      status(v.paired?(v.peerOnline?'Connected'+(v.peerCountry?' · '+new Intl.DisplayNames([document.documentElement.lang],{type:'region'}).of(v.peerCountry):''):'Match reconnecting…'):v.waiting?'Looking for a match…':'Ready to connect');
      $('game').textContent=v.board?tr('You are')+' '+v.mark+' · '+tr(v.board.status):tr('Match to play');board(v.board?.cells,!!v.board&&!v.board.done&&connected&&v.board.status===v.mark+' turn');$('reset').disabled=!v.board?.done||!connected;controls();
    }catch(e){
      if(currentToken!==token)continue;connected=false;controls();
      if(e.code===401){clearSession();status('Session ended. Start again using the same invite code.');break;}
      network(navigator.onLine?'Connection interrupted. Your draft is safe while the match remains.':'You are offline. Reconnect to the internet.');status('Reconnecting…');await new Promise(r=>setTimeout(r,Math.min(8000,1000*2**Math.min(attempt++,3))+Math.random()*500));
    }
  }running=false;
}
const names=new Intl.DisplayNames(["en"],{type:"region"}); for(const id of ["country","mode"]){const el=$(id);const codes=["AW", "AF", "AO", "AI", "AX", "AL", "AD", "AE", "AR", "AM", "AS", "AQ", "TF", "AG", "AU", "AT", "AZ", "BI", "BE", "BJ", "BQ", "BF", "BD", "BG", "BH", "BS", "BA", "BL", "BY", "BZ", "BM", "BO", "BR", "BB", "BN", "BT", "BV", "BW", "CF", "CA", "CC", "CH", "CL", "CN", "CI", "CM", "CD", "CG", "CK", "CO", "KM", "CV", "CR", "CU", "CW", "CX", "KY", "CY", "CZ", "DE", "DJ", "DM", "DK", "DO", "DZ", "EC", "EG", "ER", "EH", "ES", "EE", "ET", "FI", "FJ", "FK", "FR", "FO", "FM", "GA", "GB", "GE", "GG", "GH", "GI", "GN", "GP", "GM", "GW", "GQ", "GR", "GD", "GL", "GT", "GF", "GU", "GY", "HK", "HM", "HN", "HR", "HT", "HU", "ID", "IM", "IN", "IO", "IE", "IR", "IQ", "IS", "IL", "IT", "JM", "JE", "JO", "JP", "KZ", "KE", "KG", "KH", "KI", "KN", "KR", "KW", "LA", "LB", "LR", "LY", "LC", "LI", "LK", "LS", "LT", "LU", "LV", "MO", "MF", "MA", "MC", "MD", "MG", "MV", "MX", "MH", "MK", "ML", "MT", "MM", "ME", "MN", "MP", "MZ", "MR", "MS", "MQ", "MU", "MW", "MY", "YT", "NA", "NC", "NE", "NF", "NG", "NI", "NU", "NL", "NO", "NP", "NR", "NZ", "OM", "PK", "PA", "PN", "PE", "PH", "PW", "PG", "PL", "PR", "KP", "PT", "PY", "PS", "PF", "QA", "RE", "RO", "RU", "RW", "SA", "SD", "SN", "SG", "GS", "SH", "SJ", "SB", "SL", "SV", "SM", "SO", "PM", "RS", "SS", "ST", "SR", "SK", "SI", "SE", "SZ", "SX", "SC", "SY", "TC", "TD", "TG", "TH", "TJ", "TK", "TM", "TL", "TO", "TT", "TN", "TR", "TV", "TW", "TZ", "UG", "UA", "UM", "UY", "US", "UZ", "VA", "VC", "VE", "VG", "VI", "VN", "VU", "WF", "WS", "YE", "ZA", "ZM", "ZW"];for(const c of codes.sort((a,b)=>names.of(a).localeCompare(names.of(b)))){const o=new Option(String.fromCodePoint(...[...c].map(x=>127397+x.charCodeAt(0)))+" "+names.of(c),c);el.add(o)}}
$('theme').onclick=()=>{document.documentElement.classList.toggle('light');localStorage.setItem('szTheme',document.documentElement.classList.contains('light')?'light':'dark');};
if(localStorage.getItem('szTheme')==='light')document.documentElement.classList.add('light');
for(const key of ['country','mode','code','visible']){const el=$(key);const val=sessionStorage.getItem('sz-'+key);if(val!==null){if(key==='visible')el.checked=val==='true';else el.value=val;}el.addEventListener('change',()=>sessionStorage.setItem('sz-'+key,key==='visible'?String(el.checked):el.value));}
$('invite').addEventListener('click',()=>sessionStorage.setItem('sz-code',$('code').value));
window.addEventListener('offline',()=>{connected=false;controls();network('You are offline. Reconnect to the internet.');});
window.addEventListener('online',()=>{network('Reconnecting…');poll();});
window.addEventListener('stranzoo-language',()=>{controls();if($('status').dataset.raw)status($('status').dataset.raw);if($('network').dataset.raw)network($('network').dataset.raw);});
board();controls();window.applyLanguage();
if(token){$('adult').checked=true;$('rules').checked=true;poll();}
