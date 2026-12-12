import { randomUUID } from 'node:crypto';
const fail = (status, message) => Object.assign(new Error(message), {status, statusCode:status});
export function matches(order, payment, uid) {
 return !!order && String(order.account_id) === String(uid) && payment.currency === 'XTR' && Number.isSafeInteger(payment.total_amount) && order.amount_xtr === payment.total_amount;
}
export function makeDeposits({transaction, api, min=1, max=1000}) {
 if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min<1 || max<min || max>2147483647) throw Error('Invalid Stars limits');
 return {
 async create(uid, amount) {
  if (!Number.isSafeInteger(amount) || amount<min || amount>max) throw fail(400,'Invalid amount_xtr');
  const id=randomUUID(), payload='xtr:'+id;
  await transaction(async q=>{
   await q('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',uid);
   await q('INSERT INTO deposit_orders(id,account_id,amount_xtr,invoice_payload) VALUES($1,$2,$3,$4)',id,uid,amount,payload);
  });
  const invoice_link=await api('createInvoiceLink',{title:'Digital credits',description:'Separate digital service credits (not MU)',payload,currency:'XTR',prices:[{label:'Credits',amount}]});
  return {id,status:'CREATED',amount_xtr:amount,invoice_link};
 },
 async get(uid,id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw fail(404,'Order not found');
  const [order]=await transaction(q=>q('SELECT id,amount_xtr,status,created_at,paid_at FROM deposit_orders WHERE id=$1 AND account_id=$2',id,uid));
  if (!order) throw fail(404,'Order not found');
  return order;
 },
 async precheckout(p) {
  const [order]=await transaction(q=>q('SELECT * FROM deposit_orders WHERE invoice_payload=$1',p.invoice_payload));
  return matches(order,p,p.from?.id) && order.status==='CREATED';
 },
 async paid(p,uid) {
  return transaction(async q=>{
   const [order]=await q('SELECT * FROM deposit_orders WHERE invoice_payload=$1',p.invoice_payload);
   const charge=p.telegram_payment_charge_id;
   if (!matches(order,p,uid) || typeof charge!=='string' || !charge) return {ok:false,reason:'mismatch'};
   if (order.status==='PAID') return order.telegram_charge_id===charge ? {ok:true,duplicate:true} : {ok:false,reason:'different_charge'};
   if(order.status!=='CREATED') return {ok:false,reason:'invalid_status'};
   await q('INSERT INTO ledger_entries(account_id,delta,idempotency_key,reason) VALUES($1,$2,$3,$4)',order.account_id,order.amount_xtr,'xtr:'+charge,'stars_deposit');
   await q("UPDATE deposit_orders SET status='PAID', telegram_charge_id=$2, paid_at=CURRENT_TIMESTAMP WHERE id=$1",order.id,charge);
   return {ok:true,duplicate:false};
  });
 }
 };
}
export function telegramApi(token) {
 return async (method,body)=>{
  const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const data=await response.json();
  if(!response.ok || !data.ok) throw fail(502,'Telegram API failed');
  return data.result;
 };
}
