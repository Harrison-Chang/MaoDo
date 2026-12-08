const SHEET_ID='1-34EIKoELit4r-mmcnApsv84Orv2d3GqCJZf2emBFRI';
const REPO='Harrison-Chang/MaoDo';
function doGet(){return HtmlService.createHtmlOutputFromFile('Upload').setTitle('MaoDo 圖片管理');}
function book_(){return SpreadsheetApp.openById(SHEET_ID)}
function brandRows_(book){const s=book.getSheetByName('目錄');return s.getRange(1,1,Math.max(1,s.getLastRow()),1).getDisplayValues().flat().map(x=>x.trim())}
function brands(){return brandRows_(book_()).filter(Boolean)}
function tab_(b,book,rows){book=book||book_();rows=rows||brandRows_(book);if(!rows.includes(b))throw Error('品牌不存在');const s=book.getSheetByName(b)||book.getSheetByName(b+' ');if(!s)throw Error('找不到品牌分頁');return s}
function items(b){const s=tab_(b);return s.getDataRange().getDisplayValues().slice(1).filter(r=>r[3]).map(r=>({id:r[0],name:r[3],spec:r[5],brand:r[1]}))}
function upload(p){const started=Date.now();const lock=LockService.getScriptLock();lock.waitLock(30000);try{const book=book_(),rows=brandRows_(book);
const token=PropertiesService.getScriptProperties().getProperty('MAODO_GITHUB_TOKEN');if(!token)throw Error('尚未設定 GitHub 授權');
if(!rows.includes(p.brand))throw Error('品牌不存在');
const bytes=Utilities.base64Decode(p.data);if(bytes.length>4000000||bytes.length<12)throw Error('圖片大小不符');
const u=bytes.map(x=>x&255);if(!(u[0]===255&&u[1]===216&&u[2]===255))throw Error('只接受轉換後的 JPEG');
let sheet,row,col;if(p.kind==='logo'){sheet=book.getSheetByName('目錄');const matches=rows.map((x,i)=>x.trim()===p.brand?i+1:0).filter(Boolean);if(matches.length!==1)throw Error('品牌不唯一');row=matches[0];col=3}else{sheet=tab_(p.brand,book,rows);const matches=sheet.getDataRange().getDisplayValues().map((r,i)=>r[0]===p.id&&r[1]===p.itemBrand&&r[3]===p.name&&r[5]===p.spec?i+1:0).filter(Boolean);if(matches.length!==1)throw Error('商品已變更或不唯一，請重新選擇');row=matches[0];col=8}
const path='images/'+(p.kind==='logo'?'brands/':'products/')+Utilities.getUuid()+'.jpg';
const prepared=Date.now();const res=UrlFetchApp.fetch('https://api.github.com/repos/'+REPO+'/contents/'+path,{method:'put',contentType:'application/json',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},payload:JSON.stringify({message:'Upload MaoDo image',content:p.data,branch:'main'}),muteHttpExceptions:true});if(res.getResponseCode()!==201)throw Error('GitHub 上傳失敗 HTTP '+res.getResponseCode());
const uploaded=Date.now();const url='https://raw.githubusercontent.com/'+REPO+'/main/'+path;sheet.getRange(row,col).setValue(url);if(p.kind==='logo')sheet.getRange(row,2).setFormula('=IF(C'+row+'="","",IMAGE(C'+row+'))');SpreadsheetApp.flush();return {url,prepareMs:prepared-started,githubMs:uploaded-prepared,sheetMs:Date.now()-uploaded,totalMs:Date.now()-started};
}finally{lock.releaseLock()}}
