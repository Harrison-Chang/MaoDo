# V530.1 隔離整合候選版
尚未部署或執行測試。不得替換正式部署。
1. 建立獨立商品與訂單試算表副本，移除真實客戶資料，兩份各新增 V530_TEST_ONLY 分頁，A1 填 V530_TEST_ONLY。
2. 新建 Apps Script，貼入 Code.gs、Index.html，加入 Advanced Sheets service。
3. Script Properties: V530_TEST_ONLY=yes、ADMIN_EMAILS、ORDER_SHEET_ID、PRODUCT_SHEET_ID（皆為測試副本）、ORDER_ARCHIVE_ENABLED=yes（測試歸檔時）、MAODO_GITHUB_TOKEN（選填，僅測試公開商品圖片）。
4. 管理部署以存取者身分執行，登入 Google，網址加 ?admin=1。兩位管理員須有測試表權限。不要公開部署管理頁；公開接單身分隔離尚待驗證。
5. 系統設定初始化八狀態。測試新增商品、編輯、圖片、效期、訂單運費付款、結案歸檔及月份篩選。禁止人工移列。
限制：新增商品沿用末列 A/J 公式，須驗證實際公式與空白預留列；新增多步寫入非原子；圖片上傳後取消可能留下公開孤立圖片；效期 M 欄須核對；自動歸檔觸發器尚未安裝；正式前台未切換；庫存暫緩。尚未執行語法或 Apps Script 測試。
