const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const baseline=process.argv[2]||'../maodo-ci-pilot/source-6e573ee';
const candidate=process.argv[3]||'candidate';
const read=(dir,file)=>fs.readFileSync(path.join(dir,file),'utf8');
const original=read(baseline,'catalog.js'),patched=read(candidate,'catalog.js');
const oldAdmin=read(baseline,'tools/orders/Admin.html'),newAdmin=read(candidate,'tools/orders/Admin.html');
const oneLine=(src,name)=>{const l=src.split(/\r?\n/).find(l=>l.startsWith('function '+name+'('));assert.ok(l,name);return l};
function between(src,a,b){const start=src.indexOf(a),end=src.indexOf(b,start);assert.ok(start>=0&&end>start,a+' ... '+b);return src.slice(start,end)}
function storeOriginal(){
  const filterSort=between(original,"let q=$('search').value.trim().toLowerCase()","$('count').textContent='共 '");
  return new Function('maxCartQuantity','let directory;\n'+oneLine(original,'filterBrand')+'\n'+oneLine(original,'defaultCompare')+'\n'+oneLine(original,'pilotGroup')+'\n'+
    "return function(products,brands,brand,category,keyword,campaign,sort){directory=brands;const $=id=>({value:({search:keyword,brand,category,sort})[id]});"+filterSort+"return list;}")(p=>p.stock);
}
function storeCandidate(){
  assert.ok(patched.includes("const list=catalogListingRows(products,directory,brand,category,keyword,campaign,$('sort').value);"));
  return new Function('maxCartQuantity',oneLine(patched,'filterBrand')+'\n'+between(patched,'const catalogSearchKeys=','function purchase(')+'\n'+oneLine(patched,'pilotGroup')+'\nreturn catalogListingRows;')(p=>p.stock);
}
const readOrigAdmin=()=>{
  const code=between(oldAdmin,"let rows=data.filter(d=>[d.brand,d.name,d.spec,d.id]","list.append(el('p','共 '+rows.length+' 項'))");
  return new Function('expiryStatus',"return function(data,q,b,c,i,expiryMode,productSort){const search={value:q},brand={value:b},cat={value:c};"+code+"return rows;}")(d=>d.expiryStatus);
};
const readNewAdmin=()=>{
  assert.ok(newAdmin.includes('const rows=adminOverviewRows53917(data,search.value,brand.value,cat.value,i,expiryMode,productSort);'));
  return new Function('expiryStatus',between(newAdmin,'const adminSearchKeys53917=','function renderNav(){')+'\nreturn adminOverviewRows53917;')(d=>d.expiryStatus);
};
const base=storeOriginal(),next=storeCandidate(),aBase=readOrigAdmin(),aNext=readNewAdmin();
const directory=Array.from({length:25},(_,i)=>'品牌'+i);
const names=['貓咪主食罐','狗狗鮮肉乾','肉泥','雞肉凍乾','飼料','化毛粉','慢熟鮮食餐包','草本洗毛精'],categories=['罐頭類','保健品類','用品類','零食類','飼料類'];
function data(){let rows=[];for(let g=0;g<198;g++)for(let v=0;v<(g<85?5:4);v++)rows.push({id:'M'+String(g%19).padStart(2,'0')+'-'+String(rows.length+1).padStart(4,'0'),brand:'品牌'+g%25,name:names[g%8]+' '+g+' 口味'+v,spec:v%2?'80g':'160g',group:'系列 '+g,option:'口味'+v,category:categories[g%5],subcategory:g%2?'乾':'濕',price:(g+v)%31===0?null:(g*7847+v*293)%2300,order:g%7===0?Infinity:g%70,status:['上架','預購','下架'][(g+v)%3],stock:(g+v)%5,image:''});return rows;}
function adminData(rows){return rows.map(r=>({...r,price:r.price===null?'':r.price.toLocaleString('en-US'),created:r.order===Infinity?'':'2026-12-'+String(r.order%28+1).padStart(2,'0'),expiryStatus:['near','expired','unset'][r.stock%3]}))}
const rows=data(),ar=adminData(rows);
assert.equal(rows.length,877);assert.equal(base(rows,directory,'','','',null,'').length,198);
let sChecks=0,aChecks=0,advChecks=0;
const S=(r=rows,dir=directory,q='',b='',c='',sort='',campaign=null)=>{assert.deepEqual(next(r,dir,b,c,q,campaign,sort),base(r,dir,b,c,q,campaign,sort));sChecks++};
const A=(r=ar,q='',b='',c='',sort='low',i=1,expiry='')=>{assert.deepEqual(aNext(r,q,b,c,i,expiry,sort),aBase(r,q,b,c,i,expiry,sort));aChecks++};
const filters=[['','','',''],['肉泥','','',''],['肉','','','asc'],['肉','','','desc'],['M03-','','','asc'],['','狗-品牌3','',''],['80g','','用品類','desc'],['無符合Z','','',''],['貓咪','','','']];
const aFilters=[['','','','low'],['肉泥','','','high'],['肉','','','new'],['','','','old'],['80g','品牌3','','default'],['','','用品類','default']];
for(const [q,b,c,s] of filters)S(rows,directory,q,b,c,s);
for(const f of aFilters)A(ar,...f);
let rng=12345;const rand=()=>{rng=(Math.imul(1664525,rng)+1013904223)|0;return(rng>>>0)/4294967296};
for(let i=0;i<100;i++){let q=['','肉','猫','貓','80g','品牌'+i%25,'M0'+i%9,'不可能'][Math.floor(rand()*8)],b=rand()>.85?directory[i%25]:'',c=rand()>.85?categories[i%5]:'';S(rows,directory,q,b,c,['','asc','desc'][i%3]);A(ar,q,b,c,['default','low','high','new','old'][i%5]);}
assert.equal(sChecks,109);assert.equal(aChecks,106);
const advS=(...args)=>{S(...args);advChecks++;},advA=(...args)=>{A(...args);advChecks++;};
const r=data(),dir=directory.slice(),aa=adminData(r);
advS(r,dir);advA(aa);
dir.reverse();advS(r,dir);advS(r,dir.slice().reverse());advS(r,null);dir.push('品牌0');advS(r,dir);
r[0].name='新增中文肉條';advS(r,dir,'新增中文肉條');r[0].brand='狗-新品牌';advS(r,dir,'新品牌');
r[0].id='M03-9000';advS(r,dir,'狗-新品牌');r[0].category='新分類';advS(r,dir,'','','新分類');
r[0].subcategory='測試子類';advS(r,dir,'測試子類');r[0].spec='666g';advS(r,dir,'666g');
r[0].stock=5;advS(r,dir,'','','','asc');r[0].price=0;advS(r,dir,'','','','asc');
r[0].order=999;advS(r,dir);r[0].status='預購';advS(r,dir);
r[0].group='系列 新';advS(r,dir);r[0].option='新口味';advS(r,dir);
r[0]={...r[0],name:'完全替換'};advS(r,dir,'完全替換');advS(r.slice().reverse(),dir);
const fresh=data().slice(10,13);advS(fresh,['品牌2']);advS([],[]);advS(r,dir,'','','','desc',{skus:[r[0].id,r[1].id]});advS(r,dir,'','','','',false);advS(r,dir,'','','','',{skus:[]});
aa[0].name='使用者修改';advA(aa,'使用者修改');aa[0].brand='最新品牌';advA(aa,'最新品牌');aa[0].spec='123mg';advA(aa,'123mg');aa[0].id='NEW-1';advA(aa,'new-1');aa[0].category='新分類';advA(aa,'','','新分類');aa[0].price='9,999';advA(aa,'','','','high');aa[0].price='";bad';advA(aa,'','','','low');aa[0].price='';advA(aa,'','','','low');aa[0].created='2030-01-01';advA(aa,'','','','new');aa[0].expiryStatus='expired';advA(aa,'','','','default',4,'expired');aa[0]={...aa[0],name:'替換'};advA(aa,'替換');advA(aa.slice(5,7));advA([]);advA([{...aa[0],price:undefined}],'','','','default');advA([{...aa[0],price:undefined}],'','','','low');
// Confirm actual frontend input route and admin input listener unchanged;
// model compositionstart, intermediate input, compositionend + browser final
// input, ordinary typing and clearing. The existing behavior deliberately
// still reacts to every input event; no new debounce or composition suppression.
const entryA='for (const id of catalogFilterIds) {\n  $(id).addEventListener';
const entryB='function renderCatalogRoute()';
const eventsOrig=between(original,entryA,entryB),eventsNew=between(patched,entryA,entryB);
assert.equal(eventsOrig,eventsNew);
const adminEvent='search.oninput=()=>{filters.q=search.value;page=0;render()};';assert.ok(oldAdmin.includes(adminEvent)&&newAdmin.includes(adminEvent));
const eventSequence=[['compositionstart',''],['input','ㄇ'],['input','ㄇㄠ'],['input','貓'],['compositionend','貓'],['input','貓'],['input','貓咪'],['input','肉泥'],['input',''],['input','M03-']];
function storeEvents(code,listing){
  const catalogFilterIds=['search','brand','category','sort'];
  const catalogFilterValues={search:'',brand:'',category:'',sort:''};
  const catalogFilterParams={search:'q',brand:'b',category:'c',sort:'s'};
  const elements=Object.fromEntries(catalogFilterIds.map(id=>[id,{value:'',listeners:{},addEventListener(type,fn){this.listeners[type]=fn}}]));
  const $=id=>elements[id],events=[],location={href:'https://fixture.invalid/'};
  const history={state:null,replaceState(_state,_title,href){location.href=href}};
  const campaignId=()=>null;let overviewUrl=location.href;
  const render=()=>events.push({value:catalogFilterValues.search,href:location.href,rows:listing(rows,directory,'','',catalogFilterValues.search,null,'').map(p=>p.id)});
  eval(code);
  for(const [type,value] of eventSequence){elements.search.value=value;elements.search.listeners[type]?.({type,isComposing:type==='input'});}
  return events;
}
function adminEvents(listing){
  const search={value:'',oninput:null},filters={q:''};let page=3;const result=[];
  function render(){result.push({value:filters.q,page,rows:listing(ar,filters.q,'','',1,'','default').map(p=>p.id)})}
  eval(adminEvent);for(const [type,value] of eventSequence){search.value=value;if(type==='input')search.oninput({type,isComposing:true})}return result;
}
const oldEvents=storeEvents(eventsOrig,base),newEvents=storeEvents(eventsNew,next);
assert.deepEqual(newEvents,oldEvents);assert.equal(newEvents.length,eventSequence.filter(([t])=>t==='input').length);
assert.deepEqual(adminEvents(aBase),adminEvents(aNext));
const imeChecks=newEvents.length*2;
function stats(arr){const s=arr.slice().sort((a,b)=>a-b);return [Number(((s[(s.length-1)>>1]+s[s.length>>1])/2).toFixed(3)),Number(s[Math.ceil(s.length*.9)-1].toFixed(3))]}
function measure(base,create,invoke){
  const b=[],warm=[],cold=[],next=create();let sink=0;
  // fresh cache each cold run. Both baseline/warm use identical fixture rows and alternate.
  for(let i=0;i<30;i++){
    const one=(fn,duration)=>{const t=performance.now();const o=invoke(fn);duration.push(performance.now()-t);sink+=o.length};
    if(i%2){one(base,b);one(next,warm)}else{one(next,warm);one(base,b)}
    if(i<10){const fresh=create();one(fresh,cold)}
  }
  return {baselineN:b.length,warmN:warm.length,coldN:cold.length,baselineMedianP90ms:stats(b),candidateWarmMedianP90ms:stats(warm),candidateColdMedianP90ms:stats(cold),sink};
}
const storeMeasures=filters.slice(0,4).map(([q,b,c,s])=>({q,s,...measure(base,storeCandidate,f=>f(rows,directory,b,c,q,null,s))}));
const adminMeasures=aFilters.slice(0,3).map(([q,b,c,s])=>({q,s,...measure(aBase,readNewAdmin,f=>f(ar,q,b,c,1,'',s))}));
console.log(JSON.stringify({node:process.version,sku:rows.length,groups:base(rows,directory,'','','',null,'').length,equivalence:{store:109,admin:106,adversarial:advChecks,imeEventComparisons:imeChecks},storeMeasures,adminMeasures},null,2));
