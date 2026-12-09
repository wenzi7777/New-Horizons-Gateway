# studio-v2.19.0

**v2.0.F:IO Visualizer 與 Vref 卡片顯示 D13(GPIO45)規則，沒選 D13 時 Vref 可超過 700 mV。**

## IO Visualizer(NH Studio、NH Pocket)

- 選了 D13 時會提示：Vref 上限固定 700 mV,自動量程的動態範圍會縮小。
- 沒選 D13 時提示：提高 Vref 上限後最高可到 2000 mV(由設備實測 D13 確認)。

## Vref 卡片(NH Studio)

- 顯示 D13 的偵測狀態與目前生效的上限；上限欄位顯示操作者設定的值，D13 確認可用時色帶多一段「已確認」區間。
- 設定被 D13 上限擋下時顯示專用說明。

## 其他

- 需要韌體 v2.8.0。NH Studio headless 只更新版號。NH Pocket 2.19.0(versionCode 33)。搭配 Desktop v1.22.0。
