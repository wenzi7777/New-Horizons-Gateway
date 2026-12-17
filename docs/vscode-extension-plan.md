# NH IDE for VS Code（VS Code 擴充）計劃

狀態：草案（2026-12-15），尚未動工。

## Context
NH IDE 目前內建在 Desktop（瀏覽器）與 NH Studio（Electron）裡：寫 `app.nhs`、編譯、模擬、
在設備上執行並看主控台 / 變數 / 輸出。想讓習慣 VS Code 的人（以及用 Copilot / Claude、git、
多檔專案的人）不必離開編輯器就能做同樣的事。

調查結論：
- **SDK 可以原封不動使用。** `NHOS-App-Library/sdk` 是純 JS、零依賴，同一份檔案已經在
  Node（`sdk/bin/nhos.mjs`）和瀏覽器（Desktop / Studio 的 vendored 副本）跑。VS Code 擴充主機
  就是 Node，`compileSource` / `analyzeFlow` / `validatePackage` / `VmSimulator` /
  `linemap.mjs`（`sourcePosition`、`formatPc`）都能直接 import。
- **型別現成。** `sdk/types/nhos.d.ts` 本來就是給編輯器的。`.nhs` 的內容就是 TypeScript 子集，
  擴充把 `.nhs` 註冊成語言並交給內建 TypeScript 服務（或自帶 language server 載入 `nhos.d.ts`），
  就有自動完成與 hover。
- **設備端不用改。** Desktop 的 NH IDE 只用伺服器既有的路徑：
  - 指令：瀏覽器 WebSocket 的 `{type:"command", device_uid, payload}`（`wsClient.sendDeviceCommand`），
    或 REST `/device-command`；安裝走 `file_write_begin/chunk/finish`（`deviceFileTransfer.ts`）。
  - App 事件：`subscribeVisualization` 收串流上的 `app_events`，再用 `app_events {since_seq}`
    補缺口（`ideDevice.ts` 的 `AppEventLog`）。
  - 變數 / 輸出：`app_list {outputs}`、`app_view` 輪詢（`useAppViewPoll.ts`）。
- **認證**：`auth.request_user()` 先看 cookie，再接受 `nhapp_` 開頭的 app token（header 或 query），
  REST 與瀏覽器 WebSocket（`ws.py`）都走它。app token 由 `POST /api/app-tokens/login` 發，
  但 `APP_CLIENT_TYPES = ("studio", "pocket")`，擴充需要新增一種。
  `/stream/ws` 只收 `/api/token` 簽的 token，擴充不需要用它。

## 不做的事（沿用 2026-12-07 NH IDE 的決定）
- 不直接對設備發 UDP（等於無認證的控制埠）、不走 USB、不讓 Studio 開本機 API 或任何新的網路埠、
  不另外發 CLI。**擴充只經過 Desktop 伺服器碰設備。**
- 不做設定、錄製、校正、Relays 等管理功能；那些留在 Desktop / Studio / Pocket，
  擴充不納入「三端 UI 同步」規則。
- 第一版不做真機中斷點 / 單步（韌體 VM 沒有這能力）。

## 架構
```
VS Code
├ 擴充主機（Node）
│  ├ SDK（compile / validate / VmSimulator / linemap）── 直接 import
│  ├ Language：nhos.d.ts → tsconfig；analyzeFlow → DiagnosticCollection
│  ├ ServerClient：app token（SecretStorage）+ REST + WebSocket（ws.py）
│  └ DeviceSession：安裝、啟停、事件合併（AppEventLog）、fault → 行號
├ Webview：模擬器 / 設備輸出（OLED、LED、燈條；React + ui-tokens）
└ 側欄 TreeView：設備、變數；Output Channel：主控台
                     │ HTTPS / WSS（Bearer nhapp_…）
                     ▼
              Desktop 伺服器 ──► relay ──► 設備（需開「開發人員選項」）
```

### 程式放哪裡
`New-Horizons-Studio/ts/apps/vscode`（npm workspace 的一員）：
- 能直接用 `packages/ui-tokens`（顏色、三語字串）和 Studio 的 `IndicatorViews` /
  `EmulatorPanel` 做法，React 跟著根目錄的 19.3.0 overrides。
- 純邏輯（`ideDevice.ts` 的 `deviceTargetState`、`faultLocation`、`mergeEvents`）先從 Studio
  搬到 `packages/host`（或新的 `packages/ide`），Studio 和擴充共用，不要再複製一份。
- SDK 跟 Studio 用同一份 vendored 副本（`apps/studio/src/renderer/areas/apps/sdk`，由 `sync.mjs`
  從 App Library 同步）；擴充 build 時用 esbuild 打包，不另開第三份副本。若之後抽成
  `packages/sdk`，Studio 與擴充一起改指過去。

## 功能

### 第一階段：離線（不需要伺服器）
1. **專案**
   - 指令 `NH IDE: New App`：從 `examples`（flow / readout / panel，都是 `app.nhs`）建資料夾；
     型別由擴充內附的 `nhos.d.ts` 提供，原始碼裡不寫 `/// <reference>`。
   - 偵測 workspace 裡的 `*.nhs` 才啟用（`activationEvents: onLanguage:nhs`）。
2. **語言**
   - 打字（debounce）/ 存檔時跑 `analyzeFlow(source, { cellCount })`，diagnostics 的 line/col 進
     Problems。
   - 狀態列：cells、bytecode 大小 / 預算；點開顯示 `analysis.report`。
   - `cellCount` 預設取最近選的設備，否則用設定 `nhIde.cells`。
3. **建置**
   - `NH IDE: Build`：產生 `.nha`（canonical JSON），跑 `validatePackage`；列出需要授權的
     `DANGEROUS_CAPABILITIES`。
4. **模擬器（Webview）**
   - 選一個錄製的 `.data.csv`（`parseSamplesCsv`，rows/cols 從 `.meta.json` 或手填）。
   - 播放 / 暫停 / 逐幀 / 跳到 frame；顯示虛擬 OLED、狀態 LED、燈條、節點值、事件列表。
   - 有同名 `.events.csv` 時可開「比對」（`simulate --compare` 的邏輯）。
   - `log` / `fault` 事件也寫進主控台；fault 用 `formatPc` 標出 `app.nhs:行:欄`，可點擊跳轉。

### 第二階段：真機
5. **伺服器與登入**
   - 設定 `nhIde.server`：production（預設，`https://isensing-s1.u-aizu.ac.jp/newhorizons`）/
     local（`http://127.0.0.1:5051/newhorizons`）/ 自訂。
   - `NH IDE: Sign In`：帳密只送 `POST /api/app-tokens/login`，回來的 token 存 SecretStorage；
     帳密不存（和 Studio 不同：不在每次啟動自動重登，token 到期再請使用者登入）。
   - 每個安裝一個 id `ide-<8 hex>`（存 globalState），重新登入取代舊 token。
6. **設備清單（TreeView）**
   - 列伺服器看得到的設備，用 `deviceTargetState` 標示：可用 / 離線 / 韌體太舊（< build 的
     `min_os` 或沒有 `dev_mode`）/ 開發人員選項未開。不能用的灰掉並說明原因。
7. **在設備上執行**
   - `NH IDE: Run on Device`：Build → 有危險 capability 時跳確認 → `file_write_*` 安裝（進度條）
     → 啟動。另有 Stop / Uninstall。
   - 比對 sha256，內容沒變就不重新上傳。
8. **主控台與錯誤**
   - WebSocket 訂閱該設備（`subscribeVisualization` 同一訊息），取 `app_events`；斷線或 seq 缺口時
     用 `app_events {since_seq}` 補（直接沿用 `AppEventLog` 的合併規則，設備重開 seq 倒退就重來）。
   - `log` → Output Channel；`fault` → Output + Problems（pc → 行號，用本次 build 的
     `debug.lines`；設備上的版本和目前原始碼不同時標註「原始碼已變更」）。
9. **變數 / 輸出**
   - 變數 TreeView：`app_list {outputs}`，依 `useAdaptivePoll` 的節奏輪詢（面板看不到時停）。
   - 輸出 Webview：`app_view`（OLED / LED / 燈條），與模擬器共用元件。

### 第三階段（可選）
10. **Debug Adapter（F5）**：`launch` 設定 `target: "simulator" | "device"`。
    - simulator：VmSimulator 在擴充主機內跑，可做中斷點（pc ↔ 行號對照）、單步、變數。
    - device：只做「安裝 + 啟動 + 主控台 + 停止」，沒有中斷點。
11. 編輯器內參考文件：`docs/authoring.md` 做成 hover / 指令面板裡的說明頁。

## 伺服器（Desktop）要改的地方
- `auth.py`：`APP_CLIENT_TYPES` 加 `"ide"`；`relay_id` 存 `ide-<hex>`（欄位名稱沿用）。
  ide token 不是 relay：`gateway_ws.py` 收到 client_type `ide` 的 hello 一律拒絕。
- 權限：ide token 的 role 跟著帳號（和 Studio 相同，不會高於帳號）。指令 API 若已依 role
  限制就不必另改；需確認 `user` 角色能否安裝 app（和 Desktop 的 IDE 一致即可）。
- Relays 頁不顯示 ide（它不是 relay）；「已登入的 App」清單若有，顯示為 NH IDE (VS Code)。
- 測試：`tests/` 加 ide token 登入、撤銷、ws 認證、gateway_ws 拒絕 ide 的案例。

## 版本與相容
- 擴充內附的 SDK 版本決定它能編出的 bytecode；設備用 `min_os` 擋（沿用 `deviceTargetState`）。
- 伺服器不支援 `ide` 時（舊版 Desktop）登入會回 client_type 錯誤 → 擴充顯示「伺服器版本太舊，
  需要 Desktop vX.Y.Z 以上」。
- 版本號獨立：`vscode-vX.Y.Z`；beta 用 VS Code 的 pre-release 機制對應 stable / beta 通道。

## 發布
- 先在 GitHub Releases 附 `.vsix`（tag `vscode-vX.Y.Z`，由新的 workflow 用 `vsce package` 打包）。
- 是否上 VS Code Marketplace / Open VSX 待定（需要發行者帳號；Open VSX 也能讓 Cursor 等使用）。

## 測試
- vitest：Language（diagnostics 轉換）、DeviceSession（事件合併、fault 對應）、ServerClient
  （mock fetch / ws）；共用邏輯搬到 packages 後，Studio 原有測試一併搬過去。
- `@vscode/test-electron` 只做冒煙測試（擴充能啟動、指令有註冊）。
- 真機：v2.0.F 開開發人員選項，跑 production 與 local 兩種伺服器。

## 工作順序
1. 共用邏輯從 Studio 搬進 packages（`ideDevice.ts` 等），Studio 測試照舊通過。
2. `apps/vscode` 骨架 + 第一階段 1–3（語言、建置）。
3. 第一階段 4（模擬器 Webview）。
4. Desktop：`ide` client_type + 測試（發 Desktop 新版）。
5. 第二階段 5–9。
6. 發布流程（workflow、release notes 三語）。
7. 第三階段視需要。

## 待決定
- 是否上 Marketplace / Open VSX。
- 擴充顯示名稱（暫定「NH IDE」）與 publisher id。
- 是否把 SDK 抽成 `packages/sdk`（影響 Studio 的 `sync.mjs` 與 Desktop 的 `sync_app_sdk.sh`）。
