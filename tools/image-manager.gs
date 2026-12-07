// MaoDo free image review helper. Bound Google Apps Script.
function onOpen(){SpreadsheetApp.getUi().createMenu('圖片管理').addItem('建立缺圖清單','buildImageQueue').addItem('設定圖片來源','configureImageSources').addItem('自動擷取商品圖片','autoFindImages').addItem('匯入已確認圖片','importImages').addToUi()}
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
 if(q.getMaxRows()<rows.length+1)q.insertRowsAfter(q.getMaxRows(),rows.length+1-q.getMaxRows());q.clearContents();q.getRange(1,1,1,10).setValues([['分頁','編號','品牌','商品名稱','規格','狀態','圖片搜尋','圖片網址','確認授權及配對','匯入結果']]);if(rows.length){q.getRange(2,1,rows.length,9).setValues(rows);q.getRange(2,9,rows.length,1).insertCheckboxes();q.getRange(2,9,rows.length,1).setValues(rows.map(r=>[r[8]===true]));}q.setFrozenRows(1);q.getRange('A1:J1').setFontWeight('bold');ss.setActiveSheet(q);
}
function importImages(){
 const ss=SpreadsheetApp.getActive(),q=ss.getSheetByName('圖片管理');if(!q)return;
 const lock=LockService.getDocumentLock();lock.waitLock(10000);
 try{const rows=q.getDataRange().getValues();let n=0;const start=Date.now();for(let i=1;i<rows.length;i++){if(Date.now()-start>240000)break;const [tab,id,brand,name,spec,status,search,url,approved]=rows[i];if(approved!==true||!url||rows[i][9]==='已匯入')continue;
 let result='';try{if(!/^https:\/\//i.test(url))throw Error('需要 HTTPS 圖片網址');const s=ss.getSheetByName(tab);if(!s)throw Error('分頁不存在');const a=s.getDataRange().getDisplayValues();const hits=[];for(let j=1;j<a.length;j++){const r=a[j];if(r[0]===id&&r[1]===brand&&r[3]===name&&r[5]===spec)hits.push(j+1)}if(hits.length!==1)throw Error('商品已變動或重複');const cell=s.getRange(hits[0],8);if(cell.getValue())throw Error('已有圖片，不覆蓋');const response=UrlFetchApp.fetch(url,{muteHttpExceptions:true,followRedirects:true});const headers=response.getHeaders();const type=Object.keys(headers).find(k=>k.toLowerCase()==='content-type');if(response.getResponseCode()!==200||!type||!/^image\//i.test(String(headers[type])))throw Error('網址不是可讀取圖片');cell.setValue(url);result='已匯入';n++;}catch(e){result=e.message}q.getRange(i+1,10).setValue(result);}
 SpreadsheetApp.getUi().alert('本次匯入 '+n+' 筆。未完成可再次執行。');
 }finally{lock.releaseLock()}
}

 // V2: crawl explicitly supplied public product sitemaps, no paid API.
 function configureImageSources(){
 const ss=SpreadsheetApp.getActive();let s=ss.getSheetByName('圖片來源');
 if(!s){s=ss.insertSheet('圖片來源');s.appendRow(['品牌（與清單一致）','公開商品 sitemap XML 網址','已取得圖片使用授權（勾選）']);s.getRange('C2:C100').insertCheckboxes();s.setFrozenRows(1);}
 ss.setActiveSheet(s);
 }
 function imageXmlUrls(url,depth){
 if(depth>2||!/^https:\/\//i.test(url))return [];
 const res=UrlFetchApp.fetch(url,{muteHttpExceptions:true});if(res.getResponseCode()!==200)return [];
 const root=XmlService.parse(res.getContentText()).getRootElement(),ns=root.getNamespace();
 if(root.getName()==='sitemapindex'){let out=[];for(const e of root.getChildren('sitemap',ns).filter(e=>/product|商品/i.test(e.getChildText('loc',ns)||'')).slice(0,5)){out=out.concat(imageXmlUrls(e.getChildText('loc',ns),depth+1));}return out;}
 const im=XmlService.getNamespace('http://www.google.com/schemas/sitemap-image/1.1');
 return root.getChildren('url',ns).map(e=>({page:e.getChildText('loc',ns),images:e.getChildren('image',im).map(i=>({url:i.getChildText('loc',im),title:i.getChildText('title',im)||i.getChildText('caption',im)||''}))})).filter(e=>e.page&&e.images.length);
 }
 function imageNorm(s){return String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');}
 function autoFindImages(){
 const ss=SpreadsheetApp.getActive(),q=ss.getSheetByName('圖片管理'),s=ss.getSheetByName('圖片來源');if(!q||!s){SpreadsheetApp.getUi().alert('請先建立缺圖清單及圖片來源');return;}
 const rows=q.getDataRange().getValues(), sources=s.getDataRange().getValues().slice(1),start=Date.now();let n=0;
 for(const [brand,url,authorized] of sources){if(!brand||!url||Date.now()-start>180000)continue;let items;try{items=imageXmlUrls(String(url),0)}catch(e){continue;}
 for(let i=1;i<rows.length;i++){if(Date.now()-start>210000)break;const r=rows[i];if(r[2]!==brand||r[7])continue;const name=imageNorm(r[3]),spec=imageNorm(r[4]),b=imageNorm(brand);const short=name.startsWith(b)?name.slice(b.length):name;if(short.length<4)continue;
 const matches=[];for(const item of items){for(const im of item.images){let p='';try{p=decodeURIComponent(item.page)}catch(e){p=item.page}const t=imageNorm(im.title+' '+p);if(t.includes(short)&&spec&&t.includes(spec)&&/^https:\/\//i.test(im.url||''))matches.push(im.url);}}
 const unique=[...new Set(matches)];if(unique.length!==1)continue;try{const res=UrlFetchApp.fetch(unique[0],{muteHttpExceptions:true});const h=res.getHeaders(),k=Object.keys(h).find(k=>k.toLowerCase()==='content-type');if(res.getResponseCode()!==200||!k||!/^image\//i.test(String(h[k])))continue;if(q.getRange(i+1,8).getValue())continue;q.getRange(i+1,8,1,3).setValues([[unique[0],authorized===true,authorized===true?'已配對，待匯入':'已配對，待授權確認']]);rows[i][7]=unique[0];n++;}catch(e){}
 }}
 SpreadsheetApp.getUi().alert('本次找到 '+n+' 筆圖片；未配對者保留空白。');
 }
