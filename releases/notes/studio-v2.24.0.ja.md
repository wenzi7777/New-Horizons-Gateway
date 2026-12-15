# studio-v2.24.0

**ファームウェア v2.11.0 のオートレンジ v2 と同フレーム読み直し(HDR)に対応。NH Studio と NH Studio headless を更新。NH Pocket は変更なし(v2.23.1 のまま、APK なし)。**

## デバイス設定(NH Studio)

- オートモードの Vref カードで制御ルール(v2 / 旧版 v2.10.1)と同フレーム読み直しの有無を選び、「適用」でデバイスに書き込めます。
- カードに現在のルール、使える段、早期ダウン・飽和ダウン・アップ・読み直しの回数を表示します。

## 記録(NH Studio、headless)

- パケット解析が range 拡張の `hdr`、`decision` と新しい `range_cells` に対応。CSV に `hdr_levels` と `cell_codes` の 2 列を追加し、Desktop の記録とバイト単位で一致します。

New Horizons OS v2.11.0、NH Desktop v1.26.0 と組み合わせてください。
