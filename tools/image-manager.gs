// MaoDo free image review helper. Bound Google Apps Script.
function onOpen(){SpreadsheetApp.getUi().createMenu('圖片管理').addItem('建立缺圖清單','buildImageQueue').addItem('匯入已確認圖片','importImages').addToUi()}
function buildImageQueue(){
 const ss=SpreadsheetApp.getActive(), name='圖片管理', q=ss.getSheetByName(name)||ss.insertSheet(name);
 const old=q.getDataRange().getValues(); const saved=new Map(old.slice(1).map(r=>[JSON.stringify(r.slice(0,5)),r.slice(7,9)]));
 const rows=[];
 for(const s of ss.getSheets()){
 if(['目錄','網站同步',name].includes(s.getName()))continue;
 const a=s.getDataRange().getDisplayValues(); if(!a.length)continue;
 const h=a[0];if(h.slice(0,8).join('|')!=='商品編號|品牌|大分類|商品名稱|上架狀態|規格|群組價格|圖片網址')continue;
 for(const r of a.slice(1)){if(!r[3]||r[7]||!['上架','下架'].includes(r[4]))continue;
 const k=[s.getName(),r[0],r[1],r[3],r[5]], prev=saved.get(JSON.stringify(k))||['',false];
 rows.push([...k,r[4],'https://www.google.com/search?tbm=isch&q='+encodeURIComponent([r[1],r[3],r[5]].join(' ')),...prev]);}
 }
 rows.sort((a,b)=>Number(b[5]==='上架')-Number(a[5]==='上架'));
 q.clearContents();q.getRange(1,1,1,10).setValues([['分頁','編號','品牌','商品名稱','規格','狀態','圖片搜尋','圖片網址','確認授權及配對','匯入結果']]);if(rows.length){q.getRange(2,1,rows.length,9).setValues(rows);q.getRange(2,9,rows.length,1).insertCheckboxes();q.getRange(2,9,rows.length,1).setValues(rows.map(r=>[r[8]===true]));}q.setFrozenRows(1);q.getRange('A1:J1').setFontWeight('bold');ss.setActiveSheet(q);
}
function importImages(){
 const ss=SpreadsheetApp.getActive(),q=ss.getSheetByName('圖片管理');if(!q)return;
 const lock=LockService.getDocumentLock();lock.waitLock(10000);
 try{const rows=q.getDataRange().getValues();let n=0;const start=Date.now();for(let i=1;i<rows.length;i++){if(Date.now()-start>240000)break;const [tab,id,brand,name,spec,status,search,url,approved]=rows[i];if(approved!==true||!url||rows[i][9]==='已匯入')continue;
 let result='';try{if(!/^https:\/\//i.test(url))throw Error('需要 HTTPS 圖片網址');const s=ss.getSheetByName(tab);if(!s)throw Error('分頁不存在');const a=s.getDataRange().getDisplayValues();const hits=[];for(let j=1;j<a.length;j++){const r=a[j];if(r[0]===id&&r[1]===brand&&r[3]===name&&r[5]===spec)hits.push(j+1)}if(hits.length!==1)throw Error('商品已變動或重複');const cell=s.getRange(hits[0],8);if(cell.getValue())throw Error('已有圖片，不覆蓋');const response=UrlFetchApp.fetch(url,{muteHttpExceptions:true,followRedirects:true});const headers=response.getHeaders();const type=Object.keys(headers).find(k=>k.toLowerCase()==='content-type');if(response.getResponseCode()!==200||!type||!/^image\//i.test(String(headers[type])))throw Error('網址不是可讀取圖片');cell.setValue(url);result='已匯入';n++;}catch(e){result=e.message}q.getRange(i+1,10).setValue(result);}
 SpreadsheetApp.getUi().alert('本次匯入 '+n+' 筆。未完成可再次執行。');
 }finally{lock.releaseLock()}
}
