const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');

const admin=fs.readFileSync('tools/orders/Admin.html','utf8');
const mock=`<script>
  const calls=[];
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
  const rows=[{sku:'M01-0001',brand:'毛怪樂園',name:'花生殼貓砂',spec:'箱裝8入',quantity:12,expiry:'',expired:false,invalid:false},
   {sku:'M01-0002',brand:'毛怪樂園',name:'效期批次',spec:'單包',quantity:1,expiry:today,expired:false,invalid:false},
   {sku:'M01-0002',brand:'毛怪樂園',name:'效期批次',spec:'單包',quantity:2,expiry:'2020-01-01',expired:true,invalid:false}];
  function runner(ok=()=>{}, fail=()=>{}) {return new Proxy({}, {get(_, name){
    if(name==='withSuccessHandler')return fn=>runner(fn,fail);if(name==='withFailureHandler')return fn=>runner(ok,fn);
    return (...args)=>queueMicrotask(()=>{
      if(name==='inventoryVersion53591')return ok('正式後台 V537');
      if(name==='adminSettings')return ok({writable:true});
      if(name==='publicStorefrontUrl')return ok('https://example.test/');
      if(name==='catalogMeta')return ok({brands:[{tab:'CAT',brand:'貓糧'},{tab:'DOG',brand:'狗-乾糧'}],categories:['用品類']});
      if(name==='listExpiryLots536')return ok(rows);
      if(name==='receiveStockLot536'||name==='batchAddMixed535'){calls.push({name,args});return ok(true);}
      return ok([]);
    });
  }});}
  window.google={script:{run:runner(),url:{getLocation:()=>{}}}};
  window.confirm=()=>true;window.alert=msg=>{document.body.dataset.alert=msg;};
  function ok(value,msg){if(!value)throw Error(msg);}
  const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
  function tap(parent,label){const b=[...parent.querySelectorAll('button')].find(x=>x.textContent===label);ok(b&&!b.disabled,'missing button '+label);b.click();}
</script>`;
const checks=`<script>window.addEventListener('load',async()=>{try{
  await tick();
  ok(document.querySelector('#view').textContent.includes('即期商品｜1'),'dashboard uses stock dates');
  ok(document.querySelector('#view').textContent.includes('已過期｜1'),'dashboard includes expired lots');
  ok(productDates({id:'M01-0002'})==='2020-01-01、'+today,'all lot dates remain visible');
  show(1);
  const buttons=[...document.querySelectorAll('#view [data-product-add]')];
  ok(buttons.map(b=>b.textContent).join('|')==='＋ 新增商品|批次新增商品','product buttons order');
  buttons[1].click();await tick();
  const batch=document.querySelector('dialog[open]');
  ok(buttons[1].classList.contains('is-selected'),'batch selection');
  ok(batch.querySelector('select').options.length===3,'brand options');
  tap(batch,'取消');await tick();
  expiryMode='unset';show(4);await tick();
  ok(document.querySelector('#view').textContent.includes('效期未設定｜12 件'),'undated lot remains visible');
  ok(!document.querySelector('#view').textContent.includes('2020-01-01'),'unset filter excludes dated');
  expiryMode='expired';show(4);await tick();
  ok(document.querySelector('#view').textContent.includes('已過期 2020-01-01'),'expired filter');
  tap(document.querySelector('#view'),'新增進貨批次');
  const receive=document.querySelector('dialog[open]');
  const [sku,qty,expiry,reason]=receive.querySelectorAll('input');sku.value='M01-0001';qty.value='2';reason.value='隔離測試';
  tap(receive,'儲存');await tick();
  ok(calls[0]?.name==='receiveStockLot536'&&calls[0].args[0].expiry===''&&calls[0].args[0].qty===2,'undated receipt payload');
  ok(!document.body.dataset.alert,'version check');
  document.body.dataset.result='PASS';
}catch(error){document.body.dataset.result='FAIL '+error.message}});</script>`;
fs.mkdirSync('work',{recursive:true});
fs.writeFileSync('work/browser-536.html',admin.replace('<script>',mock+'<script>').replace('</html>',checks+'</html>'));

const run=(name,size,file)=>{
  const chrome=process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const url=pathToFileURL(path.resolve(file)).href;
  const command=spawnSync(chrome,['--headless','--no-sandbox','--disable-gpu','--disable-background-networking','--no-first-run',
    `--user-data-dir=${path.resolve('work/browser-536-'+name)}`,`--window-size=${size}`,'--virtual-time-budget=2000','--dump-dom',url],
    {encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:8*1024*1024});
  const result=command.stdout?.match(/data-result="([^"]+)"/)?.[1];
  console.log(name,result || command.stderr?.slice(-1000));
  assert.equal(result,'PASS');
};
run('admin-desktop','1440,900','work/browser-536.html');
run('admin-mobile','390,844','work/browser-536.html');

const csv=[['商品編號','品牌','大分類','商品名稱','上架狀態','規格','群組價格','圖片網址','商品介紹','排序','商品群組','選項名稱'],
  ['M01-0001','毛怪樂園','用品類','同庫單包','上架','單包',10,'','',1,'',''],
  ['M01-0002','毛怪樂園','用品類','同庫箱裝','上架','8入',80,'','',2,'',''],
  ['M01-0003','毛怪樂園','用品類','待盤點','上架','8入',80,'','',3,'','']].map(row=>row.join(',')).join('\n');
const salesMock=`<script>
localStorage.clear();sessionStorage.clear();
let productCsv=${JSON.stringify(csv)};
let snapshotTime=Date.now();
let stockAnswer={ok:true,version:1,available:[['M01-0001',17],['M01-0002',2],['M01-0003',null]],shared:[['M01-0001','A',1,17],['M01-0002','A',8,17]]};
window.fetch=async(url,options)=>{
 if(options?.method==='POST')throw Error('Fixture forbids live requests');
 if(url.includes('stock=1'))return {ok:!!stockAnswer,json:async()=>stockAnswer};
 if(url.includes('script.google.com'))return {ok:true,json:async()=>({ok:true,version:45,readAt:++snapshotTime,count:3,csv:productCsv})};
 return {ok:false};
};</script>`;
const salesCheck=`<script>window.addEventListener('load',async()=>{try{
 await sync();
 const requireValue=(value,message)=>{if(!value)throw Error(message);};
 const card=name=>[...document.querySelectorAll('article')].find(a=>a.querySelector('h3')?.textContent===name);
 requireValue(card('待盤點').querySelector('.purchase button').disabled,'unverified stock purchase must be disabled');
 card('同庫箱裝').querySelector('.purchase button').click();
 const d=document.querySelector('dialog[open]'),qty=d.querySelector('input');
 requireValue(qty.max==='2','two boxes allowed');qty.value='4';qty.dispatchEvent(new Event('input'));
 requireValue(qty.value==='2','box input clamps');
 [...d.querySelectorAll('button')].find(b=>b.textContent==='確認加入').click();
 card('同庫單包').querySelector('.purchase button').click();
 const single=document.querySelector('dialog[open]').querySelector('input');
 requireValue(single.max==='1','two boxes leave precisely one unit');
 document.querySelector('dialog[open]').close();
 document.getElementById('nickname').value='隔離購物測試';
 drawCart();
 requireValue(!document.getElementById('submitOrder').disabled,'valid basket is ready');
 const originalCsv=productCsv, originalStock=stockAnswer;
 productCsv=productCsv.replace('同庫箱裝,上架,8入,80','同庫箱裝,下架,8入,80');
 stockAnswer={...stockAnswer,available:[['M01-0001',7],['M01-0002',0],['M01-0003',null]],shared:[['M01-0001','A',1,7],['M01-0002','A',8,7]]};
 await sync();
 requireValue(card('同庫箱裝').querySelector('.purchase button').disabled,'updated product can no longer be bought');
 requireValue(document.getElementById('submitOrder').disabled,'outdated cart cannot be submitted');
 requireValue(document.getElementById('cartCount').textContent==='2','existing basket is retained after status change');
 productCsv=originalCsv.replace('同庫箱裝,上架,8入,80','同庫箱裝,上架,8入,85');
 stockAnswer=originalStock;
 await sync();
 requireValue(document.getElementById('cartTotal').textContent.includes('170'),'cart uses synchronized product price');
 requireValue(!document.getElementById('submitOrder').disabled,'replenished stock becomes orderable again');
 stockAnswer=null;
 await sync();
 requireValue(document.getElementById('submitOrder').disabled,'stock data failure blocks checkout');
 requireValue(document.getElementById('cartCount').textContent==='2','stock failure retains the basket');
 stockAnswer=originalStock;
 await sync();
 requireValue(!document.getElementById('submitOrder').disabled,'fresh stock recovery resumes checkout');
 document.body.dataset.result='PASS';
}catch(error){document.body.dataset.result='FAIL '+error.message}});</script>`;
const publicHtml=fs.readFileSync('index.html','utf8').replace(/<script[^>]*src="catalog\.js[^>]*><\/script>/,'');
fs.writeFileSync('work/browser-sales536.html',publicHtml.replace('</body>',()=>salesMock+'<script>'+fs.readFileSync('catalog.js','utf8')+'</script>'+salesCheck+'</body>'));
run('store-mobile','390,844','work/browser-sales536.html');
