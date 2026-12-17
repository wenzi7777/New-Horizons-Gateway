# studio-v2.28.0

**NH IDE のアプリのソースは `app.nhs` ひとつになり、コンパイル結果は引き続き `.nha` です。`.nhs` / `.nha` ファイルに専用のアイコンが付きました。NH Pocket は変更なし、APK はありません。**

## NH IDE(NH Studio)

- アプリのソースファイルは `app.nhs` ひとつだけです(言語は従来と同じ TypeScript のサブセット)。readout / panel は `export const readout = { … }` / `export const panel = { … }` と書き、`meta.json` の項目(多言語の名前・概要、license など)は manifest に移りました。
- 開く・名前を付けて保存・ダブルクリックで開くは `.nhs` と `.nha` のみ受け付けます。`.nhapp`、`app.ts`、readout / panel の JSON は受け付けず、`.nhapp` にリンクしていたプロジェクトはリンクが外れます(「.nhs として保存」で再リンク)。
- プロジェクトフォルダの古い `app.ts` / `readout.json` / `panel.json` は読み込み時に `app.nhs` へ変換され、次の保存で置き換わります。
- 書き出しは `app.nhs`、`app.nha`、`README.md` になりました。App Library のソースは `apps/<id>/app.nhs` から読みます。
- 内蔵 SDK を 4.0 に更新しました。

## ファイルアイコン

- `.nhs`:角を折ったページに波かっこと `.nhs` のラベル。
- `.nha`:テープで封をしたパッケージの箱。側面に NH Studio の惑星。
- このバージョンをインストールすると Finder / エクスプローラーに表示されます。

Companion releases: New Horizons OS v2.11.1, NH Desktop v1.28.0.
