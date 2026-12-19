'use strict';
// In beta, memory is deliberately the default. A durable mount is explicitly required
// for file-backed storage, and the operator must arrange access controls/backups.
const fs = require('node:fs');
const path = require('node:path');
const TTL = 86400000, LIMIT = 500;
const priority = r => r.reason === 'suspected minor' || r.reason === 'threat' || r.reason === 'illegal solicitation' ? 0 : r.kind === 'abuse' ? 1 : 2;
function makeStore(file=process.env.REPORT_STORE_PATH, databaseUrl=process.env.DATABASE_URL) {
  if(databaseUrl) {
    if(file)throw Error("Choose either DATABASE_URL or REPORT_STORE_PATH, not both");
    return require("./postgres-store").makePostgresStore(databaseUrl,process.env.REPORT_ENCRYPTION_KEY);
  }
  let db=null;
  const mem=new Map();
  if(file) {
    if(!path.isAbsolute(file))throw Error('REPORT_STORE_PATH must be an absolute path outside the source tree');
    const parent=path.dirname(file);
    if(!fs.existsSync(parent))throw Error('The report-store directory must already exist');
    const root=fs.realpathSync(__dirname);
    const actual=fs.existsSync(file)?fs.realpathSync(file):path.join(fs.realpathSync(parent),path.basename(file));
    if(actual===root||actual.startsWith(root+path.sep))throw Error('REPORT_STORE_PATH must be outside the source tree');
    const {DatabaseSync}=require('node:sqlite');
    db=new DatabaseSync(file);
    fs.chmodSync(file,0o600);
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, created INTEGER NOT NULL, priority INTEGER NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS report_expiry ON reports(created);');
  }
  function prune(now=Date.now()) {
    if(db)db.prepare('DELETE FROM reports WHERE created < ?').run(now-TTL);
    else for(const [key,record] of mem)if(record.created<now-TTL)mem.delete(key);
  }
  return {
    mode:db?'file':'memory',
    check(){return true;},
    prune,
    add(record) {
      prune();
      const count=db?db.prepare('SELECT count(*) AS n FROM reports').get().n:mem.size;
      if(count>=LIMIT)return false;
      // Reserve space for abuse reports and the most urgent reports.
      const lower=priority(record);
      if(lower>0) {
        const used=db?db.prepare('SELECT count(*) AS n FROM reports WHERE priority >= ?').get(lower).n:[...mem.values()].filter(r=>priority(r)>=lower).length;
        if(used>=(lower===2?100:400))return false;
      }
      if(db)db.prepare('INSERT INTO reports(id,created,priority,data) VALUES (?,?,?,?)').run(record.id,record.created,priority(record),JSON.stringify(record));
      else mem.set(record.id,record);
      return true;
    },
    get(key) {prune();return db?JSON.parse(db.prepare('SELECT data FROM reports WHERE id=?').get(key)?.data||'null'):structuredClone(mem.get(key)||null);},
    list() {
      prune();
      const rows=db?db.prepare('SELECT data FROM reports ORDER BY priority ASC, created DESC LIMIT 500').all().map(r=>JSON.parse(r.data)):[...mem.values()];
      return rows.sort((a,b)=>priority(a)-priority(b)||b.created-a.created);
    },
    update(record) {
      if(db)return Number(db.prepare("UPDATE reports SET data=? WHERE id=? AND json_extract(data,'$.status')='open' AND created >= ?").run(JSON.stringify(record),record.id,Date.now()-TTL).changes)===1;
      else {const current=mem.get(record.id);if(!current||current.status!=='open')return false;mem.set(record.id,structuredClone(record));return true;}
    },
    close(){db?.close();}
  };
}
module.exports={makeStore,TTL,LIMIT};
