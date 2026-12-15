# studio-v2.24.0

**搭配韌體 v2.11.0 的自動量程 v2 與同幀重讀(HDR)。NH Studio 與 NH Studio headless 有更新;NH Pocket 不變(維持 v2.23.1,不附 APK)。**

## 設備設定(NH Studio)

- Vref 卡片在自動模式下可選擇控制規則(v2 / 舊版 v2.10.1)與同幀重讀開或關，按「套用」寫入裝置。
- 卡片顯示目前規則、可用檔位，以及提早降檔、削頂降檔、回升與重讀的次數。

## 錄製(NH Studio、headless)

- 封包解析支援 range 擴充欄位的 `hdr`、`decision` 與新的 `range_cells`;CSV 新增 `hdr_levels` 與 `cell_codes` 兩欄，與 Desktop 的錄製逐位元組相同。

搭配 New Horizons OS v2.11.0、NH Desktop v1.26.0。
