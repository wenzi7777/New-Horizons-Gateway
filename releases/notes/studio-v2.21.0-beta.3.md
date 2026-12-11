# studio-v2.21.0-beta.3

**修正 USB 有線時無法搜尋 Wi-Fi、無法套用 Wi-Fi 與連線方式。**

- 原因在 App 端:`wifi_scan`、`set_wifi`、`set_transport` 在裝置上是內部指令(不列在公開指令表),App 自己的指令檢查把它們當成未知指令擋下，根本沒有送到裝置。現在 App 自己的設定頁可以送這三個指令;終端機輸入的指令仍維持原本的嚴格檢查。
- 掃描或套用失敗時，訊息會附上錯誤代碼(例如 `command_timeout`、`scan_failed`),方便判斷是哪一段出問題。
- 需要韌體 v2.10.0-beta.2;搭配 Desktop v1.24.0-beta.2(兩者都不變)。尚未實機驗證。
