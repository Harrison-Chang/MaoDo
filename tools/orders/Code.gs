// MaoDo V4.0 order service. Set Script Properties before deployment.
function doGet(e) {
  if (e?.parameter?.admin === '1') {
    try {
      requireAdmin_();
      return HtmlService.createHtmlOutputFromFile('Admin').setTitle('MaoDo 正式管理中心');
    } catch (error) {
      return HtmlService.createHtmlOutput('未授權或無法確認 Google 帳號');
    }
  }
  let result = {service: 'MaoDo orders', version: 456};
  if (e?.parameter?.stock === '1') {
    try {
      const cache=CacheService.getScriptCache(), cached=cache.get('maoDo:public-stock:536');
      result=cached?JSON.parse(cached):publicStockGet_();
      if (!cached) cache.put('maoDo:public-stock:536',JSON.stringify(result),12);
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
 const fresh=freshOrderHeaders536_(book);
 const previous=fresh.rows;
 const old=previous.find(r=>r[10]===p.requestId);
 if(old){if(old[11]!==digest)reject_('送單識別碼已使用，請勿修改原請求');return {ok:true,orderNo:old[1],date:orderDate536_(old[2]),count:old[4],total:old[5]}}
 const now=new Date(),date=Utilities.formatDate(now,'Asia/Taipei','yyyy/MM/dd HH:mm:ss'),day=Utilities.formatDate(now,'Asia/Taipei','yyyyMMdd');
 const recent=previous.filter(r=>String(r[1]).startsWith('MD'+day+'-')).length;if(recent>=300)reject_('今日網路接單已達上限，請聯繫官方 LINE');
 const rows=SpreadsheetApp.openById(productId).getSheetByName('網站同步').getDataRange().getDisplayValues(),headers=rows.shift();
 const ix={};['商品編號','品牌','商品名稱','規格','上架狀態','群組價格'].forEach(k=>{ix[k]=headers.indexOf(k);if(ix[k]<0)throw Error('Missing column')});
 const map=new Map();rows.forEach(r=>{const id=String(r[ix['商品編號']]||'').trim();if(!id)return;for(const key of ['sku:'+id,JSON.stringify(['品牌','商品名稱','規格'].map(k=>String(r[ix[k]]||'').trim()))]){if(!map.has(key))map.set(key,[]);map.get(key).push(r)}});const resolved=new Set();
 let total=0,count=0;const lines=items.map(x=>{const matches=map.get(x.key)||[];if(matches.length!==1)reject_('商品資料已變更，請重新確認購物車');const r=matches[0],get=k=>String(r[ix[k]]||'').trim();if(resolved.has(get('商品編號')))reject_('商品重複');resolved.add(get('商品編號'));const raw=get('群組價格').replace(/,/g,''),price=Number(raw);if(get('上架狀態')!=='上架'||!raw||!Number.isFinite(price)||price<0||price!==x.price)reject_('商品價格或庫存狀態已變更，請重新確認購物車');const sub=Math.round(price*x.qty*100)/100;total+=sub;count+=x.qty;return [get('商品編號'),get('品牌'),get('商品名稱'),get('規格'),x.qty,price,sub]});
 const stock = publicStockSnapshot_(publicStockConfig_(props), book, previous, rows, ix, fresh);
 const stockRows = publicStockReservation_(stock, lines);
 total=Math.round(total*100)/100;
 const prefix='MD'+day+'-',max=previous.reduce((n,r)=>String(r[1]).startsWith(prefix)?Math.max(n,Number(String(r[1]).slice(prefix.length))||0):n,0);
 const seq=Math.max(max,Number(props.getProperty('SEQ_'+day))||0)+1;props.setProperty('SEQ_'+day,String(seq));const no=prefix+String(seq).padStart(4,'0');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:typeof x==='object'?x:{stringValue:String(x)}}))});
 const n=fresh.activeLength+1;
 const formula='=IF(G'+n+'="","",F'+n+'+SWITCH(G'+n+',"宅配145",145,"賣貨便運費38",38,"面交免運",0,"滿額免運",0,NA()))';
 // Atomic append across both tabs, using the advanced Google Sheets service.
 Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:head.getSheetId(),rows:[row(['待確認',no,date,nickname,count,total,'',{formulaValue:formula},'','',p.requestId,digest])],fields:'userEnteredValue'}},{appendCells:{sheetId:detail.getSheetId(),rows:lines.map(x=>row([no,...x])),fields:'userEnteredValue'}},
  {appendCells:{sheetId:stock.ledger.getSheetId(),rows:stockRows.map(x=>{
    const reservation=row([no,...x]);
    reservation.values.push({userEnteredValue:{boolValue:false},dataValidation:{condition:{type:'BOOLEAN'},strict:true}});
    return reservation;
  }),fields:'userEnteredValue,dataValidation'}}]},orderId);
 invalidateStock536_();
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
function orderCleanupTimer(){
  cleanupOrphanDetails_();
  try {sweepExpiredStock536_();} catch (error) {console.error(error.message);}
}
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

function publicStockPending_(orderRows, ledgerRows) {
  const statuses = new Map(orderRows.map(row => [String(row[1]), row[0]]));
  const reserved = new Map();
  for (const [orderNo, sku, qty, reconciled] of ledgerRows) {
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

function publicStockSnapshot_(config, book, orderRows, catalogueRows, ix, fresh) {
  const state=integratedStockState_(config,book,orderRows,catalogueRows,ix,fresh);
  const available = new Map();
  for (const [sku, product] of state.products) {
    const link = state.links.get(sku);
    if (link || product.stockCandidate || state.reserved.has(sku) || state.stopped.has(sku)) {
      available.set(sku, state.stopped.has(sku) ? 0 : !link || link.pool.qty===null ? null : Math.floor(link.pool.available / link.factor));
    }
  }
  return {available, ledger:state.ledger, links:state.links};
}

function publicStockReservation_(stock, lines) {
  const pooled = new Map(), rows = [];
  for (const [sku, , name, , qty] of lines) {
    const available = stock.available.get(sku), link = stock.links.get(sku);
    if (!link || !Number.isSafeInteger(available)) reject_('庫存尚待確認：' + name);
    const required = (pooled.get(link.pool.id) || 0) + qty * link.factor;
    if (!Number.isSafeInteger(required) || qty > available || required > link.pool.available) {
      reject_('可售庫存不足（含共用庫存）：' + name);
    }
    pooled.set(link.pool.id,required);
    rows.push([sku,qty]);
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
  const fresh=freshOrderHeaders536_(book);
  const snapshot=publicStockSnapshot_(config,book,fresh.rows,rows,ix,fresh);
  return {ok:true,version:PUBLIC_STOCK_VERSION_,available:[...snapshot.available],shared:[...snapshot.links]
    .map(([sku,{pool,factor}])=>[sku,pool.id,factor,pool.available])};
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


function configuredAdminEmails_(settings) {
  return (settings.getProperty('ADMIN_EMAILS') || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
}

function requireAdmin_() {
  const allowed = configuredAdminEmails_(PropertiesService.getScriptProperties());
  const email = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email || !allowed.includes(email)) throw Error('未授權或無法確認 Google 帳號');
  return email;
}

function requireAdminWrites_() {
  const email=requireAdmin_();
  if (PropertiesService.getScriptProperties().getProperty('PRODUCTION_ADMIN_WRITES') !== 'yes') {
    throw Error('正式後台目前為驗收模式，尚未開放寫入');
  }
  return email;
}

const ADMIN_RELEASE_VERSION_ = '正式後台 V537';

function inventoryVersion53591() { requireAdmin_(); return ADMIN_RELEASE_VERSION_; }
function adminSettings() {
  const email = requireAdmin_();
  const settings = PropertiesService.getScriptProperties();
  const owner = (settings.getProperty('ADMIN_MANAGEMENT_OWNER_EMAIL') || '').trim().toLowerCase();
  const isOwner = email === owner;
  return {
    email, version: ADMIN_RELEASE_VERSION_,
    writable: settings.getProperty('PRODUCTION_ADMIN_WRITES') === 'yes',
    archive: settings.getProperty('ORDER_ARCHIVE_ENABLED') === 'yes',
    adminManagement: isOwner ? {emails: [...new Set(configuredAdminEmails_(settings))]} : null
  };
}

function addAdminAccount(email) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const caller = requireAdminWrites_();
    const settings = PropertiesService.getScriptProperties();
    const owner = (settings.getProperty('ADMIN_MANAGEMENT_OWNER_EMAIL') || '').trim().toLowerCase();
    if (caller !== owner) throw Error('僅管理中心擁有者可以新增管理員');

    const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const validEmail = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;
    if (address.length > 254 || !validEmail.test(address) || address.startsWith('.') ||
        address.includes('.@') || address.includes('..') || address.indexOf('@') > 64) {
      throw Error('請輸入有效的 Google 帳號電子郵件');
    }

    const emails = [...new Set(configuredAdminEmails_(settings))];
    if (emails.includes(address)) return {added: false, emails};
    emails.push(address);
    const updated = emails.join(',');
    if (updated.length > 8500) throw Error('管理員清單已達容量上限');
    settings.setProperty('ADMIN_EMAILS', updated);
    return {added: true, emails};
  } finally {
    lock.releaseLock();
  }
}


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
 const email=requireAdminWrites_();
 if(!/^MD\d{8}-\d+$/.test(id)||!draft||!STATES_.includes(draft.status)||!(draft.shipping===''||Object.prototype.hasOwnProperty.call(FEES_,draft.shipping))||!(draft.payment===''||PAY_.includes(draft.payment))||typeof draft.note!=='string'||draft.note.length>1000||/^\s*=/.test(draft.note))throw Error('欄位格式不正確');
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
 const props=PropertiesService.getScriptProperties(),bid=props.getProperty('ORDER_SHEET_ID');
 if(!bid)throw Error('正式資料設定錯誤');
 const b=SpreadsheetApp.openById(bid),s=b.getSheetByName('訂單總表');
 if(!s||s.getRange(1,1,1,12).getDisplayValues()[0].join('|')!=='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要')throw Error('欄位不符');
 const entries=readFreshRows536_(b,s.getName(),'A:L',12);
 const hits=entries.map((r,i)=>i>0&&r[1]===id?i+1:0).filter(Boolean);
 if(hits.length!==1)throw Error('訂單已歸檔或移動，請重新同步');
 const n=hits[0],v=entries[n-1];
 if(v[1]!==id||JSON.stringify([v[0],v[6],v[8],v[9],v[5]])!==revision)throw Error('訂單已被修改，請重新同步');
 if(v[0]==='已出貨'&&!['已出貨','已完成'].includes(draft.status))throw Error('已出貨不可直接取消或退回，需另行退貨');if(['已完成','已取消'].includes(v[0]))throw Error('已結案訂單暫不開放編輯');
 const rule=s.getRange(n,1).getDataValidation();
 if(!rule||rule.getCriteriaType()!==SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST)throw Error('訂單狀態驗證規則不符');
 if(!rule.getCriteriaValues()[0].includes(draft.status))throw Error('試算表尚未開放此狀態');
 const formulaCells=readFreshRows536_(b,s.getName(),'B'+n+':H'+n,7,'FORMULA')[0]||[];
 const formula=formulaCells[6];
 if(typeof formula!=='string'||!formula.startsWith('='))throw Error('總金額公式不存在，請先檢查試算表');
 const cell=x=>({userEnteredValue:{stringValue:x}});
 const req=(col,values)=>({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:n-1,columnIndex:col},rows:[{values:values.map(cell)}],fields:'userEnteredValue'}});
 if(formulaCells[0]!==id)throw Error('訂單位置變更，請重新同步');
 const reconciled=prepareShipment536_(b,id,v[0],draft.status,email);
 Sheets.Spreadsheets.batchUpdate({requests:[req(0,[draft.status]),req(6,[draft.shipping]),req(8,[draft.payment,draft.note]),...reconciled]},bid);
 invalidateStock536_();
 return {ok:true};
 }finally{lock.releaseLock()}
}



function productBook_(){const p=PropertiesService.getScriptProperties(),id=p.getProperty('PRODUCT_SHEET_ID');if(!id||id===p.getProperty('ORDER_SHEET_ID'))throw Error('商品表設定錯誤');return SpreadsheetApp.openById(id)}
const PRODUCT_HEADER_='商品編號|品牌|大分類|商品名稱|上架狀態|規格|群組價格|圖片網址|商品介紹|排序|商品群組|選項名稱';
function productTabs_(b){const s=b.getSheetByName('目錄');if(!s)throw Error('缺少目錄');return [...new Set(s.getRange(1,1,s.getLastRow(),1).getDisplayValues().flat().map(x=>x.trim()).filter(Boolean))].map(n=>b.getSheetByName(n)||b.getSheetByName(n+' ')).filter(s=>s&&s.getRange(1,1,1,12).getDisplayValues()[0].join('|')===PRODUCT_HEADER_)}
function listProductsRaw534_(){requireAdmin_();const b=productBook_(),dir=b.getSheetByName('目錄'),names=[...new Set(dir.getRange(1,1,Math.max(1,dir.getLastRow()),1).getDisplayValues().flat().map(x=>x.trim()).filter(Boolean))],tabs=new Set(b.getSheets().map(s=>s.getName())),valid=names.map(n=>tabs.has(n)?n:tabs.has(n+' ')?n+' ':null).filter(Boolean),out=[];if(!valid.length)return out;const metadata=productMetadata_(b);const ranges=valid.map(n=>"'"+n.replace(/'/g,"''")+"'!A:N"),result=Sheets.Spreadsheets.Values.batchGet(b.getId(),{ranges,valueRenderOption:'FORMATTED_VALUE'});for(let j=0;j<valid.length;j++){const rows=result.valueRanges[j].values||[];if(!rows.length||rows[0].slice(0,12).join('|')!==PRODUCT_HEADER_)throw Error('品牌欄位不符：'+valid[j]);const expiry=rows[0][12]==='有效期限';for(let i=1;i<rows.length;i++){const r=Array.from({length:13},(_,k)=>String(rows[i][k]??''));const m=metadata.get(JSON.stringify([valid[j],r[0]]));if(!r[3]||(m?.deleted&&rows[0][13]!=='新增時間'))continue;out.push({created:String(rows[i][13]||m?.created||''),id:r[0],tab:valid[j],brand:speciesBrand5358_(r[0],r[1],valid[j]),category:r[2],name:r[3],status:r[4],on:r[4]==='上架',spec:r[5],price:r[6],img:r[7],description:r[8],group:r[10],option:r[11],expiry:expiry?r[12]:'',revision:JSON.stringify(r)})}}return out}
function saveProduct(p){requireAdminWrites_();const lock=LockService.getScriptLock();lock.waitLock(20000);try{const b=productBook_(),s=productTab_(b,p.tab);if(!s)throw Error('品牌分頁不符');const rows=s.getRange(1,1,Math.max(1,s.getLastRow()),13).getDisplayValues();const hits=rows.map((r,i)=>r[0]===p.id&&JSON.stringify(r.slice(0,13))===p.revision?i+1:0).filter(Boolean);if(hits.length!==1)throw Error('商品已變更，請重新整理');const n=hits[0];if(!p.name||!p.category||!['上架','下架','隱藏'].includes(p.status)||!/^\d+(\.\d{1,2})?$/.test(String(p.price)))throw Error('商品欄位不符');const vals=[p.category,p.name,p.status,p.spec,String(p.price),p.img,p.description,p.group,p.option];if(vals.some(x=>typeof x!=='string'||/^\s*=/.test(x)||x.length>10000))throw Error('欄位格式不符');if(p.img&&!/^https:\/\//.test(p.img))throw Error('圖片須為 HTTPS');if(p.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(p.expiry))throw Error('效期格式不符');if(rows[0][12]&&rows[0][12]!=='有效期限')throw Error('M 欄已有其他用途');const cell=x=>({userEnteredValue:{stringValue:x}}),req=(col,v)=>({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:n-1,columnIndex:col},rows:[{values:v}],fields:'userEnteredValue'}});const requests=[req(2,vals.slice(0,4).map(cell).concat([{userEnteredValue:{numberValue:Number(p.price)}}],vals.slice(5,7).map(cell))),req(10,vals.slice(7).map(cell)),req(12,[cell(p.expiry||'')])];if(!rows[0][12])requests.push({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:0,columnIndex:12},rows:[{values:[cell('有效期限')]}],fields:'userEnteredValue'}});Sheets.Spreadsheets.batchUpdate({requests},b.getId());return true}finally{lock.releaseLock()}}


function productBrands(){requireAdmin_();return productTabs_(productBook_()).map(s=>({tab:s.getName(),brand:s.getRange(2,2).getDisplayValue()||s.getName().trim()}))}

function uploadProductImage(data){requireAdminWrites_();const token=PropertiesService.getScriptProperties().getProperty('MAODO_GITHUB_TOKEN');if(!token)throw Error('尚未設定圖片授權');if(typeof data!=='string'||data.length>5500000)throw Error('圖片過大');const bytes=Utilities.base64Decode(data);if(bytes.length<12||bytes.length>4000000||(bytes[0]&255)!==255||(bytes[1]&255)!==216||(bytes[2]&255)!==255)throw Error('僅接受 JPEG');const path='images/products/'+Utilities.getUuid()+'.jpg';const res=UrlFetchApp.fetch('https://api.github.com/repos/Harrison-Chang/MaoDo/contents/'+path,{method:'put',contentType:'application/json',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},payload:JSON.stringify({message:'Add MaoDo product image',content:data,branch:'main'}),muteHttpExceptions:true});if(res.getResponseCode()!==201)throw Error('圖片上傳失敗 HTTP '+res.getResponseCode());return 'https://raw.githubusercontent.com/Harrison-Chang/MaoDo/main/'+path}

function cleanName_(v){v=String(v||'').trim();if(!v||v.length>70||/[\[\]:*?\/\\]/.test(v)||/^\s*[=+@-]/.test(v))throw Error('名稱格式不符');return v}
function catalogMeta(){requireAdmin_();return catalogMetaFast_(productBook_())}
function catalogMetaFast_(b){const dir=b.getSheetByName('目錄'),rows=dir.getRange(1,1,Math.max(1,dir.getLastRow()),3).getDisplayValues(),tabs=new Set(b.getSheets().map(s=>s.getName())),names=[...new Set(rows.map(r=>r[0].trim()).filter(Boolean))].map(n=>tabs.has(n)?n:tabs.has(n+' ')?n+' ':null).filter(Boolean),cats=new Set(),brands=[];const ranges=names.map(n=>"'"+n.replace(/'/g,"''")+"'!A:D");if(ranges.length){const result=Sheets.Spreadsheets.Values.batchGet(b.getId(),{ranges,valueRenderOption:'FORMATTED_VALUE'});result.valueRanges.forEach((v,i)=>{const r=v.values||[];if(r[0]?.[0]!=='商品編號')return;const tab=names[i];brands.push({tab,brand:speciesBrand5358_(r.slice(1).find(x=>x[0])?.[0]||'',PropertiesService.getScriptProperties().getProperty('BRAND_LABEL_'+b.getSheetByName(tab).getSheetId())||r.slice(1).find(x=>x[1])?.[1]||tab.trim(),tab),img:rows.find(x=>x[0].trim()===tab.trim())?.[2]||''});r.slice(1).forEach(x=>{if(x[2])cats.add(x[2])})})}const c=b.getSheetByName('分類管理');const ordered=c?c.getDataRange().getDisplayValues().slice(1).map(r=>r[0]).filter(Boolean):[];return {brands,categories:[...new Set([...ordered,...[...cats].sort()])]}}
function addCategory(name){requireAdminWrites_();name=cleanName_(name);const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_();if(catalogMetaFast_(b).categories.includes(name))throw Error('分類已存在');let s=b.getSheetByName('分類管理');if(!s){s=b.insertSheet('分類管理');s.getRange('A1').setValue('分類名稱')}s.appendRow([name]);return true}finally{l.releaseLock()}}
function renameCategory(oldName,newName){requireAdminWrites_();newName=cleanName_(newName);const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),m=catalogMetaFast_(b);if(trashUses_(b,2,oldName))throw Error('請先處理回收桶中使用此分類的商品');if(!m.categories.includes(oldName)||m.categories.includes(newName))throw Error('分類不存在或名稱重複');let s=b.getSheetByName('分類管理');if(!s){s=b.insertSheet('分類管理');s.getRange('A1').setValue('分類名稱')}const req=[];for(const t of productTabs_(b).concat([s])){const col=t===s?0:2;req.push({findReplace:{find:oldName,replacement:newName,matchEntireCell:true,matchCase:true,range:{sheetId:t.getSheetId(),startRowIndex:1,endRowIndex:t.getMaxRows(),startColumnIndex:col,endColumnIndex:col+1}}})}Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());if(!catalogMetaFast_(b).categories.includes(newName))s.appendRow([newName]);return true}finally{l.releaseLock()}}
function addBrand(name,img){requireAdminWrites_();name=cleanName_(name);img=String(img||'');if(img&&!/^https:\/\//.test(img))throw Error('圖片網址錯誤');const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),dir=b.getSheetByName('目錄');if(b.getSheets().some(s=>s.getName().trim().toLowerCase()===name.toLowerCase())||['分類管理','V530_TEST_ONLY'].includes(name))throw Error('品牌名稱重複或保留');const prefixes=new Set(productTabs_(b).flatMap(s=>[s.getRange('A2').getFormula(),...s.getRange(2,1,Math.max(1,s.getLastRow()-1),1).getDisplayValues().flat()]).flatMap(x=>x.match(/M\d+(?=-)/g)||[]));let k=1;while(prefixes.has('M'+String(k).padStart(2,'0')))k++;const prefix='M'+String(k).padStart(2,'0');const id=Math.max(...b.getSheets().map(s=>s.getSheetId()).filter(x=>x<2000000000),530001)+1;const row=dir.getLastRow();if(row>=dir.getMaxRows())throw Error('目錄空間不足');const cell=x=>({userEnteredValue:{stringValue:x}}),formula=x=>({userEnteredValue:{formulaValue:x}});const put=(sid,r,c,v)=>({updateCells:{start:{sheetId:sid,rowIndex:r,columnIndex:c},rows:[{values:v}],fields:'userEnteredValue'}});Sheets.Spreadsheets.batchUpdate({requests:[{addSheet:{properties:{sheetId:id,title:name,gridProperties:{rowCount:1000,columnCount:25,frozenRowCount:1}}}},put(id,0,0,PRODUCT_HEADER_.split('|').concat(['有效期限']).map(cell)),put(id,1,0,[formula('=ARRAYFORMULA(IF(D2:D="","","'+prefix+'-"&TEXT(ROW(D2:D)-1,"0000")))'),cell(name)]),put(id,1,9,[formula('=ARRAYFORMULA(IF(D2:D="","",ROW(D2:D)-1))')]),{setDataValidation:{range:{sheetId:id,startRowIndex:1,endRowIndex:1000,startColumnIndex:4,endColumnIndex:5},rule:{condition:{type:'ONE_OF_LIST',values:['上架','下架','隱藏'].map(x=>({userEnteredValue:x}))},strict:true,showCustomUi:true}}},put(dir.getSheetId(),row,0,[formula('=HYPERLINK("#gid='+id+'","'+name.replace(/"/g,'""')+'")'),formula('=IF(C'+(row+1)+'="","",IMAGE(C'+(row+1)+'))'),cell(img)])]},b.getId());return true}finally{l.releaseLock()}}
function setBrandImage(tab,img){requireAdminWrites_();if(!/^https:\/\//.test(img))throw Error('圖片網址錯誤');const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),s=b.getSheetByName('目錄'),rows=s.getRange(1,1,s.getLastRow(),1).getDisplayValues();const hits=rows.map((r,i)=>r[0].trim()===tab.trim()?i+1:0).filter(Boolean);if(hits.length!==1)throw Error('品牌不唯一');let n=hits[0];s.getRange(n,3).setValue(img);s.getRange(n,2).setFormula('=IF(C'+n+'="","",IMAGE(C'+n+'))');return true}finally{l.releaseLock()}}

function productMetaSheet_(b){let s=b.getSheetByName('商品管理紀錄');if(!s){s=b.insertSheet('商品管理紀錄');s.appendRow(['品牌分頁','商品編號','新增時間','刪除時間'])}if(s.getRange(1,1,1,4).getDisplayValues()[0].join('|')!=='品牌分頁|商品編號|新增時間|刪除時間')throw Error('商品管理紀錄格式不符');return s}
function productMetadata_(b){const s=b.getSheetByName('商品管理紀錄'),m=new Map();if(!s)return m;for(const r of s.getDataRange().getValues().slice(1)){const k=JSON.stringify([String(r[0]),String(r[1])]),old=m.get(k)||{};m.set(k,{created:r[2]?new Date(r[2]).toISOString():old.created||'',deleted:!!r[3]||!!old.deleted})}return m}

function productLock_(fn){requireAdminWrites_();const l=LockService.getScriptLock();l.waitLock(20000);try{return fn(productBook_())}finally{l.releaseLock()}}
function valueCell_(v){return {userEnteredValue:typeof v==='number'?{numberValue:v}:{stringValue:String(v??'')}}}
function writeRows_(s,r,c,rows){return {updateCells:{start:{sheetId:s.getSheetId(),rowIndex:r,columnIndex:c},rows:rows.map(v=>({values:v.map(valueCell_)})),fields:'userEnteredValue'}}}
function bin_(b){let s=b.getSheetByName('商品回收桶');if(!s){s=b.insertSheet('商品回收桶');s.appendRow(['回收識別碼','品牌分頁','刪除時間','商品資料'])}return s}
function fixed_(book, sheet) {
  const props = PropertiesService.getScriptProperties();
  const key = 'SKU_FIXED_' + sheet.getSheetId();
  const heading = sheet.getMaxColumns() >= 14 ? sheet.getRange(1,14).getDisplayValue() : '';
  const expiryHeading = sheet.getRange(1,13).getDisplayValue();
  if (expiryHeading && expiryHeading !== '有效期限') throw Error('M 欄已有用途');
  if (heading && heading !== '新增時間') throw Error('N 欄已有用途');
  if (heading === '新增時間' && props.getProperty(key)) return;
  const width = Math.min(14, sheet.getMaxColumns());
  const count = Math.max(1, sheet.getLastRow() - 1);
  const range = sheet.getRange(2,1,count,width);
  const values = range.getValues();
  const display = range.getDisplayValues();
  const formulas = range.getFormulas();
  const sourcePrefix = (formulas[0][0].match(/M\d+(?=-)/) || [])[0];
  const present = new Set();
  let prefix = sourcePrefix, highest = 0;

  for (const [i, row] of display.entries()) {
    if (!row[3]) continue;
    const parsed = /^(M\d+)-(\d+)$/.exec(row[0]);
    if (!parsed || present.has(row[0])) throw Error('正式商品編號缺失或重複：第 ' + (i + 2) + ' 列');
    if (prefix && prefix !== parsed[1]) throw Error('同一品牌分頁已有不同 SKU 前綴');
    prefix = parsed[1];
    present.add(row[0]);
    highest = Math.max(highest, Number(parsed[2]));
  }
  if (!prefix) throw Error('無法辨識品牌 SKU 前綴');
  for (const column of [0, 9]) {
    const hasTemplate = /ARRAYFORMULA/i.test(formulas[0][column]);
    if (formulas.some((row, i) => row[column] && (i !== 0 || !hasTemplate))) throw Error('SKU 或排序欄存在其他公式');
  }
  const history = orderBookForAdmin_().getSheetByName('訂單明細');
  if (history && history.getLastRow() > 1) {
    for (const [sku] of history.getRange(2,2,history.getLastRow()-1,1).getDisplayValues()) {
      if (sku.startsWith(prefix+'-')) highest = Math.max(highest,Number(sku.slice(prefix.length+1)) || 0);
    }
  }
  const changes = [];
  if (sheet.getMaxColumns() < 14) changes.push({appendDimension:{sheetId:sheet.getSheetId(),dimension:'COLUMNS',length:14-sheet.getMaxColumns()}});
  // Freeze only the two formula columns. Keep all other product cells and formulas in place.
  for (const col of [0,9]) {
    if (!formulas[0][col]) continue;
    changes.push({updateCells:{range:{sheetId:sheet.getSheetId(),startRowIndex:1,endRowIndex:sheet.getMaxRows(),startColumnIndex:col,endColumnIndex:col+1},fields:'userEnteredValue'}});
    changes.push(writeRows_(sheet,1,col,display.map((row,i)=>[row[3] ? (col===0 ? row[0] : values[i][col]) : ''])));
  }
  if (!expiryHeading) changes.push(writeRows_(sheet,0,12,[['有效期限']]));
  changes.push(writeRows_(sheet,0,13,[['新增時間']]));
  Sheets.Spreadsheets.batchUpdate({requests:changes},book.getId());
  const previous = JSON.parse(props.getProperty(key) || '{}');
  props.setProperty(key,JSON.stringify({prefix,next:Math.max(highest+1,previous.next||1)}));
}

function migrateProducts(){return productLock_(b=>{for(const s of productTabs_(b)){try{fixed_(b,s)}catch(e){throw Error('初始化失敗：'+s.getName()+'；'+e.message)}}return true})}
function fixedRow_(s){const rows=s.getRange(2,4,Math.max(1,s.getLastRow()-1),1).getDisplayValues();const i=rows.findIndex(r=>!r[0]);return i>=0?i+2:rows.length+2}
function addProduct(p){return productLock_(b=>{const s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');fixed_(b,s);if(!p.name||!p.category||!['上架','下架','隱藏'].includes(p.status)||!/^\d+(\.\d{1,2})?$/.test(String(p.price)))throw Error('商品欄位不符');if(p.img&&!/^https:\/\//.test(p.img))throw Error('圖片網址錯誤');if(p.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(p.expiry))throw Error('效期格式錯誤');const props=PropertiesService.getScriptProperties(),key='SKU_FIXED_'+s.getSheetId(),seq=JSON.parse(props.getProperty(key)||'null');if(!seq)throw Error('缺少固定編號序列');const id=seq.prefix+'-'+String(seq.next).padStart(4,'0'),order=seq.next++;props.setProperty(key,JSON.stringify(seq));const n=fixedRow_(s);if(n>s.getMaxRows())s.insertRowsAfter(s.getMaxRows(),1);Sheets.Spreadsheets.batchUpdate({requests:[writeRows_(s,n-1,0,[[id,PropertiesService.getScriptProperties().getProperty('BRAND_LABEL_'+s.getSheetId())||s.getName().trim(),p.category,p.name,p.status,p.spec,Number(p.price),p.img,p.description,order,p.group,p.option,p.expiry,new Date().toISOString()]])]},b.getId());return true})}
function deleteProduct(p){return productLock_(b=>{ensureNoPublicReservation_(p.id);const s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');fixed_(b,s);const rows=s.getRange(2,1,Math.max(1,s.getLastRow()-1),14).getDisplayValues(),i=rows.findIndex(r=>r[0]===p.id&&JSON.stringify(r.slice(0,13))===p.revision);if(i<0)throw Error('商品已變更，請重新整理');const v=rows[i];v[6]=s.getRange(i+2,7).getValue();v[9]=s.getRange(i+2,10).getValue();const t=bin_(b);Sheets.Spreadsheets.batchUpdate({requests:[{appendCells:{sheetId:t.getSheetId(),rows:[{values:[Utilities.getUuid(),p.tab,new Date().toISOString(),JSON.stringify(v)].map(valueCell_)}],fields:'userEnteredValue'}},{updateCells:{range:{sheetId:s.getSheetId(),startRowIndex:i+1,endRowIndex:i+2,startColumnIndex:0,endColumnIndex:14},fields:'userEnteredValue'}}]},b.getId());return true})}
function listTrash(){requireAdmin_();const s=productBook_().getSheetByName('商品回收桶');return s?s.getDataRange().getDisplayValues().slice(1).filter(r=>r[0]).map(r=>({key:r[0],tab:r[1],deleted:r[2],product:JSON.parse(r[3])})):[]}
function changeTrash(key,action){return productLock_(b=>{const t=bin_(b),rows=t.getDataRange().getDisplayValues(),i=rows.findIndex((r,j)=>j>0&&r[0]===key);if(action==='clear')throw Error('請使用批次永久刪除');if(i<1)throw Error('回收紀錄不存在');const req=[];if(action==='restore'){const s=productTab_(b,rows[i][1]);if(!s)throw Error('品牌不存在');fixed_(b,s);const v=JSON.parse(rows[i][3]);if(s.getRange(2,1,Math.max(1,s.getLastRow()-1),1).getDisplayValues().flat().includes(v[0]))throw Error('編號重複');const n=fixedRow_(s);if(n>s.getMaxRows())s.insertRowsAfter(s.getMaxRows(),1);req.push(writeRows_(s,n-1,0,[v]))}else if(action!=='purge')throw Error('操作不符');if(action==='purge')ensureNoPublicReservation_(JSON.parse(rows[i][3])[0]);req.push({deleteDimension:{range:{sheetId:t.getSheetId(),dimension:'ROWS',startIndex:i,endIndex:i+1}}});Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());return true})}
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



function batchTrash5347(keys,action){requireAdmin_();if(!Array.isArray(keys)||!keys.length||!['restore','purge'].includes(action))throw Error('操作不符');const results=[];for(const key of [...new Set(keys)]){try{changeTrash(key,action);results.push({key,ok:true})}catch(e){results.push({key,ok:false,error:e.message})}}const failed=results.filter(r=>!r.ok);if(failed.length)throw Error('部分操作未完成：'+failed.map(r=>r.error).join('；')+'，請重新整理確認');return results}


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


const OFFICIAL_STOCK_EXTRA_='官網手動庫存';
const OFFICIAL_STOCK_LINKS_='官網共用庫存';
const OFFICIAL_STOCK_EVENTS_='官網庫存異動';
const OFFICIAL_STOCK_STOPS_='官網停售';
const OFFICIAL_EXTRA_HEADER_=['SKU','品牌','品項','規格','數量'];
const OFFICIAL_LINK_HEADER_=['商品 SKU','庫存 SKU','基礎單位'];
const OFFICIAL_STOP_HEADER_=['商品 SKU','停售'];
const OFFICIAL_EVENT_HEADER_=['識別碼','時間','庫存 SKU','類型','原數量','新數量','原因','管理員'];

function orderBookForAdmin_() {
  return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID'));
}

function publicStorefrontUrl() { requireAdmin_(); return 'https://harrison-chang.github.io/MaoDo/'; }
function archiveNow() { requireAdminWrites_(); orderCleanupTimer(); return true; }

function adminStockConfig_() { return publicStockConfig_(PropertiesService.getScriptProperties()); }

function readOptionalStockTab_(book, name, header) {
  const tab = book.getSheetByName(name);
  if (!tab) return [];
  const values=readFreshRows536_(book,name,'A:'+String.fromCharCode(64+header.length),header.length);
  if (values.shift().join('|') !== header.join('|')) throw Error('欄位不符：'+name);
  return values.map((row,index)=>({row,index:index+1})).filter(entry=>entry.row[0]);
}

function readPhysicalRows_(book) {
  const directory=book.getSheetByName('目錄');
  if (!directory || directory.getLastRow()<1) throw Error('庫存目錄空白');
  const names=[...new Set(directory.getRange(1,1,directory.getLastRow(),1).getDisplayValues().map(row=>row[0].trim()).filter(Boolean))];
  if (!names.length) throw Error('庫存目錄空白');
  const sheetIds=new Map(book.getSheets().map(tab=>[tab.getName(),tab.getSheetId()]));
  const optional=[[OFFICIAL_STOCK_EXTRA_,'A:F',6],[OFFICIAL_STOCK_STOPS_,'A:B',2],[OFFICIAL_STOCK_LINKS_,'A:C',3]].filter(([tab])=>sheetIds.has(tab));
  const requested=[...names.map(tab=>[tab,'A:E',5]),...optional];
  const payload=Sheets.Spreadsheets.Values.batchGet(book.getId(),{
    ranges:requested.map(([tab,range])=>sheetsRange536_(tab,range)),valueRenderOption:'UNFORMATTED_VALUE'});
  if (payload.valueRanges?.length!==requested.length) throw Error('庫存分頁讀取不全');
  const response={valueRanges:payload.valueRanges.slice(0,names.length)};
  const extras=new Map(optional.map(([tab,,width],i)=>[tab,sheetRows536_(payload.valueRanges[names.length+i],width)]));
  const matches=new Map();
  for (const [i, range] of response.valueRanges.entries()) {
    const [header,...rows]=range.values||[];
    if (!header || header.slice(1,4).join('|')!=='品項|規格|數量') throw Error('庫存欄位不符：'+names[i]);
    for (const [j,[brand,name,spec,qty,expiry]] of rows.entries()) {
      if (!brand || !name) continue;
      const key=publicStockIdentity_(brand,name,spec);
      const lot={sheetId:sheetIds.get(names[i]),row:j+1,col:3,qty:stockNumber_(qty),expiry:stockExpiry536_(expiry),key};
      if (!matches.has(key)) matches.set(key,[]);
      matches.get(key).push(lot);
    }
  }
  return {matches,extras,sheetIds};
}

function stockNumber_(value) { return Number.isSafeInteger(value) && value>=0 ? value : null; }

function integratedStockState_(config, orders, orderRows, catalogueRows, ix, fresh) {
  const source=SpreadsheetApp.openById(config.sourceId);
  const {ledger,ledgerRows}=fresh || freshOrderHeaders536_(orders);
  const reserved=publicStockPending_(orderRows,ledgerRows);
  const {matches:physical,extras,sheetIds}=readPhysicalRows_(source);
  const extra=new Map();
  if (extras.has(OFFICIAL_STOCK_EXTRA_)) {
    const values=extras.get(OFFICIAL_STOCK_EXTRA_);
    const header=values.shift();
    if (header.slice(0,5).join('|')!==OFFICIAL_EXTRA_HEADER_.join('|') || (header[5]&&header[5]!=='有效期限')) throw Error('手動庫存欄位不符');
    for (const [i,[sku,,,,qty,expiry]] of values.entries()) {
      if (!sku) continue;
      if (!extra.has(sku)) extra.set(sku,[]);
      extra.get(sku).push({sheetId:sheetIds.get(OFFICIAL_STOCK_EXTRA_),row:i+1,col:4,qty:stockNumber_(qty),expiry:stockExpiry536_(expiry),sku});
    }
  }
  const today=stockToday536_();
  function optionalRows(tab,header) {
    if (!extras.has(tab)) return [];
    const [found,...rows]=extras.get(tab);
    if (!found||found.join('|')!==header.join('|')) throw Error('庫存欄位不符：'+tab);
    return rows.filter(row=>row[0]);
  }
  const stopped=new Set(optionalRows(OFFICIAL_STOCK_STOPS_,OFFICIAL_STOP_HEADER_).filter(row=>row[1]===true).map(row=>row[0]));
  const manual=new Map();
  for (const [child,base,factor] of optionalRows(OFFICIAL_STOCK_LINKS_,OFFICIAL_LINK_HEADER_)) {
    if (!base || child===base || manual.has(child) || !Number.isSafeInteger(factor) || factor<1) throw Error('共用庫存對應異常');
    manual.set(child,{base,factor});
  }
  for (const {base} of manual.values()) if (manual.has(base)) throw Error('共用庫存不可巢狀對應');
  const products=new Map(), count=new Map();
  for (const row of catalogueRows) {
    const sku=String(row[ix['商品編號']]||'').trim();
    if (!sku) continue;
    if (products.has(sku)) throw Error('正式商品 SKU 重複：'+sku);
    const brand=row[ix['品牌']],name=row[ix['商品名稱']],spec=row[ix['規格']];
    const key=publicStockIdentity_(brand,name,spec);
    count.set(key,(count.get(key)||0)+1);
    products.set(sku,{sku,key,brand,name,spec,stockCandidate:physical.has(key)||extra.has(sku)||manual.has(sku)});
  }
  const pools=new Map(), links=new Map();
  for (const [sku, product] of products) {
    if (manual.has(sku)) continue;
    const lots=[...(count.get(product.key)===1 ? physical.get(product.key)||[] : []),...(extra.get(sku)||[])];
    if (!lots.length) continue;
    const eligible=eligibleLots536_(lots,today);
    const known=eligible.length || lots.some(lot=>Number.isSafeInteger(lot.qty) && typeof lot.expiry==='string' && lot.expiry<today);
    const qty=known ? eligible.reduce((sum,lot)=>sum+lot.qty,0) : null;
    if (qty!==null && !Number.isSafeInteger(qty)) throw Error('批次數量超過可用範圍');
    pools.set(sku,{id:sku,lots,qty,held:0,available:0,revision:''});
  }
  for (const [sku] of products) {
    const sharing=manual.get(sku), pool=pools.get(sharing?.base || sku);
    if (pool) links.set(sku,{pool,factor:sharing?.factor || 1});
  }
  for (const [sku, qty] of reserved) {
    if (!qty) continue;
    const link=links.get(sku);
    if (!link) continue;
    const total=link.pool.held+qty*link.factor;
    if (!Number.isSafeInteger(total)) throw Error('保留量超出可用範圍');
    link.pool.held=total;
  }
  for (const pool of pools.values()) {
    if (pool.qty!==null) pool.available=Math.max(0,pool.qty-pool.held);
    pool.revision=poolRevision536_(pool,today);
  }
  return {source,ledger,reserved,stopped,manual,products,pools,links};
}

function productionStockForAdmin_() {
  const orderBook=orderBookForAdmin_();
  const fresh=freshOrderHeaders536_(orderBook);
  const raw=listProductsRaw534_();
  const ix={'商品編號':0,'品牌':1,'商品名稱':2,'規格':3};
  const rows=raw.map(p=>[p.id,p.brand,p.name,p.spec]);
  return {raw,state:integratedStockState_(adminStockConfig_(),orderBook,fresh.rows,rows,ix,fresh)};
}

function adminStockLinks_(state) {
  const links=new Map();
  for (const [sku,link] of state.links) {
    if (link.pool.qty===null) continue;
    links.set(sku,{sku,id:link.pool.id,factor:link.factor,available:Math.floor(link.pool.available/link.factor)});
  }
  return links;
}

function stockCatalog5344() {
  requireAdmin_();
  const {raw,state}=productionStockForAdmin_(), links=adminStockLinks_(state);
  const stocks=[...state.pools.values()].filter(pool=>pool.qty!==null).map(({id,qty,held,revision})=>({id,qty,held,revision}));
  const logs=readOptionalStockTab_(state.source,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_).slice(-100).reverse().map(x=>x.row.map(String));
  const products=raw.map(p=>{
    const link=links.get(p.id)||null, manualStop=state.stopped.has(p.id);
    const status=p.status==='上架' && (manualStop || (link && link.available===0)) ? '下架' : p.status;
    return {...p,sku:p.id,link,manualStop,status,rawStatus:p.status};
  });
  const pending=products.filter(p=>!p.link).map(p=>[p.brand,p.name,p.spec,'','尚未盤點']);
  return {products,stocks,links:[...links.values()],logs,pending,duplicateSku:0};
}

function listProducts5344() { return listProductsRaw534_(); }

function stockTabForWrite_(source,name,header) {
  let sheet=source.getSheetByName(name);
  if (!sheet) {
    sheet=source.insertSheet(name);
    sheet.getRange(1,1,1,header.length).setValues([header]);
    SpreadsheetApp.flush();
  } else if (sheet.getRange(1,1,1,header.length).getValues()[0].join('|')!==header.join('|')) {
    throw Error('庫存欄位不符：'+name);
  }
  return sheet;
}

function stockAppend_(sheet,rows) {
  return {appendCells:{sheetId:sheet.getSheetId(),rows:rows.map(row=>({values:row.map(value=>typeof value==='boolean' ? {userEnteredValue:{boolValue:value}} : valueCell_(value))})),fields:'userEnteredValue'}};
}

function stockApply532(item) { return stockBatch532([item]); }
function initializeSku533({sku,qty,reason}) { return stockApply532({id:sku,sku,type:'新增',qty,reason,op:Utilities.getUuid()}); }

function stockBatch532(items) {
  const email=requireAdminWrites_();
  if (!Array.isArray(items)||!items.length||items.length>200) throw Error('每批限 1 至 200 筆');
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try {
    const {state}=productionStockForAdmin_(), book=state.source;
    const history=new Set(readOptionalStockTab_(book,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_).map(x=>x.row[0]));
    const requests=[],lotChanges=[],entries=[],events=[],identities=new Set(),ops=new Set();
    for (const item of items) {
      const sku=String(item.sku||item.id||'').replace(/^SKU-/,'');
      const op=String(item.op||''), reason=String(item.reason||'').trim();
      if (!/^[a-f0-9-]{36}$/i.test(op)||ops.has(op)||!reason||reason.length>300||!Number.isSafeInteger(item.qty)||item.qty<0) throw Error('庫存欄位不符');
      ops.add(op);
      if (history.has(op)) continue;
      const product=state.products.get(sku), link=state.links.get(sku);
      if (!product && !link) throw Error('找不到商品 SKU：'+sku);
      if (link?.pool.qty!==null && link && item.type==='新增') throw Error('已建立正式庫存：'+sku);
      if (item.sku && state.manual.has(sku)) throw Error('請調整共用庫存的基礎 SKU');
      const pool=link?.pool, id=pool?.id||sku;
      if (identities.has(id)) throw Error('同一庫存不可重複調整：'+id);
      identities.add(id);
      const previous=pool?.qty ?? null;
      if (!['新增','入庫','出庫','盤點'].includes(item.type) || (previous===null && !['新增','盤點'].includes(item.type))) throw Error('庫存異動類型不符');
      if (previous!==null && item.revision!==pool.revision) throw Error('庫存已更新，請重新整理：'+id);
      const next=item.type==='入庫'?previous+item.qty:item.type==='出庫'?previous-item.qty:item.qty;
      if (!Number.isSafeInteger(next)||next<(pool?.held||0)||next>100000000) throw Error('庫存不可低於訂單保留量：'+id);
      const today=stockToday536_();
      if (previous===null) {
        const blank=(pool?.lots||[]).filter(lot=>lot.qty===null && (lot.expiry===null || (lot.expiry&&lot.expiry>=today)));
        if (blank.length===1) lotChanges.push({lot:blank[0],quantity:next});
        else entries.push([id,product.brand,product.name,product.spec,next,'']);
      } else if (next>previous) {
        const undated=pool.lots.find(lot=>lot.expiry===null&&lot.qty!==null);
        if (undated) lotChanges.push({lot:undated,quantity:undated.qty+next-previous});
        else entries.push([id,product.brand,product.name,product.spec,next-previous,'']);
      } else if (next<previous) {
        for (const {lot,after} of planFefo536_(pool.lots,previous-next,today)) lotChanges.push({lot,quantity:after});
      }
      events.push([op,new Date().toISOString(),id,item.type,previous??'',next,reason,email]);
    }
    requests.push(...writeLotQuantities536_(book,lotChanges));
    if (entries.length) requests.push(stockAppend_(managedLotsTab536_(book),entries));
    if (events.length) requests.push(stockAppend_(stockTabForWrite_(book,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_),events));
    if (requests.length) {Sheets.Spreadsheets.batchUpdate({requests},book.getId());invalidateStock536_();}
    return true;
  } finally {lock.releaseLock();}
}

function stockLink532({sku,id,factor}) {
  requireAdminWrites_();
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try {
    const {state}=productionStockForAdmin_();
    if (!state.products.has(sku)||state.manual.has(sku)||state.links.get(sku)?.pool.qty!=null||state.reserved.get(sku)||
        !state.pools.has(id)||state.pools.get(id).qty===null||sku===id||!Number.isSafeInteger(factor)||factor<1||factor>100000) throw Error('庫存對應不可用');
    if ([...state.manual.values()].some(link=>link.base===sku)) throw Error('此 SKU 已是共用庫存基礎');
    const tab=stockTabForWrite_(state.source,OFFICIAL_STOCK_LINKS_,OFFICIAL_LINK_HEADER_);
    Sheets.Spreadsheets.batchUpdate({requests:[stockAppend_(tab,[[sku,id,factor]])]},state.source.getId());
    return true;
  } finally {lock.releaseLock();}
}

function resumeStock534(sku) {
  requireAdminWrites_();
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try {
    const {state}=productionStockForAdmin_();
    const entry=readOptionalStockTab_(state.source,OFFICIAL_STOCK_STOPS_,OFFICIAL_STOP_HEADER_).find(x=>x.row[0]===sku);
    if (!entry) return true;
    const tab=state.source.getSheetByName(OFFICIAL_STOCK_STOPS_);
    Sheets.Spreadsheets.batchUpdate({requests:[{deleteDimension:{range:{sheetId:tab.getSheetId(),dimension:'ROWS',startIndex:entry.index,endIndex:entry.index+1}}}]},state.source.getId());
    return true;
  } finally {lock.releaseLock();}
}

function ensureNoPublicReservation_(sku) {
  const {state}=productionStockForAdmin_();
  if (state.reserved.get(sku)||state.links.get(sku)?.pool.held) throw Error('此商品或共用庫存仍有訂單保留');
  if ([...state.manual.values()].some(link=>link.base===sku)) throw Error('仍有其他商品使用此商品的共用庫存');
}

function sheetsRange536_(tab, range) {
  return "'"+tab.replace(/'/g,"''")+"'!"+range;
}

function sheetRows536_(valueRange,width) {
  return (valueRange.values||[]).map(row=>Array.from({length:width},(_,i)=>row[i]??''));
}

function readFreshRows536_(book,tab,range,width,format='UNFORMATTED_VALUE') {
  const values=Sheets.Spreadsheets.Values.get(book.getId(),sheetsRange536_(tab,range),{valueRenderOption:format});
  return sheetRows536_(values,width);
}

function freshOrderHeaders536_(book) {
  const tabs=orderHeads_(book).map(sheet=>sheet.getName());
  const ledger=publicStockLedger_(book);
  const response=Sheets.Spreadsheets.Values.batchGet(book.getId(),{
    ranges:[...tabs.map(tab=>sheetsRange536_(tab,'A:L')),sheetsRange536_(ledger.getName(),'A:D')],valueRenderOption:'UNFORMATTED_VALUE'});
  if (response.valueRanges?.length!==tabs.length+1) throw Error('訂單分頁讀取不全');
  let activeLength;
  const rows=response.valueRanges.slice(0,-1).flatMap((range,i)=>{
    const [head,...body]=sheetRows536_(range,12);
    if (!head||head.join('|')!==ORDER_HEADER_) throw Error('訂單欄位不符：'+tabs[i]);
    if (tabs[i]==='訂單總表') activeLength=body.length+1;
    return body;
  });
  if (!activeLength) throw Error('找不到訂單總表');
  const [header,...ledgerRows]=sheetRows536_(response.valueRanges.at(-1),4);
  if (!header||header.join('|')!==PUBLIC_STOCK_LEDGER_HEADERS_.join('|')) throw Error('訂單保留表欄位不符');
  return {rows,activeLength,ledger,ledgerRows};
}

function orderDate536_(value) {
  if (value instanceof Date) return Utilities.formatDate(value,'Asia/Taipei','yyyy/MM/dd HH:mm:ss');
  if (typeof value==='number') {
    return Utilities.formatDate(new Date(STOCK_EPOCH_+Math.round(value*STOCK_DAY_MS_)),'UTC','yyyy/MM/dd HH:mm:ss');
  }
  return String(value);
}

function invalidateStock536_() {
  try {CacheService.getScriptCache().remove('maoDo:public-stock:536');}
  catch (error) {console.warn(error.message);}
}

const STOCK_DAY_MS_ = 86400000;
const STOCK_EPOCH_ = Date.UTC(1899, 11, 30);

function stockDay536_(year, month, day) {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return date.toISOString().slice(0, 10);
}

function stockExpiry536_(value) {
  if (value === '' || value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 2 || value > 110000) return undefined;
    const date = new Date(STOCK_EPOCH_ + Math.floor(value) * STOCK_DAY_MS_);
    return stockDay536_(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? Utilities.formatDate(value, 'Asia/Taipei', 'yyyy-MM-dd') : undefined;
  }
  const string = String(value).normalize('NFKC').trim();
  if (!string) return null;
  const match = /^(?:民國\s*)?(\d{2,4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(string);
  if (!match) return undefined;
  const year = Number(match[1]);
  return stockDay536_(match[1].length < 4 ? year + 1911 : year, Number(match[2]), Number(match[3]));
}

function stockToday536_() { return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'); }

function eligibleLots536_(lots, today) {
  return lots.filter(lot => Number.isSafeInteger(lot.qty) && lot.qty >= 0 &&
    (lot.expiry === null || (typeof lot.expiry === 'string' && lot.expiry >= today)));
}

function planFefo536_(lots, quantity, today) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw Error('出貨數量錯誤');
  const eligible = eligibleLots536_(lots, today)
    .filter(lot => lot.qty > 0)
    .sort((left,right) => (left.expiry || '9999-12-31').localeCompare(right.expiry || '9999-12-31'));
  let remaining = quantity;
  const allocations = [];
  for (const lot of eligible) {
    if (!remaining) break;
    const used = Math.min(lot.qty, remaining);
    allocations.push({lot, used, after:lot.qty-used});
    remaining -= used;
  }
  if (remaining) throw Error('符合效期的可出貨庫存不足');
  return allocations;
}

function poolRevision536_(pool, today) {
  return JSON.stringify([today,pool.held,pool.lots.map(lot=>[lot.sheetId,lot.row,lot.qty,lot.expiry,lot.expiry===undefined])]);
}

const SHIPMENT_TAB_536_ = '官網出貨扣帳';
const SHIPMENT_HEADER_536_ = ['訂單編號','扣帳時間','批次與數量','管理員'];

function shipmentMarker536_(source, orderId) {
  const records = readOptionalStockTab_(source, SHIPMENT_TAB_536_, SHIPMENT_HEADER_536_).filter(x=>x.row[0]===orderId);
  if (records.length > 1) throw Error('出貨扣帳紀錄重複，請先核對');
  return records[0] || null;
}

function ledgerLinesForShipment536_(book, orderId, fresh) {
  const {ledger,ledgerRows:rows}=fresh || freshOrderHeaders536_(book);
  const lines = rows.flatMap(([order,sku,qty,finished],i) => order === orderId ? [{sku,qty,finished,row:i+1}] : []);
  for (const line of lines) {
    if (!line.sku || !Number.isSafeInteger(line.qty) || line.qty < 1) throw Error('訂單庫存保留資料不完整');
  }
  return {ledger,lines};
}

// Must be called under the existing order lock. The stock book's atomic batch is the retry boundary.
function prepareShipment536_(book, orderId, status, nextStatus, email) {
  const config = adminStockConfig_();
  const source = SpreadsheetApp.openById(config.sourceId);
  const prior = shipmentMarker536_(source,orderId);
  const transitioning = status !== '已出貨' && nextStatus === '已出貨';
  if (prior && transitioning === false && status !== '已出貨') throw Error('此單已扣庫，請重新提交已出貨以完成上一筆操作');
  if (!transitioning) {
    if (nextStatus === '已完成' && status !== '已出貨') throw Error('請先確認出貨與扣庫，再完成訂單');
    return [];
  }

  const fresh=freshOrderHeaders536_(book);
  const {ledger,lines} = ledgerLinesForShipment536_(book,orderId,fresh);
  if (!lines.length) throw Error('此筆舊單沒有庫存保留紀錄，請先核對商品與數量');
  if (lines.some(line=>line.finished===true)) throw Error('訂單庫存保留已標記扣帳，請先核對');
  const manifest = JSON.stringify(lines.map(({sku,qty})=>[sku,qty]));
  if (prior) {
    let written;
    try {written=JSON.parse(String(prior.row[2]));} catch {throw Error('出貨扣帳紀錄格式錯誤');}
    if (JSON.stringify(written.items)!==manifest) throw Error('本次出貨清單和已扣帳的清單不同');
  } else {
    const {rows,ix}=publicStockCatalogRows_(PropertiesService.getScriptProperties().getProperty('PRODUCT_SHEET_ID'));
    const state=integratedStockState_(config,book,fresh.rows,rows,ix,fresh);
    const demand = new Map();
    for (const {sku,qty} of lines) {
      const link = state.links.get(sku);
      if (!link || link.pool.qty===null) throw Error('缺少可出貨庫存對應：'+sku);
      const amount=(demand.get(link.pool.id)?.amount||0)+qty*link.factor;
      if (!Number.isSafeInteger(amount)) throw Error('出貨數量超過範圍');
      demand.set(link.pool.id,{pool:link.pool,amount});
    }
    const changes=[], consumed=[];
    const today=stockToday536_();
    for (const {pool,amount} of demand.values()) {
      if (pool.qty < pool.held || amount > pool.held) throw Error('可出貨庫存低於訂單總保留量：'+pool.id);
      for (const {lot,used,after} of planFefo536_(pool.lots,amount,today)) {
        changes.push({lot,quantity:after});
        consumed.push([pool.id,lot.sheetId,lot.row+1,lot.expiry,used]);
      }
    }
    const marker=stockTabForWrite_(source,SHIPMENT_TAB_536_,SHIPMENT_HEADER_536_);
    const stored=JSON.stringify({items:JSON.parse(manifest),batches:consumed});
    if (stored.length>45000) throw Error('出貨批次太多，請先核對扣庫清單');
    const requests=writeLotQuantities536_(source,changes);
    requests.push(stockAppend_(marker,[[orderId,new Date().toISOString(),stored,email]]));
    Sheets.Spreadsheets.batchUpdate({requests},source.getId());
    invalidateStock536_();
  }
  return lines.map(line=>({updateCells:{start:{sheetId:ledger.getSheetId(),rowIndex:line.row,columnIndex:3},
    rows:[{values:[{userEnteredValue:{boolValue:true}}]}],fields:'userEnteredValue'}}));
}

function writeLotQuantity536_(source, lot, quantity) {
  return writeLotQuantities536_(source,[{lot,quantity}])[0];
}

function writeLotQuantities536_(source, changes) {
  if (!changes.length) return [];
  const sheets=new Map(source.getSheets().map(tab=>[tab.getSheetId(),tab]));
  const plans=changes.map(({lot,quantity})=>{
    const sheet=sheets.get(lot.sheetId);
    if (!sheet) throw Error('庫存批次分頁不存在');
    const row=lot.row+1,end=String.fromCharCode(66+lot.col),qtyColumn=String.fromCharCode(65+lot.col);
    return {sheet,lot,quantity,data:sheetsRange536_(sheet.getName(),'A'+row+':'+end+row),qty:sheetsRange536_(sheet.getName(),qtyColumn+row)};
  });
  const values=Sheets.Spreadsheets.Values.batchGet(source.getId(),{ranges:plans.map(p=>p.data),valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges;
  const formulas=Sheets.Spreadsheets.Values.batchGet(source.getId(),{ranges:plans.map(p=>p.qty),valueRenderOption:'FORMULA'}).valueRanges;
  return plans.map(({sheet,lot,quantity},i)=>{
    const row=values[i].values?.[0]||[],raw=formulas[i].values?.[0]?.[0];
    if ((lot.sku&&row[0]!==lot.sku)||(lot.key&&publicStockIdentity_(...row.slice(0,3))!==lot.key)||
        stockExpiry536_(row[lot.col+1])!==lot.expiry||stockNumber_(row[lot.col])!==lot.qty) throw Error('庫存批次已變更，請重新整理');
    if (typeof raw==='string'&&raw.startsWith('=')) throw Error('庫存批次的數量是公式，請先核對來源');
    return writeRows_(sheet,lot.row,lot.col,[[quantity]]);
  });
}

function listExpiryLots536() {
  requireAdmin_();
  const {state}=productionStockForAdmin_();
  const today=stockToday536_();
  return [...state.pools.values()].flatMap(pool=>pool.lots.map(lot=>{
    const product=state.products.get(pool.id);
    return {sku:pool.id,brand:product.brand,name:product.name,spec:product.spec,quantity:lot.qty,
      expiry:lot.expiry??'',invalid:lot.expiry===undefined,expired:!!lot.expiry&&lot.expiry<today};
  }));
}

function receiveStockLot536(request) {
  const email=requireAdminWrites_();
  if (!request || !Number.isSafeInteger(request.qty) || request.qty<1 || request.qty>100000000 ||
      !/^[a-f0-9-]{36}$/i.test(request.op) || typeof request.sku!=='string' ||
      typeof request.reason!=='string' || !request.reason.trim() || request.reason.length>300) throw Error('進貨欄位不符');
  const expiry=stockExpiry536_(request.expiry);
  if (expiry===undefined || (expiry && expiry<stockToday536_())) throw Error('請輸入正確、未過期的效期，或留空');
  const lock=LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const {state}=productionStockForAdmin_(), src=state.source;
    const product=state.products.get(request.sku);
    if (!product || state.manual.has(request.sku)) throw Error('請使用共用庫存的基礎 SKU，且數量以基礎單位填寫');
    const ops=readOptionalStockTab_(src,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_);
    if (ops.some(x=>x.row[0]===request.op)) return true;
    const stockTab=managedLotsTab536_(src);
    const eventTab=stockTabForWrite_(src,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_);
    const qty=state.pools.get(request.sku)?.qty || 0;
    if (qty + request.qty > 100000000) throw Error('庫存超過可用範圍');
    Sheets.Spreadsheets.batchUpdate({requests:[stockAppend_(stockTab,[[product.sku,product.brand,product.name,product.spec,request.qty,expiry||'']]),
      stockAppend_(eventTab,[[request.op,new Date().toISOString(),request.sku,'進貨批次',qty,qty+request.qty,request.reason,email]])]},src.getId());
    invalidateStock536_();
    return true;
  } finally {lock.releaseLock();}
}

function managedLotsTab536_(source) {
  const sheet=stockTabForWrite_(source,OFFICIAL_STOCK_EXTRA_,OFFICIAL_EXTRA_HEADER_.slice(0,5));
  const col=sheet.getRange(1,6);
  const heading=col.getDisplayValue();
  if (heading && heading!=='有效期限') throw Error('手動庫存 F 欄已有其他用途');
  if (!heading) {col.setValue('有效期限');SpreadsheetApp.flush();}
  return sheet;
}

function sweepExpiredStock536_() {
  const props=PropertiesService.getScriptProperties(), today=stockToday536_();
  if (props.getProperty('PRODUCTION_ADMIN_WRITES')!=='yes' || props.getProperty('V536_EXPIRY_SWEEP_DAY')===today) return;
  const lock=LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (props.getProperty('PRODUCTION_ADMIN_WRITES')!=='yes' || props.getProperty('V536_EXPIRY_SWEEP_DAY')===today) return;
    const book=orderBookForAdmin_(), config=adminStockConfig_();
    const {rows,ix}=publicStockCatalogRows_(props.getProperty('PRODUCT_SHEET_ID'));
    const fresh=freshOrderHeaders536_(book);
    const state=integratedStockState_(config,book,fresh.rows,rows,ix,fresh);
    const requests=[], events=[], review=[];
    for (const pool of state.pools.values()) {
      for (const lot of pool.lots) {
        if (!(lot.qty>0 && lot.expiry && lot.expiry<today)) continue;
        try {requests.push(writeLotQuantity536_(state.source,lot,0));}
        catch (error) {review.push(pool.id+' 第 '+(lot.row+1)+' 列：'+error.message);continue;}
        events.push([Utilities.getUuid(),new Date().toISOString(),pool.id,'過期扣庫',lot.qty,0,
          '效期 '+lot.expiry+'｜分頁 '+lot.sheetId+'，第 '+(lot.row+1)+' 列','V536 自動扣庫']);
      }
    }
    if (requests.length) {
      const logs=stockTabForWrite_(state.source,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_);
      requests.push(stockAppend_(logs,events));
      Sheets.Spreadsheets.batchUpdate({requests},state.source.getId());
      invalidateStock536_();
    }
    props.setProperty('V536_EXPIRY_SWEEP_DAY',today);
    if (review.length) console.error('待人工確認的過期批次：'+review.join('；'));
  } finally {lock.releaseLock();}
}
