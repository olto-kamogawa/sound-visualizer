/* 設定項目の一覧（data/web/schema.js）を読む。説明は schema.h を参照 */
#include <obs-module.h>
#include <util/platform.h>
#include <util/dstr.h>
#include <util/bmem.h>
#include <stdio.h>
#include <string.h>
#include "schema.h"

static struct av_key *g_keys = NULL;
static size_t g_count = 0;

static enum av_type parse_type(const char *t, bool *ok)
{
	static const struct {
		const char *name;
		enum av_type type;
	} T[] = {{"id", AV_ID},     {"enum", AV_ENUM},   {"number", AV_NUMBER}, {"int", AV_INT},
		 {"bool", AV_BOOL}, {"color", AV_COLOR}, {"image", AV_IMAGE},   {"source", AV_SOURCE}};
	for (size_t i = 0; i < sizeof(T) / sizeof(T[0]); i++)
		if (t && strcmp(t, T[i].name) == 0) {
			*ok = true;
			return T[i].type;
		}
	*ok = false;
	return AV_ID;
}

bool av_parse_hex_color(const char *s, long long *out)
{
	if (!s || strlen(s) != 7 || s[0] != '#')
		return false;
	unsigned int r, g, b;
	char tail;
	if (sscanf(s + 1, "%2x%2x%2x%c", &r, &g, &b, &tail) != 3)
		return false;
	for (int i = 1; i < 7; i++) {
		char c = s[i];
		if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')))
			return false;
	}
	*out = (long long)(0xFF000000u | (b << 16) | (g << 8) | r);
	return true;
}

void av_color_hex(long long c, char *out)
{
	uint32_t v = (uint32_t)c;
	snprintf(out, 8, "#%02x%02x%02x", v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff);
}

bool av_schema_load(void)
{
	av_schema_free();
	char *path = obs_module_file("web/schema.js");
	char *text = path ? os_quick_read_utf8_file(path) : NULL;
	bfree(path);
	if (!text) {
		blog(LOG_ERROR, "[sound-visualizer] web/schema.js が読めません");
		return false;
	}
	/* BEGIN〜END のあいだの JSON（配列）だけを取り出して読む */
	const char *b = strstr(text, "/*SCHEMA-BEGIN*/");
	const char *e = b ? strstr(b, "/*SCHEMA-END*/") : NULL;
	if (!b || !e) {
		blog(LOG_ERROR, "[sound-visualizer] schema.js の形が正しくありません");
		bfree(text);
		return false;
	}
	b += strlen("/*SCHEMA-BEGIN*/");
	struct dstr js = {0};
	dstr_copy(&js, "{\"items\":");
	dstr_ncat(&js, b, (size_t)(e - b));
	dstr_cat(&js, "}");
	bfree(text);

	obs_data_t *root = obs_data_create_from_json(js.array);
	dstr_free(&js);
	obs_data_array_t *arr = root ? obs_data_get_array(root, "items") : NULL;
	size_t n = arr ? obs_data_array_count(arr) : 0;
	if (!n) {
		blog(LOG_ERROR, "[sound-visualizer] schema.js の設定項目が読めません");
		obs_data_array_release(arr);
		obs_data_release(root);
		return false;
	}

	g_keys = bzalloc(sizeof(struct av_key) * n);
	size_t m = 0;
	for (size_t i = 0; i < n; i++) {
		obs_data_t *it = obs_data_array_item(arr, i);
		const char *key = obs_data_get_string(it, "key");
		bool ok = false;
		enum av_type type = parse_type(obs_data_get_string(it, "type"), &ok);
		if (!ok || !key || !*key) {
			blog(LOG_WARNING, "[sound-visualizer] schema.js：読めない項目をとばしました（%s）", key ? key : "?");
			obs_data_release(it);
			continue;
		}
		struct av_key *k = &g_keys[m++];
		k->key = bstrdup(key);
		k->type = type;
		k->min = obs_data_get_double(it, "min");
		k->max = obs_data_get_double(it, "max");
		k->page = !obs_data_has_user_value(it, "page") || obs_data_get_bool(it, "page");
		k->optional = obs_data_get_bool(it, "optional");
		if (type == AV_NUMBER || type == AV_INT)
			k->def_num = obs_data_get_double(it, "default");
		else if (type == AV_BOOL)
			k->def_bool = obs_data_get_bool(it, "default");
		else
			k->def_str = bstrdup(obs_data_get_string(it, "default"));
		if (type == AV_ENUM) {
			/* "grad|alt|solid" のように | で区切る（先頭が空なら空も選べる） */
			const char *vs = obs_data_get_string(it, "values");
			char **parts = strlist_split(vs ? vs : "", '|', true);
			size_t c = 0;
			while (parts && parts[c])
				c++;
			k->nvalues = c;
			k->values = bzalloc(sizeof(char *) * (c + 1));
			for (size_t j = 0; j < c; j++)
				k->values[j] = bstrdup(parts[j]);
			strlist_free(parts);
		}
		obs_data_release(it);
	}
	g_count = m;
	obs_data_array_release(arr);
	obs_data_release(root);
	blog(LOG_INFO, "[sound-visualizer] 設定項目 %zu 個を読み込みました", g_count);
	return g_count > 0;
}

void av_schema_free(void)
{
	for (size_t i = 0; i < g_count; i++) {
		bfree(g_keys[i].key);
		bfree(g_keys[i].def_str);
		for (size_t j = 0; j < g_keys[i].nvalues; j++)
			bfree(g_keys[i].values[j]);
		bfree(g_keys[i].values);
	}
	bfree(g_keys);
	g_keys = NULL;
	g_count = 0;
}

size_t av_schema_count(void)
{
	return g_count;
}

const struct av_key *av_schema_at(size_t i)
{
	return i < g_count ? &g_keys[i] : NULL;
}
