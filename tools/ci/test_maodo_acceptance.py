"""Offline unit checks against route fixtures and checked-out source contract."""
from pathlib import Path
import json
import unittest
from maodo_acceptance import (OfflineRoutes, source_contract, ID_SINGLE, ID_BOX, NICKNAME, SITE)

class Request:
    def __init__(self,url,method="GET",payload=None):
        self.url=url
        self.method=method
        self.post_data=json.dumps(payload) if payload is not None else None

class Route:
    def __init__(self,req):
        self.request=req
        self.response=None
        self.blocked=False
    def fulfill(self,**kw):
        assert self.response is None and not self.blocked
        self.response=kw
    def abort(self,*args):
        self.blocked=True

class Unit(unittest.TestCase):
    def setUp(self):
        self.root=Path.cwd()
        self.version,self.fn,self.endpoints,self.css,self.js=source_contract(self.root)
        self.router=OfflineRoutes(self.root,self.endpoints)
    def request(self,url,method="GET",payload=None):
        route=Route(Request(url,method,payload))
        self.router(route)
        assert route.response is not None or route.blocked
        return route
    def order_body(self,**kw):
        return dict(nickname=NICKNAME,delivery="home",shippingFee=145,requestId="synthetic-id",items=[
         {"key":"sku:"+ID_BOX,"qty":2,"price":80,"preorder":False},
         {"key":"sku:"+ID_SINGLE,"qty":1,"price":10,"preorder":False},
        ],**kw)
    def test_contract(self):
        self.assertTrue(self.version.startswith("V"))
        self.assertTrue(self.fn.startswith("inventoryVersion"))
    def test_static_and_unknown_are_fail_closed(self):
        self.assertEqual(self.request(SITE+"/index.html").response["status"],200)
        for url,method in [(SITE+"/unknown.js","GET"),
                           ("https://example.invalid/escape","GET"),
                           (self.endpoints["apiEndpoint"].geturl(),"POST"),
                           (self.endpoints["orderEndpoint"].geturl()+"?unapproved=1","GET")]:
            self.assertTrue(self.request(url,method).blocked)
        self.assertEqual(len(self.router.unexpected),4)
    def test_known_api_synthetic(self):
        url=self.endpoints["orderEndpoint"].geturl()
        stock=json.loads(self.request(url+"?stock=1").response["body"])
        self.assertEqual(stock["shared"][0][3],17)
        self.assertEqual(len(stock["available"]),3)
        cat=json.loads(self.request(self.endpoints["apiEndpoint"].geturl()+"?_=").response["body"])
        self.assertEqual(cat["count"],3)
        self.assertEqual(self.request(url+"?checkout=1").response["status"],200)
        self.assertEqual(self.request(url+"?gallery=1&index=1").response["status"],200)
        self.assertFalse(self.router.unexpected)
    def test_mock_order_response_loss_and_retry(self):
        url=self.endpoints["orderEndpoint"].geturl()
        body=self.order_body()
        self.assertEqual(self.request(url,"POST",body).response["status"],503)
        self.assertEqual(self.request(url,"POST",body).response["status"],200)
        self.assertEqual(len(self.router.reserved_ids),1)
        self.assertTrue(self.request(url,"POST",body).blocked, "only one retry allowed in fixture")
    def test_payload_rejected_without_admitting_real_data(self):
        url=self.endpoints["orderEndpoint"].geturl()
        body=self.order_body()
        body["nickname"]="not-fixture"
        self.assertTrue(self.request(url,"POST",body).blocked)
        self.assertFalse(self.router.posted)
        self.assertFalse(self.router.reserved_ids)
if __name__=="__main__":
    unittest.main()
