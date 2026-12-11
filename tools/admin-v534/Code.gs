// MaoDo V4.0 order service. Set Script Properties before deployment.
function publicOrderGet_(){return ContentService.createTextOutput(JSON.stringify({service:'MaoDo orders',version:456})).setMimeType(ContentService.MimeType.JSON)}
function publicOrderPost_(e){let result;try{result=createOrder_(JSON.parse(e.postData.contents));}catch(err){result={ok:false,message:err.publicMessage||'暫時無法送單，請保留購物車並重試。'};}return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON)}
function reject_(message){const e=new Error(message);e.publicMessage=message;throw e}
function createOrder_(p){
 assertTest_();
 if(PropertiesService.getScriptProperties().getProperty('V530_TEST_ONLY')!=='yes')throw Error('僅限隔離測試');
 if(!p||typeof p.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(p.requestId)||!Array.isArray(p.items)||p.items.length<1||p.items.length>100)reject_('訂單格式不正確');
 const nickname=typeof p.nickname==='string'?p.nickname.trim():'';
 if(!nickname)reject_('請填寫 LINE 暱稱');
 if(nickname.length>80)reject_('LINE 暱稱最多80字');
 const items=p.items.map(x=>{if(!x||typeof x.key!=='string'||x.key.length>1000||!Number.isInteger(x.qty)||x.qty<1||x.qty>999||typeof x.price!=='number'||!Number.isFinite(x.price)||x.price<0)reject_('商品資料不正確');return {key:x.key,qty:x.qty,price:x.price}});
 if(new Set(items.map(x=>x.key)).size!==items.length)reject_('商品重複');
 const digest=Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify([nickname,items])));
 const props=PropertiesService.getScriptProperties(),orderId=props.getProperty('ORDER_SHEET_ID'),productId=props.getProperty('PRODUCT_SHEET_ID');
 if(!orderId||!productId||orderId===productId)throw Error('Configuration');
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
 const book=SpreadsheetApp.openById(orderId),head=book.getSheetByName('訂單總表'),detail=book.getSheetByName('訂單明細');
 if(head.getRange(1,1,1,12).getDisplayValues()[0].join('|')!=='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要')throw Error('Order schema mismatch');
 const previous=orderHeads_(book).flatMap(s=>orderRows_(s));
 const old=previous.find(r=>r[10]===p.requestId);
 if(old){if(old[11]!==digest)reject_('送單識別碼已使用，請勿修改原請求');return {ok:true,orderNo:old[1],date:old[2] instanceof Date?Utilities.formatDate(old[2],'Asia/Taipei','yyyy/MM/dd HH:mm:ss'):String(old[2]),count:old[4],total:old[5]}}
 const now=new Date(),date=Utilities.formatDate(now,'Asia/Taipei','yyyy/MM/dd HH:mm:ss'),day=Utilities.formatDate(now,'Asia/Taipei','yyyyMMdd');
 const recent=previous.filter(r=>String(r[1]).startsWith('MD'+day+'-')).length;if(recent>=300)reject_('今日網路接單已達上限，請聯繫官方 LINE');
 const rows=SpreadsheetApp.openById(productId).getSheetByName('網站同步').getDataRange().getDisplayValues(),headers=rows.shift();
 const ix={};['商品編號','品牌','商品名稱','規格','上架狀態','群組價格'].forEach(k=>{ix[k]=headers.indexOf(k);if(ix[k]<0)throw Error('Missing column')});
 const map=new Map();rows.forEach(r=>{const id=String(r[ix['商品編號']]||'').trim();if(!id)return;for(const key of ['sku:'+id,JSON.stringify(['品牌','商品名稱','規格'].map(k=>String(r[ix[k]]||'').trim()))]){if(!map.has(key))map.set(key,[]);map.get(key).push(r)}});const resolved=new Set();
 let total=0,count=0;const lines=items.map(x=>{const matches=map.get(x.key)||[];if(matches.length!==1)reject_('商品資料已變更，請重新確認購物車');const r=matches[0],get=k=>String(r[ix[k]]||'').trim();if(resolved.has(get('商品編號')))reject_('商品重複');resolved.add(get('商品編號'));const raw=get('群組價格').replace(/,/g,''),price=Number(raw);if(get('上架狀態')==='隱藏'||!raw||!Number.isFinite(price)||price<0||price!==x.price)reject_('商品價格或庫存狀態已變更，請重新確認購物車');const sub=Math.round(price*x.qty*100)/100;total+=sub;count+=x.qty;return [get('商品編號'),get('品牌'),get('商品名稱'),get('規格'),x.qty,price,sub]});
 const reservation=reservePlan534_(book,lines);total=Math.round(total*100)/100;
 const prefix='MD'+day+'-',max=previous.reduce((n,r)=>String(r[1]).startsWith(prefix)?Math.max(n,Number(String(r[1]).slice(prefix.length))||0):n,0);
 const seq=Math.max(max,Number(props.getProperty('SEQ_'+day))||0)+1;props.setProperty('SEQ_'+day,String(seq));const no=prefix+String(seq).padStart(4,'0');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:typeof x==='object'?x:{stringValue:String(x)}}))});
 const n=head.getLastRow()+1;
 const formula='=IF(G'+n+'="","",F'+n+'+SWITCH(G'+n+',"宅配145",145,"賣貨便運費38",38,"面交免運",0,"滿額免運",0,NA()))';
 // Atomic append across both tabs, using the advanced Google Sheets service.
 Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:head.getSheetId(),rows:[row(['待確認',no,date,nickname,count,total,'',{formulaValue:formula},'','',p.requestId,digest])],fields:'userEnteredValue'}},{appendCells:{sheetId:detail.getSheetId(),rows:lines.map(x=>row([no,...x])),fields:'userEnteredValue'}},stockAppend_(reservation.sheet,reservation.rows.map(x=>[no,...x]))]},orderId);
 return {ok:true,orderNo:no,date,count,total};
 }finally{lock.releaseLock()}
}
function checkSetup_(){const p=PropertiesService.getScriptProperties();const a=SpreadsheetApp.openById(p.getProperty('ORDER_SHEET_ID'));const b=SpreadsheetApp.openById(p.getProperty('PRODUCT_SHEET_ID'));if(!a.getSheetByName('訂單總表')||!a.getSheetByName('訂單明細')||!b.getSheetByName('網站同步'))throw Error('Missing tabs');Sheets.Spreadsheets.get(a.getId(),{fields:'spreadsheetId'});console.log('MaoDo setup OK')}


 // V4.1: archive orphan detail rows before removing them, under the order lock.
function installOrderCleanup_(){
 const id=PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID');
 const book=SpreadsheetApp.openById(id);
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
 let archive=book.getSheetByName('明細刪除備份');
 if(!archive){archive=book.insertSheet('明細刪除備份');archive.appendRow(['備份時間','訂單編號','商品編號','品牌','商品名稱','規格','數量','單價','小計']);archive.setFrozenRows(1)}
 SpreadsheetApp.flush();
 const handlers=['orderCleanupEdit','orderCleanupChange','orderCleanupOpen','orderCleanupTimer'];
 ScriptApp.getProjectTriggers().filter(t=>handlers.includes(t.getHandlerFunction())).forEach(t=>ScriptApp.deleteTrigger(t));
 ScriptApp.newTrigger('orderCleanupEdit').forSpreadsheet(id).onEdit().create();
 ScriptApp.newTrigger('orderCleanupChange').forSpreadsheet(id).onChange().create();
 ScriptApp.newTrigger('orderCleanupOpen').forSpreadsheet(id).onOpen().create();
 ScriptApp.newTrigger('orderCleanupTimer').timeBased().everyMinutes(1).create();
 }finally{lock.releaseLock()}
 console.log('MaoDo cleanup triggers installed');
}
function orderCleanupEdit(e){
 if(!e||!e.range||!isOrderHead_(e.range.getSheet())||e.range.getColumn()>2||e.range.getLastRow()<2)return;
 cleanupOrphanDetails_();
}
function orderCleanupChange(e){
 if(e&&['REMOVE_ROW','INSERT_ROW','OTHER'].includes(e.changeType))cleanupOrphanDetails_();
}
function cleanupOrphanDetails_(){
 assertTest_();
 const id=PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID');
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
 const book=SpreadsheetApp.openById(id),head=book.getSheetByName('訂單總表'),detail=book.getSheetByName('訂單明細'),archive=book.getSheetByName('明細刪除備份');
 if(!head||!detail||!archive)throw Error('Missing cleanup tabs');
 if(head.getRange(1,1,1,12).getDisplayValues()[0].join('|')!=='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要'||detail.getRange(1,1,1,8).getDisplayValues()[0].join('|')!=='訂單編號|商品編號|品牌|商品名稱|規格|數量|單價|小計'||archive.getRange(1,1,1,9).getDisplayValues()[0].join('|')!=='備份時間|訂單編號|商品編號|品牌|商品名稱|規格|數量|單價|小計')throw Error('Cleanup schema mismatch');
 const valid=s=>/^MD\d{8}-\d+$/.test(s);
 const sources=orderHeads_(book);const heads=sources.flatMap(orderRows_);
 // Do not treat a partially cleared or malformed order as a deletion.
 if(heads.some(r=>r.some(v=>v!=='')&&!valid(String(r[1]))))throw Error('Incomplete order row; cleanup skipped');
 const ids=new Set(heads.map(r=>String(r[1])));
 const rows=detail.getLastRow()>1?detail.getRange(2,1,detail.getLastRow()-1,8).getValues():[];
 const orphan=rows.map((r,i)=>({r,i:i+1})).filter(x=>valid(String(x.r[0]))&&!ids.has(String(x.r[0])));
 
 const stamp=Utilities.formatDate(new Date(),'Asia/Taipei','yyyy/MM/dd HH:mm:ss');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:{stringValue:String(x)}}))});
 const requests=[];
 if(PropertiesService.getScriptProperties().getProperty('ORDER_ARCHIVE_ENABLED')==='yes') requests.push(...archiveMoves_(book,sources));
 if(orphan.length)requests.push({appendCells:{sheetId:archive.getSheetId(),rows:orphan.map(x=>row([stamp,...x.r])),fields:'userEnteredValue'}});
 const existing=new Set(rows.map(r=>String(r[0])));
 const archived=archive.getLastRow()>1?archive.getRange(2,1,archive.getLastRow()-1,9).getValues():[];
 const latest=new Map();
 archived.forEach(r=>{const no=String(r[1]);if(!ids.has(no)||existing.has(no))return;const key=String(r[0]);const prev=latest.get(no);if(!prev||prev.key!==key)latest.set(no,{key,lines:[r.slice(1)]});else prev.lines.push(r.slice(1));});
 const restore=[], restoredIds=new Set();
 for(const h of heads){const no=String(h[1]),batch=latest.get(no);if(!batch)continue;const qty=batch.lines.reduce((s,r)=>s+Number(r[5]),0),total=batch.lines.reduce((s,r)=>s+Number(r[7]),0);if(qty!==Number(h[4])||Math.abs(total-Number(h[5]))>0.005)continue;restore.push(...batch.lines);restoredIds.add(no);}
 if(new Set(heads.filter(r=>valid(String(r[1]))).map(r=>String(r[1]))).size!==heads.filter(r=>valid(String(r[1]))).length)throw Error('Duplicate order numbers');
 // Delete contiguous blocks from bottom to top so surviving rows shift upward.
 for(let j=orphan.length-1;j>=0;){let end=orphan[j].i+1,start=orphan[j].i;j--;while(j>=0&&orphan[j].i===start-1){start=orphan[j].i;j--}requests.push({deleteDimension:{range:{sheetId:detail.getSheetId(),dimension:'ROWS',startIndex:start,endIndex:end}}})}
 if(restore.length){
 requests.push({appendCells:{sheetId:detail.getSheetId(),rows:restore.map(row),fields:'userEnteredValue'}});
 const end=rows.length-orphan.length+restore.length+1;
 requests.push({sortRange:{range:{sheetId:detail.getSheetId(),startRowIndex:1,endRowIndex:end,startColumnIndex:0,endColumnIndex:8},sortSpecs:[{dimensionIndex:0,sortOrder:'ASCENDING'}]}});
 }
 // Remove backups only in the same atomic batch as a verified restoration.
 const removeBackup=archived.map((r,i)=>({no:String(r[1]),i:i+1})).filter(x=>restoredIds.has(x.no)).map(x=>x.i);
 for(let j=removeBackup.length-1;j>=0;){let end=removeBackup[j]+1,start=removeBackup[j];j--;while(j>=0&&removeBackup[j]===start-1){start=removeBackup[j];j--}requests.push({deleteDimension:{range:{sheetId:archive.getSheetId(),dimension:'ROWS',startIndex:start,endIndex:end}}})}
 if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},id);
 PropertiesService.getScriptProperties().setProperty('ORDER_SYNC_LAST',stamp);
 }finally{lock.releaseLock()}
}

function onOpen(){SpreadsheetApp.getUi().createMenu('MaoDo 訂單管理').addItem('立即同步訂單及歸檔','syncOrdersNow').addItem('檢查訂單資料一致性','checkOrderConsistency').addItem('查看最後同步時間','showOrderSyncTime').addToUi()}
function orderCleanupOpen(){cleanupOrphanDetails_()}
function orderCleanupTimer(){cleanupOrphanDetails_()}
function syncOrdersNow(){requireAdmin_();cleanupOrphanDetails_();SpreadsheetApp.getActiveSpreadsheet().toast('同步完成，請查看明細','MaoDo')}
function showOrderSyncTime(){requireAdmin_();SpreadsheetApp.getUi().alert('最後成功核對：'+(PropertiesService.getScriptProperties().getProperty('ORDER_SYNC_LAST')||'尚未核對'))}
function checkOrderConsistency(){requireAdmin_();
 const lock=LockService.getScriptLock();lock.waitLock(20000);let msg;
 try{const b=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID')),h=b.getSheetByName('訂單總表'),d=b.getSheetByName('訂單明細');const hs=orderHeads_(b).flatMap(orderRows_),ds=d.getLastRow()>1?d.getRange(2,1,d.getLastRow()-1,8).getValues():[];const map=new Map();ds.forEach(r=>{const k=String(r[0]),v=map.get(k)||[0,0];v[0]+=Number(r[5]);v[1]+=Number(r[7]);map.set(k,v)});const issues=[];hs.filter(r=>r[1]).forEach(r=>{const k=String(r[1]),v=map.get(k);if(!v||v[0]!==Number(r[4])||Math.abs(v[1]-Number(r[5]))>0.005)issues.push(k);map.delete(k)});msg=issues.length||map.size?'需檢查：'+[...issues,...map.keys()].join('、'):'訂單件數與金額核對一致';}finally{lock.releaseLock()}SpreadsheetApp.getUi().alert(msg);
}

 // V4.3: all order headers remain authoritative, including closed periods.
const ORDER_HEADER_='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要';
function isOrderHead_(s){return s.getName()==='訂單總表'||/^歷史\(\d+\/\d{2}-\d{2}\)$/.test(s.getName())}
function orderHeads_(b){return b.getSheets().filter(isOrderHead_)}
function orderRows_(s){if(s.getRange(1,1,1,12).getDisplayValues()[0].join('|')!==ORDER_HEADER_)throw Error('Order schema mismatch: '+s.getName());return s.getLastRow()>1?s.getRange(2,1,s.getLastRow()-1,12).getValues():[]}
function periodName_(no){const m=/^MD(\d{4})(\d{2})\d{2}-\d+$/.exec(String(no));if(!m||+m[2]<1||+m[2]>12)throw Error('Invalid order period');const a=Math.floor((+m[2]-1)/2)*2+1;return '歷史('+ (+m[1]-1911)+'/'+String(a).padStart(2,'0')+'-'+String(a+1).padStart(2,'0')+')'}
function enableOrderArchive_(){PropertiesService.getScriptProperties().setProperty('ORDER_ARCHIVE_ENABLED','yes');cleanupOrphanDetails_();console.log('MaoDo archive enabled')}
function archiveMoves_(b,sources){
 const requests=[],moves=[],next=new Map(),destinations=new Map(sources.map(s=>[s.getName(),s]));
 for(const s of sources){orderRows_(s).forEach((r,i)=>{if(!r[1])return;const closed=['已完成','已取消'].includes(r[0]);const target=closed?periodName_(r[1]):'訂單總表';if(target!==s.getName())moves.push({s,r,i:i+1,target})})}
 // New tabs are empty until the atomic move; clone only formatting and headers.
 for(const m of moves){if(destinations.has(m.target))continue;const template=b.getSheetByName('訂單總表');const s=b.insertSheet(m.target);s.getRange(1,1,1,12).setValues([ORDER_HEADER_.split('|')]);s.setFrozenRows(1);s.hideColumns(11,2);for(let j=1;j<=12;j++)s.setColumnWidth(j,template.getColumnWidth(j));template.getRange(1,1,1,12).copyTo(s.getRange(1,1,1,12),SpreadsheetApp.CopyPasteType.PASTE_FORMAT,false);const rules=template.getConditionalFormatRules().map(rule=>rule.copy().setRanges(rule.getRanges().map(r=>s.getRange(r.getA1Notation()))).build());s.setConditionalFormatRules(rules);for(const j of [1,7,9]){const rule=template.getRange(2,j).getDataValidation();if(rule)s.getRange(2,j,s.getMaxRows()-1,1).setDataValidation(rule)}destinations.set(m.target,s)}
 SpreadsheetApp.flush();
 // Copy original cells (including relative formulas and hidden request IDs), then delete source rows.
 for(const m of moves){const d=destinations.get(m.target),id=d.getSheetId(),n=next.has(id)?next.get(id):d.getLastRow();if(n>=d.getMaxRows())d.insertRowsAfter(d.getMaxRows(),100);next.set(id,n+1);requests.push({copyPaste:{source:{sheetId:m.s.getSheetId(),startRowIndex:m.i,endRowIndex:m.i+1,startColumnIndex:0,endColumnIndex:12},destination:{sheetId:id,startRowIndex:n,endRowIndex:n+1,startColumnIndex:0,endColumnIndex:12},pasteType:'PASTE_NORMAL',pasteOrientation:'NORMAL'}})}
 for(const s of sources){const indices=moves.filter(m=>m.s===s).map(m=>m.i).sort((a,b)=>b-a);for(const i of indices)requests.push({deleteDimension:{range:{sheetId:s.getSheetId(),dimension:'ROWS',startIndex:i,endIndex:i+1}}})}
 return requests;
}

// V519: independent, allowlisted Apps Script web app. No production data access.
function requireAdmin_() {
 assertTest_();
 if(PropertiesService.getScriptProperties().getProperty('V530_TEST_ONLY')!=='yes')throw Error('僅限隔離測試');
  var allowed = (PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '').split(',').map(function(x){return x.trim().toLowerCase();}).filter(Boolean);
  var email = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email || allowed.indexOf(email) === -1) throw new Error('未授權或無法確認 Google 帳號');
  return email;
}

function checkAdmin() { requireAdmin_(); return {ok:true,version:'530'}; }

// V530 production read-only pilot. No write endpoints.
function listTestOrders(){
 requireAdmin_();
 const id=PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID');
 if(!id)throw Error('請設定正式接單試算表 ID');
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
 const props=PropertiesService.getScriptProperties(),bid=props.getProperty('ORDER_SHEET_ID');
 if(!bid)throw Error('正式資料設定錯誤');
 const b=SpreadsheetApp.openById(bid),s=b.getSheetByName('訂單總表');
 if(!s||s.getRange(1,1,1,12).getDisplayValues()[0].join('|')!=='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要')throw Error('欄位不符');
 const hits=s.getLastRow()>1?s.getRange(2,2,s.getLastRow()-1,1).createTextFinder(id).matchEntireCell(true).findAll():[];
 if(hits.length!==1)throw Error('訂單已歸檔或移動，請重新同步');
 const n=hits[0].getRow(),v=s.getRange(n,1,1,12).getValues()[0];
 if(v[1]!==id||JSON.stringify([v[0],v[6],v[8],v[9],v[5]])!==revision)throw Error('訂單已被修改，請重新同步');
 if(v[0]==='已出貨'&&!['已出貨','已完成'].includes(draft.status))throw Error('已出貨不可直接取消或退回，需另行退貨');if(['已完成','已取消'].includes(v[0]))throw Error('已結案訂單暫不開放編輯');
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

function doGet(e){if(e&&e.parameter&&e.parameter.storeTest==='1'){try{requireAdmin_();assertTest_();return HtmlService.createHtmlOutputFromFile('StorefrontTest').setTitle('MaoDo V535.9.1 測試商城')}catch(err){return HtmlService.createHtmlOutput('未授權')}}if(e&&e.parameter&&e.parameter.catalogTest==='1'){try{requireAdmin_();assertTest_();return HtmlService.createHtmlOutputFromFile('CatalogTest').setTitle('MaoDo 商品連動測試')}catch(err){return HtmlService.createHtmlOutput('未授權')}}if(e&&e.parameter&&e.parameter.admin==='1'){try{requireAdmin_();return HtmlService.createHtmlOutputFromFile('Index').setTitle('MaoDo V535.9.1 管理中心')}catch(e){return HtmlService.createHtmlOutput('未授權')}}return publicOrderGet_()}
function doPost(e){return publicOrderPost_(e)}
function productBook_(){const p=PropertiesService.getScriptProperties(),id=p.getProperty('PRODUCT_SHEET_ID');if(!id||id===p.getProperty('ORDER_SHEET_ID'))throw Error('商品表設定錯誤');return SpreadsheetApp.openById(id)}
const PRODUCT_HEADER_='商品編號|品牌|大分類|商品名稱|上架狀態|規格|群組價格|圖片網址|商品介紹|排序|商品群組|選項名稱';
function productTabs_(b){const s=b.getSheetByName('目錄');if(!s)throw Error('缺少目錄');return [...new Set(s.getRange(1,1,s.getLastRow(),1).getDisplayValues().flat().map(x=>x.trim()).filter(Boolean))].map(n=>b.getSheetByName(n)||b.getSheetByName(n+' ')).filter(s=>s&&s.getRange(1,1,1,12).getDisplayValues()[0].join('|')===PRODUCT_HEADER_)}
function listProductsRaw534_(){requireAdmin_();const b=productBook_(),dir=b.getSheetByName('目錄'),names=[...new Set(dir.getRange(1,1,Math.max(1,dir.getLastRow()),1).getDisplayValues().flat().map(x=>x.trim()).filter(Boolean))],tabs=new Set(b.getSheets().map(s=>s.getName())),valid=names.map(n=>tabs.has(n)?n:tabs.has(n+' ')?n+' ':null).filter(Boolean),out=[];if(!valid.length)return out;const metadata=productMetadata_(b);const ranges=valid.map(n=>"'"+n.replace(/'/g,"''")+"'!A:N"),result=Sheets.Spreadsheets.Values.batchGet(b.getId(),{ranges,valueRenderOption:'FORMATTED_VALUE'});for(let j=0;j<valid.length;j++){const rows=result.valueRanges[j].values||[];if(!rows.length||rows[0].slice(0,12).join('|')!==PRODUCT_HEADER_)throw Error('品牌欄位不符：'+valid[j]);const expiry=rows[0][12]==='有效期限';for(let i=1;i<rows.length;i++){const r=Array.from({length:13},(_,k)=>String(rows[i][k]??''));const m=metadata.get(JSON.stringify([valid[j],r[0]]));if(!r[3]||(m?.deleted&&rows[0][13]!=='新增時間'))continue;out.push({created:String(rows[i][13]||m?.created||''),id:r[0],tab:valid[j],brand:speciesBrand5358_(r[0],r[1],valid[j]),category:r[2],name:r[3],status:r[4],on:r[4]==='上架',spec:r[5],price:r[6],img:r[7],description:r[8],group:r[10],option:r[11],expiry:expiry?r[12]:'',revision:JSON.stringify(r)})}}return out}
function saveProduct(p){requireAdmin_();const lock=LockService.getScriptLock();lock.waitLock(20000);try{const b=productBook_(),s=productTab_(b,p.tab);if(!s)throw Error('品牌分頁不符');const rows=s.getRange(1,1,Math.max(1,s.getLastRow()),13).getDisplayValues();const hits=rows.map((r,i)=>r[0]===p.id&&JSON.stringify(r.slice(0,13))===p.revision?i+1:0).filter(Boolean);if(hits.length!==1)throw Error('商品已變更，請重新整理');const n=hits[0];if(!p.name||!p.category||!['上架','下架','隱藏'].includes(p.status)||!/^\d+(\.\d{1,2})?$/.test(String(p.price)))throw Error('商品欄位不符');const vals=[p.category,p.name,p.status,p.spec,String(p.price),p.img,p.description,p.group,p.option];if(vals.some(x=>typeof x!=='string'||/^\s*=/.test(x)||x.length>10000))throw Error('欄位格式不符');if(p.img&&!/^https:\/\//.test(p.img))throw Error('圖片須為 HTTPS');if(p.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(p.expiry))throw Error('效期格式不符');if(rows[0][12]&&rows[0][12]!=='有效期限')throw Error('M 欄已有其他用途');const cell=x=>({userEnteredValue:{stringValue:x}}),req=(col,v)=>({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:n-1,columnIndex:col},rows:[{values:v}],fields:'userEnteredValue'}});const requests=[req(2,vals.slice(0,4).map(cell).concat([{userEnteredValue:{numberValue:Number(p.price)}}],vals.slice(5,7).map(cell))),req(10,vals.slice(7).map(cell)),req(12,[cell(p.expiry||'')])];if(!rows[0][12])requests.push({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:0,columnIndex:12},rows:[{values:[cell('有效期限')]}],fields:'userEnteredValue'}});Sheets.Spreadsheets.batchUpdate({requests},b.getId());return true}finally{lock.releaseLock()}}

function assertTest_(){const p=PropertiesService.getScriptProperties();if(p.getProperty('V530_TEST_ONLY')!=='yes')throw Error('僅限隔離測試');for(const k of ['ORDER_SHEET_ID','PRODUCT_SHEET_ID']){const id=p.getProperty(k);if(!id)throw Error('缺少測試表設定');const b=SpreadsheetApp.openById(id),s=b.getSheetByName('V530_TEST_ONLY');if(!s||s.getRange('A1').getDisplayValue()!=='V530_TEST_ONLY')throw Error('拒絕非測試試算表')}}
function productBrands(){requireAdmin_();return productTabs_(productBook_()).map(s=>({tab:s.getName(),brand:s.getRange(2,2).getDisplayValue()||s.getName().trim()}))}
function legacyAddProduct_(p){requireAdmin_();const lock=LockService.getScriptLock();lock.waitLock(20000);try{const b=productBook_(),s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');const names=s.getRange(2,4,s.getMaxRows()-1,1).getDisplayValues();let last=0;names.forEach((v,i)=>{if(v[0])last=i+1});const n=last+2;if(n<2)throw Error('缺少公式範本');const a=s.getRange(2,1).getFormula(),j=s.getRange(2,10).getFormula(),brand=s.getRange(2,2).getDisplayValue()||s.getName().trim();if(!/ARRAYFORMULA/i.test(a)||!/ARRAYFORMULA/i.test(j)||!brand)throw Error('缺少自動延伸公式或品牌');if(!p.name||!p.category||!['上架','下架','隱藏'].includes(p.status)||!/^\d+(\.\d{1,2})?$/.test(String(p.price)))throw Error('商品欄位不符');const vals=[brand,p.category,p.name,p.status,p.spec,String(p.price),p.img,p.description,p.group,p.option,p.expiry];if(vals.some(x=>typeof x!=='string'||/^\s*=/.test(x)||x.length>10000))throw Error('欄位格式不符');if(p.img&&!/^https:\/\//.test(p.img))throw Error('圖片網址錯誤');if(p.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(p.expiry))throw Error('效期格式錯誤');if(s.getRange(1,13).getDisplayValue()&&!['有效期限'].includes(s.getRange(1,13).getDisplayValue()))throw Error('M 欄已有用途');if(n>s.getMaxRows())s.insertRowsAfter(s.getMaxRows(),1);s.getRange(Math.max(2,n-1),1,1,13).copyTo(s.getRange(n,1,1,13),SpreadsheetApp.CopyPasteType.PASTE_FORMAT,false);s.getRange(n-1,1,1,13).copyTo(s.getRange(n,1,1,13),SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION,false);s.getRange(n,2,1,8).setValues([[...vals.slice(0,5),Number(p.price),p.img,p.description]]);s.getRange(n,11,1,3).setValues([[p.group,p.option,p.expiry]]);s.getRange(1,13).setValue('有效期限');SpreadsheetApp.flush();const id=s.getRange(n,1).getDisplayValue();if(!id)throw Error('商品已寫入，但編號未產生，請重新整理確認');productMetaSheet_(b).appendRow([s.getName(),id,new Date().toISOString(),'']);return true}finally{lock.releaseLock()}}
function uploadProductImage(data){requireAdmin_();const token=PropertiesService.getScriptProperties().getProperty('MAODO_GITHUB_TOKEN');if(!token)throw Error('尚未設定圖片授權');if(typeof data!=='string'||data.length>5500000)throw Error('圖片過大');const bytes=Utilities.base64Decode(data);if(bytes.length<12||bytes.length>4000000||(bytes[0]&255)!==255||(bytes[1]&255)!==216||(bytes[2]&255)!==255)throw Error('僅接受 JPEG');const path='images/test-v530/'+Utilities.getUuid()+'.jpg';const res=UrlFetchApp.fetch('https://api.github.com/repos/Harrison-Chang/MaoDo/contents/'+path,{method:'put',contentType:'application/json',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},payload:JSON.stringify({message:'V530 test image',content:data,branch:'main'}),muteHttpExceptions:true});if(res.getResponseCode()!==201)throw Error('圖片上傳失敗 HTTP '+res.getResponseCode());return 'https://raw.githubusercontent.com/Harrison-Chang/MaoDo/main/'+path}
function setupTest(){requireAdmin_();const b=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID'));const rule=SpreadsheetApp.newDataValidation().requireValueInList(STATES_,true).setAllowInvalid(false).build();for(const s of orderHeads_(b))s.getRange(2,1,s.getMaxRows()-1,1).setDataValidation(rule);return true}
function adminSettings(){return {email:requireAdmin_(),version:'530.8',archive:PropertiesService.getScriptProperties().getProperty('ORDER_ARCHIVE_ENABLED')==='yes'}}
function archiveNow(){requireAdmin_();cleanupOrphanDetails_();return true}

function cleanName_(v){v=String(v||'').trim();if(!v||v.length>70||/[\[\]:*?\/\\]/.test(v)||/^\s*[=+@-]/.test(v))throw Error('名稱格式不符');return v}
function catalogMeta(){requireAdmin_();return catalogMetaFast_(productBook_())}
function catalogMetaFast_(b){const dir=b.getSheetByName('目錄'),rows=dir.getRange(1,1,Math.max(1,dir.getLastRow()),3).getDisplayValues(),tabs=new Set(b.getSheets().map(s=>s.getName())),names=[...new Set(rows.map(r=>r[0].trim()).filter(Boolean))].map(n=>tabs.has(n)?n:tabs.has(n+' ')?n+' ':null).filter(Boolean),cats=new Set(),brands=[];const ranges=names.map(n=>"'"+n.replace(/'/g,"''")+"'!A:D");if(ranges.length){const result=Sheets.Spreadsheets.Values.batchGet(b.getId(),{ranges,valueRenderOption:'FORMATTED_VALUE'});result.valueRanges.forEach((v,i)=>{const r=v.values||[];if(r[0]?.[0]!=='商品編號')return;const tab=names[i];brands.push({tab,brand:speciesBrand5358_(r.slice(1).find(x=>x[0])?.[0]||'',PropertiesService.getScriptProperties().getProperty('BRAND_LABEL_'+b.getSheetByName(tab).getSheetId())||r.slice(1).find(x=>x[1])?.[1]||tab.trim(),tab),img:rows.find(x=>x[0].trim()===tab.trim())?.[2]||''});r.slice(1).forEach(x=>{if(x[2])cats.add(x[2])})})}const c=b.getSheetByName('分類管理');const ordered=c?c.getDataRange().getDisplayValues().slice(1).map(r=>r[0]).filter(Boolean):[];return {brands,categories:[...new Set([...ordered,...[...cats].sort()])]}}
function addCategory(name){requireAdmin_();name=cleanName_(name);const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_();if(catalogMetaFast_(b).categories.includes(name))throw Error('分類已存在');let s=b.getSheetByName('分類管理');if(!s){s=b.insertSheet('分類管理');s.getRange('A1').setValue('分類名稱')}s.appendRow([name]);return true}finally{l.releaseLock()}}
function renameCategory(oldName,newName){requireAdmin_();newName=cleanName_(newName);const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),m=catalogMetaFast_(b);if(trashUses_(b,2,oldName))throw Error('請先處理回收桶中使用此分類的商品');if(!m.categories.includes(oldName)||m.categories.includes(newName))throw Error('分類不存在或名稱重複');let s=b.getSheetByName('分類管理');if(!s){s=b.insertSheet('分類管理');s.getRange('A1').setValue('分類名稱')}const req=[];for(const t of productTabs_(b).concat([s])){const col=t===s?0:2;req.push({findReplace:{find:oldName,replacement:newName,matchEntireCell:true,matchCase:true,range:{sheetId:t.getSheetId(),startRowIndex:1,endRowIndex:t.getMaxRows(),startColumnIndex:col,endColumnIndex:col+1}}})}Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());if(!catalogMetaFast_(b).categories.includes(newName))s.appendRow([newName]);return true}finally{l.releaseLock()}}
function addBrand(name,img){requireAdmin_();name=cleanName_(name);img=String(img||'');if(img&&!/^https:\/\//.test(img))throw Error('圖片網址錯誤');const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),dir=b.getSheetByName('目錄');if(b.getSheets().some(s=>s.getName().trim().toLowerCase()===name.toLowerCase())||['分類管理','V530_TEST_ONLY'].includes(name))throw Error('品牌名稱重複或保留');const prefixes=new Set(productTabs_(b).flatMap(s=>[s.getRange('A2').getFormula(),...s.getRange(2,1,Math.max(1,s.getLastRow()-1),1).getDisplayValues().flat()]).flatMap(x=>x.match(/M\d+(?=-)/g)||[]));let k=1;while(prefixes.has('M'+String(k).padStart(2,'0')))k++;const prefix='M'+String(k).padStart(2,'0');const id=Math.max(...b.getSheets().map(s=>s.getSheetId()).filter(x=>x<2000000000),530001)+1;const row=dir.getLastRow();if(row>=dir.getMaxRows())throw Error('目錄空間不足');const cell=x=>({userEnteredValue:{stringValue:x}}),formula=x=>({userEnteredValue:{formulaValue:x}});const put=(sid,r,c,v)=>({updateCells:{start:{sheetId:sid,rowIndex:r,columnIndex:c},rows:[{values:v}],fields:'userEnteredValue'}});Sheets.Spreadsheets.batchUpdate({requests:[{addSheet:{properties:{sheetId:id,title:name,gridProperties:{rowCount:1000,columnCount:25,frozenRowCount:1}}}},put(id,0,0,PRODUCT_HEADER_.split('|').concat(['有效期限']).map(cell)),put(id,1,0,[formula('=ARRAYFORMULA(IF(D2:D="","","'+prefix+'-"&TEXT(ROW(D2:D)-1,"0000")))'),cell(name)]),put(id,1,9,[formula('=ARRAYFORMULA(IF(D2:D="","",ROW(D2:D)-1))')]),{setDataValidation:{range:{sheetId:id,startRowIndex:1,endRowIndex:1000,startColumnIndex:4,endColumnIndex:5},rule:{condition:{type:'ONE_OF_LIST',values:['上架','下架','隱藏'].map(x=>({userEnteredValue:x}))},strict:true,showCustomUi:true}}},put(dir.getSheetId(),row,0,[formula('=HYPERLINK("#gid='+id+'","'+name.replace(/"/g,'""')+'")'),formula('=IF(C'+(row+1)+'="","",IMAGE(C'+(row+1)+'))'),cell(img)])]},b.getId());return true}finally{l.releaseLock()}}
function setBrandImage(tab,img){requireAdmin_();if(!/^https:\/\//.test(img))throw Error('圖片網址錯誤');const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),s=b.getSheetByName('目錄'),rows=s.getRange(1,1,s.getLastRow(),1).getDisplayValues();const hits=rows.map((r,i)=>r[0].trim()===tab.trim()?i+1:0).filter(Boolean);if(hits.length!==1)throw Error('品牌不唯一');let n=hits[0];s.getRange(n,3).setValue(img);s.getRange(n,2).setFormula('=IF(C'+n+'="","",IMAGE(C'+n+'))');return true}finally{l.releaseLock()}}

function productMetaSheet_(b){let s=b.getSheetByName('商品管理紀錄');if(!s){s=b.insertSheet('商品管理紀錄');s.appendRow(['品牌分頁','商品編號','新增時間','刪除時間'])}if(s.getRange(1,1,1,4).getDisplayValues()[0].join('|')!=='品牌分頁|商品編號|新增時間|刪除時間')throw Error('商品管理紀錄格式不符');return s}
function productMetadata_(b){const s=b.getSheetByName('商品管理紀錄'),m=new Map();if(!s)return m;for(const r of s.getDataRange().getValues().slice(1)){const k=JSON.stringify([String(r[0]),String(r[1])]),old=m.get(k)||{};m.set(k,{created:r[2]?new Date(r[2]).toISOString():old.created||'',deleted:!!r[3]||!!old.deleted})}return m}
function legacyDeleteProduct_(p){requireAdmin_();const lock=LockService.getScriptLock();lock.waitLock(20000);try{const b=productBook_(),s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');const rows=s.getRange(1,1,s.getLastRow(),13).getDisplayValues(),hits=rows.map((r,i)=>i>0&&r[0]===p.id&&JSON.stringify(r)===p.revision?i+1:0).filter(Boolean);if(hits.length!==1)throw Error('商品已變更，請重新整理');const meta=productMetaSheet_(b),n=hits[0],cell=x=>({userEnteredValue:{stringValue:x}});Sheets.Spreadsheets.batchUpdate({requests:[{updateCells:{start:{sheetId:s.getSheetId(),rowIndex:n-1,columnIndex:4},rows:[{values:[cell('隱藏')]}],fields:'userEnteredValue'}},{appendCells:{sheetId:meta.getSheetId(),rows:[{values:[cell(p.tab),cell(p.id),cell(''),cell(new Date().toISOString())]}],fields:'userEnteredValue'}}]},b.getId());return true}finally{lock.releaseLock()}}

function catalogTestProducts(){requireAdmin_();assertTest_();return stockCatalog533().products.filter(p=>p.status==='上架'||p.link).map(p=>({...p,id:p.sku}))}

function productLock_(fn){requireAdmin_();assertTest_();const l=LockService.getScriptLock();l.waitLock(20000);try{return fn(productBook_())}finally{l.releaseLock()}}
function valueCell_(v){return {userEnteredValue:typeof v==='number'?{numberValue:v}:{stringValue:String(v??'')}}}
function writeRows_(s,r,c,rows){return {updateCells:{start:{sheetId:s.getSheetId(),rowIndex:r,columnIndex:c},rows:rows.map(v=>({values:v.map(valueCell_)})),fields:'userEnteredValue'}}}
function bin_(b){let s=b.getSheetByName('商品回收桶');if(!s){s=b.insertSheet('商品回收桶');s.appendRow(['回收識別碼','品牌分頁','刪除時間','商品資料'])}return s}
function fixed_(b,s){const h=s.getMaxColumns()>=14?s.getRange(1,14).getDisplayValue():'';if(h==='新增時間')return;if(h)throw Error('N 欄已有用途');const n=Math.max(2,s.getLastRow()),width=Math.min(13,s.getMaxColumns()),raw=s.getRange(2,1,n-1,width).getValues(),disp=s.getRange(2,1,n-1,width).getDisplayValues().map(r=>r.concat(Array(13-width).fill(''))),meta=productMetadata_(b),trash=bin_(b),req=[],ids=new Set();const a=s.getRange('A2').getFormula(),j=s.getRange('J2').getFormula();if(!/ARRAYFORMULA/i.test(a)||!/ARRAYFORMULA/i.test(j))throw Error('缺少原始公式');const prefix=(a.match(/M\d+(?=-)/)||[])[0];if(!prefix)throw Error('無法辨識品牌編號');let max=0;const rows=disp.map((d,i)=>{if(!d[3])return Array(14).fill('');if(!d[0]||ids.has(d[0]))throw Error('商品編號缺失或重複');ids.add(d[0]);max=Math.max(max,Number(d[0].split('-').pop())||0);const m=meta.get(JSON.stringify([s.getName(),d[0]]));const v=[...d,m?.created||''];v[6]=raw[i][6];v[9]=raw[i][9];if(m?.deleted){req.push({appendCells:{sheetId:trash.getSheetId(),rows:[{values:[Utilities.getUuid(),s.getName(),new Date().toISOString(),JSON.stringify(v)].map(valueCell_)}],fields:'userEnteredValue'}});return Array(14).fill('')}return v});const props=PropertiesService.getScriptProperties(),key='SKU_FIXED_'+s.getSheetId();props.setProperty(key,JSON.stringify({prefix,next:Math.max(max+1,JSON.parse(props.getProperty(key)||'{}').next||1)}));req.unshift({updateCells:{range:{sheetId:s.getSheetId(),startRowIndex:1,endRowIndex:s.getMaxRows(),startColumnIndex:0,endColumnIndex:1},fields:'userEnteredValue'}},{updateCells:{range:{sheetId:s.getSheetId(),startRowIndex:1,endRowIndex:s.getMaxRows(),startColumnIndex:9,endColumnIndex:10},fields:'userEnteredValue'}},writeRows_(s,1,0,rows),writeRows_(s,0,12,[['有效期限','新增時間']]));if(s.getMaxColumns()<14)req.unshift({appendDimension:{sheetId:s.getSheetId(),dimension:'COLUMNS',length:14-s.getMaxColumns()}});Sheets.Spreadsheets.batchUpdate({requests:req},b.getId())}
function migrateProducts(){return productLock_(b=>{for(const s of productTabs_(b)){try{fixed_(b,s)}catch(e){throw Error('初始化失敗：'+s.getName()+'；'+e.message)}}return true})}
function fixedRow_(s){const rows=s.getRange(2,4,Math.max(1,s.getLastRow()-1),1).getDisplayValues();const i=rows.findIndex(r=>!r[0]);return i>=0?i+2:rows.length+2}
function addProduct(p){return productLock_(b=>{const s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');fixed_(b,s);if(!p.name||!p.category||!['上架','下架','隱藏'].includes(p.status)||!/^\d+(\.\d{1,2})?$/.test(String(p.price)))throw Error('商品欄位不符');if(p.img&&!/^https:\/\//.test(p.img))throw Error('圖片網址錯誤');if(p.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(p.expiry))throw Error('效期格式錯誤');const props=PropertiesService.getScriptProperties(),key='SKU_FIXED_'+s.getSheetId(),seq=JSON.parse(props.getProperty(key)||'null');if(!seq)throw Error('缺少固定編號序列');const id=seq.prefix+'-'+String(seq.next).padStart(4,'0'),order=seq.next++;props.setProperty(key,JSON.stringify(seq));const n=fixedRow_(s);if(n>s.getMaxRows())s.insertRowsAfter(s.getMaxRows(),1);Sheets.Spreadsheets.batchUpdate({requests:[writeRows_(s,n-1,0,[[id,PropertiesService.getScriptProperties().getProperty('BRAND_LABEL_'+s.getSheetId())||s.getName().trim(),p.category,p.name,p.status,p.spec,Number(p.price),p.img,p.description,order,p.group,p.option,p.expiry,new Date().toISOString()]])]},b.getId());return true})}
function deleteProduct(p){return productLock_(b=>{const st=stockState_(stockBookInternal534_()),link=st.links.find(r=>r[0]===p.id);if(link&&st.m.get(link[1])[2]>0)throw Error('此商品或共用庫存仍有訂單保留，請先處理訂單');const s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');fixed_(b,s);const rows=s.getRange(2,1,Math.max(1,s.getLastRow()-1),14).getDisplayValues(),i=rows.findIndex(r=>r[0]===p.id&&JSON.stringify(r.slice(0,13))===p.revision);if(i<0)throw Error('商品已變更，請重新整理');const v=rows[i];v[6]=s.getRange(i+2,7).getValue();v[9]=s.getRange(i+2,10).getValue();const t=bin_(b);Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:t.getSheetId(),rows:[{values:[Utilities.getUuid(),p.tab,new Date().toISOString(),JSON.stringify(v)].map(valueCell_)}],fields:'userEnteredValue'}},{updateCells:{range:{sheetId:s.getSheetId(),startRowIndex:i+1,endRowIndex:i+2,startColumnIndex:0,endColumnIndex:14},fields:'userEnteredValue'}}]},b.getId());return true})}
function listTrash(){requireAdmin_();assertTest_();const s=productBook_().getSheetByName('商品回收桶');return s?s.getDataRange().getDisplayValues().slice(1).filter(r=>r[0]).map(r=>({key:r[0],tab:r[1],deleted:r[2],product:JSON.parse(r[3])})):[]}
function changeTrash(key,action){return productLock_(b=>{const t=bin_(b),rows=t.getDataRange().getDisplayValues(),i=rows.findIndex((r,j)=>j>0&&r[0]===key);if(action==='clear')throw Error('請使用批次永久刪除');if(i<1)throw Error('回收紀錄不存在');const req=[];if(action==='restore'){const s=productTab_(b,rows[i][1]);if(!s)throw Error('品牌不存在');fixed_(b,s);const v=JSON.parse(rows[i][3]);if(s.getRange(2,1,Math.max(1,s.getLastRow()-1),1).getDisplayValues().flat().includes(v[0]))throw Error('編號重複');const n=fixedRow_(s);if(n>s.getMaxRows())s.insertRowsAfter(s.getMaxRows(),1);req.push(writeRows_(s,n-1,0,[v]))}else if(action!=='purge')throw Error('操作不符');if(action==='purge')purgeStock5347_(JSON.parse(rows[i][3])[0]);req.push({deleteDimension:{range:{sheetId:t.getSheetId(),dimension:'ROWS',startIndex:i,endIndex:i+1}}});Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());return true})}
function productTab_(b,tab){const d=b.getSheetByName('目錄'),s=b.getSheetByName(tab);return s&&d.getRange(1,1,Math.max(1,d.getLastRow()),1).getDisplayValues().some(r=>r[0].trim()===tab.trim())&&s.getRange(1,1,1,12).getDisplayValues()[0].join('|')===PRODUCT_HEADER_?s:null}
function manageCatalogItem(kind,action,key,value){return productLock_(b=>{const m=catalogMetaFast_(b),dir=b.getSheetByName('目錄'),c=b.getSheetByName('分類管理');if(kind==='category'){if(!m.categories.includes(key))throw Error('分類不存在');let names=m.categories.slice(),i=names.indexOf(key);if(action==='delete'){const used=productTabs_(b).some(s=>s.getRange(2,3,Math.max(1,s.getLastRow()-1),1).getDisplayValues().some(r=>r[0]===key));if(used||trashUses_(b,2,key))throw Error('仍有商品或回收桶紀錄使用此分類');names.splice(i,1)}else if(action==='up'||action==='down'){const j=i+(action==='up'?-1:1);if(j<0||j>=names.length)return m;[names[i],names[j]]=[names[j],names[i]]}else throw Error('操作不符');const t=c||b.insertSheet('分類管理');t.getRange(1,1,Math.max(t.getLastRow(),names.length+1),1).setValues([['分類名稱'],...names.map(x=>[x]),...Array.from({length:Math.max(0,t.getLastRow()-names.length-1)},()=>[''])]);}else if(kind==='brand'){const s=productTab_(b,key);if(!s)throw Error('品牌不存在');const rows=dir.getRange(1,1,dir.getLastRow(),3).getDisplayValues(),i=rows.findIndex(r=>r[0].trim()===key.trim());if(i<0)throw Error('目錄不存在');if(action==='delete'){if(s.getRange(2,4,Math.max(1,s.getLastRow()-1),1).getDisplayValues().some(r=>r[0])||trashUses_(b,-1,key))throw Error('仍有商品或回收桶紀錄');throw Error('品牌實體刪除需先確認網站同步公式，暫不開放')}else if(action==='up'||action==='down'){const j=m.brands.findIndex(x=>x.tab===key)+(action==='up'?-1:1);if(j<0||j>=m.brands.length)return m;const k=rows.findIndex(r=>r[0].trim()===m.brands[j].tab.trim());const formula=(t,n)=>({userEnteredValue:{formulaValue:'=HYPERLINK("#gid='+b.getSheetByName(t.tab).getSheetId()+'","'+t.tab.trim().replace(/"/g,'""')+'")'}});const make=(t,n)=>({updateCells:{start:{sheetId:dir.getSheetId(),rowIndex:n,columnIndex:0},rows:[{values:[formula(t,n),{userEnteredValue:{formulaValue:'=IF(C'+(n+1)+'="","",IMAGE(C'+(n+1)+'))'}},valueCell_(t.img)]}],fields:'userEnteredValue'}});Sheets.Spreadsheets.batchUpdate({requests:[make(m.brands[j],i),make(m.brands.find(x=>x.tab===key),k)]},b.getId())}else throw Error('品牌更名涉及網站同步公式，暫不開放')}else throw Error('類型不符');SpreadsheetApp.flush();return catalogMetaFast_(b)})}
function trashUses_(b,col,key){const t=b.getSheetByName('商品回收桶');return !!t&&t.getDataRange().getDisplayValues().slice(1).some(r=>r[0]&&(col<0?r[1]===key:JSON.parse(r[3])[col]===key))}
function reorderCatalog(kind,previous,next){return productLock_(b=>{
 const m=catalogMetaFast_(b),current=kind==='brand'?m.brands.map(x=>x.tab):kind==='category'?m.categories:null;
 if(!current||!Array.isArray(previous)||!Array.isArray(next)||JSON.stringify(current)!==JSON.stringify(previous)||next.length!==current.length||new Set(next).size!==current.length||next.some(x=>!current.includes(x)))throw Error('清單已變更，請重新整理');
 if(kind==='category'){const t=b.getSheetByName('分類管理')||b.insertSheet('分類管理');const n=Math.max(t.getLastRow(),next.length+1);if(n>t.getMaxRows())t.insertRowsAfter(t.getMaxRows(),n-t.getMaxRows());t.getRange(1,1,n,1).setValues([['分類名稱'],...next.map(x=>[x]),...Array.from({length:n-next.length-1},()=>[''])]);}
 else{const dir=b.getSheetByName('目錄'),rows=dir.getRange(1,1,dir.getLastRow(),3).getDisplayValues(),slots=current.map(k=>rows.findIndex(r=>r[0].trim()===k.trim()));if(slots.some(i=>i<0)||new Set(slots).size!==slots.length)throw Error('品牌目錄異常');const requests=next.map((k,i)=>{const t=m.brands.find(x=>x.tab===k),n=slots[i];return {updateCells:{start:{sheetId:dir.getSheetId(),rowIndex:n,columnIndex:0},rows:[{values:[{userEnteredValue:{formulaValue:'=HYPERLINK("#gid='+b.getSheetByName(k).getSheetId()+'","'+k.trim().replace(/"/g,'""')+'")'}},{userEnteredValue:{formulaValue:'=IF(C'+(n+1)+'="","",IMAGE(C'+(n+1)+'))'}},valueCell_(t.img)]}],fields:'userEnteredValue'}}});if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},b.getId());}
 SpreadsheetApp.flush();return catalogMetaFast_(b);
})}

function setProductStatus(p,status){return productLock_(b=>{if(!['上架','下架','隱藏'].includes(status))throw Error('狀態不符');const s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');const rows=s.getRange(2,1,Math.max(1,s.getLastRow()-1),13).getDisplayValues();const hits=rows.map((r,i)=>r[0]===p.id&&r[3]?i:-1).filter(i=>i>=0);if(hits.length!==1||JSON.stringify(rows[hits[0]])!==p.revision)throw Error('商品已變更，請重新整理');const n=hits[0];s.getRange(n+2,5).setValue(status);SpreadsheetApp.flush();const updated=s.getRange(n+2,1,1,13).getDisplayValues()[0];return {status:updated[4],revision:JSON.stringify(updated)};})}

function batchProductStatus(items){return productLock_(b=>{if(!Array.isArray(items)||!items.length||items.length>1000)throw Error('批次數量不符');const groups=new Map(),seen=new Set(),req=[];for(const p of items){const key=JSON.stringify([p.tab,p.id]);if(seen.has(key)||!['上架','下架','隱藏'].includes(p.status))throw Error('重複商品或狀態錯誤');seen.add(key);if(!groups.has(p.tab))groups.set(p.tab,[]);groups.get(p.tab).push(p)}for(const [tab,ps] of groups){const s=productTab_(b,tab);if(!s)throw Error('品牌不存在');const rows=s.getRange(2,1,Math.max(1,s.getLastRow()-1),13).getDisplayValues();for(const p of ps){const hits=rows.map((r,i)=>r[0]===p.id&&r[3]?i:-1).filter(i=>i>=0);if(hits.length!==1||JSON.stringify(rows[hits[0]])!==p.revision)throw Error(p.id+' 已變更，請重新整理');req.push(writeRows_(s,hits[0]+1,4,[[p.status]]))}}Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());return items.length})}
function batchAddProducts(tab,items){return productLock_(b=>batchAddProductsLocked533_(b,tab,items))}
function validateBatchProduct5359_(product, meta) {
  if (!product || !product.name || !meta.categories.includes(product.category) ||
      !['上架', '下架', '隱藏'].includes(product.status) ||
      !/^\d+(\.\d{1,2})?$/.test(product.price) ||
      !Number.isFinite(Number(product.price)) ||
      [product.name, product.spec, product.category].some(value =>
        typeof value !== 'string' || value.length > 1000 || /^\s*=/.test(value))) {
    throw Error('請確認商品名稱、分類、規格、價格及狀態');
  }
}

function prepareBatchProducts5359_(book, tab, items, meta) {
  const brand = meta.brands.find(entry => entry.tab === tab);
  const sheet = productTab_(book, tab);
  if (!brand || !sheet) throw Error('品牌不存在：' + tab);
  fixed_(book, sheet);
  const props = PropertiesService.getScriptProperties();
  const key = 'SKU_FIXED_' + sheet.getSheetId();
  const sequence = JSON.parse(props.getProperty(key) || 'null');
  if (!sequence) throw Error('缺少固定編號');
  const start = Math.max(2, sheet.getLastRow() + 1);
  const end = start + items.length - 1;
  const createdAt = new Date().toISOString();
  const rows = items.map(item => {
    const n = sequence.next++;
    return [sequence.prefix + '-' + String(n).padStart(4, '0'), brand.brand,
      item.category, item.name, item.status, item.spec, Number(item.price),
      '', '', n, '', '', '', createdAt];
  });
  const requests = [];
  if (end > sheet.getMaxRows()) {
    requests.push({appendDimension: {sheetId: sheet.getSheetId(), dimension: 'ROWS',
      length: end - sheet.getMaxRows()}});
  }
  requests.push(writeRows_(sheet, start - 1, 0, rows));
  return {key, sequence: JSON.stringify(sequence), requests, skus: rows.map(row => row[0])};
}

function writeBatchProducts5359_(book, plans) {
  PropertiesService.getScriptProperties().setProperties(
    Object.fromEntries(plans.map(plan => [plan.key, plan.sequence]))
  );
  Sheets.Spreadsheets.batchUpdate({requests: plans.flatMap(plan => plan.requests)}, book.getId());
}

function batchAddProductsLocked533_(book, tab, items) {
  if (!Array.isArray(items) || !items.length || items.length > 200) throw Error('每批限 1 至 200 項');
  const meta = catalogMetaFast_(book);
  items.forEach(item => validateBatchProduct5359_(item, meta));
  const plan = prepareBatchProducts5359_(book, tab, items, meta);
  writeBatchProducts5359_(book, [plan]);
  return plan.skus;
}

function editBrandLabel(tab,oldName,name,img){return productLock_(b=>{name=cleanName_(name);const s=productTab_(b,tab),m=catalogMetaFast_(b),brand=m.brands.find(x=>x.tab===tab);if(!s||!brand||brand.brand!==oldName)throw Error('品牌已變更，請重新整理');if(m.brands.some(x=>x.tab!==tab&&x.brand.trim().toLowerCase()===name.toLowerCase()))throw Error('品牌名稱已存在');if(img&&!/^https:\/\//.test(img))throw Error('圖片網址錯誤');const dir=b.getSheetByName('目錄'),hits=dir.getRange(1,1,dir.getLastRow(),1).getDisplayValues().map((r,i)=>r[0].trim()===tab.trim()?i:-1).filter(i=>i>=0);if(hits.length!==1)throw Error('品牌目錄不唯一，需先修正重複資料');const rows=s.getRange(2,1,Math.max(1,s.getLastRow()-1),4).getDisplayValues(),req=[];if(name!==oldName){for(let i=0;i<rows.length;i++)if(rows[i][3])req.push(writeRows_(s,i+1,1,[[name]]));const t=b.getSheetByName('商品回收桶');if(t&&t.getLastRow()>1){const rr=t.getDataRange().getDisplayValues();for(let i=1;i<rr.length;i++)if(rr[i][0]&&rr[i][1]===tab){const data=JSON.parse(rr[i][3]);data[1]=name;req.push(writeRows_(t,i,3,[[JSON.stringify(data)]]))}}}if(img!==brand.img)req.push(writeRows_(dir,hits[0],2,[[img]]));if(req.length)Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());PropertiesService.getScriptProperties().setProperty('BRAND_LABEL_'+s.getSheetId(),name);return true})}


const STOCK_HEADERS_={ '庫存主檔':['庫存代碼','現貨','保留','更新版本'], '庫存對應':['商品編號','庫存代碼','換算數量'], '庫存異動':['操作識別碼','時間','庫存代碼','類型','異動前','異動後','原因','管理員'], '庫存待配對':['來源品牌','來源名稱','來源規格','來源數量','處理狀態'] };
function stockBook_(){requireAdmin_();return stockBookInternal534_()}
function stockBookInternal534_(){assertTest_();const p=PropertiesService.getScriptProperties(),id=p.getProperty('STOCK_TEST_SHEET_ID');if(!id||[p.getProperty('PRODUCT_SHEET_ID'),p.getProperty('ORDER_SHEET_ID')].includes(id))throw Error('請設定獨立庫存測試表');const b=SpreadsheetApp.openById(id),s=b.getSheetByName('V532_TEST_ONLY');if(!s||s.getRange('A1').getDisplayValue()!=='V532_TEST_ONLY')throw Error('拒絕非庫存測試表');return b}
function stockLock_(fn){const b=stockBook_(),l=LockService.getScriptLock();l.waitLock(20000);try{return fn(b)}finally{l.releaseLock()}}
function setupStock532(){return stockLock_(b=>{for(const [n,h] of Object.entries(STOCK_HEADERS_)){let s=b.getSheetByName(n);if(!s){s=b.insertSheet(n);s.getRange(1,1,1,h.length).setValues([h]);s.setFrozenRows(1)}else if(s.getRange(1,1,1,h.length).getDisplayValues()[0].join('|')!==h.join('|'))throw Error('欄位不符 '+n)}return true})}
function stockRows_(b,n){const s=b.getSheetByName(n),h=STOCK_HEADERS_[n];if(!s||s.getRange(1,1,1,h.length).getDisplayValues()[0].join('|')!==h.join('|'))throw Error('請先初始化庫存');return s.getLastRow()>1?s.getRange(2,1,s.getLastRow()-1,h.length).getValues():[]}
function stockState_ (b,snapshot){const rows=snapshot?snapshot['庫存主檔']:stockRows_(b,'庫存主檔'),links=snapshot?snapshot['庫存對應']:stockRows_(b,'庫存對應'),m=new Map(),seen=new Set();for(const r of rows){if(!r[0]||m.has(r[0])||!Number.isSafeInteger(r[1])||!Number.isSafeInteger(r[2])||r[2]<0||r[1]<r[2])throw Error('庫存主檔異常');m.set(r[0],r)}for(const r of links){if(!r[0]||seen.has(r[0])||!m.has(r[1])||!Number.isSafeInteger(r[2])||r[2]<1)throw Error('庫存對應異常');seen.add(r[0])}const effects=orderEffects534_();for(const r of rows){const e=effects.get(r[0])||{held:0,shipped:0};r[1]-=e.shipped;r[2]+=e.held;if(r[1]<r[2])throw Error('庫存與訂單不一致：'+r[0])}return {rows,links,m,effects}}
function stockOverview532(){return stockLock_(b=>{const names=Object.keys(STOCK_HEADERS_),ranges=names.map(n=>"'"+n+"'!A:"+String.fromCharCode(64+STOCK_HEADERS_[n].length)),result=Sheets.Spreadsheets.Values.batchGet(b.getId(),{ranges,valueRenderOption:'UNFORMATTED_VALUE'}),snapshot={};names.forEach((n,i)=>{const v=result.valueRanges[i].values||[];if(!v.length||v[0].join('|')!==STOCK_HEADERS_[n].join('|'))throw Error('請先初始化庫存');snapshot[n]=v.slice(1).map(r=>Array.from({length:STOCK_HEADERS_[n].length},(_,j)=>r[j]??''))});const {rows,links,m}=stockState_(b,snapshot);return {stocks:rows.map(r=>({id:r[0],qty:r[1],held:r[2],revision:String(r[3])})),links:links.map(r=>({sku:r[0],id:r[1],factor:r[2],available:Math.floor((m.get(r[1])[1]-m.get(r[1])[2])/r[2])})),pending:snapshot['庫存待配對'].map(r=>r.map(String)),logs:snapshot['庫存異動'].slice(-100).reverse().map(r=>r.map(String))}})}
function stockAppend_(s,rows){return {appendCells:{sheetId:s.getSheetId(),rows:rows.map(r=>({values:r.map(valueCell_)})),fields:'userEnteredValue'}}}
function stockApply532(p){return stockBatch532([p])}
function stockBatch532(items){return stockLock_(b=>{
if(!Array.isArray(items)||!items.length||items.length>200)throw Error('每批限 1 至 200 筆');
const {rows,m,effects}=stockState_(b),ops=new Set(stockRows_(b,'庫存異動').map(r=>r[0])),ids=new Set(),req=[],added=[],logs=[],s=b.getSheetByName('庫存主檔'),log=b.getSheetByName('庫存異動'),now=new Date().toISOString(),actor=Session.getActiveUser().getEmail();
for(const p of items){const id=String(p.id||'').trim(),reason=String(p.reason||'').trim(),op=String(p.op||''),old=m.get(id),n=p.qty;
if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id)||!reason||reason.length>300||!/^[a-f0-9-]{36}$/i.test(op)||ops.has(op)||ids.has(id))throw Error(id+' 欄位錯誤或重複操作');
ops.add(op);ids.add(id);
if(!Number.isSafeInteger(n)||n<0||n>100000000||!['新增','入庫','出庫','盤點'].includes(p.type))throw Error(id+' 數量或類型錯誤');
if((p.type==='新增')===!!old)throw Error(id+' 庫存代碼狀態不符');
if(old&&String(old[3])!==String(p.revision))throw Error(id+' 已變更，請重新整理');
const before=old?old[1]:0,held=old?old[2]:0,after=p.type==='入庫'?before+n:p.type==='出庫'?before-n:n;
if(after<held||after>100000000)throw Error(id+' 不可低於保留量或超出上限');
const effect=effects.get(id)||{held:0,shipped:0};const row=[id,after+effect.shipped,held-effect.held,Utilities.getUuid()];if(old)req.push(writeRows_(s,rows.indexOf(old)+1,0,[row]));else added.push(row);
logs.push([op,now,id,p.type,before,after,reason,actor]);}
const fresh=items.filter(p=>p.sku);if(fresh.length){const products=listProductsRaw534_(),links=stockRows_(b,'庫存對應');for(const p of fresh){if(p.type!=='新增'||p.id!=='SKU-'+p.sku||links.some(r=>r[0]===p.sku)||products.filter(x=>x.id===p.sku).length!==1)throw Error('商品庫存已變更：'+p.sku)}req.push(stockAppend_(b.getSheetByName('庫存對應'),fresh.map(p=>[p.sku,p.id,1])))}if(added.length)req.push(stockAppend_(s,added));req.push(stockAppend_(log,logs));const stop=stopSheet534_(b,true),links=stockRows_(b,'庫存對應');const changes=fresh.filter(p=>p.reason==='停售').map(p=>[p.sku,'停售']);for(const p of items){if(p.reason==='停售'||p.reason==='進貨')for(const r of links.filter(r=>r[1]===String(p.id).trim())){if(p.reason==='停售')changes.push([r[0],'停售']);} }if(changes.length)req.push(stockAppend_(stop,changes));Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());return items.length;
})}
function stockLink532(p){return stockLock_(b=>{const {links,m}=stockState_(b),sku=String(p.sku||''),id=String(p.id||''),factor=Number(p.factor);if(!m.has(id)||!Number.isSafeInteger(factor)||factor<1||factor>100000||links.some(r=>r[0]===sku))throw Error('對應已存在或換算錯誤');if(listProducts().filter(x=>x.id===sku).length!==1)throw Error('商品編號不存在或重複');Sheets.Spreadsheets.batchUpdate({requests:[stockAppend_(b.getSheetByName('庫存對應'),[[sku,id,factor]])]},b.getId());return true})}

function stockCatalog533(){requireAdmin_();assertTest_();const products=listProductsRaw534_(),s=stockOverview532(),links=new Map(s.links.map(x=>[x.sku,x])),counts=new Map(),stops=stopSet534_();for(const p of products)counts.set(p.id,(counts.get(p.id)||0)+1);s.products=products.filter(p=>p.id&&counts.get(p.id)===1).map(p=>({sku:p.id,brand:p.brand,category:p.category,name:p.name,spec:p.spec,status:effective534_(p,links.get(p.id),stops),price:p.price,link:links.get(p.id)||null,manualStop:stops.has(p.id),rawStatus:p.status,tab:p.tab,revision:p.revision}));s.duplicateSku=products.filter(p=>!p.id||counts.get(p.id)>1).length;const active=new Set(products.map(p=>p.id)),archived=new Set(listTrash().map(t=>String(t.product[0]))),inactive=s.links.filter(l=>!active.has(l.sku)&&archived.has(l.sku)),live=s.links.filter(l=>active.has(l.sku)),hidden=new Set(inactive.map(l=>l.id).filter(id=>!live.some(l=>l.id===id)));s.links=s.links.filter(l=>!archived.has(l.sku)||active.has(l.sku));s.stocks=s.stocks.filter(r=>!hidden.has(r.id));return s}
function initializeSku533(p){return stockLock_(b=>{const sku=String(p.sku||''),qty=p.qty,reason=String(p.reason||'').trim(),{m,links}=stockState_(b);if(!Number.isSafeInteger(qty)||qty<0||qty>100000000||!reason||reason.length>300)throw Error('數量或原因錯誤');if(listProducts().filter(x=>x.id===sku).length!==1)throw Error('商品編號不存在或重複');if(links.some(r=>r[0]===sku))throw Error('已建立庫存，請重新整理');const id='SKU-'+sku;if(!/^[a-zA-Z0-9_-]{1,80}$/.test(id)||m.has(id))throw Error('庫存代碼衝突，請使用共用庫存設定');const now=new Date().toISOString();Sheets.Spreadsheets.batchUpdate({requests:[stockAppend_(b.getSheetByName('庫存主檔'),[[id,qty,0,Utilities.getUuid()]]),stockAppend_(b.getSheetByName('庫存對應'),[[sku,id,1]]),stockAppend_(b.getSheetByName('庫存異動'),[[Utilities.getUuid(),now,id,'新增',0,qty,reason,Session.getActiveUser().getEmail()]])]},b.getId());return true})}
function createStockDraft533(tab,p){return productLock_(b=>{const norm=x=>String(x||'').trim().toLowerCase();if(listProducts().some(x=>x.tab===tab&&norm(x.name)===norm(p.name)&&norm(x.spec)===norm(p.spec)))throw Error('相同商品已存在，請使用既有商品');return batchAddProductsLocked533_(b,tab,[{name:p.name,category:p.category,spec:p.spec,price:'0',status:'下架'}])})}

function ledger534_(book,create){let s=book.getSheetByName('V534訂單庫存');if(!s&&create){s=book.insertSheet('V534訂單庫存');s.appendRow(['訂單編號','庫存代碼','基礎數量'])}if(s&&s.getRange(1,1,1,3).getDisplayValues()[0].join('|')!=='訂單編號|庫存代碼|基礎數量')throw Error('訂單庫存欄位不符');return s}
function orderEffects534_(){const book=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID')),s=ledger534_(book,false),m=new Map();if(!s||s.getLastRow()<2)return m;const states=new Map(orderHeads_(book).flatMap(x=>orderRows_(x)).map(r=>[r[1],r[0]]));for(const [no,id,n] of s.getRange(2,1,s.getLastRow()-1,3).getValues()){const state=states.get(no);if(!state||!Number.isSafeInteger(n)||n<1)throw Error('訂單庫存紀錄不一致');if(state==='已取消')continue;const e=m.get(id)||{held:0,shipped:0};if(['已出貨','已完成'].includes(state))e.shipped+=n;else e.held+=n;m.set(id,e)}return m}
function reservePlan534_(book, lines) {
  const {m, links} = stockState_(stockBookInternal534_());
  const bySku = new Map(links.map(link => [link[0], link]));
  const stops = stopSet534_();
  const need = new Map();
  for (const [sku, , name, , qty] of lines) {
    if (stops.has(sku)) reject_('商品已停售：' + name);
    const link = bySku.get(sku);
    if (!link) reject_('商品尚未盤點，暫不可購買：' + name);
    const [, id, factor] = link;
    const required = (need.get(id) || 0) + qty * factor;
    const [, onHand, held] = m.get(id);
    if (!Number.isSafeInteger(required) || required > onHand - held) {
      reject_('可售庫存不足（含共用庫存）：' + name + '，請調整購物車');
    }
    need.set(id, required);
  }
  return {sheet: ledger534_(book, true), rows: [...need]};
}
function testStore534(){requireAdmin_();assertTest_();const s=stockCatalog533();return s.products.map(p=>({...p,available:p.link?p.link.available:0,display:p.status==='隱藏'?'隱藏':p.manualStop?'停止販售':p.link&&p.link.available===0?'完售':p.status==='上架'&&p.link?'正常販售':'停止販售'}))}
function submitTestOrder534(p){requireAdmin_();assertTest_();return createOrder_(p)}

function submitTestOrder5359(p) {
  requireAdmin_();
  assertTest_();
  try {
    return createOrder_(p);
  } catch (error) {
    if (!error.publicMessage) throw error;
    return {ok: false, message: error.publicMessage};
  }
}

function stopSheet534_(b,create){let s=b.getSheetByName('庫存販售控制');if(!s&&create){s=b.insertSheet('庫存販售控制');s.appendRow(['商品編號','控制狀態'])}return s}
function stopSet534_(){const s=stopSheet534_(stockBookInternal534_(),false),m=new Map();if(s&&s.getLastRow()>1)for(const r of s.getRange(2,1,s.getLastRow()-1,2).getValues())m.set(r[0],r[1]);return new Set([...m].filter(r=>r[1]==='停售').map(r=>r[0]))}
function effective534_(p,link,stops){if(p.status==='隱藏')return '隱藏';if(stops.has(p.id))return '下架';return link?(link.available>0?'上架':'下架'):p.status}
function listProducts(){const products=listProductsRaw534_(),b=stockBook_();if(!b.getSheetByName('庫存主檔'))return products;const {m,links}=stockState_(b),map=new Map(links.map(r=>[r[0],{available:Math.floor((m.get(r[1])[1]-m.get(r[1])[2])/r[2])}])),stops=stopSet534_();return products.map(p=>{const status=effective534_(p,map.get(p.id),stops);return {...p,status,on:status==='上架'}})}
function resumeStock534(sku){return stockLock_(b=>{if(!stockRows_(b,'庫存對應').some(r=>r[0]===sku))throw Error('商品尚未盤點');const s=stopSheet534_(b,true);Sheets.Spreadsheets.batchUpdate({requests:[stockAppend_(s,[[sku,'恢復']])]},b.getId());return true})}

function inventoryVersion5359(){requireAdmin_();assertTest_();return 'V535.9'}
function inventoryVersion53591(){requireAdmin_();assertTest_();return 'V535.9.1'}
function storefrontTestUrl53591() {
  requireAdmin_();
  assertTest_();
  const url = ScriptApp.getService().getUrl();
  if (!url) throw Error('請先部署 Apps Script 測試網頁');
  return url + '?storeTest=1';
}
function stockCatalog5344(){return stockCatalog533()}
function listProducts5344(){return listProducts()}

function purgeStock5347_(sku){const b=stockBookInternal534_(),st=stockState_(b),link=st.links.find(r=>r[0]===sku);if(!link)return;if(st.m.get(link[1])[2]>0)throw Error('仍有訂單保留');const s=b.getSheetByName('庫存對應'),i=st.links.findIndex(r=>r[0]===sku);s.deleteRow(i+2);}
function batchTrash5347(keys,action){requireAdmin_();assertTest_();if(!Array.isArray(keys)||!keys.length||!['restore','purge'].includes(action))throw Error('操作不符');const results=[];for(const key of [...new Set(keys)]){try{changeTrash(key,action);results.push({key,ok:true})}catch(e){results.push({key,ok:false,error:e.message})}}const failed=results.filter(r=>!r.ok);if(failed.length)throw Error('部分操作未完成：'+failed.map(r=>r.error).join('；')+'，請重新整理確認');return results}

function storefrontSnapshot53591() {
  requireAdmin_();
  assertTest_();
  const catalog = stockCatalog533();
  const raw = new Map(listProductsRaw534_().map(product => [product.id, product]));
  const stock = new Map(catalog.stocks.map(row => [row.id, row.qty - row.held]));
  const products = catalog.products.filter(product => product.status !== '隱藏').map(product => {
    const row = raw.get(product.sku);
    const price = String(product.price).replace(/,/g, '');
    const link = product.link;
    return {
      id: product.sku, brand: product.brand, category: product.category,
      name: product.name, spec: product.spec,
      price: price && Number.isFinite(Number(price)) ? Number(price) : null,
      image: row.img, description: row.description, group: row.group, option: row.option,
      order: Number(row.revision ? JSON.parse(row.revision)[9] : 0) || 0,
      available: link ? link.available : 0,
      stockId: link ? link.id : null,
      stockFactor: link ? link.factor : null,
      stockAvailable: link ? stock.get(link.id) : 0,
      status: product.status === '上架' && link && link.available > 0 ? '上架' : '下架'
    };
  });
  return {version: inventoryVersion53591(), products};
}

function storefrontSnapshot5359() {
  const snapshot = storefrontSnapshot53591();
  return {...snapshot, version: inventoryVersion5359()};
}

function storefrontSnapshot5348() {
  return storefrontSnapshot5359().products;
}

function batchAddMixed535(items) {
  return productLock_(book => {
    if (!Array.isArray(items) || !items.length || items.length > 200) throw Error('每批限 1 至 200 項');
    const meta = catalogMetaFast_(book);
    const tabs = new Set(meta.brands.map(brand => brand.tab));
    const groups = new Map();
    for (const item of items) {
      validateBatchProduct5359_(item, meta);
      if (!tabs.has(item.tab)) throw Error('品牌不存在');
      if (!groups.has(item.tab)) groups.set(item.tab, []);
      groups.get(item.tab).push(item);
    }
    const plans = [...groups].map(([tab, rows]) => prepareBatchProducts5359_(book, tab, rows, meta));
    writeBatchProducts5359_(book, plans);
    return true;
  });
}

function speciesBrand5358_(sku,brand,tab){const dog=/^M(?:03|11)-/.test(String(sku))||/^狗[-－]/.test(String(tab).trim());return dog&&!/^狗[-－]/.test(String(brand))?'狗-'+brand:brand;}
