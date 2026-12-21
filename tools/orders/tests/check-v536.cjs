const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');

const code=fs.readFileSync('tools/orders/Code.gs','utf8');
const skuA='M01-0010',skuB='M01-0011',blank='M01-0001';
const today='2026-12-11';
const product=(sku,name,spec,price)=>[sku,'毛怪樂園','用品類',name,'上架',spec,price,'',''];
const headers=['商品編號','品牌','大分類','商品名稱','上架狀態','規格','群組價格','商品群組','選項名稱'];
const products=[product(skuA,'原味','單包',10),product(skuB,'原味','箱裝8入',80),product(blank,'缺量','箱裝8入',90)];
const adminRows=products.map(r=>({id:r[0],brand:r[1],category:r[2],name:r[3],status:r[4],spec:r[5],price:r[6]}));
const qtyHeaders=['品牌','品項','規格','數量','效期'];
const quantities=[qtyHeaders,['毛怪樂園','原味','單包',7,'2026-12-10'],['毛怪樂園','原味','單包',6,'2026-12-13'],
  ['毛怪樂園','原味','單包',4,'2026-12-11'],['毛怪樂園','原味','單包',12,''],['毛怪樂園','缺量','箱裝8入','','']];
const header='訂單狀態|訂單編號|訂購日期時間|LINE暱稱|總件數|合計|運費|總金額|付款方式|備註|請求識別碼|請求摘要'.split('|');
const head=[header],detail=[['訂單編號','商品編號','品牌','商品名稱','規格','數量','單價','小計']];
const ledger=[['訂單編號','商品編號','保留數量','實庫存已扣帳'],['','','',false]];
let id=14;
const tabs={stock:[{name:'目錄',id:11,rows:[['毛怪樂園']]},{name:'毛怪樂園',id:5,rows:quantities},{name:'官網共用庫存',id:6,rows:[['商品 SKU','庫存 SKU','基礎單位'],[skuB,skuA,8]]}],
  orders:[{name:'訂單總表',id:1,rows:head},{name:'訂單明細',id:2,rows:detail},{name:'官網訂單庫存保留',id:3,rows:ledger}],
  products:[{name:'網站同步',id:4,rows:[headers,...products]}]};
const states=['待確認','待付款','已付款','備貨中','待出貨','已出貨','已完成','已取消'];
function sheet(t) {
  return {getName:()=>t.name,getSheetId:()=>t.id,getLastRow:()=>t.name==='訂單總表'||t.name==='官網訂單庫存保留'?1:t.rows.length,
    getDataRange:()=>({getDisplayValues:()=>t.rows.map(r=>r.map(c=>String(c??'')))}),
    getRange(r,c,n=1,m=1){
      const values=()=>Array.from({length:n},(_,i)=>Array.from({length:m},(_,j)=>t.rows[r-1+i]?.[c-1+j]??''));
      const set=grid=>grid.forEach((row,i)=>row.forEach((v,j)=>{(t.rows[r-1+i]??=[])[c-1+j]=v;}));
      return {getValues:values,getDisplayValues:()=>values().map(r=>r.map(String)),getDisplayValue:()=>String(values()[0][0]),
        getValue:()=>values()[0][0],getFormula:()=>t.name==='訂單總表'&&c===8&&r>1?'=FORMULA()':'',setValues:set,setValue:v=>set([[v]]),
        getDataValidation:()=>({getCriteriaType:()=>1,getCriteriaValues:()=>[states]}),
        createTextFinder(value){return {matchEntireCell(){return this},findAll:()=>values().flatMap((row,i)=>row[0]===value?[{getRow:()=>r+i}]:[])}}};
    }};
}
function book(name) {return {getId:()=>name,getSheets:()=>tabs[name].map(sheet),getSheetByName:needle=>{
  const hit=tabs[name].find(t=>t.name===needle);return hit?sheet(hit):null;
},insertSheet(tab){const t={name:tab,id:id++,rows:[]};tabs[name].push(t);return sheet(t);}};}
const now=()=>new Date('2026-12-11T08:35:00Z');
const props=new Map([['ADMIN_EMAILS','admin@example.test'],['PRODUCTION_ADMIN_WRITES','yes'],['PUBLIC_STOCK_SHEET_ID','stock'],['ORDER_SHEET_ID','orders'],['PRODUCT_SHEET_ID','products']]);
let signed='admin@example.test',failOrderCommit=false,stockWrites=0,orderWrites=0;
const lock={held:false,waitLock(){assert.equal(this.held,false);this.held=true;},releaseLock(){this.held=false;}};
function valuesFor(db,address,format) {
  const [,name,start,end]=/^'(.+)'!([A-Z]\d*)(?::([A-Z]\d*))?$/.exec(address)||[];
  if (name==='目錄') return {values:[['毛怪樂園']]};
  const table=tabs[db].find(t=>t.name===name);
  assert.ok(table,db+': '+address);
  const row=cell=>Number(cell.slice(1))||null, col=cell=>cell.charCodeAt(0)-65;
  const last=end||start;
  return {values:table.rows.slice((row(start)||1)-1,row(last)||table.rows.length)
    .map(r=>r.slice(col(start),col(last)+1))};
}
const warnings=[];
const sandbox={adminRows,console:{...console,warn:message=>warnings.push(message)},
  CacheService:{getScriptCache:()=>({remove(){}})},
  PropertiesService:{getScriptProperties:()=>({getProperties:()=>Object.fromEntries(props),getProperty:key=>props.get(key),setProperty:(key,value)=>props.set(key,value)})},
  Session:{getActiveUser:()=>({getEmail:()=>signed})},LockService:{getScriptLock:()=>lock},
  SpreadsheetApp:{openById:book,flush(){},DataValidationCriteria:{VALUE_IN_LIST:1}},
  Utilities:{base64EncodeWebSafe:x=>x,computeDigest:(_,x)=>x,DigestAlgorithm:{SHA_256:''},
    formatDate:(_,__,p)=>p==='yyyyMMdd'?'20261211':p==='yyyy-MM-dd'?today:'2026/12/11 16:35:00',
    getUuid:()=>`00000000-0000-4000-8000-000000000028`},
  Sheets:{Spreadsheets:{Values:{get:(db,r,opts)=>valuesFor(db,r,opts?.valueRenderOption),batchGet:(db,{ranges,valueRenderOption})=>({valueRanges:ranges.map(r=>valuesFor(db,r,valueRenderOption))})},
    batchUpdate({requests},database){
      assert.equal(lock.held,true);
      if(database==='orders'&&failOrderCommit){failOrderCommit=false;throw Error('simulated failure between workbooks');}
      if(database==='orders')orderWrites++;
      if(database==='stock')stockWrites++;
      for (const command of requests) {
        const a=command.appendCells||command.updateCells;
        assert.ok(a,'unexpected update operation');
        const tab=tabs[database].find(x=>x.id===(a.sheetId??a.start.sheetId));
        const rowStart=a.start?.rowIndex??tab.rows.length, colStart=a.start?.columnIndex??0;
        for (const [i,row] of a.rows.entries()) for (const [j,cell] of row.values.entries()) {
          (tab.rows[rowStart+i]??=[])[colStart+j]=Object.values(cell.userEnteredValue)[0];
        }
      }
    }
  }}
};
const runtime=vm.createContext(sandbox);
vm.runInContext(code+'\nlistProductsRaw534_=()=>adminRows;',runtime);
const run=input=>vm.runInContext(input,runtime);
const getCap=sku=>run(`publicStockGet_().available.find(r=>r[0]===${JSON.stringify(sku)})?.[1]`);
const iso=`${today}`;
const serial=(Date.UTC(2026,11,11)-Date.UTC(1899,11,30))/86400000;
assert.equal(run(`stockExpiry536_(${serial})`),iso);
assert.equal(run(`stockExpiry536_('115/12/11')`),iso);
assert.equal(run(`stockExpiry536_('2026-02-31')`),undefined);
assert.equal(run(`stockExpiry536_('')`),null);
assert.equal(getCap(skuA),22);
assert.equal(getCap(skuB),2);
assert.equal(getCap(blank),null);
assert.equal(run('listExpiryLots536().filter(x=>x.expired).length'),1);
const create=(suffix,items)=>run(`createOrder_(${JSON.stringify({requestId:'00000000-0000-4000-8000-'+String(suffix).padStart(12,'0'),nickname:'隔離測試',delivery:'home',shippingFee:145,items:items.map(([sku,qty,price])=>({key:'sku:'+sku,qty,price}))})})`);
const save=(id,status)=>{const r=head.find(row=>row[1]===id);return run(`saveOrder(${JSON.stringify(id)},${JSON.stringify({status,shipping:'',payment:'',note:''})},${JSON.stringify(JSON.stringify([r[0],r[6],r[8],r[9],r[5]]))})`);};
assert.throws(()=>create(1,[[blank,1,90]]),/庫存尚待確認/);
assert.throws(()=>create(2,[[skuA,15,10],[skuB,1,80]]),/庫存不足/);
assert.equal(orderWrites,0);
const first=create(3,[[skuB,2,80]]);
assert.equal(getCap(skuA),6);
const stockRevision=()=>run(`stockCatalog5344().stocks.find(p=>p.id==='${skuA}').revision`);
const opFor=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const adjust=items=>run(`stockBatch532(${JSON.stringify(items)})`);
assert.throws(()=>adjust([{id:skuA,type:'盤點',qty:15,reason:'guard',revision:stockRevision(),op:opFor(101)}]),/不可低於訂單保留量/);
assert.equal(stockWrites,0);
assert.throws(()=>create(4,[[skuB,1,80]]),/庫存不足/);
assert.equal(create(3,[[skuB,2,80]]).orderNo,first.orderNo);
assert.equal(orderWrites,1);
assert.equal(save(first.orderNo,'已取消').ok,true);
assert.equal(getCap(skuA),22);
const second=create(5,[[skuB,1,80],[skuA,4,10]]);
assert.equal(getCap(skuA),10);
assert.throws(()=>save(second.orderNo,'已完成'),/先確認出貨/);
failOrderCommit=true;
assert.throws(()=>save(second.orderNo,'已出貨'),/simulated failure/);
assert.equal(stockWrites,1);
assert.deepEqual(quantities.slice(1,5).map(row=>row[3]),[7,0,0,10]);
assert.throws(()=>save(second.orderNo,'已取消'),/已扣庫/);
assert.equal(save(second.orderNo,'已出貨').ok,true);
assert.equal(stockWrites,1);
assert.equal(getCap(skuA),10);
assert.equal(ledger.filter(row=>row[0]===second.orderNo&&row[3]===true).length,2);
assert.equal(save(second.orderNo,'已完成').ok,true);
signed='';assert.throws(()=>run('listExpiryLots536()'),/未授權/);signed='admin@example.test';
props.delete('PRODUCTION_ADMIN_WRITES');assert.throws(()=>run(`receiveStockLot536({})`),/驗收模式/);props.set('PRODUCTION_ADMIN_WRITES','yes');
const op='00000000-0000-4000-8000-000000000088';
const newLot=`{sku:'${skuA}',qty:5,expiry:'',reason:'test receipt',op:'${op}'}`;
assert.equal(run(`receiveStockLot536(${newLot})`),true);
assert.equal(run(`receiveStockLot536(${newLot})`),true);
assert.equal(stockWrites,2);
assert.equal(getCap(skuA),15);
assert.throws(()=>run(`receiveStockLot536({...${newLot},expiry:'2020-01-01'})`),/未過期/);
assert.equal(run(`listExpiryLots536().filter(x=>!x.expiry&&x.quantity>0).length`),2);
assert.equal(quantities[1][3],7);
run('sweepExpiredStock536_()');
assert.equal(stockWrites,3);
assert.equal(quantities[1][3],0);
assert.equal(getCap(skuA),15);
run('sweepExpiredStock536_()');
assert.equal(stockWrites,3);
const batch=[{id:skuA,type:'盤點',qty:14,reason:'test batch',revision:stockRevision(),op:opFor(102)},
  {id:blank,sku:blank,type:'新增',qty:2,reason:'test initialization',op:opFor(103)}];
assert.equal(adjust(batch),true);
assert.equal(getCap(skuA),14);
assert.equal(getCap(blank),2);
assert.equal(stockWrites,4);
assert.equal(adjust(batch),true);
assert.equal(stockWrites,4);
assert.throws(()=>adjust([{...batch[0],qty:13,op:opFor(104)}]),/庫存已更新/);
// A missing header or blank status must keep shared stock reserved.
const missing='MD20261211-9998', pending='MD20261211-9999';
head.push(['',pending]);
ledger.push([missing,skuB,1,false],[pending,skuA,2,true]);
const before=JSON.stringify([head,ledger,quantities]);
warnings.length=0;
const snapshot=run('publicStockGet_()');
assert.equal(snapshot.ok,true);
const available=new Map(snapshot.available);
assert.equal(available.get(skuA),4);
assert.equal(available.get(skuB),0);
assert.equal(available.get(blank),2);
assert.equal(warnings.length,1);
assert.ok(warnings.some(message=>message.includes(missing)&&message.includes(skuB)&&message.includes('找不到訂單')));
assert.ok(warnings.some(message=>message.includes(pending)&&message.includes(skuA)&&message.includes('狀態空白')));
assert.ok(!JSON.stringify(snapshot).includes(missing));
assert.throws(()=>create(6,[[skuA,5,10]]),/庫存不足/);
assert.equal(JSON.stringify([head,ledger,quantities]),before);
head.at(-1)[0]='已完成';
assert.equal(getCap(skuA),6);
head.push(['已取消',missing]);
assert.equal(getCap(skuA),14);
for(const invalid of [[missing,'',1,false],['lost',skuA,0,false],['lost',skuA,1.5,false]]) {
  assert.throws(()=>runtime.publicStockPending_([], [invalid]),/Order stock ledger inconsistent/);
}
assert.throws(()=>runtime.publicStockPending_([['待確認',missing]], [
  [missing,skuA,Number.MAX_SAFE_INTEGER,false],[missing,skuA,1,false]
]),/Stock reservations exceed/);
// Even a deducted orphan stays reserved until an operator resolves the order.
const orphan = 'MD20261211-9997';
const bundle = 'M01-0999';
ledger.push([orphan,skuA,12,true,bundle,'原味']);
warnings.length = 0;
assert.equal(getCap(skuA),2);
assert.equal(warnings.length,1);
assert.ok(warnings[0].includes('"alreadyDeducted":true'));
assert.throws(()=>run(`ensureNoPublicReservation_('${bundle}')`),/仍有訂單保留/);
assert.throws(()=>run(`ensureNoPublicReservation_('${skuB}')`),/仍有訂單保留/);
assert.throws(()=>adjust([{id:skuA,type:'盤點',qty:11,reason:'guard',revision:stockRevision(),op:opFor(105)}]),/不可低於訂單保留量/);
for (const deducted of [true,false]) {
  ledger.at(-1)[3] = deducted;
  assert.equal(getCap(skuA),2);
  head.push(['  ',orphan]);
  warnings.length = 0;
  assert.equal(getCap(skuA),2);
  assert.ok(warnings[0].includes('狀態空白'));
  assert.throws(()=>run(`ensureNoPublicReservation_('${bundle}')`),/仍有訂單保留/);
  head.pop();
}
ledger.at(-1)[3] = true;
head.push(['已出貨',orphan]);
assert.equal(getCap(skuA),14);
assert.equal(run(`ensureNoPublicReservation_('${bundle}')`),undefined);
warnings.length = 0;
const many=Array.from({length:10},(_,i)=>['O-'+i,skuA,1,false]);
assert.equal(runtime.publicStockPending_([],many).get(skuA),10);
assert.equal(warnings.length,1);
const summary=JSON.parse(warnings[0].slice(warnings[0].indexOf('{')));
assert.equal(summary.count,10);
assert.equal(summary.samples.length,5);
assert.equal(snapshot.version,1);
assert.equal(snapshot.release,'V539.17');
assert.equal(run('inventoryVersion53917()'),'正式後台 V539.17');
console.log('PASS: deducted and open orphan holds, mixed cases, admin guards, whitespace, warning summary and release.');
console.log('PASS: orphan and blank-status holds, warnings, checkout rejection, recovery and invalid ledger guards.');
console.log('PASS: reservation, cancellation, shared stock, FEFO, undated lots, expiry sweep, missing quantities, batch inventory, retry and access controls.');
