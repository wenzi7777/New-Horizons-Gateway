# studio-v2.26.0

**雙擊打開 App 原始碼:新的 `.nhapp` 檔案雙擊就在 NH IDE 打開,`.nha` 套件雙擊直接安裝到裝置;插圖介面的選項改成大卡片。NH Studio 與 NH Pocket 都有更新(附 APK)。**

## `.nhapp`:一個檔案就是一個 App 的原始碼(NH Studio)

- `.nhapp` 的內容就是 app.ts 的程式碼,或 readout / panel 的 JSON。安裝新版 NH Studio 後,雙擊 `.nhapp`(或「打開方式 → NH Studio」)會在 NH IDE 開成一個專案。
- 從 `.nhapp` 打開的專案會連結到那個檔案:在 NH IDE 裡的每次編輯都會自動寫回去。同一個檔再打開一次會切到原本的專案;檔案在外面被改過時以檔案內容為準。
- NH IDE 編輯器上方新增「另存為 .nhapp」,可以把現有專案存成 `.nhapp` 並連結。「開啟檔案」也能選 `.nhapp`。
- SDK 命令列(`nhos.mjs compile/simulate`,SDK 3.2)也接受 `.nhapp`,編出來的套件與 app.ts 完全相同。

## 雙擊 `.nha` 安裝 App(NH Studio)

- 雙擊 App 套件 `.nha` 會打開 App Library 的安裝對話框,經過與「匯入套件」相同的驗證後即可安裝到裝置。

## 插圖介面:選項改成大卡片(NH Studio、NH Pocket)

- 選中的選項改成整張填滿強調色,不再顯示勾號;選項多時卡片自動換行。
- NH Studio 的插圖介面中,語言、裝置的 LED 亮度/預設/顏色、OLED 模式/頁面/旋轉、中值濾波、充電檔位、電池容量、首次設定精靈、刷入 NHOS 的板型與埠等,都從下拉選單改成卡片。經典介面維持原本的下拉選單。

搭配 New Horizons OS v2.11.1、NH Desktop v1.27.0。
