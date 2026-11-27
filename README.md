# Sound Visualizer

配信中に流しているBGMやマイクの音に合わせて動く、OBS Studio 用のオーディオビジュアライザーです。
OBS Studio 用の非公式プラグインです。

An audio visualizer plugin for OBS Studio that reacts to the music (or microphone) in your stream.
This is an unofficial plugin for OBS Studio.

**[ブラウザで試す（デモ）](https://olto-kamogawa.github.io/sound-visualizer/)** ・ **[ダウンロード（Releases）](https://github.com/olto-kamogawa/sound-visualizer/releases/latest)**

## 特長

- **曲の展開に反応**：Aメロ・盛り上がり・サビ・間奏を自動で判定し、サビで大きく・明るく動きます
- **スタイル × 形**：ネオン／ポップ／クールの3スタイルと、バー／オービット／ドットメーター／フレーム／ウェーブの5つの形
- **立ち絵・アイコンと一体化**：オービットの中央に好きな画像を入れられます
- **使いやすい設定画面**：本物の音で動くプレビューを見ながら、OBSの中の設定画面で調整できます
- **目にやさしく**：キックやサビの入りで光る・弾む動きを止める「点滅をおさえる」設定つき

## 動作環境

- Windows 10 / 11（64bit）
- OBS Studio 31 以降

## インストール

1. OBS Studio を終了します
2. [Releases](https://github.com/olto-kamogawa/sound-visualizer/releases/latest) からZIPをダウンロードして展開し、中の `sound-visualizer` フォルダを `C:\ProgramData\obs-studio\plugins` に入れます
3. OBS Studio を起動し、ソースの「＋」から「Sound Visualizer」を追加します

詳しい使い方は、ZIPに同梱しているマニュアルをご覧ください。

## 安全面について

- 描画には、OBS内蔵のブラウザ部品を使っています。表示するのはプラグインに同梱したページだけで、外部のサイトは開きません
- 内部のページの権限は「OBSへのアクセスなし」に固定しています
- 設定画面からプラグインに送れるのは、決まった設定項目だけです（値の種類と範囲をプラグイン側で検査します）
- obs-websocket は使いません

## ソースからビルドする

[OBS Plugin Template](https://github.com/obsproject/obs-plugintemplate) をもとにしています。Visual Studio と CMake を用意して、次を実行します。

```
cmake --preset windows-x64
cmake --build --preset windows-x64
cmake --install build_x64 --config RelWithDebInfo --prefix "C:\ProgramData\obs-studio\plugins"
```

## ライセンス

- プラグイン本体：GNU General Public License v2 以降（[LICENSE](LICENSE)）
- `src/browser-panel.hpp`：[obs-browser](https://github.com/obsproject/obs-browser)（GPLv2）のファイルを同梱しています
- フォント：[Zen Kaku Gothic New](https://github.com/googlefonts/zen-kakugothic)（SIL Open Font License 1.1。`data/web/fonts/OFL.txt`）

© 2026 OLTO KAMOGAWA
