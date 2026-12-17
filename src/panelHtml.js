"use strict";

function buildPanelHtml(nonce, cspSource) {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource || ""} data: https:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Anti Helper</title>
  <style>
    :root {
      --bg: var(--vscode-editor-background, #ffffff);
      --fg: var(--vscode-editor-foreground, #1e293b);
      --muted: var(--vscode-descriptionForeground, #64748b);
      --card: var(--vscode-sideBar-background, #f8fafc);
      --border: var(--vscode-panel-border, rgba(148, 163, 184, 0.35));
      --primary: var(--vscode-button-background, #2563eb);
      --primary-fg: var(--vscode-button-foreground, #ffffff);
      --input-bg: var(--vscode-input-background, #ffffff);
      --input-fg: var(--vscode-input-foreground, #1e293b);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 0;
      background: var(--bg); color: var(--fg);
      font-family: var(--vscode-font-family, system-ui, -apple-system, sans-serif);
      font-size: 12px;
      line-height: 1.45;
    }
    header {
      position: sticky; top: 0; z-index: 20;
      background: var(--card);
      border-bottom: 1px solid var(--border);
      padding: 8px 14px;
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: 8px;
    }
    .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; }
    .badge {
      font-weight: 500; font-size: 11px;
      padding: 2px 8px; border-radius: 999px;
      border: 1px solid var(--border); background: var(--bg);
    }
    .lang-group {
      display: inline-flex; border: 1px solid var(--border);
      border-radius: 6px; overflow: hidden; background: var(--bg);
    }
    .lang-btn {
      border: none; background: transparent; color: var(--fg);
      padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .lang-btn.active { background: var(--primary); color: var(--primary-fg); }
    main { max-width: 980px; margin: 0 auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 12px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
    .card-header {
      padding: 7px 12px; border-bottom: 1px solid var(--border);
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
    }
    .header-left { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .title { font-weight: 700; }
    .mono { font-family: var(--vscode-editor-font-family, ui-monospace, Consolas, monospace); font-variant-numeric: tabular-nums; }
    .muted { color: var(--muted); }
    .legend { display: inline-flex; align-items: center; gap: 10px; font-size: 11px; }
    .legend-item { display: inline-flex; align-items: center; gap: 4px; }
    .swatch { width: 10px; height: 10px; display: inline-block; }
    .swatch-split {
      width: 12px; height: 10px; display: inline-block;
      border: 1px solid var(--border);
      background: linear-gradient(90deg, #ffffff 50%, rgb(245, 245, 245) 50%);
    }
    .btn-group-right { display: flex; align-items: center; gap: 6px; margin-left: auto; }
    .btn {
      border: 1px solid var(--border); background: var(--bg); color: var(--fg);
      padding: 3px 9px; border-radius: 6px; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .btn.active { background: var(--primary); color: var(--primary-fg); border-color: var(--primary); }
    .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; background: var(--bg); }
    .seg .btn { border: none; border-radius: 0; }
    .seg .btn + .btn { border-left: 1px solid var(--border); }

    .chart-wrap { padding: 10px 12px; background: var(--bg); display: flex; align-items: flex-start; }
    .y-axis {
      position: relative; width: 42px; height: 112px; flex-shrink: 0;
      padding-right: 6px; text-align: right; color: var(--muted); user-select: none;
    }
    .chart-scroll {
      flex: 1; min-width: 0; overflow-x: auto; cursor: grab; user-select: none;
      scrollbar-width: none; -ms-overflow-style: none;
    }
    .chart-scroll::-webkit-scrollbar { display: none; }
    .chart-stage {
      position: relative; display: flex; align-items: flex-end; gap: 0;
      height: 112px; min-width: 100%; width: max-content;
      border-bottom: 1px solid var(--border); padding-right: 4px;
    }
    .chart-labels {
      display: flex; align-items: center; gap: 0;
      min-width: 100%; width: max-content; padding-top: 4px; padding-right: 4px;
      color: var(--muted);
    }
    .spacer { flex: 1; min-width: 0; }
    .band { position: relative; flex-shrink: 0; display: flex; align-items: flex-end; height: 104px; }
    .band-dur {
      position: absolute; top: 1px; left: 0; right: 0; z-index: 8;
      color: #111827; font-size: 9px; line-height: 1; white-space: nowrap;
      text-align: center; pointer-events: none;
    }
    .bar-col { position: relative; flex-shrink: 0; width: 8px; height: 92px; cursor: pointer; }
    .bar-col:hover { outline: 1px solid rgba(100, 116, 139, 0.5); }
    .bar-fill { position: absolute; bottom: 0; left: 0; right: 0; }
    .bar-edge { position: absolute; left: 0; right: 0; height: 3.5px; pointer-events: none; }
    .gap-col { position: relative; flex-shrink: 0; cursor: crosshair; }
    .gap-col:hover { background: rgba(59, 130, 246, 0.16); }

    .settings-row {
      padding: 8px 10px; overflow-x: auto;
      scrollbar-width: none; -ms-overflow-style: none;
    }
    .settings-row::-webkit-scrollbar { display: none; }
    .settings-inner { display: flex; flex-wrap: nowrap; align-items: center; gap: 8px; white-space: nowrap; width: max-content; min-width: 100%; }
    .pill {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 8px; border-radius: 8px;
      background: var(--bg); border: 1px solid var(--border); flex-shrink: 0;
    }
    .pill label { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; }
    .pill input[type="number"], .pill select {
      background: var(--input-bg); color: var(--input-fg);
      border: 1px solid var(--border); border-radius: 4px;
      padding: 2px 4px; font-size: 11px;
    }
    .shortcut-row {
      padding: 7px 10px; border-top: 1px solid var(--border);
      background: var(--bg); display: flex; align-items: center; gap: 8px;
    }
    .shortcut-input {
      flex: 1; min-width: 0; padding: 4px 8px;
      border-radius: 5px; border: 1px solid var(--border);
      background: var(--card); color: var(--fg); font-size: 11px;
    }
    #floatTip {
      display: none; position: fixed; z-index: 99; pointer-events: none;
      padding: 5px 8px; border-radius: 6px;
      background: var(--card); border: 1px solid var(--border);
      color: var(--fg); box-shadow: 0 4px 12px rgba(0,0,0,0.18);
      transform: translate(-50%, -100%);
      max-width: min(560px, calc(100vw - 24px));
    }
    .tip-head { white-space: nowrap; }
    .tip-prompt {
      margin-top: 3px;
      font-family: var(--vscode-font-family, "Segoe UI", sans-serif);
      font-size: 11px; line-height: 1.35; color: rgb(0, 0, 0);
      white-space: normal; word-break: break-word;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .tip-tools {
      margin-top: 3px;
      font-family: var(--vscode-editor-font-family, Consolas, monospace);
      font-size: 11px; line-height: 1.35; color: rgb(60, 160, 60);
      white-space: normal; word-break: break-word;
      display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .tip-tool-target { color: rgb(0, 0, 0); }
    .prompt-viewer {
      display: none;
      border-top: 1px solid var(--border);
      background: var(--bg);
      padding: 8px 12px;
    }
    .prompt-viewer-head {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      margin-bottom: 6px; font-size: 11px; color: var(--muted);
    }
    .prompt-viewer-body {
      max-height: 180px; overflow-y: auto;
      white-space: pre-wrap; word-break: break-word;
      font-size: 12px; line-height: 1.5; color: var(--fg);
      user-select: text;
    }
    .prompt-viewer-thumbs {
      display: none; flex-wrap: wrap; gap: 6px;
      margin-top: 8px; padding-top: 6px; border-top: 1px dashed var(--border);
    }
    .pv-thumb {
      height: 56px; max-width: 120px; object-fit: cover;
      border-radius: 4px; border: 1px solid var(--border);
      cursor: pointer; background: var(--card);
    }
    .pv-thumb:hover { outline: 2px solid var(--primary); }
  </style>
</head>
<body>
  <main>
    <!-- Row 1: Settings (Top, no titlebar, reversed order + shortcut row) -->
    <section class="card">
      <div class="settings-row">
        <div class="settings-inner">
          <div class="pill">
            <span class="muted" data-i18n="setDelim">区切り文字</span>
            <select id="selDelim" class="mono">
              <option value="_">_</option>
              <option value="|">|</option>
              <option value="^">^</option>
              <option value=";">;</option>
              <option value="=">=</option>
              <option value="+">+</option>
              <option value="&amp;">&amp;</option>
              <option value="%">%</option>
              <option value="･">･</option>
            </select>
          </div>

          <div class="pill">
            <span class="muted" data-i18n="setPort">ポート番号</span>
            <input id="inPort" type="number" class="mono" style="width:58px;text-align:right;" value="9222" />
          </div>

          <div class="pill">
            <span class="muted" data-i18n="setSendKey">送信キー</span>
            <select id="selSendKey">
              <option value="Ctrl+Enter">Ctrl+Enter</option>
              <option value="Enter">Enter</option>
            </select>
          </div>

          <div class="pill">
            <span class="muted" data-i18n="setTimer">タイマー</span>
            <input id="inTimer" type="number" min="30" max="9999" step="1" class="mono" style="width:62px;text-align:right;" value="280" />
            <span class="muted" data-i18n="unitSec">秒</span>
            <label><span data-i18n="setShow">表示</span><input id="chkShow" type="checkbox" /></label>
            <label><span data-i18n="setSound">音</span><input id="chkSound" type="checkbox" /></label>
            <select id="selVol" class="mono" title="Volume">
              <option value="100">100%</option>
              <option value="80">80%</option>
              <option value="60">60%</option>
              <option value="20">20%</option>
            </select>
          </div>

          <div class="pill">
            <span class="muted" data-i18n="setGuard">誤検知保護</span>
            <label><span data-i18n="setIn">入力</span><input id="chkGuardIn" type="checkbox" /></label>
            <label><span data-i18n="setOut">出力</span><input id="chkGuardOut" type="checkbox" /></label>
          </div>
        </div>
      </div>

      <div class="shortcut-row">
        <input id="inShortcut" type="text" readonly class="shortcut-input mono" />
        <button id="btnCopy" class="btn" data-i18n="btnCopy">コピー</button>
      </div>
    </section>

    <!-- Row 2: Token History (Bottom) -->
    <section class="card">
      <div class="card-header">
        <div class="header-left">
          <span class="title" data-i18n="secTokens">トークン履歴</span>
          <div class="legend">
            <span class="legend-item"><span class="swatch" style="background:rgba(56,189,248,0.25);border:1px solid rgba(56,189,248,0.5);"></span><span>Hydrogen</span></span>
            <span class="legend-item"><span class="swatch" style="background:rgba(34,197,94,0.25);border:1px solid rgba(34,197,94,0.5);"></span><span>Neon</span></span>
            <span class="legend-item"><span class="swatch" style="background:rgba(239,68,68,0.25);border:1px solid rgba(239,68,68,0.5);"></span><span>Carbon</span></span>
          </div>
          <div class="legend">
            <span class="legend-item"><span class="swatch" style="background:rgba(56,189,248,0.72);"></span><span id="legCache">キャッシュ(1/20)</span></span>
            <span class="legend-item"><span class="swatch" style="background:rgba(34,197,94,0.72);"></span><span data-i18n="legInput">入力</span></span>
            <span class="legend-item"><span class="swatch" style="background:rgba(191,102,102,0.88);"></span><span id="legOutput">出力(×5)</span></span>
            <span class="legend-item"><span class="swatch-split"></span><span data-i18n="legSpan">維持時間</span></span>
          </div>
        </div>
        <div class="btn-group-right">
          <button id="btnInterval" class="btn active" data-i18n="btnInterval">送信間隔</button>
          <div class="seg">
            <button id="btnTokens" class="btn" data-i18n="modeTokens">トークン数</button>
            <button id="btnCost" class="btn active" data-i18n="modeCost">コスト</button>
          </div>
        </div>
      </div>

      <div class="chart-wrap">
        <div id="yAxis" class="y-axis mono"></div>
        <div id="chartScroll" class="chart-scroll">
          <div id="chartStage" class="chart-stage"></div>
          <div id="chartLabels" class="chart-labels mono"></div>
        </div>
      </div>

      <div id="promptViewer" class="prompt-viewer">
        <div class="prompt-viewer-head">
          <span id="pvMeta" class="mono"></span>
          <div style="display:inline-flex;align-items:center;gap:6px;">
            <button id="btnPvDir" class="btn" style="display:none;" data-i18n="btnOpenDir">フォルダを開く</button>
            <button id="btnPvCopy" class="btn" data-i18n="btnCopy">コピー</button>
            <button id="btnPvClose" class="btn">×</button>
          </div>
        </div>
        <div id="pvBody" class="prompt-viewer-body"></div>
        <div id="pvThumbs" class="prompt-viewer-thumbs"></div>
      </div>
    </section>
  </main>

  <header style="border-bottom:none;border-top:1px solid var(--border);margin-top:auto;">
    <div></div>
    <div style="display:flex;justify-content:center;">
      <div class="lang-group">
        <button id="btnJa" class="lang-btn">日本語</button>
        <button id="btnEn" class="lang-btn">English</button>
      </div>
    </div>
    <div class="brand" style="justify-content:flex-end;">
      <span>Anti Helper</span>
      <span id="connBadge" class="badge">❓</span>
      <button id="btnCollapse" class="btn" style="padding:2px 7px;" title="収納 / Minimize">▾</button>
    </div>
  </header>

  <div id="floatTip" class="mono"></div>

  <script nonce="${nonce}">
    const vscode = (typeof acquireVsCodeApi === "function")
      ? acquireVsCodeApi()
      : {
          postMessage: (m) => {
            try { window.parent.postMessage({ __antiHelperFromFloat: true, msg: m }, "*"); } catch (_) {}
          }
        };

    const I18N = {
      ja: {
        secTokens: "トークン履歴",
        legCacheCost: "キャッシュ(1/20)",
        legCacheRaw: "キャッシュ",
        legInput: "入力",
        legOutputCost: "出力(×5)",
        legOutputRaw: "出力",
        legSpan: "維持時間",
        btnInterval: "送信間隔",
        modeTokens: "トークン数",
        modeCost: "コスト",
        setDelim: "区切り文字",
        setPort: "ポート番号",
        setSendKey: "送信キー",
        setTimer: "タイマー",
        unitSec: "秒",
        setShow: "表示",
        setSound: "音",
        setGuard: "誤検知保護",
        setIn: "入力",
        setOut: "出力",
        btnCopy: "コピー",
        btnCopied: "済",
        btnOpenDir: "フォルダを開く",
        connOn: "⭕ 入力欄に接続中",
        connOff: "❓ 要デバッグモード",
      },
      en: {
        secTokens: "Token History",
        legCacheCost: "Cache (1/20)",
        legCacheRaw: "Cache",
        legInput: "Input",
        legOutputCost: "Output (×5)",
        legOutputRaw: "Output",
        legSpan: "Cache Life",
        btnInterval: "Interval",
        modeTokens: "Tokens",
        modeCost: "Cost",
        setDelim: "Delimiter",
        setPort: "Port",
        setSendKey: "Send Key",
        setTimer: "Timer",
        unitSec: "s",
        setShow: "Show",
        setSound: "Sound",
        setGuard: "Guard",
        setIn: "In",
        setOut: "Out",
        btnCopy: "Copy",
        btnCopied: "Copied",
        btnOpenDir: "Open Directory",
        connOn: "⭕ Connected to Composer",
        connOff: "❓ Debug mode required",
      }
    };

    let state = {
      lang: "ja",
      connected: false,
      ideExePath: "",
      convId: "",
      transcriptRev: 0,
      turns: [],
      calls: [],
      cfg: {
        port: 9222,
        timerSeconds: 280,
        showTimer: false,
        soundEnabled: true,
        volume: 100,
        sendKey: "Ctrl+Enter",
        delimiter: "_",
        guardInput: true,
        guardOutput: true
      }
    };

    let chartMode = "time"; // Startup default ON
    let valueMode = "cost"; // Startup default Cost
    const BAR_W = 8;
    const BAR_H = 92;

    function t(k) { return (I18N[state.lang] && I18N[state.lang][k]) || k; }

    function fmtMSS(sec) {
      const s = Math.max(0, Math.round(sec));
      return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    }

    function gapToPx(sec) {
      // 3 minutes (180s) = 1 bar width (8px)
      return Math.max(0, Math.round((Math.max(0, sec) / 180) * BAR_W));
    }

    function modelGroup(model) {
      const m = String(model || "").toLowerCase();
      if (m.includes("hydro")) return "hydro";
      if (m.includes("neon")) return "neon";
      if (m.includes("carbon")) return "carbon";
      return "";
    }

    function modelBandBg(model) {
      const g = modelGroup(model);
      if (g === "hydro") return "rgba(56, 189, 248, 0.25)";
      if (g === "neon") return "rgba(34, 197, 94, 0.25)";
      if (g === "carbon") return "rgba(239, 68, 68, 0.25)";
      return "transparent";
    }

    const floatTip = document.getElementById("floatTip");
    function showTip(text, e, promptText, toolItems, toolsText) {
      floatTip.innerHTML = "";
      const head = document.createElement("div");
      head.className = "tip-head";
      head.textContent = text;
      floatTip.appendChild(head);
      if (Array.isArray(toolItems) && toolItems.length > 0) {
        const tl = document.createElement("div");
        tl.className = "tip-tools";
        tl.appendChild(document.createTextNode("← "));
        toolItems.forEach((it, idx) => {
          if (idx > 0) tl.appendChild(document.createTextNode(", "));
          tl.appendChild(document.createTextNode(it.p || ""));
          if (Array.isArray(it.ts) && it.ts.length > 0) {
            it.ts.forEach((x, j) => {
              if (j > 0) tl.appendChild(document.createTextNode(", "));
              const sp = document.createElement("span");
              sp.className = "tip-tool-target";
              sp.textContent = x.t;
              tl.appendChild(sp);
              if (x.c > 1) tl.appendChild(document.createTextNode("×" + x.c));
            });
          } else if (it.c > 1) {
            tl.appendChild(document.createTextNode("×" + it.c));
          }
        });
        floatTip.appendChild(tl);
      } else if (toolsText) {
        const tl = document.createElement("div");
        tl.className = "tip-tools";
        tl.textContent = toolsText;
        floatTip.appendChild(tl);
      }
      if (promptText) {
        const sub = document.createElement("div");
        sub.className = "tip-prompt";
        sub.textContent = promptText;
        floatTip.appendChild(sub);
      }
      floatTip.style.display = "block";
      const w = floatTip.offsetWidth || 0;
      const half = w / 2;
      const clampedX = Math.max(half + 8, Math.min(window.innerWidth - half - 8, e.clientX));
      floatTip.style.left = clampedX + "px";
      floatTip.style.top = (e.clientY - 10) + "px";
    }
    function hideTip() { floatTip.style.display = "none"; }

    function applyI18n() {
      document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
      document.getElementById("btnJa").classList.toggle("active", state.lang === "ja");
      document.getElementById("btnEn").classList.toggle("active", state.lang === "en");
      const port = state.cfg.port || 9222;
      document.getElementById("connBadge").textContent = (state.connected ? t("connOn") : t("connOff")) + " (:" + port + ")";
    }

    function applyCfgToControls() {
      document.getElementById("selDelim").value = state.cfg.delimiter || "_";
      document.getElementById("inPort").value = state.cfg.port || 9222;
      document.getElementById("selSendKey").value = state.cfg.sendKey || "Ctrl+Enter";
      const inTimerEl = document.getElementById("inTimer");
      if (document.activeElement !== inTimerEl) {
        inTimerEl.value = state.cfg.timerSeconds || 280;
      }
      document.getElementById("chkShow").checked = Boolean(state.cfg.showTimer);
      document.getElementById("chkSound").checked = Boolean(state.cfg.soundEnabled);
      document.getElementById("selVol").value = String(state.cfg.volume || 100);
      document.getElementById("chkGuardIn").checked = Boolean(state.cfg.guardInput);
      document.getElementById("chkGuardOut").checked = Boolean(state.cfg.guardOutput);
      const port = state.cfg.port || 9222;
      document.getElementById("inShortcut").value = '"' + (state.ideExePath || "Antigravity IDE.exe") + '" --remote-debugging-port=' + port;
    }

    function renderChart() {
      const yAxis = document.getElementById("yAxis");
      const stage = document.getElementById("chartStage");
      const labels = document.getElementById("chartLabels");
      const scrollEl = document.getElementById("chartScroll");

      document.getElementById("btnInterval").classList.toggle("active", chartMode === "time");
      document.getElementById("btnTokens").classList.toggle("active", valueMode === "tokens");
      document.getElementById("btnCost").classList.toggle("active", valueMode === "cost");
      document.getElementById("legCache").textContent = t("legCacheCost");
      document.getElementById("legOutput").textContent = valueMode === "cost" ? t("legOutputCost") : t("legOutputRaw");

      yAxis.innerHTML = "";
      stage.innerHTML = "";
      labels.innerHTML = "";

      const scaleMax = 100;
      const LOG_MIN = Math.log10(2);
      const LOG_SPAN = Math.log10(scaleMax) - LOG_MIN;
      const BOT_PCT = 10;
      const valToPct = (v) => {
        if (!v || v <= 0) return 0;
        if (v < 2) return (v / 2) * BOT_PCT;
        const clamped = Math.min(scaleMax, v);
        return BOT_PCT + (100 - BOT_PCT) * ((Math.log10(clamped) - LOG_MIN) / LOG_SPAN);
      };

      [2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].forEach(val => {
        const px = Math.round((valToPct(val) / 100) * BAR_H);
        const isMajor = (val === 10 || val === 100);
        const hasLabel = (val === 2 || val === 3 || val === 5 || val === 7 || val === 10 || val === 20 || val === 30 || val === 50 || val === 70 || val === 100);
        const hasLine = (val === 2 || val === 10 || val === 50 || val === 100);
        const tick = document.createElement("div");
        tick.style.cssText = "position:absolute;right:0;bottom:" + px + "px;width:" + (isMajor ? 5 : 3) + "px;border-top:1px solid " + (isMajor ? "var(--fg)" : "var(--border)") + ";pointer-events:none;";
        yAxis.appendChild(tick);
        if (hasLabel) {
          const lbl = document.createElement("span");
          lbl.style.cssText = "position:absolute;right:6px;bottom:" + px + "px;transform:translateY(50%);font-size:" + (isMajor ? "9.5px;font-weight:700;color:var(--fg);" : "8.5px;");
          lbl.textContent = val + "k";
          yAxis.appendChild(lbl);
        }
        if (hasLine) {
          const line = document.createElement("div");
          line.style.cssText = "position:absolute;left:0;right:0;bottom:" + px + "px;border-top:1px dashed " + (isMajor ? "rgba(100,116,139,0.55)" : "var(--border)") + ";pointer-events:none;z-index:6;";
          stage.appendChild(line);
        }
      });

      const useCalls = chartMode === "time" && Array.isArray(state.calls) && state.calls.length > 0;
      const list = useCalls ? state.calls : (Array.isArray(state.turns) ? state.turns : []);

      const sp1 = document.createElement("div"); sp1.className = "spacer"; stage.appendChild(sp1);
      const sp2 = document.createElement("div"); sp2.className = "spacer"; labels.appendChild(sp2);

      // Group into cache cycles
      const cycles = [];
      let cur = null;
      list.forEach((item, idx) => {
        const prev = idx > 0 ? list[idx - 1] : null;
        const isFlush = idx > 0 && Boolean(item.isMiss);
        if (!cur || isFlush) {
          cur = { items: [], flushGap: isFlush ? (item.gapSec || 0) : 0, prevN: prev ? prev.n : null };
          cycles.push(cur);
        }
        cur.items.push({ item, gIdx: idx });
      });

      cycles.forEach((cy, cIdx) => {
        if (chartMode === "time" && cIdx > 0 && cy.flushGap > 0) {
          const gPx = gapToPx(cy.flushGap);
          if (gPx > 0) {
            const first = cy.items[0].item;
            const gEl = document.createElement("div");
            gEl.className = "gap-col";
            gEl.style.cssText = "width:" + gPx + "px;height:112px;";
            const gTxt = "#" + cy.prevN + "→#" + first.n + "  " + fmtMSS(cy.flushGap);
            gEl.addEventListener("mouseenter", e => showTip(gTxt, e));
            gEl.addEventListener("mousemove", e => showTip(gTxt, e));
            gEl.addEventListener("mouseleave", hideTip);
            stage.appendChild(gEl);

            const prevCyItem = cycles[cIdx - 1].items[cycles[cIdx - 1].items.length - 1].item;
            const sameModel = modelGroup(prevCyItem.model) && modelGroup(prevCyItem.model) === modelGroup(first.model);
            const gLbl = document.createElement("div");
            gLbl.style.cssText = "flex-shrink:0;width:" + gPx + "px;height:10px;background:" + (sameModel ? modelBandBg(first.model) : "transparent") + ";";
            if (sameModel && first.model) {
              gLbl.addEventListener("mouseenter", e => showTip(first.model, e));
              gLbl.addEventListener("mousemove", e => showTip(first.model, e));
              gLbl.addEventListener("mouseleave", hideTip);
            }
            labels.appendChild(gLbl);
          }
        }

        let durSec = 0;
        let bandWidthPx = cy.items.length * BAR_W;
        cy.items.forEach(({ item }, li) => {
          if (li > 0) {
            const prevItem = cy.items[li - 1].item;
            const isSameTurn = useCalls && prevItem && prevItem.n === item.n;
            const gSec = Math.max(0, item.gapSec || 0);
            durSec += gSec;
            if (chartMode === "time" && !isSameTurn) bandWidthPx += gapToPx(gSec);
          }
        });

        const band = document.createElement("div");
        band.className = "band";
        band.style.background = (cIdx % 2 === 1) ? "rgb(240, 240, 245)" : "rgb(245, 240, 240)";

        const durLabel = fmtMSS(durSec);
        const requiredPx = Math.ceil(durLabel.length * 6.5) + 4;
        if (bandWidthPx >= requiredPx) {
          const dLbl = document.createElement("div");
          dLbl.className = "band-dur mono";
          dLbl.textContent = durLabel;
          band.appendChild(dLbl);
        }
        const bandTip = t("legLife") + " " + durLabel;
        band.addEventListener("mouseenter", e => { if (e.target === band) showTip(bandTip, e); });
        band.addEventListener("mousemove", e => { if (e.target === band) showTip(bandTip, e); });
        band.addEventListener("mouseleave", hideTip);

        cy.items.forEach(({ item, gIdx }, li) => {
          if (chartMode === "time" && li > 0) {
            const prev = cy.items[li - 1].item;
            const isSameTurn = useCalls && prev.n === item.n;
            const gSec = Math.max(0, item.gapSec || 0);
            const gPx = isSameTurn ? 0 : gapToPx(gSec);
            if (gPx > 0) {
              const gEl = document.createElement("div");
              gEl.className = "gap-col";
              gEl.style.cssText = "width:" + gPx + "px;height:" + BAR_H + "px;";
              const gTxt = "#" + prev.n + "→#" + item.n + "  " + fmtMSS(gSec);
              gEl.addEventListener("mouseenter", e => showTip(gTxt, e));
              gEl.addEventListener("mousemove", e => showTip(gTxt, e));
              gEl.addEventListener("mouseleave", hideTip);
              band.appendChild(gEl);

              const sameModel = modelGroup(prev.model) && modelGroup(prev.model) === modelGroup(item.model);
              const gLbl = document.createElement("div");
              gLbl.style.cssText = "flex-shrink:0;width:" + gPx + "px;height:10px;background:" + (sameModel ? modelBandBg(item.model) : "transparent") + ";";
              if (sameModel && item.model) {
                gLbl.addEventListener("mouseenter", e => showTip(item.model, e));
                gLbl.addEventListener("mousemove", e => showTip(item.model, e));
                gLbl.addEventListener("mouseleave", hideTip);
              }
              labels.appendChild(gLbl);
            }
          }

          const vIn = item.input;
          const vCa = item.cache / 20;
          const vOut = valueMode === "cost" ? (item.output * 5) : item.output;

          const hIn = valToPct(vIn);
          const hCa = valToPct(vCa);
          const hOut = valToPct(vOut);

          const col = document.createElement("div");
          col.className = "bar-col";

          const buildBarFill = (val, hPct, baseBg, ov1Bg, ov1Glow, ov2Bg, ov2Glow) => {
            const bf = document.createElement("div");
            bf.className = "bar-fill";
            bf.style.height = hPct + "%";
            bf.style.background = baseBg;
            if (val > scaleMax * 2) {
              const ov2Pct = valToPct(val - scaleMax * 2);
              const l2 = document.createElement("div");
              l2.style.cssText = "position:absolute;bottom:0;left:10%;width:80%;height:" + ov2Pct + "%;background:" + ov2Bg + ";box-shadow:0 0 4px " + ov2Glow + ";pointer-events:none;z-index:1;";
              bf.appendChild(l2);
            }
            if (val > scaleMax) {
              const ov1Pct = valToPct(val - scaleMax);
              const l1 = document.createElement("div");
              l1.style.cssText = "position:absolute;bottom:0;left:30%;width:40%;height:" + ov1Pct + "%;background:" + ov1Bg + ";box-shadow:0 0 3px " + ov1Glow + ";pointer-events:none;z-index:2;";
              bf.appendChild(l1);
            }
            return bf;
          };
          const bIn = buildBarFill(vIn, hIn, "#3d9960", "#4ade80", "rgba(74,222,128,0.85)", "#d9ffe4", "rgba(217,255,228,0.95)");
          const bCa = buildBarFill(vCa, hCa, "#3b9ec9", "#7dd3fc", "rgba(125,211,252,0.85)", "#e0f2fe", "rgba(224,242,254,0.95)");
          const bOut = buildBarFill(vOut, hOut, "#b85c5c", "#f87171", "rgba(248,113,113,0.85)", "#fecaca", "rgba(254,202,202,0.95)");

          if (valueMode === "cost") {
            bIn.style.zIndex = "1"; bOut.style.zIndex = "2"; bCa.style.zIndex = "3";
            col.appendChild(bIn); col.appendChild(bOut); col.appendChild(bCa);
            if (Math.max(vOut, vCa) >= vIn && vIn > 0) {
              const eIn = document.createElement("div");
              eIn.className = "bar-edge"; eIn.style.bottom = hIn + "%"; eIn.style.background = "#4ade80"; eIn.style.boxShadow = "0 0 2px rgba(74,222,128,0.85)"; eIn.style.zIndex = "4";
              col.appendChild(eIn);
            }
            if (vCa >= vOut && vOut > 0) {
              const eOut = document.createElement("div");
              eOut.className = "bar-edge"; eOut.style.bottom = hOut + "%"; eOut.style.background = "#f87171"; eOut.style.boxShadow = "0 0 2px rgba(248,113,113,0.85)"; eOut.style.zIndex = "5";
              col.appendChild(eOut);
            }
          } else {
            bCa.style.zIndex = "1"; bIn.style.zIndex = "2"; bOut.style.zIndex = "3";
            col.appendChild(bCa); col.appendChild(bIn); col.appendChild(bOut);
            if (Math.max(vIn, vOut) >= vCa && vCa > 0) {
              const eCa = document.createElement("div");
              eCa.className = "bar-edge"; eCa.style.bottom = hCa + "%"; eCa.style.background = "#38bdf8"; eCa.style.boxShadow = "0 0 2px rgba(56,189,248,0.85)"; eCa.style.zIndex = "4";
              col.appendChild(eCa);
            }
            if (vOut >= vIn && vIn > 0) {
              const eIn = document.createElement("div");
              eIn.className = "bar-edge"; eIn.style.bottom = hIn + "%"; eIn.style.background = "#4ade80"; eIn.style.boxShadow = "0 0 2px rgba(74,222,128,0.85)"; eIn.style.zIndex = "5";
              col.appendChild(eIn);
            }
          }

          const gSuf = (chartMode === "time" && gIdx > 0) ? (" (+" + fmtMSS(item.gapSec || 0) + ")") : "";
          const mSuf = item.model ? (" [" + item.model + "]") : "";
          const tPre = item.time ? (item.time + " ") : "";
          const idLbl = (useCalls && item.sub) ? ("#" + item.n + "-" + item.sub) : ("#" + item.n);
          const bTxt = tPre + idLbl + " C:" + item.cache + "k / In:" + item.input + "k / Out:" + item.output + "k" + gSuf + mSuf;
          const promptFlat = item.prompt ? item.prompt.replace(/\s+/g, " ").trim() : "";
          const toolItems = (useCalls && item.sub > 1 && Array.isArray(item.toolItems)) ? item.toolItems : null;
          const toolsFlat = (useCalls && item.sub > 1 && item.tools) ? item.tools : "";
          col.addEventListener("mouseenter", e => showTip(bTxt, e, promptFlat, toolItems, toolsFlat));
          col.addEventListener("mousemove", e => showTip(bTxt, e, promptFlat, toolItems, toolsFlat));
          col.addEventListener("mouseleave", hideTip);
          col.addEventListener("click", e => {
            if (dragged) { dragged = false; return; }
            e.stopPropagation();
            togglePromptViewer(item);
          });
          band.appendChild(col);

          const xl = document.createElement("div");
          xl.style.cssText = "flex-shrink:0;width:" + BAR_W + "px;height:10px;line-height:10px;text-align:center;overflow:visible;background:" + modelBandBg(item.model) + ";";
          const showTurnLbl = useCalls
            ? ((item.sub === 1 && item.n % 5 === 0) || (gIdx === list.length - 1 && !(item.sub > 1 && item.n % 5 === 0)))
            : (item.n % 5 === 0 || gIdx === list.length - 1);
          xl.textContent = showTurnLbl ? String(item.n) : "";
          if (item.model) {
            xl.addEventListener("mouseenter", e => showTip(item.model, e));
            xl.addEventListener("mousemove", e => showTip(item.model, e));
            xl.addEventListener("mouseleave", hideTip);
          }
          labels.appendChild(xl);
        });

        stage.appendChild(band);
      });

      requestAnimationFrame(() => { scrollEl.scrollLeft = scrollEl.scrollWidth; });
    }

    function sendCfgUpdate(key, value) {
      vscode.postMessage({ type: "updateConfig", key, value });
    }

    document.getElementById("btnCollapse").onclick = () => {
      vscode.postMessage({ type: "closePanel" });
    };
    document.getElementById("btnJa").onclick = () => sendCfgUpdate("language", "ja");
    document.getElementById("btnEn").onclick = () => sendCfgUpdate("language", "en");
    document.getElementById("btnInterval").onclick = () => { chartMode = chartMode === "time" ? "turn" : "time"; renderChart(); };
    document.getElementById("btnTokens").onclick = () => { valueMode = "tokens"; renderChart(); };
    document.getElementById("btnCost").onclick = () => { valueMode = "cost"; renderChart(); };

    document.getElementById("selDelim").onchange = e => sendCfgUpdate("delimiter", e.target.value);
    document.getElementById("inPort").onchange = e => sendCfgUpdate("port", parseInt(e.target.value, 10) || 9222);
    document.getElementById("selSendKey").onchange = e => sendCfgUpdate("sendKey", e.target.value);
    const inTimerCtrl = document.getElementById("inTimer");
    const commitPanelTimer = () => {
      const raw = parseInt(inTimerCtrl.value, 10);
      const val = Number.isFinite(raw) ? Math.max(30, Math.min(9999, raw)) : 280;
      inTimerCtrl.value = String(val);
      sendCfgUpdate("timerSeconds", val);
    };
    inTimerCtrl.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); commitPanelTimer(); inTimerCtrl.blur(); }
    });
    inTimerCtrl.onchange = commitPanelTimer;
    inTimerCtrl.onblur = commitPanelTimer;
    document.getElementById("chkShow").onchange = e => sendCfgUpdate("showTimer", e.target.checked);
    document.getElementById("chkSound").onchange = e => sendCfgUpdate("soundEnabled", e.target.checked);
    document.getElementById("selVol").onchange = e => sendCfgUpdate("volume", parseInt(e.target.value, 10) || 100);
    document.getElementById("chkGuardIn").onchange = e => sendCfgUpdate("guardInput", e.target.checked);
    document.getElementById("chkGuardOut").onchange = e => sendCfgUpdate("guardOutput", e.target.checked);

    let selectedPromptTurn = null;
    let selectedFirstImgPath = "";
    const promptViewerEl = document.getElementById("promptViewer");
    const pvMetaEl = document.getElementById("pvMeta");
    const pvBodyEl = document.getElementById("pvBody");
    const pvThumbsEl = document.getElementById("pvThumbs");
    const btnPvDirEl = document.getElementById("btnPvDir");
    function togglePromptViewer(item) {
      if (!item || selectedPromptTurn === item.n) {
        selectedPromptTurn = null;
        selectedFirstImgPath = "";
        promptViewerEl.style.display = "none";
        return;
      }
      selectedPromptTurn = item.n;
      const mSuf = item.model ? (" [" + item.model + "]") : "";
      pvMetaEl.textContent = "#" + item.n + (item.time ? " · " + item.time : "") + mSuf;
      pvBodyEl.textContent = item.prompt || "(empty)";

      const imgs = Array.isArray(item.imageItems) ? item.imageItems : [];
      pvThumbsEl.innerHTML = "";
      if (imgs.length > 0) {
        selectedFirstImgPath = imgs[0].path;
        btnPvDirEl.style.display = "inline-block";
        pvThumbsEl.style.display = "flex";
        imgs.forEach((im) => {
          const el = document.createElement("img");
          el.className = "pv-thumb";
          el.src = im.uri;
          el.title = im.path;
          el.onclick = () => vscode.postMessage({ type: "openExternalFile", path: im.path });
          pvThumbsEl.appendChild(el);
        });
      } else {
        selectedFirstImgPath = "";
        btnPvDirEl.style.display = "none";
        pvThumbsEl.style.display = "none";
      }
      promptViewerEl.style.display = "block";
    }
    btnPvDirEl.onclick = () => {
      if (selectedFirstImgPath) vscode.postMessage({ type: "openFileDir", path: selectedFirstImgPath });
    };
    document.getElementById("btnPvClose").onclick = () => togglePromptViewer(null);
    document.getElementById("btnPvCopy").onclick = () => {
      const txt = pvBodyEl.textContent || "";
      vscode.postMessage({ type: "copyText", text: txt });
      const b = document.getElementById("btnPvCopy");
      b.textContent = t("btnCopied");
      setTimeout(() => { b.textContent = t("btnCopy"); }, 1000);
    };

    document.getElementById("btnCopy").onclick = () => {
      const val = document.getElementById("inShortcut").value;
      vscode.postMessage({ type: "copyText", text: val });
      const b = document.getElementById("btnCopy");
      b.textContent = t("btnCopied");
      setTimeout(() => { b.textContent = t("btnCopy"); }, 1000);
    };

    // Drag-to-scroll on chartScroll (click toggles Interval when not dragged)
    const scrollEl = document.getElementById("chartScroll");
    let dragging = false, dragged = false, startX = 0, startLeft = 0;
    scrollEl.addEventListener("mousedown", e => {
      if (e.button !== 0) return;
      dragging = true; dragged = false; startX = e.clientX; startLeft = scrollEl.scrollLeft;
      scrollEl.style.cursor = "grabbing";
    });
    window.addEventListener("mousemove", e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) >= 4) dragged = true;
      if (dragged) scrollEl.scrollLeft = startLeft - dx;
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false; scrollEl.style.cursor = "grab";
    });
    scrollEl.addEventListener("click", () => {
      if (dragged) { dragged = false; return; }
      chartMode = chartMode === "time" ? "turn" : "time";
      renderChart();
    });

    window.addEventListener("message", e => {
      const msg = e.data;
      if (!msg || msg.type !== "state") return;
      const prevConvId = state.convId || "";
      state = Object.assign({}, state, msg.payload);
      if (
        msg.payload &&
        typeof msg.payload.convId === "string" &&
        prevConvId &&
        msg.payload.convId !== prevConvId &&
        selectedPromptTurn !== null
      ) {
        togglePromptViewer(null);
      }
      applyI18n();
      applyCfgToControls();
      renderChart();
    });

    vscode.postMessage({ type: "ready" });
  </script>
</body>
</html>`;
}

module.exports = { buildPanelHtml };
