// V519: independent, allowlisted Apps Script web app. No production data access.
function requireAdmin_() {
  var allowed = (PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '').split(',').map(function(x){return x.trim().toLowerCase();}).filter(Boolean);
  var email = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email || allowed.indexOf(email) === -1) throw new Error('未授權或無法確認 Google 帳號');
  return email;
}
function doGet() {
  try { requireAdmin_(); return HtmlService.createHtmlOutputFromFile('Index').setTitle('MaoDo 管理中心 V519.1').addMetaTag('viewport','width=device-width, initial-scale=1'); }
  catch(e) { return HtmlService.createHtmlOutput('無法確認管理員權限，請檢查 Google 帳號及部署設定。'); }
}
function checkAdmin() { requireAdmin_(); return {ok:true,version:'519.1'}; }
function testSheet_(){var id=PropertiesService.getScriptProperties().getProperty('TEST_ORDER_SHEET_ID');if(!id)throw Error('未設定測試資料庫');var ss=SpreadsheetApp.openById(id);if(ss.getName()!=='MaoDo V519 TEST')throw Error('測試資料庫名稱不符');var sh=ss.getSheetByName('TEST_ORDERS');if(!sh||sh.getRange('A1').getValue()!=='V519_TEST_ONLY')throw Error('測試工作表未初始化');return sh;}
function rows_(){var sh=testSheet_();return sh.getLastRow()<2?[]:sh.getRange(2,1,sh.getLastRow()-1,1).getValues().map(function(r){return JSON.parse(r[0]);});}
function listTestOrders(){requireAdmin_();return rows_().reverse();}
function updateTestStatus(id,status,expected,expectedUpdated){requireAdmin_();if(!/^TEST-/.test(id)||['待確認','待付款','已付款','備貨中','待出貨','已出貨','已完成','已取消'].indexOf(status)<0)throw Error('無效狀態');var lock=LockService.getScriptLock();lock.waitLock(10000);try{var sh=testSheet_(),rows=rows_();var i=rows.findIndex(function(o){return o.id===id});if(i<0||rows[i].status!==expected||(rows[i].updated||'')!==expectedUpdated)throw Error('訂單已變更，請重新整理');rows[i].status=status;rows[i].updated=new Date().toISOString();sh.getRange(i+2,1).setValue(JSON.stringify(rows[i]));SpreadsheetApp.flush();return listTestOrders();}finally{lock.releaseLock();}}
