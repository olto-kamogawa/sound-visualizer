/*
 * 設定項目の一覧（data/web/schema.js）を読む
 *
 * schema.js が設定項目の唯一の定義。プラグイン本体（初期値・描画ページへ渡す設定）と
 * 設定画面とのやり取り（受け付ける項目・型・範囲の検査）は、ここで読んだ一覧を使う。
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

enum av_type {
	AV_ID,     /* 名前（スタイル・形） */
	AV_ENUM,   /* 決まった値のどれか */
	AV_NUMBER, /* 小数 */
	AV_INT,    /* 整数 */
	AV_BOOL,   /* オン・オフ */
	AV_COLOR,  /* "#rrggbb"（OBSには 0xAABBGGRR の整数で保存） */
	AV_IMAGE,  /* 画像ファイルの場所 */
	AV_SOURCE, /* 音声ソースの名前 */
};

struct av_key {
	char *key;
	enum av_type type;
	double min, max;  /* number / int */
	char **values;    /* enum */
	size_t nvalues;
	bool page;        /* 描画ページに渡すか */
	bool optional;    /* color：まだ決まっていない（空）ことがある */
	char *def_str;    /* id / enum / image / source / color の初期値 */
	double def_num;   /* number / int の初期値 */
	bool def_bool;    /* bool の初期値 */
};

bool av_schema_load(void); /* 読めなければ false（ログに残す） */
void av_schema_free(void);
size_t av_schema_count(void);
const struct av_key *av_schema_at(size_t i);

/* "#rrggbb" → OBSの色（0xAABBGGRR）。形が違えば false */
bool av_parse_hex_color(const char *s, long long *out);
/* OBSの色 → "#rrggbb"（out は8バイト以上） */
void av_color_hex(long long c, char *out);

#ifdef __cplusplus
}
#endif
