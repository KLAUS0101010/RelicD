import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';
import { makeDeposits } from './deposits.js';
async function fixture(t){
 const d=openDatabase(':memory:'); t.after(()=>d.close());
 const svc=makeDeposits({transaction:d.transaction,api:async()=> 'https://example.invalid/invoice'});
 const order=await svc.create('42',10);
 const payment={currency:'XTR',total_amount:10,invoice_payload:'xtr:'+order.id,telegram_payment_charge_id:'charge'};
 const ledger=()=>d.transaction(q=>q('SELECT * FROM ledger_entries'));
 return {svc,payment,order,ledger};
}
test('successful payment',async t=>{const f=await fixture(t);assert.deepEqual(await f.svc.paid(f.payment,42),{ok:true,duplicate:false});assert.equal((await f.svc.get('42',f.order.id)).status,'PAID');assert.equal((await f.ledger())[0].delta,'10');});
test('duplicate successful payment',async t=>{const f=await fixture(t);await f.svc.paid(f.payment,42);assert.deepEqual(await f.svc.paid(f.payment,42),{ok:true,duplicate:true});assert.equal((await f.ledger()).length,1);});
test('amount mismatch',async t=>{const f=await fixture(t);assert.equal((await f.svc.paid({...f.payment,total_amount:11},42)).ok,false);assert.equal((await f.svc.get('42',f.order.id)).status,'CREATED');assert.equal((await f.ledger()).length,0);});
