// V519: independent, allowlisted Apps Script web app. No production data access.
function requireAdmin_() {
  var allowed = (PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '').split(',').map(function(x){return x.trim().toLowerCase();}).filter(Boolean);
  var email = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email || allowed.indexOf(email) === -1) throw new Error('未授權或無法確認 Google 帳號');
  return email;
}
function doGet() {
  try { requireAdmin_(); return HtmlService.createHtmlOutputFromFile('Index').setTitle('MaoDo 管理中心 V520.1').addMetaTag('viewport','width=device-width, initial-scale=1'); }
  catch(e) { return HtmlService.createHtmlOutput('無法確認管理員權限，請檢查 Google 帳號及部署設定。'); }
}
function checkAdmin() { requireAdmin_(); return {ok:true,version:'520.1'}; }

// V520.1 production read-only pilot. No write endpoints.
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
 out.push({id:k,date:r[2] instanceof Date?Utilities.formatDate(r[2],'Asia/Taipei','yyyy/MM/dd HH:mm:ss'):String(r[2]),month:m[1]+'-'+m[2],lineName:String(r[3]),status:String(r[0]),items,subtotal:Number(r[5]),shipping:String(r[6]),grandTotal:String(r[7]),payment:String(r[8]),note:String(r[9]),revision:JSON.stringify([r[0],r[6],r[8],r[9],r[5]])});
 }return out.sort((a,b)=>b.id.localeCompare(a.id));
}

const FEES_={'宅配145':145,'賣貨便運費38':38,'面交免運':0,'滿額免運':0};
const PAY_=['賣貨便付全額','已匯款剩100元取貨付款','宅配已匯款全額','未匯款','匯款全額 包裹退100','面交已匯款全額','留貨匯款全額'];
const STATES_=['待確認','待付款','已付款','備貨中','待出貨','已出貨','已完成','已取消'];
function saveOrder(id,draft,revision){
 requireAdmin_();
 if(!/^MD\d{8}-\d+$/.test(id)||!draft||!STATES_.includes(draft.status)||!(draft.shipping===''||Object.prototype.hasOwnProperty.call(FEES_,draft.shipping))||!(draft.payment===''||PAY_.includes(draft.payment))||typeof draft.note!=='string'||draft.note.length>1000||/^\s*=/.test(draft.note))throw Error('欄位格式不正確');
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
 const props=PropertiesService.getScriptProperties(),bid=props.getProperty('PROD_ORDER_SHEET_ID');
 if(!bid||bid===props.getProperty('TEST_ORDER_SHEET_ID'))throw Error('正式資料設定錯誤');
 const b=SpreadsheetApp.openById(bid),s=b.getSheetByName('訂單總表');
 if(!s||s.getRange(1,1,1,12).getDisplayValues()[0].join('|')!=='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要')throw Error('欄位不符');
 const hits=s.getLastRow()>1?s.getRange(2,2,s.getLastRow()-1,1).createTextFinder(id).matchEntireCell(true).findAll():[];
 if(hits.length!==1)throw Error('訂單已歸檔或移動，請重新同步');
 const n=hits[0].getRow(),v=s.getRange(n,1,1,12).getValues()[0];
 if(v[1]!==id||JSON.stringify([v[0],v[6],v[8],v[9],v[5]])!==revision)throw Error('訂單已被修改，請重新同步');
 if(['已完成','已取消'].includes(v[0]))throw Error('已結案訂單暫不開放編輯');
 const rule=s.getRange(n,1).getDataValidation();
 if(!rule||rule.getCriteriaType()!==SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST)throw Error('訂單狀態驗證規則不符');
 if(!rule.getCriteriaValues()[0].includes(draft.status))throw Error('試算表尚未開放此狀態');
 const formula=s.getRange(n,8).getFormula();
 if(!formula)throw Error('總金額公式不存在，請先檢查試算表');
 const cell=x=>({userEnteredValue:{stringValue:x}});
 const req=(col,values)=>({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:n-1,columnIndex:col},rows:[{values:values.map(cell)}],fields:'userEnteredValue'}});
 if(s.getRange(n,2).getValue()!==id)throw Error('訂單位置變更，請重新同步');
 Sheets.Spreadsheets.batchUpdate({requests:[req(0,[draft.status]),req(6,[draft.shipping]),req(8,[draft.payment,draft.note])]},bid);
 return {ok:true};
 }finally{lock.releaseLock()}
}
