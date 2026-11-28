/*
 * 設定画面（別ウインドウ）と、ソース本体（plugin-main.c）のあいだの約束ごと
 */
#pragma once

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* settings-window.cpp が用意する */
void av_settings_window_init(void);                /* ツールメニューへの追加など（モジュール読み込み時） */
void av_settings_window_shutdown(void);            /* モジュールを外すとき */
void av_settings_window_open(const char *uuid);    /* 設定画面を開く（uuid のソースを選んだ状態で。NULL可） */

/* plugin-main.c が用意する */
const char *av_source_id(void);       /* このソースの種類ID */
/* プレビュー用の音の数値：*seq より新しい解析結果を全部、JSONの配列で返す（なければ NULL。呼んだ側が bfree）。
 * *seq は最新の番号に更新される */
char *av_copy_audio_json(void *data, uint64_t *seq);

#ifdef __cplusplus
}
#endif
