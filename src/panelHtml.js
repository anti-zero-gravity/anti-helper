"use strict";

const { buildFloatingHostJs } = require("./floatingHostScript");

/**
 * Webview フォールバック用 HTML を組み立てる。
 * UI 本体・グラフ描画・設定処理は floatingHostScript.js と共通化している。
 */
function buildPanelHtml(nonce, cspSource) {
  const safeScript = buildFloatingHostJs().replace(/<\/script>/gi, "<\\/script>");
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource || ""} data: https:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Anti Helper</title>
</head>
<body style="margin:0;padding:0;">
  <script nonce="${nonce}">${safeScript}</script>
</body>
</html>`;
}

module.exports = { buildPanelHtml };
