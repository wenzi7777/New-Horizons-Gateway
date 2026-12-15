# studio-v2.23.0

**NH Studio 錄製中顯示即時錄製時間。NH Pocket 不變(本來就有)，不附 APK。**

## 錄製計時(NH Studio)

- 即時畫面卡片的「REC」標籤改成顯示每秒更新的錄製時間(例如 `REC 1:23`,一小時以上 `h:mm:ss`);裝置總覽的錄製狀態也顯示為「錄製中 · 1:23」。
- 多台同時錄製時各自計時。剛開始錄製時，計時最多約 5 秒後出現(錄製清單刷新的間隔，與 NH Pocket 相同)。
- NH Studio headless 與兩個 App 共用的裝置引擎同步 NH Desktop:裝置資料新增 `recording_started_at_ms`,開始錄製的結果帶 `started_at_ms`(錄製檔內容不變)。

搭配 NH Desktop v1.25.0(視覺化卡片同樣加上錄製計時)。
