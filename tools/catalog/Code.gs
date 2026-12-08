// MaoDo V4.5 read-only public catalog API
function snapshot_(){
 const id=PropertiesService.getScriptProperties().getProperty('PRODUCT_SHEET_ID');
 if(!id)throw Error('Missing PRODUCT_SHEET_ID');
 const b=SpreadsheetApp.openById(id),s=b.getSheetByName('網站同步');
 const headers=['商品編號','品牌','大分類','商品名稱','上架狀態','規格','群組價格','圖片網址','商品介紹','排序','商品群組','選項名稱'];
 const rows=s.getRange(1,1,Math.max(1,s.getLastRow()),12).getDisplayValues();
 if(rows.shift().join('|')!==headers.join('|'))throw Error('Header mismatch');
 const seen=new Set(),data=[];
 for(const raw of rows){const r=raw.map(v=>v.trim());if(r.every(v=>!v))continue;if(!r[0]||!r[1]||!r[2]||!r[3]||!['上架','下架'].includes(r[4])||seen.has(r[0]))throw Error('Invalid product row');seen.add(r[0]);data.push(r)}
 if(!data.length)throw Error('Empty catalog');
 const csv=[headers,...data].map(r=>r.map(v=>'"'+v.replace(/"/g,'""')+'"').join(',')).join('\n');
 return {ok:true,version:45,readAt:Date.now(),count:data.length,csv};
}
function doGet(){let result;try{result=snapshot_()}catch(e){console.error(e.message);result={ok:false,version:45,message:'商品資料暫時無法讀取'}}return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON)}
function checkSetup(){const r=snapshot_();console.log('MaoDo catalog OK: '+r.count+' products')}
