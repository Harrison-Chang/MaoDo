const $=id=>document.getElementById(id);
let products=[], loaded=false, catalogFresh=false, busy=false, directory=null, brandLogos=new Map();
const brandSource="https://docs.google.com/spreadsheets/d/e/2PACX-1vRsS2aYqvJI6mtE0hCYdm2D_smoGsvTLABzYKXD6iyeO67MRJUqJsnAuf-ok_BiFBqEeXU0DOHRDnc3/pub?gid=1120580953&single=true&output=csv";
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function photo(p,cover=mediaCover(p),eager=false){const logo=brandLogos.get(p.brand)||brandLogos.get(p.brand.replace(/^狗-/,'') )||'';const candidates=[cover,p.image,['上架','預購'].includes(p.status)?logo:''].filter(Boolean);const placeholder=()=>node('div','無商品圖片','photo');const e=node('img',undefined,'photo');e.alt=p.name;e.referrerPolicy='no-referrer';e.loading=eager?'eager':'lazy';function next(){while(candidates.length){try{const u=new URL(candidates.shift(),location.href);if(['http:','https:'].includes(u.protocol)){e.src=u.href;return true}}catch{}}return false}e.onerror=()=>{if(!next())e.replaceWith(placeholder())};return next()?e:placeholder()}
function options(id,values,ordered=false){const el=$(id),old=catalogFilterValues[id];el.replaceChildren(new Option('全部',''));(ordered?[...new Set(values.filter(Boolean))]:[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-Hant'))).forEach(v=>el.add(new Option(v,v)));if([...el.options].some(o=>o.value===old))el.value=old}
function filterBrand(p){return /^(M03|M11)-/.test(p.id)&&!/^狗[-－]/.test(p.brand)?'狗-'+p.brand:p.brand}
function filters(){const visible=new Set(products.map(filterBrand));const brands=[...(directory||[]).filter(brand=>visible.has(brand)),...visible];options('brand',brands,directory!==null);options('category',products.map(p=>p.category))}
function money(p){return p.price===null?'價格未定':'NT$ '+p.price.toLocaleString('zh-TW')}
function defaultCompare(a,b){const ranks=new Map((directory||[]).map((v,i)=>[v,i]));const ar=ranks.get(filterBrand(a))??Infinity,br=ranks.get(filterBrand(b))??Infinity;return (ar-br)||filterBrand(a).localeCompare(filterBrand(b),'zh-Hant')||((Number.isFinite(a.order)?a.order:Infinity)-(Number.isFinite(b.order)?b.order:Infinity))||a.id.localeCompare(b.id,'zh-Hant',{numeric:true})}
function purchase(p){const wrap=node('div',undefined,'purchase');const limit = maxCartQuantity(p);
const buy=node('button', !limit ? (p.status === '上架' && capBySku.get(p.id) !== 0 ? '庫存待確認' : '售完') : p.status==='預購'?'預購':'加入購物車');
buy.disabled = !limit;buy.onclick=()=>chooseQuantity(p);wrap.append(buy);return wrap}
function quantityPicker(product, onLimitChange) {
  const input = node('input');
  input.type = 'number';
  input.min = '1';
  input.step = '1';
  input.inputMode = 'numeric';
  input.setAttribute('aria-label', '購買數量');
  const minus = node('button', '−', 'secondary'), plus = node('button', '＋', 'secondary');
  minus.setAttribute('aria-label', '減少數量');
  plus.setAttribute('aria-label', '增加數量');
  const step = node('div', undefined, 'qtyStep'), subtotal = node('p', undefined, 'price');
  const hint = node('p', undefined, 'muted');
  hint.setAttribute('aria-live', 'polite');
  step.append(minus, input, plus);

  function set(value, allowEmpty = false) {
    const limit = cartAllowance(keyOf(product));
    const empty = allowEmpty && input.value === '';
    const quantity = limit ? Math.max(1, Math.min(limit, Math.trunc(Number(value) || 1))) : 0;
    input.max = String(limit || 1);
    input.value = limit && !empty ? String(quantity) : '';
    input.disabled = limit === 0;
    minus.disabled = !limit || empty || quantity <= 1;
    plus.disabled = !limit || empty || quantity >= limit;
    hint.textContent = limit ? '還可加入 ' + limit + ' 件' : '目前已無可加入的庫存';
    subtotal.textContent = '小計 NT$ ' + (product.price * (empty ? 0 : quantity)).toLocaleString('zh-TW');
    onLimitChange(!limit || empty);
    return quantity;
  }
  minus.onclick = () => set(Number(input.value) - 1);
  plus.onclick = () => set(Number(input.value) + 1);
  input.oninput = () => set(input.value, true);
  input.onchange = () => set(input.value);
  set(1);
  return {step, subtotal, hint, quantity: () => set(input.value), refresh: () => set(input.value, true)};
}

function chooseQuantity(product, onCancel) {
  const current = stockByKey.get(keyOf(product));
  if (!current || !cartAllowance(keyOf(product))) {
    notify('目前已無可加入的庫存');
    return;
  }
  const dialog = node('dialog');
  dialog.className = 'quantityDialog';
  dialog.setAttribute('aria-label', '選擇購買數量');
  const cancel = node('button', onCancel ? '返回口味' : '取消', 'secondary');
  const confirm = node('button', '確認加入');
  const error = node('p');
  error.setAttribute('role', 'status');
  const picker = quantityPicker(current, disabled => { confirm.disabled = disabled; });
  const actions = node('div', undefined, 'quantityActions');
  let confirmed = false;
  cancel.onclick = () => dialog.close();
  confirm.onclick = async () => {
    const qty = picker.quantity();
    if (!qty || !await addCart(current, qty)) {
      error.textContent = $('cartNotice').textContent;
      return;
    }
    confirmed = true;
    dialog.close();
    if ($('detail').open) $('detail').close();
  };
  actions.append(cancel, confirm);
  dialog.append(node('h2', '選擇購買數量'), node('strong', displayName(current)),
    node('p', current.spec, 'muted'), node('p', '單價 ' + money(current)),
    picker.step, picker.hint, picker.subtotal, error, actions);
  watchStock(dialog, picker.refresh);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (!confirmed && onCancel) onCancel();
  }, {once: true});
  document.body.append(dialog);
  dialog.showModal();
  confirm.focus();
}
// V4.4 pilot: exact SKU allowlist, no changes to source rows.

const dogProductIds=new Set(["M03-0001","M03-0002","M03-0003","M03-0004","M03-0005","M03-0006","M03-0007","M03-0008","M03-0009","M03-0010","M03-0011","M03-0012","M03-0013","M03-0014","M03-0015","M03-0016","M03-0017","M03-0018","M03-0019","M03-0020","M03-0021","M03-0022","M03-0023","M03-0024","M03-0025","M03-0026","M03-0027","M03-0028","M03-0029","M03-0030","M03-0031","M03-0032","M03-0033","M03-0034","M03-0035","M03-0036","M03-0037","M11-0001","M11-0002","M11-0003","M11-0004","M11-0005","M11-0006","M11-0007","M11-0008","M11-0009","M11-0010","M11-0011","M11-0012","M11-0013","M11-0014","M11-0015","M11-0016","M11-0017","M11-0018","M11-0019","M11-0020","M11-0021","M11-0022","M11-0023","M11-0024","M11-0025","M11-0026","M11-0027","M11-0028","M11-0029","M11-0030","M11-0031","M11-0032","M11-0033","M11-0034","M11-0035","M11-0036","M11-0037","M11-0038","M11-0039","M11-0040","M11-0041","M11-0042","M11-0043","M11-0044","M11-0045","M11-0046","M11-0047","M11-0048","M11-0049","M11-0050","M11-0051","M11-0052","M11-0053","M11-0054","M11-0055","M11-0056","M11-0057","M11-0058","M11-0059","M11-0060","M11-0061","M11-0062","M11-0063","M11-0064","M11-0065","M11-0066","M11-0067","M11-0068","M11-0069","M11-0070"]);
function displayName(p){return (/^(M03|M11)-/.test(p.id)?'【犬用】':'')+p.name}
function pilotGroup(list,all){const map=new Map(),by=new Map(all.map(p=>[p.id,p])),used=new Set();function register(def){const variants=def.members.map(([id,name,flavor])=>{const p=by.get(id);return p&&p.name===name&&p.brand===def.brand&&p.category===def.category&&p.spec&&!used.has(id)?{...p,flavor}:null});if(variants.length<2||variants.some(p=>!p)||new Set(variants.map(p=>JSON.stringify([p.flavor,p.spec]))).size!==variants.length)return;const first=variants[0],prices=variants.map(p=>p.price).filter(x=>x!==null),available=variants.filter(p=>maxCartQuantity(p)>0),flavors=new Set(variants.map(p=>p.flavor).filter(Boolean)),specs=new Set(variants.map(p=>p.spec));const g={...first,groupId:first.id,groupName:def.name,name:def.name,spec:[flavors.size?flavors.size+' 種選項':'',specs.size>1?specs.size+' 種規格':first.spec].filter(Boolean).join('｜'),image:(variants.find(p=>p.image)||first).image,status:variants.some(p=>p.status==='上架')?'上架':variants.some(p=>p.status==='預購')?'預購':'下架',price:prices.length?Math.min(...prices):null,variants,available,priceLabel:prices.length&&Math.min(...prices)!==Math.max(...prices)?'NT$ '+Math.min(...prices).toLocaleString('zh-TW')+'–'+Math.max(...prices).toLocaleString('zh-TW'):null};for(const p of variants){map.set(p.id,g);used.add(p.id)}}const buckets=new Map();for(const p of all){if(!p.group)continue;const k=JSON.stringify([p.id.split('-')[0],p.brand,p.category,p.group]);if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(p)}for(const ps of buckets.values()){const p=ps[0];register({name:p.group,brand:p.brand,category:p.category,members:ps.map(x=>[x.id,x.name,x.option])})}const seen=new Set();return list.flatMap(p=>{const g=map.get(p.id);if(!g)return [p];if(seen.has(g.groupId))return [];seen.add(g.groupId);return [g]})}
function chooseVariant(g){g=pilotGroup(products,products).find(p=>p.groupId===g.groupId);if(!g){notify('商品資料已更新，請重新選擇');return}const d=node('dialog',undefined,'quantityDialog variantDialog');
  const title=node('h2',displayName(g));
  title.id='variantDialogTitle';
  d.setAttribute('aria-labelledby',title.id);
  const topBar=node('div',undefined,'detailDialogBar');
  const topClose=node('button','×','detailClose secondary');
  topClose.type='button';
  topClose.setAttribute('aria-label','關閉口味與規格視窗');
  topClose.onclick=()=>d.close();
  topBar.append(topClose);
  const body=node('div',undefined,'variantDialogBody');
  body.append(title,node('p',g.spec,'muted'));
  d.append(topBar,body);
  const flavors=[...new Set(g.variants.map(p=>p.flavor))],flavorBox=node('div'),specBox=node('div'),panel=node('div'),actions=node('div'),close=node('button','關閉','secondary'),confirm=node('button','加入購物車');let flavor=flavors.length===1?flavors[0]:null,selected=null;actions.style.display='flex';actions.style.gap='8px';close.style.flex='1';confirm.style.flex='2';close.onclick=()=>d.close();confirm.disabled=true;actions.append(close,confirm);body.append(flavorBox,specBox,panel,actions);let refreshSelection=()=>{};watchStock(d,()=>refreshSelection());const available=p=>cartAllowance(keyOf(p))>0;function option(label,enabled,active,click){const b=node('button',label,'variantOption '+(enabled?'variantAvailable':'variantUnavailable'));b.disabled=!enabled;b.setAttribute('aria-pressed',String(active));b.classList.toggle('variantSelected',active);b.onclick=click;return b}function draw(previousSpec=null){flavorBox.replaceChildren();specBox.replaceChildren();panel.replaceChildren();confirm.disabled=true;selected=null;refreshSelection=()=>{};if(flavors.some(Boolean)){flavorBox.append(node('strong','選擇口味／配方'));for(const v of flavors)flavorBox.append(option(v||'原款',g.variants.some(p=>p.flavor===v&&available(p)),flavor===v,()=>{if(flavor===v)return;const previousSpec=selected?.spec??null;flavor=v;draw(previousSpec)}))}if(flavor===null)return;const variants=g.variants.filter(p=>p.flavor===flavor);specBox.append(node('strong','選擇規格'));for(const p of variants)specBox.append(option(p.spec,available(p),false,()=>select(p)));const retained=variants.find(p=>p.spec===previousSpec&&available(p));if(retained)select(retained);else if(previousSpec===null&&variants.length===1&&available(variants[0]))select(variants[0]);else if(previousSpec!==null)panel.append(node('p','原規格不適用，請重新選擇規格','muted'))}function select(p){selected=p;for(const b of specBox.querySelectorAll('button')){const active=b.textContent===p.spec;b.setAttribute('aria-pressed',String(active));b.classList.toggle('variantSelected',active)}panel.replaceChildren();confirm.disabled=true;if(p.image)panel.append(photo(p));panel.append(node('p', '單價 ' + money(p)));
    const picker = quantityPicker(p, disabled => { confirm.disabled = disabled; });
    refreshSelection = picker.refresh;
    const error = node('p');
    error.setAttribute('role', 'status');
    confirm.onclick = async () => {
      const qty = picker.quantity();
      if (qty && await addCart(p, qty)) d.close();
      else error.textContent = $('cartNotice').textContent;
    };
    panel.append(picker.step, picker.hint, picker.subtotal, error);
  }d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();draw()}
function groupPurchase(g){const w=node('div',undefined,'purchase'),b=node('button',g.available.length?(g.groupName==='豹好餵凍乾保健品'?'選擇配方':'選擇口味'):g.status==='下架'?'售完':'庫存待確認');b.disabled=!g.available.length;b.onclick=()=>chooseVariant(g);w.append(b);return w}
function stockBadge(product) {
  const items = product.variants || [product];
  if (items.some(item => item.status === '上架' && maxCartQuantity(item) > 0)) return node('p', '● 現貨', 'stock');
  if (items.some(item => item.status === '預購')) return node('p', '● 預購', 'preorder');
  const waiting = items.some(item => item.status === '上架' && (!loaded || !Number.isSafeInteger(capBySku.get(item.id))));
  return node('p', waiting ? '● 庫存待確認' : '● 售完', 'sold');
}

let storeCampaigns=[], campaignsReady=false, campaignsUnavailable=false, directBrandDirectory=false;
const campaignId=()=>new URLSearchParams(location.search).get('campaign');
let overviewUrl=campaignId()===null?location.href:new URL(location.pathname,location.href).href;
const campaignLink=id=>{
  if(id===null)return overviewUrl;
  const url=new URL(location.pathname,location.href);
  if(id!==null)url.searchParams.set('campaign',id);
  return url.href;
};
function renderCampaignNavigation(){
  const requested=campaignId(), active=requested!==null;
  const campaigns=campaignsUnavailable?[]:storeCampaigns;
  const current=campaigns.find(campaign=>campaign.id===requested)||(requested===''?campaigns[0]:null);
  const entry=$('campaignEntry');
  entry.hidden=active||campaigns.length===0;
  const overview=$('catalogOverviewEntry');
  overview.hidden=!active;
  if(active)overview.href=overviewUrl;
  $('storefrontSections').hidden=entry.hidden&&!active;
  $('campaignPanel').hidden=!active;
  if(!active)return null;
  const name=$('campaignName'),choices=$('campaignChoices');
  const showChoices=campaigns.length>1||(!current&&campaigns.length>0);
  name.textContent=current?.name||'';
  name.hidden=!current||showChoices;
  choices.hidden=!showChoices;
  if(showChoices){
    const links=[...choices.children];
    if(links.length!==campaigns.length||campaigns.some((campaign,i)=>links[i].dataset.campaign!==campaign.id||links[i].textContent!==campaign.name)){
      choices.replaceChildren(...campaigns.map(campaign=>{
        const link=node('a',campaign.name);
        link.dataset.campaign=campaign.id;
        return link;
      }));
    }
    const url=new URL(location.href);
    for(const link of choices.children){
      url.searchParams.set('campaign',link.dataset.campaign);
      link.href=url.href;
      if(link.dataset.campaign===current?.id)link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
  }
  $('campaignDetails').textContent=current?.details||'';
  $('campaignDetails').hidden=!current?.details;
  $('campaignDates').textContent=current?.start||current?.end?[current.start&&('開始 '+current.start),current.end&&('結束 '+current.end)].filter(Boolean).join(' · '):'';
  $('campaignDates').hidden=!$('campaignDates').textContent;
  $('campaignMessage').textContent=current?'':campaignsUnavailable?'暫時無法讀取活動，稍後會再更新。':!campaignsReady?'載入活動中…':'目前活動尚未開放，敬請期待';
  $('campaignMessage').hidden=!!current;
  return current||false;
}
function applyStorefrontMeta(meta){
  if(!Array.isArray(meta?.brands)||!Array.isArray(meta?.campaigns))return false;
  const names=meta.brands.map(([name])=>name);
  const logos=new Map(meta.brands);
  const changed=(!campaignsReady&&campaignId()!==null)||JSON.stringify(directory)!==JSON.stringify(names)
    || names.some(name=>brandLogos.get(name)!==logos.get(name))
    || JSON.stringify(storeCampaigns)!==JSON.stringify(meta.campaigns);
  directBrandDirectory=campaignsReady=true;
  directory=names;brandLogos=logos;storeCampaigns=meta.campaigns;
  return changed;
}
const cardVersions=new WeakMap();
function render(){const campaign=renderCampaignNavigation(),brand=$('brand').value,category=$('category').value,keyword=$('search').value.trim();$('catalogTitle').textContent=campaign!==null?'活動專區':brand||category||(keyword?'搜尋結果':'商品總覽');const context=[brand&&category?category:'',keyword?'關鍵字：'+keyword:''].filter(Boolean).join(' · ');$('catalogContext').textContent=context;$('catalogContext').hidden=!context;let q=$('search').value.trim().toLowerCase();let list=products.filter(p=>(!$('brand').value||filterBrand(p)===$('brand').value)&&(!$('category').value||p.category===$('category').value)&&[p.name,filterBrand(p),p.category,p.subcategory,p.spec,p.id].join(' ').toLowerCase().includes(q));if(campaign!==null){const members=new Set(campaign?.skus||[]);list=list.filter(p=>members.has(p.id));}list.sort(defaultCompare);list=pilotGroup(list,products);if($('sort').value==='asc')list.sort((a,b)=>(a.price??Infinity)-(b.price??Infinity));if($('sort').value==='desc')list.sort((a,b)=>(b.price??-Infinity)-(a.price??-Infinity));$('count').textContent='共 '+list.length+' 項商品';
const grid=$('grid'),old=new Map(Array.from(grid.children).map(card=>[card.dataset.sku,card]));
let position=0;
for(const p of list){
  const sku=p.groupId||p.id||p.variants?.[0]?.id;
  const version=JSON.stringify([p,mediaCover(p),brandLogos.get(p.brand),catalogFresh,loaded,(p.variants||[p]).map(x=>capBySku.get(x.id))]);
  let a=old.get(sku);
  if(!a||cardVersions.get(a)!==version){
    a=node('article');a.dataset.sku=sku;cardVersions.set(a,version);mediaCards.set(a,p);a.dataset.cover=mediaCover(p);const b=node('button','查看詳情');b.onclick=()=>detail(p);a.append(cardPhoto(p),stockBadge(p),node('p',filterBrand(p)+' · '+p.category+(p.subcategory?' / '+p.subcategory:''),'muted'),node('h3',displayName(p)),node('p',p.spec,'muted'),node('p',p.priceLabel||money(p),'price'),b,p.variants?groupPurchase(p):purchase(p));
  }
  if(grid.children[position]!==a)grid.insertBefore(a,grid.children[position]||null);
  position++;
}
while(grid.children.length>position)grid.lastElementChild.remove();
if(!list.length&&campaign!==false)$('grid').append(node('p','沒有符合條件的商品'))}
const mediaCards = new WeakMap();
const mediaCacheKey = 'maodo-detail-index-v1';
const mediaRefreshMs = 60000;
let mediaRecords = [], mediaMembers = new Map(), mediaReady = false, mediaReadAt = 0, mediaRequest;

function applyMediaIndex(data) {
  if (!data?.ok || !Array.isArray(data.records) || !Array.isArray(data.members)) return false;
  mediaRecords = data.records;
  mediaMembers = new Map(data.members.map(([sku,shared,individual]) => [sku,{shared,individual}]));
  mediaReady = true;
  for (const card of $('grid').children) {
    const product = mediaCards.get(card);
    if (!product) continue;
    const cover = mediaCover(product);
    if ((card.dataset.cover || '') !== cover) {
      card.firstElementChild.replaceWith(cardPhoto(product));
      card.dataset.cover = cover;
    }
  }
  return true;
}

function startMediaIndex() {
  try {
    const snapshot = JSON.parse(sessionStorage.getItem(mediaCacheKey) || 'null');
    if (snapshot && Date.now() - snapshot.at < mediaRefreshMs && applyMediaIndex(snapshot.data)) mediaReadAt = snapshot.at;
  } catch {}
  refreshMediaIndex();
}

function refreshMediaIndex() {
  if (mediaRequest) return mediaRequest;
  if (Date.now() - mediaReadAt < mediaRefreshMs) return Promise.resolve(mediaReady);
  mediaRequest = fetch(orderEndpoint + '?gallery=1&index=1', {credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(10000)})
    .then(response => response.ok ? response.json() : null)
    .then(data => {
      if (!applyMediaIndex(data)) return false;
      mediaReadAt = Date.now();
      try { sessionStorage.setItem(mediaCacheKey, JSON.stringify({at:mediaReadAt,data})); } catch {}
      return true;
    })
    .catch(() => false)
    .finally(() => { mediaRequest = null; });
  return mediaRequest;
}

function mediaRows(product) {
  return (product.variants || [product]).map(({id}) => mediaMembers.get(id)).filter(Boolean);
}

function mediaCover(product) {
  const rows = mediaRows(product);
  return rows.map(row => mediaRecords[row.shared]?.cover).find(Boolean)
    || rows.map(row => mediaRecords[row.individual]?.cover).find(Boolean) || '';
}

function indexedMedia(product) {
  const rows = mediaRows(product);
  const shared = rows.map(row => mediaRecords[row.shared]).find(Boolean);
  const individuals = rows.map(row => mediaRecords[row.individual]).filter(Boolean);
  const images = shared?.images?.length ? shared.images : individuals.flatMap(item => item.images || []);
  return {
    cover:mediaCover(product),
    description:shared?.description || individuals.find(item => item.description)?.description || '',
    images:[...new Map(images.map(item => [item.url,item])).values()].slice(0,20)
  };
}

function cardPhoto(product) {
  const cover = node('div', undefined, 'cardMedia');
  const image = photo(product);
  cover.append(image.tagName === 'IMG' ? zoomablePhoto(image) : image);
  return cover;
}

function productDetailPhoto(product, cover) {
  const picture = photo(product, cover, true);
  if (picture.tagName !== 'IMG') return picture;
  return zoomablePhoto(picture);
}

function zoomablePhoto(image) {
  const button = node('button', undefined, 'detailZoom');
  button.type = 'button';
  button.setAttribute('aria-label', '放大圖片：' + image.alt);
  button.append(image);
  image.addEventListener('error', () => {
    if (!button.contains(image) && button.firstChild) button.replaceWith(button.firstChild);
  });
  button.onclick = () => {
    if (!image.isConnected || !image.src) return;
    const full = $('detailImage');
    const enlarged = $('detailImageContent');
    enlarged.src = image.currentSrc || image.src;
    enlarged.alt = image.alt;
    full.showModal();
  };
  return button;
}

function detailPurchase(product, dialog) {
  const controls = node('div', undefined, 'detailPurchase');
  const variants = product.variants || [product];
  const flavors = [...new Set(variants.map(p => p.flavor || ''))];
  let flavor = flavors.length === 1 ? flavors[0] : null;
  let selected = null;
  let picker = null;
  let rendered = null;
  const flavorBox = node('div', undefined, 'detailChoices');
  const specBox = node('div', undefined, 'detailChoices');
  const panel = node('div', undefined, 'detailQuantity');
  const message = node('p', '', 'muted');
  message.setAttribute('role', 'status');
  const confirm = node('button', '加入購物車');
  confirm.type = 'button';
  confirm.disabled = true;
  controls.append(flavorBox, specBox, panel, confirm, message);
  const current = variant => variant && stockByKey.get(keyOf(variant));
  const inStock = variant => maxCartQuantity(current(variant)) > 0;
  const stockStyles = new Map();

  function choices(box, label, options, active, choose) {
    const heading = node('strong', label);
    const buttons = node('div', undefined, 'detailChoiceButtons');
    buttons.setAttribute('role','group');
    buttons.setAttribute('aria-label', label);
    for (const option of options) {
      const button = node('button', option.label, 'detailChoice secondary');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(option.key === active));
      stockStyles.set(button, option.items);
      button.onclick = () => choose(option.key);
      buttons.append(button);
    }
    box.replaceChildren(heading, buttons);
  }

  function refresh() {
    for (const [button, items] of stockStyles) button.classList.toggle('detailChoiceUnavailable', !items.some(inStock));
    const item = current(selected);
    if (item !== rendered) {
      if (item && rendered && item.name === rendered.name && item.price === rendered.price && item.spec === rendered.spec && item.status === rendered.status) {
        picker?.refresh();
        return;
      }
      drawQuantity(item);
    } else picker?.refresh();
  }

  function drawQuantity(item) {
    rendered = item;
    picker = null;
    confirm.disabled = true;
    panel.replaceChildren();
    if (!selected) return;
    if (!item || item.price === null) {
      panel.append(node('p', '價格或庫存待確認', 'muted'));
      return;
    }
    if (item.status === '預購') panel.append(node('p','預購','preorder'));
    if (product.variants) panel.append(node('p', '單價 ' + money(item)));
    picker = quantityPicker(item, disabled => { confirm.disabled = disabled; });
    panel.append(picker.step, picker.hint, picker.subtotal);
  }

  function chooseFlavor(next) {
    if (flavor === next && specBox.childElementCount) return;
    flavor = next;
    const oldSpec = selected?.spec;
    const matches = variants.filter(p => (p.flavor || '') === flavor);
    selected = matches.find(p => p.spec === oldSpec) || (matches.length === 1 ? matches[0] : null);
    for (const button of specBox.querySelectorAll('button')) stockStyles.delete(button);
    if (product.variants) {
      choices(specBox, '選擇規格', matches.map(p => ({key:p.id,label:p.spec,items:[p]})),
        selected?.id, id => {
          selected = matches.find(p => p.id === id);
          for (const [i,button] of [...specBox.querySelectorAll('button')].entries()) {
            button.setAttribute('aria-pressed', String(matches[i].id === id));
          }
          message.textContent = '';
          drawQuantity(current(selected));
        });
    }
    for (const [i,button] of [...flavorBox.querySelectorAll('button')].entries()) {
      button.setAttribute('aria-pressed', String(flavors[i] === next));
    }
    message.textContent = '';
    drawQuantity(current(selected));
    refresh();
  }

  if (product.variants && flavors.some(Boolean)) {
    choices(flavorBox, '選擇口味／配方', flavors.map(f => ({key:f,label:f||'原款',items:variants.filter(p => (p.flavor||'') === f)})),
      flavor, chooseFlavor);
  }
  if (flavor !== null) chooseFlavor(flavor);
  refresh();
  watchStock(dialog, refresh);
  confirm.onclick = async () => {
    const qty = picker?.quantity();
    if (qty && await addCart(rendered, qty)) dialog.close();
    else if (qty) message.textContent = $('cartNotice').textContent;
  };
  return controls;
}

function detail(product) {
  const dialog = $('detail'), body = $('detailBody');
  const title = node('h2', displayName(product));
  title.id = 'detailTitle';
  const specs = [filterBrand(product), product.category, product.spec].filter(Boolean).join(' · ');
  const information = node('div', undefined, 'detailInfo');
  information.append(title);
  const variants = product.variants || [product];
  if (variants.some(variant => variant.status === '預購')) {
    const label = variants.every(variant => variant.status === '預購') ? '預購' : '含預購規格';
    information.append(node('p', '● ' + label, 'preorder detailPreorder'));
  }
  const metadata=node('p',specs,'muted'),price=node('p',product.priceLabel||money(product),'price');
  information.append(metadata,price);
  const description = product.description || product.variants?.find(variant => variant.description)?.description;
  if (description) information.append(node('p', description, 'detailDescription'));
  const buy = product.variants ? groupPurchase(product) : purchase(product);
  buy.classList.add('detailMobilePurchase');
  buy.querySelector('button').addEventListener('click', () => dialog.close(), {capture:true});
  const desktopBuy=detailPurchase(product,dialog),changeNotice=node('p','','sold');
  changeNotice.setAttribute('role','status');changeNotice.hidden=true;
  information.append(changeNotice,desktopBuy);
  let seenCatalog=products;
  watchStock(dialog,()=>{
    if(seenCatalog===products)return;seenCatalog=products;
    const sku=variants.find(variant=>stockByKey.has(keyOf(variant)));
    const current=sku&&stockByKey.get(keyOf(sku));
    const updated=current&&pilotGroup([current],products)[0];
    const settingsChanged=!updated||JSON.stringify((updated.variants||[updated]).map(p=>[p.id,p.flavor,p.spec]))!==JSON.stringify(variants.map(p=>[p.id,p.flavor,p.spec]));
    desktopBuy.inert=buy.inert=settingsChanged;changeNotice.hidden=!settingsChanged;
    changeNotice.textContent=settingsChanged?'商品規格已更新，請關閉後重新開啟詳情。':'';
    if(!updated)return;
    title.textContent=displayName(updated);
    metadata.textContent=[filterBrand(updated),updated.category,updated.spec].filter(Boolean).join(' · ');
    price.textContent=updated.priceLabel||money(updated);
  });
  const media = node('div', undefined, 'detailMedia');
  const hero = node('div', undefined, 'detailHero');
  const thumbs = node('div', undefined, 'detailThumbnails');
  thumbs.setAttribute('role','group');
  thumbs.setAttribute('aria-label','選擇商品照片');
  const caption = node('p', '', 'muted detailHeroCaption');
  const rail=node('div',undefined,'detailThumbRail');
  const previous=node('button','‹','secondary thumbnailArrow'), next=node('button','›','secondary thumbnailArrow');
  previous.type=next.type='button';
  previous.setAttribute('aria-label','向左瀏覽縮圖');
  next.setAttribute('aria-label','向右瀏覽縮圖');
  const step=direction=>thumbs.scrollBy({left:direction*Math.max(70,thumbs.clientWidth*.8),behavior:'smooth'});
  previous.onclick=()=>step(-1);next.onclick=()=>step(1);
  function updateArrows(){
    previous.disabled=thumbs.scrollLeft<2;
    next.disabled=thumbs.scrollLeft+thumbs.clientWidth>=thumbs.scrollWidth-2;
  }
  thumbs.addEventListener('scroll',updateArrows,{passive:true});
  const resize=new ResizeObserver(updateArrows);
  resize.observe(thumbs);
  dialog.addEventListener('close',()=>resize.disconnect(),{once:true});
  rail.append(previous,thumbs,next);
  media.append(hero,rail,caption);
  const cover = mediaCover(product);
  hero.append(productDetailPhoto(product, cover));
  const gallery = node('section', undefined, 'detailGallery');
  gallery.hidden = true;
  const progress = node('p', '正在載入商品圖片與說明…', 'muted detailProgress');
  progress.setAttribute('role','status');
  body.replaceChildren(media, information, progress, gallery, buy);
  const showMedia = result => {
    if (!gallery.isConnected || !dialog.open) return;
    if (result.cover && result.cover !== cover) hero.replaceChildren(productDetailPhoto(product, result.cover));
    const images = detailImages(result.images);
    renderDetailThumbnails(product, hero, thumbs, caption, images);
    updateArrows();
    renderDetailMedia(product, gallery, information, result.description, images);
  };
  dialog.showModal();
  body.scrollTop = 0;
  if (mediaReady) {
    showMedia(indexedMedia(product));
    progress.hidden = true;
  } else {
    loadDetailGallery(product).then(result => { if (result) showMedia(result); })
      .finally(() => { progress.hidden = true; });
  }
}

async function loadDetailGallery(product) {
  try {
    if (await refreshMediaIndex()) return indexedMedia(product);
    const keys = [...new Set((product.variants || [product]).map(item => item.id))].slice(0, 60);
    const params = new URLSearchParams({gallery:'1', sku:keys.join(',')});
    const response = await fetch(orderEndpoint + '?' + params, {credentials:'omit', signal:AbortSignal.timeout(10000)});
    if (!response.ok) return;
    const result = await response.json();
    if (result.ok) return result;
  } catch {
    // Available product details stay visible if the image service times out.
  }
}

function detailImages(images) {
  return (Array.isArray(images) ? images : []).slice(0,20).flatMap(item => {
    if (typeof item?.url !== 'string' || typeof item.caption !== 'string') return [];
    try {
      const url = new URL(item.url);
      if (url.protocol === 'https:' && !url.username && !url.password) return [{url:url.href,caption:item.caption}];
    } catch {}
    return [];
  });
}

function galleryImage(url, description, eager = false) {
  const image = node('img');
  image.alt = description;
  image.loading = eager ? 'eager' : 'lazy';
  image.referrerPolicy = 'no-referrer';
  image.src = url;
  return image;
}

function renderDetailThumbnails(product, hero, thumbs, caption, images) {
  const initial = hero.querySelector('img')?.src;
  const entries = new Map();
  if (initial) entries.set(initial, {url:initial,caption:''});
  for (const item of images) entries.set(item.url, item);
  if (!entries.size || (entries.size === 1 && initial)) return;
  const name = displayName(product);
  const buttons = [];
  function select(button, item) {
    for (const candidate of buttons) candidate.setAttribute('aria-pressed', String(candidate === button));
    const image = galleryImage(item.url, item.caption || name, true);
    image.className = 'photo';
    image.addEventListener('error', () => {
      const next = buttons.find(candidate => candidate !== button && candidate.isConnected);
      if (hero.contains(image)) {
        if (next) next.click();
        else hero.replaceChildren(productDetailPhoto(product));
      }
      button.remove();
    }, {once:true});
    hero.replaceChildren(zoomablePhoto(image));
    caption.textContent = item.caption;
  }
  for (const [index,item] of [...entries.values()].entries()) {
    const button = node('button', undefined, 'detailThumbnail');
    button.type = 'button';
    button.setAttribute('aria-label', '查看第 ' + (index + 1) + ' 張照片' + (item.caption ? '：' + item.caption : ''));
    button.setAttribute('aria-pressed', String(item.url === initial));
    const image = galleryImage(item.url, '');
    image.addEventListener('error', () => {
      if (button.getAttribute('aria-pressed') === 'true') {
        const next = buttons.find(candidate => candidate !== button && candidate.isConnected);
        next?.click();
      }
      button.remove();
    }, {once:true});
    button.append(image);
    button.onclick = () => select(button, item);
    buttons.push(button);
    thumbs.append(button);
  }
  if (!initial && window.matchMedia('(min-width: 900px)').matches) buttons[0]?.click();
  else caption.textContent = entries.get(initial)?.caption || '';
}

function renderDetailMedia(product, gallery, information, description, images) {
  if (typeof description === 'string' && description.trim()) {
    const paragraph = node('p', description, 'detailDescription');
    const previous = information.querySelector('.detailDescription');
    if (previous) previous.replaceWith(paragraph);
    else information.insertBefore(paragraph, information.querySelector('.detailPurchase'));
  }
  const grid = node('div', undefined, 'detailGalleryGrid');
  for (const item of images) {
    const figure = node('figure'), image = galleryImage(item.url, item.caption || displayName(product));
    image.addEventListener('error', () => {
      figure.remove();
      if (!grid.childElementCount) gallery.hidden = true;
    }, {once:true});
    figure.append(zoomablePhoto(image));
    if (item.caption) figure.append(node('figcaption', item.caption));
    grid.append(figure);
  }
  if (!grid.childElementCount) return;
  gallery.append(node('h3','商品圖片與說明'), grid);
  gallery.hidden = false;
}
const catalogFilterParams = {brand:'brand',category:'category',search:'q',sort:'sort'};
const catalogFilterIds = Object.keys(catalogFilterParams);
const catalogFilterValues = {};
function readCatalogFilters() {
  const params = new URLSearchParams(location.search);
  for (const id of catalogFilterIds) {
    catalogFilterValues[id] = params.get(catalogFilterParams[id]) || '';
    $(id).value = catalogFilterValues[id];
  }
}
let searchTimer;
readCatalogFilters();
for (const id of catalogFilterIds) {
  $(id).addEventListener(id === 'search' ? 'input' : 'change', () => {
    catalogFilterValues[id] = $(id).value;
    clearTimeout(searchTimer);
    if(id==='search')searchTimer=setTimeout(applyCatalogFilters,120);
    else applyCatalogFilters();
  });
}
function applyCatalogFilters() {
  const url = new URL(location.href);
  for (const id of catalogFilterIds) {
    const name = catalogFilterParams[id], value = catalogFilterValues[id];
    if (value) url.searchParams.set(name,value);
    else url.searchParams.delete(name);
  }
  if (url.href !== location.href) history.replaceState(history.state,'',url);
  if(campaignId()===null)overviewUrl=url.href;
  render();
}
function renderCatalogRoute() {
  if(campaignId()===null)overviewUrl=location.href;
  readCatalogFilters();
  filters();
  render();
}
function navigateCatalog(url, focusHeading=false) {
  if(url!==location.href)history.pushState(history.state,'',url);
  renderCatalogRoute();
  if(focusHeading){
    $('catalogTitle').focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  }
}
function followCatalogLink(event,link,focusHeading=false){
  if(!link||event.defaultPrevented||event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  event.preventDefault();
  navigateCatalog(link.href,focusHeading);
}
for(const id of ['campaignEntry','catalogOverviewEntry']){
  $(id).addEventListener('click',event=>followCatalogLink(event,event.currentTarget,true));
}
$('campaignChoices').addEventListener('click',event=>followCatalogLink(event,event.target.closest('a')));
window.addEventListener('popstate',renderCatalogRoute);
$('reset').onclick = () => {
  for (const id of catalogFilterIds) $(id).value = catalogFilterValues[id] = '';
  applyCatalogFilters();
};$('close').onclick=()=>$('detail').close();$('detailImageClose').onclick=()=>$('detailImage').close();$('detailImage').addEventListener('close', ()=>$('detailImageContent').removeAttribute('src'));

const source="https://docs.google.com/spreadsheets/d/e/2PACX-1vRsS2aYqvJI6mtE0hCYdm2D_smoGsvTLABzYKXD6iyeO67MRJUqJsnAuf-ok_BiFBqEeXU0DOHRDnc3/pub?gid=38237595&single=true&output=csv";
function parseCSV(text){
 const rows=[];let row=[],field='',quoted=false;
 text=text.replace(/^\uFEFF/,'');
 for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++}else if(c==='"')quoted=false;else field+=c}else if(c==='"'&&field===''){quoted=true}else if(c===','){row.push(field);field=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field=''}else field+=c}
 if(quoted)throw Error('CSV 格式錯誤');if(field||row.length){row.push(field);rows.push(row)}return rows;
}
function fromCSV(text){const rows=parseCSV(text);const headers=(rows.shift()||[]).map(x=>x.trim());for(const h of ['商品名稱','品牌','大分類','上架狀態','商品群組','選項名稱'])if(!headers.includes(h))throw Error('商品欄位設定不完整');
 return rows.map((r,i)=>{const get=(...keys)=>{for(const k of keys){const n=headers.indexOf(k);if(n>=0)return (r[n]||'').trim()}return ''};const price=get('群組價格','售價','價格').replace(/,/g,'');return {id:get('商品編號')||'P-'+(i+1),name:get('商品名稱'),brand:get('品牌'),category:get('大分類'),subcategory:get('細項','子分類'),price:price&&Number.isFinite(Number(price))&&Number(price)>=0?Number(price):null,spec:get('規格'),group:get('商品群組'),option:get('選項名稱'),image:get('圖片網址'),description:get('商品介紹'),status:get('上架狀態'),order:get('排序')===''?Infinity:Number(get('排序'))}}).filter(p=>['上架','預購','下架'].includes(p.status)&&p.name&&p.brand&&p.category);
}
let pendingSync=null,lastCSV=null,lastBrandCSV=null;
function sync(){if(pendingSync)return pendingSync;pendingSync=doSync().finally(()=>{pendingSync=null});return pendingSync}
const apiEndpoint="https://script.google.com/macros/s/AKfycbyZGdD1uSbS60eU2wFDY-Rueg_cEXLdHW2mOv0GnDK31J9Kq4hJJdWhRKMXUluZnpoC/exec";
const cacheKey='maodo-v47-live-catalog:'+apiEndpoint;
let lastReadAt=0,previousMapping='';
function validateSnapshot(s){if(!s||s.ok!==true||s.version!==45||!Number.isSafeInteger(s.readAt)||s.readAt<lastReadAt||typeof s.csv!=='string'||!Number.isInteger(s.count)||s.count<0)throw Error('資料驗證失敗');const next=fromCSV(s.csv);if(next.length!==s.count||new Set(next.map(p=>p.id)).size!==next.length)throw Error('商品資料不完整');return next}
function restoreSnapshot(){try{const s=JSON.parse(localStorage.getItem(cacheKey)||'null');if(!s)return;products=validateSnapshot(s);lastReadAt=s.readAt;lastCSV=s.csv;filters();render();$('syncStatus').textContent='暫存資料，等待即時確認'}catch{}}
async function doSync() {
  busy = true;
  try {
    const productRequest = fetch(apiEndpoint+'?_='+Date.now(), {cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(20000)});
    const stockRequest = fetch(orderEndpoint+'?stock=1&_='+Date.now(), {cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(20000)})
      .then(response => response.ok ? response.json() : null).catch(() => null);
    const [response, stock] = await Promise.all([productRequest, stockRequest]);
    if (!response.ok) throw Error('商品資料無法讀取');
    const snapshot=await response.json();
    const next=lastCSV===snapshot.csv&&catalogFresh&&snapshot.ok===true&&snapshot.version===45&&Number.isSafeInteger(snapshot.readAt)&&snapshot.readAt>=lastReadAt&&snapshot.count===products.length?products:validateSnapshot(snapshot);
    const catalogWasFresh=catalogFresh;
    catalogFresh=true;
    const mapping=JSON.stringify([stock?.shared,stock?.mixed]);
    const mappingChanged=mapping!==previousMapping;
    previousMapping=mapping;
    const oldCaps = capBySku;
    sharedBySku=new Map((Array.isArray(stock?.shared)?stock.shared:[]).map(([sku,id,factor,available])=>[sku,{id,factor,available}]));
    mixedBySku = new Map((stock?.ok === true && stock.version === 1 && Array.isArray(stock.mixed) ? stock.mixed : [])
      .filter(entry => Array.isArray(entry) && typeof entry[0] === 'string' && Number.isSafeInteger(entry[1]) && Array.isArray(entry[2]))
      .map(([sku,factor,members]) => [sku,{factor,members}]));
    capBySku = new Map(stock?.ok === true && stock.version === 1 && Array.isArray(stock.available) ? stock.available : []);
    const hadCampaignError=campaignsUnavailable;
    campaignsUnavailable=!stock?.storefront;
    const storefrontChanged=applyStorefrontMeta(stock?.storefront)||hadCampaignError!==campaignsUnavailable;
    const changed = mappingChanged || storefrontChanged || snapshot.csv !== lastCSV || !catalogWasFresh || oldCaps.size !== capBySku.size ||
      [...capBySku].some(([sku, qty]) => oldCaps.get(sku) !== qty) || !loaded;
    products = next;
    stockByKey = new Map(next.map(product => [keyOf(product), product]));
    lastCSV = snapshot.csv;
    lastReadAt = snapshot.readAt;
    loaded = stock?.ok === true && stock.version === 1 && Array.isArray(stock.available);
    if(changed)try { localStorage.setItem(cacheKey, JSON.stringify(snapshot)); } catch {}
    await migrateCart();
    if (changed) { filters(); render(); }
    $('syncStatus').textContent = loaded ? '商品與庫存更新：'+new Date(snapshot.readAt).toLocaleTimeString('zh-TW')+'｜'+snapshot.count+' 筆' : '庫存資料暫時無法確認，購物車保留';
  } catch (error) {
    catalogFresh = false;
    loaded = false;
    capBySku = new Map();
    campaignsUnavailable=true;
    if (products.length||campaignId()!==null) render();
    else $('count').textContent = '商品資料暫時無法載入';
    $('syncStatus').textContent = error.message+(lastReadAt?'｜上次確認 '+new Date(lastReadAt).toLocaleTimeString('zh-TW'):'')+'｜待確認，稍後重試';
  } finally {
    drawCart();
    document.dispatchEvent(new Event('maodo-stock-change'));
    busy = false;
  }
}
async function syncBrands(){if(directBrandDirectory)return;try{const r=await fetch(brandSource+'&_='+Date.now(),{cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('brand fetch');const t=await r.text();if(/^\s*</.test(t))throw Error('not CSV');if(directBrandDirectory||t===lastBrandCSV)return;const rows=parseCSV(t);lastBrandCSV=t;brandLogos=new Map(rows.map(row=>[(row[0]||'').trim(),(row[2]||row[1]||'').trim()]));const names=rows.map(row=>(row[0]||'').trim()).filter(n=>n&&!['品牌','品牌名稱','目錄'].includes(n));directory=names;filters();render()}catch(e){console.warn('品牌目錄同步失敗',e)}}


const cartKey='maodo-cart-v4',legacyCartKey='maodo-cart-v3',legacyRequest='maodo-pending-order';
function readCartState(){
  const raw=localStorage.getItem(cartKey);
  const state=raw?JSON.parse(raw):{rev:0,items:JSON.parse(localStorage.getItem(legacyCartKey)||'[]'),pending:null};
  if(!Number.isSafeInteger(state.rev)||!Array.isArray(state.items)||
    state.items.some(x=>!x||typeof x.key!=='string'||!Number.isInteger(x.qty)||x.qty<=0||x.qty>999)||
    (state.pending&&(!state.pending.requestId||!Array.isArray(state.pending.items))))throw Error('購物車資料異常，請先聯絡客服');
  return state;
}
let cart=[],cartRev=0,pendingOrder=null,sending=false;
let expiryTimer;
function expiredPending(p){
  return !!p&&(p.expired||!Number.isFinite(p.createdAt)||Date.now()-p.createdAt>=86400000);
}
async function expirePending(){
  const p=pendingOrder;
  if(!expiredPending(p)||sending)return;
  try{
    if(!p.expired)await commitCart(cartRev,cart,{requestId:p.requestId,items:[],nickname:'',expired:true});
    if(pendingOrder?.requestId!==p.requestId)return;
    $('nickname').value='';
    $('orderStatus').textContent='待送資料已逾期，請先聯繫官方 LINE 核對訂單。參考碼 '+p.requestId.slice(-6);
    supportExit(p.requestId);
    drawCart();
  }catch{ $('orderStatus').textContent='請聯繫客服確認原訂單。' }
}
function useCart(state){
  if(typeof clearTimeout==='function')clearTimeout(expiryTimer);
  $('orderStatus').parentNode?.querySelector('[data-support-exit]')?.remove();
  if(state.pending&&typeof setTimeout==='function')expiryTimer=setTimeout(expirePending,expiredPending(state.pending)?0:state.pending.createdAt+86400000-Date.now());
  cart=state.items;cartRev=state.rev;pendingOrder=state.pending;
}
function reloadCartState(){
  const next=readCartState();
  if(next.rev===cartRev)return;
  const before=pendingOrder;
  useCart(next);
  if(pendingOrder)$('nickname').value=pendingOrder.nickname;
  else if(before)$('nickname').value='';
  $('orderStatus').textContent=pendingOrder?'有尚未確認的訂單，請重試確認原訂單。':'購物車已在其他分頁更新，請重新確認。';
  drawCart();
  if(cart.length)syncCheckoutSettings();
}
function lockedCart(fn){
  if(navigator.locks?.request)return navigator.locks.request(cartKey,fn);
  // A single IndexedDB write transaction serializes synchronous storage changes on older browsers.
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('maodo-cart-lock',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('lock');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('lock','readwrite');
      let value;
      tx.objectStore('lock').get(1).onsuccess=()=>{try{value=fn()}catch(e){reject(e);tx.abort()}};
      tx.oncomplete=()=>{db.close();resolve(value)};
      tx.onabort=()=>{db.close();reject(tx.error||Error('購物車無法同步'))};
    };
  });
}
async function commitCart(expected,items,pending){
  return lockedCart(()=>{
    const fresh=readCartState();
    if(fresh.rev!==expected){
      reloadCartState();
      throw Error('其他分頁已更新購物車，請重新確認');
    }
    const next={rev:fresh.rev+1,items,pending};
    localStorage.setItem(cartKey,JSON.stringify(next));
    useCart(next);
    try{localStorage.removeItem(legacyCartKey);sessionStorage.removeItem(legacyRequest)}catch{}
  });
}
try{
  useCart(readCartState());
  const previous=JSON.parse(sessionStorage.getItem(legacyRequest)||'null');
  if(previous&&!pendingOrder&&cartRev===0)useCart({items:cart,rev:cartRev,pending:{...previous,createdAt:Date.now()}});
}catch{ $('orderStatus').textContent='請允許儲存購物車後再送單。' }
window.addEventListener('storage',event=>{
  if(event.key===cartKey||event.key===null)try{reloadCartState()}catch{notify('購物車同步失敗，請重新整理')}
});
window.addEventListener('pageshow',()=>{try{reloadCartState();expirePending()}catch{}});

const legacyKeyOf=p=>JSON.stringify([p.brand,p.name,p.spec]);
const keyOf=p=>'sku:'+p.id;
let stockByKey = new Map(), capBySku = new Map(), sharedBySku = new Map(), mixedBySku = new Map();

function maxCartQuantity(product) {
  if (!product || product.price === null) return 0;
  if (product.status === '預購') return catalogFresh ? 999 : 0;
  if (!loaded || product.status !== '上架') return 0;
  const cap = capBySku.get(product.id);
  return Number.isSafeInteger(cap) && cap > 0 ? Math.min(999, cap) : 0;
}

function mixedCartFits(product, quantity) {
  const remaining = new Map();
  const bundles = [];
  const lines = cart.filter(item => item.key !== keyOf(product));
  if (quantity) lines.push({key:keyOf(product), qty:quantity});
  for (const {key,qty} of lines) {
    const member = stockByKey.get(key);
    if (qty > maxCartQuantity(member)) return false;
    if (member.status === '預購') continue;
    const bundle = mixedBySku.get(member.id);
    if (bundle) { bundles.push({sku:member.id,qty,bundle}); continue; }
    const pool = sharedBySku.get(member.id);
    if (!pool) continue;
    const next = (remaining.get(pool.id) ?? pool.available) - qty * pool.factor;
    if (!Number.isSafeInteger(next) || next < 0) return false;
    remaining.set(pool.id,next);
  }
  bundles.sort((a,b) => a.bundle.members.length-b.bundle.members.length || a.sku.localeCompare(b.sku));
  for (const {qty,bundle} of bundles) {
    const pools = bundle.members.map(id => sharedBySku.get(id));
    if (pools.some(pool => !pool)) return false;
    const balance = pool => remaining.get(pool.id) ?? pool.available;
    let left = qty * bundle.factor;
    let total = pools.reduce((sum,pool) => sum + balance(pool),0);
    if (!Number.isSafeInteger(left) || left > total) return false;
    for (const pool of pools) {
      const before = balance(pool);
      const take = before === total ? left : Math.ceil(left * (before/total)) || 0;
      remaining.set(pool.id,before-take);
      left -= take;
      total -= before;
    }
  }
  return true;
}

function stockLimitedCartQuantity(product, currentQty) {
  const cap=maxCartQuantity(product);
  if (!cap || product.status === '預購') return cap;
  if (mixedBySku.has(product.id) || cart.some(item => mixedBySku.has(stockByKey.get(item.key)?.id))) {
    let low=0, high=cap;
    while (low<high) {
      const middle=Math.ceil((low+high)/2);
      if (mixedCartFits(product,middle)) low=middle;
      else high=middle-1;
    }
    return low;
  }
  const pool=sharedBySku.get(product.id);
  if (!pool || !Number.isSafeInteger(pool.factor)||pool.factor<1||!Number.isSafeInteger(pool.available)) return cap;
  let remaining=pool.available+currentQty*pool.factor;
  for (const item of cart) {
    const member=stockByKey.get(item.key), link=sharedBySku.get(member?.id);
    if (link?.id===pool.id) remaining-=item.qty*link.factor;
  }
  return Math.max(0,Math.min(cap,Math.floor(remaining/pool.factor)));
}

function cartAllowance(key) {
  const current = cart.find(item => item.key === key)?.qty || 0;
  return Math.max(0, stockLimitedCartQuantity(stockByKey.get(key),current) - current);
}

function watchStock(dialog, refresh) {
  document.addEventListener('maodo-stock-change', refresh);
  dialog.addEventListener('close', () => document.removeEventListener('maodo-stock-change', refresh), {once: true});
}

async function migrateCart(){if(pendingOrder)return;const copy=cart.map(x=>({...x}));let changed=false;for(const x of copy){if(x.key.startsWith('sku:'))continue;const matches=products.filter(p=>legacyKeyOf(p)===x.key);if(matches.length===1){x.key=keyOf(matches[0]);changed=true}}if(changed){const merged=new Map();for(const x of copy){if(merged.has(x.key))merged.get(x.key).qty=Math.min(999,merged.get(x.key).qty+x.qty);else merged.set(x.key,x)}await saveCart([...merged.values()])}}

async function saveCart(next){
  try{await commitCart(cartRev,next,null);drawCart();return true}
  catch(error){try{useCart(readCartState())}catch{}drawCart();notify(error.message);return false}
}
let toastTimer;function notify(message){$('cartNotice').textContent=message;$('cartToast').textContent=message;$('cartToast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('cartToast').hidden=true,2000)}
async function addCart(product, qty = 1) {
  if (pendingOrder || sending) {
    notify('請先完成待確認訂單');
    return false;
  }
  const key = keyOf(product), current = stockByKey.get(key);
  if (!current || current.price !== product.price || current.spec !== product.spec || current.name !== product.name) {
    notify('商品資料已更新，請重新選擇');
    return false;
  }
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > cartAllowance(key)) {
    notify('可售庫存不足，請調整數量');
    return false;
  }
  const next=cart.map(x=>({...x}));
  const old = next.find(item => item.key === key);
  if (old) old.qty += qty;
  else next.push({key, qty, name: current.name, brand: current.brand, spec: current.spec, price: current.price});
  if(!await saveCart(next))return false;
  syncCheckoutSettings();
  notify('已加入：' + current.name + ' × ' + qty);
  return true;
}

let shippingConfig=null, shippingRequest=null, shippingReadAt=0, shippingLoadFailed=false, deliveryChoice='';
const shippingRefreshMs=10000;
function syncCheckoutSettings(force=false) {
  if (shippingRequest) return shippingRequest;
  if (!force && !shippingLoadFailed && shippingConfig && Date.now()-shippingReadAt<shippingRefreshMs) return Promise.resolve(true);
  shippingRequest=fetch(orderEndpoint+'?checkout=1&_='+Date.now(),{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)})
    .then(response=>response.ok?response.json():null)
    .then(data=>{
      const pickupThreshold=data?.pickupFreeShipping??data?.freeShipping;
      const homeThreshold=data?.homeFreeShipping??data?.freeShipping;
      if(!data?.ok||![pickupThreshold,homeThreshold].every(value=>Number.isSafeInteger(value)&&value>=0)||!Array.isArray(data.weights))throw Error('配送設定暫時無法讀取');
      shippingConfig={pickupThreshold,homeThreshold,weights:new Map(data.weights)};
      shippingLoadFailed=false;shippingReadAt=Date.now();
      return true;
    }).catch(()=>{shippingLoadFailed=true;return false;}).finally(()=>{shippingRequest=null;drawCart();});
  return shippingRequest;
}
function cartShipping(subtotal) {
  if(!shippingConfig||shippingLoadFailed)return null;
  let weight=0, unknown=false;
  for(const item of cart){
    const grams=shippingConfig.weights.get(stockByKey.get(item.key)?.id);
    if(!Number.isSafeInteger(grams)||grams<=0)unknown=true;
    else weight+=grams*item.qty;
  }
  const overweight=weight>9000, pickupAllowed=!overweight&&!unknown;
  const gap=threshold=>Math.max(0,Math.round((threshold-subtotal)*100)/100);
  const pickupRemaining=gap(shippingConfig.pickupThreshold);
  const homeRemaining=gap(shippingConfig.homeThreshold);
  return {overweight,unknown,pickupAllowed,pickupRemaining,homeRemaining,
    pickupFee:pickupRemaining===0?0:60,homeFee:homeRemaining===0?0:145};
}
const ntd=value=>'NT$ '+value.toLocaleString('zh-TW');
function renderShipping(subtotal){
  const quote=cartShipping(subtotal);
  const panel=$('shippingOptions'), pickup=$('deliveryPickup'), home=$('deliveryHome');
  panel.hidden=!cart.length;
  if(quote && !quote.pickupAllowed)deliveryChoice='home';
  const unavailable=!quote||sending||!!pendingOrder;
  pickup.disabled=unavailable||!quote?.pickupAllowed;
  home.disabled=unavailable;
  pickup.checked=deliveryChoice==='pickup';home.checked=deliveryChoice==='home';
  $('freeShippingNotice').hidden=!cart.length;
  $('freeShippingProgress').hidden=!quote;
  $('shippingLoadStatus').hidden=!!quote;
  $('shippingLoadStatus').textContent=shippingLoadFailed?'暫時無法讀取配送設定。':'配送設定載入中…';
  $('shippingRetry').hidden=!!quote||!shippingLoadFailed;
  if(quote){
    const updateProgress=(id,method,remaining)=>{
      const text=remaining===0?'已達 '+method+'免運資格':'再消費 '+ntd(remaining)+' 即可享'+method+'免運';
      if($(id).textContent!==text)$(id).textContent=text;
    };
    if(quote.pickupAllowed)updateProgress('pickupShippingProgress','交貨便',quote.pickupRemaining);
    else $('pickupShippingProgress').textContent=quote.overweight?'超過 9 公斤，交貨便須拆單':'重量待確認，暫限宅配';
    updateProgress('homeShippingProgress','宅配',quote.homeRemaining);
  }
  $('pickupFee').textContent=quote?.pickupAllowed?ntd(quote.pickupFee):'';
  $('homeFee').textContent=quote?ntd(quote.homeFee):'';
  $('pickupLimit').textContent=quote?.overweight?'已達交貨便重量上限，如需使用交貨便，請拆單。':quote?.unknown?'部分商品重量待確認，目前請選宅配。':'';
  const fee=quote&&deliveryChoice?(deliveryChoice==='pickup'?quote.pickupFee:quote.homeFee):null;
  $('cartGrandTotal').textContent=fee===null?'請選擇配送方式':'總計 '+ntd(Math.round((subtotal+fee)*100)/100)+'（商品 '+ntd(subtotal)+' ＋ 運費 '+ntd(fee)+'）';
  return fee;
}

function drawCart() {
  const box = $('cartItems');
  box.replaceChildren();
  let total = 0, count = 0, valid = cart.length > 0;
  const displayedPrices=new Map();
  for (const item of cart) {
    const product = stockByKey.get(item.key);
    const preorder = product?.status === '預購';
    const orderable = product?.price != null && (preorder ? catalogFresh : loaded && product.status === '上架');
    const limit = stockLimitedCartQuantity(product, item.qty);
    valid = valid && item.qty <= limit;
    count += item.qty;
    const row = node('div', undefined, 'cartRow');
    row.append(node('strong', product ? product.brand + '｜' + displayName(product) : item.brand + '｜' + item.name),
      node('p', (product ? product.spec : item.spec) + ' × ' + item.qty + (preorder ? '｜預購' : '')));
    if (orderable) {
      total += product.price * item.qty;
      displayedPrices.set(item.key,product.price);
      row.append(node('p', money(product) + '／件 · 小計 NT$ ' + (product.price * item.qty).toLocaleString('zh-TW'), 'muted'));
    }
    if (item.qty > limit) {
      row.append(node('p', orderable && Number.isSafeInteger(capBySku.get(product.id)) ? '目前最多可購買 ' + limit + ' 件，請調整數量' : '商品暫不可購買，請移除或稍後確認', 'sold'));
    }
    const controls = node('div', undefined, 'cartControls');
    for (const [label, delta] of [['−', -1], ['＋', 1], ['移除', 0]]) {
      const button = node('button', label, 'secondary');
      button.disabled = !!pendingOrder || sending || (delta === 1 && item.qty >= limit);
      button.onclick = () => {
        if (pendingOrder || sending || (delta === 1 && !cartAllowance(item.key))) return;
        if(!cart.includes(item))return;
        const next=delta===0||item.qty+delta<=0 ? cart.filter(x=>x!==item)
          : cart.map(x=>x===item?{...x,qty:x.qty+delta}:x);
        saveCart(next);
      };
      controls.append(button);
    }
    row.append(controls);
    box.append(row);
  }
  if (!cart.length) box.append(node('p', '購物車目前沒有商品'));
  $('cartCount').textContent = count;
  $('cartOpen').setAttribute('aria-label', '開啟購物車，共 ' + count + ' 件');
  $('cartTotal').textContent = '共 ' + cart.length + ' 種／' + count + ' 件｜商品合計 NT$ ' + total.toLocaleString('zh-TW');
  const deliveryFee=renderShipping(Math.round(total*100)/100);
  $('nickname').disabled = !!pendingOrder || sending;
  $('submitOrder').disabled = sending || (!pendingOrder && (!valid || deliveryFee===null || !$('nickname').value.trim()));
  $('submitOrder').textContent = sending ? '送出中…' : expiredPending(pendingOrder)?'請先與客服核對':pendingOrder ? '重試確認原訂單' : '確認並送出訂單';
  return {deliveryFee,deliveryChoice,displayedPrices};
}
const orderEndpoint='https://script.google.com/macros/s/AKfycby-eYPosyTa9IZr065k_gqMqoOsKo2u--ybWndalFpLpmiJlyVIHOaDtzY7v5agyIRLGg/exec';

if(pendingOrder){$('nickname').value=pendingOrder.nickname;$('orderStatus').textContent='有尚未確認的訂單，請重試確認原訂單。'}
$('nickname').oninput=drawCart;
for(const [id,value] of [['deliveryPickup','pickup'],['deliveryHome','home']])$(id).onchange=()=>{deliveryChoice=value;drawCart();};
$('cartOpen').onclick=()=>{if(cart.length)syncCheckoutSettings();drawCart();$('cartDialog').showModal();sync();};
$('shippingRetry').onclick=()=>{syncCheckoutSettings(true);drawCart();};
$('cartClose').onclick=()=>{if(!sending)$('cartDialog').close()};$('cartDialog').addEventListener('cancel',e=>{if(sending)e.preventDefault()});
// Offered only after the server says this request cannot be confirmed automatically.
function supportExit(requestId){
  const host=$('orderStatus').parentNode;
  host.querySelector('[data-support-exit]')?.remove();
  const b=node('button','已聯繫客服，清除待送訂單並保留購物車');
  b.type='button';b.dataset.supportExit='1';
  b.onclick=async()=>{
    if(sending||!confirm('清除後若原訂單其實已成立，可能造成重複訂單。請先與客服確認，是否繼續？'))return;
    try{
      if(readCartState().pending?.requestId!==requestId){reloadCartState();b.remove();return}
      await commitCart(cartRev,cart,null);
      $('nickname').value='';$('orderStatus').textContent='已清除待送訂單，請確認購物車後重新送出。';b.remove();drawCart();
    }catch(err){$('orderStatus').textContent=err.message}
  };
  const reset=node('button','已核對，清除並重新開始');
  reset.type='button';
  reset.onclick=async()=>{
    if(sending||!confirm('請先向客服核對原訂單。確定清除待送資料和整個購物車？'))return;
    try{
      if(readCartState().pending?.requestId!==requestId){reloadCartState();return}
      await commitCart(cartRev,[],null);
      $('nickname').value='';$('orderStatus').textContent='已清除購物車。';drawCart();
    }catch(err){$('orderStatus').textContent=err.message}
  };
  const actions=node('div');actions.dataset.supportExit='1';delete b.dataset.supportExit;
  actions.append(b,reset);host.append(actions);
}
async function postOrder(request){
  const response=await fetch(orderEndpoint,{method:'POST',body:JSON.stringify(request),headers:{'Content-Type':'text/plain;charset=UTF-8'},credentials:'omit',redirect:'follow',signal:AbortSignal.timeout(45000)});
  if(!response.ok)throw Error('連線異常，請重試原訂單');
  return response.json();
}
$('submitOrder').onclick=async()=>{
  if(sending)return;
  if(expiredPending(pendingOrder))return expirePending();
  sending=true;
  const expected=cartRev,shown=drawCart(),retry=pendingOrder;
  const types=cart.map(item=>stockByKey.get(item.key)?.status);
  $('orderStatus').textContent='正在確認訂單…';
  try{
    if(!retry){
      const [,ready]=await Promise.all([sync(),syncCheckoutSettings(true)]);
      if(!ready)throw Error('配送設定待確認，請稍後再試。');
      if(expected!==cartRev||pendingOrder)throw Error('購物車已更新，請重新確認');
      const nickname=$('nickname').value.trim();
      if(!catalogFresh||!nickname||!cart.length)throw Error('請確認商品及 LINE 暱稱');
      const items=cart.map((item,i)=>{
        const p=stockByKey.get(item.key);
        if(!p||types[i]!==p.status||shown.displayedPrices.get(item.key)!==p.price)throw Error('商品已更新，請重新確認。');
        if(item.qty>stockLimitedCartQuantity(p,item.qty))throw Error('庫存不足或待確認，請調整購物車');
        return {key:item.key,qty:item.qty,price:p.price,preorder:p.status==='預購'};
      });
      const subtotal=items.reduce((sum,x)=>sum+Math.round(x.qty*x.price*100),0)/100;
      const quote=cartShipping(subtotal);
      if(!quote||!deliveryChoice||deliveryChoice==='pickup'&&!quote.pickupAllowed)throw Error('請確認配送方式');
      const shippingFee=deliveryChoice==='pickup'?quote.pickupFee:quote.homeFee;
      if(shown.deliveryChoice!==deliveryChoice||shown.deliveryFee!==shippingFee)throw Error('配送方式或運費已更新，請重新確認。');
      await commitCart(expected,cart,{requestId:crypto.randomUUID(),createdAt:Date.now(),nickname,items,delivery:deliveryChoice,shippingFee});
    }else if(!readCartState().pending){
      await commitCart(expected,cart,retry);
    }
    const order=retry||pendingOrder,rev=cartRev;
    if(!order||readCartState().pending?.requestId!==order.requestId)throw Error('訂單已由其他分頁更新');
    let result=retry?await postOrder({checkOnly:true,lookup:order}):await postOrder(order);
    // A legacy endpoint rejects the envelope. Never discard the pending order on a lookup.
    if(retry&&result.lookupId!==order.requestId&&!result.needsSupport)throw Error('尚未確認原訂單');
    if(retry&&!expiredPending(order)&&result.lookupId===order.requestId&&result.notFound===true&&!result.needsSupport&&readCartState().pending?.requestId===order.requestId)result=await postOrder(order);
    if(result.ok!==true){
      if(!result.lookupId&&result.rejected===true&&readCartState().pending?.requestId===order.requestId)await commitCart(rev,cart,null);
      if(result.needsSupport===true){const e=Error(result.message||'此訂單需人工核對，請聯繫官方 LINE');e.needsSupport=true;throw e}
      throw Error(result.message||'送單尚未確認');
    }
    if(!/^MD\d{8}-\d+$/.test(result.orderNo)||!Number.isFinite(result.total)||!Number.isInteger(result.count))throw Error('回應尚未確認');
    $('receiptNo').textContent=result.orderNo;
    $('receiptInfo').textContent=result.date+'｜共 '+result.count+' 件｜商品合計 '+ntd(result.total)+(result.shipping?'｜'+result.shipping+'｜總計 '+ntd(result.grandTotal??result.total+result.shippingFee):'');
    $('receiptStatus').textContent='';
    try{sessionStorage.setItem('maodo-last-receipt',JSON.stringify(result))}catch{}
    if(readCartState().pending?.requestId===order.requestId)await commitCart(rev,[],null);
    else reloadCartState();
    $('nickname').value='';$('orderStatus').textContent='';$('cartDialog').close();$('receipt').showModal();
  }catch(e){
    if(e.needsSupport&&pendingOrder&&readCartState().pending?.requestId===pendingOrder.requestId&&(!retry||retry.requestId===pendingOrder.requestId)){
      $('orderStatus').textContent=e.message+'（參考碼 '+pendingOrder.requestId.slice(-6)+'）';
      supportExit(pendingOrder.requestId);
    }else $('orderStatus').textContent=pendingOrder?'尚未確認是否成功，請重試確認原訂單，不要重新下單。':e.message||'請稍後重試';
  }finally{sending=false;drawCart();if(expiredPending(pendingOrder))expirePending()}
};
$('copyNo').onclick=async()=>{try{await navigator.clipboard.writeText($('receiptNo').textContent);$('receiptStatus').textContent='已複製單號'}catch{$('receiptStatus').textContent='請手動複製單號或截圖'}};$('receiptClose').onclick=()=>$('receipt').close();
restoreSnapshot();if(campaignId()!==null)render();if(cart.length)syncCheckoutSettings();drawCart();sync();syncBrands();startMediaIndex();setInterval(()=>{if(!document.hidden)refreshMediaIndex()},mediaRefreshMs);setInterval(()=>{if(!document.hidden){sync();if(cart.length&&$('cartDialog').open)syncCheckoutSettings();}},6000);setInterval(()=>{if(!document.hidden)syncBrands()},15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){sync();syncBrands();refreshMediaIndex();if(cart.length&&$('cartDialog').open)syncCheckoutSettings(true);}});

(()=>{const button=document.getElementById('backToTop');if(!button)return;const update=()=>{button.hidden=window.scrollY<400};window.addEventListener('scroll',update,{passive:true});window.addEventListener('pageshow',update);button.addEventListener('click',()=>{window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})});update()})();

$('brandHome').addEventListener('click',e=>{e.preventDefault();if(campaignId()!==null){navigateCatalog(campaignLink(null),true);return;}window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})});

;(()=>{const drawer=$('filterDrawer'),open=$('filterOpen');let initial='';const state=()=>JSON.stringify(['search','brand','category','sort'].map(id=>$(id).value));const refresh=()=>{$('filterCount').textContent=$('count').textContent;$('filterDot').hidden=!['search','brand','category'].some(id=>$(id).value)};open.addEventListener('click',()=>{initial=state();refresh();drawer.showModal();open.setAttribute('aria-expanded','true');$('filterClose').focus()});$('filterClose').onclick=()=>drawer.close();$('filterDone').onclick=()=>drawer.close();drawer.addEventListener('click',e=>{if(e.target===drawer){const r=drawer.getBoundingClientRect();if(e.clientX>r.right||e.clientX<r.left||e.clientY<r.top||e.clientY>r.bottom)drawer.close()}});drawer.addEventListener('close',()=>{open.setAttribute('aria-expanded','false');refresh();open.focus({preventScroll:true});if(initial!==state())window.scrollTo({top:0,behavior:'instant'})});new MutationObserver(refresh).observe($('count'),{childList:true,characterData:true,subtree:true});['search','brand','category','sort','reset'].forEach(id=>$(id).addEventListener(id==='search'?'input':id==='reset'?'click':'change',refresh));refresh()})();

;(()=>{const mq=matchMedia('(min-width:1000px)'),drawer=$('filterDrawer'),side=$('desktopFilters'),open=$('filterOpen');function layout(){if(mq.matches){if(drawer.open)drawer.close();while(drawer.firstChild)side.append(drawer.firstChild);open.setAttribute('aria-expanded','false')}else{while(side.firstChild)drawer.append(side.firstChild)}}mq.addEventListener('change',layout);layout()})();
