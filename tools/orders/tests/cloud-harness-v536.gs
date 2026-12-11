// This helper runs in the existing MaoDo TEST project. The V536 implementation is enclosed
// below so that neither its configuration nor its writes can affect an existing data set.
const QA536_KEY_='V536_CLOUD_ACCEPTANCE';
const QA536_PREFIX_='V536 QA 隔離驗收';
const QA536_STATUS_=['待確認','待付款','已付款','備貨中','待出貨','已出貨','已完成','已取消'];
const QA536_A_='M91-0001', QA536_B_='M91-0002', QA536_LAST_='M91-0003';

function qa536Assert_(condition,message) {if(!condition)throw Error(message);}
function qa536Props_(){return PropertiesService.getScriptProperties();}
function qa536Run_(){return JSON.parse(qa536Props_().getProperty(QA536_KEY_)||'null');}
function qa536Save_(run){qa536Props_().setProperty(QA536_KEY_,JSON.stringify(run));}
function qa536Book_(id){const b=SpreadsheetApp.openById(id);qa536Assert_(b.getName().startsWith(QA536_PREFIX_),'Refused a non-QA workbook');return b;}
function qa536Table_(book,name,rows){
  const sh=book.getSheetByName(name)||book.insertSheet(name);
  const width=Math.max(...rows.map(r=>r.length));
  sh.getRange(1,1,rows.length,width).setValues(rows.map(row=>Array.from({length:width},(_,i)=>row[i]??'')));
  return sh;
}
function qa536CreateBooks_(){
  const label=Utilities.formatDate(new Date(),'Asia/Taipei','yyyyMMdd-HHmmss');
  const orders=SpreadsheetApp.create(QA536_PREFIX_+'｜訂單｜'+label);
  const products=SpreadsheetApp.create(QA536_PREFIX_+'｜商品｜'+label);
  const stock=SpreadsheetApp.create(QA536_PREFIX_+'｜庫存｜'+label);
  const orderHead=['訂單狀態','訂單編號','訂購日期時間','LINE暱稱','總件數','合計','運費','總金額','付款方式','備註','請求識別碼','請求摘要'];
  const order=qa536Table_(orders,'訂單總表',[orderHead]);
  order.getRange('A2:A200').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(QA536_STATUS_,true).build());
  qa536Table_(orders,'訂單明細',[['訂單編號','商品編號','品牌','商品名稱','規格','數量','單價','小計']]);
  const ledger=qa536Table_(orders,'官網訂單庫存保留',[['訂單編號','商品編號','保留數量','實庫存已扣帳']]);
  ledger.getRange('D2:D5').insertCheckboxes();
  qa536Table_(products,'網站同步',[
    ['商品編號','品牌','大分類','商品名稱','上架狀態','規格','群組價格'],
    [QA536_A_,'V536 QA','用品類','FEFO 單包','上架','單包',10],
    [QA536_B_,'V536 QA','用品類','共用庫存箱裝','上架','8 入',80],
    [QA536_LAST_,'V536 QA','用品類','最後一包','上架','單包',12]
  ]);
  const relative=n=>Utilities.formatDate(new Date(Date.now()+n*86400000),'Asia/Taipei','yyyy-MM-dd');
  qa536Table_(stock,'目錄',[['V536 QA']]);
  qa536Table_(stock,'V536 QA',[
    ['品牌','品項','規格','數量','效期'],
    ['V536 QA','FEFO 單包','單包',7,relative(-1)],
    ['V536 QA','FEFO 單包','單包',6,relative(3)],
    ['V536 QA','FEFO 單包','單包',4,relative(1)],
    ['V536 QA','FEFO 單包','單包',12,''],
    ['V536 QA','最後一包','單包',1,'']
  ]);
  qa536Table_(stock,'官網共用庫存',[['商品 SKU','庫存 SKU','基礎單位'],[QA536_B_,QA536_A_,8]]);
  SpreadsheetApp.flush();
  return {orderId:orders.getId(),productId:products.getId(),stockId:stock.getId(),started:new Date().toISOString(),steps:[]};
}
function qa536Client_(run, fault, signed) {
  for(const id of [run.orderId,run.productId,run.stockId])qa536Book_(id);
  const owner='qa@example.test';
  const actual=qa536Props_(), prefix='V536_QA_SEQ_'+run.orderId+'_';
  const configuration={ADMIN_EMAILS:owner,PRODUCTION_ADMIN_WRITES:'yes',PUBLIC_STOCK_SHEET_ID:run.stockId,ORDER_SHEET_ID:run.orderId,PRODUCT_SHEET_ID:run.productId};
  const testProps={getProperty:key=>Object.prototype.hasOwnProperty.call(configuration,key)?configuration[key]:actual.getProperty(prefix+key),setProperty:(key,value)=>actual.setProperty(prefix+key,String(value))};
  const native=Sheets.Spreadsheets;
  function retryRead(action) {
    const delays=[2000,4000,8000,16000,32000];
    for (let i=0;;i++) {
      try {return action();}
      catch (error) {
        if (i>=delays.length || !/Quota exceeded|RESOURCE_EXHAUSTED|429/i.test(error.message)) throw error;
        console.warn('隔離驗收遇到 Google Sheets 讀取配額，將稍後重試');
        Utilities.sleep(delays[i]);
      }
    }
  }
  const testSheets={Spreadsheets:{Values:{get:(...args)=>retryRead(()=>native.Values.get(...args)),batchGet:(...args)=>retryRead(()=>native.Values.batchGet(...args))},batchUpdate:(request,id)=>{
    qa536Assert_([run.orderId,run.productId,run.stockId].includes(id),'Refused a non-QA write');
    if(fault && fault.beforeOrderWrite && id===run.orderId){fault.beforeOrderWrite=false;throw Error('QA interruption after stock batch');}
    return native.batchUpdate(request,id);
  }}};
  const table=qa536Book_(run.productId).getSheetByName('網站同步');
  const rows=table.getDataRange().getValues().slice(1).map(r=>({id:r[0],brand:r[1],category:r[2],name:r[3],status:r[4],spec:r[5],price:r[6]}));
  return qa536Implementation_({getScriptProperties:()=>testProps},{getActiveUser:()=>({getEmail:()=>signed===undefined?owner:signed})},testSheets,rows);
}
function qa536Order_(client,items,id){
  return client.createOrder_({requestId:id||Utilities.getUuid(),nickname:'V536 隔離測試',items:items.map(([sku,qty,price])=>({key:'sku:'+sku,qty,price}))});
}
function qa536Cap_(client,sku){return client.publicStockGet_().available.find(row=>row[0]===sku)?.[1];}
function qa536SaveOrder_(run,client,id,status){
  const rows=Sheets.Spreadsheets.Values.get(run.orderId,"'訂單總表'!A:L",{valueRenderOption:'UNFORMATTED_VALUE'}).values;
  const row=(rows.find(r=>r[1]===id)||[]).concat(Array(12).fill('')).slice(0,12);
  return client.saveOrder(id,{status,shipping:'',payment:'',note:''},JSON.stringify([row[0],row[6],row[8],row[9],row[5]]));
}
function qa536SnapshotQty_(run){return Sheets.Spreadsheets.Values.get(run.stockId,"'V536 QA'!D2:D5",{valueRenderOption:'UNFORMATTED_VALUE'}).values.flat();}
function qa536Reject_(fn,pattern){let thrown='';try{fn();}catch(error){thrown=error.message;}qa536Assert_(pattern.test(thrown),'Unexpected validation result: '+thrown);}

function runV536CloudAcceptance(){
  const prev=qa536Run_();
  if(prev&&!prev.done&&!prev.error)throw Error('隔離驗收已存在，請先查看進度');
  const run=qa536CreateBooks_();qa536Save_(run);
  try{
    const fault={}, client=qa536Client_(run,fault);
    qa536Assert_(qa536Cap_(client,QA536_A_)===22,'Expired batch must be excluded');
    qa536Reject_(()=>qa536Order_(client,[[QA536_A_,15,10],[QA536_B_,1,80]]),/庫存不足/);
    const idempotent=Utilities.getUuid();
    const a=qa536Order_(client,[[QA536_B_,2,80]],idempotent);
    qa536Assert_(qa536Order_(client,[[QA536_B_,2,80]],idempotent).orderNo===a.orderNo,'Order retry changed identity');
    qa536Assert_(qa536Cap_(client,QA536_A_)===6,'Shared stock reservation missing');
    qa536SaveOrder_(run,client,a.orderNo,'已取消');
    qa536Assert_(qa536Cap_(client,QA536_A_)===22,'Cancellation did not restore availability');
    run.steps.push('實際訂單寫入、共用庫存保留、重送與取消：通過');qa536Save_(run);

    const b=qa536Order_(client,[[QA536_B_,1,80],[QA536_A_,4,10]]);
    fault.beforeOrderWrite=true;
    qa536Reject_(()=>qa536SaveOrder_(run,client,b.orderNo,'已出貨'),/QA interruption/);
    qa536Assert_(JSON.stringify(qa536SnapshotQty_(run))==='[7,0,0,10]','FEFO or undated quantity incorrect');
    qa536Reject_(()=>qa536SaveOrder_(run,client,b.orderNo,'已取消'),/已扣庫/);
    qa536SaveOrder_(run,client,b.orderNo,'已出貨');
    qa536Assert_(JSON.stringify(qa536SnapshotQty_(run))==='[7,0,0,10]','Replayed shipment deducted twice');
    const count=Sheets.Spreadsheets.Values.get(run.orderId,"'官網訂單庫存保留'!A:D",{valueRenderOption:'UNFORMATTED_VALUE'}).values.filter(r=>r[0]===b.orderNo&&r[3]===true).length;
    qa536Assert_(count===2,'Order ledger reconciliation failed');
    qa536Assert_(qa536Cap_(client,QA536_A_)===10,'Confirmed shipment must clear reservation exactly once');
    run.steps.push('FEFO、無效期出貨、跨表中斷重試與扣帳回核：通過');qa536Save_(run);

    qa536Reject_(()=>qa536Client_(run,{},'other@example.test').listExpiryLots536(),/未授權/);
    qa536Assert_(client.listExpiryLots536().some(x=>x.expired),'Admin could not list expiry lots');
    run.steps.push('隔離的授權/未授權情境：通過');qa536Save_(run);

    qa536Props_().deleteProperty(QA536_KEY_+'_a');qa536Props_().deleteProperty(QA536_KEY_+'_b');
    ScriptApp.newTrigger('v536ParallelWorkerA').timeBased().after(1000).create();
    ScriptApp.newTrigger('v536ParallelWorkerB').timeBased().after(1000).create();
    run.steps.push('已排程兩個隔離執行個體共同搶最後一份');qa536Save_(run);
    console.log(JSON.stringify(run));
  }catch(error){run.error=error.message;qa536Save_(run);throw error;}
}

function v536ParallelWorkerA(){qa536Worker_('a','b');}
function v536ParallelWorkerB(){qa536Worker_('b','a');}

function qa536Worker_(label,other){
  const run=qa536Run_();
  if(!run || run.done || run.error)return;
  const key=QA536_KEY_+'_'+label, props=qa536Props_();
  const entered=Date.now();
  props.setProperty(key,JSON.stringify({entered}));
  const deadline=entered+90000;
  try{
    while(!props.getProperty(QA536_KEY_+'_'+other)&&Date.now()<deadline)Utilities.sleep(600);
    qa536Assert_(!!props.getProperty(QA536_KEY_+'_'+other),'Cloud scheduler did not overlap the two executions');
    const attempted=Date.now();
    const client=qa536Client_(run,{});
    let success=false,reason='';
    try{qa536Order_(client,[[QA536_LAST_,1,12]]);success=true;}catch(error){reason=error.message;}
    props.setProperty(key,JSON.stringify({entered,attempted,completed:Date.now(),success,reason}));
  }catch(error){props.setProperty(key,JSON.stringify({entered,completed:Date.now(),error:error.message}));}
}

function reportV536CloudAcceptance(){
  const run=qa536Run_();qa536Assert_(!!run,'尚未開始');
  const workers=['a','b'].map(label=>JSON.parse(qa536Props_().getProperty(QA536_KEY_+'_'+label)||'null'));
  if(workers.every(row=>row?.completed)&&!run.done&&!run.error){
    const success=workers.filter(row=>row.success===true).length;
    const denied=workers.filter(row=>row.success===false&&/庫存不足/.test(row.reason)).length;
    const overlap=Math.max(...workers.map(row=>row.entered))<Math.min(...workers.map(row=>row.completed));
    if(success===1&&denied===1&&overlap){
      const client=qa536Client_(run,{});
      qa536Assert_(qa536Cap_(client,QA536_LAST_)===0,'Last unit did not remain reserved');
      run.steps.push('兩個真實 Apps Script 執行個體同時競爭最後一份：只成功一筆');run.done=true;qa536Save_(run);
    }else{run.error='無法證明兩個執行個體競爭時只保留一筆';qa536Save_(run);}
  }
  console.log(JSON.stringify({run,workers}));
  return {run,workers};
}
