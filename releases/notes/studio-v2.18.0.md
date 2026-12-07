# studio-v2.18.0

**App Studio 改名 NH IDE，新增「設備」分頁：直接在真機上安裝、執行與除錯 app。**

## NH IDE（NH Studio）

- 「App Studio」改名為 **NH IDE**。已存的專案與設定不受影響。
- 新「設備」分頁：選一台已連線、開了開發人員選項的設備，按「在設備上執行」就會安裝目前的編譯結果並啟動；「停止」會停用 app。走 Studio 原本的設備連線，不需要其他工具。
- 主控台：即時顯示 app 的 log、fault 等事件；fault 會標出 `app.ts` 的行號，點一下跳到編輯器的那一行。
- 變數：除錯中每秒更新 app 的物件與頂層變數。
- 輸出：設備實際的 OLED／LED 畫面與負載。

## 開發人員選項（NH Studio、NH Pocket）

- 設備設定新增「開發人員選項」（開啟／關閉 + 套用）。關閉的設備在 NH IDE 中不能選。
- 開啟時，app 的 `log()` 會出現在事件中；關閉時設備串流和以前一樣。需要韌體 v2.7.0。

## 其他

- 錄製的 `.meta.json` 在 `range` 記錄 `adc_linearization`（韌體 v2.6.2 起，舊版為 null）。
- NH Studio headless 只更新版號。NH Pocket 2.18.0（versionCode 32）。搭配 Desktop v1.21.0。
