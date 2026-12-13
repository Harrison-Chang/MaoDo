// Load with V537_CloudQA.gs in the isolated Apps Script project.
function continueV537CloudAcceptance() {
  const run = qa537Run_();
  qa537Assert_(run && !run.done, '沒有待續的 V537 隔離驗收');
  qa537Assert_(!run.error || run.error === 'Brand sheet is absent', '先核對目前的驗收錯誤');
  const tab = 'V537 QA 新品牌';
  const category = '驗收分類';
  const renamed = '驗收分類（改名）';
  const name = '隔離商品';
  const editedName = '隔離商品（編輯）';
  const book = qa537Book_(run.productId);
  const sheet = book.getSheetByName(tab);
  const client = qa537Client_(run, {});
  const item = {tab,category,name,status:'下架',spec:'單包',price:'31',img:'',description:'',group:'',option:'',expiry:''};
  const find = () => sheet.getRange(2, 1, Math.max(1, sheet.getLastRow() - 1), 13)
    .getDisplayValues().find(row => row[3] === name || row[3] === editedName);
  const stage = run.catalogStage || 'verifyBrand';
  try {
    switch (stage) {
      case 'verifyBrand': {
        const meta = Sheets.Spreadsheets.get(run.productId, {fields:'sheets(properties(title))'});
        qa537Assert_(meta.sheets.some(s => s.properties.title === tab) && !!sheet, '新執行仍找不到品牌分頁');
        const rows = Sheets.Spreadsheets.Values.get(run.productId, "'目錄'!A:A", {valueRenderOption:'FORMATTED_VALUE'}).values;
        qa537Assert_(rows.some(row => row[0] === tab), '目錄沒有新品牌');
        run.steps.push('新執行確認品牌分頁及目錄均已寫入');
        run.catalogStage = 'create';
        break;
      }
      case 'create':
        qa537Assert_(!!sheet, '品牌分頁不存在');
        if (!find()) qa537Assert_(client.addProduct(item), '商品新增失敗');
        run.catalogStage = 'edit';
        break;
      case 'edit': {
        const row = find();
        qa537Assert_(row?.[3] === name && row[6] === '31', '商品新增讀回不一致');
        run.catalogSku = row[0];
        qa537Assert_(client.saveProduct({...item,id:row[0],revision:JSON.stringify(row),name:editedName,price:'35'}), '商品編輯失敗');
        run.catalogStage = 'rename';
        break;
      }
      case 'rename': {
        const row = find();
        qa537Assert_(row?.[0] === run.catalogSku && row[3] === editedName && row[6] === '35', '商品編輯讀回不一致');
        qa537Assert_(client.renameCategory(category, renamed), '分類改名失敗');
        run.catalogStage = 'trash';
        break;
      }
      case 'trash': {
        const row = find();
        qa537Assert_(row?.[2] === renamed, '商品分類未同步');
        qa537Assert_(client.deleteProduct({tab,id:row[0],revision:JSON.stringify(row)}), '商品移入垃圾桶失敗');
        run.catalogStage = 'restore';
        break;
      }
      case 'restore': {
        const trashed = client.listTrash().find(row => row.product[0] === run.catalogSku);
        qa537Assert_(!!trashed && !find(), '垃圾桶讀回不一致');
        qa537Assert_(client.changeTrash(trashed.key,'restore'), '商品還原失敗');
        run.catalogStage = 'verifyRestore';
        break;
      }
      case 'verifyRestore':
        qa537Assert_(find()?.[0] === run.catalogSku &&
          !client.listTrash().some(row => row.product[0] === run.catalogSku), '商品還原讀回不一致');
        run.steps.push('真實 Sheets 品牌、分類、商品新增編輯、垃圾桶還原：通過');
        run.catalogStage = 'parallel';
        break;
      case 'parallel':
        qa537Props_().deleteProperty(QA537_KEY_+'_a');
        qa537Props_().deleteProperty(QA537_KEY_+'_b');
        ScriptApp.newTrigger('v537ParallelWorkerA').timeBased().after(1000).create();
        ScriptApp.newTrigger('v537ParallelWorkerB').timeBased().after(1000).create();
        run.steps.push('已啟動兩個隔離執行個體進行並行下單');
        run.catalogStage = 'scheduled';
        break;
      default:
        throw Error('商品驗收已完成，請查看並行測試報告');
    }
    delete run.error;
    qa537Save_(run);
    console.log(JSON.stringify({completed:stage,next:run.catalogStage,steps:run.steps}));
  } catch (error) {
    console.error(JSON.stringify({stage,message:error.message}));
    throw error;
  }
}
