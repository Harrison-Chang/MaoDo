// Run beside the completed V537 cloud fixture. Inject the matching release source
// into qa537ReleaseImplementation_ before loading this file in Apps Script.
function qa537SyncClient_(run) {
  const ids = [run.orderId, run.productId, run.stockId];
  const native = Sheets.Spreadsheets;
  const guardedBooks = {
    openById(id) {
      qa537Assert_(ids.includes(id), 'Refused non-QA workbook');
      return qa537Book_(id);
    },
    flush: () => SpreadsheetApp.flush(),
    DataValidationCriteria: SpreadsheetApp.DataValidationCriteria,
    CopyPasteType: SpreadsheetApp.CopyPasteType
  };
  const settings = qa537Props_();
  const prefix = 'V537_SYNC_' + run.orderId + '_';
  const config = {
    ADMIN_EMAILS: 'qa@example.test',
    PRODUCTION_ADMIN_WRITES: 'yes',
    PRODUCT_SHEET_ID: run.productId,
    ORDER_SHEET_ID: run.orderId,
    PUBLIC_STOCK_SHEET_ID: run.stockId,
    ORDER_ARCHIVE_ENABLED: 'yes'
  };
  const properties = {
    getProperty(key) { return config[key] ?? settings.getProperty(prefix + key); },
    setProperty(key, value) {
      qa537Assert_(!(key in config), 'Refused to change isolated routing');
      settings.setProperty(prefix + key, String(value));
    },
    setProperties(values) {
      for (const key of Object.keys(values)) qa537Assert_(!(key in config), 'Refused to change isolated routing');
      settings.setProperties(Object.fromEntries(Object.entries(values).map(([key, value]) => [prefix + key, String(value)])));
    }
  };
  function checked(service) {
    return (id, ...args) => {
      qa537Assert_(ids.includes(id), 'Refused non-QA read');
      return service(id, ...args);
    };
  }
  const guardedSheets = {Spreadsheets:{
    Values:{
      get:checked((...args) => native.Values.get(...args)),
      batchGet:checked((...args) => native.Values.batchGet(...args))
    },
    batchUpdate(request,id) {
      qa537Assert_(ids.includes(id), 'Refused non-QA write');
      return native.batchUpdate(request,id);
    }
  }};
  const raw = guardedBooks.openById(run.productId).getSheetByName('網站同步')
    .getDataRange().getValues().slice(1)
    .map(r => ({id:r[0],brand:r[1],category:r[2],name:r[3],status:r[4],spec:r[5],price:r[6]}));
  return qa537ReleaseImplementation_({getScriptProperties:() => properties},
    {getActiveUser:() => ({getEmail:() => 'qa@example.test'})}, guardedSheets,
    guardedBooks, {getScriptCache:() => ({remove(){}})}, raw);
}

function continueV537SyncAcceptance() {
  const run = qa537Run_();
  qa537Assert_(run?.done && !run.error, '需要已完成的 V537 隔離資料');
  const client = qa537SyncClient_(run);
  const tabs = ['V537 QA Seed','V537 QA 新品牌'];
  const category = '驗收分類（改名）';
  const name = tab => '批次驗收｜' + tab;
  const find = tab => {
    const q = "'" + tab + "'!A:N";
    const rows = Sheets.Spreadsheets.Values.get(run.productId,q,{valueRenderOption:'FORMATTED_VALUE'}).values;
    return rows.find(row => row[3] === name(tab));
  };
  const stage = run.syncStage || 'batchCreate';
  switch (stage) {
    case 'batchCreate':
      qa537Assert_(tabs.every(tab=>!find(tab)), '批次驗收商品已存在');
      qa537Assert_(client.batchAddMixed535(tabs.map(tab=>({tab,category,name:name(tab),status:'下架',spec:'單包',price:'42'}))), '跨品牌批次新增失敗');
      run.syncStage = 'batchPublish';
      break;
    case 'batchPublish': {
      const rows=tabs.map(find);
      qa537Assert_(rows.every(row=>row?.[4]==='下架'&&row[6]==='42')&&rows[0][0]!==rows[1][0], '批次 SKU 或商品內容不符');
      qa537Assert_(client.batchProductStatus(rows.map((row,i)=>({
        tab:tabs[i], id:row[0], status:'上架',
        revision:JSON.stringify(row.concat(Array(13).fill('')).slice(0,13))
      }))), '批次上架失敗');
      run.syncStage = 'batchUnpublish';
      break;
    }
    case 'batchUnpublish': {
      const rows=tabs.map(find);
      qa537Assert_(rows.every(row=>row?.[4]==='上架'), '批次上架未寫入');
      qa537Assert_(client.batchProductStatus(rows.map((row,i)=>({
        tab:tabs[i], id:row[0], status:'下架',
        revision:JSON.stringify(row.concat(Array(13).fill('')).slice(0,13))
      }))), '批次下架失敗');
      run.syncStage='stockCount';
      break;
    }
    case 'stockCount': {
      qa537Assert_(tabs.map(find).every(row=>row?.[4]==='下架'), '批次下架未寫入');
      const snapshot=client.stockCatalog5344();
      const entries=[QA537_A_,QA537_LAST_].map(sku=>snapshot.stocks.find(row=>row.id===sku));
      qa537Assert_(entries.every(Boolean), '找不到隔離庫存的基礎 SKU');
      run.syncStock=entries.map(row=>({id:row.id,type:'盤點',qty:row.qty+2,reason:'V537 隔離驗收',revision:row.revision,op:Utilities.getUuid()}));
      qa537Assert_(client.stockBatch532(run.syncStock), '批次盤點失敗');
      run.syncStage='stockReplay';
      break;
    }
    case 'stockReplay': {
      const snapshot=client.stockCatalog5344();
      for (const item of run.syncStock) {
        qa537Assert_(snapshot.stocks.some(row=>row.id===item.id&&row.qty===item.qty), '批次盤點讀回不符');
      }
      qa537Assert_(client.stockBatch532(run.syncStock), '盤點重送失敗');
      run.syncStage='archive';
      break;
    }
    case 'archive': {
      const snapshot=client.stockCatalog5344();
      for (const item of run.syncStock) {
        const pool=snapshot.stocks.find(row=>row.id===item.id);
        qa537Assert_(pool?.qty===item.qty, '盤點重送造成重複調整');
        qa537Assert_(snapshot.logs.filter(row=>row[0]===item.op).length===1, '異動紀錄數量不符');
        qa537Assert_(qa537Cap_(client,item.id)===pool.qty-pool.held, '前台可售量和後台盤點不一致');
      }
      const orderBook=qa537Book_(run.orderId);
      const head=orderBook.getSheetByName('訂單總表');
      const detail=orderBook.getSheetByName('訂單明細');
      const heads=head.getDataRange().getDisplayValues();
      const ids=['MD20990101-901','MD20990101-902'];
      if (!orderBook.getSheetByName('明細刪除備份')) {
        qa537Table_(orderBook,'明細刪除備份',[['備份時間','訂單編號','商品編號','品牌','商品名稱','規格','數量','單價','小計']]);
      }
      for (const [index,id] of ids.entries()) {
        const sample=[id,'QA537_A_','QA','結案驗收','QA',1,10,10];
        if (!heads.some(row=>row[1]===id)) head.appendRow([index===0?'已完成':'已取消',id,new Date(),'QA ONLY',1,10,0,10,'測試','','','']);
        if (index===0 && !detail.getDataRange().getDisplayValues().some(row=>row[0]===id)) detail.appendRow(sample);
        const backup=orderBook.getSheetByName('明細刪除備份');
        if (index===1 && !backup.getDataRange().getDisplayValues().some(row=>row[1]===id)) backup.appendRow([new Date(),...sample]);
      }
      run.syncClosed=ids;
      SpreadsheetApp.flush();
      run.syncStage='runArchive';
      break;
    }
    case 'runArchive':
      qa537Assert_(client.archiveNow(), '結案歸檔執行失敗');
      run.syncStage='verifyArchive';
      break;
    case 'verifyArchive': {
      const book=qa537Book_(run.orderId);
      const head=book.getSheetByName('訂單總表');
      const live=head.getDataRange().getDisplayValues().map(row=>row[1]);
      const archived=book.getSheets().filter(s=>s.getName().startsWith('歷史('))
        .flatMap(s=>s.getDataRange().getDisplayValues().map(row=>row[1]));
      const detail=book.getSheetByName('訂單明細').getDataRange().getDisplayValues().map(row=>row[0]);
      qa537Assert_(run.syncClosed.every(id=>!live.includes(id)&&archived.filter(x=>x===id).length===1&&detail.includes(id)), '結案歸檔或明細讀回不符');
      run.syncStage='done';
      run.steps.push('真實 Sheets 跨品牌批次新增、批次上下架、盤點重送、前台可售量與結案歸檔：通過');
      break;
    }
    default:
      throw Error('這輪批次和同步驗收已完成');
  }
  qa537Save_(run);
  console.log(JSON.stringify({completed:stage,next:run.syncStage}));
}
