# Sound Visualizer

配信中に流しているBGMやマイクの音に合わせて動く、OBS Studio 用のオーディオビジュアライザーです。
OBS Studio 用の非公式プラグインです。

An audio visualizer plugin for OBS Studio that reacts to the music (or microphone) in your stream.
This is an unofficial plugin for OBS Studio.

**[ブラウザで試す（デモ）](https://oltostudio.jp/demo-sound-visualizer/)** ・ **[ダウンロード（BOOTH）](https://olto-kamogawa.booth.pm/items/9239565)**

## 2.0 になりました

- 種類に「レベルメーター」と「オシロスコープ」が加わりました
- スタイルに「グリッチ」「スター」「ストローク」が加わりました
- 組み合わせは15通りから63通りになり、細かな選択肢まで合わせると2,000通り以上の見た目が作れます
- GPUで描くようになり、光がきれいになりました
- 設定画面を新しくしました。各項目に「？」の説明がつきます
- お気に入りの設定を保存できます

## 特長

- **3つの種類**
  - スペクトラム：音の高さごとの大きさを見せます。6スタイル（ネオン／ポップ／クール／グリッチ／スター／ストローク）× 5つの形（バー／オービット／ドットメーター／フレーム／ウェーブ）
  - レベルメーター：音の大きさだけを見せます。3スタイル（ネオン／ポップ／クール）× 5つの形（メーター／バー／フレーム／トレイル／アイコン）
  - オシロスコープ：音の波の形を線で描きます。3スタイル（ネオン／ポップ／クール）× 6つの形（ライン／円形／リサージュ／ドット／山並み／3本）
- **2,000通り以上の見た目**：バーの形や本数・太さ、ピークの表示、ネオンの縁、配色（1色・グラデーション・交互）などを細かく選べます
- **GPUで描く、きれいな光**：PCへの負担をおさえたいときは、描画品質を「軽量」にできます
- **使いやすい設定画面**：OBSに置いたビジュアライザーを一覧で切り替えながら、本物の音で動くプレビューを見て調整できます
- **お気に入りの設定**：名前をつけて保存したり、ファイルに書き出して別のPCで使ったりできます
- **立ち絵・アイコンと一体化**：オービットやアイコンの中央に好きな画像を入れられます
- **曲の展開に反応（ベータ版）**：サビなどの盛り上がりを判定して、動きを大きくしたり光の帯を走らせたりします

## 動作環境

- Windows 10 / 11（64bit）
- OBS Studio 33 以降（32 以前での動作は保証できません）

## インストール

1. OBS Studio を終了します
2. [BOOTH](https://olto-kamogawa.booth.pm/items/9239565) からZIPをダウンロードして展開し、中の `sound-visualizer` フォルダを `C:\ProgramData\obs-studio\plugins` に入れます
3. OBS Studio を起動し、ソースの「＋」から「Sound Visualizer」を追加します

詳しい使い方は、ZIPに同梱しているマニュアル（PDF）をご覧ください。

### 1.x から更新するとき

2.0 からファイルの置き方が変わりました。上書きではなく、古い `sound-visualizer` フォルダを削除してから、新しいフォルダを入れてください。今までの設定はそのまま引き継がれます。

無料期間（〜2026/12/6）に入手した方は、[無料の更新パッチ（BOOTH）](https://olto-kamogawa.booth.pm/items/9332045)でお手元の 1.1.0 を 2.0 にできます。

## 安全面について

- 描画には、OBS内蔵のブラウザ部品を使っています。表示するのはプラグインに同梱したページだけで、外部のサイトは開きません
- 内部のページの権限は「OBSへのアクセスなし」に固定しています
- 設定画面からプラグインに送れるのは、決まった設定項目だけです（値の種類と範囲をプラグイン側で検査します）
- obs-websocket は使いません

## お問い合わせ

不具合・ご質問は、[BOOTHの商品ページ](https://olto-kamogawa.booth.pm/items/9239565)の「ショップに問い合わせる」からご連絡ください。

## ソースからビルドする

[OBS Plugin Template](https://github.com/obsproject/obs-plugintemplate) をもとにしています。Visual Studio と CMake を用意して、次を実行します。

```
cmake --preset windows-x64
cmake --build --preset windows-x64
cmake --install build_x64 --config RelWithDebInfo --prefix "C:\ProgramData\obs-studio\plugins"
```

## Code signing policy（コード署名について）

Windows 用の `sound-visualizer.dll` は、[SignPath.io](https://about.signpath.io/) が提供し、[SignPath Foundation](https://signpath.org/) が証明書を発行する無料のコード署名で署名する準備を進めています。2.0.0 は署名なしで配布しています。

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) (in preparation; version 2.0.0 is unsigned).

- 署名するのは、このリポジトリのソースから GitHub Actions でビルドしたものだけです / Only binaries built from this repository by GitHub Actions are signed
- チームの役割 / Team roles
  - Committers and reviewers: [olto-kamogawa](https://github.com/olto-kamogawa)
  - Approvers: [olto-kamogawa](https://github.com/olto-kamogawa)
- プライバシー / Privacy policy：このプログラムは、利用者が明示的に求めた場合を除き、ほかのネットワーク上のシステムに情報を送りません。This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

## ライセンス

- プラグイン本体：GNU General Public License v2 以降（[LICENSE](LICENSE)）
- `src/browser-panel.hpp`：[obs-browser](https://github.com/obsproject/obs-browser)（GPLv2）のファイルを同梱しています
- フォント：[Zen Kaku Gothic New](https://github.com/googlefonts/zen-kakugothic)（SIL Open Font License 1.1。`data/web/fonts/OFL.txt`）、[IBM Plex Mono](https://github.com/IBM/plex)（SIL Open Font License 1.1。`data/web/fonts/IBMPlexMono-OFL.txt`）

© 2026 OLTO KAMOGAWA
