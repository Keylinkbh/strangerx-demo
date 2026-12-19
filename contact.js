const $=id=>document.getElementById(id);
$('feedback').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{
  const post=async(path,data,token='')=>{const response=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(data),signal:AbortSignal.timeout(25000)});const result=await response.json();if(!response.ok)throw Error(result.error);return result;};
  let token=sessionStorage.getItem('szFeedbackToken')||'';if(!token){token=(await post('join',{adult:$('adult').checked,rules:$('rules').checked,purpose:'feedback'})).id;sessionStorage.setItem('szFeedbackToken',token);}
  const result=await post('feedback',{text:$('feedbackText').value,category:$('category').value},token);$('result').textContent='Feedback received in the temporary queue. Reference: '+result.reference;$('feedbackText').value='';
}catch(err){sessionStorage.removeItem('szFeedbackToken');$('result').textContent=err.message+' — try again.';}finally{button.disabled=false;}};
