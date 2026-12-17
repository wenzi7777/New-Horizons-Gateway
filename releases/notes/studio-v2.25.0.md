# studio-v2.25.0

**刷入 NHOS:NH Studio 與 NH Pocket 可以直接透過 USB 給空白板子刷入 NHOS。NH Studio 與 NH Pocket 都有更新(附 APK)。**

## 刷入 NHOS(NH Studio:工具 → 刷入 NHOS;NH Pocket:設定 → 刷入 NHOS)

- 選 USB 埠、板型(v2.0.F / v1.5.F / v1.0.F / GCU v2.3.D / v2.2.C / v2.1)與版本(穩定版/測試版),按「開始」即可寫入 bootloader、分區表與韌體，寫完逐段 MD5 驗證後自動重開機。不需要 arduino-cli 或 esptool。
- 進下載模式：v1.5.F / v2.0.F 與 GCU 會自動切換;v1.0.F 需要全程按住 Action 鍵。自動切換失敗時，可打開「板子已在下載模式」再按 BOOT+RST 手動進入。
- USB 埠類型和所選板型不符時會提醒。可選「清除設定」(清空 Wi-Fi、校正等儲存設定)。
- 韌體從 GitHub 下載並以 sha256 驗證，下載過的版本會留在本機，沒有網路時也能再刷。
- 刷入期間暫停有線連線，完成後板子會自動以有線裝置出現。
- 需要 New Horizons OS v2.11.1 起的發布檔(帶出廠映像)。
- NH Pocket 的自動切換下載模式需要這個新版 APK;用 USB OTG 接手機。

## 其他

- 版本號帶 `-beta.N` 的測試版會換上帶 BETA 條的圖示(NH Studio、NH Pocket)。

搭配 New Horizons OS v2.11.1、NH Desktop v1.26.1。
