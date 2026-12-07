const $=id=>document.getElementById(id);
let products=[], loaded=false, busy=false;
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function photo(p){let url;try{url=new URL(p.image,location.href)}catch{}if(p.image&&url&&['http:','https:'].includes(url.protocol)){const e=node('img',undefined,'photo');e.src=url.href;e.alt=p.name;e.loading='lazy';e.onerror=()=>e.replaceWith(node('div','無商品圖片','photo'));return e}return node('div','無商品圖片','photo')}
function options(id,values){const el=$(id),old=el.value;el.replaceChildren(new Option('全部',''));[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-Hant')).forEach(v=>el.add(new Option(v,v)));if([...el.options].some(o=>o.value===old))el.value=old}
function filters(){options('brand',products.map(p=>p.brand));options('category',products.map(p=>p.category));subfilters()}
function subfilters(){options('subcategory',products.filter(p=>!$('category').value||p.category===$('category').value).map(p=>p.subcategory))}
function money(p){return p.price===null?'價格未定':'NT$ '+p.price.toLocaleString('zh-TW')}
function render(){let q=$('search').value.trim().toLowerCase();let list=products.filter(p=>(!$('brand').value||p.brand===$('brand').value)&&(!$('category').value||p.category===$('category').value)&&(!$('subcategory').value||p.subcategory===$('subcategory').value)&&[p.name,p.brand,p.category,p.subcategory,p.spec,p.id].join(' ').toLowerCase().includes(q));if($('sort').value==='asc')list.sort((a,b)=>(a.price??Infinity)-(b.price??Infinity));if($('sort').value==='desc')list.sort((a,b)=>(b.price??-Infinity)-(a.price??-Infinity));$('count').textContent='共 '+list.length+' 項商品';$('grid').replaceChildren();for(const p of list){const a=node('article');const b=node('button','查看詳情');b.onclick=()=>detail(p);a.append(photo(p),node('p',p.brand+' · '+p.category+' / '+p.subcategory,'muted'),node('h3',p.name),node('p',p.spec,'muted'),node('p',money(p),'price'),b);$('grid').append(a)}if(!list.length)$('grid').append(node('p','沒有符合條件的商品'))}
function detail(p){$('detailBody').replaceChildren(photo(p),node('h2',p.name),node('p',money(p),'price'),...['品牌：'+p.brand,'分類：'+p.category+' / '+p.subcategory,'規格：'+p.spec,'編號：'+p.id,p.description].map(t=>node('p',t)));$('detail').showModal()}
['brand','subcategory','sort'].forEach(id=>$(id).onchange=render);$('category').onchange=()=>{subfilters();render()};$('search').oninput=render;$('reset').onclick=()=>{['brand','category','subcategory','search','sort'].forEach(id=>$(id).value='');subfilters();render()};$('close').onclick=()=>$('detail').close();

const source="https://docs.google.com/spreadsheets/d/e/2PACX-1vRsS2aYqvJI6mtE0hCYdm2D_smoGsvTLABzYKXD6iyeO67MRJUqJsnAuf-ok_BiFBqEeXU0DOHRDnc3/pub?gid=38237595&single=true&output=csv";
function parseCSV(text){
 const rows=[];let row=[],field='',quoted=false;
 text=text.replace(/^\uFEFF/,'');
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++}else if(c==='"')quoted=false;else field+=c}else if(c==='"'&&field===''){quoted=true}else if(c===','){row.push(field);field=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field=''}else field+=c}
 if(quoted)throw Error('CSV 格式錯誤');if(field||row.length){row.push(field);rows.push(row)}return rows;
}
function fromCSV(text){const rows=parseCSV(text);const headers=(rows.shift()||[]).map(x=>x.trim());for(const h of ['商品名稱','品牌','大分類','上架狀態'])if(!headers.includes(h))throw Error('商品欄位設定不完整');
 return rows.map((r,i)=>{const get=(...keys)=>{for(const k of keys){const n=headers.indexOf(k);if(n>=0)return (r[n]||'').trim()}return ''};const price=get('群組價格','售價','價格').replace(/,/g,'');return {id:get('商品編號')||'P-'+(i+1),name:get('商品名稱'),brand:get('品牌'),category:get('大分類'),subcategory:get('細項','子分類'),price:price&&Number.isFinite(Number(price))&&Number(price)>=0?Number(price):null,spec:get('規格'),image:get('圖片網址'),description:get('商品介紹'),status:get('上架狀態'),order:get('排序')===''?Infinity:Number(get('排序'))}}).filter(p=>p.status==='上架'&&p.name&&p.brand&&p.category).sort((a,b)=>a.order-b.order);
}
async function sync(){if(busy)return;busy=true;try{const r=await fetch(source+'&_='+Date.now(),{cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('資料來源無法讀取');const next=fromCSV(await r.text());products=next;loaded=true;filters();render();$('syncStatus').textContent='資料更新：'+new Date().toLocaleTimeString('zh-TW')}catch(e){if(!loaded)$('count').textContent='商品資料暫時無法載入';$('syncStatus').textContent='同步失敗，稍後自動重試'+(loaded?'（目前顯示上次資料）':'')}finally{busy=false}}
sync();setInterval(sync,60000);
