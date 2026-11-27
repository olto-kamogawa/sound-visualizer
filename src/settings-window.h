/*
 * 設定画面（別ウインドウ）と、ソース本体（plugin-main.c）のあいだの約束ごと
 */
#pragma once

#ifdef __cplusplus
extern "C" {
#endif

/* settings-window.cpp が用意する */
void av_settings_window_init(void);                /* ツールメニューへの追加など（モジュール読み込み時） */
void av_settings_window_shutdown(void);            /* モジュールを外すとき */
void av_settings_window_open(const char *uuid);    /* 設定画面を開く（uuid のソースを選んだ状態で。NULL可） */

/* plugin-main.c が用意する */
const char *av_source_id(void);       /* このソースの種類ID */
char *av_copy_audio_json(void *data); /* プレビュー用の音の数値（JSON。呼んだ側が bfree） */

#ifdef __cplusplus
}
#endif
