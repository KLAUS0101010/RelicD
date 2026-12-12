export async function handlePayment(update, deposits, api) {
 const p=update.pre_checkout_query;
 if(p){
  let ok=false;
  try { ok=await deposits.precheckout(p); } catch { console.error('Precheckout validation failed'); }
  await api('answerPreCheckoutQuery',{pre_checkout_query_id:p.id,ok,...(!ok?{error_message:'Order unavailable or amount mismatch'}:{})});
  return true;
 }
 const payment=update.message?.successful_payment;
 if(payment){
  const result=await deposits.paid(payment,update.message.from?.id);
  if(!result.ok) console.error('Stars payment requires manual reconciliation:',result.reason,update.update_id);
  return true;
 }
 return false;
}
