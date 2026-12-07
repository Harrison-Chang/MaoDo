# 貓咪都市 MaoDo V2

GitHub Pages 靜態商品目錄。根目錄 index.html、catalog.css、catalog.js、products.json。原始 catcity_frontend 保留，備份分支 backup-original-20261207。

商品資料為示範。使用網站匯入工具讀取 Excel/CSV、預覽、下載 products.json，再提交到 main 根目錄。圖片欄位可填公開 HTTPS 網址或相對路徑。公開儲存庫不得放入秘密或私人資料。Excel 解析依賴外部 SheetJS CDN；無網路時不可匯入。網站不直接寫入 GitHub。
MaoDo V2.0。

## V2.1
改用 Google Sheets 公開唯讀 CSV，每 60 秒重新讀取，僅顯示上架商品。移除公開匯入工具。備份分支 backup-v2-20261207。公開 CSV 不得含私密資料。實際同步受 Google 快取及跨來源存取限制影響。
