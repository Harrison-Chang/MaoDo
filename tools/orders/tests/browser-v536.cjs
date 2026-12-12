const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');

const admin=fs.readFileSync('tools/orders/Admin.html','utf8');
const mock=`<script>
  const calls=[];
  let settings={email:'owner@example.test',version:'正式後台 V537',writable:true,
    adminManagement:{emails:['owner@example.test','existing@example.test']}};
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
  const rows=[{sku:'M01-0001',brand:'毛怪樂園',name:'花生殼貓砂',spec:'箱裝8入',quantity:12,expiry:'',expired:false,invalid:false},
   {sku:'M01-0002',brand:'毛怪樂園',name:'效期批次',spec:'單包',quantity:1,expiry:today,expired:false,invalid:false},
   {sku:'M01-0002',brand:'毛怪樂園',name:'效期批次',spec:'單包',quantity:2,expiry:'2020-01-01',expired:true,invalid:false}];
  function runner(ok=()=>{}, fail=()=>{}) {return new Proxy({}, {get(_, name){
    if(name==='withSuccessHandler')return fn=>runner(fn,fail);if(name==='withFailureHandler')return fn=>runner(ok,fn);
    return (...args)=>queueMicrotask(()=>{
      if(name==='inventoryVersion53591')return ok('正式後台 V537');
      if(name==='adminSettings')return ok(settings);
      if(name==='addAdminAccount'){
        calls.push({name,args});
        settings.adminManagement.emails.push(args[0]);
        return ok({added:true,emails:settings.adminManagement.emails});
      }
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
  await tick();show(1);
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
  show(6);await tick();
  const form=document.querySelector('#view form');
  ok(form&&document.querySelector('#view').textContent.includes('existing@example.test'),'owner settings list');
  form.querySelector('input').value='existing@example.test';
  form.requestSubmit();await tick();
  ok(!document.querySelector('dialog[open]')&&calls.length===1,'duplicate stays local');
  form.querySelector('input').value='NEW@example.test';
  form.requestSubmit();await tick();
  const confirmation=document.querySelector('dialog[open]');
  ok(confirmation?.textContent.includes('new@example.test'),'confirmation identifies account');
  tap(confirmation,'確認');await tick();await tick();
  ok(calls[1]?.name==='addAdminAccount'&&calls[1].args[0]==='new@example.test','confirmed account RPC');
  ok(document.querySelector('#view').textContent.includes('new@example.test'),'updated list');
  settings={...settings,writable:false};show(6);await tick();
  ok(!document.querySelector('#view form')&&document.querySelector('#view').textContent.includes('唯讀驗收'),'read-only setting');
  settings={...settings,writable:true,adminManagement:null};show(6);await tick();
  ok(!document.querySelector('#view form')&&!document.querySelector('#view').textContent.includes('existing@example.test'),'staff settings hide list');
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
const csv=${JSON.stringify(csv)};
window.fetch=async(url,options)=>{
 if(options?.method==='POST')throw Error('Fixture forbids live requests');
 if(url.includes('stock=1'))return {ok:true,json:async()=>({ok:true,version:1,available:[['M01-0001',17],['M01-0002',2],['M01-0003',null]],shared:[['M01-0001','A',1,17],['M01-0002','A',8,17]]})};
 if(url.includes('script.google.com'))return {ok:true,json:async()=>({ok:true,version:45,readAt:Date.now(),count:3,csv})};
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
 document.body.dataset.result='PASS';
}catch(error){document.body.dataset.result='FAIL '+error.message}});</script>`;
const publicHtml=fs.readFileSync('index.html','utf8').replace(/<script[^>]*src="catalog\.js[^>]*><\/script>/,'');
fs.writeFileSync('work/browser-sales536.html',publicHtml.replace('</body>',()=>salesMock+'<script>'+fs.readFileSync('catalog.js','utf8')+'</script>'+salesCheck+'</body>'));
run('store-mobile','390,844','work/browser-sales536.html');
