# studio-v2.17.0

**TIA-CTL v2.0.F：電導與智能 Vref 需要設備校正，未校正時停用並提示校正。**

## 設備校正（NH Studio、NH Pocket）

- 搭配韌體 v2.6.0：電導改用逐 Vref 校正表計算，舊版只量過 Rfb 的板子要重新執行「測量 Rfb」。
- 裝置回報 `cal_table_rows` 為 0 時，「電導」與「智能 Vref」無法選擇，並顯示「請先進行設備校正」；韌體回 `calibration_required` 時也顯示同一句提示。舊版韌體照舊以量過的 Rfb 判斷。

## 校正時請用電池（NH Studio、NH Pocket）

- 校正說明加上「測量時請拔掉 USB，用電池供電」。
- 校正時若裝置接著 USB 電源，會提示拔掉 USB、等一分鐘後重新校正：USB 供電會讓讀值偏移幾 mV。

## 其他

- NH Studio headless 只更新版號。NH Pocket 2.17.0（versionCode 31）。搭配 Desktop v1.20.0。
