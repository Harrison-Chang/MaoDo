// Run from repo root with Node. Only isolated cart code is served on an ephemeral loopback origin.
const fs=require('node:fs'),http=require('node:http');
const src=fs.readFileSync('catalog.js','utf8');
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const html=`<!doctype html><meta charset="utf-8"><pre id="log">Running</pre>
<div><span id="orderStatus"></span></div><input id="nickname"><button id="submitOrder"></button>
<script>
const $=id=>document.getElementById(id),drawCart=()=>({}),syncCheckoutSettings=()=>{},notify=()=>{};
const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text||'';return e};
const confirm=()=>true;
const navigator=location.search==='?fallback'?{}:window.navigator;
${part('const cartKey=','const legacyKeyOf=')}
${part('function supportExit(','async function postOrder(')}
const check=(x)=>{if(!x)throw Error('assertion failed '+location.search)};
(async()=>{
  if(!location.search)check(!!navigator.locks);
  const r=cartRev;
  const result=await Promise.allSettled([commitCart(r,[],null),commitCart(r,[],null)]);
  check(result.filter(x=>x.status==='fulfilled').length===1);
  await commitCart(cartRev,[{key:'sku:X',qty:1}],{nickname:'sample',requestId:'ref123456',items:[],createdAt:Date.now()-86401000});
  await expirePending();
  check(!localStorage.getItem(cartKey).includes('sample')&&pendingOrder.expired);
  const stale=document.querySelector('[data-support-exit] button');
  check(stale);
  await commitCart(cartRev,cart,{requestId:'new',nickname:'test',items:[],createdAt:Date.now()});
  await stale.onclick();check(pendingOrder.requestId==='new');
  supportExit('new');await document.querySelector('[data-support-exit] button').onclick();
  check(!pendingOrder&&cart.length===1);
  await commitCart(cartRev,[],null);
  $('log').textContent='PASS '+(navigator.locks?'Web Locks':'IndexedDB')+' | revision conflict | expiry | stale action | keep cart';
})().catch(e=>$('log').textContent=e.stack);
</script>`;
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)});
server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/'));
setTimeout(()=>server.close(),180000);
