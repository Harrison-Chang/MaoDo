// V518: independent, allowlisted Apps Script web app. No production data access.
function requireAdmin_() {
  var allowed = (PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '').split(',').map(function(x){return x.trim().toLowerCase();}).filter(Boolean);
  var email = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email || allowed.indexOf(email) === -1) throw new Error('未授權或無法確認 Google 帳號');
  return email;
}
function doGet() {
  try { requireAdmin_(); return HtmlService.createHtmlOutputFromFile('Index').setTitle('MaoDo 管理中心 V518').addMetaTag('viewport','width=device-width, initial-scale=1'); }
  catch(e) { return HtmlService.createHtmlOutput('無法確認管理員權限，請檢查 Google 帳號及部署設定。'); }
}
function checkAdmin() { requireAdmin_(); return {ok:true,version:518}; }
