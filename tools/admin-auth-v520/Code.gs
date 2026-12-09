// V519: independent, allowlisted Apps Script web app. No production data access.
function requireAdmin_() {
  var allowed = (PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '').split(',').map(function(x){return x.trim().toLowerCase();}).filter(Boolean);
  var email = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email || allowed.indexOf(email) === -1) throw new Error('未授權或無法確認 Google 帳號');
  return email;
}
function doGet() {
  try { requireAdmin_(); return HtmlService.createHtmlOutputFromFile('Index').setTitle('MaoDo 管理中心 V520').addMetaTag('viewport','width=device-width, initial-scale=1'); }
  catch(e) { return HtmlService.createHtmlOutput('無法確認管理員權限，請檢查 Google 帳號及部署設定。'); }
}
function checkAdmin() { requireAdmin_(); return {ok:true,version:'520'}; }

// V520 production read-only pilot. No write endpoints.
function listTestOrders(){
 requireAdmin_();
 const id=PropertiesService.getScriptProperties().getProperty('PROD_ORDER_SHEET_ID');
 if(!id||id===PropertiesService.getScriptProperties().getProperty('TEST_ORDER_SHEET_ID'))throw Error('請設定正式接單試算表 ID');
 const b=SpreadsheetApp.openById(id),d=b.getSheetByName('訂單明細');
 const heads=b.getSheets().filter(s=>s.getName()==='訂單總表'||/^歷史\(\d+\/\d{2}-\d{2}\)$/.test(s.getName()));
 if(!b.getSheetByName('訂單總表')||!d)throw Error('正式訂單分頁不存在');
 const read=(s,header)=>{const n=header.split('|').length;if(s.getRange(1,1,1,n).getDisplayValues()[0].join('|')!==header)throw Error('欄位不符：'+s.getName());return s.getLastRow()>1?s.getRange(2,1,s.getLastRow()-1,n).getValues():[]};
 const map=new Map();
 for(const r of read(d,'訂單編號|商品編號|品牌|商品名稱|規格|數量|單價|小計')){if(!r[0])continue;const k=String(r[0]);if(!map.has(k))map.set(k,[]);map.get(k).push({name:String(r[3]),spec:String(r[4]),qty:Number(r[5]),price:Number(r[6])});}
 const out=[],seen=new Set();
 for(const s of heads)for(const r of read(s,'訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要')){
 if(!r[1])continue;const k=String(r[1]),m=/^MD(\d{4})(\d{2})\d{2}-\d+$/.exec(k);if(!m||seen.has(k))throw Error('單號異常，請重新同步');seen.add(k);
 const items=map.get(k)||[];if(items.reduce((a,x)=>a+x.qty,0)!==Number(r[4])||Math.abs(items.reduce((a,x)=>a+x.qty*x.price,0)-Number(r[5]))>0.005)throw Error('訂單明細不一致，請重新同步');
 out.push({id:k,date:r[2] instanceof Date?Utilities.formatDate(r[2],'Asia/Taipei','yyyy/MM/dd HH:mm:ss'):String(r[2]),month:m[1]+'-'+m[2],lineName:String(r[3]),status:String(r[0]),items,subtotal:Number(r[5]),shipping:String(r[6]),grandTotal:String(r[7]),payment:String(r[8])});
 }return out.sort((a,b)=>b.id.localeCompare(a.id));
}
