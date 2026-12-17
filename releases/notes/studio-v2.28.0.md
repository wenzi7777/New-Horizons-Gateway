# studio-v2.28.0

**NH IDE 的 App 原始碼統一為一個 `app.nhs`,編譯後仍是 `.nha`;`.nhs` / `.nha` 檔案有了自己的圖示。NH Pocket 不變,不附 APK。**

## NH IDE(NH Studio)

- 每個 App 只剩一個原始碼檔 `app.nhs`(語言不變,仍是同一套 TypeScript 子集)。readout / panel 改寫成 `export const readout = { … }` / `export const panel = { … }`,原本 `meta.json` 的欄位(多語名稱/簡介、license 等)併進 manifest。
- 開啟、另存、雙擊開啟只接受 `.nhs` 與 `.nha`;`.nhapp`、`app.ts`、readout / panel JSON 不再接受,先前連結到 `.nhapp` 的專案會解除連結(用「另存為 .nhs」重新連結)。
- 專案資料夾裡舊的 `app.ts` / `readout.json` / `panel.json` 載入時自動轉成 `app.nhs`,下次存檔就換成新檔。
- 匯出變成 `app.nhs`、`app.nha`、`README.md`;App Library 的原始碼改讀 `apps/<id>/app.nhs`。
- 內建 SDK 更新到 4.0。

## 檔案圖示

- `.nhs`:有折角的文件頁、大括號與 `.nhs` 標籤。
- `.nha`:封箱的套件盒,側面印著 NH Studio 的行星。
- 安裝新版後在 Finder / 檔案總管顯示。

搭配 New Horizons OS v2.11.1、NH Desktop v1.28.0。
