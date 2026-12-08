# 設定画面（data/web/panel.html）から、ブラウザ版デモ（docs/）や開発用ページを作る
#
#   cmake -DSRC=<data/web> -DOUT=<出力フォルダ> -DMODE=demo|dev -DVERSION=1.1.0
#         [-DOUTNAME=index.html] [-DDOWNLOAD_URL=...] [-DADDONS=hanabi.js] -P tools/make-demo.cmake
#
# ・ページの中身は panel.html と同じ。モード（data-mode）とバージョン、タイトルだけを書き換える
#   （デモサイトは、読み込むファイルに「中身ごとに変わる印」も付ける）
# ・描画のJS（下の SV_JS）と img を一緒にコピーする。fonts は Zen Kaku Gothic New をコピーしない
#   （デモサイトは軽い woff、開発用は ttf を、それぞれのフォルダに置いてある）。
#   等幅の IBM Plex Mono は手を加えずに使う決まりなので、ttf をそのままコピーする（2.0）
# ・ADDONS：engine.js の次に読み込む追加のスクリプト（開発用の新しいスタイルなど。出力フォルダに置いておく）
cmake_minimum_required(VERSION 3.20)

foreach(v SRC OUT MODE VERSION)
  if(NOT DEFINED ${v})
    message(FATAL_ERROR "make-demo: ${v} を指定してください")
  endif()
endforeach()
if(NOT DEFINED OUTNAME)
  set(OUTNAME "index.html")
endif()

# 設定画面と描画ページが読み込むJS（2.0：スタイルごとのファイルが増えた）
set(SV_JS schema.js engine.js gl.js glitch_seiza.js ippitsu.js realaudio.js osc.js level.js palette.js)

file(READ "${SRC}/panel.html" H)
string(REPLACE "data-mode=\"obs\"" "data-mode=\"${MODE}\"" H "${H}")
string(REPLACE "data-version=\"\"" "data-version=\"${VERSION}\"" H "${H}")

if(MODE STREQUAL "demo")
  string(REPLACE "<title>Sound Visualizer の設定</title>"
    "<title>Sound Visualizer ブラウザ版デモ</title>\n<meta name=\"description\" content=\"OBS Studio 用オーディオビジュアライザー Sound Visualizer を、ブラウザでそのまま試せるデモです。\">"
    H "${H}")
  # デモサイトのフォントは、使う文字だけにした軽い woff（docs/fonts に置いてある）
  # 置き換えるのは Zen Kaku Gothic New だけ（IBM Plex Mono は ttf のまま）
  string(REGEX REPLACE "(ZenKakuGothicNew-[A-Za-z]+)\\.ttf\"\\) format\\(\"truetype\"\\)" "\\1.woff\") format(\"woff\")" H "${H}")
  if(DEFINED DOWNLOAD_URL)
    string(REPLACE "href=\"#download\"" "href=\"${DOWNLOAD_URL}\"" H "${H}")
  endif()
elseif(MODE STREQUAL "dev")
  string(REPLACE "<title>Sound Visualizer の設定</title>" "<title>Sound Visualizer 開発用プロトタイプ</title>" H "${H}")
endif()

foreach(a IN LISTS ADDONS)
  string(REPLACE "<script src=\"engine.js\"></script>" "<script src=\"engine.js\"></script>\n<script src=\"${a}\"></script>" H "${H}")
endforeach()

# デモサイト：読み込むファイルの後ろに「中身ごとに変わる印」（?v=…）を付ける。
# 中身が変わると印も変わるので、見に来た人のブラウザに古いファイルが残っていても、新しいほうを読み込む
if(MODE STREQUAL "demo")
  foreach(f IN LISTS SV_JS)
    file(MD5 "${SRC}/${f}" sum)
    string(SUBSTRING "${sum}" 0 8 sum)
    string(REPLACE "<script src=\"${f}\"></script>" "<script src=\"${f}?v=${sum}\"></script>" H "${H}")
  endforeach()
  file(MD5 "${SRC}/img/logo.png" sum)
  string(SUBSTRING "${sum}" 0 8 sum)
  string(REPLACE "src=\"img/logo.png\"" "src=\"img/logo.png?v=${sum}\"" H "${H}")
endif()

file(MAKE_DIRECTORY "${OUT}")
# 中身が同じなら書き込まない（git に余計な変更を出さない）
set(old "")
if(EXISTS "${OUT}/${OUTNAME}")
  file(READ "${OUT}/${OUTNAME}" old)
endif()
if(NOT old STREQUAL H)
  file(WRITE "${OUT}/${OUTNAME}" "${H}")
  message(STATUS "make-demo: ${OUT}/${OUTNAME} を更新しました（${MODE}）")
endif()
foreach(f IN LISTS SV_JS)
  configure_file("${SRC}/${f}" "${OUT}/${f}" COPYONLY)
endforeach()
file(MAKE_DIRECTORY "${OUT}/fonts")
foreach(f IBMPlexMono-Regular.ttf IBMPlexMono-Medium.ttf IBMPlexMono-SemiBold.ttf IBMPlexMono-OFL.txt)
  configure_file("${SRC}/fonts/${f}" "${OUT}/fonts/${f}" COPYONLY)
endforeach()
file(MAKE_DIRECTORY "${OUT}/img")
configure_file("${SRC}/img/logo.png" "${OUT}/img/logo.png" COPYONLY)
