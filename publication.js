'use strict';
const crypto=require('node:crypto');
const fresh=()=>({announcement:null,banner:null,music:null,social:{}});
const revision=()=>crypto.randomBytes(12).toString('hex');
const titles=v=>typeof v==='string'?v.trim().slice(0,120):'';
const platforms={instagram:['instagram.com','www.instagram.com'],facebook:['facebook.com','www.facebook.com','m.facebook.com'],tiktok:['tiktok.com','www.tiktok.com']};
function socialUrl(value,platform){
 if(value==='')return '';
 try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!platforms[platform].includes(u.hostname)||u.pathname==='/'||u.href.length>350)return null;return u.href;}catch{return null;}
}
function mediaBytes(raw,kind){
 if(typeof raw!=='string'||raw.length>(kind==='banner'?4.2e6:5.7e6)||!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)||raw.length%4!==0)return null;
 const data=Buffer.from(raw,'base64');if(!data.length||data.length>(kind==='banner'?3*1024*1024:4*1024*1024))return null;
 let type=null;
 if(kind==='banner'){
  if(data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))type='image/png';
  else if(data[0]===255&&data[1]===216&&data[2]===255)type='image/jpeg';
  else if(data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP')type='image/webp';
 }else if(data.subarray(0,3).toString()==='ID3'||(data[0]===255&&(data[1]&224)===224))type='audio/mpeg';
 return type?{data,type}:null;
}
function createPublication(pool){
 let settings=fresh(),banner=null,music=null,ready=!pool,serial=Promise.resolve();
 async function load(){
  if(!pool)return;
  const r=(await pool.query('SELECT settings,banner,music FROM moderation.publication WHERE singleton=true')).rows[0];
  if(r){settings={...fresh(),...r.settings};banner=r.banner;music=r.music;}
  ready=true;
 }
 function view(){return {announcement:settings.announcement,banner:settings.banner?{...settings.banner,url:'/media/banner/'+settings.banner.id}:null,music:settings.music?{...settings.music,url:'/media/music/'+settings.music.id}:null,social:settings.social,ready};}
 async function apply(body){
  if(!ready)await load();
  let s=structuredClone(settings),b=banner,m=music;
  switch(body.action){
   case 'announce':{
    const text=typeof body.text==='string'?body.text.trim():'';
    if(!text||text.length>500)return {error:'Enter an announcement of 1–500 characters'};
    s.announcement={id:revision(),text,at:Date.now()};break;
   }
   case 'clear-announcement':s.announcement=null;break;
   case 'banner':{
    const image=mediaBytes(body.data,'banner'),title=titles(body.title);
    if(!image||!title||body.rights!==true)return {error:'Choose a valid PNG, JPEG or WebP (up to 3 MB), enter a title, and confirm publishing rights'};
    b=image.data;s.banner={id:revision(),title,sponsored:body.sponsored===true,type:image.type};break;
   }
   case 'clear-banner':b=null;s.banner=null;break;
   case 'music':{
    const audio=mediaBytes(body.data,'music'),title=titles(body.title);
    if(!audio||!title||body.rights!==true)return {error:'Choose a valid MP3 (up to 4 MB), enter a title, and confirm broadcast rights'};
    m=audio.data;s.music={id:revision(),title,type:audio.type,active:true,startedAt:Date.now()};break;
   }
   case 'play-music':if(!s.music||!m)return {error:'Upload a music track first'};s.music={...s.music,active:true,startedAt:Date.now()};break;
   case 'stop-music':if(s.music)s.music.active=false;break;
   case 'clear-music':m=null;s.music=null;break;
   case 'social':{
    const links={};for(const platform of Object.keys(platforms)){const v=socialUrl(body[platform]||'',platform);if(v===null)return {error:'Enter valid HTTPS profile links for '+platform};if(v)links[platform]=v;}s.social=links;break;
   }
   default:return {error:'Unknown publication action'};
  }
  if(pool)await pool.query('INSERT INTO moderation.publication(singleton,settings,banner,music) VALUES(true,$1::jsonb,$2,$3) ON CONFLICT(singleton) DO UPDATE SET settings=EXCLUDED.settings,banner=EXCLUDED.banner,music=EXCLUDED.music',[JSON.stringify(s),b,m]);
  settings=s;banner=b;music=m;return {ok:true,publication:view()};
 }
 return {load,view,change(body){const work=serial.then(()=>apply(body));serial=work.catch(()=>{});return work;},getMedia(kind,id){const meta=settings[kind],data=kind==='banner'?banner:music;return meta?.id===id&&data?{data,type:meta.type}:null;}};
}
module.exports={createPublication};
