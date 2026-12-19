'use strict';
// Create files entirely in the user's browser. No upload or chat archive.
(function(){
 const width=960,pad=42,lineHeight=29,top=110,bottom=45,font='22px system-ui, sans-serif';
 function linesFor(ctx,text){
  const lines=[];for(const paragraph of String(text).split('\n')){let line='';for(const part of paragraph.match(/\S+\s*|\s+/gu)||['']){if(ctx.measureText(line+part).width<=width-2*pad){line+=part;continue;}if(line.trim())lines.push(line.trimEnd());line='';for(const char of Array.from(part)){if(ctx.measureText(line+char).width>width-2*pad){lines.push(line);line='';}line+=char;}}lines.push(line.trimEnd());}return lines;
 }
 function records(items){const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');ctx.font=font;return items.flatMap(m=>[{title:true,text:(m.self?'You':'Stranger')+' · '+new Date(m.at).toLocaleTimeString()},...linesFor(ctx,m.text).map(text=>({text})) ,{space:true}]);}
 function makeCanvas(rows,height){const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,width,height);c.fillStyle='#241740';c.fillRect(0,0,width,88);c.fillStyle='#fff';c.font='bold 32px system-ui';c.fillText('STRANZOO',pad,51);c.font='17px system-ui';c.fillText('Private conversation export',pad,76);let y=top;
  for(const row of rows){if(row.space){y+=12;continue;}c.font=row.title?'bold 18px system-ui':font;c.fillStyle=row.title?'#6643bd':'#25212d';c.direction=/^[\s]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(row.text)?'rtl':'ltr';c.textAlign=c.direction==='rtl'?'right':'left';c.fillText(row.text,c.direction==='rtl'?width-pad:pad,y);y+=lineHeight;}
  return canvas;
 }
 function download(blob,name){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
 function pdf(pages){
  const encoder=new TextEncoder(),parts=[],offsets=[0];let size=0;const add=x=>{const a=typeof x==='string'?encoder.encode(x):x;parts.push(a);size+=a.length;};const object=(id,body)=>{offsets[id]=size;add(id+' 0 obj\n');body();add('\nendobj\n');};
  add('%PDF-1.4\n% STRANZOO\n');object(1,()=>add('<< /Type /Catalog /Pages 2 0 R >>'));object(2,()=>add('<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>'));
  pages.forEach((p,i)=>{const page=3+i*3,img=page+1,content=page+2,hh=Math.round(p.height*595/p.width);object(page,()=>add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 '+hh+'] /Resources << /XObject << /Im0 '+img+' 0 R >> >> /Contents '+content+' 0 R >>'));const b=Uint8Array.from(atob(p.toDataURL('image/jpeg',.9).split(',')[1]),x=>x.charCodeAt(0));object(img,()=>{add('<< /Type /XObject /Subtype /Image /Width '+p.width+' /Height '+p.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+b.length+' >>\nstream\n');add(b);add('\nendstream');});const stream='q 595 0 0 '+hh+' 0 0 cm /Im0 Do Q';object(content,()=>add('<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'));});
  const start=size,n=3+pages.length*3;add('xref\n0 '+n+'\n0000000000 65535 f \n');for(let i=1;i<n;i++)add(String(offsets[i]).padStart(10,'0')+' 00000 n \n');add('trailer\n<< /Size '+n+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');return new Blob(parts,{type:'application/pdf'});
 }
 window.saveTranscript=async function(items,format){if(!items.length)throw Error('No messages to save');await document.fonts.ready;const rows=records(items),date=new Date().toISOString().slice(0,10);if(format==='png'){const height=top+bottom+rows.reduce((n,r)=>n+(r.space?12:lineHeight),0);if(height>14500)throw Error('Conversation is too long for one image. Please download PDF instead.');const canvas=makeCanvas(rows,height),blob=await new Promise(r=>canvas.toBlob(r,'image/png'));if(!blob)throw Error('Image export unavailable');download(blob,'STRANZOO-chat-'+date+'.png');return;}const max=41,pages=[];for(let i=0;i<rows.length;i+=max)pages.push(makeCanvas(rows.slice(i,i+max),1400));download(pdf(pages),'STRANZOO-chat-'+date+'.pdf');};
})();
