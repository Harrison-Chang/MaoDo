// MaoDo V4.0 order service. Set Script Properties before deployment.
function doGet(){return ContentService.createTextOutput(JSON.stringify({service:'MaoDo orders',version:4})).setMimeType(ContentService.MimeType.JSON)}
function doPost(e){let result;try{result=createOrder_(JSON.parse(e.postData.contents));}catch(err){result={ok:false,message:err.publicMessage||'暫時無法送單，請保留購物車並重試。'};}return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON)}
function reject_(message){const e=new Error(message);e.publicMessage=message;throw e}
function createOrder_(p){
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
 const previous=head.getLastRow()>1?head.getRange(2,1,head.getLastRow()-1,12).getValues():[];
 const old=previous.find(r=>r[10]===p.requestId);
 if(old){if(old[11]!==digest)reject_('送單識別碼已使用，請勿修改原請求');return {ok:true,orderNo:old[1],date:String(old[2]),count:old[4],total:old[5]}}
 const now=new Date(),date=Utilities.formatDate(now,'Asia/Taipei','yyyy/MM/dd HH:mm:ss'),day=Utilities.formatDate(now,'Asia/Taipei','yyyyMMdd');
 const recent=previous.filter(r=>String(r[1]).startsWith('MD'+day+'-')).length;if(recent>=300)reject_('今日網路接單已達上限，請聯繫官方 LINE');
 const rows=SpreadsheetApp.openById(productId).getSheetByName('網站同步').getDataRange().getDisplayValues(),headers=rows.shift();
 const ix={};['商品編號','品牌','商品名稱','規格','上架狀態','群組價格'].forEach(k=>{ix[k]=headers.indexOf(k);if(ix[k]<0)throw Error('Missing column')});
 const map=new Map();rows.forEach(r=>{const key=JSON.stringify(['品牌','商品名稱','規格'].map(k=>String(r[ix[k]]||'').trim()));if(!map.has(key))map.set(key,[]);map.get(key).push(r)});
 let total=0,count=0;const lines=items.map(x=>{const matches=map.get(x.key)||[];if(matches.length!==1)reject_('商品資料已變更，請重新確認購物車');const r=matches[0],get=k=>String(r[ix[k]]||'').trim(),raw=get('群組價格').replace(/,/g,''),price=Number(raw);if(get('上架狀態')!=='上架'||!raw||!Number.isFinite(price)||price<0||price!==x.price)reject_('商品價格或庫存狀態已變更，請重新確認購物車');const sub=Math.round(price*x.qty*100)/100;total+=sub;count+=x.qty;return [get('商品編號'),get('品牌'),get('商品名稱'),get('規格'),x.qty,price,sub]});
 total=Math.round(total*100)/100;
 const prefix='MD'+day+'-',max=previous.reduce((n,r)=>String(r[1]).startsWith(prefix)?Math.max(n,Number(String(r[1]).slice(prefix.length))||0):n,0);
 const seq=Math.max(max,Number(props.getProperty('SEQ_'+day))||0)+1;props.setProperty('SEQ_'+day,String(seq));const no=prefix+String(seq).padStart(4,'0');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:typeof x==='object'?x:{stringValue:String(x)}}))});
 const n=head.getLastRow()+1;
 const formula='=IF(G'+n+'="","",F'+n+'+SWITCH(G'+n+',"宅配145",145,"賣貨便運費38",38,"面交免運",0,"滿額免運",0,NA()))';
 // Atomic append across both tabs, using the advanced Google Sheets service.
 Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:head.getSheetId(),rows:[row(['待確認',no,date,nickname,count,total,'',{formulaValue:formula},'','',p.requestId,digest])],fields:'userEnteredValue'}},{appendCells:{sheetId:detail.getSheetId(),rows:lines.map(x=>row([no,...x])),fields:'userEnteredValue'}}]},orderId);
 return {ok:true,orderNo:no,date,count,total};
 }finally{lock.releaseLock()}
}
function checkSetup(){const p=PropertiesService.getScriptProperties();const a=SpreadsheetApp.openById(p.getProperty('ORDER_SHEET_ID'));const b=SpreadsheetApp.openById(p.getProperty('PRODUCT_SHEET_ID'));if(!a.getSheetByName('訂單總表')||!a.getSheetByName('訂單明細')||!b.getSheetByName('網站同步'))throw Error('Missing tabs');Sheets.Spreadsheets.get(a.getId(),{fields:'spreadsheetId'});console.log('MaoDo setup OK')}


 // V4.1: archive orphan detail rows before removing them, under the order lock.
function installOrderCleanup(){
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
 if(!e||!e.range||e.range.getSheet().getName()!=='訂單總表'||e.range.getColumn()>2||e.range.getLastColumn()<2||e.range.getLastRow()<2)return;
 cleanupOrphanDetails_();
}
function orderCleanupChange(e){
 if(e&&['REMOVE_ROW','INSERT_ROW','OTHER'].includes(e.changeType))cleanupOrphanDetails_();
}
function cleanupOrphanDetails_(){
 const id=PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID');
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
 const book=SpreadsheetApp.openById(id),head=book.getSheetByName('訂單總表'),detail=book.getSheetByName('訂單明細'),archive=book.getSheetByName('明細刪除備份');
 if(!head||!detail||!archive)throw Error('Missing cleanup tabs');
 if(head.getRange(1,1,1,12).getDisplayValues()[0].join('|')!=='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要'||detail.getRange(1,1,1,8).getDisplayValues()[0].join('|')!=='訂單編號|商品編號|品牌|商品名稱|規格|數量|單價|小計'||archive.getRange(1,1,1,9).getDisplayValues()[0].join('|')!=='備份時間|訂單編號|商品編號|品牌|商品名稱|規格|數量|單價|小計')throw Error('Cleanup schema mismatch');
 const valid=s=>/^MD\d{8}-\d+$/.test(s);
 const heads=head.getLastRow()>1?head.getRange(2,1,head.getLastRow()-1,12).getValues():[];
 // Do not treat a partially cleared or malformed order as a deletion.
 if(heads.some(r=>r.some(v=>v!=='')&&!valid(String(r[1]))))throw Error('Incomplete order row; cleanup skipped');
 const ids=new Set(heads.map(r=>String(r[1])));
 const rows=detail.getLastRow()>1?detail.getRange(2,1,detail.getLastRow()-1,8).getValues():[];
 const orphan=rows.map((r,i)=>({r,i:i+1})).filter(x=>valid(String(x.r[0]))&&!ids.has(String(x.r[0])));
 
 const stamp=Utilities.formatDate(new Date(),'Asia/Taipei','yyyy/MM/dd HH:mm:ss');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:{stringValue:String(x)}}))});
 const requests=[];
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

function onOpen(){SpreadsheetApp.getUi().createMenu('MaoDo 訂單管理').addItem('立即同步訂單明細','syncOrdersNow').addItem('檢查訂單資料一致性','checkOrderConsistency').addItem('查看最後同步時間','showOrderSyncTime').addToUi()}
function orderCleanupOpen(){cleanupOrphanDetails_()}
function orderCleanupTimer(){cleanupOrphanDetails_()}
function syncOrdersNow(){cleanupOrphanDetails_();SpreadsheetApp.getActiveSpreadsheet().toast('同步完成，請查看明細','MaoDo')}
function showOrderSyncTime(){SpreadsheetApp.getUi().alert('最後成功核對：'+(PropertiesService.getScriptProperties().getProperty('ORDER_SYNC_LAST')||'尚未核對'))}
function checkOrderConsistency(){
 const lock=LockService.getScriptLock();lock.waitLock(20000);let msg;
 try{const b=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID')),h=b.getSheetByName('訂單總表'),d=b.getSheetByName('訂單明細');const hs=h.getLastRow()>1?h.getRange(2,1,h.getLastRow()-1,6).getValues():[],ds=d.getLastRow()>1?d.getRange(2,1,d.getLastRow()-1,8).getValues():[];const map=new Map();ds.forEach(r=>{const k=String(r[0]),v=map.get(k)||[0,0];v[0]+=Number(r[5]);v[1]+=Number(r[7]);map.set(k,v)});const issues=[];hs.filter(r=>r[1]).forEach(r=>{const k=String(r[1]),v=map.get(k);if(!v||v[0]!==Number(r[4])||Math.abs(v[1]-Number(r[5]))>0.005)issues.push(k);map.delete(k)});msg=issues.length||map.size?'需檢查：'+[...issues,...map.keys()].join('、'):'訂單件數與金額核對一致';}finally{lock.releaseLock()}SpreadsheetApp.getUi().alert(msg);
}
