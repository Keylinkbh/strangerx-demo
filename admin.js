const $=id=>document.getElementById(id);let secret='';
async function api(path,data={}){const r=await fetch('/admin/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify(data),signal:AbortSignal.timeout(15000)});const v=await r.json();if(!r.ok)throw Error(v.error);return v;}
function item(tag,t){const e=document.createElement(tag);e.textContent=t;return e;}
async function load(){try{
  const v=await api('list');$('result').textContent=v.online+' active · '+v.waiting+' waiting · '+v.reports.length+' temporary items · storage: '+(v.storage==='postgres'?'encrypted persistent database':v.storage==='file'?'file-backed (verify mount)':'volatile memory')+' · '+(v.betaInvite?'invite-only chat':'open beta chat');$('reports').replaceChildren();
  for(const r of v.reports){const card=item('div','');card.className='report-card';
    card.append(item('strong',(r.reason==='suspected minor'||r.reason==='threat'?'HIGH PRIORITY · ':'')+r.kind+' · '+r.reason+(r.category?' · '+r.category:'')+' · '+r.status),item('p',new Date(r.created).toLocaleString()+' · '+r.id));
    if(r.reviewed)card.append(item('p','Reviewed '+new Date(r.reviewed).toLocaleString()));if(r.text)card.append(item('p',r.text));for(const m of r.evidence||[])card.append(item('pre',m.sender+': '+m.text));
    if(r.status==='open')for(const action of ['resolve','dismiss',...(r.target?['ban-session','ban-device-24h']:[])]){const button=item('button',action==='ban-device-24h'?'Block device (up to 24h)':action);button.onclick=async()=>{try{await api('action',{id:r.id,action});await load();}catch(e){$('result').textContent=e.message;}};card.append(button);}
    $('reports').append(card);
  }
}catch(e){$('result').textContent=e.message;$('reports').replaceChildren();}};
$('adminForm').onsubmit=e=>{e.preventDefault();secret=$('adminToken').value;$('adminToken').value='';load();};
$('logout').onclick=()=>{secret='';$('adminToken').value='';$('reports').replaceChildren();$('result').textContent='Session cleared';};
