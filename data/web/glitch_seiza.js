/*
 * 開発用の試作：グリッチ・星座スタイル（2026/12/06）
 *
 * 本番の描画エンジン（engine.js）はそのまま使い、このファイルでスタイルを2つ足す。
 * engine.js・gl.js の次、awa.js の前に読み込む（スタイルの並び：ネオン・ポップ・クール・グリッチ・星座・泡・和風）。
 * 形はバー・オービット・ドットメーター・フレーム・ウェーブの5つ（ウェーブは 2026/12/06 追加）。
 *
 *  ・グリッチ：形だけ2Dで描き（白っぽい芯から色へのグラデーション＋細い白線）、
 *              色ずれ・行ごとのズレ・ゆがみ・走査線・ノイズは GPU（gl.js の glitch）でかける。キックで強くなる
 *  ・星座：音の強さの位置に星を置き、となり同士を細い線でつなぐ（キックの流れ星はなし）。
 *          光のにじみは GPU（ネオンと同じ bloom）。背景の星や流れ続ける星は置かない（透過でOBSに重ねやすくするため）
 * GPU が使えないとき・画質「軽い」・小さいプレビューでは、2Dの絵だけを出す（ズレやにじみなし）。
 * 見本：C:\obs-dev\style-ideas\brushup1（anim_compare_v7_framegap.html など）
 */
(function (AV) {
	'use strict';
	const { hexToRgb, levelBands, thickGap, TUNE, centerImage } = AV.lib;
	const STYLES = AV.STYLES,
		THEMES = AV.THEMES;
	const TAU = Math.PI * 2;

	STYLES.glitch = {
		// 設定画面の見本：細い横線が途切れ途切れに並ぶ「線のノイズ」（2026/12/06 OLTOがE案を採用）
		swatch: 'background:url(data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCA4NCAxNCcgcHJlc2VydmVBc3BlY3RSYXRpbz0nbm9uZScgc2hhcGUtcmVuZGVyaW5nPSdjcmlzcEVkZ2VzJz48cmVjdCB3aWR0aD0nODQnIGhlaWdodD0nMTQnIGZpbGw9JyMxNTE2MWQnLz48cmVjdCB4PSczLjgnIHk9JzAnIHdpZHRoPScxMicgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjk1Jy8+PHJlY3QgeD0nNDQuOCcgeT0nMCcgd2lkdGg9JzEyJyBoZWlnaHQ9JzEnIGZpbGw9JyMyZGUyZmYnIG9wYWNpdHk9JzAuOTInLz48cmVjdCB4PSc2My44JyB5PScwJyB3aWR0aD0nMicgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjY0Jy8+PHJlY3QgeD0nNjYuOCcgeT0nMCcgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC44NicvPjxyZWN0IHg9JzczLjgnIHk9JzAnIHdpZHRoPScxJyBoZWlnaHQ9JzEnIGZpbGw9JyNmZjVmYTInIG9wYWNpdHk9JzAuNDUnLz48cmVjdCB4PSc2LjYnIHk9JzEnIHdpZHRoPScxJyBoZWlnaHQ9JzEnIGZpbGw9JyNmZjVmYTInIG9wYWNpdHk9JzAuNjYnLz48cmVjdCB4PScxMC42JyB5PScxJyB3aWR0aD0nNScgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjg5Jy8+PHJlY3QgeD0nMjMuNicgeT0nMScgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC40OScvPjxyZWN0IHg9JzI3LjYnIHk9JzEnIHdpZHRoPScxMicgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjUwJy8+PHJlY3QgeD0nNTIuNicgeT0nMScgd2lkdGg9JzMnIGhlaWdodD0nMScgZmlsbD0nIzJkZTJmZicgb3BhY2l0eT0nMC41MScvPjxyZWN0IHg9JzU4LjYnIHk9JzEnIHdpZHRoPScyJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNTUnLz48cmVjdCB4PSc4MC42JyB5PScxJyB3aWR0aD0nMicgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjU0Jy8+PHJlY3QgeD0nNC4wJyB5PScyJyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjMmRlMmZmJyBvcGFjaXR5PScwLjcyJy8+PHJlY3QgeD0nMzMuMCcgeT0nMicgd2lkdGg9JzgnIGhlaWdodD0nMScgZmlsbD0nI2ZmNWZhMicgb3BhY2l0eT0nMC41OScvPjxyZWN0IHg9JzQzLjAnIHk9JzInIHdpZHRoPSczJyBoZWlnaHQ9JzEnIGZpbGw9JyNmZjVmYTInIG9wYWNpdHk9JzAuNTgnLz48cmVjdCB4PSc0OC4wJyB5PScyJyB3aWR0aD0nMScgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjU0Jy8+PHJlY3QgeD0nNjMuMCcgeT0nMicgd2lkdGg9JzgnIGhlaWdodD0nMScgZmlsbD0nIzJkZTJmZicgb3BhY2l0eT0nMC45MScvPjxyZWN0IHg9Jzc0LjAnIHk9JzInIHdpZHRoPScyJyBoZWlnaHQ9JzEnIGZpbGw9JyMyZGUyZmYnIG9wYWNpdHk9JzAuNjcnLz48cmVjdCB4PSc3OS4wJyB5PScyJyB3aWR0aD0nOCcgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjc0Jy8+PHJlY3QgeD0nMjAuMCcgeT0nMycgd2lkdGg9JzInIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC44NCcvPjxyZWN0IHg9JzI0LjAnIHk9JzMnIHdpZHRoPSc4JyBoZWlnaHQ9JzEnIGZpbGw9JyMyZGUyZmYnIG9wYWNpdHk9JzAuODMnLz48cmVjdCB4PSc1My4wJyB5PSczJyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjk3Jy8+PHJlY3QgeD0nNTcuMCcgeT0nMycgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC41MicvPjxyZWN0IHg9JzYxLjAnIHk9JzMnIHdpZHRoPScyJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNjUnLz48cmVjdCB4PSc2NS4wJyB5PSczJyB3aWR0aD0nMTInIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC40NScvPjxyZWN0IHg9JzgzLjAnIHk9JzMnIHdpZHRoPSc4JyBoZWlnaHQ9JzEnIGZpbGw9JyNmZjVmYTInIG9wYWNpdHk9JzAuNTgnLz48cmVjdCB4PScyMS45JyB5PSc0JyB3aWR0aD0nNScgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjc1Jy8+PHJlY3QgeD0nMzEuOScgeT0nNCcgd2lkdGg9JzgnIGhlaWdodD0nMScgZmlsbD0nIzJkZTJmZicgb3BhY2l0eT0nMC41OScvPjxyZWN0IHg9JzQwLjknIHk9JzQnIHdpZHRoPScxJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNTYnLz48cmVjdCB4PSc1Ni45JyB5PSc0JyB3aWR0aD0nOCcgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjY0Jy8+PHJlY3QgeD0nNjUuOScgeT0nNCcgd2lkdGg9JzEyJyBoZWlnaHQ9JzEnIGZpbGw9JyNmZjVmYTInIG9wYWNpdHk9JzAuNzEnLz48cmVjdCB4PSc4MC45JyB5PSc0JyB3aWR0aD0nMScgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjUzJy8+PHJlY3QgeD0nODMuOScgeT0nNCcgd2lkdGg9JzInIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC44NicvPjxyZWN0IHg9JzE2LjMnIHk9JzUnIHdpZHRoPScxMicgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjc0Jy8+PHJlY3QgeD0nMzguMycgeT0nNScgd2lkdGg9JzUnIGhlaWdodD0nMScgZmlsbD0nI2ZmNWZhMicgb3BhY2l0eT0nMC42OScvPjxyZWN0IHg9JzUyLjMnIHk9JzUnIHdpZHRoPSczJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuOTYnLz48cmVjdCB4PSc2My4zJyB5PSc1JyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjMmRlMmZmJyBvcGFjaXR5PScwLjYzJy8+PHJlY3QgeD0nNzguMycgeT0nNScgd2lkdGg9JzInIGhlaWdodD0nMScgZmlsbD0nI2ZmNWZhMicgb3BhY2l0eT0nMS4wMCcvPjxyZWN0IHg9JzQuOScgeT0nNicgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC42MCcvPjxyZWN0IHg9JzguOScgeT0nNicgd2lkdGg9JzEyJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNzknLz48cmVjdCB4PScyMy45JyB5PSc2JyB3aWR0aD0nMScgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjk3Jy8+PHJlY3QgeD0nMjcuOScgeT0nNicgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC41MicvPjxyZWN0IHg9JzMxLjknIHk9JzYnIHdpZHRoPScxJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNTMnLz48cmVjdCB4PSczMy45JyB5PSc2JyB3aWR0aD0nOCcgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjY3Jy8+PHJlY3QgeD0nNDQuOScgeT0nNicgd2lkdGg9JzMnIGhlaWdodD0nMScgZmlsbD0nIzJkZTJmZicgb3BhY2l0eT0nMC43NScvPjxyZWN0IHg9JzYzLjknIHk9JzYnIHdpZHRoPScxMicgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjY1Jy8+PHJlY3QgeD0nNzguOScgeT0nNicgd2lkdGg9JzgnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC40NycvPjxyZWN0IHg9Jy0wLjknIHk9JzcnIHdpZHRoPSc4JyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNjcnLz48cmVjdCB4PScyMy4xJyB5PSc3JyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjYxJy8+PHJlY3QgeD0nNDMuMScgeT0nNycgd2lkdGg9JzUnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC43NCcvPjxyZWN0IHg9JzUwLjEnIHk9JzcnIHdpZHRoPSc1JyBoZWlnaHQ9JzEnIGZpbGw9JyNmZjVmYTInIG9wYWNpdHk9JzAuODInLz48cmVjdCB4PSc1OC4xJyB5PSc3JyB3aWR0aD0nOCcgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjk2Jy8+PHJlY3QgeD0nMy4wJyB5PSc4JyB3aWR0aD0nOCcgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjYwJy8+PHJlY3QgeD0nMjkuMCcgeT0nOCcgd2lkdGg9JzMnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC42NicvPjxyZWN0IHg9JzQyLjAnIHk9JzgnIHdpZHRoPSc1JyBoZWlnaHQ9JzEnIGZpbGw9JyMyZGUyZmYnIG9wYWNpdHk9JzAuNjInLz48cmVjdCB4PSc2NS4wJyB5PSc4JyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjk1Jy8+PHJlY3QgeD0nNjkuMCcgeT0nOCcgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC43MicvPjxyZWN0IHg9JzE3LjInIHk9JzknIHdpZHRoPSc1JyBoZWlnaHQ9JzEnIGZpbGw9JyMyZGUyZmYnIG9wYWNpdHk9JzAuODInLz48cmVjdCB4PSczMS4yJyB5PSc5JyB3aWR0aD0nMScgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjgxJy8+PHJlY3QgeD0nNDIuMicgeT0nOScgd2lkdGg9JzUnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMS4wMCcvPjxyZWN0IHg9JzUwLjInIHk9JzknIHdpZHRoPScxMicgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjU0Jy8+PHJlY3QgeD0nNzEuMicgeT0nOScgd2lkdGg9JzgnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC42MScvPjxyZWN0IHg9JzQuOCcgeT0nMTAnIHdpZHRoPSc4JyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNzMnLz48cmVjdCB4PScxNC44JyB5PScxMCcgd2lkdGg9JzUnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC43OCcvPjxyZWN0IHg9JzMxLjgnIHk9JzEwJyB3aWR0aD0nMTInIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC42MicvPjxyZWN0IHg9JzQ0LjgnIHk9JzEwJyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjMmRlMmZmJyBvcGFjaXR5PScwLjQ2Jy8+PHJlY3QgeD0nNDguOCcgeT0nMTAnIHdpZHRoPScyJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNzYnLz48cmVjdCB4PSc1Mi44JyB5PScxMCcgd2lkdGg9JzgnIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC41MycvPjxyZWN0IHg9JzYxLjgnIHk9JzEwJyB3aWR0aD0nMScgaGVpZ2h0PScxJyBmaWxsPScjMmRlMmZmJyBvcGFjaXR5PScwLjc0Jy8+PHJlY3QgeD0nNjguOCcgeT0nMTAnIHdpZHRoPSc4JyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuODEnLz48cmVjdCB4PSctMC4xJyB5PScxMScgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nIzJkZTJmZicgb3BhY2l0eT0nMC45NScvPjxyZWN0IHg9JzEuOScgeT0nMTEnIHdpZHRoPSczJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNDYnLz48cmVjdCB4PScxMi45JyB5PScxMScgd2lkdGg9JzUnIGhlaWdodD0nMScgZmlsbD0nIzJkZTJmZicgb3BhY2l0eT0nMC41NycvPjxyZWN0IHg9JzM3LjknIHk9JzExJyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjk0Jy8+PHJlY3QgeD0nNDUuOScgeT0nMTEnIHdpZHRoPSc1JyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNzInLz48cmVjdCB4PSc1Mi45JyB5PScxMScgd2lkdGg9JzEnIGhlaWdodD0nMScgZmlsbD0nI2ZmNWZhMicgb3BhY2l0eT0nMC41NScvPjxyZWN0IHg9JzYyLjknIHk9JzExJyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjY3Jy8+PHJlY3QgeD0nNjYuOScgeT0nMTEnIHdpZHRoPScxJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNzUnLz48cmVjdCB4PSc3My45JyB5PScxMScgd2lkdGg9JzInIGhlaWdodD0nMScgZmlsbD0nI2ZmNWZhMicgb3BhY2l0eT0nMC42OScvPjxyZWN0IHg9Jzc4LjknIHk9JzExJyB3aWR0aD0nMTInIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC41OCcvPjxyZWN0IHg9Jy0yLjcnIHk9JzEyJyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjZjRmNGZmJyBvcGFjaXR5PScwLjc2Jy8+PHJlY3QgeD0nNi4zJyB5PScxMicgd2lkdGg9JzInIGhlaWdodD0nMScgZmlsbD0nI2ZmNWZhMicgb3BhY2l0eT0nMC44NScvPjxyZWN0IHg9Jzc1LjMnIHk9JzEyJyB3aWR0aD0nMTInIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC42MCcvPjxyZWN0IHg9JzExLjQnIHk9JzEzJyB3aWR0aD0nMScgaGVpZ2h0PScxJyBmaWxsPScjMmRlMmZmJyBvcGFjaXR5PScwLjU1Jy8+PHJlY3QgeD0nMTQuNCcgeT0nMTMnIHdpZHRoPSczJyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNDknLz48cmVjdCB4PSczMi40JyB5PScxMycgd2lkdGg9JzInIGhlaWdodD0nMScgZmlsbD0nI2Y0ZjRmZicgb3BhY2l0eT0nMC42NycvPjxyZWN0IHg9JzYyLjQnIHk9JzEzJyB3aWR0aD0nMycgaGVpZ2h0PScxJyBmaWxsPScjZmY1ZmEyJyBvcGFjaXR5PScwLjg5Jy8+PHJlY3QgeD0nNjguNCcgeT0nMTMnIHdpZHRoPSc1JyBoZWlnaHQ9JzEnIGZpbGw9JyNmNGY0ZmYnIG9wYWNpdHk9JzAuNzAnLz48cmVjdCB4PSc4My40JyB5PScxMycgd2lkdGg9JzInIGhlaWdodD0nMScgZmlsbD0nI2ZmNWZhMicgb3BhY2l0eT0nMC43OCcvPjwvc3ZnPg==) center/100% 100% no-repeat',
		label: 'グリッチ',
		sub: '映像が乱れるデジタルノイズ',
		themes: ['bars', 'orbit', 'dots', 'frame', 'wave'],
		palettes: [
			{ name: 'サイバー', c1: '#ff5fa2', c2: '#5fd4ff' },
			{ name: 'シグナル', c1: '#2de2ff', c2: '#ff2d55' },
			{ name: 'ターミナル', c1: '#5dff9e', c2: '#d4ff3a' },
			{ name: 'バグ', c1: '#ffe14d', c2: '#b06bff' },
			{ name: 'アイス', c1: '#9fe8ff', c2: '#ffffff' },
		],
	};
	STYLES.seiza = {
		// 設定画面の見本：紺の帯の真ん中に大きな星、まわりに小さな点（2026/12/06 OLTOがB案を採用）
		swatch: 'background:url(data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCA4NCAxNCcgcHJlc2VydmVBc3BlY3RSYXRpbz0nbm9uZSc+PHJlY3Qgd2lkdGg9Jzg0JyBoZWlnaHQ9JzE0JyBmaWxsPScjMTQxYTMzJy8+PGNpcmNsZSBjeD0nOCcgY3k9JzQnIHI9JzAuNicgZmlsbD0nI2ZmZicgb3BhY2l0eT0nMC43Jy8+PGNpcmNsZSBjeD0nMTgnIGN5PScxMCcgcj0nMC41JyBmaWxsPScjZmZmJyBvcGFjaXR5PScwLjUnLz48Y2lyY2xlIGN4PSczMCcgY3k9JzUnIHI9JzAuNycgZmlsbD0nI2ZmZicgb3BhY2l0eT0nMC44Jy8+PGNpcmNsZSBjeD0nNTgnIGN5PScxMCcgcj0nMC42JyBmaWxsPScjZmZmJyBvcGFjaXR5PScwLjYnLz48Y2lyY2xlIGN4PSc2OCcgY3k9JzQnIHI9JzAuNScgZmlsbD0nI2ZmZicgb3BhY2l0eT0nMC42Jy8+PGNpcmNsZSBjeD0nNzgnIGN5PSc5JyByPScwLjcnIGZpbGw9JyNmZmYnIG9wYWNpdHk9JzAuOCcvPjxwYXRoIGQ9J000MyAwLjUgQzQzLjc4IDYuMjIgNDMuNzggNi4yMiA0OC4yIDcgQzQzLjc4IDcuNzggNDMuNzggNy43OCA0MyAxMy41IEM0Mi4yMiA3Ljc4IDQyLjIyIDcuNzggMzcuOCA3IEM0Mi4yMiA2LjIyIDQyLjIyIDYuMjIgNDMgMC41WicgZmlsbD0nI2ZmZicgb3BhY2l0eT0nMScvPjxwYXRoIGQ9J000MyA0LjggQzQzLjI2NCA2LjczNiA0My4yNjQgNi43MzYgNDQuNzYgNyBDNDMuMjY0IDcuMjY0IDQzLjI2NCA3LjI2NCA0MyA5LjIgQzQyLjczNiA3LjI2NCA0Mi43MzYgNy4yNjQgNDEuMjQgNyBDNDIuNzM2IDYuNzM2IDQyLjczNiA2LjczNiA0MyA0LjhaJyBmaWxsPScjZmZlOWE4JyBvcGFjaXR5PScxJy8+PC9zdmc+) center/100% 100% no-repeat',
		label: 'スター', // 2026/12/06 名前を「星座」から変更（中の名前 seiza はそのまま）
		sub: '星を線でつなぐ夜空',
		themes: ['bars', 'orbit', 'dots', 'frame', 'wave'],
		palettes: [
			{ name: '星空', c1: '#ff5fa2', c2: '#5fd4ff' },
			{ name: '天の川', c1: '#4f8bff', c2: '#ffd86b' },
			{ name: '月光', c1: '#cfe3ff', c2: '#fff4d6' },
			{ name: 'オーロラ', c1: '#7cf2c0', c2: '#b98cff' },
			{ name: '星雲', c1: '#b98cff', c2: '#ff8fb1' },
		],
	};

	// ---------------------------------------------------------------- 共通の部品
	const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
	const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
	const WHITE = [255, 255, 255];
	// 色：グラデーションは t（0〜1）で、交互は i の偶奇で。塗り分けなしはエンジン側でサブ＝メインになっている
	function colOf(o, t, i) {
		const A = hexToRgb(o.color1),
			B = hexToRgb(o.color2);
		if (o.cfill === 'alt') return i % 2 ? B : A;
		return lerp(A, B, Math.max(0, Math.min(1, t)));
	}
	// 動きの大きさ（engine.js の punch と同じ考え方）
	function punch(vals, i, o) {
		const k = o.intensity || 1;
		const v = Math.max(0, vals[i]);
		if (k === 1) return Math.min(1, v);
		let top = 0.05;
		for (let j = 0; j < vals.length; j++) if (vals[j] > top) top = vals[j];
		return Math.min(1, top * Math.pow(Math.min(1, v / top), k));
	}
	// まとめて punch（オービット・フレーム用。2026-12-06 点検#21：全体を大きくするのでなく、ほかの形と同じメリハリの計算にそろえた）
	const punchAll = (vals, o) => Float32Array.from(vals, (_, i) => punch(vals, i, o));
	// キックの立ち上がり（流れ星・グリッチの強さに使う）
	function kickRise(st, audio) {
		const k = audio.kick || 0;
		const rise = k > (st.kPrev || 0) + 0.25 && k > 0.6;
		st.kPrev = k;
		return rise;
	}
	// オービット・フレーム用：低い音から高い音へ、左右（前後）対称に並べる
	function ringVals(st, audio, n, dt) {
		const half = Math.max(2, Math.floor(n / 2));
		const v = levelBands(st, audio.sample(half), dt, 1);
		const out = new Float32Array(half * 2);
		for (let i = 0; i < half; i++) out[i] = out[half * 2 - 1 - i] = v[i];
		// となり同士を少しならす（星座の線がギザギザになりすぎないように）
		const s = new Float32Array(out.length);
		for (let i = 0; i < out.length; i++) s[i] = (out[(i - 1 + out.length) % out.length] + 2 * out[i] + out[(i + 1) % out.length]) / 4;
		return s;
	}
	// フレームの枠の位置（engine.js のフレームと同じ決め方。比率の設定にも合わせる）
	function frameRect(w, h, o) {
		const ASPECT = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '3:4': 3 / 4, '9:16': 9 / 16 };
		const ratio = ASPECT[o.faspect];
		let m = Math.min(w, h) * 0.13;
		let W = w - 2 * m,
			H = h - 2 * m;
		if (ratio) {
			for (let it = 0; it < 3; it++) {
				const Wmax = w - 2 * m,
					Hmax = h - 2 * m;
				if (Wmax / Hmax > ratio) {
					H = Hmax;
					W = H * ratio;
				} else {
					W = Wmax;
					H = W / ratio;
				}
				if (it < 2) m = Math.min(W + 2 * m, H + 2 * m) * 0.13;
			}
		}
		return { x0: (w - W) / 2, y0: (h - H) / 2, W, H, m };
	}
	// 枠に沿って n 個の点（上の辺の真ん中から時計回り）。nx, ny は外向き
	function framePoints(R, n) {
		const P = 2 * (R.W + R.H),
			out = [];
		for (let i = 0; i < n; i++) {
			let d = ((i + 0.5) / n) * P + R.W / 2,
				x,
				y,
				nx,
				ny;
			d %= P;
			if (d < R.W) [x, y, nx, ny] = [R.x0 + d, R.y0, 0, -1];
			else if ((d -= R.W) < R.H) [x, y, nx, ny] = [R.x0 + R.W, R.y0 + d, 1, 0];
			else if ((d -= R.H) < R.W) [x, y, nx, ny] = [R.x0 + R.W - d, R.y0 + R.H, 0, 1];
			else [x, y, nx, ny] = [R.x0, R.y0 + R.H - (d - R.W), -1, 0];
			out.push({ x, y, nx, ny });
		}
		return out;
	}
	// ドットメーターのマス（engine.js のドットメーターと同じ決め方）
	function dotGrid(w, h, o) {
		const density = Math.max(12, Math.min(64, Math.round(o.count / 2)));
		let cell = Math.sqrt((w * h) / (1920 * 1080)) * (1920 / density);
		cell = Math.min(cell, (h * 0.94) / 3);
		const cols = Math.max(4, Math.min(128, Math.round(w / cell)));
		cell = w / cols;
		const rows = Math.max(1, Math.floor((h * 0.94) / cell));
		const top = (h - rows * cell) / 2;
		return { cell, cols, rows, top, pos: (c, r) => [(c + 0.5) * cell, top + (rows - r - 0.5) * cell] };
	}
	// オービットの円と周りの範囲（engine.js のオービットに合わせる）
	function orbitGeom(w, h, o) {
		const pad = Math.min(w, h) * 0.03;
		const maxR = Math.min(w, h) / 2 - pad;
		const r0 = maxR * (o.orad == null ? 0.36 : o.orad);
		return { cx: w / 2, cy: h / 2, r0, maxR };
	}

	// ウェーブの線（グリッチ・スター共通）：低い音から高い音へ、なめらかにつないだ M 点
	function waveLine(w, h, audio, o, st, dt) {
		const N = 24,
			M = 120;
		const raw = audio.sample(N);
		if (!st.wv || st.wv.length !== N) st.wv = new Float32Array(N);
		const a = 1 - Math.exp(-dt / 0.08);
		for (let i = 0; i < N; i++) st.wv[i] += (punch(raw, i, o) - st.wv[i]) * a;
		const v = new Float32Array(M);
		for (let i = 0; i < M; i++) {
			const f = (i / (M - 1)) * (N - 1),
				i0 = Math.floor(f),
				i1 = Math.min(N - 1, i0 + 1),
				t = f - i0,
				tt = (1 - Math.cos(t * Math.PI)) / 2;
			v[i] = st.wv[i0] * (1 - tt) + st.wv[i1] * tt;
		}
		const m = w * 0.05,
			base = h * 0.9,
			H = h * 0.68;
		return { M, v, base, x: (i) => m + (i * (w - 2 * m)) / (M - 1), y: (i) => base - v[i] * H - h * 0.04 };
	}

	// ================================================================ 星座
	// 4本とがりの星の形：先は細く、真ん中へ向かってなめらかにふくらむ（くびれの太さ＝c）
	function sparkle(x, y, rx, ry, c) {
		const p = new Path2D();
		// 辺は軸に沿うように強く内側へ曲げる（見本の細いシルエット）。c＝真ん中のふくらみ
		const ax = Math.max(0.3, c * 0.18),
			ay = Math.max(0.3, c * 0.18);
		p.moveTo(x, y - ry);
		p.bezierCurveTo(x + ax, y - ry * 0.12, x + rx * 0.12, y - ay, x + rx, y);
		p.bezierCurveTo(x + rx * 0.12, y + ay, x + ax, y + ry * 0.12, x, y + ry);
		p.bezierCurveTo(x - ax, y + ry * 0.12, x - rx * 0.12, y + ay, x - rx, y);
		p.bezierCurveTo(x - rx * 0.12, y - ay, x - ax, y - ry * 0.12, x, y - ry);
		p.closePath();
		return p;
	}
	// 星：暗いかさ（明るい背景でも見えるように）＋色の光＋十字の光条＋白い芯
	function star(ctx, x, y, s, col, flare, k) {
		const halo = ctx.createRadialGradient(x, y, 0, x, y, s * 4);
		halo.addColorStop(0, 'rgba(10,12,30,.45)');
		halo.addColorStop(1, 'rgba(10,12,30,0)');
		ctx.fillStyle = halo;
		ctx.beginPath();
		ctx.arc(x, y, s * 4, 0, TAU);
		ctx.fill();
		ctx.save();
		ctx.globalCompositeOperation = 'lighter';
		const g = ctx.createRadialGradient(x, y, 0, x, y, s * 6);
		g.addColorStop(0, css(lerp(col, WHITE, 0.3), 0.55));
		g.addColorStop(1, css(col, 0));
		ctx.fillStyle = g;
		ctx.beginPath();
		ctx.arc(x, y, s * 6, 0, TAU);
		ctx.fill();
		// 光の形：辺が内側へなめらかにカーブした4本とがりの星（2026/12/06 OLTOの見本に合わせる。縦を少し長く）
		const L = s * (5 + flare * 6);
		ctx.fillStyle = css(lerp(col, WHITE, 0.55), 0.95);
		ctx.fill(sparkle(x, y, L * 0.78, L, s));
		ctx.fillStyle = '#fff';
		ctx.fill(sparkle(x, y, s * 2, s * 2.6, s * 0.6));
		ctx.restore();
	}
	// 星と星をつなぐ線（暗い下地＋明るい細線）
	function link(ctx, a, b, al, k) {
		if (al <= 0.02) return;
		ctx.strokeStyle = `rgba(10,12,30,${Math.min(0.35, al * 0.5)})`;
		ctx.lineWidth = 3 * k * TUNE.lw;
		ctx.beginPath();
		ctx.moveTo(a.x, a.y);
		ctx.lineTo(b.x, b.y);
		ctx.stroke();
		ctx.save();
		ctx.globalCompositeOperation = 'lighter';
		ctx.strokeStyle = `rgba(200,225,255,${Math.min(0.7, al)})`;
		ctx.lineWidth = Math.max(1, k * TUNE.lw);
		ctx.beginPath();
		ctx.moveTo(a.x, a.y);
		ctx.lineTo(b.x, b.y);
		ctx.stroke();
		ctx.restore();
	}
	// 流れ星：キックの瞬間、いちばん強い2つの星から外へ飛ぶ
	function shooters(ctx, st, pts, from, dt, k, fire) {
		if (!st.sh) st.sh = [];
		if (fire && pts.length) {
			const top = pts.slice().sort((a, b) => b.v - a.v).slice(0, 2);
			for (const p of top) {
				let dx = p.x - from[0],
					dy = p.y - from[1];
				const a = Math.atan2(dy, dx) + (Math.random() - 0.5);
				const sp = (160 + Math.random() * 80) * k;
				st.sh.push({ x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0 });
			}
		}
		st.sh = st.sh.filter((s) => s.life < 0.35);
		for (const s of st.sh) {
			s.life += dt;
			s.x += s.vx * dt;
			s.y += s.vy * dt;
			const al = 1 - s.life / 0.35;
			const g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 0.18, s.y - s.vy * 0.18);
			g.addColorStop(0, `rgba(255,255,255,${al})`);
			g.addColorStop(1, 'rgba(255,255,255,0)');
			ctx.strokeStyle = g;
			ctx.lineWidth = 1.6 * k;
			ctx.beginPath();
			ctx.moveTo(s.x, s.y);
			ctx.lineTo(s.x - s.vx * 0.18, s.y - s.vy * 0.18);
			ctx.stroke();
		}
	}
	// キラッと光る星（2026/12/06 試し）：キックのたびに、見えている星の約8個に1個を選び、一瞬大きく明るくする（0.4秒で戻る）
	function twinkle(st, pts, fire, dt) {
		if (!st.tw) st.tw = {};
		for (const i in st.tw) if ((st.tw[i] -= dt / 0.4) <= 0) delete st.tw[i];
		if (!fire) return;
		const cand = pts.filter((p) => p.v > 0.12);
		const m = Math.max(1, Math.round(cand.length / 8));
		for (let j = 0; j < m && cand.length; j++) {
			const p = cand.splice(Math.floor(Math.random() * cand.length), 1)[0];
			st.tw[p.i] = 1;
		}
	}
	function tw(st, i) {
		const t = st.tw && st.tw[i];
		if (!t) return 0;
		const x = 1 - t; // 0→1 の経過
		return Math.min(1, x * 8) * Math.pow(t, 1.5); // すっと大きくなって、ゆっくり戻る
	}
	const starSize = (v, k) => (0.8 + v * 2.6) * k * Math.min(1.6, Math.max(0.5, TUNE.thick));

	// ===== スター・ウェーブ用（2026/12/06 C案＝星空の点灯に決定） =====
	// 帯ごとの強さ（なめらか・ばね）を M 点で返す
	function smoothE(st, W, dt) {
		const M = W.M, R = 9;
		let v = W.v;
		for (let p = 0; p < 2; p++) {
			const u = new Float32Array(M);
			for (let i = 0; i < M; i++) {
				let s = 0, ws = 0;
				for (let j = -R; j <= R; j++) { const q = Math.min(M - 1, Math.max(0, i + j)), c = Math.exp(-(j * j) / (R * R * 0.5)); s += v[q] * c; ws += c; }
				u[i] = s / ws;
			}
			v = u;
		}
		if (!st.ev || st.ev.length !== M) { st.ev = Float32Array.from(v); st.evv = new Float32Array(M); }
		const om = TAU * 0.7, sub = Math.max(1, Math.ceil(dt * 120)), h2 = dt / sub;
		for (let n = 0; n < sub; n++) for (let i = 0; i < M; i++) { st.evv[i] += (om * om * (v[i] - st.ev[i]) - 2 * om * st.evv[i]) * h2; st.ev[i] += st.evv[i] * h2; }
		return (x01) => { const f = Math.max(0, Math.min(1, x01)) * (M - 1), i = Math.floor(f), j = Math.min(M - 1, i + 1); return Math.max(0, st.ev[i] + (st.ev[j] - st.ev[i]) * (f - i)); };
	}
	function dotStar(ctx, x, y, r, col, al) {
		ctx.fillStyle = css(lerp(col, WHITE, 0.6), al);
		ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
	}
	// キーになる星（大きめ）：キックで全部ピカッ＋8個に1個キラッ
	function keyStars(ctx, st, audio, o, pts, dt, k, base) {
		const fire = kickRise(st, audio);
		if (fire) st.fl = 1;
		st.fl = Math.max(0, (st.fl || 0) - dt / 0.35);
		const fl = Math.pow(st.fl, 1.6);
		twinkle(st, pts, fire, dt);
		const thick = Math.min(1.6, Math.max(0.5, TUNE.thick));
		for (const p of pts) { const a = tw(st, p.i); star(ctx, p.x, p.y, (base + p.v * 1.2) * k * thick * (1 + 0.18 * fl + 0.55 * a), colOf(o, p.t, p.i), 0.35 * fl + 0.62 * a, k); }
	}

	// ---- スター・ウェーブ本体（2026/12/06 決定）：安っぽさの対策版。星は「明るい芯＋急に暗くなるにじみ」の絵を使い回す／暗い星を大量・明るい星はごく少し／集まりのある配置／全体がそろってゆっくり流れる（奥ほど遅い）／色は白寄り ----
	function gauss() { return (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 1.15; }
	function starSprite(col) {
		const S = 64, c = document.createElement('canvas'); c.width = c.height = S;
		const x = c.getContext('2d'), g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
		const C = lerp(WHITE, col, 0.22), Cw = lerp(WHITE, col, 0.05);
		g.addColorStop(0, css(Cw, 1)); g.addColorStop(0.06, css(Cw, 0.95)); g.addColorStop(0.12, css(C, 0.45)); g.addColorStop(0.25, css(C, 0.1)); g.addColorStop(0.5, css(C, 0.02)); g.addColorStop(1, css(C, 0));
		x.fillStyle = g; x.fillRect(0, 0, S, S);
		return c;
	}
	function c3Wave(ctx, w, h, audio, o, st, dt) {
		const k = Math.min(w, h) / 340, W = waveLine(w, h, audio, o, st, dt), E = smoothE(st, W, dt);
		const t = (st.t = (st.t || 0) + dt);
		const A = hexToRgb(o.color1), B = hexToRgb(o.color2), top = h * 0.12, bot = h * 0.92;
		const key = o.color1 + o.color2;
		if (st.spK !== key) { st.spK = key; st.sp = []; for (let i = 0; i < 6; i++) st.sp.push(starSprite(lerp(A, B, i / 5))); st.spW = starSprite([255, 205, 160]); st.spC = starSprite([170, 200, 255]); }
		// 星の量（設定 stars・0.2〜2、1＝標準）で背景の星の数を変える（12-08 OLTO）
		const n = Math.round((o.quality === 'low' ? 700 : o.quality === 'high' ? 2200 : 1300) * Math.max(0.2, Math.min(2, o.stars == null ? 1 : o.stars)));
		if (!st.f3 || st.f3.length !== n) {
			st.f3 = [];
			const cl = []; for (let i = 0; i < 14; i++) cl.push({ u: Math.random(), v: Math.random(), s: 0.03 + Math.random() * 0.07 });
			for (let i = 0; i < n; i++) {
				let u, v;
				if (Math.random() < 0.45) { const c = cl[Math.floor(Math.random() * cl.length)]; u = c.u + gauss() * c.s * 1.6; v = c.v + gauss() * c.s; } else { u = Math.random(); v = Math.random(); }
				const m = Math.pow(Math.random(), 4.5); // 明るさ：ほとんどが暗く、明るい星はごく少し
				const L = m > 0.35 ? 2 : m > 0.08 ? 1 : 0;
				st.f3.push({ u: ((u % 1) + 1) % 1, v: Math.max(0, Math.min(1, v)), m, L, tint: Math.random(), ph: Math.random() * TAU, per: 1.5 + Math.random() * 3, th: (Math.random() - 0.5) * 0.2, lit: 0, gl: 0 });
			}
		}
		st.gt = (st.gt || 0) - dt;
		if (st.gt <= 0) { st.gt = 0.4 + Math.random() * 0.8; const c = st.f3[Math.floor(Math.random() * n)]; if (c.m > 0.02) c.gl = 1; }
		ctx.save();
		ctx.globalCompositeOperation = 'lighter';
		{
			const SW = 96, SH = 54;
			if (!st.gc3) { st.gc3 = document.createElement('canvas'); st.gc3.width = SW; st.gc3.height = SH; }
			const gx = st.gc3.getContext('2d');
			gx.clearRect(0, 0, SW, SH);
			for (let i = 0; i < SW; i++) {
				const u = (i + 0.5) / SW, e = Math.min(1, E(u) * 1.15), yl = ((bot - e * (bot - top)) / h) * SH;
				const C = lerp(A, B, u), y0 = yl - SH * 0.04, g = gx.createLinearGradient(0, y0, 0, SH);
				g.addColorStop(0, css(C, 0)); g.addColorStop(0.5, css(C, 0.06)); g.addColorStop(0.85, css(C, 0.1)); g.addColorStop(1, css(C, 0.06));
				gx.fillStyle = g; gx.fillRect(i, y0, 1, SH);
			}
			// ソースの四辺に向けて消す（境目が見えないように）
			gx.globalCompositeOperation = 'destination-in';
			for (const [x0, y0, x1, y1] of [[0, 0, SW, 0], [0, 0, 0, SH]]) {
				const m = gx.createLinearGradient(x0, y0, x1, y1);
				m.addColorStop(0, 'rgba(0,0,0,0)'); m.addColorStop(0.12, 'rgba(0,0,0,1)'); m.addColorStop(0.88, 'rgba(0,0,0,1)'); m.addColorStop(1, 'rgba(0,0,0,0)');
				gx.fillStyle = m; gx.fillRect(0, 0, SW, SH);
			}
			gx.globalCompositeOperation = 'source-over';
			ctx.imageSmoothingEnabled = true; ctx.drawImage(st.gc3, 0, 0, w, h);
		}
		const aUp = 1 - Math.exp(-dt / 0.07), aDn = 1 - Math.exp(-dt / 0.55);
		const drift = [0.0015, 0.003, 0.005];
		for (const s of st.f3) {
			const xu = (s.u + t * drift[s.L]) % 1, e = Math.min(1, E(xu) * 1.15);
			const q = Math.max(0, Math.min(1, (e - s.v + s.th * 0.4) / 0.38)), target = q * q * (3 - 2 * q);
			s.lit += (target - s.lit) * (target > s.lit ? aUp : aDn);
			s.gl = Math.max(0, s.gl - dt / 1.4);
			const glint = s.gl > 0 ? Math.sin(Math.PI * (1 - s.gl)) : 0;
			const twk = s.m > 0.05 ? 0.82 + 0.18 * Math.sin((t / s.per) * TAU + s.ph) : 1;
			const X = xu * w, Y = bot - s.v * (bot - top);
			const fx = Math.min(1, Math.min(X, w - X) / (w * 0.1)), fy = Math.min(1, Math.min(Y, h - Y) / (h * 0.14)); // 四辺に近いほど暗く
			const edge = Math.max(0, fx) * Math.max(0, fy), ef = edge * edge * (3 - 2 * edge);
			const bright = ((0.1 + 0.9 * s.lit) * (0.25 + 0.75 * Math.sqrt(s.m)) * twk + glint * 0.6) * ef;
			if (bright < 0.015) continue;
			if (s.m < 0.03 && glint === 0) { // ごく暗い星は1点だけ（くっきり・軽い）
				ctx.fillStyle = css(lerp(WHITE, lerp(A, B, xu), 0.2), Math.min(1, bright * 1.3));
				ctx.fillRect(X, Y, Math.max(0.6, 0.9 * k * 0.5), Math.max(0.6, 0.9 * k * 0.5));
				continue;
			}
			const img = s.tint < 0.12 ? st.spW : s.tint > 0.9 ? st.spC : st.sp[Math.min(5, Math.floor(xu * 6))];
			const R = (2.5 + 12 * s.m + 6 * glint) * k * (0.55 + 0.45 * s.lit);
			ctx.globalAlpha = Math.min(1, bright);
			ctx.drawImage(img, X - R, Y - R, R * 2, R * 2);
			if (s.m > 0.85 && s.lit > 0.4) { // 明るい星だけ、細い光の筋
				const Ls = R * 1.3, a = Math.min(1, bright) * 0.3;
				ctx.globalAlpha = 1;
				for (const [dx, dy] of [[1, 0], [0, 1]]) {
					const g = ctx.createLinearGradient(X - dx * Ls, Y - dy * Ls, X + dx * Ls, Y + dy * Ls);
					g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
					ctx.fillStyle = g; ctx.fillRect(dx ? X - Ls : X - 0.5 * k, dy ? Y - Ls : Y - 0.5 * k, dx ? Ls * 2 : 1 * k, dy ? Ls * 2 : 1 * k);
				}
			}
		}
		ctx.globalAlpha = 1;
		ctx.restore();
		const pts = [];
		for (let i = 0; i < 9; i++) { const x = 0.06 + i * 0.11, e = E(x); pts.push({ x: x * w, y: bot - Math.min(1, e * 1.15) * (bot - top), v: e, t: x, i }); }
		keyStars(ctx, st, audio, o, pts, dt, k, 0.9);
	}

	const SEIZA = {
		bars(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340; // 見本（高さ340）からの倍率
			const n = o.count;
			const vals = audio.sample(n);
			const m = w * 0.03,
				slot = (w - 2 * m) / n;
			const base = h * 0.92,
				maxH = h * 0.8;
			const kick = audio.kick || 0;
			if (!st.pk || st.pk.length !== n) st.pk = new Float32Array(n);
			const pts = [];
			for (let i = 0; i < n; i++) {
				const v = punch(vals, i, o);
				pts.push({ x: m + slot * (i + 0.5), y: base - v * maxH, v, t: i / Math.max(1, n - 1), i });
			}
			// 星の下に、うっすらした点の列（根元ほど薄い）
			const step = Math.max(6, 10 * k);
			const dr = Math.max(1, 1.4 * k * Math.min(1, slot / (6 * k)));
			for (const p of pts) {
				if (base - p.y < step) continue;
				const g = ctx.createLinearGradient(0, base, 0, p.y);
				const c = colOf(o, p.t, p.i);
				g.addColorStop(0, css(c, 0.08));
				g.addColorStop(1, css(c, 0.43));
				ctx.fillStyle = g;
				ctx.beginPath();
				for (let y = base; y > p.y + 6 * k; y -= step) {
					ctx.moveTo(p.x + dr, y);
					ctx.arc(p.x, y, dr, 0, TAU);
				}
				ctx.fill();
			}
			// ピーク（2026/12/06 OLTO）：小さな星。バーが上がっている間は先端の星に隠れていて、
			// バーが下がると、その星の中から少し遅れて落ちてくる（一瞬止まってから、だんだん速く）。いちばん下では見せない
			if (o.peaks !== false) {
				if (!st.pv || st.pv.length !== n) (st.pv = new Float32Array(n)), (st.pt = new Float32Array(n));
				for (const p of pts) {
					const i = p.i;
					if (p.v >= st.pk[i]) {
						st.pk[i] = p.v;
						st.pv[i] = 0;
						st.pt[i] = 0;
					} else if ((st.pt[i] += dt) > 0.25 / TUNE.fall) {
						st.pv[i] += 1.4 * dt * TUNE.fall * TUNE.fall;
						st.pk[i] = Math.max(p.v, st.pk[i] - st.pv[i] * dt);
					}
					const gap = (st.pk[i] - p.v) * maxH; // 先端の星からどれだけ離れたか
					if (st.pk[i] < 0.04 || gap < 1) continue;
					const al = Math.min(1, gap / (10 * k)) * Math.min(1, st.pk[i] / 0.1);
					const s = Math.max(0.6, 0.9 * k);
					const c = colOf(o, p.t, i);
					const y = base - st.pk[i] * maxH;
					ctx.fillStyle = css(lerp(c, WHITE, 0.6), 0.85 * al);
					ctx.fill(sparkle(p.x, y, s * 2.6, s * 3.3, s * 0.8));
				}
			}
			for (let i = 0; i < n - 1; i++) link(ctx, pts[i], pts[i + 1], Math.min(pts[i].v, pts[i + 1].v) * 1.4 - 0.45, k);
			for (let i = 0; i < n - 3; i++) if (pts[i].v > 0.7 && pts[i + 3].v > 0.7) link(ctx, pts[i], pts[i + 3], (Math.min(pts[i].v, pts[i + 3].v) - 0.7) * 2, k);
			twinkle(st, pts, kickRise(st, audio), dt);
			for (const p of pts) { const a = tw(st, p.i); star(ctx, p.x, p.y, starSize(p.v, k) * (1 + 0.55 * a), colOf(o, p.t, p.i), kick * p.v + 0.62 * a, k); }
		},
		orbit(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const G = orbitGeom(w, h, o);
			const n = Math.max(12, Math.round(o.count / 4) * 2);
			const v = punchAll(ringVals(st, audio, n, dt), o);
			const kick = audio.kick || 0;
			// 中央の画像（2026-12-06 点検#4）：点の輪の内側に丸く切り抜いて置く
			centerImage(ctx, st, o, G.cx, G.cy, G.r0 - 10 * k);
			if (o.spin !== false) st.rot = (st.rot || 0) + dt * 0.08 * (o.ospeed == null ? 1 : o.ospeed);
			const rot = st.rot || 0;
			// 中央：点を並べた輪（キックで少し広がり、明るくなる）
			const ringR = G.r0 - 8 * k + kick * 6 * k;
			ctx.fillStyle = `rgba(255,255,255,${0.18 + kick * 0.35})`;
			ctx.beginPath();
			for (let a = 0; a < 60; a++) {
				const t = (a / 60) * TAU + rot * 0.5;
				const x = G.cx + Math.cos(t) * ringR,
					y = G.cy + Math.sin(t) * ringR;
				ctx.moveTo(x + 1.1 * k, y);
				ctx.arc(x, y, 1.1 * k, 0, TAU);
			}
			ctx.fill();
			const len = (G.maxR * 0.9 - G.r0) * 0.95;
			const pts = [];
			for (let i = 0; i < n; i++) {
				const vv = Math.min(1, v[i]);
				const a = (i / n) * TAU - Math.PI / 2 + rot,
					r = G.r0 + 6 * k + vv * len;
				pts.push({ x: G.cx + Math.cos(a) * r, y: G.cy + Math.sin(a) * r, v: vv, t: Math.abs((i / n) * 2 - 1), i });
			}
			for (let i = 0; i < n; i++) link(ctx, pts[i], pts[(i + 1) % n], Math.min(pts[i].v, pts[(i + 1) % n].v) * 1.4 - 0.35, k);
			for (let i = 0; i < n; i++) {
				const a = pts[i],
					b = pts[(i + 4) % n];
				if (a.v > 0.72 && b.v > 0.72) link(ctx, a, b, (Math.min(a.v, b.v) - 0.72) * 2.2, k);
			}
			twinkle(st, pts, kickRise(st, audio), dt);
			for (const p of pts) { const a = tw(st, p.i); star(ctx, p.x, p.y, starSize(p.v, k) * 0.95 * (1 + 0.55 * a), colOf(o, p.t, p.i), kick * p.v + 0.62 * a, k); }
		},
		dots(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const D = dotGrid(w, h, o);
			const vals = audio.sample(D.cols);
			const kick = audio.kick || 0;
			const small = Math.min(D.cell * 0.18, 1.8 * k),
				faint = Math.min(D.cell * 0.12, 1 * k);
			const off = new Path2D();
			const tops = [];
			for (let c = 0; c < D.cols; c++) {
				const v = punch(vals, c, o);
				const lit = Math.round(v * D.rows);
				const col = colOf(o, c / Math.max(1, D.cols - 1), c);
				const on = new Path2D();
				for (let r = 0; r < D.rows; r++) {
					const [x, y] = D.pos(c, r);
					if (r < lit - 1) {
						on.moveTo(x + small, y);
						on.arc(x, y, small, 0, TAU);
					} else if (r >= lit) {
						off.moveTo(x + faint, y);
						off.arc(x, y, faint, 0, TAU);
					}
				}
				ctx.fillStyle = css(col, 0.7);
				ctx.fill(on);
				if (lit > 0) {
					const [x, y] = D.pos(c, lit - 1);
					tops.push({ x, y, v, t: c / Math.max(1, D.cols - 1), i: c });
				}
			}
			ctx.fillStyle = 'rgba(255,255,255,.13)';
			ctx.fill(off);
			for (let j = 0; j < tops.length - 1; j++) if (tops[j + 1].i - tops[j].i === 1) link(ctx, tops[j], tops[j + 1], Math.min(tops[j].v, tops[j + 1].v) * 1.4 - 0.45, k);
			twinkle(st, tops, kickRise(st, audio), dt);
			const sMax = D.cell * 0.4;
			for (const p of tops) { const a = tw(st, p.i); star(ctx, p.x, p.y, Math.min(sMax, starSize(p.v, k)) * (1 + 0.55 * a), colOf(o, p.t, p.i), kick * p.v + 0.62 * a, k); }
		},
		frame(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const R = frameRect(w, h, o);
			const n = Math.max(24, Math.round(o.count * 0.9 / 2) * 2);
			const fp = framePoints(R, n);
			const v = punchAll(ringVals(st, audio, n, dt), o);
			const kick = audio.kick || 0;
			// 枠：うっすらした点
			ctx.fillStyle = 'rgba(255,255,255,.18)';
			ctx.beginPath();
			for (const p of fp) {
				ctx.moveTo(p.x + 1 * k, p.y);
				ctx.arc(p.x, p.y, 1 * k, 0, TAU);
			}
			ctx.fill();
			const len = R.m * 0.75;
			const pts = fp.map((p, i) => {
				const vv = Math.min(1, v[i]);
				return { x: p.x + p.nx * vv * len, y: p.y + p.ny * vv * len, v: vv, t: Math.abs((i / n) * 2 - 1), i };
			});
			for (let i = 0; i < n; i++) link(ctx, pts[i], pts[(i + 1) % n], Math.min(pts[i].v, pts[(i + 1) % n].v) * 1.5 - 0.35, k);
			twinkle(st, pts, kickRise(st, audio), dt);
			for (const p of pts) { const a = tw(st, p.i); star(ctx, p.x, p.y, starSize(p.v, k) * 0.95 * (1 + 0.55 * a), colOf(o, p.t, p.i), kick * p.v + 0.62 * a, k); }
		},
		// ウェーブ（2026/12/06 決定：星空の点灯。同日、安っぽさ対策版＝c3Wave に差し替え）
		wave(ctx, w, h, audio, o, st, dt) {
			c3Wave(ctx, w, h, audio, o, st, dt);
		},
	};

	// ================================================================ グリッチ（形の2D部分。ズレ・ノイズは gl.js）
	const lineCol = (o) => css(lerp(WHITE, hexToRgb(o.color1), 0.6), 1); // 細い線：メインに寄せた白
	// 1本ぶんの塗り：根元側は色、先は白っぽい色（白の割合は控えめにして色を残す）
	function barGrad(ctx, x0, y0, x1, y1, o, t, i) {
		const C = colOf(o, t, i);
		const g = ctx.createLinearGradient(x0, y0, x1, y1);
		g.addColorStop(0, css(lerp(WHITE, C, 0.75), 1));
		g.addColorStop(1, o.cfill === 'alt' ? css(C, 0.5) : css(lerp(hexToRgb(o.color1), hexToRgb(o.color2), 0.6), 0.5));
		return g;
	}
	// 1本のバー（いまの向きで x＝0 から x＝L まで、太さ bw を y＝0 の上下に）。形：square 四角／round 丸／blocks ブロック
	function glBar(ctx, L, bw, shape, k) {
		if (L <= 0) return;
		if (shape === 'blocks') {
			const step = Math.max(3 * k, Math.min(12 * k, bw * 0.9)),
				seg = step * 0.68;
			ctx.beginPath();
			for (let x = 0; x < L; x += step) ctx.rect(x, -bw / 2, Math.min(seg, L - x), bw);
			ctx.fill();
		} else if (shape === 'round') {
			ctx.beginPath();
			ctx.roundRect(0, -bw / 2, Math.max(L, bw), bw, bw / 2);
			ctx.fill();
		} else ctx.fillRect(0, -bw / 2, L, bw);
	}
	// グリッチの帯の塗り（ライン用）：枠や円の側は白っぽい色、先は色
	function bandFill(o, a) {
		return css(lerp(WHITE, hexToRgb(o.cfill === 'alt' ? o.color2 : o.color1), 0.7), a);
	}
	const GLITCH = {
		bars(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const n = o.count;
			const vals = audio.sample(n);
			const m = w * 0.03,
				slot = (w - 2 * m) / n;
			const bw = slot * (1 - thickGap(0.44));
			// 上下対称（2026-12-06 点検#3）：真ん中から上下に伸ばす（ほかのスタイルのバーと同じく、真ん中＝高さの半分・片側の長さ＝高さの0.45）
			const mir = !!o.mirror;
			const base = mir ? h * 0.5 : h * 0.92,
				maxH = mir ? h * 0.45 : h * 0.8;
			if (!st.pk || st.pk.length !== n) st.pk = new Float32Array(n);
			const capH = Math.max(1, Math.min(2 * k, bw * 0.3));
			const shape = AV.barShape(o); // バーの形の設定（丸・四角・ブロック）
			for (let i = 0; i < n; i++) {
				const v = punch(vals, i, o);
				const x = m + slot * (i + 0.5) - bw / 2,
					top = base - Math.max(1, v * maxH);
				ctx.fillStyle = barGrad(ctx, 0, top, 0, base, o, 0.6, i);
				if (mir) {
					// 先（上下の端）は白っぽく、真ん中は色
					const L = base - top,
						C = colOf(o, 0.6, i),
						tip = css(lerp(WHITE, C, 0.75), 1),
						mid = o.cfill === 'alt' ? css(C, 0.5) : css(lerp(hexToRgb(o.color1), hexToRgb(o.color2), 0.6), 0.5);
					ctx.save();
					ctx.translate(x + bw / 2, base + L);
					ctx.rotate(-Math.PI / 2);
					const g = ctx.createLinearGradient(0, 0, 2 * L, 0);
					g.addColorStop(0, tip);
					g.addColorStop(0.5, mid);
					g.addColorStop(1, tip);
					ctx.fillStyle = g;
					glBar(ctx, 2 * L, bw, shape, k);
					ctx.restore();
				} else if (shape === 'square') ctx.fillRect(x, top, bw, base - top);
				else {
					ctx.save();
					ctx.translate(x + bw / 2, base);
					ctx.rotate(-Math.PI / 2);
					ctx.fillStyle = barGrad(ctx, base - top, 0, 0, 0, o, 0.6, i);
					glBar(ctx, base - top, bw, shape, k);
					ctx.restore();
				}
				// 先の白い線（ピークを出すときは、ピークの位置でゆっくり落ちる）
				let py = top;
				if (o.peaks !== false) {
					st.pk[i] = Math.max(v, st.pk[i] - dt * 0.7 * TUNE.fall);
					py = base - st.pk[i] * maxH;
				}
				ctx.fillStyle = '#ffffff';
				if (shape === 'round') {
					ctx.beginPath();
					ctx.roundRect(x, py - 5 * k - capH, bw, capH * 2, capH);
					if (mir) ctx.roundRect(x, 2 * base - py + 5 * k - capH, bw, capH * 2, capH);
					ctx.fill();
				} else {
					ctx.fillRect(x, py - 5 * k, bw, capH);
					if (mir) ctx.fillRect(x, 2 * base - py + 5 * k - capH, bw, capH);
				}
			}
			ctx.fillStyle = 'rgba(255,255,255,.6)';
			if (mir) ctx.fillRect(m * 0.8, base - Math.max(1, k * 0.6) / 2, w - 1.6 * m, Math.max(1, k * 0.6));
			else ctx.fillRect(m * 0.8, base + 3 * k, w - 1.6 * m, Math.max(1, k * 0.6));
		},
		orbit(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const G = orbitGeom(w, h, o);
			const n = Math.max(16, Math.round((o.count * 0.75) / 2) * 2);
			const v = punchAll(ringVals(st, audio, n, dt), o);
			if (o.spin !== false) st.rot = (st.rot || 0) + dt * 0.08 * (o.ospeed == null ? 1 : o.ospeed);
			const rot = st.rot || 0;
			// 中央の画像（2026-12-06 点検#4）：内側の細い輪の内側に丸く切り抜いて置く（ズレ・ノイズは画像にもかかる）
			centerImage(ctx, st, o, G.cx, G.cy, G.r0 - 8 * k);
			ctx.strokeStyle = lineCol(o);
			ctx.lineWidth = 3 * k * TUNE.lw;
			ctx.beginPath();
			ctx.arc(G.cx, G.cy, G.r0, 0, TAU);
			ctx.stroke();
			ctx.lineWidth = Math.max(1, k * TUNE.lw);
			ctx.beginPath();
			ctx.arc(G.cx, G.cy, G.r0 - 8 * k, 0, TAU);
			ctx.stroke();
			const r1 = G.r0 + 10 * k,
				len = G.maxR * 0.95 - r1;
			const oshape = o.oshape || 'arcs'; // 周りの形の設定（ブロック・バー・ライン）
			if (oshape === 'line') {
				// ライン：音の強さでふくらむ輪。円との間を白っぽい色で塗り、外側を細い線でなぞる
				const M = n * 2,
					pts = [];
				for (let j = 0; j < M; j++) {
					const f = (j / M) * n,
						i0 = Math.floor(f) % n,
						i1 = (i0 + 1) % n,
						t = f - Math.floor(f);
					const vv = Math.min(1, v[i0] * (1 - t) + v[i1] * t);
					const a = (j / M) * TAU - Math.PI / 2 + rot,
						r = r1 + 3 * k + vv * len;
					pts.push([G.cx + Math.cos(a) * r, G.cy + Math.sin(a) * r]);
				}
				const contour = new Path2D();
				pts.forEach((p, j) => (j ? contour.lineTo(p[0], p[1]) : contour.moveTo(p[0], p[1])));
				contour.closePath();
				const band = new Path2D(contour);
				band.arc(G.cx, G.cy, r1, 0, TAU);
				const g = ctx.createRadialGradient(G.cx, G.cy, r1, G.cx, G.cy, r1 + len);
				g.addColorStop(0, bandFill(o, 0.75));
				g.addColorStop(1, o.cfill === 'alt' ? css(hexToRgb(o.color2), 0.5) : css(lerp(hexToRgb(o.color1), hexToRgb(o.color2), 0.6), 0.5));
				ctx.fillStyle = g;
				ctx.fill(band, 'evenodd');
				ctx.strokeStyle = lineCol(o);
				ctx.lineWidth = 2 * k * TUNE.lw;
				ctx.stroke(contour);
				return;
			}
			if (oshape === 'arcs') {
				// ブロック：放射状に区切ったマス。内側ほど白っぽく、外側ほど色
				const S = 8,
					segL = len / S,
					span = TAU / n,
					gapA = span * thickGap(0.3);
				for (let i = 0; i < n; i++) {
					const lit = Math.round(Math.min(1, v[i]) * S);
					const a0 = i * span + gapA / 2 + rot - Math.PI / 2,
						a1 = (i + 1) * span - gapA / 2 + rot - Math.PI / 2;
					const C = colOf(o, Math.abs((i / n) * 2 - 1), i);
					for (let j = 0; j < Math.max(1, lit); j++) {
						const ra = r1 + j * segL,
							rb = ra + segL * 0.7;
						ctx.fillStyle = css(lerp(WHITE, C, 0.6 + 0.4 * (j / (S - 1))), j >= lit ? 0.35 : 1);
						ctx.beginPath();
						ctx.arc(G.cx, G.cy, rb, a0, a1);
						ctx.arc(G.cx, G.cy, ra, a1, a0, true);
						ctx.closePath();
						ctx.fill();
					}
				}
				return;
			}
			const bw = Math.min(7 * k, ((TAU * r1) / n) * 0.6) * TUNE.thick;
			const shape = AV.barShape(o) === 'round' ? 'round' : 'square';
			for (let i = 0; i < n; i++) {
				const vv = Math.min(1, v[i]);
				const a = (i / n) * TAU - Math.PI / 2 + rot;
				ctx.save();
				ctx.translate(G.cx, G.cy);
				ctx.rotate(a);
				ctx.translate(r1, 0);
				ctx.fillStyle = barGrad(ctx, 0, 0, 4 * k + vv * len, 0, o, Math.abs((i / n) * 2 - 1), i);
				glBar(ctx, 4 * k + vv * len, bw, shape, k);
				ctx.restore();
			}
		},
		dots(ctx, w, h, audio, o, st, dt) {
			const D = dotGrid(w, h, o);
			const vals = audio.sample(D.cols);
			const sw = D.cell * Math.min(0.9, 0.64 * TUNE.thick),
				sh = D.cell * Math.min(0.9, 0.72 * TUNE.thick);
			for (let c = 0; c < D.cols; c++) {
				const lit = Math.round(punch(vals, c, o) * D.rows);
				for (let r = 0; r < lit; r++) {
					const [x, y] = D.pos(c, r);
					const C = o.cfill === 'alt' ? colOf(o, 0, c) : colOf(o, r / Math.max(1, D.rows - 1), r);
					ctx.fillStyle = css(lerp(WHITE, C, 0.75), 1);
					ctx.fillRect(x - sw / 2, y - sh / 2, sw, sh);
				}
			}
		},
		frame(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const R = frameRect(w, h, o);
			const n = Math.max(48, Math.round((o.count * 1.9) / 2) * 2);
			const fp = framePoints(R, n);
			const v = punchAll(ringVals(st, audio, n, dt), o);
			ctx.strokeStyle = lineCol(o);
			ctx.lineWidth = 2 * k * TUNE.lw;
			ctx.strokeRect(R.x0, R.y0, R.W, R.H);
			const pitch = (2 * (R.W + R.H)) / n;
			const bw = Math.max(1, pitch * Math.min(0.9, 0.62 * TUNE.thick));
			const len = R.m * 0.8;
			const fshape = o.fshape || 'square'; // バーの形の設定（角バー・ブロック・ライン）
			if (fshape === 'line') {
				// ライン：枠の外側に、音の強さでふくらむ線。枠との間を白っぽい色で塗る
				const contour = new Path2D();
				fp.forEach((p, i) => {
					const vv = Math.min(1, v[i]);
					const d = 3 * k + vv * len;
					i ? contour.lineTo(p.x + p.nx * d, p.y + p.ny * d) : contour.moveTo(p.x + p.nx * d, p.y + p.ny * d);
				});
				contour.closePath();
				const band = new Path2D(contour);
				band.rect(R.x0, R.y0, R.W, R.H);
				ctx.fillStyle = bandFill(o, 0.6);
				ctx.fill(band, 'evenodd');
				ctx.strokeStyle = lineCol(o);
				ctx.lineWidth = 2 * k * TUNE.lw;
				ctx.stroke(contour);
				return;
			}
			for (let i = 0; i < n; i++) {
				const p = fp[i];
				const vv = Math.min(1, v[i]);
				const L = 2 * k + vv * len;
				ctx.save();
				ctx.translate(p.x, p.y);
				ctx.rotate(Math.atan2(p.ny, p.nx));
				ctx.translate(3 * k, 0);
				ctx.fillStyle = barGrad(ctx, 0, 0, L, 0, o, Math.abs((i / n) * 2 - 1), i);
				glBar(ctx, L, bw, fshape === 'blocks' ? 'blocks' : 'square', k);
				ctx.restore();
			}
		},
		// ウェーブ（2026/12/06 追加）：なめらかな山の線。下を白っぽい色→サブへのグラデーションで塗り、線は白
		wave(ctx, w, h, audio, o, st, dt) {
			const k = Math.min(w, h) / 340;
			const W = waveLine(w, h, audio, o, st, dt);
			const g = ctx.createLinearGradient(0, h * 0.15, 0, W.base);
			g.addColorStop(0, css(lerp(hexToRgb(o.cfill === 'alt' ? o.color2 : o.color1), WHITE, 0.2), 0.6));
			g.addColorStop(1, css(hexToRgb(o.color2), 0.15));
			ctx.fillStyle = g;
			ctx.beginPath();
			ctx.moveTo(W.x(0), W.base);
			for (let i = 0; i < W.M; i++) ctx.lineTo(W.x(i), W.y(i));
			ctx.lineTo(W.x(W.M - 1), W.base);
			ctx.fill();
			ctx.strokeStyle = lineCol(o);
			ctx.lineWidth = 3 * k * TUNE.lw;
			ctx.lineJoin = 'round';
			ctx.beginPath();
			for (let i = 0; i < W.M; i++) i ? ctx.lineTo(W.x(i), W.y(i)) : ctx.moveTo(W.x(i), W.y(i));
			ctx.stroke();
			ctx.fillStyle = 'rgba(255,255,255,.6)';
			ctx.fillRect(W.x(0) - 6 * k, W.base + 3 * k, W.x(W.M - 1) - W.x(0) + 12 * k, Math.max(1, k * 0.6));
		},
	};

	// 本番の形の描き方に、グリッチ・星座のときだけ割り込む
	const DRAW = { glitch: GLITCH, seiza: SEIZA };
	for (const t of ['bars', 'orbit', 'dots', 'frame', 'wave']) {
		const orig = THEMES[t].draw;
		THEMES[t].draw = function (ctx, w, h, audio, o, st, dt) {
			const D = DRAW[o.style];
			if (!D) return orig.call(this, ctx, w, h, audio, o, st, dt);
			ctx.clearRect(0, 0, w, h);
			if (!st.sg) st.sg = {};
			ctx.save();
			D[t].call(this, ctx, w, h, audio, o, st.sg, dt);
			ctx.restore();
		};
	}
})(window.AV);
