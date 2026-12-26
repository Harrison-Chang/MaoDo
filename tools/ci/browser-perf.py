"""Isolated actual-source browser benchmark; never calls real services.

Usage: python browser-perf.py --baseline /path/to/base --candidate /path/to/full/candidate
                             --gate-root /path/to/existing/passing/ci --trials 10
                             --devices desktop,mobile --cpu-rate 2
Both trees need index.html, catalog.js, catalog.css, tools/orders/{Admin.html,Code.gs}.
Runs only against existing approved Playwright + matching Chromium. No third-party UI packages.
"""
import argparse
import csv
import importlib.util
import io
import json
import math
from pathlib import Path
import re
import statistics
import sys
import time
from urllib.parse import parse_qs,urlsplit

NAMES=["貓咪主食罐","狗狗鮮肉乾","肉泥","雞肉凍乾","飼料","化毛粉","慢熟鮮食餐包","草本洗毛精"]
CATEGORIES=["罐頭類","保健品類","用品類","零食類","飼料類"]
BRANDS=[f"品牌{i}" for i in range(25)]
ROWS=[]
for g in range(198):
    for v in range(5 if g<85 else 4):
        ROWS.append(dict(id=f"M{g%19:02}-{len(ROWS)+1:04}",brand=BRANDS[g%25],category=CATEGORIES[g%5],
                         name=f"{NAMES[g%8]} {g} 口味{v}",spec="80g" if v%2 else "160g",
                         price=0 if (g+v)%31==0 else (g*7847+v*293)%2300,group=f"系列 {g}",
                         option=f"口味{v}",order=g%70,status="上架",stock=10))
assert len(ROWS)==877 and len({r["group"] for r in ROWS})==198
STORE_TOTAL=198
STORE_MEAT_PASTE=len({r["group"] for r in ROWS if "肉泥" in r["name"]})
ADMIN_MEAT_PASTE=sum("肉泥" in r["name"] for r in ROWS)
assert STORE_MEAT_PASTE==25 and ADMIN_MEAT_PASTE==111
DEVICES={"desktop":(1280,800,False),"mobile":(390,844,True)}
SEARCH="肉泥"
NO_MATCH="不可能-ZZZ"
STORE_SEARCH_COUNT={SEARCH:STORE_MEAT_PASTE,NO_MATCH:0,"":STORE_TOTAL}
ADMIN_SEARCH_COUNT={SEARCH:ADMIN_MEAT_PASTE,NO_MATCH:0,"":len(ROWS)}
IME_VALUES=["ㄖ","ㄖㄡ","肉","肉泥",""]
def expected_search(value,admin):
    if admin:return sum(value.lower() in " ".join((r["brand"],r["name"],r["spec"],r["id"])).lower() for r in ROWS)
    return len({r["group"] for r in ROWS if value.lower() in " ".join((r["name"],r["brand"],r["category"],r["spec"],r["id"])).lower()})

def load_gate(gate_root):
    source=gate_root/"tools/ci/maodo_acceptance.py"
    spec=importlib.util.spec_from_file_location("accepted_gate",source)
    assert spec and spec.loader
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def make_routes(gate,root,endpoints):
    class Routes(gate.OfflineRoutes):
        def catalog_snapshot(self):
            stream=io.StringIO()
            writer=csv.writer(stream,lineterminator="\n")
            writer.writerow(gate.DATA_HEADERS)
            for r in ROWS:
                writer.writerow((r["id"],r["brand"],r["category"],r["name"],r["status"],r["spec"],
                                 r["price"],"","",r["order"],r["group"],r["option"]))
            return {"ok":True,"version":45,"readAt":int(time.time()*1000),"count":len(ROWS),"csv":stream.getvalue()}
        def __call__(self,route):
            req=route.request
            target=urlsplit(req.url)
            if req.method!="GET":
                return self.deny(route,"benchmark prohibits all non-GET requests")
            if gate.same_path(target,self.endpoints["orderEndpoint"]):
                params=parse_qs(target.query)
                if params.get("stock")==["1"] and set(params)<={"stock","_"}:
                    self.kinds.append("stock")
                    return self.j(route,200,{"ok":True,"version":1,"available":[[r["id"],r["stock"]] for r in ROWS],
                        "shared":[],"mixed":[],"storefront":{"brands":[[b,""] for b in BRANDS],"campaigns":[]}})
            return super().__call__(route)
    return Routes(root,endpoints)

def init_admin(version,version_fn,site):
    mock={version_fn:"正式後台 "+version,"adminSettings":{"writable":False},"publicStorefrontUrl":site+"/index.html",
        "listProducts5344":[dict(id=r["id"],tab=r["brand"],brand=r["brand"],category=r["category"],name=r["name"],
            spec=r["spec"],status=r["status"],on=True,price=f'{r["price"]:,}',img="",expiry="",created="2026-12-01",revision="synthetic")
            for r in ROWS],"catalogMeta":{"brands":[{"tab":b,"brand":b,"img":""} for b in BRANDS],"categories":CATEGORIES},"listTestOrders":[]}
    return """(() => {
      const responses=__MOCK__; const calls=[],rejected=[];
      window.__ciAdmin={calls,rejected};
      function runner(success=()=>{},failure=()=>{}) { return new Proxy({}, { get(_,name) {
        if(name==='then')return undefined;
        if(name==='withSuccessHandler')return fn=>runner(fn,failure);
        if(name==='withFailureHandler')return fn=>runner(success,fn);
        return (...args)=>{calls.push(String(name));queueMicrotask(()=>{
          if(!Object.hasOwn(responses,name)){rejected.push(String(name));failure(new Error('Fixture prohibits unapproved RPC'));return;}
          success(responses[name]);
        });}
      }});}
      window.google={script:{run:runner(),url:{getLocation:()=>{}}}};
    })();""".replace("__MOCK__",json.dumps(mock,ensure_ascii=False))

# Cold timestamps are relative to each navigationStart. The first matching
# MutationObserver notification records source DOM readiness (not a network or
# app-field LCP/INP). Double rAF bounds the subsequent frame opportunity; it
# is not proof of a real physical paint or field INP.
INIT_TIMING="""(() => {
  const isAdmin=location.pathname.endsWith('/admin.html');
  const ready=()=>isAdmin?
    !!document.querySelector('#view')&&document.querySelector('#view').textContent.includes('歡迎回到 MaoDo 管理中心')
      &&document.querySelector('#writeStatus')?.textContent.includes('唯讀驗收')
      &&window.__ciAdmin?.calls?.length>=6
    :document.querySelector('#syncStatus')?.textContent.includes('商品與庫存更新')
      &&document.querySelectorAll('#grid article').length===198;
  window.__perfCold=null;
  const mark=()=>{if(window.__perfCold||!ready())return;
    const settled=performance.now();
    window.__perfCold={settled,frame:null};
    requestAnimationFrame(()=>requestAnimationFrame(()=>{window.__perfCold.frame=performance.now()}));
  };
  new MutationObserver(mark).observe(document,{subtree:true,childList:true,characterData:true});
  document.addEventListener('DOMContentLoaded',mark);window.addEventListener('load',mark);
})();"""

# Register capture listener immediately before trusted user action. Capture
# begins before source event handler; DOM observer records first complete
# source render matching expected count. An exact signature is asserted
# independently after each event. No app callback is overwritten.
ARM="""({root,kind,selector,expected,admin,clickText}) => {
  if(window.__perfActive)throw Error('previous benchmark not finished');
  const target=document.querySelector(root);if(!target)throw Error('missing render root');
  const count=()=>admin?
      ([...document.querySelectorAll('#view p')].find(e=>/^共 \d+ 項$/.test(e.textContent.trim()))?.textContent.trim()||'')
       :document.querySelectorAll('#grid article').length;
  const match=()=>admin?count()==='共 '+expected+' 項':count()===expected;
  const state={type:kind,start:null,settled:null,frame:null,actual:null};
  window.__perfActive=state;window.__perfLast=null;
  let observer;
  const handle=e=>{
    if(state.start!==null)return;
    if(clickText){const b=e.target.closest('button');if(b?.textContent.trim()!==clickText)return;}
    else if(!e.target.matches(selector))return;
    state.start=performance.now();
    document.removeEventListener(kind,handle,true);
  };
  observer=new MutationObserver(()=>{
    if(state.start===null||state.settled!==null||!match())return;
    state.settled=performance.now()-state.start;
    state.actual=count();
    observer.disconnect();
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
       state.frame=performance.now()-state.start;window.__perfLast={...state};window.__perfActive=null;
    }));
  });
  observer.observe(target,{subtree:true,childList:true,characterData:true});
  document.addEventListener(kind,handle,true);
}"""

def measure(page,action,root,kind,selector,expected,admin=False,click_text=None):
    page.evaluate(ARM,{"root":root,"kind":kind,"selector":selector,"expected":expected,"admin":admin,"clickText":click_text})
    action()
    page.wait_for_function("window.__perfLast && window.__perfLast.frame!==null",timeout=8000)
    res=page.evaluate("window.__perfLast")
    assert res["settled"]>=0 and res["frame"]>=res["settled"],res
    return {"settled_ms":res["settled"],"frame_ms":res["frame"]}

def cold_times(page):
    page.wait_for_function("window.__perfCold && window.__perfCold.frame!==null",timeout=10000)
    cold=page.evaluate("window.__perfCold")
    assert cold["settled"]>=0 and cold["frame"]>=cold["settled"],cold
    return {"settled_ms":cold["settled"],"frame_ms":cold["frame"]}

def signature(page,admin):
    if admin:
        return {"total":page.locator("#view p").filter(has_text=re.compile("^共 \\d+ 項$")).first.inner_text(),
                "rows":page.locator("#view .product-overview-row").all_text_contents()}
    return {"total":page.locator("#count").inner_text(),"cards":page.locator("#grid article h3").all_text_contents(),
            "price":page.locator("#grid article .price").all_text_contents()}

def run_ime(page,locator,admin):
    # Synthetic DOM composition sequence (the real input listeners still run).
    # It is deliberately reported separately from trusted locator-fill timing.
    out=[]
    locator.evaluate("(e)=>{e.focus();e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''}))}")
    for value in IME_VALUES[:-1]:
        locator.evaluate("""(e,v)=>{e.value=v;e.dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:v}));
          e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:v,isComposing:true}));}""",value)
        out.append(signature(page,admin))
    locator.evaluate("""(e,v)=>{e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:v}));
        e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:v,isComposing:false}));}""",SEARCH)
    out.append(signature(page,admin))
    locator.fill("")
    out.append(signature(page,admin))
    expected=[expected_search(v,admin) for v in IME_VALUES[:-1]]+[expected_search(SEARCH,admin),expected_search("",admin)]
    assert [int(re.search(r"\d+",s["total"])[0]) for s in out]==expected,("IME count",admin,expected)
    return out

def store_trial(browser,gate,root,endpoints,device,cpu_rate):
    w,h,mobile=DEVICES[device]
    context=browser.new_context(viewport={"width":w,"height":h},has_touch=mobile,is_mobile=mobile,service_workers="block")
    try:
        routes=make_routes(gate,root,endpoints);context.route("**/*",routes)
        page=context.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        context.new_cdp_session(page).send("Emulation.setCPUThrottlingRate",{"rate":cpu_rate})
        page.add_init_script(INIT_TIMING);page.goto(gate.SITE+"/index.html",wait_until="domcontentloaded")
        gate.expect(page.locator("#syncStatus")).to_contain_text("商品與庫存更新")
        gate.expect(page.locator("#grid article")).to_have_count(STORE_TOTAL)
        result={"cold":cold_times(page)};signatures={"default":signature(page,False)}
        search=page.locator("#search")
        if mobile:page.locator("#filterOpen").click()
        gate.expect(search).to_be_visible()
        result["search"]=measure(page,lambda:search.fill(SEARCH),"#grid","input","#search",STORE_MEAT_PASTE)
        signatures["search"]=signature(page,False)
        result["clear"]=measure(page,lambda:search.fill(""),"#grid","input","#search",STORE_TOTAL)
        signatures["ime"]=run_ime(page,search,False)
        if mobile:page.locator("#filterDone").click()
        result["sort"]=measure(page,lambda:page.locator("#sort").select_option("asc"),"#grid","change","#sort",STORE_TOTAL)
        signatures["sort"]=signature(page,False)
        assert not errors and not routes.unexpected and not routes.posted,(errors,routes.unexpected)
        return result,signatures
    finally:context.close()

def admin_trial(browser,gate,root,endpoints,version,version_fn,device,cpu_rate):
    w,h,mobile=DEVICES[device]
    context=browser.new_context(viewport={"width":w,"height":h},has_touch=mobile,is_mobile=mobile,service_workers="block")
    try:
        routes=make_routes(gate,root,endpoints);context.route("**/*",routes)
        page=context.new_page();errors=[];dialogs=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        def dismiss(dialog):dialogs.append(dialog.type);dialog.dismiss()
        page.on("dialog",dismiss)
        context.new_cdp_session(page).send("Emulation.setCPUThrottlingRate",{"rate":cpu_rate})
        page.add_init_script(init_admin(version,version_fn,gate.SITE));page.add_init_script(INIT_TIMING)
        page.goto(gate.SITE+"/admin.html",wait_until="domcontentloaded")
        gate.expect(page.locator("#writeStatus")).to_contain_text("唯讀驗收")
        gate.expect(page.locator("#view")).to_contain_text("歡迎回到 MaoDo 管理中心")
        result={"cold":cold_times(page)}
        if mobile:page.locator("#drawerOpen").click()
        page.locator("#nav").get_by_role("button",name=re.compile("商品管理")).click()
        overview=page.locator("#nav").get_by_role("button",name="商品總覽",exact=True)
        result["first_overview"]=measure(page,lambda:overview.click(),"#view","click","button",len(ROWS),True,"商品總覽")
        gate.expect(page.locator("#view .product-overview-row")).to_have_count(50)
        signatures={"default":signature(page,True)}
        search=page.get_by_placeholder("搜尋品牌、商品、規格",exact=True)
        result["search"]=measure(page,lambda:search.fill(SEARCH),"#view","input",'#view input[placeholder="搜尋品牌、商品、規格"]',ADMIN_MEAT_PASTE,True)
        signatures["search"]=signature(page,True)
        result["clear"]=measure(page,lambda:search.fill(""),"#view","input",'#view input[placeholder="搜尋品牌、商品、規格"]',len(ROWS),True)
        signatures["ime"]=run_ime(page,search,True)
        sort=page.locator("#view select").filter(has=page.locator('option[value="low"]'))
        gate.expect(sort).to_have_count(1)
        result["sort"]=measure(page,lambda:sort.select_option("low"),"#view","change",'#view select',len(ROWS),True)
        signatures["sort"]=signature(page,True)
        assert not page.evaluate("window.__ciAdmin.rejected") and not errors and not dialogs and not routes.unexpected and not routes.posted,(errors,dialogs,routes.unexpected)
        return result,signatures
    finally:context.close()

def summary(trials):
    def stats(values):
        sorted_values=sorted(values);n=len(values)
        return {"n":n,"median":round(statistics.median(values),3),"p90":round(sorted_values[math.ceil(.9*n)-1],3)}
    return {label:{metric:stats([t[label][metric] for t in trials]) for metric in ("settled_ms","frame_ms")} for label in trials[0]}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--baseline",type=Path,required=True)
    p.add_argument("--candidate",type=Path,required=True)
    p.add_argument("--gate-root",type=Path,required=True)
    p.add_argument("--trials",type=int,default=10)
    p.add_argument("--devices",default="desktop,mobile")
    p.add_argument("--cpu-rate",type=int,default=2)
    args=p.parse_args()
    assert args.trials>=10 and args.cpu_rate>=1
    devices=args.devices.split(",");assert devices and all(d in DEVICES for d in devices)
    gate=load_gate(args.gate_root)
    from playwright.sync_api import sync_playwright
    sources={"baseline":args.baseline,"candidate":args.candidate}
    contracts={k:gate.source_contract(r) for k,r in sources.items()}
    assert contracts["baseline"]==contracts["candidate"],"source version/endpoint contract differs"
    results={}
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        browser_version=browser.version
        try:
            for device in devices:
                for surface in ("store","admin"):
                    paired={k:[] for k in sources};signatures=None
                    for trial in range(args.trials):
                        for key in (("baseline","candidate") if trial%2==0 else ("candidate","baseline")):
                            version,fn,endpoints,*_=contracts[key]
                            if surface=="store":
                                result,sig=store_trial(browser,gate,sources[key],endpoints,device,args.cpu_rate)
                            else:
                                result,sig=admin_trial(browser,gate,sources[key],endpoints,version,fn,device,args.cpu_rate)
                            if signatures is None:signatures=sig
                            assert signatures==sig,(device,surface,key,trial,"actual rendered output mismatch")
                            paired[key].append(result)
                    results[device+"_"+surface]={key:summary(ts) for key,ts in paired.items()}
        finally:browser.close()
    print(json.dumps({"browser":browser_version,"cpu_rate":args.cpu_rate,"network":"same offline deterministic routes, service workers blocked, no added latency",
                      "trials_per_variant_device_surface":args.trials,"sku":len(ROWS),"groups":STORE_TOTAL,
                      "rendered_output_equivalence":True,"synthetic_IME_checked_separately":True,
                      "metrics":"cold navigation-to-ready DOM; warm trusted input/change/click capture-to-mutation-settled and next-frame opportunity; not field INP",
                      "results":results},ensure_ascii=False,indent=2))
if __name__=="__main__":main()
