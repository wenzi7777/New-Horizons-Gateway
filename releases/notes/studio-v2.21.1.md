# studio-v2.21.1

**NH Studio 提示安裝 USB 驅動;請搭配韌體 v2.10.1(修正有線連線自己斷開)。**

## USB 驅動(NH Studio)

- TIA-CTL v1.0.F 與 GCU LTS 板子經 Silicon Labs CP210x 晶片接 USB,Windows 沒有內建它的驅動：插上後裝置管理員顯示在「其他裝置」、沒有 COM 埠，有線連線看不到板子。
- Windows 上插著沒有驅動的 CP210x 時，會跳出提示，列出使用這顆晶片的板子，並可打開 Silicon Labs 的下載頁(依授權條款,NH Studio 不內附驅動)。
- 設定 → 裝置新增「USB 驅動」:顯示是否已安裝;未安裝時列出無法以 USB 連接的板子(Wi-Fi 仍可用),附下載頁與安裝步驟。macOS 與 Linux 已內建，顯示為不需要安裝。
- Linux:帳號不在 `dialout`(Arch 為 `uucp`)群組時打不開 USB 序列埠，設定頁會顯示要執行的指令。
- v1.5.F / v2.0.F 走原生 USB,各系統都不需要驅動。NH Pocket(Android)不需要驅動，第一次插上時允許 USB 權限即可。

## 相容性

- 韌體 v2.10.0 的有線連線在 v1.0.F 與 GCU 板上會反覆斷開，請更新到 v2.10.1。
