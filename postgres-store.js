'use strict';
const crypto = require('node:crypto');
const { Pool } = require('pg');

const TTL = 86400000, LIMIT = 500;
const priority = r => r.kind === 'abuse' && (r.reason === 'suspected minor' || r.reason === 'threat' || r.reason === 'illegal solicitation') ? 0 : r.kind === 'abuse' ? 1 : 2;
const metadata = row => Buffer.from([row.id, String(row.created), String(row.priority)].join('|'));
function encryption(keyHex) {
  if(typeof keyHex !== 'string' || !/^[a-fA-F0-9]{64}$/.test(keyHex)) throw Error('REPORT_ENCRYPTION_KEY must be 32 random bytes encoded as 64 hexadecimal characters');
  const key = Buffer.from(keyHex,'hex');
  return {
    seal(record, rank) {
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm',key,iv);
      c.setAAD(metadata({...record,priority:rank}));
      const {id,created,status,reviewed,...details}=record;
      const encrypted=Buffer.concat([c.update(JSON.stringify(details),'utf8'),c.final()]);
      return Buffer.concat([Buffer.from([1]),iv,c.getAuthTag(),encrypted]).toString('base64');
    },
    open(row) {
      const data = Buffer.from(row.payload,'base64');
      if(data.length<30 || data[0]!==1)throw Error('Invalid moderation payload');
      const d=crypto.createDecipheriv('aes-256-gcm',key,data.subarray(1,13));
      d.setAAD(metadata(row));d.setAuthTag(data.subarray(13,29));
      const details = JSON.parse(Buffer.concat([d.update(data.subarray(29)),d.final()]).toString('utf8'));
      return {...details,id:row.id,created:Number(row.created),status:row.status,...(row.reviewed===null?{}:{reviewed:Number(row.reviewed)})};
    }
  };
}
function postgresUrl(raw) {
  let u;
  try{u=new URL(raw);}catch{throw Error('Invalid DATABASE_URL');}
  if(!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname.endsWith('.neon.tech')||!u.username||!u.password)throw Error('DATABASE_URL must identify the dedicated Neon Postgres role');
  // Discard user-supplied query overrides and force verified TLS.
  u.search='';u.searchParams.set('sslmode','verify-full');
  return u.toString();
}
function makePostgresStore(raw, keyHex, poolOverride) {
  const codec=encryption(keyHex);
  const connectionString=postgresUrl(raw);
  const pool=poolOverride||new Pool({connectionString,enableChannelBinding:true, max:3, connectionTimeoutMillis:8000, idleTimeoutMillis:10000, statement_timeout:8000, query_timeout:10000, application_name:'stranzoo-moderation'});
  pool.on('error',()=>console.error('Moderation database idle connection failed'));
  const columns='id,created,priority,status,reviewed,payload';
  async function prune(now=Date.now(), client=pool) {
    await client.query('DELETE FROM moderation.reports WHERE created < $1',[now-TTL]);
    await client.query('DELETE FROM moderation.device_bans WHERE expires_at <= $1',[now]);
  }
  return {
    mode:'postgres',
    accessPool:pool,
    async check() { await pool.query('SELECT id FROM moderation.reports LIMIT 0'); await pool.query('SELECT device_hash FROM moderation.device_bans LIMIT 0'); },
    async activeBans(now=Date.now()) {
      const result=await pool.query('SELECT device_hash,expires_at FROM moderation.device_bans WHERE expires_at > $1',[now]);
      return result.rows.map(r=>[r.device_hash,Number(r.expires_at)]);
    },
    async banDevice(device,expires){await pool.query('INSERT INTO moderation.device_bans(device_hash,expires_at) VALUES($1,$2) ON CONFLICT(device_hash) DO UPDATE SET expires_at=GREATEST(moderation.device_bans.expires_at,EXCLUDED.expires_at)',[device,expires]);},
    async unbanDevice(device){await pool.query('UPDATE moderation.device_bans SET expires_at=$2 WHERE device_hash=$1',[device,Date.now()]);},
    prune,
    async add(record) {
      const rank=priority(record), payload=codec.seal(record,rank);
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        // Serialize admissions across concurrent requests and app instances.
        await client.query('SELECT pg_advisory_xact_lock(715922, 1201)');
        await prune(Date.now(),client);
        const count=await client.query('SELECT count(*)::int AS total, count(*) FILTER (WHERE priority >= $1)::int AS lower FROM moderation.reports',[rank]);
        const {total,lower}=count.rows[0];
        if(total>=LIMIT || (rank>0 && lower>=(rank===2?100:400))) {await client.query('ROLLBACK');return false;}
        await client.query('INSERT INTO moderation.reports (id,created,priority,payload) VALUES ($1,$2,$3,$4)',[record.id,record.created,rank,payload]);
        await client.query('COMMIT');return true;
      }catch(err){try{await client.query('ROLLBACK');}catch{}throw err;}finally{client.release();}
    },
    async get(id) {
      const r=await pool.query('SELECT '+columns+' FROM moderation.reports WHERE id=$1 AND created >= $2',[id,Date.now()-TTL]);
      return r.rows.length?codec.open(r.rows[0]):null;
    },
    async list() {
      await prune();
      const r=await pool.query('SELECT '+columns+' FROM moderation.reports WHERE created >= $1 ORDER BY priority ASC, created DESC LIMIT 500',[Date.now()-TTL]);
      return r.rows.map(codec.open);
    },
    async update(record, ban) {
      const sql="UPDATE moderation.reports SET status=$2, reviewed=$3, payload=$5 WHERE id=$1 AND status='open' AND created >= $4";
      const params=[record.id,record.status,record.reviewed,Date.now()-TTL,codec.seal(record,priority(record))];
      if(!ban) return (await pool.query(sql,params)).rowCount===1;
      const client=await pool.connect();
      try {
        await client.query('BEGIN');
        const updated=await client.query(sql,params);
        if(updated.rowCount!==1){await client.query('ROLLBACK');return false;}
        await client.query('INSERT INTO moderation.device_bans (device_hash,expires_at) VALUES ($1,$2) ON CONFLICT(device_hash) DO UPDATE SET expires_at=GREATEST(moderation.device_bans.expires_at,EXCLUDED.expires_at)',[ban.device,ban.expires]);
        await client.query('COMMIT');return true;
      }catch(err){try{await client.query('ROLLBACK');}catch{}throw err;}finally{client.release();}
    },
    close(){return pool.end();}
  };
}
module.exports={makePostgresStore,encryption,postgresUrl};
