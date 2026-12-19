'use strict';
const crypto=require('node:crypto');
const hash=t=>crypto.createHash('sha256').update(t).digest('hex');
const secret=()=>crypto.randomBytes(32).toString('base64url');
const TTL=86400000;
function createAccessStore(pool){
 const passes=new Map(), mods=new Map();
 const publicPass=({reference,created_at,expires_at,device_hash,revoked})=>({reference,created:Number(created_at),expires:Number(expires_at),redeemed:!!device_hash,revoked});
 const publicMod=({username,created_at,revoked})=>({username,created:Number(created_at),revoked});
 return {
  async check(){if(pool){await pool.query('SELECT reference FROM moderation.adult_passes LIMIT 0');await pool.query('SELECT username FROM moderation.moderator_accounts LIMIT 0');}},
  async prune(){const now=Date.now();if(pool)await pool.query('DELETE FROM moderation.adult_passes WHERE expires_at <= $1',[now]);else for(const [k,v] of passes)if(v.expires_at<=now)passes.delete(k);},
  async issue(){
   await this.prune();const token=secret(),r={reference:crypto.randomBytes(10).toString('hex'),token_hash:hash(token),created_at:Date.now(),expires_at:Date.now()+TTL,device_hash:null,revoked:false};
   if(pool){const q=await pool.query('INSERT INTO moderation.adult_passes (reference,token_hash,created_at,expires_at) SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM moderation.adult_passes)<500 RETURNING reference',[r.reference,r.token_hash,r.created_at,r.expires_at]);if(!q.rowCount)return null;}
   else {if(passes.size>=500)return null;passes.set(r.reference,r);}
   return {...publicPass(r),token};
  },
  async redeem(token,device){
   if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
   const h=hash(token),now=Date.now();
   if(pool){const q=await pool.query('UPDATE moderation.adult_passes SET device_hash=COALESCE(device_hash,$2) WHERE token_hash=$1 AND NOT revoked AND expires_at>$3 AND (device_hash IS NULL OR device_hash=$2) RETURNING reference,expires_at',[h,device,now]);return q.rowCount?{reference:q.rows[0].reference,expires:Number(q.rows[0].expires_at)}:null;}
   const p=[...passes.values()].find(v=>v.token_hash===h&&!v.revoked&&v.expires_at>now&&(!v.device_hash||v.device_hash===device));if(!p)return null;p.device_hash=device;return {reference:p.reference,expires:p.expires_at};
  },
  async listPasses(){await this.prune();return (pool?(await pool.query('SELECT reference,created_at,expires_at,device_hash,revoked FROM moderation.adult_passes ORDER BY created_at DESC LIMIT 500')).rows:[...passes.values()]).map(publicPass);},
  async revokePass(ref){if(pool)return (await pool.query('UPDATE moderation.adult_passes SET revoked=true WHERE reference=$1 RETURNING reference',[ref])).rowCount>0;const p=passes.get(ref);if(!p)return false;p.revoked=true;return true;},
  async createModerator(username){
   if(typeof username!=='string'||!/^[a-z][a-z0-9_-]{2,31}$/.test(username)||username==='owner')return null;
   const token=secret(),r={username,token_hash:hash(token),created_at:Date.now(),revoked:false};
   if(pool){const q=await pool.query('INSERT INTO moderation.moderator_accounts (username,token_hash,created_at) SELECT $1,$2,$3 WHERE (SELECT count(*) FROM moderation.moderator_accounts)<50 ON CONFLICT (username) DO UPDATE SET token_hash=EXCLUDED.token_hash,created_at=EXCLUDED.created_at,revoked=false WHERE moderation.moderator_accounts.revoked RETURNING username',[username,r.token_hash,r.created_at]);if(!q.rowCount)return null;}
   else{if(mods.get(username)&&!mods.get(username).revoked||mods.size>=50&&!mods.has(username))return null;mods.set(username,r);}
   return {...publicMod(r),token};
  },
  async authenticate(token){
   if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
   const h=hash(token);return pool?(await pool.query('SELECT username FROM moderation.moderator_accounts WHERE token_hash=$1 AND NOT revoked',[h])).rows[0]?.username||null:[...mods.values()].find(r=>r.token_hash===h&&!r.revoked)?.username||null;
  },
  async listMods(){return (pool?(await pool.query('SELECT username,created_at,revoked FROM moderation.moderator_accounts ORDER BY username LIMIT 50')).rows:[...mods.values()]).map(publicMod);},
  async revokeMod(username){if(pool)return (await pool.query('UPDATE moderation.moderator_accounts SET revoked=true WHERE username=$1 RETURNING username',[username])).rowCount>0;const m=mods.get(username);if(!m)return false;m.revoked=true;return true;}
 };
}
module.exports={createAccessStore};
