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
  if(e?.parameter?.gallery==='1'){
    let gallery;
    try{gallery={ok:true,...(e.parameter.index==='1'?publicDetailIndex_():publicProductDetailMedia_(e.parameter.sku))};}
    catch(error){console.error(error.message);gallery={ok:false,images:[]};}
    return ContentService.createTextOutput(JSON.stringify(gallery)).setMimeType(ContentService.MimeType.JSON);
  }
  let result = {service: 'MaoDo orders', version: 456, release: 'V539.19'};
  if(e?.parameter?.checkout==='1'){
    const {rows,ix}=publicStockCatalogRows_(PropertiesService.getScriptProperties().getProperty('PRODUCT_SHEET_ID'));
    const settings=storeSettings53915_();
    return ContentService.createTextOutput(JSON.stringify({ok:true,freeShipping:settings.pickupFreeShipping,pickupFreeShipping:settings.pickupFreeShipping,homeFreeShipping:settings.homeFreeShipping,weights:[...shippingWeights53915_(rows,ix)]})).setMimeType(ContentService.MimeType.JSON);
  }
  if (e?.parameter?.stock === '1') {
    try {
      result=cachedStock53919_();
      try {result.storefront=storefrontMeta53917_();}catch(error){console.warn(error.message);}
    } catch (error) {
      console.error(error.message);
      result = {ok: false, version: PUBLIC_STOCK_VERSION_, message: '庫存資料暫時無法確認'};
    }
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e){let result;try{
  const body=JSON.parse(e.postData.contents);
  // Keep lookup fields nested so an older endpoint cannot mistake a query for a sale.
  if(body && Object.prototype.hasOwnProperty.call(body,'lookup')){
    const query=body.lookup;
    result=createOrder_({...query,checkOnly:true});
    result.lookupId=query.requestId;
  }else result=createOrder_(body);
}catch(err){result={ok:false,rejected:!!err.publicMessage&&!err.needsSupport,...(err.needsSupport?{needsSupport:true}:{}),message:err.publicMessage||'暫時無法送單，請保留購物車並重試。'};}return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON)}
function reject_(message){const e=new Error(message);e.publicMessage=message;throw e}
// A retry that can never succeed on its own: tell the customer to contact support instead of looping.
function needsSupport_(message,detail){const e=new Error(message+(detail?'｜'+detail:''));e.publicMessage=message;e.needsSupport=true;throw e}
function createOrder_(p){
 if(!p||typeof p.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(p.requestId)||!Array.isArray(p.items)||p.items.length<1||p.items.length>100)reject_('訂單格式不正確');
 const nickname=typeof p.nickname==='string'?p.nickname.trim():'';
 if(!nickname)reject_('請填寫 LINE 暱稱');
 if(nickname.length>80)reject_('LINE 暱稱最多80字');
 const items=p.items.map(x=>{if(!x||typeof x.key!=='string'||x.key.length>1000||!Number.isInteger(x.qty)||x.qty<1||x.qty>999||typeof x.price!=='number'||!Number.isFinite(x.price)||x.price<0)reject_('商品資料不正確');return {key:x.key,qty:x.qty,price:x.price,...(typeof x.preorder==='boolean'?{preorder:x.preorder}:{})}});
 if(new Set(items.map(x=>x.key)).size!==items.length)reject_('商品重複');
 const digest=Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(p.delivery===undefined?[nickname,items]:[nickname,items,p.delivery,p.shippingFee])));
 const props=PropertiesService.getScriptProperties(),orderId=props.getProperty('ORDER_SHEET_ID'),productId=props.getProperty('PRODUCT_SHEET_ID');
 if(!orderId||!productId||orderId===productId)throw Error('Configuration');
 const lock=LockService.getScriptLock();lock.waitLock(20000);
 try{
 const book=SpreadsheetApp.openById(orderId),head=book.getSheetByName('訂單總表'),detail=book.getSheetByName('訂單明細');
 if(head.getRange(1,1,1,12).getDisplayValues()[0].join('|')!=='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要')throw Error('Order schema mismatch');
 const fresh=freshOrderHeaders536_(book);
 const previous=fresh.rows;
 const matchesByRequest=previous.filter(r=>r[10]===p.requestId);
 if(matchesByRequest.length>1)needsSupport_('此訂單需人工核對，請聯繫官方 LINE，並提供送單時間與 LINE 暱稱。','Duplicate request records');
 const old=matchesByRequest[0];
 if(old&&!old[1])needsSupport_('此訂單需人工核對，請聯繫官方 LINE，並提供送單時間與 LINE 暱稱。','Order number missing');
 if(old){if(old[11]!==digest)needsSupport_('送單識別碼已使用，請勿修改原請求；如需協助請聯繫官方 LINE。');return {ok:true,orderNo:old[1],date:orderDate536_(old[2]),count:old[4],total:old[5],shipping:old[6]||'',shippingFee:FEES_[old[6]]??null,grandTotal:typeof old[7]==='number'?old[7]:null}}
 // An order header may be manually removed. Do not create a second order on retry.
 const requestLog='官網送單索引',requestFields=['請求識別碼','訂單編號'];
 if(readOptionalStockTab_(book,requestLog,requestFields).some(x=>x.row[0]===p.requestId))
   needsSupport_('此訂單需人工核對，請聯繫官方 LINE，並提供送單時間與 LINE 暱稱。','Missing order header for existing request');
 if(p.checkOnly===true)return {ok:false,notFound:true};
 if(!['pickup','home'].includes(p.delivery))reject_('請重新整理並選擇配送方式');
 const now=new Date(),date=Utilities.formatDate(now,'Asia/Taipei','yyyy/MM/dd HH:mm:ss'),day=Utilities.formatDate(now,'Asia/Taipei','yyyyMMdd');
 const recent=previous.filter(r=>String(r[1]).startsWith('MD'+day+'-')).length;if(recent>=300)reject_('今日網路接單已達上限，請聯繫官方 LINE');
 const productBook=SpreadsheetApp.openById(productId), hidden=visibility53915_(productBook);
 const rows=productBook.getSheetByName('網站同步').getDataRange().getDisplayValues(),headers=rows.shift();
 const ix={};['商品編號','品牌','商品名稱','規格','上架狀態','群組價格','大分類','商品群組','選項名稱'].forEach(k=>{ix[k]=headers.indexOf(k);if(ix[k]<0)throw Error('Missing column')});
 const map=new Map();rows.forEach(r=>{const id=String(r[ix['商品編號']]||'').trim();if(!id)return;for(const key of ['sku:'+id,JSON.stringify(['品牌','商品名稱','規格'].map(k=>String(r[ix[k]]||'').trim()))]){if(!map.has(key))map.set(key,[]);map.get(key).push(r)}});const resolved=new Set();
 let total=0,count=0;const lines=items.map(x=>{const matches=map.get(x.key)||[];if(matches.length!==1)reject_('商品資料已變更，請重新確認購物車');const r=matches[0],get=k=>String(r[ix[k]]||'').trim();if(resolved.has(get('商品編號')))reject_('商品重複');resolved.add(get('商品編號'));const raw=get('群組價格').replace(/,/g,''),price=Number(raw);const preorder=get('上架狀態')==='預購';if(!productVisible53915_(hidden,get('商品編號'),get('品牌'),get('大分類'),get('商品群組')))reject_('商品已隱藏，請重新確認購物車');if(!['上架','預購'].includes(get('上架狀態'))||(typeof x.preorder==='boolean'&&x.preorder!==preorder)||!raw||!Number.isFinite(price)||price<0||price!==x.price)reject_('商品價格或庫存狀態已變更，請重新確認購物車');const sub=Math.round(price*x.qty*100)/100;total+=sub;count+=x.qty;return [get('商品編號'),get('品牌'),get('商品名稱'),get('規格'),x.qty,price,sub,preorder?'預購':'']});
 const stockLines=stockOrderLines53914_(lines);
 const stock=stockLines.length?publicStockSnapshot_(publicStockConfig_(props),book,previous,rows,ix,fresh):null;
 const stockRows=stock?publicStockReservation_(stock,stockLines):[];
 total=Math.round(total*100)/100;
 const quote=p.delivery===undefined?null:quoteShipping53915_(p.delivery,total,lines,shippingWeights53915_(rows,ix),storeSettings53915_());
 if(quote && quote.fee!==p.shippingFee)reject_('運費已更新，請重新確認購物車');
 const prefix='MD'+day+'-',max=previous.reduce((n,r)=>String(r[1]).startsWith(prefix)?Math.max(n,Number(String(r[1]).slice(prefix.length))||0):n,0);
 const seq=Math.max(max,Number(props.getProperty('SEQ_'+day))||0)+1;props.setProperty('SEQ_'+day,String(seq));const no=prefix+String(seq).padStart(4,'0');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:typeof x==='object'?x:{stringValue:String(x)}}))});
 const n=fresh.activeLength+1;
 const ledgerHeader=['混搭商品編號','配貨品名'];
 const headerEdits=[];
 if(lines.some(line=>line[7]==='預購')) addFulfillmentHeader53914_(headerEdits,detail,8);
 if(stockRows.some(x=>x.length>2)&&JSON.stringify(fresh.bundleHeader)!==JSON.stringify(ledgerHeader)){
   if(fresh.bundleHeader.some(Boolean))throw Error('混搭保留表欄位不符');
   headerEdits.push({updateCells:{start:{sheetId:stock.ledger.getSheetId(),rowIndex:0,columnIndex:4},rows:[row(ledgerHeader)],fields:'userEnteredValue'}});
 }
 const formula='=IF(G'+n+'="","",F'+n+'+SWITCH(G'+n+',"宅配145",145,"賣貨便運費38",38,"面交免運",0,"滿額免運",0,"交貨便60",60,"交貨便免運",0,"宅配免運",0,NA()))';
 const journal=stockTabForWrite_(book,requestLog,requestFields);
 headerEdits.push(stockAppend_(journal,[[p.requestId,no]]));
 if(storeSettings53915_().notifyOrders){
   const queue=stockTabForWrite_(book,MAIL_QUEUE_53919_,MAIL_COLUMNS_53919_);
   headerEdits.push(stockAppend_(queue,[mailEntry53919_(no,count)]));
 }
 // Write the order, items and physical allocations in one batch.
 Sheets.Spreadsheets.batchUpdate({requests:[...headerEdits,{appendCells:{sheetId:head.getSheetId(),rows:[row(['待確認',no,date,nickname,count,total,quote?.label||'',{formulaValue:formula},'','',p.requestId,digest])],fields:'userEnteredValue'}},{appendCells:{sheetId:detail.getSheetId(),rows:lines.map(x=>row([no,...x])),fields:'userEnteredValue'}},
  ...(stockRows.length?[{appendCells:{sheetId:stock.ledger.getSheetId(),rows:stockRows.map(([sku,qty,bundle,component])=>{
    const reservation=row([no,sku,qty]);
    reservation.values.push({userEnteredValue:{boolValue:false},dataValidation:{condition:{type:'BOOLEAN'},strict:true}});
    if (bundle) reservation.values.push(...row([bundle,component]).values);
    return reservation;
  }),fields:'userEnteredValue,dataValidation'}}]:[])]},orderId);
 invalidateStock536_();
 return {ok:true,orderNo:no,date,count,total,shipping:quote?.label||'',shippingFee:quote?.fee??null,grandTotal:quote?.total??null};
 }finally{lock.releaseLock()}
}
function checkSetup(){const p=PropertiesService.getScriptProperties();const a=SpreadsheetApp.openById(p.getProperty('ORDER_SHEET_ID'));const b=SpreadsheetApp.openById(p.getProperty('PRODUCT_SHEET_ID'));if(!a.getSheetByName('訂單總表')||!a.getSheetByName('訂單明細')||!b.getSheetByName('網站同步'))throw Error('Missing tabs');Sheets.Spreadsheets.get(a.getId(),{fields:'spreadsheetId'});console.log('MaoDo setup OK')}


 // V4.1: archive orphan detail rows before removing them, under the order lock.
function installOrderCleanup(){
 requireAdminWrites_();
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
 const rows=readFulfillmentDetails53914_(detail,8);
 // A timer must never remove evidence for an unresolved or manually released hold.
 const reviewFresh=freshOrderHeaders536_(book);
 const protectedIds=new Set(reviewFresh.ledgerRows.map(r=>String(r[0])));
 for(const row of rows) if(row[8]!=='預購') protectedIds.add(String(row[0]));
 const orphan=rows.map((r,i)=>({r,i:i+1})).filter(x=>valid(String(x.r[0]))&&!ids.has(String(x.r[0]))&&!protectedIds.has(String(x.r[0])));
 
 const stamp=Utilities.formatDate(new Date(),'Asia/Taipei','yyyy/MM/dd HH:mm:ss');
 const row=v=>({values:v.map(x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:{stringValue:String(x)}}))});
 const requests=retireHoldReviews53918_(book,reviewFresh);
 if(PropertiesService.getScriptProperties().getProperty('ORDER_ARCHIVE_ENABLED')==='yes') requests.push(...archiveMoves_(book,sources));
 if(orphan.some(x=>x.r[8]==='預購')) addFulfillmentHeader53914_(requests,archive,9);
 if(orphan.length)requests.push({appendCells:{sheetId:archive.getSheetId(),rows:orphan.map(x=>row([stamp,...x.r])),fields:'userEnteredValue'}});
 const existing=new Set(rows.map(r=>String(r[0])));
 const archived=readFulfillmentDetails53914_(archive,9);
 const latest=new Map();
 archived.forEach(r=>{const no=String(r[1]);if(!ids.has(no)||existing.has(no))return;const key=String(r[0]);const prev=latest.get(no);if(!prev||prev.key!==key)latest.set(no,{key,lines:[r.slice(1)]});else prev.lines.push(r.slice(1));});
 const restore=[], restoredIds=new Set();
 for(const h of heads){const no=String(h[1]),batch=latest.get(no);if(!batch)continue;
 // Do not revive an old backup over changed allocations or a partial shipment.
 const allocations=reviewFresh.ledgerRows.filter(r=>r[0]===no);
 if(allocations.length){
   const candidate={validateArchive:true,rows:[h],details:batch.lines,ledgerRows:allocations,decisions:[]};
   if(inspectHolds53918_(candidate).cases.length)continue;
   const paid=allocations.filter(r=>r[3]===true).length;
   if(paid && (paid!==allocations.length||!['已出貨','已完成'].includes(h[0])))continue;
 }
 const qty=batch.lines.reduce((s,r)=>s+Number(r[5]),0),total=batch.lines.reduce((s,r)=>s+Number(r[7]),0);if(qty!==Number(h[4])||Math.abs(total-Number(h[5]))>0.005)continue;restore.push(...batch.lines);restoredIds.add(no);}
 if(new Set(heads.filter(r=>valid(String(r[1]))).map(r=>String(r[1]))).size!==heads.filter(r=>valid(String(r[1]))).length)throw Error('Duplicate order numbers');
 // Delete contiguous blocks from bottom to top so surviving rows shift upward.
 for(let j=orphan.length-1;j>=0;){let end=orphan[j].i+1,start=orphan[j].i;j--;while(j>=0&&orphan[j].i===start-1){start=orphan[j].i;j--}requests.push({deleteDimension:{range:{sheetId:detail.getSheetId(),dimension:'ROWS',startIndex:start,endIndex:end}}})}
 if(restore.length){
 if(restore.some(r=>r[8]==='預購')) addFulfillmentHeader53914_(requests,detail,8);
 requests.push({appendCells:{sheetId:detail.getSheetId(),rows:restore.map(row),fields:'userEnteredValue'}});
 const end=rows.length-orphan.length+restore.length+1;
 requests.push({sortRange:{range:{sheetId:detail.getSheetId(),startRowIndex:1,endRowIndex:end,startColumnIndex:0,endColumnIndex:9},sortSpecs:[{dimensionIndex:0,sortOrder:'ASCENDING'}]}});
 }
 // Remove backups only in the same atomic batch as a verified restoration.
 const removeBackup=archived.map((r,i)=>({no:String(r[1]),i:i+1})).filter(x=>restoredIds.has(x.no)).map(x=>x.i);
 for(let j=removeBackup.length-1;j>=0;){let end=removeBackup[j]+1,start=removeBackup[j];j--;while(j>=0&&removeBackup[j]===start-1){start=removeBackup[j];j--}requests.push({deleteDimension:{range:{sheetId:archive.getSheetId(),dimension:'ROWS',startIndex:start,endIndex:end}}})}
 if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},id);
 invalidateStock536_();
 PropertiesService.getScriptProperties().setProperty('ORDER_SYNC_LAST',stamp);
 }finally{lock.releaseLock()}
}

function onOpen(){SpreadsheetApp.getUi().createMenu('MaoDo 訂單管理').addItem('立即同步訂單及歸檔','syncOrdersNow').addItem('檢查訂單資料一致性','checkOrderConsistency').addItem('查看最後同步時間','showOrderSyncTime').addToUi()}
function orderCleanupOpen(){cleanupOrphanDetails_()}
function orderCleanupTimer(){
  cleanupOrphanDetails_();
  try {sweepExpiredStock536_();} catch (error) {console.error(error.message);}
}
function syncOrdersNow(){
 requireAdminWrites_();
 cleanupOrphanDetails_();
 SpreadsheetApp.getActiveSpreadsheet().toast('同步完成，請查看明細','MaoDo');
}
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
function enableOrderArchive(){
 requireAdminWrites_();
 PropertiesService.getScriptProperties().setProperty('ORDER_ARCHIVE_ENABLED','yes');
 cleanupOrphanDetails_();
 console.log('MaoDo archive enabled');
}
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

function publicStockPending_(orderRows, ledgerRows, bundleHolds = new Set()) {
  const statuses = new Map(orderRows.map(row => [String(row[1]), row[0]]));
  const reserved = new Map();
  let anomalyCount = 0;
  const samples = [];
  for (const [orderNo, sku, qty, reconciled, bundle] of ledgerRows) {
    if (orderNo === '' && sku === '' && qty === '' && reconciled !== true) continue;
    const status = statuses.get(String(orderNo));
    if (!sku || !Number.isSafeInteger(qty) || qty < 1) {
      throw Error('Order stock ledger inconsistent');
    }
    const missingStatus = !status || !String(status).trim();
    if (missingStatus) {
      anomalyCount++;
      if (samples.length < 5) {
        const reason = statuses.has(String(orderNo)) ? '狀態空白' : '找不到訂單';
        samples.push({reason, orderNo, sku, qty, alreadyDeducted: reconciled === true});
      }
    }
    if (!reserved.has(sku)) reserved.set(sku, 0);
    if (status === '已取消' || (reconciled === true && ['已出貨', '已完成'].includes(status))) continue;
    // An orphan stays on hold even after deduction until an operator verifies it.
    if (bundle) bundleHolds.add(bundle);
    const total = reserved.get(sku) + qty;
    if (!Number.isSafeInteger(total)) throw Error('Stock reservations exceed supported range');
    reserved.set(sku, total);
  }
  // One summary line per call keeps the execution log readable when orphans persist.
  if (anomalyCount) console.warn('庫存保留異常 ' + JSON.stringify({count: anomalyCount, samples}));
  return reserved;
}

function publicStockSnapshot_(config, book, orderRows, catalogueRows, ix, fresh) {
  const state=integratedStockState_(config,book,orderRows,catalogueRows,ix,fresh);
  const available = new Map();
  for (const [sku, product] of state.products) {
    const link = state.links.get(sku);
    if(state.blocked.has(sku)){available.set(sku,null);continue;}
    if (link || product.stockCandidate || state.ledgerSkus.has(sku) || state.stopped.has(sku)) {
      available.set(sku, state.stopped.has(sku) ? 0 : !link || link.pool.qty===null ? null : Math.floor(link.pool.available / link.factor));
    }
  }
  for (const [sku,mixed] of state.mixed) available.set(sku,mixed.available);
  return {available, ledger:state.ledger, links:state.links, mixed:state.mixed,products:state.products};
}

function publicStockReservation_(stock,lines) { return stockReservations53913_(stock,lines); }

// A mixed case is a sellable bundle of base SKUs. Keep its allocations in the
// existing order ledger so cancellation and shipment use the same physical stock.
function mixedCaseUnits53913_(option, spec) {
  const text=String(option||'').normalize('NFKC').replace(/\s/g,'');
  if (!/^(?:箱裝\(依現貨搭配\)|綜合口味|箱裝\(綜合口味\))$/.test(text)) return null;
  const size=String(spec||'').normalize('NFKC');
  if (!/箱/.test(size)) return null;
  const counts=[...size.matchAll(/(\d+)\s*(?:入|罐|包|袋|盒)(?!\s*\/\s*單)/g)];
  const units=counts.length===1?Number(counts[0][1]):0;
  return units>1&&units<=999?units:0;
}

function mixedCases53913_(products, stopped, manual, links, reserved) {
  const buckets=new Map(), plans=new Map();
  const weight=p=>String(p.spec).normalize('NFKC').match(/(\d+(?:\.\d+)?)\s*(kg|g)(?![a-z])/i);
  const weightKey=p=>{const m=weight(p);return m?String(Number(m[1])*(m[2].toLowerCase()==='kg'?1000:1)):'';};
  const bucket=p=>JSON.stringify([p.sku.split('-')[0],p.brand,p.category,p.group]);
  for (const p of products.values()) {
    if (!p.group || p.status!=='上架' || !p.spec || /箱|組合|\d+\s*入/.test(p.spec) || manual.has(p.sku) || mixedCaseUnits53913_(p.option,p.spec)!==null) continue;
    const key=bucket(p);
    if (!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(p);
  }
  for (const p of products.values()) {
    const factor=mixedCaseUnits53913_(p.option,p.spec);
    if (factor===null || !p.group || p.status==='隱藏') continue;
    // Existing mapped or counted stock and existing per-SKU holds stay on their original path.
    const old=links.get(p.sku);
    if (manual.has(p.sku)||reserved.get(p.sku)||(old&&old.pool.qty!==null)) continue;
    const peers=buckets.get(bucket(p))||[], target=weightKey(p);
    const sizes=new Set(peers.map(weightKey));
    const members=!factor?[]:peers.filter(x=>!stopped.has(x.sku)&&(target?weightKey(x)===target||(sizes.size===1&&sizes.has('')):sizes.size===1))
      .filter(x=>{const link=links.get(x.sku);return link&&link.pool.id===x.sku&&link.factor===1&&link.pool.qty!==null;})
      .map(x=>x.sku).sort();
    const total=members.reduce((sum,id)=>sum+links.get(id).pool.available,0);
    const available=p.status==='上架'&&!stopped.has(p.sku)&&factor&&Number.isSafeInteger(total)?Math.floor(total/factor):0;
    plans.set(p.sku,{factor,members,available});
  }
  return plans;
}

function stockReservations53913_(stock, lines) {
  const remaining=new Map(), rows=[], bundles=[];
  const balance=pool=>remaining.has(pool.id)?remaining.get(pool.id):pool.available;
  for (const [sku,,name,,qty] of lines) {
    const available=stock.available.get(sku), bundle=stock.mixed.get(sku), link=stock.links.get(sku);
    if ((!link&&!bundle)||!Number.isSafeInteger(available)) reject_('庫存尚待確認：'+name);
    if (qty>available) reject_('可售庫存不足（含共用庫存）：'+name);
    if (bundle) {bundles.push({sku,name,qty,bundle});continue;}
    const units=qty*link.factor, after=balance(link.pool)-units;
    if (!Number.isSafeInteger(after)||after<0) reject_('可售庫存不足（含共用庫存）：'+name);
    remaining.set(link.pool.id,after);
    rows.push([sku,qty]);
  }
  for (const {sku,name,qty,bundle} of bundles.sort((a,b)=>a.bundle.members.length-b.bundle.members.length||a.sku.localeCompare(b.sku))) {
    const members=bundle.members.map(id=>stock.links.get(id).pool);
    const need=qty*bundle.factor;
    if (!Number.isSafeInteger(need)||members.reduce((sum,pool)=>sum+balance(pool),0)<need) reject_('可售庫存不足（含共用庫存）：'+name);
    // Split proportionally to available stock. The stored component counts remain
    // stable if stock changes before fulfillment or a canceled order releases them.
    let left=need, total=members.reduce((sum,pool)=>sum+balance(pool),0);
    for (const pool of members) {
      const before=balance(pool);
      const take=before===total?left:Math.ceil(left*(before/total))||0;
      if (take>0) {
        remaining.set(pool.id,before-take);
        rows.push([pool.id,take,sku,stock.products.get(pool.id).name]);
      }
      left-=take;
      total-=before;
    }
    if (left) throw Error('混搭配貨數量不一致');
  }
  return rows;
}


function publicStockCatalogRows_(productId) {
  const sheet = SpreadsheetApp.openById(productId).getSheetByName('網站同步');
  const rows = sheet.getDataRange().getDisplayValues();
  const headers = rows.shift();
  const ix = {};
  for (const name of ['商品編號', '品牌', '商品名稱', '規格', '大分類', '商品群組', '選項名稱', '上架狀態']) {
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
  return {ok:true,version:PUBLIC_STOCK_VERSION_,release:'V539.19',available:[...snapshot.available],shared:[...snapshot.links]
    .map(([sku,{pool,factor}])=>[sku,pool.id,factor,pool.available]),mixed:[...snapshot.mixed].map(([sku,p])=>[sku,p.factor,p.members])};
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


function requireAdmin_() {
  const settings = PropertiesService.getScriptProperties();
  const allowed = (settings.getProperty('ADMIN_EMAILS') || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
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

function inventoryVersion53919() { requireAdmin_(); return '正式後台 V539.19'; }
function adminSettings() {
  return {email: requireAdmin_(), version: '正式後台 V539.19',
    writable: PropertiesService.getScriptProperties().getProperty('PRODUCTION_ADMIN_WRITES') === 'yes',
    archive: PropertiesService.getScriptProperties().getProperty('ORDER_ARCHIVE_ENABLED') === 'yes',...storeSettings53915_()};
}


function listTestOrders(){
 requireAdmin_();
 const id=PropertiesService.getScriptProperties().getProperty('ORDER_SHEET_ID');
 if(!id)throw Error('請設定正式接單試算表 ID');
 const b=SpreadsheetApp.openById(id),d=b.getSheetByName('訂單明細');
 const heads=b.getSheets().filter(s=>s.getName()==='訂單總表'||/^歷史\(\d+\/\d{2}-\d{2}\)$/.test(s.getName()));
 if(!b.getSheetByName('訂單總表')||!d)throw Error('正式訂單分頁不存在');
 const read=(s,header)=>{const n=header.split('|').length;if(s.getRange(1,1,1,n).getDisplayValues()[0].join('|')!==header)throw Error('欄位不符：'+s.getName());return s.getLastRow()>1?s.getRange(2,1,s.getLastRow()-1,n).getValues():[]};
 const allocations=new Map(),deducted=new Map(),ledger=publicStockLedger_(b);
 for(const [order,sku,qty,paid,bundle,name] of ledger.getLastRow()>1?ledger.getRange(2,1,ledger.getLastRow()-1,6).getValues():[]){
   if(order)deducted.set(String(order),paid===true&&deducted.get(String(order))!==false);
   if(!order||!bundle)continue;
   const key=JSON.stringify([String(order),String(bundle)]);
   if(!allocations.has(key))allocations.set(key,[]);
   allocations.get(key).push(String(name||sku)+' × '+qty);
 }
 const map=new Map();
 for(const r of readFulfillmentDetails53914_(d,8)){if(!r[0])continue;const k=String(r[0]);if(!map.has(k))map.set(k,[]);map.get(k).push({name:String(r[3]),spec:String(r[4]),qty:Number(r[5]),price:Number(r[6]),preorder:r[8]==='預購',mix:allocations.get(JSON.stringify([k,String(r[1])]))||[]});}
 const out=[],seen=new Set();
 for(const s of heads)for(const r of read(s,'訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要')){
 if(!r[1])continue;const k=String(r[1]),m=/^MD(\d{4})(\d{2})\d{2}-\d+$/.exec(k);let warning=!m||seen.has(k)?'單號異常，請核對':!STATES_.includes(r[0])?'訂單狀態待核對':'';
 if(seen.has(k))out.find(o=>o.id===k).warning='單號重複，請核對';
 seen.add(k);
 const items=map.get(k)||[];if(items.reduce((a,x)=>a+x.qty,0)!==Number(r[4])||Math.abs(items.reduce((a,x)=>a+x.qty*x.price,0)-Number(r[5]))>0.005)warning='明細與總表不一致，請核對';
 if(['已完成','已出貨'].includes(r[0])&&(deducted.has(k)?!deducted.get(k):!items.length||items.some(x=>!x.preorder)))
   warning+=(warning?' ｜ ':'')+'缺少扣帳確認，請至庫存管理核對';
 out.push({id:k,warning,date:r[2] instanceof Date?Utilities.formatDate(r[2],'Asia/Taipei','yyyy/MM/dd HH:mm:ss'):String(r[2]),month:m?m[1]+'-'+m[2]:'日期待查',lineName:String(r[3]),status:String(r[0]),items,subtotal:Number(r[5]),shipping:String(r[6]),grandTotal:String(r[7]),payment:String(r[8]),note:String(r[9]),revision:JSON.stringify([r[0],r[6],r[8],r[9],r[5]])});
 }return out.sort((a,b)=>b.id.localeCompare(a.id));
}

const FEES_={'宅配145':145,'賣貨便運費38':38,'面交免運':0,'滿額免運':0,'交貨便60':60,'交貨便免運':0,'宅配免運':0};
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
 const retire=b.getSheetByName(HOLD_LOG_53918_)?retireHoldReviews53918_(b,freshOrderHeaders536_(b),id):[];
 const reconciled=prepareShipment536_(b,id,v[0],draft.status,email);
 Sheets.Spreadsheets.batchUpdate({requests:[req(0,[draft.status]),req(6,[draft.shipping]),{updateCells:{start:{sheetId:s.getSheetId(),rowIndex:n-1,columnIndex:7},rows:[{values:[{userEnteredValue:{formulaValue:formula.includes('交貨便60')?formula:formula.replace('NA()))','"交貨便60",60,"交貨便免運",0,"宅配免運",0,NA()))')}}]}],fields:'userEnteredValue'}},req(8,[draft.payment,draft.note]),...reconciled,...retire]},bid);
 invalidateStock536_();
 return {ok:true};
 }finally{lock.releaseLock()}
}



function productBook_(){const p=PropertiesService.getScriptProperties(),id=p.getProperty('PRODUCT_SHEET_ID');if(!id||id===p.getProperty('ORDER_SHEET_ID'))throw Error('商品表設定錯誤');return SpreadsheetApp.openById(id)}
const PRODUCT_HEADER_='商品編號|品牌|大分類|商品名稱|上架狀態|規格|群組價格|圖片網址|商品介紹|排序|商品群組|選項名稱';
function productTabs_(b){const s=b.getSheetByName('目錄');if(!s)throw Error('缺少目錄');return [...new Set(s.getRange(1,1,s.getLastRow(),1).getDisplayValues().flat().map(x=>x.trim()).filter(Boolean))].map(n=>b.getSheetByName(n)||b.getSheetByName(n+' ')).filter(s=>s&&s.getRange(1,1,1,12).getDisplayValues()[0].join('|')===PRODUCT_HEADER_)}
function listProductsRaw534_(){requireAdmin_();const b=productBook_(),dir=b.getSheetByName('目錄'),names=[...new Set(dir.getRange(1,1,Math.max(1,dir.getLastRow()),1).getDisplayValues().flat().map(x=>x.trim()).filter(Boolean))],tabs=new Set(b.getSheets().map(s=>s.getName())),valid=names.map(n=>tabs.has(n)?n:tabs.has(n+' ')?n+' ':null).filter(Boolean),out=[];if(!valid.length)return out;const metadata=productMetadata_(b),shippingSettings=PropertiesService.getScriptProperties().getProperties();const ranges=valid.map(n=>"'"+n.replace(/'/g,"''")+"'!A:N"),result=Sheets.Spreadsheets.Values.batchGet(b.getId(),{ranges,valueRenderOption:'FORMATTED_VALUE'});for(let j=0;j<valid.length;j++){const rows=result.valueRanges[j].values||[];if(!rows.length||rows[0].slice(0,12).join('|')!==PRODUCT_HEADER_)throw Error('品牌欄位不符：'+valid[j]);const expiry=rows[0][12]==='有效期限';for(let i=1;i<rows.length;i++){const r=Array.from({length:13},(_,k)=>String(rows[i][k]??''));const m=metadata.get(JSON.stringify([valid[j],r[0]]));if(!r[3]||(m?.deleted&&rows[0][13]!=='新增時間'))continue;out.push({created:String(rows[i][13]||m?.created||''),id:r[0],tab:valid[j],brand:speciesBrand5358_(r[0],r[1],valid[j]),category:r[2],name:r[3],status:r[4],on:r[4]==='上架',spec:r[5],price:r[6],img:r[7],description:r[8],sortOrder:r[9],group:r[10],option:r[11],shippingGrams:Number(shippingSettings['SHIP_G_'+r[0]]||0)||'',expiry:expiry?r[12]:'',revision:JSON.stringify(r)})}}return out}
function saveProduct(p){requireAdminWrites_();const lock=LockService.getScriptLock();lock.waitLock(20000);try{const b=productBook_(),s=productTab_(b,p.tab);if(!s)throw Error('品牌分頁不符');const rows=s.getRange(1,1,Math.max(1,s.getLastRow()),13).getDisplayValues();const hits=rows.map((r,i)=>r[0]===p.id&&JSON.stringify(r.slice(0,13))===p.revision?i+1:0).filter(Boolean);if(hits.length!==1)throw Error('商品已變更，請重新整理');const n=hits[0];if(!p.name||!p.category||!['上架','預購','下架','隱藏'].includes(p.status)||!/^\d+(\.\d{1,2})?$/.test(String(p.price)))throw Error('商品欄位不符');const vals=[p.category,p.name,p.status,p.spec,String(p.price),p.img,p.description,p.group,p.option];if(vals.some(x=>typeof x!=='string'||/^\s*=/.test(x)||x.length>10000))throw Error('欄位格式不符');if(p.img&&!/^https:\/\//.test(p.img))throw Error('圖片須為 HTTPS');if(p.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(p.expiry))throw Error('效期格式不符');if(rows[0][12]&&rows[0][12]!=='有效期限')throw Error('M 欄已有其他用途');const cell=x=>({userEnteredValue:{stringValue:x}}),req=(col,v)=>({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:n-1,columnIndex:col},rows:[{values:v}],fields:'userEnteredValue'}});const sortOrder=String(p.sortOrder??'').trim();if(p.sortOrder!==undefined&&!/^\d{1,7}$/.test(sortOrder))throw Error('商品排序請填 0 至 9999999 的整數');
const weight=validateShippingGrams53917_(p.shippingGrams),shippingProps=PropertiesService.getScriptProperties(),weightKey='SHIP_G_'+p.id;
if(p.shippingGrams!==undefined&&p.originalShippingGrams!==undefined&&String(p.originalShippingGrams)!==(shippingProps.getProperty(weightKey)||''))throw Error('配送重量已變更，請重新整理商品後再編輯');
keepStockIdentity53915_(p.id,rows[n-1][1],rows[n-1][3],rows[n-1][5],p.name,p.spec);const requests=[req(2,vals.slice(0,4).map(cell).concat([{userEnteredValue:{numberValue:Number(p.price)}}],vals.slice(5,7).map(cell))),req(10,vals.slice(7).map(cell)),req(12,[cell(p.expiry||'')])];if(p.sortOrder!==undefined)requests.push(req(9,[{userEnteredValue:{numberValue:Number(sortOrder)}}]));if(!rows[0][12])requests.push({updateCells:{start:{sheetId:s.getSheetId(),rowIndex:0,columnIndex:12},rows:[{values:[cell('有效期限')]}],fields:'userEnteredValue'}});Sheets.Spreadsheets.batchUpdate({requests},b.getId());if(p.shippingGrams!==undefined){if(weight)shippingProps.setProperty(weightKey,weight);else shippingProps.deleteProperty(weightKey);}invalidateStock536_();return true}finally{lock.releaseLock()}}


function productBrands(){requireAdmin_();return productTabs_(productBook_()).map(s=>({tab:s.getName(),brand:s.getRange(2,2).getDisplayValue()||s.getName().trim()}))}

function uploadProductImage(data){requireAdminWrites_();const token=PropertiesService.getScriptProperties().getProperty('MAODO_GITHUB_TOKEN');if(!token)throw Error('尚未設定圖片授權');if(typeof data!=='string'||data.length>5500000)throw Error('圖片過大');const bytes=Utilities.base64Decode(data);if(bytes.length<12||bytes.length>4000000||(bytes[0]&255)!==255||(bytes[1]&255)!==216||(bytes[2]&255)!==255)throw Error('僅接受 JPEG');const path='images/products/'+Utilities.getUuid()+'.jpg';const res=UrlFetchApp.fetch('https://api.github.com/repos/Harrison-Chang/MaoDo/contents/'+path,{method:'put',contentType:'application/json',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},payload:JSON.stringify({message:'Add MaoDo product image',content:data,branch:'main'}),muteHttpExceptions:true});if(res.getResponseCode()!==201)throw Error('圖片上傳失敗 HTTP '+res.getResponseCode());return 'https://raw.githubusercontent.com/Harrison-Chang/MaoDo/main/'+path}

function cleanName_(v){v=String(v||'').trim();if(!v||v.length>70||/[\[\]:*?\/\\]/.test(v)||/^\s*[=+@-]/.test(v))throw Error('名稱格式不符');return v}
function catalogMeta(){requireAdmin_();return catalogMetaFast_(productBook_())}
function catalogMetaFast_(b){const dir=b.getSheetByName('目錄'),rows=dir.getRange(1,1,Math.max(1,dir.getLastRow()),3).getDisplayValues(),tabs=new Set(b.getSheets().map(s=>s.getName())),names=[...new Set(rows.map(r=>r[0].trim()).filter(Boolean))].map(n=>tabs.has(n)?n:tabs.has(n+' ')?n+' ':null).filter(Boolean),cats=new Set(),brands=[];const ranges=names.map(n=>"'"+n.replace(/'/g,"''")+"'!A:D");if(ranges.length){const result=Sheets.Spreadsheets.Values.batchGet(b.getId(),{ranges,valueRenderOption:'FORMATTED_VALUE'});result.valueRanges.forEach((v,i)=>{const r=v.values||[];if(r[0]?.[0]!=='商品編號')return;const tab=names[i];brands.push({tab,brand:speciesBrand5358_(r.slice(1).find(x=>x[0])?.[0]||'',PropertiesService.getScriptProperties().getProperty('BRAND_LABEL_'+b.getSheetByName(tab).getSheetId())||r.slice(1).find(x=>x[1])?.[1]||tab.trim(),tab),img:rows.find(x=>x[0].trim()===tab.trim())?.[2]||''});r.slice(1).forEach(x=>{if(x[2])cats.add(x[2])})})}const c=b.getSheetByName('分類管理');const ordered=c?c.getDataRange().getDisplayValues().slice(1).map(r=>r[0]).filter(Boolean):[];return {brands,categories:[...new Set([...ordered,...[...cats].sort()])]}}
function addCategory(name){requireAdminWrites_();name=cleanName_(name);const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_();if(catalogMetaFast_(b).categories.includes(name))throw Error('分類已存在');let s=b.getSheetByName('分類管理');if(!s){s=b.insertSheet('分類管理');s.getRange('A1').setValue('分類名稱')}s.appendRow([name]);return true}finally{l.releaseLock()}}
function renameCategory(oldName,newName){requireAdminWrites_();newName=cleanName_(newName);const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),m=catalogMetaFast_(b);if(trashUses_(b,2,oldName))throw Error('請先處理回收桶中使用此分類的商品');if(!m.categories.includes(oldName)||m.categories.includes(newName))throw Error('分類不存在或名稱重複');let s=b.getSheetByName('分類管理');if(!s){s=b.insertSheet('分類管理');s.getRange('A1').setValue('分類名稱')}const req=[];for(const t of productTabs_(b).concat([s])){const col=t===s?0:2;req.push({findReplace:{find:oldName,replacement:newName,matchEntireCell:true,matchCase:true,range:{sheetId:t.getSheetId(),startRowIndex:1,endRowIndex:t.getMaxRows(),startColumnIndex:col,endColumnIndex:col+1}}})}Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());if(!catalogMetaFast_(b).categories.includes(newName))s.appendRow([newName]);return true}finally{l.releaseLock()}}
function addBrand(name,img){requireAdminWrites_();name=cleanName_(name);img=String(img||'');if(img&&!/^https:\/\//.test(img))throw Error('圖片網址錯誤');const l=LockService.getScriptLock();l.waitLock(20000);try{const b=productBook_(),dir=b.getSheetByName('目錄');if(b.getSheets().some(s=>s.getName().trim().toLowerCase()===name.toLowerCase())||['分類管理','V530_TEST_ONLY'].includes(name))throw Error('品牌名稱重複或保留');const prefixes=new Set(productTabs_(b).flatMap(s=>[s.getRange('A2').getFormula(),...s.getRange(2,1,Math.max(1,s.getLastRow()-1),1).getDisplayValues().flat()]).flatMap(x=>x.match(/M\d+(?=-)/g)||[]));let k=1;while(prefixes.has('M'+String(k).padStart(2,'0')))k++;const prefix='M'+String(k).padStart(2,'0');const id=Math.max(...b.getSheets().map(s=>s.getSheetId()).filter(x=>x<2000000000),530001)+1;const row=dir.getLastRow();if(row>=dir.getMaxRows())throw Error('目錄空間不足');const cell=x=>({userEnteredValue:{stringValue:x}}),formula=x=>({userEnteredValue:{formulaValue:x}});const put=(sid,r,c,v)=>({updateCells:{start:{sheetId:sid,rowIndex:r,columnIndex:c},rows:[{values:v}],fields:'userEnteredValue'}});Sheets.Spreadsheets.batchUpdate({requests:[{addSheet:{properties:{sheetId:id,title:name,gridProperties:{rowCount:1000,columnCount:25,frozenRowCount:1}}}},put(id,0,0,PRODUCT_HEADER_.split('|').concat(['有效期限']).map(cell)),put(id,1,0,[formula('=ARRAYFORMULA(IF(D2:D="","","'+prefix+'-"&TEXT(ROW(D2:D)-1,"0000")))'),cell(name)]),put(id,1,9,[formula('=ARRAYFORMULA(IF(D2:D="","",ROW(D2:D)-1))')]),{setDataValidation:{range:{sheetId:id,startRowIndex:1,endRowIndex:1000,startColumnIndex:4,endColumnIndex:5},rule:{condition:{type:'ONE_OF_LIST',values:['上架','預購','下架','隱藏'].map(x=>({userEnteredValue:x}))},strict:true,showCustomUi:true}}},put(dir.getSheetId(),row,0,[formula('=HYPERLINK("#gid='+id+'","'+name.replace(/"/g,'""')+'")'),formula('=IF(C'+(row+1)+'="","",IMAGE(C'+(row+1)+'))'),cell(img)])]},b.getId());return true}finally{l.releaseLock()}}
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
function addProduct(p){const weight=validateShippingGrams53917_(p.shippingGrams);return productLock_(b=>{const s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');fixed_(b,s);if(!p.name||!p.category||!['上架','預購','下架','隱藏'].includes(p.status)||!/^\d+(\.\d{1,2})?$/.test(String(p.price)))throw Error('商品欄位不符');if(p.img&&!/^https:\/\//.test(p.img))throw Error('圖片網址錯誤');if(p.expiry&&!/^\d{4}-\d{2}-\d{2}$/.test(p.expiry))throw Error('效期格式錯誤');const props=PropertiesService.getScriptProperties(),key='SKU_FIXED_'+s.getSheetId(),seq=JSON.parse(props.getProperty(key)||'null');if(!seq)throw Error('缺少固定編號序列');const id=seq.prefix+'-'+String(seq.next).padStart(4,'0'),order=seq.next++;props.setProperty(key,JSON.stringify(seq));const n=fixedRow_(s);if(n>s.getMaxRows())s.insertRowsAfter(s.getMaxRows(),1);Sheets.Spreadsheets.batchUpdate({requests:[writeRows_(s,n-1,0,[[id,PropertiesService.getScriptProperties().getProperty('BRAND_LABEL_'+s.getSheetId())||s.getName().trim(),p.category,p.name,p.status,p.spec,Number(p.price),p.img,p.description,order,p.group,p.option,p.expiry,new Date().toISOString()]])]},b.getId());if(weight)props.setProperty('SHIP_G_'+id,weight);return true})}
function deleteProduct(p){updateProductFieldsBatch_([{tab:p.tab,id:p.id,revision:p.revision,trash:true}]);return true;}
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
 SpreadsheetApp.flush();CacheService.getScriptCache().remove('maoDo:storefront-brands:53917');return catalogMetaFast_(b);
})}

function setProductStatus(p,status){return productLock_(b=>{if(!['上架','預購','下架','隱藏'].includes(status))throw Error('狀態不符');const s=productTab_(b,p.tab);if(!s)throw Error('品牌不存在');const rows=s.getRange(2,1,Math.max(1,s.getLastRow()-1),13).getDisplayValues();const hits=rows.map((r,i)=>r[0]===p.id&&r[3]?i:-1).filter(i=>i>=0);if(hits.length!==1||JSON.stringify(rows[hits[0]])!==p.revision)throw Error('商品已變更，請重新整理');const n=hits[0];s.getRange(n+2,5).setValue(status);SpreadsheetApp.flush();const updated=s.getRange(n+2,1,1,13).getDisplayValues()[0];return {status:updated[4],revision:JSON.stringify(updated)};})}

function batchProductStatus(items){
  if(!Array.isArray(items))throw Error('批次數量不符');
  return updateProductFieldsBatch_(items.map(({tab,id,revision,status})=>({tab,id,revision,changes:{status}})));
}
function batchEditProducts5397(items){return updateProductFieldsBatch_(items);}
function batchEditProducts53912(items){return updateProductFieldsBatch_(items,true);}
function updateProductFieldsBatch_(items,detailed=false){
  return productLock_(book=>{
    const {requests,trashRows,trashSheets,already,weights}=prepareProductBatch53912_(book,items);
    for(const sheet of trashSheets)fixed_(book,sheet);
    if(trashRows.length)requests.push(stockAppend_(bin_(book),trashRows));
    if(requests.length)Sheets.Spreadsheets.batchUpdate({requests},book.getId());
    if(Object.keys(weights).length)PropertiesService.getScriptProperties().setProperties(weights);
    if(trashRows.length)invalidateStock536_();
    return detailed?{updated:items.length-trashRows.length-already.length,trashed:trashRows.length,already:already.length}:items.length;
  });
}
function inspectProductTrash53912(items){
  requireAdmin_();
  if(!Array.isArray(items)||items.some(item=>item?.trash!==true))throw Error('請提供待刪除商品');
  const {trashRows,already}=prepareProductBatch53912_(productBook_(),items);
  return {count:trashRows.length,already:already.length};
}
function prepareProductBatch53912_(book,items){
    if(!Array.isArray(items)||!items.length||items.length>1000)throw Error('批次數量不符');
    const groups=new Map(),seen=new Set(),requests=[],trashRows=[],trashSheets=[],conflicts=[],already=[],removing=[];
    for(const item of items){
      const key=JSON.stringify([item.tab,item.id]);
      if(seen.has(key))throw Error('重複商品：'+item.id);
      seen.add(key);
      if(!groups.has(item.tab))groups.set(item.tab,[]);
      groups.get(item.tab).push(item);
    }
    const checkingTrash=items.some(item=>item.trash===true);
    const weights={},shippingSettings=items.some(item=>Object.prototype.hasOwnProperty.call(item.changes||{},'shippingGrams'))?PropertiesService.getScriptProperties().getProperties():{};
    const bin=checkingTrash?book.getSheetByName('商品回收桶'):null;
    const archived=new Set();
    if(bin){
      for(const [key,tab,,snapshot] of bin.getDataRange().getDisplayValues().slice(1)){
        if(key&&snapshot)archived.add(JSON.stringify([tab,JSON.parse(snapshot)[0]]));
      }
    }
    const usesCategory=items.some(item=>Object.prototype.hasOwnProperty.call(item.changes||{},'category'));
    const categories=usesCategory?new Set(catalogMetaFast_(book).categories):null;
    for(const [tab,products] of groups){
      const sheet=productTab_(book,tab);
      if(!sheet)throw Error('品牌不存在');
      const hasTrash=products.some(product=>product.trash===true);
      const lastRow=Math.max(2,sheet.getLastRow());
      const rows=readFreshRows536_(book,tab,'A2:N'+lastRow,14,'FORMATTED_VALUE').map(row=>row.map(value=>String(value??'')));
      const countBefore=trashRows.length;
      const range=sheet.getRange(2,1,lastRow-1,14);
      const raw=hasTrash?range.getValues():null;
      for(const product of products){
        const hits=rows.map((row,i)=>row[0]===product.id&&row[3]?i:-1).filter(i=>i>=0);
        if(!hits.length&&product.trash===true&&archived.has(JSON.stringify([tab,product.id]))){already.push(product.id);continue;}
        if(hits.length!==1||JSON.stringify(rows[hits[0]].slice(0,13))!==product.revision){conflicts.push(product.id);continue;}
        if(product.trash===true){
          const i=hits[0],value=rows[i].slice();
          value[6]=raw[i][6];value[9]=raw[i][9];
          removing.push(product.id);
          trashRows.push([Utilities.getUuid(),tab,new Date().toISOString(),JSON.stringify(value)]);
          requests.push({updateCells:{range:{sheetId:sheet.getSheetId(),startRowIndex:i+1,endRowIndex:i+2,startColumnIndex:0,endColumnIndex:14},fields:'userEnteredValue'}});
          continue;
        }
        const fields=Object.entries(product.changes||{});
        if(!fields.length)throw Error('缺少商品欄位');
        for(const [key,value] of fields){
          if(key==='price'&&typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100000000&&/^\d+(\.\d{1,2})?$/.test(String(value))){
            requests.push(writeRows_(sheet,hits[0]+1,6,[[value]]));
          }else if(key==='status'&&['上架','預購','下架','隱藏'].includes(value)){
            requests.push(writeRows_(sheet,hits[0]+1,4,[[value]]));
          }else if(key==='category'&&categories?.has(value)&&value&&!/^\s*=/.test(value)){
            requests.push(writeRows_(sheet,hits[0]+1,2,[[value]]));
          }else if(key==='shippingGrams'&&typeof value==='string'){
            const weightKey='SHIP_G_'+product.id;
            if(String(product.originalShippingGrams??'')!==(shippingSettings[weightKey]||'')){conflicts.push(product.id);continue;}
            weights[weightKey]=validateShippingGrams53917_(value);
          }else throw Error(product.id+' 的商品欄位不符');
        }
      }
      if(trashRows.length>countBefore)trashSheets.push(sheet);
    }
    if(conflicts.length)throw Error('以下商品已變更，整批尚未儲存：'+conflicts.join('、'));
    if(removing.length){
      const {state}=productionStockForAdmin_(),blocked=[];
      for(const id of removing){try{ensureNoPublicReservation_(id,state);}catch(error){blocked.push(id+' '+error.message);}}
      if(blocked.length)throw Error('以下商品暫不能移入垃圾桶：'+blocked.join('；'));
    }
    return {requests,trashRows,trashSheets,already,weights};
}
function batchAddProducts(tab,items){return productLock_(b=>batchAddProductsLocked533_(b,tab,items))}
function validateBatchProduct5359_(product, meta) {
  if (!product || !product.name || !meta.categories.includes(product.category) ||
      !['上架', '預購', '下架', '隱藏'].includes(product.status) ||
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

function editBrandLabel(tab,oldName,name,img,hidden){return productLock_(b=>{name=cleanName_(name);const s=productTab_(b,tab),m=catalogMetaFast_(b),brand=m.brands.find(x=>x.tab===tab);if(!s||!brand||brand.brand!==oldName)throw Error('品牌已變更，請重新整理');if(m.brands.some(x=>x.tab!==tab&&x.brand.trim().toLowerCase()===name.toLowerCase()))throw Error('品牌名稱已存在');if(img&&!/^https:\/\//.test(img))throw Error('圖片網址錯誤');const dir=b.getSheetByName('目錄'),hits=dir.getRange(1,1,dir.getLastRow(),1).getDisplayValues().map((r,i)=>r[0].trim()===tab.trim()?i:-1).filter(i=>i>=0);if(hits.length!==1)throw Error('品牌目錄不唯一，需先修正重複資料');const rows=s.getRange(2,1,Math.max(1,s.getLastRow()-1),4).getDisplayValues(),req=[];if(name!==oldName){for(let i=0;i<rows.length;i++)if(rows[i][3])req.push(writeRows_(s,i+1,1,[[name]]));const t=b.getSheetByName('商品回收桶');if(t&&t.getLastRow()>1){const rr=t.getDataRange().getDisplayValues();for(let i=1;i<rr.length;i++)if(rr[i][0]&&rr[i][1]===tab){const data=JSON.parse(rr[i][3]);data[1]=name;req.push(writeRows_(t,i,3,[[JSON.stringify(data)]]))}}}if(img!==brand.img)req.push(writeRows_(dir,hits[0],2,[[img]]));if(req.length)Sheets.Spreadsheets.batchUpdate({requests:req},b.getId());PropertiesService.getScriptProperties().setProperty('BRAND_LABEL_'+s.getSheetId(),name);if(typeof hidden==='boolean'){writeVisibility53915_(b,visibilityKey53915_('brand',name,''),hidden);if(name!==oldName&&visibility53915_(b).has(visibilityKey53915_('brand',oldName,'')))writeVisibility53915_(b,visibilityKey53915_('brand',oldName,''),false);}invalidateStock536_();return true})}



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
  const data=fresh || freshOrderHeaders536_(orders);
  const {ledger}=data;
  const review=inspectHolds53918_(data);
  const ledgerRows=review.active;
  // Keep the same public SKU coverage for cancelled/released lines without reserving stock.
  const ledgerSkus=new Set(data.ledgerRows.map(r=>r[1]).filter(Boolean));
  const bundleHolds = new Set();
  const reserved = publicStockPending_(orderRows, ledgerRows, bundleHolds);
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
  const aliases=PropertiesService.getScriptProperties().getProperties();
  for (const row of catalogueRows) {
    const sku=String(row[ix['商品編號']]||'').trim();
    if (!sku) continue;
    if (products.has(sku)) throw Error('正式商品 SKU 重複：'+sku);
    const brand=row[ix['品牌']],name=row[ix['商品名稱']],spec=row[ix['規格']];
    const currentKey=publicStockIdentity_(brand,name,spec);
    const priorKey=aliases['STOCK_SOURCE_'+sku];
    const key=priorKey&&physical.has(priorKey)?priorKey:currentKey;
    count.set(key,(count.get(key)||0)+1);
    const category=String(row[ix['大分類']]||'').trim(), group=String(row[ix['商品群組']]||'').trim();
    const option=String(row[ix['選項名稱']]||'').trim(), status=String(row[ix['上架狀態']]||'').trim();
    products.set(sku,{sku,key,brand:String(brand||'').trim(),name,spec,category,group,option,status,stockCandidate:physical.has(key)||extra.has(sku)||manual.has(sku)});
  }
  const candidates=new Map();
  for(const product of products.values()){
    if(physical.has(product.key)||manual.has(product.sku)||!product.group)continue;
    const name=String(product.name||'').trim(),prefix=product.group.trim();
    const alternatives=[prefix+' '+name];
    if(name.startsWith(prefix+' ')) alternatives.push(name.slice(prefix.length).trim());
    const found=[...new Set(alternatives.map(value=>publicStockIdentity_(product.brand,value,product.spec)))].filter(key=>physical.has(key)&&!count.has(key));
    if(found.length===1){if(!candidates.has(found[0]))candidates.set(found[0],[]);candidates.get(found[0]).push(product);}
  }
  for(const [key,matching] of candidates){if(matching.length===1){matching[0].key=key;matching[0].stockCandidate=true;count.set(key,1);}}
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
  const mixed=mixedCases53913_(products,stopped,manual,links,reserved);
  // Quarantine the full shared pool and any mixed offer using it.
  const blocked=review.blocked;
  if(review.unknown||[...blocked].some(id=>!products.has(id))) {
    for(const id of products.keys()) blocked.add(id);
  }
  for(const id of blocked) {
    const link=links.get(id);
    if(link) link.pool.blocked=true;
    for(const member of mixed.get(id)?.members||[]) links.get(member).pool.blocked=true;
  }
  for(const [id,link] of links) if(link.pool.blocked) {
    blocked.add(id);
    link.pool.available=0;
  }
  for(const [id,plan] of mixed) if(blocked.has(id)||plan.members.some(id=>blocked.has(id))) {
    blocked.add(id);
    plan.available=null;
  }
  return {source,ledger,ledgerSkus,reserved,stopped,manual,products,pools,links,mixed,bundleHolds,blocked};
}

function productionStockForAdmin_() {
  const orderBook=orderBookForAdmin_();
  const fresh=freshOrderHeaders536_(orderBook);
  const raw=listProductsRaw534_();
  const ix={'商品編號':0,'品牌':1,'商品名稱':2,'規格':3,'大分類':4,'商品群組':5,'選項名稱':6,'上架狀態':7};
  const rows=raw.map(p=>[p.id,p.brand,p.name,p.spec,p.category,p.group,p.option,p.status]);
  return {raw,state:integratedStockState_(adminStockConfig_(),orderBook,fresh.rows,rows,ix,fresh)};
}

function adminStockLinks_(state) {
  const links=new Map();
  for (const [sku,link] of state.links) {
    if (link.pool.qty===null||state.blocked.has(sku)) continue;
    links.set(sku,{sku,id:link.pool.id,factor:link.factor,available:Math.floor(link.pool.available/link.factor)});
  }
  return links;
}

function recentAdminStockEvents5344() {
  requireAdmin_();
  const source=SpreadsheetApp.openById(adminStockConfig_().sourceId);
  return adminStockEvents_(source);
}

function adminStockEvents_(source) {
  return readOptionalStockTab_(source,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_)
    .slice(-100).reverse().map(({row})=>row.map(String));
}

function stockCatalog5344(includeEvents=true) {
  requireAdmin_();
  const {raw,state}=productionStockForAdmin_(), links=adminStockLinks_(state);
  const stocks=[...state.pools.values()].filter(pool=>pool.qty!==null).map(({id,qty,held,revision})=>({id,qty,held,revision}));
  const logs=includeEvents===false?[]:adminStockEvents_(state.source);
  const products=raw.map(p=>{
    const bundle=state.mixed.get(p.id), link=bundle?{sku:p.id,available:bundle.available,factor:bundle.factor,mixed:true}:links.get(p.id)||null, manualStop=state.stopped.has(p.id);
    const status=p.status==='上架' && (manualStop || (link && link.available===0)) ? '下架' : p.status;
    return {...p,sku:p.id,holdBlocked:state.blocked.has(p.id),link,manualStop,status,rawStatus:p.status,...(bundle?{mixedCase:true,effectiveStatus:status,mixedAvailable:bundle.available}:{})};
  });
  const pending=products.filter(p=>!p.link).map(p=>[p.brand,p.name,p.spec,'','尚未盤點']);
  return {products,stocks,links:[...links.values()],logs,pending,duplicateSku:0};
}

function listProducts5344() {
  const {raw,state}=productionStockForAdmin_();
  return raw.map(p=>{
    const bundle=state.mixed.get(p.id);
    return bundle?{...p,mixedCase:true,effectiveStatus:p.status==='上架'&&bundle.available===0?'下架':p.status,mixedAvailable:bundle.available}:p;
  });
}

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
function initializeSku533({sku,qty,reason,expiry,op}) { return stockApply532({id:sku,sku,type:'新增',qty,reason,expiry,op:op||Utilities.getUuid()}); }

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
      if(state.blocked.has(sku)) throw Error('訂單保留待核對');
      if (state.mixed.has(sku)) throw Error('混搭箱庫存由單品換算，請調整同組單品');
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
      if(reason==='修正'&&next>(previous??0))throw Error('修正不可增加庫存，請改用進貨：'+id);
      const today=stockToday536_(),expiry=stockExpiry536_(item.expiry),edits=item.expiryEdits;
      const lotOffset=lotChanges.length;
      if(edits&&(reason!=='修正'||previous===null||!pool||pool.revision!==edits.revision))throw Error('請重新讀取現有批次效期：'+id);
      if(expiry===undefined||(expiry&&expiry<today))throw Error('新增庫存請填寫正確、未過期的效期');
      if(expiry){
        if(next<=(previous??0))throw Error('有效期限僅適用於新增的庫存數量：'+id);
        entries.push([id,product.brand,product.name,product.spec,next-(previous??0),expiry]);
      } else if (previous===null) {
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
      let availableAfter=next;
      if(edits){
        const update=prepareStockExpiryEdits536_(book,pool,edits.changes,today,lotChanges.slice(lotOffset));
        requests.push(...update.requests);availableAfter=update.next;
      }
      const action=edits&&next===previous?'效期編輯':item.type;
      events.push([op,new Date().toISOString(),id,action,previous??'',availableAfter,edits?reason+'（批次效期）':reason,email]);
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
    if (state.blocked.has(sku)||state.blocked.has(id)||!state.products.has(sku)||state.manual.has(sku)||state.mixed.has(sku)||state.links.get(sku)?.pool.qty!=null||state.reserved.get(sku)||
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

function ensureNoPublicReservation_(sku,state=productionStockForAdmin_().state) {
  if (state.blocked.has(sku)||state.reserved.get(sku)||state.bundleHolds.has(sku)||state.links.get(sku)?.pool.held) throw Error('此商品或共用庫存仍有訂單保留');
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
  const audit=book.getSheetByName(HOLD_LOG_53918_);
  const extra=[sheetsRange536_('訂單明細','A:I')];
  if(audit) extra.push(sheetsRange536_(HOLD_LOG_53918_,'A:G'));
  const response=Sheets.Spreadsheets.Values.batchGet(book.getId(),{
    ranges:[...tabs.map(tab=>sheetsRange536_(tab,'A:L')),sheetsRange536_(ledger.getName(),'A:F'),...extra],valueRenderOption:'UNFORMATTED_VALUE'});
  if (response.valueRanges?.length!==tabs.length+1+extra.length) throw Error('訂單分頁讀取不全');
  const decisions=audit?sheetRows536_(response.valueRanges.pop(),7):[];
  if(audit&&decisions.shift()?.join('|')!==HOLD_FIELDS_53918_.slice(0,7).join('|')) throw Error('核對紀錄欄位不符');
  const [fields,...details]=sheetRows536_(response.valueRanges.pop(),9);
  if(fields?.slice(0,8).join('|')!=='訂單編號|商品編號|品牌|商品名稱|規格|數量|單價|小計'||(fields[8]&&fields[8]!=='出貨類型')) throw Error('明細欄位不符');
  let activeLength;
  const rows=response.valueRanges.slice(0,-1).flatMap((range,i)=>{
    const [head,...body]=sheetRows536_(range,12);
    if (!head||head.join('|')!==ORDER_HEADER_) throw Error('訂單欄位不符：'+tabs[i]);
    if (tabs[i]==='訂單總表') activeLength=body.length+1;
    return body;
  });
  if (!activeLength) throw Error('找不到訂單總表');
  const [header,...ledgerRows]=sheetRows536_(response.valueRanges.at(-1),6);
  if (!header||header.slice(0,4).join('|')!==PUBLIC_STOCK_LEDGER_HEADERS_.join('|')) throw Error('訂單保留表欄位不符');
  return {rows,activeLength,ledger,ledgerRows,details,decisions,bundleHeader:header.slice(4)};
}

function orderDate536_(value) {
  if (value instanceof Date) return Utilities.formatDate(value,'Asia/Taipei','yyyy/MM/dd HH:mm:ss');
  if (typeof value==='number') {
    return Utilities.formatDate(new Date(STOCK_EPOCH_+Math.round(value*STOCK_DAY_MS_)),'UTC','yyyy/MM/dd HH:mm:ss');
  }
  return String(value);
}

const STOCK_CACHE_53919_='maoDo:public-stock:53919b';
function cachedStock53919_(){
  const cache=CacheService.getScriptCache(),key=STOCK_CACHE_53919_,owner=key+':owner';
  const lock=LockService.getScriptLock(),token=Utilities.getUuid();
  // Only the lock holder replaces the pointer. Each reader can safely release its own lease.
  const lease=id=>key+':'+id+':lease';
  const busy=()=>{const id=cache.get(owner);return !!id&&!!cache.get(lease(id));};
  let claimed=false;
  for(let n=0;n<20;n++){
    const hit=cache.get(key);
    if(hit)return JSON.parse(hit);
    if(!busy()&&lock.tryLock(100)){
      try{
        const ready=cache.get(key);
        if(ready)return JSON.parse(ready);
        if(!busy()){
          cache.put(lease(token),'1',30);
          cache.put(owner,token,30);
          claimed=true;
          break;
        }
      }finally{lock.releaseLock();}
    }
    Utilities.sleep(250);
  }
  if(!claimed){
    const ready=cache.get(key);
    if(ready)return JSON.parse(ready);
    throw Error('庫存更新中，請稍後重試');
  }
  try{
    const result=publicStockGet_();
    const locked=lock.tryLock(250);
    try{
      if(cache.get(owner)!==token||!cache.get(lease(token)))throw Error('庫存已變更，請重新確認');
      // A competing order may own the lock. Never publish an unlocked snapshot to other readers.
      if(locked)cache.put(key,JSON.stringify(result),12);
      return result;
    }finally{if(locked)lock.releaseLock();}
  }finally{cache.remove(lease(token));}
}
function invalidateStock536_() {
  try {const c=CacheService.getScriptCache();c.remove(STOCK_CACHE_53919_+':owner');c.remove(STOCK_CACHE_53919_);}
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
  const transitioning = status !== '已出貨' && nextStatus === '已出貨';
  const fresh=transitioning?freshOrderHeaders536_(book):null;
  const reservation=transitioning?ledgerLinesForShipment536_(book,orderId,fresh):null;
  if(transitioning&&inspectHolds53918_(fresh).cases.some(c=>c.no===orderId)) throw Error('訂單保留或明細異常，請先核對');
  if(transitioning&&!reservation.lines.length){
    const detail=book.getSheetByName('訂單明細');
    const items=readFulfillmentDetails53914_(detail,8).filter(r=>String(r[0])===orderId);
    const head=fresh.rows.find(r=>String(r[1])===orderId);
    if(preorderOnlyShipment53914_(items,head)) return [];
    throw Error('此筆舊單沒有庫存保留紀錄，請先核對商品與數量');
  }
  const config = adminStockConfig_();
  const source = SpreadsheetApp.openById(config.sourceId);
  const prior = shipmentMarker536_(source,orderId);
  if (prior && transitioning === false && status !== '已出貨') throw Error('此單已扣庫，請重新提交已出貨以完成上一筆操作');
  if(nextStatus==='已完成' && status==='已出貨'){
    const f=freshOrderHeaders536_(book);
    const rows=f.ledgerRows.filter(r=>r[0]===orderId);
    const onlyPreorder=preorderOnlyShipment53914_(f.details.filter(r=>r[0]===orderId),f.rows.find(r=>r[1]===orderId));
    if(rows.length?rows.some(r=>r[3]!==true):!onlyPreorder)throw Error('尚未確認出貨扣帳，請先核對庫存紀錄');
  }
  if (!transitioning) {
    if (nextStatus === '已完成' && status !== '已出貨') throw Error('請先確認出貨與扣庫，再完成訂單');
    return [];
  }

  const {ledger,lines}=reservation;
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
      if (state.blocked.has(sku)||!link || link.pool.qty===null) throw Error('缺少可出貨庫存對應：'+sku);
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

function stockExpiryEditor536(sku){
  requireAdmin_();
  const {state}=productionStockForAdmin_(),pool=state.links.get(sku)?.pool;
  if(!pool)return {lots:[]};
  return {revision:pool.revision,lots:pool.lots.map((lot,index)=>({index,qty:lot.qty,expiry:lot.expiry??'',invalid:lot.expiry===undefined}))};
}
function saveStockExpiryEditor536(request){
  const email=requireAdminWrites_();
  if(!request||!Array.isArray(request.changes)||!request.changes.length||!/^[a-f0-9-]{36}$/i.test(request.op))throw Error('效期欄位不符');
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try{
    const {state}=productionStockForAdmin_(),pool=state.links.get(request.sku)?.pool,book=state.source;
    if(readOptionalStockTab_(book,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_).some(x=>x.row[0]===request.op))return true;
    if(!pool||pool.revision!==request.revision)throw Error('庫存批次已變更，請重新載入');
    const {requests,next}=prepareStockExpiryEdits536_(book,pool,request.changes,stockToday536_());
    const events=stockTabForWrite_(book,OFFICIAL_STOCK_EVENTS_,OFFICIAL_EVENT_HEADER_);
    requests.push(stockAppend_(events,[[request.op,new Date().toISOString(),pool.id,'效期編輯',pool.qty??'',next,'編輯 '+request.changes.length+' 筆批次效期',email]]));
    Sheets.Spreadsheets.batchUpdate({requests},book.getId());invalidateStock536_();
    return true;
  }finally{lock.releaseLock();}
}

function prepareStockExpiryEdits536_(book,pool,changes,today,lotChanges=[]){
  if(pool.blocked) throw Error('訂單保留待核對');
  if(!Array.isArray(changes)||!changes.length||changes.length>pool.lots.length)throw Error('效期欄位不符');
  const sheets=new Map(book.getSheets().map(sheet=>[sheet.getSheetId(),sheet]));
  const dates=new Map(),quantities=new Map(lotChanges.map(({lot,quantity})=>[lot,quantity]));
  const requests=changes.map(({index,expiry:value})=>{
    const lot=pool.lots[index],expiry=stockExpiry536_(value);
    if(!Number.isSafeInteger(index)||!lot||dates.has(index)||typeof value!=='string'||expiry===undefined)throw Error('批次或日期無效');
    const sheet=sheets.get(lot.sheetId),cell=sheet.getRange(lot.row+1,lot.col+2);
    if(cell.getFormula()||stockExpiry536_(cell.getValue())!==lot.expiry)throw Error('效期欄位已變更或是公式，請重新載入');
    dates.set(index,expiry);
    return writeRows_(sheet,lot.row,lot.col+1,[[expiry||'']]);
  });
  const lots=pool.lots.map((lot,index)=>({...lot,qty:quantities.get(lot)??lot.qty,expiry:dates.has(index)?dates.get(index):lot.expiry}));
  const next=eligibleLots536_(lots,today).reduce((sum,lot)=>sum+lot.qty,0);
  if(next<pool.held)throw Error('變更後的有效庫存低於已保留數量');
  return {requests,next};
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
    if (!product || state.manual.has(request.sku) || state.mixed.has(request.sku)) throw Error('請使用共用庫存的基礎 SKU，且數量以基礎單位填寫');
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

const DETAIL_MEDIA_TAB_='商品詳情圖片';
const DETAIL_MEDIA_HEADER_=['商品編號','圖片與註解'];
function validDetailSku_(sku){return typeof sku==='string'&&/^[A-Za-z0-9]{1,16}-[A-Za-z0-9-]{1,24}$/.test(sku);}
function detailMediaItems_(items){
  if(!Array.isArray(items)||items.length>20)throw Error('最多可設定 20 張詳情圖片');
  return items.map(item=>{
    const url=typeof item?.url==='string'?item.url.trim():'';
    const caption=typeof item?.caption==='string'?item.caption.trim():'';
    if(url.length>1600||!/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?#][^\s\\]*)?$/i.test(url))throw Error('請使用有效的 HTTPS 圖片網址');
    if(caption.length>240)throw Error('每張圖片註解最多 240 個字');
    return {url,caption};
  });
}
function detailMediaRows_(book){
  if(!book.getSheetByName(DETAIL_MEDIA_TAB_))return [];
  const rows=readFreshRows536_(book,DETAIL_MEDIA_TAB_,'A:B',2);
  if(rows.shift()?.join('|')!==DETAIL_MEDIA_HEADER_.join('|'))throw Error('詳情圖片資料表欄位不符');
  return rows;
}

const DETAIL_TOKEN_PROPERTY_='MAODO_GALLERY_GITHUB_TOKEN';
function detailKey_(row){
  const group=String(row[10]||'').trim();
  return group?'group:'+JSON.stringify([row[0].split('-')[0],row[2],group]):row[0];
}
function detailTarget_(book,request){
  if(!validDetailSku_(request?.sku))throw Error('商品資料無效');
  const sheet=productTab_(book,request.tab);
  const matching=sheet?.getRange(1,1,Math.max(1,sheet.getLastRow()),12).getDisplayValues().filter(row=>row[0]===request.sku)||[];
  if(matching.length!==1)throw Error('商品已變更，請重新整理');
  return detailKey_(matching[0]);
}
function detailContent_(value){
  const saved=value?JSON.parse(value):{description:'',images:[]};
  return Array.isArray(saved)?{description:'',images:detailMediaItems_(saved),cover:''}:{description:String(saved.description||''),images:detailMediaItems_(saved.images),cover:saved.cover?detailMediaItems_([{url:saved.cover}])[0].url:''};
}
function productDetailMedia(request){
  requireAdmin_();
  const book=productBook_(),key=detailTarget_(book,request);
  const revision=detailMediaRows_(book).find(row=>row[0]===key)?.[1]||'';
  return {key,revision,...detailContent_(revision),uploadReady:!!PropertiesService.getScriptProperties().getProperty(DETAIL_TOKEN_PROPERTY_)};
}
function saveProductDetailMedia(request){
  return productLock_(book=>{
    const key=detailTarget_(book,request);
    if(key!==request.key)throw Error('商品群組已變更，請重新開啟再儲存');
    const images=detailMediaItems_(request.images),description=String(request.description||'').trim();
    if(description.length>4000)throw Error('商品介紹最多 4000 個字');
    const cover=request.cover?detailMediaItems_([{url:request.cover}])[0].url:'';
    const value=images.length||description||cover?JSON.stringify({description,images,cover}):'';
    const rows=detailMediaRows_(book),index=rows.findIndex(row=>row[0]===key);
    if(String(rows[index]?.[1]||'')!==request.revision)throw Error('商品詳情已變更，請重新開啟再儲存');
    if(index<0&&!value)return true;
    let sheet=book.getSheetByName(DETAIL_MEDIA_TAB_);
    if(!sheet){sheet=book.insertSheet(DETAIL_MEDIA_TAB_);sheet.getRange(1,1,1,2).setValues([DETAIL_MEDIA_HEADER_]);SpreadsheetApp.flush();}
    const write=index<0?stockAppend_(sheet,[[key,value]]):writeRows_(sheet,index+1,0,[[key,value]]);
    Sheets.Spreadsheets.batchUpdate({requests:[write]},book.getId());
    return true;
  });
}
function publicDetailIndex_(){
  const book=productBook_(),media=new Map(detailMediaRows_(book).filter(row=>row[1]));
  const records=[],members=[],ids=new Map();
  const add=key=>{
    if(ids.has(key))return ids.get(key);
    let index=-1;
    if(media.has(key)){
      try{index=records.length;records.push(detailContent_(media.get(key)));}catch{index=-1;}
    }
    ids.set(key,index);return index;
  };
  if(media.size){
    for(const row of listedDetailRows_(book)){
      const individual=add(row[0]),key=detailKey_(row),shared=key===row[0]?-1:add(key);
      if(individual>=0||shared>=0)members.push([row[0],shared,individual]);
    }
  }
  return {records,members};
}
function listedDetailRows_(book){
  const publicRows=readFreshRows536_(book,'網站同步','A:L',12),titles=publicRows[0];
  if(titles?.[0]!=='商品編號'||titles?.[4]!=='上架狀態'||titles?.[10]!=='商品群組')throw Error('公開商品欄位不符');
  const hidden=visibility53915_(book);
  return publicRows.slice(1).filter(row=>row[0]&&['上架','預購','下架'].includes(row[4])&&productVisible53915_(hidden,row[0],row[1],row[2],row[10]));
}
function publicProductDetailMedia_(requested){
  const skus=[...new Set(String(requested||'').split(',').slice(0,60).filter(validDetailSku_))];
  const result={description:'',images:[],cover:''};
  if(!skus.length)return result;
  const book=productBook_();
  const media=new Map(detailMediaRows_(book).filter(row=>row[1]));
  if(!media.size)return result;
  const listed=new Map(listedDetailRows_(book).map(row=>[row[0],row]));
  const fromKey=key=>{try{return detailContent_(media.get(key));}catch{return {description:'',images:[]};}};
  const items=skus.filter(sku=>listed.has(sku));
  if(!items.length)return result;
  const groupKey=detailKey_(listed.get(items[0]));
  const shared=groupKey!==items[0]?fromKey(groupKey):result;
  if(shared.description)result.description=shared.description;
  result.cover=shared.cover||items.map(sku=>fromKey(sku).cover).find(Boolean)||'';
  if(shared.images.length)return {...result,images:shared.images};
  const seen=new Set();
  for(const sku of items){
    const item=fromKey(sku);
    if(!result.description&&item.description)result.description=item.description;
    for(const image of item.images){
      if(seen.has(image.url))continue;
      seen.add(image.url);result.images.push(image);
      if(result.images.length===20)return result;
    }
  }
  return result;
}
function uploadProductDetailImage(request){
  requireAdminWrites_();
  const {sku,tab,assetId,data}=request||{};
  if(!validDetailSku_(sku)||typeof assetId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(assetId))throw Error('商品或圖片資料不符');
  const token=PropertiesService.getScriptProperties().getProperty(DETAIL_TOKEN_PROPERTY_);
  if(!token)throw Error('正式後台尚未設定圖片上傳授權');
  if(typeof data!=='string'||data.length>800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))throw Error('圖片超過上傳限制');
  const bytes=Utilities.base64Decode(data);
  if(bytes.length<12||bytes.length>600000||(bytes[0]&255)!==255||(bytes[1]&255)!==216||(bytes[2]&255)!==255)throw Error('只接受已轉換的 JPEG 圖片');
  const sheet=productTab_(productBook_(),tab);
  if(!sheet||sheet.getRange(2,1,Math.max(1,sheet.getLastRow()-1),1).getDisplayValues().filter(row=>row[0]===sku).length!==1)throw Error('商品已變更，請重新整理');
  const path='images/product-details/'+sku+'/'+assetId+'.jpg';
  const github='https://api.github.com/repos/Harrison-Chang/MaoDo/contents/'+path;
  const headers={Authorization:'Bearer '+token,Accept:'application/vnd.github+json'};
  const response=UrlFetchApp.fetch(github,{method:'put',contentType:'application/json',headers,
    payload:JSON.stringify({message:'Upload MaoDo product detail image',content:data,branch:'main'}),muteHttpExceptions:true});
  const status=response.getResponseCode();
  if(status===409||status===422){
    const existing=UrlFetchApp.fetch(github+'?ref=main',{headers,muteHttpExceptions:true});
    if(existing.getResponseCode()!==200||JSON.parse(existing.getContentText()).content?.replace(/\s/g,'')!==data){
      throw Error('圖片檔案未儲存，可重試（HTTP '+status+'）');
    }
  }else if(status!==201)throw Error('圖片上傳失敗（HTTP '+status+'）');
  return 'https://raw.githubusercontent.com/Harrison-Chang/MaoDo/main/'+path;
}

function stockOrderLines53914_(lines) {
  return lines.filter(line=>line[7]!=='預購');
}

function readFulfillmentDetails53914_(sheet, legacyWidth) {
  const header=sheet.getRange(1,legacyWidth+1).getDisplayValue();
  if (header && header!=='出貨類型') throw Error('出貨類型欄位不符：'+sheet.getName());
  return sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,legacyWidth+1).getValues():[];
}

function addFulfillmentHeader53914_(requests,sheet,columnIndex) {
  const header=sheet.getRange(1,columnIndex+1).getDisplayValue();
  if (header==='出貨類型') return;
  if (header) throw Error('出貨類型欄位不符：'+sheet.getName());
  requests.push({updateCells:{start:{sheetId:sheet.getSheetId(),rowIndex:0,columnIndex},rows:[{values:[{userEnteredValue:{stringValue:'出貨類型'}}]}],fields:'userEnteredValue'}});
}

function preorderOnlyShipment53914_(items, head) {
  return Boolean(head&&items.length&&items.every(r=>r[8]==='預購'&&Number.isSafeInteger(r[5])&&r[5]>0)&&items.reduce((n,r)=>n+r[5],0)===Number(head[4])&&Math.abs(items.reduce((n,r)=>n+Number(r[7]),0)-Number(head[5]))<=0.005);
}


function visibility53915_(book) {
  const sheet=book.getSheetByName('商城可見性');
  const rows=sheet&&sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,2).getDisplayValues():[];
  return new Set(rows.filter(([key,status])=>key && status==='隱藏').map(([key])=>key));
}
function visibilityKey53915_(type, brand, sku, category, group) {
  return type==='brand'?JSON.stringify(['brand',speciesBrand5358_(sku,brand,'').trim()]):JSON.stringify(['group',String(sku).split('-')[0],String(category).trim(),String(group).trim()]);
}
function productVisible53915_(hidden,sku,brand,category,group){
  return !hidden.has(visibilityKey53915_('brand',brand,sku))&&!hidden.has(visibilityKey53915_('group',brand,sku,category,group));
}
function getStoreVisibility53915(){ requireAdmin_();return [...visibility53915_(productBook_())]; }
function setStoreVisibility53915(type, target, hidden){
  if(!['brand','group'].includes(type)||typeof target!=='string'||typeof hidden!=='boolean')throw Error('隱藏設定格式錯誤');
  return productLock_(book=>{
    const key=type==='brand'?visibilityKey53915_('brand',target,''):null;
    const matched=type==='group'?listProductsRaw534_().find(p=>p.id===target&&p.group):null;
    if(type==='group'&&!matched)throw Error('商品群組已變更，請重新整理');
    if(type==='brand'&&!catalogMetaFast_(book).brands.some(x=>x.brand===target))throw Error('找不到品牌');
    const id=key||visibilityKey53915_('group',matched.brand,matched.id,matched.category,matched.group);
    writeVisibility53915_(book,id,hidden);
    SpreadsheetApp.flush();invalidateStock536_();return [...visibility53915_(book)];
  });
}
function storeSettings53915_(){
  const props=PropertiesService.getScriptProperties();
  const saved=props.getProperty('FREE_SHIPPING_NTD');
  const home=props.getProperty('HOME_FREE_SHIPPING_NTD');
  const pickupFreeShipping=saved===null?2500:Number(saved);
  return {freeShipping:pickupFreeShipping,pickupFreeShipping,homeFreeShipping:home===null?5000:Number(home),notifyOrders:props.getProperty('ORDER_EMAIL_NOTIFY')!=='no'};
}
function saveStoreSettings53915(draft){
  requireAdminWrites_();
  const pickup=draft?.pickupFreeShipping??draft?.freeShipping;
  const home=draft?.homeFreeShipping??storeSettings53915_().homeFreeShipping;
  if(!draft||![pickup,home].every(amount=>Number.isSafeInteger(amount)&&amount>=0&&amount<=10000000)||typeof draft.notifyOrders!=='boolean')throw Error('請輸入有效的免運金額');
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try{PropertiesService.getScriptProperties().setProperties({FREE_SHIPPING_NTD:String(pickup),HOME_FREE_SHIPPING_NTD:String(home),ORDER_EMAIL_NOTIFY:draft.notifyOrders?'yes':'no'});invalidateStock536_();return storeSettings53915_();}finally{lock.releaseLock();}
}
function weightSpec53915_(spec){
  const source=String(spec||'').normalize('NFKC');
  const match=source.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)(?:\s*(?:~|～|至|[-–—])\s*(\d+(?:\.\d+)?))?\s*(kg|公斤|公克|克|g)(?![a-z])/i);
  if(!match)return null;
  const grams=Math.ceil(Math.max(Number(match[1]),Number(match[2]||match[1]))*(/kg|公斤/i.test(match[3])?1000:1));
  return Number.isSafeInteger(grams)&&grams>0?grams:null;
}
function shippingWeights53915_(rows,ix){
  const props=PropertiesService.getScriptProperties().getProperties();
  const items=rows.filter(r=>r[ix['商品編號']]).map(r=>{
    const sku=String(r[ix['商品編號']]).trim(), spec=String(r[ix['規格']]||'').normalize('NFKC');
    const key=visibilityKey53915_('group',r[ix['品牌']],sku,r[ix['大分類']],r[ix['商品群組']]||'');
    const matches=[...spec.matchAll(/(\d+)\s*(?:入|罐|包|袋|盒)(?!\s*\/\s*單)/g)];
    const packedWeight=spec.match(/(?:kg|公斤|公克|克|g)\s*[*×x]\s*([1-9]\d*)(?![\d.])/i);
    const multiplier=packedWeight?Number(packedWeight[1]):matches.length===1?Number(matches[0][1]):null;
    const weight=weightSpec53915_(spec),isCase=/箱|組合/.test(spec)||multiplier>1;
    return {sku,spec,key,group:String(r[ix['商品群組']]||'').trim(),weight,isCase,multiplier};
  });
  const unitWeights=new Map();
  for(const p of items){
    if(!p.group||p.isCase||!p.weight)continue;
    if(!unitWeights.has(p.key))unitWeights.set(p.key,new Set());
    unitWeights.get(p.key).add(p.weight);
  }
  return new Map(items.map(p=>{
    const explicit=Number(props['SHIP_G_'+p.sku]||0);
    if(explicit>0)return [p.sku,explicit];
    const weights=unitWeights.get(p.key),weight=p.weight||(weights?.size===1?[...weights][0]:null);
    let grams=p.isCase?(p.multiplier&&weight?weight*p.multiplier:null):p.weight;
    if(p.isCase&&p.weight&&/整箱|每箱|箱重|總重/.test(p.spec))grams=p.weight;
    return [p.sku,Number.isSafeInteger(grams)&&grams>0?grams:null];
  }));
}
function auditShippingWeights53917(){
  requireAdmin_();
  const {rows,ix}=publicStockCatalogRows_(PropertiesService.getScriptProperties().getProperty('PRODUCT_SHEET_ID'));
  const weights=shippingWeights53915_(rows,ix);
  const missing=rows.filter(r=>weights.get(String(r[ix['商品編號']]).trim())===null).map(r=>({
    id:String(r[ix['商品編號']]).trim(), brand:r[ix['品牌']], name:r[ix['商品名稱']],
    spec:r[ix['規格']], status:r[ix['上架狀態']]
  }));
  return {total:weights.size,missing};
}
function validateShippingGrams53917_(value){
  const weight=String(value??'').trim();
  if(weight&&(!/^\d+$/.test(weight)||Number(weight)<1||Number(weight)>1000000))throw Error('配送重量須為 1 至 1000000 公克');
  return weight;
}
function quoteShipping53915_(delivery,subtotal,lines,weights,settings){
  if(!['pickup','home'].includes(delivery))reject_('請選擇配送方式');
  let grams=0,unknown=false;
  for(const [sku,,,,qty] of lines){const weight=weights.get(sku);if(weight===null||weight===undefined)unknown=true;else grams+=weight*qty;}
  if(delivery==='pickup'&&grams>9000)reject_('已超過交貨便 9 公斤上限，請改宅配或拆單');
  if(delivery==='pickup'&&unknown)reject_('部分商品重量待確認，請選擇宅配');
  const threshold=delivery==='pickup'?settings.pickupFreeShipping:settings.homeFreeShipping;
  const free=subtotal>=threshold,fee=free?0:delivery==='pickup'?60:145;
  const label=delivery==='pickup'?(free?'交貨便免運':'交貨便60'):(free?'宅配免運':'宅配145');
  return {label,fee,total:Math.round((subtotal+fee)*100)/100};
}
const MAIL_QUEUE_53919_='官網訂單通知';
const SENT_MARK_53919_='MAIL_SENT_';
const MAIL_COLUMNS_53919_=['訂單編號','件數','狀態','嘗試次數','更新毫秒','領取編號','結果'];
function mailJobs53919_(book){
  return readOptionalStockTab_(book,MAIL_QUEUE_53919_,MAIL_COLUMNS_53919_);
}
function mailEntry53919_(no,count){
  return [no,count,'待寄',0,Date.now(),'',''];
}
function orderMailSummary53919(){
  requireAdmin_();
  const jobs=mailJobs53919_(orderBookForAdmin_()).reverse();
  const counts={};
  for(const {row} of jobs) counts[row[2]]=(counts[row[2]]||0)+1;
  const warnings=[],props=PropertiesService.getScriptProperties();
  if(!(props.getProperty('ADMIN_EMAILS')||'').split(',').some(x=>/^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(x.trim())))warnings.push('沒有有效的通知收件人，待寄通知不會寄出');
  if(jobs.some(x=>x.row[2]==='待寄'&&Date.now()-Number(x.row[4])>600000))warnings.push('有待寄通知超過 10 分鐘，請檢查觸發器、收件人與每日配額');
  if(jobs.some(x=>x.row[2]==='失敗'&&Number(x.row[3])>=3))warnings.push('有通知失敗滿 3 次，不會自動再試');
  if(counts['待查'])warnings.push('有 '+counts['待查']+' 筆通知待人工核對，不會自動重寄');
  return {counts,warnings,attention:jobs.filter(x=>x.row[2]!=='已寄').slice(0,50).map(x=>[x.row[0],x.row[2],x.row[6]])};
}

// Owner-only worker. Exclude this block from the visitor-executed admin snapshot.
function installMailWorker53919(){
  requireAdminWrites_();
  if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='runMailWorker53919_'))
    ScriptApp.newTrigger('runMailWorker53919_').timeBased().everyMinutes(1).create();
}
function mailLocked53919_(fn,waitMs=3000){
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(waitMs))return null;
  try{return fn(orderBookForAdmin_());}finally{lock.releaseLock();}
}
function runMailWorker53919_(){
  const enabled=storeSettings53915_().notifyOrders;
  const props=PropertiesService.getScriptProperties(), settings=props.getProperties();
  const recipients=[...new Set((settings.ADMIN_EMAILS||'').split(',').map(x=>x.trim()).filter(x=>/^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(x)))];
  if(enabled&&!recipients.length)console.warn("沒有有效的通知收件人，請檢查 ADMIN_EMAILS");
  const quota=MailApp.getRemainingDailyQuota();
  const claimed=mailLocked53919_(book=>{
    const jobs=mailJobs53919_(book),seen=new Set(jobs.map(x=>x.row[0]));
    const legacy=Object.keys(settings).filter(k=>/^PENDING_MAIL_MD\d{8}-\d+$/.test(k));
    const imports=[];
    for(const key of legacy){
      const {orderNo,count}=JSON.parse(settings[key]);
      if('PENDING_MAIL_'+orderNo!==key)throw Error('舊通知單號不符');
      if(!seen.has(orderNo))imports.push(mailEntry53919_(orderNo,count));
    }
    if(imports.length){
      const queue=stockTabForWrite_(book,MAIL_QUEUE_53919_,MAIL_COLUMNS_53919_);
      Sheets.Spreadsheets.batchUpdate({requests:[stockAppend_(queue,imports)]},book.getId());
    }
    for(const key of legacy)props.deleteProperty(key);
    if(!jobs.length)return [];
    const tab=book.getSheetByName(MAIL_QUEUE_53919_), edits=[],selected=[],now=Date.now();
    const limit=enabled&&recipients.length?Math.min(10,Math.floor(quota/recipients.length)):0;
    const duplicate=new Set(),ids=new Set(),reconciled=[];
    for(const {row:[id]} of jobs){if(ids.has(id))duplicate.add(id);ids.add(id);}
    for(const {row:[id,count,status,attempt,time,claim],index} of jobs){
      if(status==='已寄'||status==='待查')continue;
      // Send succeeded but the write-back lost the lock race: the marker is lock-free, so reconcile here.
      if(!duplicate.has(id)&&status==='寄送中'&&claim&&settings[SENT_MARK_53919_+claim]===id){
        edits.push(writeRows_(tab,index,2,[['已寄',attempt,now,'','已交寄，未驗證收件（補寫）']]));
        reconciled.push(SENT_MARK_53919_+claim);
        continue;
      }
      if(status==='失敗'&&attempt>=3){
        edits.push(writeRows_(tab,index,2,[['待查',attempt,now,'','寄送前檢查已失敗 3 次，請人工核對']]));
      }else if(duplicate.has(id)||!/^MD\d{8}-\d+$/.test(id)||(status==='寄送中'&&now-time>900000)){
        edits.push(writeRows_(tab,index,2,[['待查',attempt,now,'','請核對寄件備份與單號']]));
      }else if((status==='待寄'||(status==='失敗'&&attempt<3&&now-time>=60000))&&selected.length<limit){
        const token=Utilities.getUuid();
        edits.push(writeRows_(tab,index,2,[['寄送中',attempt+1,now,token,'']]));
        selected.push({id,count,token,attempt:attempt+1});
      }
    }
    if(edits.length)Sheets.Spreadsheets.batchUpdate({requests:edits},book.getId());
    for(const key of reconciled)props.deleteProperty(key);
    return selected;
  });
  for(const item of claimed||[]){
    let status='待查',note='請核對實際寄件結果';
    try{
      if(!storeSettings53915_().notifyOrders||MailApp.getRemainingDailyQuota()<recipients.length){
        status=item.attempt>=3?'待查':'失敗';note='寄送前暫停或配額不足';
      }else{
        MailApp.sendEmail({to:recipients.join(','),subject:'MaoDo 新訂單 '+item.id,body:'收到新訂單 '+item.id+'，共 '+item.count+' 件。請登入 MaoDo 管理中心查看訂單。'});
        status='已寄';note='已交寄，未驗證收件';
        try{props.setProperty(SENT_MARK_53919_+item.token,item.id);}catch(error){console.warn('寄送標記失敗 '+item.id);}
      }
    }catch(error){console.warn('通知結果待查 '+item.id);}
    const saved=mailLocked53919_(book=>{
      const jobs=mailJobs53919_(book).filter(x=>x.row[0]===item.id);
      if(jobs.length!==1||jobs[0].row[2]!=='寄送中'||jobs[0].row[5]!==item.token)return true;
      const tab=book.getSheetByName(MAIL_QUEUE_53919_);
      Sheets.Spreadsheets.batchUpdate({requests:[writeRows_(tab,jobs[0].index,2,[[status,item.attempt,Date.now(),'',note]])]},book.getId());
      return true;
    },20000);
    if(saved)try{props.deleteProperty(SENT_MARK_53919_+item.token);}catch(error){}
    else console.warn('通知結果稍後補寫 '+item.id);
  }
}
// End owner-only worker.


function keepStockIdentity53915_(sku,brand,oldName,oldSpec,nextName,nextSpec){
  const previous=publicStockIdentity_(brand,oldName,oldSpec);
  if(previous===publicStockIdentity_(brand,nextName,nextSpec))return;
  const settings=PropertiesService.getScriptProperties(),property='STOCK_SOURCE_'+sku;
  const {state}=productionStockForAdmin_();
  // Keep the source key of a uniquely matched physical lot when editing its display identity.
  const pools=state.pools.get(sku)?.lots||[];
  const matched=pools.find(lot=>lot.key);
  if(matched)settings.setProperty(property,matched.key);
}

function writeVisibility53915_(book,id,hidden){
    let sheet=book.getSheetByName('商城可見性');
    if(!sheet){sheet=book.insertSheet('商城可見性');sheet.getRange(1,1,1,2).setValues([['對象','顯示狀態']]);}
    const rows=sheet.getDataRange().getDisplayValues();
    const index=rows.findIndex(r=>r[0]===id);
    if(index>=0)sheet.getRange(index+1,2).setValue(hidden?'隱藏':'顯示');
    else sheet.appendRow([id,hidden?'隱藏':'顯示']);
}

function verifyOrderMail53916(){
  requireAdmin_();
  console.log('MaoDo 寄信已可用，今日剩餘的收件人額度：'+MailApp.getRemainingDailyQuota());
}



function campaignRecords53917_(){
  const properties=PropertiesService.getScriptProperties().getProperties();
  return Object.keys(properties).filter(key=>/^MAODO_CAMPAIGN_[a-f0-9-]{36}$/.test(key))
    .map(key=>JSON.parse(properties[key])).sort((a,b)=>b.updatedAt-a.updatedAt);
}
function campaignEntranceEnabled53917_(){
  return PropertiesService.getScriptProperties().getProperty('MAODO_CAMPAIGN_ENTRANCE')!=='no';
}
function listStoreCampaigns53917(){
  requireAdmin_();
  const records=campaignRecords53917_();
  return {campaigns:records.filter(c=>!c.archivedAt),archivedCampaigns:records.filter(c=>c.archivedAt),entranceEnabled:campaignEntranceEnabled53917_()};
}
function saveCampaignEntrance53917(enabled){
  requireAdminWrites_();
  if(typeof enabled!=='boolean')throw Error('活動入口設定無效');
  PropertiesService.getScriptProperties().setProperty('MAODO_CAMPAIGN_ENTRANCE',enabled?'yes':'no');
  return {entranceEnabled:enabled};
}
function campaignDay53917_(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const time=Date.parse(value+'T00:00:00+08:00');
  return Number.isFinite(time)&&new Date(time+8*3600000).toISOString().slice(0,10)===value?time:null;
}
function saveStoreCampaign53917(draft){
  requireAdminWrites_();
  const name=String(draft?.name??'').trim(),details=String(draft?.details??'').trim();
  const start=String(draft?.start??''),end=String(draft?.end??'');
  const id=String(draft?.id||Utilities.getUuid()),skus=Array.isArray(draft?.skus)?[...new Set(draft.skus)]:[];
  if(!/^[a-f0-9-]{36}$/.test(id)||!name||name.length>80||details.length>500||typeof draft.enabled!=='boolean')throw Error('請確認活動名稱及說明');
  if((start&&campaignDay53917_(start)===null)||(end&&campaignDay53917_(end)===null)||(start&&end&&start>end))throw Error('請確認活動起訖日期');
  if(!skus.length||skus.length>200||skus.some(sku=>typeof sku!=='string'||!/^[A-Z0-9-]{1,32}$/.test(sku)))throw Error('請選擇 1 至 200 項商品規格');
  return productLock_(book=>{
    const props=PropertiesService.getScriptProperties(),key='MAODO_CAMPAIGN_'+id;
    const raw=props.getProperty(key),current=raw?JSON.parse(raw):null;
    if(current?.archivedAt||(current?.revision||'')!==(draft.revision||''))throw Error('活動已更新，請重新開啟活動設定');
    if(!current&&campaignRecords53917_().filter(c=>!c.archivedAt).length>=12)throw Error('最多可建立 12 個活動');
    const known=new Set(listProductsRaw534_().map(p=>p.id));
    if(skus.some(sku=>!known.has(sku)))throw Error('有商品已移除，請重新選擇');
    const record={id,name,details,start,end,enabled:draft.enabled,skus,revision:Utilities.getUuid(),updatedAt:Date.now()};
    const value=JSON.stringify(record);
    if(Utilities.newBlob(value).getBytes().length>8500)throw Error('活動資料太大，請減少商品或縮短說明');
    props.setProperty(key,value);
    return record;
  });
}
function setStoreCampaignArchived53917(id,revision,archive){
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||typeof revision!=='string'||typeof archive!=='boolean')throw Error('活動資料不符');
  return productLock_(()=>{
    const props=PropertiesService.getScriptProperties(),key='MAODO_CAMPAIGN_'+id;
    const raw=props.getProperty(key),current=raw?JSON.parse(raw):null;
    if(!current||current.revision!==revision||Boolean(current.archivedAt)===archive)throw Error('活動已更新，請重新開啟活動設定');
    if(!archive&&campaignRecords53917_().filter(c=>!c.archivedAt).length>=12)throw Error('已有 12 個活動，請先刪除一個再還原');
    current.enabled=false;
    current.updatedAt=Date.now();
    current.revision=Utilities.getUuid();
    if(archive)current.archivedAt=current.updatedAt;
    else delete current.archivedAt;
    props.setProperty(key,JSON.stringify(current));
    return true;
  });
}
function permanentlyDeleteStoreCampaign53917(id,revision){
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||typeof revision!=='string')throw Error('活動資料不符');
  return productLock_(()=>{
    const props=PropertiesService.getScriptProperties(),key='MAODO_CAMPAIGN_'+id;
    const raw=props.getProperty(key),record=raw?JSON.parse(raw):null;
    if(!record?.archivedAt||record.revision!==revision)throw Error('活動狀態已變更，請重新開啟活動設定');
    props.deleteProperty(key);
    return true;
  });
}
function storefrontMeta53917_(){
  const cache=CacheService.getScriptCache(),key='maoDo:storefront-brands:53917';
  const saved=cache.get(key);
  let brands=saved?JSON.parse(saved):null;
  if(!brands){
    const sheet=productBook_().getSheetByName('目錄');
    brands=sheet.getRange(1,1,Math.max(1,sheet.getLastRow()),3).getDisplayValues()
      .map(([name,unused,img])=>[name.trim(),img.trim()]).filter(([name])=>name&&!['品牌','品牌名稱','目錄'].includes(name));
    cache.put(key,JSON.stringify(brands),10);
  }
  const now=Date.now();
  const campaigns=(campaignEntranceEnabled53917_()?campaignRecords53917_():[]).filter(c=>!c.archivedAt&&c.enabled&&(!c.start||campaignDay53917_(c.start)<=now)&&(!c.end||now<campaignDay53917_(c.end)+86400000))
    .map(({id,name,details,start,end,skus})=>({id,name,details,start,end,skus}));
  return {brands,campaigns};
}

// 1B: append-only decisions. Keep the original allocation and deduction flag.
// Missing audit sheet, changed evidence or a recovered status => normal holds apply.
const HOLD_LOG_53918_='異常保留核對';
const HOLD_FIELDS_53918_=['訂單編號','操作','核對摘要','事件','時間','管理者','原因','明細與保留備份'];
function holdHash53918_(value) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(value)));
}

function holdGroups53918_(fresh) {
  const groups=new Map();
  function group(id) {
    const no=String(id);
    if(!groups.has(no)) groups.set(no,{no,heads:[],details:[],lines:[]});
    return groups.get(no);
  }
  for(const row of fresh.rows) if(row[1]) group(row[1]).heads.push(row);
  for(const row of fresh.details) if(row[0]) group(row[0]).details.push(row);
  for(const row of fresh.ledgerRows) {
    if(row[0]==='' && row[1]==='' && row[2]==='' && row[3]!==true && !row[4] && !row[5]) continue;
    group(row[0]).lines.push(row);
  }
  for(const row of fresh.decisions) if(row[0]) group(row[0]).last=row;
  return groups;
}

function inspectHolds53918_(fresh) {
  const cases=[], blocked=new Set(), active=[];
  let unknown=false;
  for(const g of holdGroups53918_(fresh).values()) {
    const {no,heads,details,lines,last}=g, head=heads[0], status=head?.[0];
    const missing=!head || !String(status||'').trim();
    const reasons=[];
    if(!lines.length && !details.length && !last && !head?.[4]) continue;
    if(!lines.length && !details.length && last && !head) {
      cases.push({no,lines,details,reasons:['核對後原始資料遺失，請查備份'],eligible:false,released:false,last,signature:''});
      unknown=true;
      continue;
    }
    if(!fresh.validateArchive && heads.length===1 && status==='已取消') continue;
    if(!fresh.validateArchive && heads.length===1 && ['已完成','已出貨'].includes(status) && lines.every(r=>r[3]===true)) continue;
    const normal=details.filter(r=>r[8]!=='預購');
    if(!lines.length && details.length && !normal.length && !last && (!head||preorderOnlyShipment53914_(details,head))) continue;
    if(!/^MD\d{8}-\d+$/.test(no)) reasons.push('訂單編號無效');
    if(heads.length>1) reasons.push('訂單編號重複');
    if(!missing && !STATES_.includes(status)) reasons.push('訂單狀態無效');
    const invalid=lines.filter(([,sku,q,paid])=>typeof sku!=='string'||!sku.trim()||sku!==sku.trim()||
      !Number.isSafeInteger(q)||q<1||![true,false,''].includes(paid));
    if(invalid.length) reasons.push('保留 SKU、數量或扣帳欄位無效');
    if(lines.some(r=>r[3]===true)&&lines.some(r=>r[3]!==true)) reasons.push('部分已扣帳');
    if(head && details.length && (details.reduce((n,r)=>n+Number(r[5]),0)!==Number(head[4])||
       !(Math.abs(details.reduce((n,r)=>n+Number(r[7]),0)-Number(head[5]))<=0.005))) reasons.push('明細與總表不符');
    const want=new Map(), actual=new Map();
    for(const [,sku,,,,q] of normal) want.set(sku,(want.get(sku)||0)+q);
    for(const [,sku,q,,bundle] of lines) if(!bundle) actual.set(sku,(actual.get(sku)||0)+q);
    if(details.length && ([...want].some(([sku,q])=>!sku||!Number.isSafeInteger(q)||q<1||
       (!lines.some(r=>r[4]===sku)&&actual.get(sku)!==q))||
       [...actual].some(([sku,q])=>want.get(sku)!==q)||lines.some(r=>r[4]&&!want.has(r[4]))))
      reasons.push('明細與保留不符');
    for(const sku of new Set(lines.map(r=>r[4]).filter(Boolean))) {
      const spec=details.find(d=>d[1]===sku)?.[4];
      const units=mixedCaseUnits53913_('綜合口味',spec);
      if(spec && (!units || lines.filter(r=>r[4]===sku).reduce((n,r)=>n+r[2],0)!==want.get(sku)*units))
        reasons.push('混搭配貨不完整');
    }
    if(lines.length && !details.length && head?.[4]) reasons.push('明細缺失');
    if(!lines.length) reasons.push('缺少保留列');
    if(['已出貨','已完成'].includes(status)&&lines.some(r=>r[3]!==true)) reasons.push('已出貨或已完成，尚未確認扣帳');
    const bad=reasons.some(reason=>reason!=='已出貨或已完成，尚未確認扣帳');
    if(missing) reasons.unshift(head?'狀態空白':'找不到訂單');
    if(!details.length && lines.length && !head?.[4]) reasons.push('無現存明細，請核對原始單據');
    if(head && Number(head[4])>details.reduce((n,r)=>n+Number(r[5]),0) &&
       lines.reduce((n,r)=>n+(Number.isSafeInteger(r[2])&&!r[4]?r[2]:0),0)<Number(head[4])) unknown=true;
    const orphan=!head&&!lines.length&&normal.length>0&&/^MD\d{8}-\d+$/.test(no)&&
      normal.every(r=>typeof r[1]==='string'&&r[1].trim()===r[1]&&r[1]&&Number.isSafeInteger(r[5])&&r[5]>0);
    const signature=reasons.length?holdHash53918_([no,head?[status,head[4],head[5],head[10]]:null,details,lines]):'';
    const cleared=orphan&&last?.[1]==='解除隔離'&&last[2]===signature;
    if(bad&&!cleared) {
      for(const [,sku,,,bundle] of lines) {
        if(!sku || typeof sku!=='string'||!sku.trim()) unknown=true;
        else blocked.add(sku.trim());
        if(bundle) blocked.add(bundle);
      }
      for(const r of normal) if(r[1]) blocked.add(r[1]); else unknown=true;
      if(!lines.length&&!normal.length) unknown=true;
    }
    let released=false;
    if(reasons.length) {
      const eligible=missing&&!bad&&lines.length>0;
      released=cleared||(eligible&&last?.[1]==='釋放'&&last[2]===signature);
      cases.push({no,reasons,lines,details,signature,released,eligible:eligible||orphan,orphan,last});
    }
    if(!released) for(const line of lines) if(!invalid.includes(line)) active.push(line);
  }
  return {cases,active,blocked,unknown};
}

function holdView53918_(item,marker) {
  const {no,lines,details,reasons,eligible,released,last,signature}=item;
  const revision=holdHash53918_([signature,last||null,marker?.row||null]);
  return {no,reasons,released,revision,marker:!!marker,
    action:item.orphan?(released?'恢復隔離':'解除隔離'):eligible?(released?'還原':'釋放'):'',
    previous:last?[last[1],last[4],last[6]]:[],
    lines:lines.map(([,sku,qty,paid,bundle,name])=>({
      sku,qty,paid:paid===true,bundle,name:name||details.find(d=>d[1]===sku)?.[3]||''
    })),details:details.map(r=>[r[1],r[3],r[4],r[5],r[8]])};
}

function listHoldReviews53918() {
  requireAdmin_();
  const check=inspectHolds53918_(freshOrderHeaders536_(orderBookForAdmin_()));
  if(!check.cases.length) return [];
  const source=SpreadsheetApp.openById(adminStockConfig_().sourceId);
  const markers=readOptionalStockTab_(source,SHIPMENT_TAB_536_,SHIPMENT_HEADER_536_);
  return check.cases.map(item=>{
    const found=markers.filter(x=>x.row[0]===item.no);
    const view=holdView53918_(item,found[0]);
    if(found.length>1){view.action='';view.reasons.push('重複扣庫紀錄');}
    return view;
  });
}

function decideHold53918(request) {
  const email=requireAdminWrites_();
  const reason=String(request?.reason||'').trim();
  if(!reason||reason.length>200||request.confirmed!==true||!['釋放','還原','解除隔離','恢復隔離'].includes(request.action))
    throw Error('請確認核對結果並填寫原因');
  const lock=LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const book=orderBookForAdmin_(),fresh=freshOrderHeaders536_(book);
    const item=inspectHolds53918_(fresh).cases.find(x=>x.no===request.no);
    if(!item?.eligible) throw Error('訂單已更新或不可操作，請重新核對');
    const source=SpreadsheetApp.openById(adminStockConfig_().sourceId);
    const marker=shipmentMarker536_(source,item.no);
    const view=holdView53918_(item,marker);
    if(view.action!==request.action||view.revision!==request.revision) throw Error('保留資料已更新，請重新核對');
    if(view.action==='還原') {
      const {state}=productionStockForAdmin_(), need=new Map();
      for(const [,sku,qty] of item.lines) {
        const link=state.links.get(sku);
        if(!link||link.pool.qty===null||state.blocked.has(sku)) throw Error('還原前請先確認共用庫存');
        const units=(need.get(link.pool)||0)+qty*link.factor;
        if(!Number.isSafeInteger(units)||units>link.pool.available) throw Error('目前可售量不足，無法還原保留');
        need.set(link.pool,units);
      }
    }
    const backup=JSON.stringify({details:item.details,ledger:item.lines,shipment:marker?.row||null});
    if(backup.length>49000) throw Error('備份過大，未更動保留');
    const log=stockTabForWrite_(book,HOLD_LOG_53918_,HOLD_FIELDS_53918_);
    const entry=[item.no,view.action,item.signature,Utilities.getUuid(),
      Utilities.formatDate(new Date(),'Asia/Taipei','yyyy/MM/dd HH:mm:ss'),email,reason,backup];
    // The backup and decision are the same append. Never change physical quantities.
    Sheets.Spreadsheets.batchUpdate({requests:[stockAppend_(log,[entry])]},book.getId());
    invalidateStock536_();
    return true;
  } finally {lock.releaseLock();}
}

// Retire reviewed releases when the original evidence changes, e.g. restoring an order.
// A later disappearance must require a fresh review. Caller holds the order lock.
function retireHoldReviews53918_(book,fresh,orderId) {
  const audit=book.getSheetByName(HOLD_LOG_53918_);
  if(!audit) return [];
  const latest=new Map(fresh.decisions.map(r=>[r[0],r]));
  const valid=new Set(inspectHolds53918_(fresh).cases.filter(c=>c.released).map(c=>c.no));
  const retired=[];
  for(const [no,last] of latest) {
    if(!['釋放','解除隔離'].includes(last[1])||(orderId?no!==orderId:valid.has(no))) continue;
    retired.push([no,'失效',last[2],Utilities.getUuid(),
      Utilities.formatDate(new Date(),'Asia/Taipei','yyyy/MM/dd HH:mm:ss'),'系統','訂單資料已變動','']);
  }
  return retired.length?[stockAppend_(audit,retired)]:[];
}
