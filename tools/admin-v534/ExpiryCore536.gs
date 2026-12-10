// V536 isolated FEFO core. Pure planning only; no spreadsheet writes.
function expiryPlan536_(lots,today,qty=0){
 const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
 if(!date(today)||!Number.isSafeInteger(qty)||qty<0)throw Error('日期或數量錯誤');
 const ids=new Set();
 for(const l of lots){if(!l.id||ids.has(l.id)||!Number.isSafeInteger(l.qty)||l.qty<0||(l.expiry!==''&&!date(l.expiry)))throw Error('批次資料異常');ids.add(l.id)}
 const expired=lots.filter(l=>l.expiry&&l.expiry<today),valid=lots.filter(l=>l.expiry&&l.expiry>=today).sort((a,b)=>a.expiry.localeCompare(b.expiry)),unknown=lots.filter(l=>!l.expiry);
 const sum=a=>a.reduce((n,l)=>n+l.qty,0);
 let left=qty;const allocations=[];
 for(const l of valid){const n=Math.min(left,l.qty);if(n)allocations.push({id:l.id,qty:n});left-=n}
 // Unknown expiry is classified separately; allocation policy not yet approved.
 return {expired:sum(expired),valid:sum(valid),unknown:sum(unknown),expiredIds:expired.filter(l=>l.qty).map(l=>l.id),allocations:left?[]:allocations,shortfall:left};
}
function expiryAvailability536_(plan,held,factor=1){
 if(!Number.isSafeInteger(held)||held<0||!Number.isSafeInteger(factor)||factor<1)throw Error('保留量或換算錯誤');
 return {available:Math.floor(Math.max(0,plan.valid-held)/factor),reservationShortfall:Math.max(0,held-plan.valid)};
}
