// This helper runs in the existing MaoDo TEST project. The V537 implementation is enclosed
// below so that neither its configuration nor its writes can affect an existing data set.
const QA537_KEY_='V537_CLOUD_ACCEPTANCE';
const QA537_PREFIX_='V537 QA 隔離驗收';
const QA537_STATUS_=['待確認','待付款','已付款','備貨中','待出貨','已出貨','已完成','已取消'];
const QA537_A_='M91-0001', QA537_B_='M91-0002', QA537_LAST_='M91-0003';

function qa537Assert_(condition,message) {if(!condition)throw Error(message);}
function qa537Props_(){return PropertiesService.getScriptProperties();}
function qa537Run_(){return JSON.parse(qa537Props_().getProperty(QA537_KEY_)||'null');}
function qa537Save_(run){qa537Props_().setProperty(QA537_KEY_,JSON.stringify(run));}
function qa537Book_(id){const b=SpreadsheetApp.openById(id);qa537Assert_(b.getName().startsWith(QA537_PREFIX_),'Refused a non-QA workbook');return b;}
function qa537Table_(book,name,rows){
  const sh=book.getSheetByName(name)||book.insertSheet(name);
  const width=Math.max(...rows.map(r=>r.length));
  sh.getRange(1,1,rows.length,width).setValues(rows.map(row=>Array.from({length:width},(_,i)=>row[i]??'')));
  return sh;
}
function qa537CreateBooks_(){
  const label=Utilities.formatDate(new Date(),'Asia/Taipei','yyyyMMdd-HHmmss');
  const orders=SpreadsheetApp.create(QA537_PREFIX_+'｜訂單｜'+label);
  const products=SpreadsheetApp.create(QA537_PREFIX_+'｜商品｜'+label);
  const stock=SpreadsheetApp.create(QA537_PREFIX_+'｜庫存｜'+label);
  const orderHead=['訂單狀態','訂單編號','訂購日期時間','LINE暱稱','總件數','合計','運費','總金額','付款方式','備註','請求識別碼','請求摘要'];
  const order=qa537Table_(orders,'訂單總表',[orderHead]);
  order.getRange('A2:A200').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(QA537_STATUS_,true).build());
  qa537Table_(orders,'訂單明細',[['訂單編號','商品編號','品牌','商品名稱','規格','數量','單價','小計']]);
  const ledger=qa537Table_(orders,'官網訂單庫存保留',[['訂單編號','商品編號','保留數量','實庫存已扣帳']]);
  ledger.getRange('D2:D5').insertCheckboxes();
  qa537Table_(products,'網站同步',[
    ['商品編號','品牌','大分類','商品名稱','上架狀態','規格','群組價格'],
    [QA537_A_,'V537 QA','用品類','FEFO 單包','上架','單包',10],
    [QA537_B_,'V537 QA','用品類','共用庫存箱裝','上架','8 入',80],
    [QA537_LAST_,'V537 QA','用品類','最後一包','上架','單包',12]
  ]);
  qa537Table_(products,'目錄',[['V537 QA Seed']]);
  qa537Table_(products,'V537 QA Seed',[['商品編號','品牌','大分類','商品名稱','上架狀態','規格','群組價格','圖片網址','商品介紹','排序','商品群組','選項名稱','有效期限'],['M92-0001','V537 QA Seed','用品類','種子商品','下架','單包',15,'','',1,'','','']]);
  const relative=n=>Utilities.formatDate(new Date(Date.now()+n*86400000),'Asia/Taipei','yyyy-MM-dd');
  qa537Table_(stock,'目錄',[['V537 QA']]);
  qa537Table_(stock,'V537 QA',[
    ['品牌','品項','規格','數量','效期'],
    ['V537 QA','FEFO 單包','單包',7,relative(-1)],
    ['V537 QA','FEFO 單包','單包',6,relative(3)],
    ['V537 QA','FEFO 單包','單包',4,relative(1)],
    ['V537 QA','FEFO 單包','單包',12,''],
    ['V537 QA','最後一包','單包',1,'']
  ]);
  qa537Table_(stock,'官網共用庫存',[['商品 SKU','庫存 SKU','基礎單位'],[QA537_B_,QA537_A_,8]]);
  SpreadsheetApp.flush();
  return {orderId:orders.getId(),productId:products.getId(),stockId:stock.getId(),started:new Date().toISOString(),steps:[]};
}
function qa537Client_(run, fault, signed, writable = true) {
  for(const id of [run.orderId,run.productId,run.stockId])qa537Book_(id);
  const owner='qa@example.test';
  const actual=qa537Props_(), prefix='V537_QA_SEQ_'+run.orderId+'_';
  const configuration={ADMIN_EMAILS:owner+',staff@example.test',ADMIN_MANAGEMENT_OWNER_EMAIL:owner,PRODUCTION_ADMIN_WRITES:writable?'yes':'no',PUBLIC_STOCK_SHEET_ID:run.stockId,ORDER_SHEET_ID:run.orderId,PRODUCT_SHEET_ID:run.productId};
  const testProps={getProperty:key=>actual.getProperty(prefix+key)??configuration[key]??null,setProperty:(key,value)=>actual.setProperty(prefix+key,String(value))};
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
    qa537Assert_([run.orderId,run.productId,run.stockId].includes(id),'Refused a non-QA write');
    if(fault && fault.beforeOrderWrite && id===run.orderId){fault.beforeOrderWrite=false;throw Error('QA interruption after stock batch');}
    return native.batchUpdate(request,id);
  }}};
  const table=qa537Book_(run.productId).getSheetByName('網站同步');
  const rows=table.getDataRange().getValues().slice(1).map(r=>({id:r[0],brand:r[1],category:r[2],name:r[3],status:r[4],spec:r[5],price:r[6]}));
  const guardedBooks={
    openById(id){qa537Assert_([run.orderId,run.productId,run.stockId].includes(id),'Refused a non-QA workbook');return qa537Book_(id);},
    flush:()=>SpreadsheetApp.flush(),DataValidationCriteria:SpreadsheetApp.DataValidationCriteria
  };
  const noCache={getScriptCache:()=>({get:()=>null,put(){},remove(){}})};
  return qa537Implementation_({getScriptProperties:()=>testProps},{getActiveUser:()=>({getEmail:()=>signed===undefined?owner:signed})},testSheets,rows,guardedBooks,noCache);
}
function qa537Order_(client,items,id){
  return client.createOrder_({requestId:id||Utilities.getUuid(),nickname:'V537 隔離測試',items:items.map(([sku,qty,price])=>({key:'sku:'+sku,qty,price}))});
}
function qa537Cap_(client,sku){return client.publicStockGet_().available.find(row=>row[0]===sku)?.[1];}
function qa537SaveOrder_(run,client,id,status){
  const rows=Sheets.Spreadsheets.Values.get(run.orderId,"'訂單總表'!A:L",{valueRenderOption:'UNFORMATTED_VALUE'}).values;
  const row=(rows.find(r=>r[1]===id)||[]).concat(Array(12).fill('')).slice(0,12);
  return client.saveOrder(id,{status,shipping:'',payment:'',note:''},JSON.stringify([row[0],row[6],row[8],row[9],row[5]]));
}
function qa537SnapshotQty_(run){return Sheets.Spreadsheets.Values.get(run.stockId,"'V537 QA'!D2:D5",{valueRenderOption:'UNFORMATTED_VALUE'}).values.flat();}
function qa537Reject_(fn,pattern){let thrown='';try{fn();}catch(error){thrown=error.message;}qa537Assert_(pattern.test(thrown),'Unexpected validation result: '+thrown);}

function runV537CloudAcceptance(){
  const prev=qa537Run_();
  if(prev&&!prev.done&&!prev.error)throw Error('隔離驗收已存在，請先查看進度');
  const run=qa537CreateBooks_();qa537Save_(run);
  try{
    const fault={}, client=qa537Client_(run,fault);
    qa537Assert_(qa537Cap_(client,QA537_A_)===22,'Expired batch must be excluded');
    qa537Reject_(()=>qa537Order_(client,[[QA537_A_,15,10],[QA537_B_,1,80]]),/庫存不足/);
    const idempotent=Utilities.getUuid();
    const a=qa537Order_(client,[[QA537_B_,2,80]],idempotent);
    qa537Assert_(qa537Order_(client,[[QA537_B_,2,80]],idempotent).orderNo===a.orderNo,'Order retry changed identity');
    qa537Assert_(qa537Cap_(client,QA537_A_)===6,'Shared stock reservation missing');
    qa537SaveOrder_(run,client,a.orderNo,'已取消');
    qa537Assert_(qa537Cap_(client,QA537_A_)===22,'Cancellation did not restore availability');
    run.steps.push('實際訂單寫入、共用庫存保留、重送與取消：通過');qa537Save_(run);

    const b=qa537Order_(client,[[QA537_B_,1,80],[QA537_A_,4,10]]);
    fault.beforeOrderWrite=true;
    qa537Reject_(()=>qa537SaveOrder_(run,client,b.orderNo,'已出貨'),/QA interruption/);
    qa537Assert_(JSON.stringify(qa537SnapshotQty_(run))==='[7,0,0,10]','FEFO or undated quantity incorrect');
    qa537Reject_(()=>qa537SaveOrder_(run,client,b.orderNo,'已取消'),/已扣庫/);
    qa537SaveOrder_(run,client,b.orderNo,'已出貨');
    qa537Assert_(JSON.stringify(qa537SnapshotQty_(run))==='[7,0,0,10]','Replayed shipment deducted twice');
    const count=Sheets.Spreadsheets.Values.get(run.orderId,"'官網訂單庫存保留'!A:D",{valueRenderOption:'UNFORMATTED_VALUE'}).values.filter(r=>r[0]===b.orderNo&&r[3]===true).length;
    qa537Assert_(count===2,'Order ledger reconciliation failed');
    qa537Assert_(qa537Cap_(client,QA537_A_)===10,'Confirmed shipment must clear reservation exactly once');
    run.steps.push('FEFO、無效期出貨、跨表中斷重試與扣帳回核：通過');qa537Save_(run);

    qa537Reject_(()=>qa537Client_(run,{},'other@example.test').listExpiryLots536(),/未授權/);
    qa537Assert_(client.listExpiryLots536().some(x=>x.expired),'Admin could not list expiry lots');
    run.steps.push('隔離的授權/未授權情境：通過');qa537Save_(run);

    qa537TestAdmin_(run,client);
    run.steps.push('雲端 Script Properties 隔離管理員新增、重送、角色與唯讀鎖：通過');qa537Save_(run);
    qa537TestCatalog_(run,client);
    run.steps.push('實際 Sheets 品牌、分類、商品新增編輯、垃圾桶還原：通過');qa537Save_(run);
    qa537Props_().deleteProperty(QA537_KEY_+'_a');qa537Props_().deleteProperty(QA537_KEY_+'_b');
    ScriptApp.newTrigger('v537ParallelWorkerA').timeBased().after(1000).create();
    ScriptApp.newTrigger('v537ParallelWorkerB').timeBased().after(1000).create();
    run.steps.push('已排程兩個隔離執行個體共同搶最後一份');qa537Save_(run);
    console.log(JSON.stringify({steps:run.steps,error:run.error||null}));
  }catch(error){run.error=error.message;qa537Save_(run);throw error;}
}

function v537ParallelWorkerA(){qa537Worker_('a','b');}
function v537ParallelWorkerB(){qa537Worker_('b','a');}

function qa537Worker_(label,other){
  const run=qa537Run_();
  if(!run || run.done || run.error)return;
  const key=QA537_KEY_+'_'+label, props=qa537Props_();
  const entered=Date.now();
  props.setProperty(key,JSON.stringify({entered}));
  const deadline=entered+90000;
  try{
    while(!props.getProperty(QA537_KEY_+'_'+other)&&Date.now()<deadline)Utilities.sleep(600);
    qa537Assert_(!!props.getProperty(QA537_KEY_+'_'+other),'Cloud scheduler did not overlap the two executions');
    const attempted=Date.now();
    const client=qa537Client_(run,{});
    let success=false,reason='';
    try{qa537Order_(client,[[QA537_LAST_,1,12]]);success=true;}catch(error){reason=error.message;}
    props.setProperty(key,JSON.stringify({entered,attempted,completed:Date.now(),success,reason}));
  }catch(error){props.setProperty(key,JSON.stringify({entered,completed:Date.now(),error:error.message}));}
}

function reportV537CloudAcceptance(){
  const run=qa537Run_();qa537Assert_(!!run,'尚未開始');
  const workers=['a','b'].map(label=>JSON.parse(qa537Props_().getProperty(QA537_KEY_+'_'+label)||'null'));
  if(workers.every(row=>row?.completed)&&!run.done&&!run.error){
    const success=workers.filter(row=>row.success===true).length;
    const denied=workers.filter(row=>row.success===false&&/庫存不足/.test(row.reason)).length;
    const overlap=Math.max(...workers.map(row=>row.entered))<Math.min(...workers.map(row=>row.completed));
    if(success===1&&denied===1&&overlap){
      const client=qa537Client_(run,{});
      qa537Assert_(qa537Cap_(client,QA537_LAST_)===0,'Last unit did not remain reserved');
      run.steps.push('兩個真實 Apps Script 執行個體同時競爭最後一份：只成功一筆');run.done=true;qa537Save_(run);
    }else{run.error='無法證明兩個執行個體競爭時只保留一筆';qa537Save_(run);}
  }
  console.log(JSON.stringify({done:!!run.done,error:run.error||null,steps:run.steps,workers}));
  return {run,workers};
}

function qa537TestAdmin_(run,owner) {
  const ordinary=qa537Client_(run,{},'staff@example.test');
  const stranger=qa537Client_(run,{},'guest@example.test');
  const locked=qa537Client_(run,{},undefined,false);
  qa537Assert_(ordinary.adminSettings().adminManagement===null,'Ordinary admin sees owner controls');
  qa537Reject_(()=>stranger.adminSettings(),/未授權/);
  qa537Reject_(()=>ordinary.addAdminAccount('guest@example.test'),/僅管理中心擁有者/);
  qa537Reject_(()=>locked.addAdminAccount('guest@example.test'),/驗收模式/);
  qa537Reject_(()=>owner.addAdminAccount('guest@example.test,other@example.test'),/有效/);
  qa537Assert_(owner.addAdminAccount(' Guest@Example.Test ').added,'Owner could not add test account');
  qa537Assert_(!owner.addAdminAccount('guest@example.test').added,'Duplicate was added twice');
  qa537Assert_(stranger.adminSettings().email==='guest@example.test','New account absent after read-back');
  qa537Assert_(stranger.adminSettings().adminManagement===null,'New account was granted owner controls');
}

function qa537TestCatalog_(run,client) {
  const book=qa537Book_(run.productId), tab='V537 QA 新品牌', category='驗收分類';
  qa537Assert_(client.addCategory(category),'Category creation failed');
  qa537Assert_(client.addBrand(tab,''),'Brand creation failed');
  const sheet=book.getSheetByName(tab);
  qa537Assert_(!!sheet,'Brand sheet is absent');
  const item={tab,category,name:'隔離商品',status:'下架',spec:'單包',price:'31',img:'',description:'',group:'',option:'',expiry:''};
  qa537Assert_(client.addProduct(item),'Product creation failed');
  SpreadsheetApp.flush();
  const read=()=>sheet.getRange(2,1,Math.max(1,sheet.getLastRow()-1),13).getDisplayValues().find(r=>r[3]);
  const first=read();
  qa537Assert_(first?.[3]===item.name&&first[6]==='31','Product create read-back failed');
  qa537Assert_(client.saveProduct({...item,id:first[0],revision:JSON.stringify(first),name:'隔離商品（編輯）',price:'35'}),'Product edit failed');
  SpreadsheetApp.flush();
  const edited=read();
  qa537Assert_(edited?.[0]===first[0]&&edited[3]==='隔離商品（編輯）'&&edited[6]==='35','Product edit read-back failed');
  const renamed='驗收分類（改名）';
  qa537Assert_(client.renameCategory(category,renamed),'Category rename failed');
  SpreadsheetApp.flush();
  const afterRename=read();
  qa537Assert_(afterRename?.[2]===renamed,'Category rename did not propagate');
  qa537Assert_(client.deleteProduct({tab,id:first[0],revision:JSON.stringify(afterRename)}),'Trash move failed');
  SpreadsheetApp.flush();
  const itemInTrash=client.listTrash().find(row=>row.product[0]===first[0]);
  qa537Assert_(!!itemInTrash&&!read(),'Trash move read-back failed');
  qa537Assert_(client.changeTrash(itemInTrash.key,'restore'),'Trash restore failed');
  SpreadsheetApp.flush();
  qa537Assert_(read()?.[0]===first[0]&&!client.listTrash().some(row=>row.key===itemInTrash.key),'Restore read-back failed');
}
