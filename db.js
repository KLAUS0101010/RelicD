import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
export function openDatabase(path = process.env.DB_PATH || 'data/minsup.db') {
 if(path !== ':memory:') mkdirSync(dirname(resolve(path)), {recursive:true});
 const db = new DatabaseSync(path);
 db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
 db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
 db.exec(readFileSync(new URL('./migrations/002_deposits.sql',import.meta.url),'utf8'));
 let tail=Promise.resolve();
 const transaction = fn => {
  const job=tail.then(async()=>{
   db.exec('BEGIN IMMEDIATE');
   try {
    const result=await fn(async(sql,...args)=>{
     const bindings=[];
     sql=sql.replace(/\$(\d+)/g,(_,n)=>{const a=args[Number(n)-1]; bindings.push(typeof a==='object'&&a!==null?JSON.stringify(a):a);return '?';});
     const stmt=db.prepare(sql); stmt.setReadBigInts(true);
     const rows=stmt.all(...bindings);
     return rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,k==='response'?JSON.parse(v):typeof v==='bigint'?(k==='amount_xtr'?Number(v):String(v)):v])));
    });
    db.exec('COMMIT'); return result;
   } catch(e){db.exec('ROLLBACK');throw e;}
  });
  tail=job.catch(()=>{});return job;
 };
 return {db,transaction,close:async()=>{await tail;db.close();}};
}
