// MaoDo V4.0 order service. Set Script Properties before deployment.
function doGet(e) {
  let result = {service: 'MaoDo orders', version: 456};
  if (e?.parameter?.stock === '1') {
    try {
      result = publicStockGet_();
    } catch (error) {
      console.error(error.message);
      result = {ok: false, version: PUBLIC_STOCK_VERSION_, message: '庫存資料暫時無法確認'};
    }
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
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
 const previous=orderHeads_(book).flatMap(s=>orderRows_(s));
 const old=previous.find(r=>r[10]===p.requestId);
 if(old){if(old[11]!==digest)reject_('送單識別碼已使用，請勿修改原請求');return {ok:true,orderNo:old[1],date:old[2] instanceof Date?Utilities.formatDate(old[2],'Asia/Taipei','yyyy/MM/dd HH:mm:ss'):String(old[2]),count:old[4],total:old[5]}}
 const now=new Date(),date=Utilities.formatDate(now,'Asia/Taipei','yyyy/MM/dd HH:mm:ss'),day=Utilities.formatDate(now,'Asia/Taipei','yyyyMMdd');
 const recent=previous.filter(r=>String(r[1]).startsWith('MD'+day+'-')).length;if(recent>=300)reject_('今日網路接單已達上限，請聯繫官方 LINE');
 const rows=SpreadsheetApp.openById(productId).getSheetByName('網站同步').getDataRange().getDisplayValues(),headers=rows.shift();
 const ix={};['商品編號','品牌','商品名稱','規格','上架狀態','群組價格'].forEach(k=>{ix[k]=headers.indexOf(k);if(ix[k]<0)throw Error('Missing column')});
 const map=new Map();rows.forEach(r=>{const id=String(r[ix['商品編號']]||'').trim();if(!id)return;for(const key of ['sku:'+id,JSON.stringify(['品牌','商品名稱','規格'].map(k=>String(r[ix[k]]||'').trim()))]){if(!map.has(key))map.set(key,[]);map.get(key).push(r)}});const resolved=new Set();
 let total=0,count=0;const lines=items.map(x=>{const matches=map.get(x.key)||[];if(matches.length!==1)reject_('商品資料已變更，請重新確認購物車');const r=matches[0],get=k=>String(r[ix[k]]||'').trim();if(resolved.has(get('商品編號')))reject_('商品重複');resolved.add(get('商品編號'));const raw=get('群組價格').replace(/,/g,''),price=Number(raw);if(get('上架狀態')!=='上架'||!raw||!Number.isFinite(price)||price<0||price!==x.price)reject_('商品價格或庫存狀態已變更，請重新確認購物車');const sub=Math.round(price*x.qty*100)/100;total+=sub;count+=x.qty;return [get('商品編號'),get('品牌'),get('商品名稱'),get('規格'),x.qty,price,sub]});
 const stock = publicStockSnapshot_(publicStockConfig_(props), book, previous, rows, ix);
 const stockRows = publicStockReservation_(stock, lines);
 total=Math.round(total*100)/100;
 const prefix='MD'+day+'-',max=previous.reduce((n,r)=>String(r[1]).startsWith(prefix)?Math.max(n,Number(String(r[1]).slice(prefix.length))||0):n,0);
 const seq=Math.max(max,Number(props.getProperty('SEQ_'+day))||0)+1;props.setProperty('SEQ_'+day,String(seq));const no=prefix+String(seq).padStart(4,'0');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:typeof x==='object'?x:{stringValue:String(x)}}))});
 const n=head.getLastRow()+1;
 const formula='=IF(G'+n+'="","",F'+n+'+SWITCH(G'+n+',"宅配145",145,"賣貨便運費38",38,"面交免運",0,"滿額免運",0,NA()))';
 // Atomic append across both tabs, using the advanced Google Sheets service.
 Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:head.getSheetId(),rows:[row(['待確認',no,date,nickname,count,total,'',{formulaValue:formula},'','',p.requestId,digest])],fields:'userEnteredValue'}},{appendCells:{sheetId:detail.getSheetId(),rows:lines.map(x=>row([no,...x])),fields:'userEnteredValue'}},
  {appendCells:{sheetId:stock.ledger.getSheetId(),rows:stockRows.map(x=>{
    const reservation=row([no,...x]);
    reservation.values.push({userEnteredValue:{boolValue:false},dataValidation:{condition:{type:'BOOLEAN'},strict:true}});
    return reservation;
  }),fields:'userEnteredValue,dataValidation'}}]},orderId);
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
 if(!e||!e.range||!isOrderHead_(e.range.getSheet())||e.range.getColumn()>2||e.range.getLastRow()<2)return;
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
function syncOrdersNow(){cleanupOrphanDetails_();SpreadsheetApp.getActiveSpreadsheet().toast('同步完成，請查看明細','MaoDo')}
function showOrderSyncTime(){SpreadsheetApp.getUi().alert('最後成功核對：'+(PropertiesService.getScriptProperties().getProperty('ORDER_SYNC_LAST')||'尚未核對'))}
function checkOrderConsistency(){
 const lock=LockService.getScriptLock();lock.waitLock(20000);let msg;
 try{const b=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID')),h=b.getSheetByName('訂單總表'),d=b.getSheetByName('訂單明細');const hs=orderHeads_(b).flatMap(orderRows_),ds=d.getLastRow()>1?d.getRange(2,1,d.getLastRow()-1,8).getValues():[];const map=new Map();ds.forEach(r=>{const k=String(r[0]),v=map.get(k)||[0,0];v[0]+=Number(r[5]);v[1]+=Number(r[7]);map.set(k,v)});const issues=[];hs.filter(r=>r[1]).forEach(r=>{const k=String(r[1]),v=map.get(k);if(!v||v[0]!==Number(r[4])||Math.abs(v[1]-Number(r[5]))>0.005)issues.push(k);map.delete(k)});msg=issues.length||map.size?'需檢查：'+[...issues,...map.keys()].join('、'):'訂單件數與金額核對一致';}finally{lock.releaseLock()}SpreadsheetApp.getUi().alert(msg);
}

 // V4.3: all order headers remain authoritative, including closed periods.
const ORDER_HEADER_='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要';
function isOrderHead_(s){return s.getName()==='訂單總表'||/^歷史\(\d+\/\d{2}-\d{2}\)$/.test(s.getName())}
function orderHeads_(b){return b.getSheets().filter(isOrderHead_)}
function orderRows_(s){if(s.getRange(1,1,1,12).getDisplayValues()[0].join('|')!==ORDER_HEADER_)throw Error('Order schema mismatch: '+s.getName());return s.getLastRow()>1?s.getRange(2,1,s.getLastRow()-1,12).getValues():[]}
function periodName_(no){const m=/^MD(\d{4})(\d{2})\d{2}-\d+$/.exec(String(no));if(!m||+m[2]<1||+m[2]>12)throw Error('Invalid order period');const a=Math.floor((+m[2]-1)/2)*2+1;return '歷史('+ (+m[1]-1911)+'/'+String(a).padStart(2,'0')+'-'+String(a+1).padStart(2,'0')+')'}
function enableOrderArchive(){PropertiesService.getScriptProperties().setProperty('ORDER_ARCHIVE_ENABLED','yes');cleanupOrphanDetails_();console.log('MaoDo archive enabled')}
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

const PUBLIC_STOCK_VERSION_ = 1;
const PUBLIC_STOCK_LEDGER_ = '官網訂單庫存保留';
const PUBLIC_STOCK_LEDGER_HEADERS_ = ['訂單編號', '商品編號', '保留數量', '實庫存已扣帳'];

function publicStockConfig_(props) {
  const sourceId = props.getProperty('PUBLIC_STOCK_SHEET_ID');
  if (!sourceId) throw Error('Public stock configuration missing');
  if ([props.getProperty('ORDER_SHEET_ID'), props.getProperty('PRODUCT_SHEET_ID')].includes(sourceId)) {
    throw Error('Stock source must be separate from the catalogue and order workbooks');
  }
  return {sourceId};
}

function publicStockIdentity_(brand, name, spec) {
  return JSON.stringify([brand, name, spec].map(value =>
    String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  ));
}

function publicStockSource_(sourceId) {
  const directory = Sheets.Spreadsheets.Values.get(sourceId, "'目錄'!A1:A").values || [];
  const tabs = [...new Set(directory.map(row => String(row[0] || '').trim()).filter(Boolean))];
  if (!tabs.length) throw Error('Stock directory empty');
  const ranges = tabs.map(tab => "'" + tab.replace(/'/g, "''") + "'!A:D");
  const result = Sheets.Spreadsheets.Values.batchGet(sourceId, {ranges, valueRenderOption: 'UNFORMATTED_VALUE'});
  if (result.valueRanges?.length !== tabs.length) throw Error('Stock tabs unavailable');
  const counts = new Map();
  for (const range of result.valueRanges) {
    const [header, ...rows] = range.values || [];
    if (!header || header.slice(1, 4).join('|') !== '品項|規格|數量') throw Error('Unexpected stock columns');
    for (const [brand, name, spec, qty] of rows) {
      if (!brand || !name) continue;
      const key = publicStockIdentity_(brand, name, spec);
      const value = Number.isSafeInteger(qty) && qty >= 0 ? qty : null;
      counts.set(key, counts.has(key) ? null : value);
    }
  }
  return counts;
}

function publicStockLedger_(book) {
  const sheet = book.getSheetByName(PUBLIC_STOCK_LEDGER_);
  if (!sheet || sheet.getRange(1, 1, 1, 4).getDisplayValues()[0].join('|') !== PUBLIC_STOCK_LEDGER_HEADERS_.join('|')) {
    throw Error('Order stock ledger unavailable');
  }
  return sheet;
}

function publicStockPending_(sheet, orderRows) {
  const statuses = new Map(orderRows.map(row => [String(row[1]), row[0]]));
  const reserved = new Map();
  if (sheet.getLastRow() < 2) return reserved;
  for (const [orderNo, sku, qty, reconciled] of sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues()) {
    if (orderNo === '' && sku === '' && qty === '' && reconciled !== true) continue;
    const status = statuses.get(String(orderNo));
    if (!status || !sku || !Number.isSafeInteger(qty) || qty < 1) {
      throw Error('Order stock ledger inconsistent');
    }
    if (!reserved.has(sku)) reserved.set(sku, 0);
    if (status === '已取消' || (reconciled === true && ['已出貨', '已完成'].includes(status))) continue;
    const total = reserved.get(sku) + qty;
    if (!Number.isSafeInteger(total)) throw Error('Stock reservations exceed supported range');
    reserved.set(sku, total);
  }
  return reserved;
}

function publicStockSnapshot_(config, book, orderRows, catalogueRows, ix) {
  const source = publicStockSource_(config.sourceId);
  const ledger = publicStockLedger_(book);
  const reserved = publicStockPending_(ledger, orderRows);
  const products = catalogueRows.filter(row => row[ix['商品編號']]).map(row => ({
    sku: String(row[ix['商品編號']]).trim(),
    key: publicStockIdentity_(row[ix['品牌']], row[ix['商品名稱']], row[ix['規格']])
  }));
  const frequencies = new Map();
  for (const {key} of products) frequencies.set(key, (frequencies.get(key) || 0) + 1);
  const available = new Map();
  for (const {sku, key} of products) {
    if (!source.has(key)) {
      if (reserved.has(sku)) available.set(sku, null);
      continue;
    }
    const stock = source.get(key);
    available.set(sku, stock === null || frequencies.get(key) !== 1 ? null : Math.max(0, stock - (reserved.get(sku) || 0)));
  }
  return {available, ledger};
}

function publicStockReservation_(stock, lines) {
  const rows = [];
  for (const [sku, , name, , qty] of lines) {
    const available = stock.available.get(sku);
    if (!Number.isSafeInteger(available)) reject_('庫存尚待確認：' + name);
    if (qty > available) reject_('可售庫存不足：' + name + '，目前可售 ' + available + ' 件');
    rows.push([sku, qty]);
  }
  return rows;
}

function publicStockCatalogRows_(productId) {
  const sheet = SpreadsheetApp.openById(productId).getSheetByName('網站同步');
  const rows = sheet.getDataRange().getDisplayValues();
  const headers = rows.shift();
  const ix = {};
  for (const name of ['商品編號', '品牌', '商品名稱', '規格']) {
    ix[name] = headers.indexOf(name);
    if (ix[name] < 0) throw Error('Missing catalogue field');
  }
  return {rows, ix};
}

function publicStockGet_() {
  const props = PropertiesService.getScriptProperties();
  const config = publicStockConfig_(props);
  const book = SpreadsheetApp.openById(props.getProperty('ORDER_SHEET_ID'));
  const {rows, ix} = publicStockCatalogRows_(props.getProperty('PRODUCT_SHEET_ID'));
  const orders = orderHeads_(book).flatMap(orderRows_);
  const snapshot = publicStockSnapshot_(config, book, orders, rows, ix);
  return {ok: true, version: PUBLIC_STOCK_VERSION_, available: [...snapshot.available]};
}

// Run from the project editor after configuration to create the reservation tab once.
function setupPublicStock() {
  const props = PropertiesService.getScriptProperties();
  const config = publicStockConfig_(props);
  publicStockSource_(config.sourceId);
  const book = SpreadsheetApp.openById(props.getProperty('ORDER_SHEET_ID'));
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (!book.getSheetByName(PUBLIC_STOCK_LEDGER_)) {
      book.insertSheet(PUBLIC_STOCK_LEDGER_).getRange(1, 1, 1, 4).setValues([PUBLIC_STOCK_LEDGER_HEADERS_]);
    }
    publicStockLedger_(book);
  } finally {
    lock.releaseLock();
  }
}
