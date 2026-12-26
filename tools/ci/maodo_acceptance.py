"""Offline browser smoke of the actual checked-out MaoDo source.

This exercises the public storefront and admin UI with synthetic API replies.
It must never reach a live Apps Script endpoint or place an actual order.
The checked-out source (not a production deployment) is the system under test.
"""
import csv
import io
import json
from pathlib import Path
import re
import time
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path.cwd()
SITE = "https://maodo-ci-fixture.invalid"
ID_SINGLE, ID_BOX, ID_UNKNOWN = "CI-SYN-001", "CI-SYN-002", "CI-SYN-003"
NICKNAME = "CI-SYNTHETIC-NOT-A-CUSTOMER"
RECEIPT = "MD20990101-1"
DATA_HEADERS = (
    "商品編號", "品牌", "大分類", "商品名稱", "上架狀態", "規格", "群組價格",
    "圖片網址", "商品介紹", "排序", "商品群組", "選項名稱",
)
DATA_ROWS = [
    (ID_SINGLE, "CI 合成品牌", "用品類", "CI 同庫單包", "上架", "單包", 10, "", "", 1, "", ""),
    (ID_BOX, "CI 合成品牌", "用品類", "CI 同庫箱裝", "上架", "8入", 80, "", "", 2, "", ""),
    (ID_UNKNOWN, "CI 合成品牌", "用品類", "CI 待盤點", "上架", "8入", 80, "", "", 3, "", ""),
]


def source_contract(root):
    """Require current front-end assets and consistent backend/admin version."""
    index = (root / "index.html").read_text(encoding="utf-8")
    admin = (root / "tools/orders/Admin.html").read_text(encoding="utf-8")
    code = (root / "tools/orders/Code.gs").read_text(encoding="utf-8")
    catalog = (root / "catalog.js").read_text(encoding="utf-8")
    (root / "catalog.css").read_text(encoding="utf-8")
    css = re.search(r'href=["\']catalog\.css\?v=(\d+)["\']', index)
    js = re.search(r'src=["\']catalog\.js\?v=(\d+)["\']', index)
    assert css and js, "catalog asset reference schema changed; review the test"
    calls = re.findall(r'\.inventoryVersion(\d+)\(\);', admin)
    assert len(calls) == 1, "expected exactly one admin version probe"
    fn = "inventoryVersion" + calls[0]
    expected = re.search(r"if\(v!==['\"]正式後台 (V[0-9.]+)['\"]\)", admin)
    backend = re.search(r"function\s+" + re.escape(fn) +
                        r"\s*\(\)\s*\{[^{}]*?return\s*['\"]正式後台 (V[0-9.]+)['\"]",
                        code)
    release = re.search(r"release\s*:\s*['\"](V[0-9.]+)['\"]", code)
    assert expected and backend and release, "admin/backend version schema changed; review test"
    version = expected.group(1)
    assert version == backend.group(1) == release.group(1), "mismatched backend/admin release"
    endpoints = {}
    for name in ("apiEndpoint", "orderEndpoint", "brandSource"):
        match = re.search(r"const\s+" + name + r"\s*=\s*(['\"])([^'\"]+)\1", catalog)
        assert match, name + " must be reviewed when its source declaration changes"
        url = urlsplit(match.group(2))
        want = "docs.google.com" if name == "brandSource" else "script.google.com"
        assert url.scheme == "https" and url.hostname == want and url.port is None
        endpoints[name] = url
    assert endpoints["apiEndpoint"].path != endpoints["orderEndpoint"].path
    return version, fn, endpoints, css.group(1), js.group(1)


def same_path(first, second):
    return (first.scheme, first.netloc, first.path) == (second.scheme, second.netloc, second.path)


class OfflineRoutes:
    """Intercept *every* page request. No continue/fallback, no real API calls."""
    def __init__(self, root, endpoints):
        self.root, self.endpoints = root, endpoints
        self.unexpected = []
        self.kinds = []
        self.posted = []
        self.reserved_ids = set()

    def deny(self, route, reason):
        # Do not include possibly sensitive query strings or body values in logs.
        self.unexpected.append((route.request.method, urlsplit(route.request.url).hostname, reason))
        route.abort("blockedbyclient")

    @staticmethod
    def text(route, status, body="", content_type="text/plain; charset=utf-8"):
        route.fulfill(status=status, body=body, content_type=content_type,
                      headers={"access-control-allow-origin": "*",
                               "access-control-allow-methods": "GET, POST, OPTIONS",
                               "access-control-allow-headers": "content-type"})

    def j(self, route, status, data):
        self.text(route, status, json.dumps(data, ensure_ascii=False),
                  "application/json; charset=utf-8")

    def catalog_snapshot(self):
        output = io.StringIO()
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(DATA_HEADERS)
        writer.writerows(DATA_ROWS)
        return {"ok": True, "version": 45, "readAt": int(time.time() * 1000),
                "count": len(DATA_ROWS), "csv": output.getvalue()}

    def __call__(self, route):
        req = route.request
        url = urlsplit(req.url)
        params = parse_qs(url.query)
        method = req.method
        if url.scheme == "https" and url.netloc == urlsplit(SITE).netloc:
            assets = {
                "/index.html": ("index.html", "text/html; charset=utf-8"),
                "/catalog.css": ("catalog.css", "text/css; charset=utf-8"),
                "/catalog.js": ("catalog.js", "application/javascript; charset=utf-8"),
                "/admin.html": ("tools/orders/Admin.html", "text/html; charset=utf-8"),
            }
            if method != "GET":
                return self.deny(route, "local fixture unexpected method")
            if url.path == "/favicon.ico":
                self.kinds.append("favicon")
                return self.text(route, 204)
            if url.path not in assets:
                return self.deny(route, "local fixture unexpected asset")
            rel, mime = assets[url.path]
            self.kinds.append(rel)
            return self.text(route, 200, (self.root / rel).read_text(encoding="utf-8"), mime)

        api = self.endpoints["apiEndpoint"]
        order = self.endpoints["orderEndpoint"]
        brand = self.endpoints["brandSource"]
        if same_path(url, api) and method == "GET" and set(params) <= {"_"}:
            self.kinds.append("catalog")
            return self.j(route, 200, self.catalog_snapshot())
        if same_path(url, brand) and method == "GET":
            base = parse_qs(brand.query)
            if set(params) <= set(base) | {"_"} and all(params.get(k) == v for k,v in base.items()):
                self.kinds.append("brands")
                return self.text(route, 200, "品牌\nCI 合成品牌\n", "text/csv; charset=utf-8")
        if same_path(url, order) and method == "GET":
            if params.get("stock") == ["1"] and set(params) <= {"stock", "_"}:
                self.kinds.append("stock")
                return self.j(route, 200, {
                    "ok": True, "version": 1,
                    "available": [[ID_SINGLE, 17], [ID_BOX, 2], [ID_UNKNOWN, None]],
                    "shared": [[ID_SINGLE, "CI-STOCK", 1, 17], [ID_BOX, "CI-STOCK", 8, 17]],
                    "mixed": [], "storefront": {"brands": [["CI 合成品牌", ""]], "campaigns": []}
                })
            if params.get("checkout") == ["1"] and set(params) <= {"checkout", "_"}:
                self.kinds.append("checkout")
                return self.j(route, 200, {"ok": True, "pickupFreeShipping": 9999,
                    "homeFreeShipping": 9999, "weights": [[ID_SINGLE, 100],[ID_BOX, 800]]})
            if params == {"gallery": ["1"], "index": ["1"]}:
                self.kinds.append("gallery")
                return self.j(route, 200, {"ok": True, "records": [], "members": []})

        if same_path(url, order) and method == "OPTIONS" and not params:
            self.kinds.append("preflight")
            return self.text(route, 204)

        if same_path(url, order) and method == "POST" and not params:
            try:
                body = json.loads(req.post_data or "{}")
                items = body["items"]
                quantities = {item["key"]: item["qty"] for item in items}
                assert body["nickname"] == NICKNAME and body["delivery"] == "home"
                assert body["shippingFee"] == 145 and isinstance(body["requestId"], str) and body["requestId"]
                assert len(items) == 2 and quantities == {"sku:"+ID_SINGLE:1,"sku:"+ID_BOX:2}
                assert all(item.get("preorder") is False for item in items)
                assert {i["key"]:i["price"] for i in items} == {"sku:"+ID_SINGLE:10,"sku:"+ID_BOX:80}
                if self.posted:
                    assert body == self.posted[0], "retry changed synthetic request"
                    assert len(self.posted) == 1
            except (AssertionError, KeyError, TypeError, ValueError):
                return self.deny(route, "unexpected mock-order payload")
            self.posted.append(body)
            self.kinds.append("mock-order")
            self.reserved_ids.add(body["requestId"])
            if len(self.posted) == 1:
                # Simulate response lost *after* the mock server reserved the order.
                return self.j(route, 503, {"ok": False, "message": "simulated lost response"})
            return self.j(route, 200, {
                "ok": True, "orderNo": RECEIPT, "date": "synthetic",
                "count": 3, "total": 170, "shipping": "宅配145",
                "shippingFee":145,"grandTotal":315,
            })

        return self.deny(route, "unexpected request blocked")


def storefront_test(context, routes, size):
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(SITE + "/index.html", wait_until="domcontentloaded")
        expect(page.locator("#syncStatus")).to_contain_text("商品與庫存更新")
        assert page.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth"), "storefront horizontal overflow"
        def card(name):
            return page.locator("article").filter(has=page.get_by_role("heading",name=name,exact=True))
        if size == "desktop":
            # Desktop CSS intentionally hides the list purchase control; use the visible details dialog.
            detail = page.locator("#detail")
            def open_detail(name):
                card(name).get_by_role("button",name="查看詳情",exact=True).click()
                expect(detail).to_be_visible()
                expect(detail.get_by_role("heading",name=name,exact=True)).to_be_visible()
                return detail.locator(".detailPurchase")
            purchase = open_detail("CI 待盤點")
            expect(purchase.get_by_role("button",name="加入購物車",exact=True)).to_be_disabled()
            detail.get_by_role("button",name="關閉商品詳情").click()
            expect(detail).not_to_be_visible()
            purchase = open_detail("CI 同庫箱裝")
            qty = purchase.get_by_role("spinbutton",name="購買數量")
            expect(qty).to_have_attribute("max","2")
            qty.fill("4")
            expect(qty).to_have_value("2")
            purchase.get_by_role("button",name="加入購物車",exact=True).click()
            expect(detail).not_to_be_visible()
            purchase = open_detail("CI 同庫單包")
            qty = purchase.get_by_role("spinbutton",name="購買數量")
            expect(qty).to_have_attribute("max","1")
            purchase.get_by_role("button",name="加入購物車",exact=True).click()
            expect(detail).not_to_be_visible()
        else:
            expect(card("CI 待盤點").locator(".purchase button")).to_be_disabled()
            card("CI 同庫箱裝").locator(".purchase button").click()
            box = page.get_by_role("dialog",name="選擇購買數量")
            qty = box.get_by_role("spinbutton",name="購買數量")
            expect(qty).to_have_attribute("max","2")
            qty.fill("4")
            expect(qty).to_have_value("2")
            box.get_by_role("button",name="確認加入").click()
            card("CI 同庫單包").locator(".purchase button").click()
            qty = box.get_by_role("spinbutton",name="購買數量")
            expect(qty).to_have_attribute("max","1")
            box.get_by_role("button",name="確認加入").click()

        page.locator("#cartOpen").click()
        expect(page.locator("#cartTotal")).to_contain_text("3 件")
        expect(page.locator("#deliveryHome")).to_be_enabled()
        page.locator("#deliveryHome").check()
        page.locator("#nickname").fill(NICKNAME)
        submit = page.locator("#submitOrder")
        expect(submit).to_be_enabled()
        submit.click()
        expect(submit).to_have_text("重試確認原訂單")
        assert len(routes.posted)==1
        submit.click()
        expect(page.locator("#receipt")).to_be_visible()
        expect(page.locator("#receiptNo")).to_have_text(RECEIPT)
        expect(page.locator("#cartCount")).to_have_text("0")
        assert len(routes.posted)==2 and len(routes.reserved_ids)==1
        assert routes.posted[0]==routes.posted[1]
        assert {"catalog","stock","checkout","gallery","mock-order"} <= set(routes.kinds), routes.kinds
        assert not errors and not routes.unexpected, (errors,routes.unexpected)
        print("PASS",size,"actual storefront source + mocked responses: shared-stock max, unknown blocked, cart, lost-response retry same ID; no external requests allowed")
    finally:
        page.close()


def admin_test(context,routes,version,version_fn,size):
    page=context.new_page()
    errors=[]
    dialogs=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    def dialog_handler(dialog):
        dialogs.append(dialog.type)
        dialog.dismiss()
    page.on("dialog",dialog_handler)
    # Google Apps Script RPCs are replaced with a closed read-only allow-list.
    mock={
        version_fn:"正式後台 "+version,
        "adminSettings":{"writable":False},
        "publicStorefrontUrl":SITE+"/index.html",
        "listProducts5344":[],
        "catalogMeta":{"brands":[],"categories":[]},
        "listTestOrders":[],
    }
    init = """(() => {
      const responses=__MOCK__;
      const calls=[], rejected=[];
      window.__ciAdmin={calls,rejected};
      function runner(success=()=>{},failure=()=>{}) {
        return new Proxy({}, { get(_,name) {
          if (name==='then') return undefined;
          if (name==='withSuccessHandler') return fn=>runner(fn,failure);
          if (name==='withFailureHandler') return fn=>runner(success,fn);
          return (...args)=>{
            calls.push(String(name));
            queueMicrotask(()=>{
              if (!Object.hasOwn(responses,name)) {
                rejected.push(String(name));
                failure(new Error('Fixture prohibits unapproved RPC'));
                return;
              }
              success(responses[name]);
            });
          };
        }});
      }
      window.google={script:{run:runner(),url:{getLocation:()=>{}}}};
    })();""".replace("__MOCK__",json.dumps(mock,ensure_ascii=False))
    try:
        page.add_init_script(init)
        page.goto(SITE+"/admin.html", wait_until="domcontentloaded")
        expect(page.locator("#writeStatus")).to_contain_text("唯讀驗收")
        expect(page.locator("#view")).to_contain_text("歡迎回到 MaoDo 管理中心")
        expect(page.locator("#storefrontTestLink")).to_have_attribute("href",SITE+"/index.html")
        page.wait_for_function("Object.keys(__ciAdmin.calls).length >= 6")
        calls = page.evaluate("__ciAdmin.calls")
        assert set(mock) <= set(calls), calls
        assert not page.evaluate("__ciAdmin.rejected"), "unexpected admin RPC rejected"
        assert not dialogs and not errors and not routes.unexpected, (dialogs,errors,routes.unexpected)
        print("PASS",size,"actual admin bootstrap: version agreement, mocked read-only mode, overview and storefront link; no mutations")
    finally:
        page.close()


def main(root=ROOT):
    version,fn,endpoints,css,js=source_contract(root)
    print(f"PASS source contract: Admin/backend={version}; storefront CSS={css} JS={js}")
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        try:
            for name,w,h,mobile in [("desktop",1280,800,False),("mobile",390,844,True)]:
                def new_context():
                    return browser.new_context(viewport={"width":w,"height":h},
                        has_touch=mobile,is_mobile=mobile,service_workers="block")
                context=new_context()
                try:
                    routes=OfflineRoutes(root,endpoints)
                    context.route("**/*",routes)
                    storefront_test(context,routes,name)
                finally:
                    context.close()
                context=new_context()
                try:
                    routes=OfflineRoutes(root,endpoints)
                    context.route("**/*",routes)
                    admin_test(context,routes,version,fn,name)
                finally:
                    context.close()
        finally:
            browser.close()
    print("PASS isolated actual-source browser acceptance; real deployment, data, auth, email, and inventory NOT tested")


if __name__=="__main__":
    main()
