"use strict";

function buildFloatingHostJs() {
  return `(() => {
  const HOST_VER = 47;
  if (Number(window.__antiHelperFloatVer || 0) >= HOST_VER) return "already_mounted";
  window.__antiHelperFloatVer = HOST_VER;

  const prevFrame = document.getElementById("anti-helper-float-frame");
  if (prevFrame) prevFrame.remove();
  const prevHost = document.getElementById("anti-helper-float-host");
  if (prevHost) prevHost.remove();
  const prevUsageHover = document.getElementById("anti-helper-usage-hover");
  if (prevUsageHover) prevUsageHover.remove();
  const prevColorPicker = document.getElementById("anti-helper-color-picker");
  if (prevColorPicker) prevColorPicker.remove();
  document.querySelectorAll(".ah-sb-usage-wrap").forEach(el => el.remove());

  window.__antiHelperFloatActions = [];
  let host = null;
  let root = null;
  let visible = false;
  let chartMode = "time";
  let valueMode = "cost";
  let selectedTurn = null;
  let selectedFirstImgPath = "";
  let timerEditLockUntil = 0;
  let portEditLockUntil = 0;
  let state = {
    lang: "ja",
    connected: true,
    ideExePath: "",
    convId: "",
    transcriptRev: 0,
    turns: [],
    calls: [],
    cfg: {
      delimiter: "_",
      port: 9222,
      sendKey: "Ctrl+Enter",
      timerSeconds: 280,
      showTimer: false,
      soundEnabled: true,
      volume: 100,
      guardInput: true,
      guardOutput: true
    }
  };

  const BAR_W = 8;
  const BAR_H = 148;
  const STAGE_H = 160;

  const I18N = {
    ja: {
      connOk: "⭕ 接続中", connNg: "❓ 要デバッグ起動",
      secTokens: "トークン履歴", legCacheCost: "キャッシュ(1/20)", legInput: "入力",
      legOutputRaw: "出力", legOutputCost: "出力(×5)", legSpan: "維持時間", legLife: "維持時間",
      btnInterval: "送信間隔", modeTokens: "トークン数", modeCost: "コスト",
      setDelim: "区切り文字", setPort: "ポート番号", setSendKey: "送信キー",
      setTimer: "タイマー", unitSec: "秒", setShow: "表示", setSound: "音",
      setGuard: "誤検知保護", setIn: "入力", setOut: "出力",
      btnCopy: "コピー", btnCopied: "済", btnOpenDir: "フォルダを開く"
    },
    en: {
      connOk: "⭕ Connected to", connNg: "❓ Debug Mode Required",
      secTokens: "Token History", legCacheCost: "Cache (1/20)", legInput: "Input",
      legOutputRaw: "Output", legOutputCost: "Output (×5)", legSpan: "Cache Life", legLife: "Cache Life",
      btnInterval: "Interval", modeTokens: "Tokens", modeCost: "Cost",
      setDelim: "Delimiter", setPort: "Port", setSendKey: "Send Key",
      setTimer: "Timer", unitSec: "s", setShow: "Show", setSound: "Sound",
      setGuard: "False-Positive Guard", setIn: "Input", setOut: "Output",
      btnCopy: "Copy", btnCopied: "Copied", btnOpenDir: "Open Directory"
    }
  };

  function t(k) { return (I18N[state.lang] && I18N[state.lang][k]) || k; }
  function post(msg) {
    if (msg && msg.type === "closePanel") {
      visible = false;
      if (host) host.style.display = "none";
    }
    window.__antiHelperFloatActions.push(msg);
  }
  function fmtMSS(sec) {
    const s = Math.max(0, Math.round(sec));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  function gapToPx(sec) {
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

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  const ui = {};
  let dragging = false, dragged = false, startX = 0, startLeft = 0;

  function showTip(text, e, promptText, toolItems, toolsText) {
    const tip = ui.floatTip;
    while (tip.firstChild) tip.removeChild(tip.firstChild);
    String(text || "").split(String.fromCharCode(10)).forEach((line) => {
      tip.appendChild(el("div", "tip-head", line));
    });
    if (Array.isArray(toolItems) && toolItems.length > 0) {
      const tl = el("div", "tip-tools");
      tl.appendChild(document.createTextNode("← "));
      toolItems.forEach((it, idx) => {
        if (idx > 0) tl.appendChild(document.createTextNode(", "));
        tl.appendChild(document.createTextNode(it.p || ""));
        if (Array.isArray(it.ts) && it.ts.length > 0) {
          it.ts.forEach((x, j) => {
            if (j > 0) tl.appendChild(document.createTextNode(", "));
            tl.appendChild(el("span", "tip-tool-target", x.t));
            if (x.c > 1) tl.appendChild(document.createTextNode("×" + x.c));
          });
        } else if (it.c > 1) {
          tl.appendChild(document.createTextNode("×" + it.c));
        }
      });
      tip.appendChild(tl);
    } else if (toolsText) {
      tip.appendChild(el("div", "tip-tools", toolsText));
    }
    if (promptText) tip.appendChild(el("div", "tip-prompt", promptText));
    tip.style.display = "block";
    const w = tip.offsetWidth || 0;
    const half = w / 2;
    const clampedX = Math.max(half + 8, Math.min(window.innerWidth - half - 8, e.clientX));
    tip.style.left = clampedX + "px";
    tip.style.top = (e.clientY - 10) + "px";
  }
  function hideTip() { if (ui.floatTip) ui.floatTip.style.display = "none"; }

  function togglePromptViewer(item) {
    if (!item || selectedTurn === item.n) {
      selectedTurn = null;
      selectedFirstImgPath = "";
      ui.promptViewer.style.display = "none";
      return;
    }
    selectedTurn = item.n;
    const mSuf = item.model ? (" [" + item.model + "]") : "";
    ui.pvMeta.textContent = "#" + item.n + (item.time ? " · " + item.time : "") + mSuf;
    ui.pvBody.textContent = item.prompt || "(empty)";
    while (ui.pvThumbs.firstChild) ui.pvThumbs.removeChild(ui.pvThumbs.firstChild);
    const imgs = Array.isArray(item.imageItems) ? item.imageItems : [];
    if (imgs.length > 0) {
      selectedFirstImgPath = imgs[0].path;
      ui.btnPvDir.style.display = "inline-block";
      ui.pvThumbs.style.display = "flex";
      imgs.forEach((im) => {
        const img = el("img", "pv-thumb");
        img.src = im.uri;
        img.title = im.path;
        img.onclick = () => post({ type: "openExternalFile", path: im.path });
        ui.pvThumbs.appendChild(img);
      });
    } else {
      selectedFirstImgPath = "";
      ui.btnPvDir.style.display = "none";
      ui.pvThumbs.style.display = "none";
    }
    ui.promptViewer.style.display = "block";
  }

  function buildUI() {
    host = document.createElement("div");
    host.id = "anti-helper-float-host";
    host.tabIndex = -1;
    host.style.cssText =
      "display:none;position:fixed;bottom:26px;right:12px;" +
      "width:min(980px,calc(100vw - 24px));max-height:calc(100vh - 48px);" +
      "z-index:99999;border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.55));border-radius:10px;" +
      "box-shadow:0 12px 32px var(--vscode-widget-shadow,rgba(0,0,0,0.28));background:var(--vscode-editor-background,#ffffff);overflow:hidden;outline:none;";
    root = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = \`
      :host {
        --bg: var(--vscode-editor-background, #ffffff);
        --fg: var(--vscode-editor-foreground, var(--vscode-foreground, #1e293b));
        --muted: var(--vscode-descriptionForeground, #64748b);
        --card: var(--vscode-sideBar-background, var(--vscode-editorWidget-background, #f8fafc));
        --border: var(--vscode-widget-border, var(--vscode-panel-border, rgba(148, 163, 184, 0.38)));
        --primary: var(--vscode-button-background, #2563eb);
        --primary-fg: var(--vscode-button-foreground, #ffffff);
        --input-bg: var(--vscode-input-background, var(--vscode-editor-background, #ffffff));
        --hover-bg: var(--vscode-list-hoverBackground, rgba(148, 163, 184, 0.22));
        font-family: "Segoe UI", system-ui, sans-serif; font-size: 12px; color: var(--fg);
      }
      * { box-sizing: border-box; }
      .wrap { display: flex; flex-direction: column; max-height: calc(100vh - 50px); background: var(--bg); }
      .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
      .muted { color: var(--muted); }
      main { padding: 4px 10px 4px; display: flex; flex-direction: column; gap: 4px; overflow-y: auto; }
      .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
      .card-header { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 6px; padding: 3px 8px; border-bottom: 1px solid var(--border); min-height: 22px; }
      .header-left { min-width: 0; }
      .legend { display: inline-flex; align-items: center; justify-content: center; justify-self: center; gap: 10px; font-size: 10px; white-space: nowrap; }
      .legend-item { display: inline-flex; align-items: center; gap: 3px; }
      .swatch { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
      .btn-group-right { display: inline-flex; align-items: center; gap: 5px; justify-self: end; }
      .btn { padding: 1px 6px; font-size: 10px; line-height: 1.25; border-radius: 4px; border: 1px solid var(--border); background: var(--bg); color: var(--fg); cursor: pointer; white-space: nowrap; }
      .btn.active { background: var(--primary); color: var(--primary-fg); border-color: var(--primary); }
      .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; background: var(--bg); }
      .seg .btn { border: none; border-radius: 0; }
      .chart-wrap { display: flex; align-items: stretch; padding: 0 10px 2px 4px; background: var(--bg); }
      .y-axis { position: relative; flex-shrink: 0; width: 38px; height: 160px; border-right: 1px solid var(--border); font-size: 9.5px; color: var(--muted); user-select: none; }
      .chart-scroll { flex: 1; min-width: 0; overflow-x: auto; cursor: grab; user-select: none; scrollbar-width: none; }
      .chart-scroll::-webkit-scrollbar { display: none; }
      .chart-stage { position: relative; display: flex; align-items: flex-end; gap: 0; min-width: 100%; width: max-content; height: 160px; border-bottom: 1px solid var(--border); }
      .chart-labels { position: relative; display: flex; align-items: flex-start; gap: 0; min-width: 100%; width: max-content; height: 10px; padding-top: 0; font-size: 8.5px; color: var(--muted); }
      .spacer { flex: 1; min-width: 0; }
      .band { position: relative; flex-shrink: 0; display: flex; align-items: flex-end; height: 160px; }
      .band-dur { position: absolute; top: 1px; left: 0; right: 0; z-index: 8; color: var(--fg); font-size: 9px; line-height: 1; white-space: nowrap; text-align: center; pointer-events: none; }
      .bar-col { position: relative; flex-shrink: 0; width: 8px; height: 148px; cursor: pointer; }
      .bar-col:hover { outline: 1px solid rgba(100, 116, 139, 0.5); }
      .bar-fill { position: absolute; bottom: 0; left: 0; right: 0; }
      .bar-edge { position: absolute; left: 0; right: 0; height: 3.5px; pointer-events: none; }
      .gap-col { position: relative; flex-shrink: 0; cursor: crosshair; }
      .gap-col:hover { background: rgba(59, 130, 246, 0.16); }
      .settings-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 2px; min-height: 20px; }
      .settings-scroll { flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
      .settings-scroll::-webkit-scrollbar { display: none; }
      .settings-inner { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; font-size: 10.5px; }
      .set-grp { display: inline-flex; align-items: center; gap: 4px; }
      .set-grp label { display: inline-flex; align-items: center; gap: 2px; cursor: pointer; }
      .set-sep { width: 1px; height: 12px; background: var(--border); flex-shrink: 0; }
      select, input[type="number"], input[type="text"] { background: var(--input-bg); color: var(--fg); border: 1px solid var(--border); border-radius: 4px; padding: 0px 4px; height: 18px; font-size: 10.5px; outline: none; }
      .prompt-viewer { display: none; border-top: 1px solid var(--border); background: var(--bg); padding: 6px 10px; }
      .prompt-viewer-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; font-size: 11px; color: var(--muted); }
      .prompt-viewer-body { max-height: 140px; overflow-y: auto; white-space: pre-wrap; word-break: break-word; font-size: 12px; line-height: 1.45; user-select: text; }
      .prompt-viewer-thumbs { display: none; flex-wrap: wrap; gap: 6px; margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--border); }
      .pv-thumb { height: 52px; max-width: 110px; object-fit: cover; border-radius: 4px; border: 1px solid var(--border); cursor: pointer; }
      .pv-thumb:hover { outline: 2px solid var(--primary); }
      footer { display: flex; align-items: center; gap: 10px; padding: 3px 10px; border-top: 1px solid var(--border); background: var(--card); min-height: 22px; }
      .lang-group { display: inline-flex; flex-shrink: 0; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; background: var(--bg); }
      .lang-btn { border: none; background: transparent; color: var(--fg); padding: 1px 7px; font-size: 10px; line-height: 1.25; cursor: pointer; }
      .lang-btn.active { background: var(--primary); color: var(--primary-fg); }
      .spacebar-close { flex: 1; height: 14px; border-radius: 4px; border: 1px solid var(--border); background: var(--bg); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
      .spacebar-close:hover { background: var(--hover-bg); }
      .spacebar-pill { width: 42px; height: 3px; border-radius: 999px; background: var(--muted); opacity: 0.65; pointer-events: none; }
      .brand-right { display: flex; align-items: center; justify-content: flex-end; gap: 6px; font-weight: 600; font-size: 11px; flex-shrink: 0; }
      .badge { font-size: 10.5px; font-weight: 500; color: var(--muted); }
      .float-tip { display: none; position: fixed; z-index: 100000; pointer-events: none; padding: 5px 8px; border-radius: 6px; background: var(--card); border: 1px solid var(--border); color: var(--fg); box-shadow: 0 4px 12px rgba(0,0,0,0.18); transform: translate(-50%, -100%); max-width: min(640px, calc(100vw - 24px)); }
      .tip-head { white-space: nowrap; }
      .tip-prompt { margin-top: 3px; font-size: 11px; line-height: 1.35; color: var(--fg); white-space: normal; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .tip-tools { margin-top: 3px; font-family: Consolas, monospace; font-size: 11px; line-height: 1.35; color: rgb(60, 160, 60); white-space: normal; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
      .tip-tool-target { color: var(--fg); }
    \`;
    root.appendChild(style);

    const wrap = el("div", "wrap");
    const main = el("main");

    // Row 1: Compact Flat Settings Bar + Top-Right Lang Toggle
    const setBar = el("div", "settings-bar");
    const setScroll = el("div", "settings-scroll");
    const setInner = el("div", "settings-inner");

    const pDelim = el("div", "set-grp");
    ui.lblDelim = el("span", "muted", "区切り文字");
    ui.selDelim = el("select", "mono");
    ["_", "|", "^", ";", "=", "+", "&", "%", "･"].forEach(v => {
      const o = el("option", "", v); o.value = v; ui.selDelim.appendChild(o);
    });
    ui.selDelim.onchange = () => post({ type: "updateConfig", key: "delimiter", value: ui.selDelim.value });
    pDelim.append(ui.lblDelim, ui.selDelim);

    const pPort = el("div", "set-grp");
    ui.btnPortCopy = el("button", "btn", "ポート番号"); ui.btnPortCopy.type = "button";
    const getShortcutCmd = () => '"' + (state.ideExePath || "Antigravity IDE.exe") + '" --remote-debugging-port=' + ((state.cfg && state.cfg.port) || 9222);
    const getPortTip = () => state.lang === "en"
      ? ("Copy shortcut to clipboard " + getShortcutCmd())
      : ("クリップボードにショートカットをコピー " + getShortcutCmd());
    ui.btnPortCopy.addEventListener("mouseenter", e => showTip(getPortTip(), e));
    ui.btnPortCopy.addEventListener("mousemove", e => showTip(getPortTip(), e));
    ui.btnPortCopy.addEventListener("mouseleave", hideTip);
    ui.btnPortCopy.onclick = () => {
      post({ type: "copyText", text: getShortcutCmd() });
      ui.btnPortCopy.textContent = t("btnCopied");
      setTimeout(() => { ui.btnPortCopy.textContent = t("setPort"); }, 1000);
    };
    ui.inPort = el("input", "mono"); ui.inPort.type = "number"; ui.inPort.style.cssText = "width:56px;text-align:right;";
    ui.inPort.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); ui.inPort.blur(); }
    });
    ui.inPort.onchange = () => {
      const v = parseInt(ui.inPort.value, 10) || 9222;
      state.cfg.port = v;
      portEditLockUntil = Date.now() + 2500;
      post({ type: "updateConfig", key: "port", value: v });
    };
    pPort.append(ui.btnPortCopy, ui.inPort);

    const pKey = el("div", "set-grp");
    ui.lblSendKey = el("span", "muted", "送信キー");
    ui.selSendKey = el("select");
    ["Ctrl+Enter", "Enter"].forEach(v => { const o = el("option", "", v); o.value = v; ui.selSendKey.appendChild(o); });
    ui.selSendKey.onchange = () => post({ type: "updateConfig", key: "sendKey", value: ui.selSendKey.value });
    pKey.append(ui.lblSendKey, ui.selSendKey);

    const pTimer = el("div", "set-grp");
    ui.lblTimer = el("span", "muted", "タイマー");
    ui.inTimer = el("input", "mono");
    ui.inTimer.type = "number";
    ui.inTimer.min = "30";
    ui.inTimer.max = "9999";
    ui.inTimer.step = "1";
    ui.inTimer.style.cssText = "width:58px;text-align:right;";
    const commitTimer = () => {
      const raw = parseInt(ui.inTimer.value, 10);
      const val = Number.isFinite(raw) ? Math.max(30, Math.min(9999, raw)) : (state.cfg.timerSeconds || 280);
      ui.inTimer.value = String(val);
      state.cfg.timerSeconds = val;
      timerEditLockUntil = Date.now() + 2500;
      post({ type: "updateConfig", key: "timerSeconds", value: val });
    };
    ui.inTimer.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        commitTimer();
        ui.inTimer.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        ui.inTimer.value = String(state.cfg.timerSeconds || 280);
        ui.inTimer.blur();
      }
    });
    ui.inTimer.addEventListener("input", () => {
      timerEditLockUntil = Date.now() + 2500;
    });
    ui.inTimer.onchange = commitTimer;
    ui.inTimer.onblur = commitTimer;
    ui.lblSec = el("span", "muted", "秒");
    const lShow = el("label"); ui.lblShow = el("span", "", "表示"); ui.chkShow = el("input"); ui.chkShow.type = "checkbox";
    ui.chkShow.onchange = () => post({ type: "updateConfig", key: "showTimer", value: ui.chkShow.checked });
    lShow.append(ui.lblShow, ui.chkShow);
    const lSound = el("label"); ui.lblSound = el("span", "", "音"); ui.chkSound = el("input"); ui.chkSound.type = "checkbox";
    ui.chkSound.onchange = () => post({ type: "updateConfig", key: "soundEnabled", value: ui.chkSound.checked });
    lSound.append(ui.lblSound, ui.chkSound);
    ui.selVol = el("select", "mono");
    [100, 80, 60, 20].forEach(v => { const o = el("option", "", v + "%"); o.value = String(v); ui.selVol.appendChild(o); });
    ui.selVol.onchange = () => post({ type: "updateConfig", key: "volume", value: parseInt(ui.selVol.value, 10) || 100 });
    pTimer.append(ui.lblTimer, ui.inTimer, ui.lblSec, lShow, lSound, ui.selVol);

    const pGuard = el("div", "set-grp");
    ui.lblGuard = el("span", "muted", "誤検知保護");
    const lIn = el("label"); ui.lblIn = el("span", "", "入力"); ui.chkGuardIn = el("input"); ui.chkGuardIn.type = "checkbox";
    ui.chkGuardIn.onchange = () => post({ type: "updateConfig", key: "guardInput", value: ui.chkGuardIn.checked });
    lIn.append(ui.lblIn, ui.chkGuardIn);
    const lOut = el("label"); ui.lblOut = el("span", "", "出力"); ui.chkGuardOut = el("input"); ui.chkGuardOut.type = "checkbox";
    ui.chkGuardOut.onchange = () => post({ type: "updateConfig", key: "guardOutput", value: ui.chkGuardOut.checked });
    lOut.append(ui.lblOut, ui.chkGuardOut);
    pGuard.append(ui.lblGuard, lIn, lOut);

    setInner.append(pDelim, el("span", "set-sep"), pPort, el("span", "set-sep"), pKey, el("span", "set-sep"), pTimer, el("span", "set-sep"), pGuard);
    setScroll.appendChild(setInner);
    const lg = el("div", "lang-group");
    ui.btnJa = el("button", "lang-btn", "日本語"); ui.btnJa.type = "button";
    ui.btnJa.onclick = () => {
      state.lang = "ja";
      applyState();
      renderChart();
      post({ type: "updateConfig", key: "language", value: "ja" });
    };
    ui.btnEn = el("button", "lang-btn", "English"); ui.btnEn.type = "button";
    ui.btnEn.onclick = () => {
      state.lang = "en";
      applyState();
      renderChart();
      post({ type: "updateConfig", key: "language", value: "en" });
    };
    lg.append(ui.btnJa, ui.btnEn);
    setBar.append(setScroll, lg);

    // Row 2: Token History
    const tokCard = el("section", "card");
    const ch = el("div", "card-header");
    const hl = el("div", "header-left");

    const legT = el("div", "legend");
    const mkSw = (bg, lblNode) => { const it = el("span", "legend-item"); const sw = el("span", "swatch"); sw.style.background = bg; it.append(sw, lblNode); return it; };
    ui.legCache = el("span", "", "キャッシュ(1/20)");
    ui.legInput = el("span", "", "入力");
    ui.legOutput = el("span", "", "出力(×5)");
    legT.append(mkSw("rgba(56,189,248,0.72)", ui.legCache), mkSw("rgba(34,197,94,0.72)", ui.legInput), mkSw("rgba(191,102,102,0.88)", ui.legOutput));

    const bgr = el("div", "btn-group-right");
    ui.btnInterval = el("button", "btn active", "送信間隔"); ui.btnInterval.type = "button";
    ui.btnInterval.onclick = () => { chartMode = chartMode === "time" ? "turn" : "time"; renderChart(); };
    const seg = el("div", "seg");
    ui.btnTokens = el("button", "btn", "トークン数"); ui.btnTokens.type = "button";
    ui.btnTokens.onclick = () => { valueMode = "tokens"; renderChart(); };
    ui.btnCost = el("button", "btn active", "コスト"); ui.btnCost.type = "button";
    ui.btnCost.onclick = () => { valueMode = "cost"; renderChart(); };
    seg.append(ui.btnTokens, ui.btnCost);
    bgr.append(ui.btnInterval, seg);
    ch.append(hl, legT, bgr);

    const cw = el("div", "chart-wrap");
    ui.yAxis = el("div", "y-axis mono");
    ui.chartScroll = el("div", "chart-scroll");
    ui.chartStage = el("div", "chart-stage");
    ui.chartLabels = el("div", "chart-labels mono");
    ui.chartScroll.append(ui.chartStage, ui.chartLabels);
    cw.append(ui.yAxis, ui.chartScroll);

    ui.chartScroll.addEventListener("mousedown", e => {
      if (e.button !== 0) return;
      dragging = true; dragged = false; startX = e.clientX; startLeft = ui.chartScroll.scrollLeft;
      ui.chartScroll.style.cursor = "grabbing";
    });
    window.addEventListener("mousemove", e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) >= 4) dragged = true;
      if (dragged) ui.chartScroll.scrollLeft = startLeft - dx;
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false; ui.chartScroll.style.cursor = "grab";
    });
    // Interval toggle is only via the btnInterval button (click on chart no longer toggles)
    let labelBandHovering = false;
    host.addEventListener("mousemove", e => {
      if (dragging || !ui.chartLabels || !ui.chartScroll) return;
      const lr = ui.chartLabels.getBoundingClientRect();
      const sr = ui.chartScroll.getBoundingClientRect();
      const inBand = lr.height > 0 && e.clientX >= sr.left && e.clientX <= sr.right && e.clientY >= lr.top && e.clientY <= lr.top + 35;
      if (inBand) {
        const relX = e.clientX - lr.left;
        let hitModel = "";
        const ch = ui.chartLabels.children;
        for (let i = 0; i < ch.length; i++) {
          const c = ch[i];
          if (relX >= c.offsetLeft && relX < c.offsetLeft + c.offsetWidth) {
            hitModel = c.dataset.model || "";
            break;
          }
        }
        if (hitModel) {
          labelBandHovering = true;
          showTip(hitModel, e);
          return;
        }
      }
      if (labelBandHovering) {
        labelBandHovering = false;
        hideTip();
      }
    }, true);
    host.addEventListener("mouseleave", () => {
      if (labelBandHovering) {
        labelBandHovering = false;
        hideTip();
      }
    });

    ui.promptViewer = el("div", "prompt-viewer");
    const pvHead = el("div", "prompt-viewer-head");
    ui.pvMeta = el("span", "mono");
    const pvBtns = el("div"); pvBtns.style.cssText = "display:inline-flex;align-items:center;gap:6px;";
    ui.btnPvDir = el("button", "btn", "フォルダを開く"); ui.btnPvDir.type = "button"; ui.btnPvDir.style.display = "none";
    ui.btnPvDir.onclick = () => { if (selectedFirstImgPath) post({ type: "openFileDir", path: selectedFirstImgPath }); };
    ui.btnPvCopy = el("button", "btn", "コピー"); ui.btnPvCopy.type = "button";
    ui.btnPvCopy.onclick = () => {
      post({ type: "copyText", text: ui.pvBody.textContent || "" });
      ui.btnPvCopy.textContent = t("btnCopied");
      setTimeout(() => { ui.btnPvCopy.textContent = t("btnCopy"); }, 1000);
    };
    const btnPvClose = el("button", "btn", "×"); btnPvClose.type = "button";
    btnPvClose.onclick = () => togglePromptViewer(null);
    pvBtns.append(ui.btnPvDir, ui.btnPvCopy, btnPvClose);
    pvHead.append(ui.pvMeta, pvBtns);
    ui.pvBody = el("div", "prompt-viewer-body");
    ui.pvThumbs = el("div", "prompt-viewer-thumbs");
    ui.promptViewer.append(pvHead, ui.pvBody, ui.pvThumbs);

    tokCard.append(ch, cw, ui.promptViewer);

    main.append(setBar, tokCard);

    // Bottom Footer: Full-Left Close Bar | Right Title + Status
    const footer = el("footer");
    const btnCloseBar = el("button", "spacebar-close"); btnCloseBar.type = "button";
    btnCloseBar.appendChild(el("span", "spacebar-pill"));
    btnCloseBar.addEventListener("mouseenter", e => showTip("close", e));
    btnCloseBar.addEventListener("mousemove", e => showTip("close", e));
    btnCloseBar.addEventListener("mouseleave", hideTip);
    btnCloseBar.onclick = () => post({ type: "closePanel" });

    const fRight = el("div", "brand-right");
    ui.connBadge = el("span", "badge", "⭕");
    fRight.append(el("span", "", "Anti Helper"), ui.connBadge);
    footer.append(btnCloseBar, fRight);

    ui.floatTip = el("div", "float-tip mono");
    wrap.append(main, footer, ui.floatTip);
    root.appendChild(wrap);
    (document.querySelector(".monaco-workbench") || document.body).appendChild(host);
  }

  function applyState() {
    const c = state.cfg || {};
    ui.btnJa.textContent = state.lang === "en" ? "Japanese" : "日本語";
    ui.btnJa.classList.toggle("active", state.lang === "ja");
    ui.btnEn.classList.toggle("active", state.lang === "en");
    ui.connBadge.textContent = (state.connected ? t("connOk") : t("connNg")) + " (:" + (c.port || 9222) + ")";
    ui.legCache.textContent = t("legCacheCost");
    ui.legInput.textContent = t("legInput");
    ui.legOutput.textContent = valueMode === "cost" ? t("legOutputCost") : t("legOutputRaw");
    ui.btnInterval.textContent = t("btnInterval");
    ui.btnTokens.textContent = t("modeTokens");
    ui.btnCost.textContent = t("modeCost");
    ui.lblDelim.textContent = t("setDelim");
    if (ui.btnPortCopy.textContent !== t("btnCopied")) ui.btnPortCopy.textContent = t("setPort");
    ui.lblSendKey.textContent = t("setSendKey");
    ui.lblTimer.textContent = t("setTimer");
    ui.lblSec.textContent = t("unitSec");
    ui.lblShow.textContent = t("setShow");
    ui.lblSound.textContent = t("setSound");
    ui.lblGuard.textContent = t("setGuard");
    ui.lblIn.textContent = t("setIn");
    ui.lblOut.textContent = t("setOut");
    ui.btnPvCopy.textContent = t("btnCopy");
    ui.btnPvDir.textContent = t("btnOpenDir");

    const nowMs = Date.now();
    const activeEl = root ? root.activeElement : null;
    ui.selDelim.value = c.delimiter || "_";
    if (activeEl !== ui.inPort && nowMs >= portEditLockUntil) {
      ui.inPort.value = c.port || 9222;
    }
    ui.selSendKey.value = c.sendKey || "Ctrl+Enter";
    if (activeEl !== ui.inTimer && nowMs >= timerEditLockUntil) {
      ui.inTimer.value = c.timerSeconds || 280;
    }
    ui.chkShow.checked = Boolean(c.showTimer);
    ui.chkSound.checked = Boolean(c.soundEnabled);
    ui.selVol.value = String(c.volume || 100);
    ui.chkGuardIn.checked = Boolean(c.guardInput);
    ui.chkGuardOut.checked = Boolean(c.guardOutput);
  }

  function renderChart() {
    ui.btnInterval.classList.toggle("active", chartMode === "time");
    ui.btnTokens.classList.toggle("active", valueMode === "tokens");
    ui.btnCost.classList.toggle("active", valueMode === "cost");
    ui.legOutput.textContent = valueMode === "cost" ? t("legOutputCost") : t("legOutputRaw");

    while (ui.yAxis.firstChild) ui.yAxis.removeChild(ui.yAxis.firstChild);
    while (ui.chartStage.firstChild) ui.chartStage.removeChild(ui.chartStage.firstChild);
    while (ui.chartLabels.firstChild) ui.chartLabels.removeChild(ui.chartLabels.firstChild);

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
      const tick = el("div");
      tick.style.cssText = "position:absolute;right:0;bottom:" + px + "px;width:" + (isMajor ? 5 : 3) + "px;border-top:1px solid " + (isMajor ? "var(--fg)" : "var(--border)") + ";pointer-events:none;";
      ui.yAxis.appendChild(tick);
      if (hasLabel) {
        const lbl = el("span", "", val + "k");
        lbl.style.cssText = "position:absolute;right:6px;bottom:" + px + "px;transform:translateY(50%);font-size:" + (isMajor ? "9.5px;font-weight:700;color:var(--fg);" : "8.5px;");
        ui.yAxis.appendChild(lbl);
      }
      if (hasLine) {
        const line = el("div");
        line.style.cssText = "position:absolute;left:0;right:0;bottom:" + px + "px;border-top:1px dashed " + (isMajor ? "rgba(100,116,139,0.55)" : "var(--border)") + ";pointer-events:none;z-index:6;";
        ui.chartStage.appendChild(line);
      }
    });

    const bandBg = computeBandBg();
    ui.chartLabels.style.background = bandBg;

    const useCalls = chartMode === "time" && Array.isArray(state.calls) && state.calls.length > 0;
    const list = useCalls ? state.calls : (Array.isArray(state.turns) ? state.turns : []);
    ui.chartStage.appendChild(el("div", "spacer"));
    ui.chartLabels.appendChild(el("div", "spacer"));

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
          const prevCyItem = cycles[cIdx - 1].items[cycles[cIdx - 1].items.length - 1].item;
          const gapModel = first.model || (prevCyItem && prevCyItem.model) || "";
          const gEl = el("div", "gap-col");
          gEl.style.cssText = "width:" + gPx + "px;height:" + STAGE_H + "px;";
          const gTxt = (gapModel ? ("[" + gapModel + "]" + String.fromCharCode(10)) : "") + "#" + cy.prevN + "→#" + first.n + "  " + fmtMSS(cy.flushGap);
          gEl.addEventListener("mouseenter", e => showTip(gTxt, e));
          gEl.addEventListener("mousemove", e => showTip(gTxt, e));
          gEl.addEventListener("mouseleave", hideTip);
          ui.chartStage.appendChild(gEl);

          const sameModel = modelGroup(prevCyItem.model) && modelGroup(prevCyItem.model) === modelGroup(first.model);
          const gLbl = el("div");
          gLbl.style.cssText = "flex-shrink:0;width:" + gPx + "px;height:10px;background:transparent;";
          if (sameModel && first.model) gLbl.dataset.model = first.model;
          ui.chartLabels.appendChild(gLbl);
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

      const band = el("div", "band");
      band.style.background = bandBg;
      const durLabel = fmtMSS(durSec);
      if (bandWidthPx >= Math.ceil(durLabel.length * 6.5) + 4) {
        band.appendChild(el("div", "band-dur mono", durLabel));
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
            const gapModel = item.model || prev.model || "";
            const gEl = el("div", "gap-col");
            gEl.style.cssText = "width:" + gPx + "px;height:" + BAR_H + "px;";
            const gTxt = (gapModel ? ("[" + gapModel + "]" + String.fromCharCode(10)) : "") + "#" + prev.n + "→#" + item.n + "  " + fmtMSS(gSec);
            gEl.addEventListener("mouseenter", e => showTip(gTxt, e));
            gEl.addEventListener("mousemove", e => showTip(gTxt, e));
            gEl.addEventListener("mouseleave", hideTip);
            band.appendChild(gEl);

            const sameModel = modelGroup(prev.model) && modelGroup(prev.model) === modelGroup(item.model);
            const gLbl = el("div");
            gLbl.style.cssText = "flex-shrink:0;width:" + gPx + "px;height:10px;background:transparent;";
            if (sameModel && item.model) gLbl.dataset.model = item.model;
            ui.chartLabels.appendChild(gLbl);
          }
        }

        const vIn = item.input;
        const vCa = item.cache / 20;
        const vOut = valueMode === "cost" ? (item.output * 5) : item.output;
        const hIn = valToPct(vIn);
        const hCa = valToPct(vCa);
        const hOut = valToPct(vOut);

        const col = el("div", "bar-col");
        const buildBarFill = (val, hPct, baseBg, ov1Bg, ov1Glow, ov2Bg, ov2Glow) => {
          const bf = el("div", "bar-fill");
          bf.style.height = hPct + "%";
          bf.style.background = baseBg;
          if (val > scaleMax * 2) {
            const ov2Pct = valToPct(val - scaleMax * 2);
            const l2 = el("div");
            l2.style.cssText = "position:absolute;bottom:0;left:10%;width:80%;height:" + ov2Pct + "%;background:" + ov2Bg + ";box-shadow:0 0 4px " + ov2Glow + ";pointer-events:none;z-index:1;";
            bf.appendChild(l2);
          }
          if (val > scaleMax) {
            const ov1Pct = valToPct(val - scaleMax);
            const l1 = el("div");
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
          col.append(bIn, bOut, bCa);
          if (Math.max(vOut, vCa) >= vIn && vIn > 0) {
            const eIn = el("div", "bar-edge"); eIn.style.bottom = hIn + "%"; eIn.style.background = "#4ade80"; eIn.style.boxShadow = "0 0 2px rgba(74,222,128,0.85)"; eIn.style.zIndex = "4"; col.appendChild(eIn);
          }
          if (vCa >= vOut && vOut > 0) {
            const eOut = el("div", "bar-edge"); eOut.style.bottom = hOut + "%"; eOut.style.background = "#f87171"; eOut.style.boxShadow = "0 0 2px rgba(248,113,113,0.85)"; eOut.style.zIndex = "5"; col.appendChild(eOut);
          }
        } else {
          bCa.style.zIndex = "1"; bIn.style.zIndex = "2"; bOut.style.zIndex = "3";
          col.append(bCa, bIn, bOut);
          if (Math.max(vIn, vOut) >= vCa && vCa > 0) {
            const eCa = el("div", "bar-edge"); eCa.style.bottom = hCa + "%"; eCa.style.background = "#38bdf8"; eCa.style.boxShadow = "0 0 2px rgba(56,189,248,0.85)"; eCa.style.zIndex = "4"; col.appendChild(eCa);
          }
          if (vOut >= vIn && vIn > 0) {
            const eIn = el("div", "bar-edge"); eIn.style.bottom = hIn + "%"; eIn.style.background = "#4ade80"; eIn.style.boxShadow = "0 0 2px rgba(74,222,128,0.85)"; eIn.style.zIndex = "5"; col.appendChild(eIn);
          }
        }

        const gSuf = (chartMode === "time" && gIdx > 0) ? (" (+" + fmtMSS(item.gapSec || 0) + ")") : "";
        const mSuf = item.model ? (" [" + item.model + "]") : "";
        const tPre = item.time ? (item.time + " ") : "";
        const idLbl = (useCalls && item.sub) ? ("#" + item.n + "-" + item.sub) : ("#" + item.n);
        const bTxt = tPre + idLbl + " C:" + item.cache + "k / In:" + item.input + "k / Out:" + item.output + "k" + gSuf + mSuf;
        const promptFlat = item.prompt ? item.prompt.replace(/\\s+/g, " ").trim() : "";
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

        const showTurnLbl = useCalls
          ? ((item.sub === 1 && item.n % 5 === 0) || (gIdx === list.length - 1 && !(item.sub > 1 && item.n % 5 === 0)))
          : (item.n % 5 === 0 || gIdx === list.length - 1);
        const xl = el("div", "", showTurnLbl ? String(item.n) : "");
        xl.style.cssText = "flex-shrink:0;width:" + BAR_W + "px;height:10px;line-height:1;padding-top:0;text-align:center;overflow:visible;background:transparent;";
        if (item.model) xl.dataset.model = item.model;
        ui.chartLabels.appendChild(xl);
      });

      ui.chartStage.appendChild(band);
    });

    requestAnimationFrame(() => { ui.chartScroll.scrollLeft = ui.chartScroll.scrollWidth; });
  }

  // Sticky Usage Hover Popup on Status Bar ⭕ icon (stays visible until blur / outside click)
  let usageHoverHost = null;
  let usageHoverOpen = false;
  let uhUI = null;
  const hookedSbItems = new WeakSet();

  function buildUsageHoverUI() {
    if (usageHoverHost && usageHoverHost.isConnected) return;
    usageHoverHost = document.createElement("div");
    usageHoverHost.id = "anti-helper-usage-hover";
    usageHoverHost.tabIndex = -1;
    usageHoverHost.style.cssText = "position:fixed;right:12px;bottom:28px;width:max-content;min-width:300px;z-index:2147483645;display:none;outline:none;";
    usageHoverHost.addEventListener("blur", () => {
      if (usageHoverOpen) closeUsageHover();
    });
    usageHoverHost.addEventListener("click", (e) => {
      e.stopPropagation();
      if (usageHoverOpen) closeUsageHover();
    });
    const sr = usageHoverHost.attachShadow({ mode: "open" });
    const st = document.createElement("style");
    st.textContent = \`
      * { box-sizing: border-box; }
      .uh-card {
        background: var(--vscode-editorHoverWidget-background, var(--vscode-editorWidget-background, #ffffff));
        color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground, #1f2937));
        border: 1px solid var(--vscode-editorHoverWidget-border, var(--vscode-widget-border, #cbd5e1));
        border-radius: 7px;
        box-shadow: 0 8px 24px var(--vscode-widget-shadow, rgba(15, 23, 42, 0.22));
        padding: 7px 9px; display: flex; flex-direction: column; gap: 5px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .uh-bars { display: flex; align-items: center; gap: 6px; }
      .uh-bar { position: relative; height: 12px; border-radius: 3px; background: rgba(128, 128, 128, 0.32); overflow: hidden; }
      .uh-seg { position: absolute; top: 0; bottom: 0; left: 0; z-index: 1; }
      .uh-line { position: absolute; left: 0; top: 50%; height: 40%; min-height: 4px; transform: translateY(-50%); z-index: 2; }
      .uh-lbl { position: absolute; left: 4px; top: 50%; transform: translateY(-50%); font-size: 8.5px; line-height: 1; color: #ffffff; text-shadow: 0 0 2px rgba(0,0,0,0.75); font-weight: 600; z-index: 3; pointer-events: none; }
      .uh-meta { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; font-size: 10px; line-height: 1.3; color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground, #475569)); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .uh-tbl { display: grid; grid-template-columns: auto auto auto auto auto auto auto auto auto auto auto; align-items: baseline; row-gap: 1px; }
      .uh-k { text-align: right; font-weight: 500; white-space: nowrap; }
      .uh-c { padding: 0 2px 0 1px; }
      .uh-num { font-family: "Arial Black", "Segoe UI Black", "Verdana", sans-serif; font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; text-align: right; letter-spacing: 0.02em; }
      .uh-pct { font-size: 9.5px; }
      .uh-left { font-size: 9.5px; padding: 0 4px; opacity: 0.85; }
      .uh-u { font-size: 9.5px; padding-right: 3px; opacity: 0.9; }
      .uh-u-last { font-size: 9.5px; opacity: 0.9; }
    \`;
    sr.appendChild(st);

    const card = document.createElement("div"); card.className = "uh-card";
    const bars = document.createElement("div"); bars.className = "uh-bars";
    const mkBar = (flexVal, label, wBg, hBg, hGlow) => {
      const box = document.createElement("div"); box.className = "uh-bar"; box.style.flex = String(flexVal);
      const sw = document.createElement("div"); sw.className = "uh-seg"; sw.style.background = wBg;
      const sh = document.createElement("div"); sh.className = "uh-line"; sh.style.background = hBg; sh.style.boxShadow = "0 0 4px " + hGlow;
      const lb = document.createElement("span"); lb.className = "uh-lbl"; lb.textContent = label;
      box.append(sw, sh, lb);
      return { box, sw, sh };
    };
    const gBar = mkBar(9, "Gemini", barColors.gW, barColors.gH, hexToRgba(barColors.gH, 0.75));
    const cBar = mkBar(3, "Claude", barColors.cW, barColors.cH, hexToRgba(barColors.cH, 0.75));
    bars.append(gBar.box, cBar.box);

    const meta = document.createElement("div"); meta.className = "uh-meta";
    const gTbl = document.createElement("div"); gTbl.className = "uh-tbl";
    const cTbl = document.createElement("div"); cTbl.className = "uh-tbl";
    meta.append(gTbl, cTbl);

    card.append(bars, meta);
    sr.appendChild(card);
    (document.querySelector(".monaco-workbench") || document.body).appendChild(usageHoverHost);
    uhUI = { card, gBar, cBar, gTbl, cTbl };
  }

  const COLOR_STORAGE_KEY = "ah_usage_bar_colors";
  const DEFAULT_BAR_COLORS = { gW: "#508200", gH: "#00CC4A", cW: "#826800", cH: "#FFAE00" };
  function normalizeHex(hex, fallback) {
    const s = String(hex || "").trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{6}$/.test(s)) return "#" + s.toUpperCase();
    return fallback;
  }
  function loadBarColors() {
    try {
      const raw = JSON.parse(localStorage.getItem(COLOR_STORAGE_KEY) || "null");
      if (raw && typeof raw === "object") {
        return {
          gW: normalizeHex(raw.gW, DEFAULT_BAR_COLORS.gW),
          gH: normalizeHex(raw.gH, DEFAULT_BAR_COLORS.gH),
          cW: normalizeHex(raw.cW, DEFAULT_BAR_COLORS.cW),
          cH: normalizeHex(raw.cH, DEFAULT_BAR_COLORS.cH),
        };
      }
    } catch (_) {}
    return Object.assign({}, DEFAULT_BAR_COLORS);
  }
  let barColors = loadBarColors();
  function saveBarColors() {
    try { localStorage.setItem(COLOR_STORAGE_KEY, JSON.stringify(barColors)); } catch (_) {}
  }
  function hexToRgb(hex) {
    const h = normalizeHex(hex, "#000000").slice(1);
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  function rgbToHex(r, g, b) {
    const cl = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
    return "#" + [cl(r), cl(g), cl(b)].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  function hexToRgba(hex, a) {
    const c = hexToRgb(hex);
    return "rgba(" + c.r + "," + c.g + "," + c.b + "," + a + ")";
  }
  function rgbToHsv(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === rn) h = ((gn - bn) / d) % 6;
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
  }
  function hsvToRgb(h, s, v) {
    const hh = ((h % 360) + 360) % 360;
    const c = v * s;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = v - c;
    let r1 = 0, g1 = 0, b1 = 0;
    if (hh < 60) { r1 = c; g1 = x; }
    else if (hh < 120) { r1 = x; g1 = c; }
    else if (hh < 180) { g1 = c; b1 = x; }
    else if (hh < 240) { g1 = x; b1 = c; }
    else if (hh < 300) { r1 = x; b1 = c; }
    else { r1 = c; b1 = x; }
    return {
      r: Math.round((r1 + m) * 255),
      g: Math.round((g1 + m) * 255),
      b: Math.round((b1 + m) * 255),
    };
  }
  function formatResetShort(isoStr) {
    if (!isoStr || typeof isoStr !== "string") return "";
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return "";
    const diffMs = ms - Date.now();
    if (diffMs <= 0) return "0h0m";
    const totalMin = Math.floor(diffMs / 60000);
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    if (d > 0) return d + "d" + h + "h";
    return h + "h" + m + "m";
  }
  function parseResetParts(isoStr) {
    if (!isoStr || typeof isoStr !== "string") return null;
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return null;
    const diffMs = ms - Date.now();
    if (diffMs <= 0) return { d: 0, h: 0, m: 0 };
    const totalMin = Math.floor(diffMs / 60000);
    return {
      d: Math.floor(totalMin / 1440),
      h: Math.floor((totalMin % 1440) / 60),
      m: totalMin % 60,
    };
  }

  const sbBarMap = new Map();
  function renderStatusBarUsage() {
    const u = state.usage || {};
    const wReset = formatResetShort(u.geminiWeeklyReset || u.claudeWeeklyReset);
    const hReset = formatResetShort(u.gemini5hReset || u.claude5hReset);
    const gW = typeof u.geminiWeekly === "number" ? Math.max(0, Math.min(100, u.geminiWeekly)) : 0;
    const gH = typeof u.gemini5h === "number" ? Math.max(0, Math.min(100, u.gemini5h)) : 0;
    const cW = typeof u.claudeWeekly === "number" ? Math.max(0, Math.min(100, u.claudeWeekly)) : 0;
    const cH = typeof u.claude5h === "number" ? Math.max(0, Math.min(100, u.claude5h)) : 0;
    for (const [item, sb] of sbBarMap.entries()) {
      if (!item || !item.isConnected || !sb.wrap.isConnected) {
        sbBarMap.delete(item);
        continue;
      }
      sb.wTxt.textContent = wReset;
      sb.wTxt.style.display = wReset ? "inline" : "none";
      sb.hTxt.textContent = hReset;
      sb.hTxt.style.display = hReset ? "inline" : "none";
      sb.gSw.style.width = gW + "%";
      sb.gSw.style.background = barColors.gW;
      sb.gSh.style.width = gH + "%";
      sb.gSh.style.background = barColors.gH;
      sb.gSh.style.boxShadow = "0 0 3px " + hexToRgba(barColors.gH, 0.75);
      sb.cSw.style.width = cW + "%";
      sb.cSw.style.background = barColors.cW;
      sb.cSh.style.width = cH + "%";
      sb.cSh.style.background = barColors.cH;
      sb.cSh.style.boxShadow = "0 0 3px " + hexToRgba(barColors.cH, 0.75);
    }
  }

  function renderUsageHover() {
    if (!uhUI) return;
    const u = state.usage || {};
    const apply = (barObj, wPct, hPct, wCol, hCol) => {
      const w = typeof wPct === "number" ? Math.max(0, Math.min(100, wPct)) : 0;
      const h = typeof hPct === "number" ? Math.max(0, Math.min(100, hPct)) : 0;
      barObj.sw.style.width = w + "%";
      barObj.sw.style.background = wCol;
      barObj.sh.style.width = h + "%";
      barObj.sh.style.background = hCol;
      barObj.sh.style.boxShadow = "0 0 4px " + hexToRgba(hCol, 0.75);
    };
    apply(uhUI.gBar, u.geminiWeekly, u.gemini5h, barColors.gW, barColors.gH);
    apply(uhUI.cBar, u.claudeWeekly, u.claude5h, barColors.cW, barColors.cH);
    const fillTbl = (tbl, name, wPct, wIso, hPct, hIso) => {
      while (tbl.firstChild) tbl.removeChild(tbl.firstChild);
      const addRow = (lbl, pct, iso) => {
        const p = parseResetParts(iso);
        const mk = (cls, txt) => { const s = document.createElement("span"); s.className = cls; s.textContent = txt; return s; };
        tbl.append(
          mk("uh-k", lbl),
          mk("uh-c", ":"),
          mk("uh-num", typeof pct === "number" ? String(pct) : "-"),
          mk("uh-pct", "%"),
          mk("uh-left", p ? "left" : ""),
          mk("uh-num", p && p.d > 0 ? String(p.d) : ""),
          mk("uh-u", p && p.d > 0 ? "d" : ""),
          mk("uh-num", p ? String(p.h) : ""),
          mk("uh-u", p ? "h" : ""),
          mk("uh-num", p ? String(p.m) : ""),
          mk("uh-u-last", p ? "m" : "")
        );
      };
      addRow(name + " W", wPct, wIso);
      addRow("5h", hPct, hIso);
    };
    fillTbl(uhUI.gTbl, "Gemini", u.geminiWeekly, u.geminiWeeklyReset, u.gemini5h, u.gemini5hReset);
    fillTbl(uhUI.cTbl, "Claude", u.claudeWeekly, u.claudeWeeklyReset, u.claude5h, u.claude5hReset);
  }

  function applyColorsEverywhere() {
    renderStatusBarUsage();
    if (uhUI) renderUsageHover();
  }

  let colorPickerHost = null;
  let colorPickerOpen = false;
  let cpUI = null;
  let cpSlot = "gW";
  let cpHsv = rgbToHsv(80, 130, 0);

  function buildColorPickerUI() {
    if (colorPickerHost && colorPickerHost.isConnected) return;
    colorPickerHost = document.createElement("div");
    colorPickerHost.id = "anti-helper-color-picker";
    colorPickerHost.tabIndex = -1;
    colorPickerHost.style.cssText = "position:fixed;right:12px;bottom:28px;width:380px;z-index:2147483646;display:none;outline:none;";
    const sr = colorPickerHost.attachShadow({ mode: "open" });
    const st = document.createElement("style");
    st.textContent = \`
      * { box-sizing: border-box; }
      .cp-card {
        background: var(--vscode-editorWidget-background, var(--vscode-editor-background, #ffffff));
        color: var(--vscode-editorWidget-foreground, var(--vscode-foreground, #1f2937));
        border: 1px solid var(--vscode-widget-border, #cbd5e1); border-radius: 9px;
        box-shadow: 0 10px 28px var(--vscode-widget-shadow, rgba(15, 23, 42, 0.25));
        padding: 12px; display: flex; flex-direction: column; gap: 10px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        user-select: none;
      }
      .cp-main { display: flex; align-items: stretch; gap: 10px; }
      .cp-sq-wrap {
        position: relative; width: 168px; height: 168px; flex-shrink: 0;
        border-radius: 6px; overflow: hidden; border: 1px solid var(--vscode-widget-border, #d1d5db); cursor: crosshair;
      }
      .cp-sq-wrap canvas { display: block; width: 168px; height: 168px; }
      .cp-cursor {
        position: absolute; width: 14px; height: 14px; border-radius: 50%;
        border: 2px solid #1f2937; box-shadow: 0 0 0 1.5px rgba(255,255,255,0.9);
        transform: translate(-50%, -50%); pointer-events: none;
      }
      .cp-preview {
        width: 26px; height: 168px; flex-shrink: 0; border-radius: 6px;
        border: 1px solid var(--vscode-widget-border, rgba(15,23,42,0.18));
      }
      .cp-val-wrap {
        position: relative; width: 18px; height: 168px; flex-shrink: 0;
        display: flex; justify-content: center; cursor: ns-resize;
      }
      .cp-val-track {
        width: 10px; height: 100%; border-radius: 5px;
        border: 1px solid var(--vscode-widget-border, rgba(15,23,42,0.12));
      }
      .cp-val-thumb {
        position: absolute; left: 50%; width: 16px; height: 16px; border-radius: 50%;
        background: #111827; border: 3px solid #ffffff;
        box-shadow: 0 1px 4px rgba(0,0,0,0.45);
        transform: translate(-50%, -50%); pointer-events: none;
      }
      .cp-fields {
        display: flex; flex-direction: column; justify-content: flex-start;
        gap: 8px; flex-shrink: 0;
      }
      .cp-in {
        width: 74px; height: 28px; padding: 0 6px; font-size: 11.5px;
        border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, #cbd5e1));
        border-radius: 5px;
        background: var(--vscode-input-background, #ffffff);
        color: var(--vscode-input-foreground, var(--vscode-foreground, #111827));
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        outline: none;
      }
      .cp-in:focus { border-color: var(--vscode-focusBorder, #3b82f6); }
      .cp-rgb-row { display: flex; align-items: center; gap: 6px; }
      .cp-rgb-row .cp-in { width: 74px; }
      .cp-rgb-lbl { font-size: 12px; font-weight: 600; color: var(--vscode-descriptionForeground, #334155); width: 14px; text-align: left; }
      .cp-radios {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding-top: 8px; border-top: 1px solid var(--vscode-widget-border, #e2e8f0);
        font-size: 11px; color: var(--vscode-foreground, #1e293b);
      }
      .cp-radios-left { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
      .cp-rgrp { display: flex; align-items: center; gap: 5px; }
      .cp-rgrp-name { font-weight: 700; color: var(--vscode-descriptionForeground, #475569); font-size: 11px; }
      .cp-radio-lbl { display: inline-flex; align-items: center; gap: 2px; cursor: pointer; font-weight: 600; }
      .cp-radio-lbl input { margin: 0; cursor: pointer; accent-color: var(--vscode-button-background, #2563eb); }
      .cp-foot { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-shrink: 0; }
      .cp-btn {
        padding: 3px 9px; border-radius: 5px; font-size: 11px; cursor: pointer;
        border: 1px solid var(--vscode-widget-border, #cbd5e1);
        background: var(--vscode-button-secondaryBackground, #f8fafc);
        color: var(--vscode-button-secondaryForeground, var(--vscode-foreground, #1e293b));
        font-weight: 600;
      }
      .cp-btn:hover { background: var(--vscode-button-secondaryHoverBackground, var(--vscode-list-hoverBackground, #e2e8f0)); }
      .cp-btn-ok {
        border-color: var(--vscode-button-background, #2563eb);
        background: var(--vscode-button-background, #2563eb);
        color: var(--vscode-button-foreground, #ffffff);
      }
      .cp-btn-ok:hover { background: var(--vscode-button-hoverBackground, #1d4ed8); }
    \`;
    sr.appendChild(st);

    const card = document.createElement("div"); card.className = "cp-card";
    const main = document.createElement("div"); main.className = "cp-main";

    const sqWrap = document.createElement("div"); sqWrap.className = "cp-sq-wrap";
    const canvas = document.createElement("canvas");
    canvas.width = 168; canvas.height = 168;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const gradH = ctx.createLinearGradient(0, 0, 168, 0);
      gradH.addColorStop(0 / 6, "#ff0000");
      gradH.addColorStop(1 / 6, "#ffff00");
      gradH.addColorStop(2 / 6, "#00ff00");
      gradH.addColorStop(3 / 6, "#00ffff");
      gradH.addColorStop(4 / 6, "#0000ff");
      gradH.addColorStop(5 / 6, "#ff00ff");
      gradH.addColorStop(6 / 6, "#ff0000");
      ctx.fillStyle = gradH;
      ctx.fillRect(0, 0, 168, 168);
      const gradS = ctx.createLinearGradient(0, 0, 0, 168);
      gradS.addColorStop(0, "rgba(255,255,255,0)");
      gradS.addColorStop(1, "rgba(255,255,255,1)");
      ctx.fillStyle = gradS;
      ctx.fillRect(0, 0, 168, 168);
    }
    const cursor = document.createElement("div"); cursor.className = "cp-cursor";
    sqWrap.append(canvas, cursor);

    const preview = document.createElement("div"); preview.className = "cp-preview";

    const valWrap = document.createElement("div"); valWrap.className = "cp-val-wrap";
    const valTrack = document.createElement("div"); valTrack.className = "cp-val-track";
    const valThumb = document.createElement("div"); valThumb.className = "cp-val-thumb";
    valWrap.append(valTrack, valThumb);

    const fields = document.createElement("div"); fields.className = "cp-fields";
    const inHex = document.createElement("input"); inHex.className = "cp-in"; inHex.type = "text"; inHex.maxLength = 7;
    const mkRgb = (lblTxt) => {
      const row = document.createElement("div"); row.className = "cp-rgb-row";
      const inp = document.createElement("input"); inp.className = "cp-in"; inp.type = "number"; inp.min = "0"; inp.max = "255";
      const lbl = document.createElement("span"); lbl.className = "cp-rgb-lbl"; lbl.textContent = lblTxt;
      row.append(inp, lbl);
      return { row, inp };
    };
    const fR = mkRgb("R");
    const fG = mkRgb("G");
    const fB = mkRgb("B");
    fields.append(inHex, fR.row, fG.row, fB.row);

    main.append(sqWrap, preview, valWrap, fields);

    const radios = document.createElement("div"); radios.className = "cp-radios";
    const radioInputs = {};
    const mkRadio = (slotKey, labelTxt) => {
      const lbl = document.createElement("label"); lbl.className = "cp-radio-lbl";
      const inp = document.createElement("input"); inp.type = "radio"; inp.name = "ah_cp_slot"; inp.value = slotKey;
      inp.checked = slotKey === cpSlot;
      inp.addEventListener("change", () => {
        if (!inp.checked) return;
        cpSlot = slotKey;
        loadSlotIntoPicker();
      });
      const sp = document.createElement("span"); sp.textContent = labelTxt;
      lbl.append(inp, sp);
      radioInputs[slotKey] = inp;
      return lbl;
    };
    const radiosLeft = document.createElement("div"); radiosLeft.className = "cp-radios-left";
    const grpG = document.createElement("div"); grpG.className = "cp-rgrp";
    const grpGN = document.createElement("span"); grpGN.className = "cp-rgrp-name"; grpGN.textContent = "Gemini";
    grpG.append(grpGN, mkRadio("gW", "w"), mkRadio("gH", "5h"));
    const grpC = document.createElement("div"); grpC.className = "cp-rgrp";
    const grpCN = document.createElement("span"); grpCN.className = "cp-rgrp-name"; grpCN.textContent = "Claude";
    grpC.append(grpCN, mkRadio("cW", "w"), mkRadio("cH", "5h"));
    radiosLeft.append(grpG, grpC);

    const foot = document.createElement("div"); foot.className = "cp-foot";
    const btnDef = document.createElement("button"); btnDef.type = "button"; btnDef.className = "cp-btn"; btnDef.textContent = "Default";
    const btnOk = document.createElement("button"); btnOk.type = "button"; btnOk.className = "cp-btn cp-btn-ok"; btnOk.textContent = "OK";
    foot.append(btnDef, btnOk);
    radios.append(radiosLeft, foot);

    card.append(main, radios);
    sr.appendChild(card);
    (document.querySelector(".monaco-workbench") || document.body).appendChild(colorPickerHost);
    cpUI = { sqWrap, cursor, preview, valWrap, valTrack, valThumb, inHex, inR: fR.inp, inG: fG.inp, inB: fB.inp, radioInputs };

    const syncPickerVisuals = (skipInputs) => {
      const rgb = hsvToRgb(cpHsv.h, cpHsv.s, cpHsv.v);
      const fullRgb = hsvToRgb(cpHsv.h, cpHsv.s, 1);
      const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
      const fullHex = rgbToHex(fullRgb.r, fullRgb.g, fullRgb.b);
      cpUI.cursor.style.left = Math.max(0, Math.min(168, (cpHsv.h / 360) * 168)) + "px";
      cpUI.cursor.style.top = Math.max(0, Math.min(168, (1 - cpHsv.s) * 168)) + "px";
      cpUI.preview.style.background = hex;
      cpUI.valTrack.style.background = "linear-gradient(to bottom, " + fullHex + " 0%, #000000 100%)";
      cpUI.valThumb.style.top = Math.max(0, Math.min(168, (1 - cpHsv.v) * 168)) + "px";
      if (!skipInputs) {
        cpUI.inHex.value = hex;
        cpUI.inR.value = String(rgb.r);
        cpUI.inG.value = String(rgb.g);
        cpUI.inB.value = String(rgb.b);
      }
      barColors[cpSlot] = hex;
      saveBarColors();
      applyColorsEverywhere();
    };

    const loadSlotIntoPicker = () => {
      const rgb = hexToRgb(barColors[cpSlot]);
      cpHsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      for (const k of Object.keys(cpUI.radioInputs)) { cpUI.radioInputs[k].checked = (k === cpSlot); }
      syncPickerVisuals(false);
    };
    cpUI.loadSlotIntoPicker = loadSlotIntoPicker;

    const updateFromSquare = (ev) => {
      const r = cpUI.sqWrap.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      const ny = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      cpHsv.h = nx * 360;
      cpHsv.s = 1 - ny;
      syncPickerVisuals(false);
    };
    let sqDrag = false;
    cpUI.sqWrap.addEventListener("pointerdown", (ev) => {
      sqDrag = true;
      try { cpUI.sqWrap.setPointerCapture(ev.pointerId); } catch (_) {}
      updateFromSquare(ev);
    });
    cpUI.sqWrap.addEventListener("pointermove", (ev) => { if (sqDrag) updateFromSquare(ev); });
    cpUI.sqWrap.addEventListener("pointerup", () => { sqDrag = false; });
    cpUI.sqWrap.addEventListener("pointercancel", () => { sqDrag = false; });

    const updateFromVal = (ev) => {
      const r = cpUI.valWrap.getBoundingClientRect();
      const ny = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      cpHsv.v = 1 - ny;
      syncPickerVisuals(false);
    };
    let valDrag = false;
    cpUI.valWrap.addEventListener("pointerdown", (ev) => {
      valDrag = true;
      try { cpUI.valWrap.setPointerCapture(ev.pointerId); } catch (_) {}
      updateFromVal(ev);
    });
    cpUI.valWrap.addEventListener("pointermove", (ev) => { if (valDrag) updateFromVal(ev); });
    cpUI.valWrap.addEventListener("pointerup", () => { valDrag = false; });
    cpUI.valWrap.addEventListener("pointercancel", () => { valDrag = false; });

    const onRgbInput = () => {
      const r = Math.max(0, Math.min(255, parseInt(cpUI.inR.value, 10) || 0));
      const g = Math.max(0, Math.min(255, parseInt(cpUI.inG.value, 10) || 0));
      const b = Math.max(0, Math.min(255, parseInt(cpUI.inB.value, 10) || 0));
      cpHsv = rgbToHsv(r, g, b);
      const hex = rgbToHex(r, g, b);
      cpUI.inHex.value = hex;
      syncPickerVisuals(true);
    };
    cpUI.inR.addEventListener("input", onRgbInput);
    cpUI.inG.addEventListener("input", onRgbInput);
    cpUI.inB.addEventListener("input", onRgbInput);
    cpUI.inHex.addEventListener("input", () => {
      const cleaned = String(cpUI.inHex.value || "").trim().replace(/^#/, "");
      if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return;
      const rgb = hexToRgb("#" + cleaned);
      cpHsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      cpUI.inR.value = String(rgb.r);
      cpUI.inG.value = String(rgb.g);
      cpUI.inB.value = String(rgb.b);
      syncPickerVisuals(true);
    });

    btnDef.addEventListener("click", () => {
      barColors = Object.assign({}, DEFAULT_BAR_COLORS);
      saveBarColors();
      loadSlotIntoPicker();
    });
    btnOk.addEventListener("click", () => {
      saveBarColors();
      closeColorPicker();
    });
  }

  function openColorPickerAt(anchorEl) {
    if (usageHoverOpen) closeUsageHover();
    if (visible) closeMainPanel();
    buildColorPickerUI();
    cpUI.loadSlotIntoPicker();
    colorPickerOpen = true;
    colorPickerHost.style.display = "block";
    if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
      const r = anchorEl.getBoundingClientRect();
      const w = 380;
      let left = r.left + r.width / 2 - w / 2;
      left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
      const bottom = Math.max(26, window.innerHeight - r.top + 6);
      colorPickerHost.style.left = Math.round(left) + "px";
      colorPickerHost.style.right = "auto";
      colorPickerHost.style.bottom = Math.round(bottom) + "px";
    }
    try { colorPickerHost.focus({ preventScroll: true }); } catch (_) {}
  }

  function closeColorPicker() {
    colorPickerOpen = false;
    if (colorPickerHost) colorPickerHost.style.display = "none";
  }

  function openUsageHoverAt(anchorEl) {
    if (visible || colorPickerOpen) return;
    buildUsageHoverUI();
    renderUsageHover();
    usageHoverOpen = true;
    post({ type: "refreshUsage" });
    usageHoverHost.style.display = "block";
    if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
      const r = anchorEl.getBoundingClientRect();
      const w = usageHoverHost.offsetWidth || 300;
      let left = r.left + r.width / 2 - w / 2;
      left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
      const bottom = Math.max(26, window.innerHeight - r.top + 6);
      usageHoverHost.style.left = Math.round(left) + "px";
      usageHoverHost.style.right = "auto";
      usageHoverHost.style.bottom = Math.round(bottom) + "px";
    }
    try { usageHoverHost.focus({ preventScroll: true }); } catch (_) {}
  }

  function closeUsageHover() {
    usageHoverOpen = false;
    if (usageHoverHost) usageHoverHost.style.display = "none";
  }

  function closeMainPanel() {
    if (!visible) return;
    visible = false;
    if (host) host.style.display = "none";
    post({ type: "closePanel" });
  }

  window.__antiHelperUhApi = {
    isOpen: () => usageHoverOpen,
    getHost: () => usageHoverHost,
    close: closeUsageHover,
    isCpOpen: () => colorPickerOpen,
    getCpHost: () => colorPickerHost,
    closeCp: closeColorPicker,
    isMainOpen: () => visible,
    getMainHost: () => host,
    closeMain: closeMainPanel,
  };

  function mountStatusBarWidget(item) {
    const target = item.querySelector("a.statusbar-item-label") || item;
    for (const ch of Array.from(target.childNodes)) {
      if (ch.nodeType === 3 && (ch.textContent || "").trim() === "⭕") {
        ch.textContent = "";
      } else if (ch.nodeType === 1 && !ch.classList.contains("ah-sb-usage-wrap")) {
        if ((ch.textContent || "").trim() === "⭕") ch.style.display = "none";
      }
    }
    if (sbBarMap.has(item) && sbBarMap.get(item).wrap.isConnected) return;
    const wrap = document.createElement("span");
    wrap.className = "ah-sb-usage-wrap";
    wrap.style.cssText = "display:inline-flex;align-items:center;gap:4px;vertical-align:middle;line-height:1;";
    const wTxt = document.createElement("span");
    wTxt.style.cssText = "font-size:10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;opacity:0.9;white-space:nowrap;";
    const bars = document.createElement("span");
    bars.style.cssText = "display:inline-flex;align-items:center;gap:2px;width:144px;height:10px;vertical-align:middle;";
    const mkMini = (flexVal) => {
      const box = document.createElement("span");
      box.style.cssText = "position:relative;display:block;height:10px;border-radius:2px;background:rgba(128,128,128,0.35);overflow:hidden;flex:" + flexVal + ";";
      const sw = document.createElement("span");
      sw.style.cssText = "position:absolute;top:0;bottom:0;left:0;z-index:1;";
      const sh = document.createElement("span");
      sh.style.cssText = "position:absolute;left:0;top:50%;height:40%;min-height:3px;transform:translateY(-50%);z-index:2;";
      box.append(sw, sh);
      return { box, sw, sh };
    };
    const gMini = mkMini(9);
    const cMini = mkMini(1);
    bars.append(gMini.box, cMini.box);
    const hTxt = document.createElement("span");
    hTxt.style.cssText = "font-size:10px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;opacity:0.9;white-space:nowrap;";
    wrap.append(wTxt, bars, hTxt);
    target.appendChild(wrap);
    sbBarMap.set(item, { wrap, wTxt, hTxt, gSw: gMini.sw, gSh: gMini.sh, cSw: cMini.sw, cSh: cMini.sh });
  }

  function hookStatusBarIcon() {
    const items = document.querySelectorAll(".statusbar-item");
    for (const item of items) {
      const id = String(item.id || "").toLowerCase();
      const txt = (item.textContent || "").trim();
      const isOurs = id.includes("anti-helper") || txt === "⭕" || Boolean(item.querySelector(".ah-sb-usage-wrap"));
      if (!isOurs) continue;
      if (txt === "❓") continue;
      mountStatusBarWidget(item);
      if (!hookedSbItems.has(item)) {
        hookedSbItems.add(item);
        item.addEventListener("mouseenter", () => {
          openUsageHoverAt(item);
        });
        item.addEventListener("contextmenu", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          openColorPickerAt(item);
        }, true);
      }
    }
    renderStatusBarUsage();
  }

  if (window.__antiHelperUhDismissVer !== 5) {
    window.__antiHelperUhDismissVer = 5;
    if (window.__antiHelperUhDismissTimer) {
      try { clearInterval(window.__antiHelperUhDismissTimer); } catch (_) {}
    }
    const isStatusBarIcon = (path) => {
      for (const elNode of path) {
        if (elNode && elNode.classList && elNode.classList.contains("statusbar-item")) {
          const id = String(elNode.id || "").toLowerCase();
          if (id.includes("anti-helper") || (elNode.textContent || "").trim() === "⭕" || elNode.querySelector(".ah-sb-usage-wrap")) return true;
        }
      }
      return false;
    };
    const isInsideElOrIcon = (e, targetHost) => {
      const path = typeof e.composedPath === "function" ? e.composedPath() : [];
      if (targetHost && path.includes(targetHost)) return true;
      return isStatusBarIcon(path);
    };
    const closeIfOpen = () => {
      const api = window.__antiHelperUhApi;
      if (api && api.isOpen()) api.close();
      if (api && api.isCpOpen && api.isCpOpen()) api.closeCp();
    };
    document.addEventListener("pointerdown", (e) => {
      const api = window.__antiHelperUhApi;
      if (!api) return;
      if (api.isOpen() && !isInsideElOrIcon(e, api.getHost())) api.close();
      if (api.isCpOpen && api.isCpOpen() && !isInsideElOrIcon(e, api.getCpHost())) api.closeCp();
      if (api.isMainOpen() && !isInsideElOrIcon(e, api.getMainHost())) api.closeMain();
    }, true);
    document.addEventListener("focusin", (e) => {
      const api = window.__antiHelperUhApi;
      if (!api || !document.hasFocus()) return;
      if (api.isOpen() && !isInsideElOrIcon(e, api.getHost())) api.close();
      if (api.isCpOpen && api.isCpOpen() && !isInsideElOrIcon(e, api.getCpHost())) api.closeCp();
      if (api.isMainOpen() && !isInsideElOrIcon(e, api.getMainHost())) api.closeMain();
    }, true);
    window.addEventListener("blur", closeIfOpen);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeIfOpen();
    }, true);
    window.__antiHelperUhDismissTimer = setInterval(() => {
      const api = window.__antiHelperUhApi;
      if (!api) return;
      const ae = document.activeElement;
      if (api.isOpen() && document.hasFocus()) {
        const h = api.getHost();
        if (ae && ae !== h && ae !== document.body && (ae.tagName === "IFRAME" || ae.tagName === "WEBVIEW")) {
          api.close();
        }
      }
      if (api.isCpOpen && api.isCpOpen()) {
        const ch = api.getCpHost();
        if (!document.hasFocus() || (ae && ae !== ch && ae !== document.body && (ae.tagName === "IFRAME" || ae.tagName === "WEBVIEW"))) {
          api.closeCp();
        }
      }
      if (api.isMainOpen() && document.hasFocus()) {
        const mh = api.getMainHost();
        if (ae && ae !== mh && ae !== document.body && (ae.tagName === "IFRAME" || ae.tagName === "WEBVIEW")) {
          api.closeMain();
        }
      }
    }, 150);
  }

  function parseCssColorRgb(str) {
    const s = String(str || "").trim();
    if (!s || s === "transparent") return null;
    if (s.startsWith("#")) {
      const h = s.slice(1);
      if (h.length === 3 || h.length === 4) {
        return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
      }
      if (h.length === 6 || h.length === 8) {
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
      }
      return null;
    }
    const lp = s.indexOf("("), rp = s.indexOf(")");
    if (lp >= 0 && rp > lp) {
      const parts = s.slice(lp + 1, rp).split(",").map(v => parseFloat(v.trim()));
      if (parts.length >= 4 && parts[3] === 0) return null;
      if (parts.length >= 3 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && Number.isFinite(parts[2])) {
        return [Math.round(parts[0]), Math.round(parts[1]), Math.round(parts[2])];
      }
    }
    return null;
  }
  function computeBandBg() {
    let rgb = null;
    try {
      const wb = document.querySelector(".monaco-workbench") || document.body;
      const wbStyle = wb ? getComputedStyle(wb) : null;
      const candidates = [
        wbStyle ? wbStyle.getPropertyValue("--vscode-editor-background") : "",
        host ? getComputedStyle(host).backgroundColor : "",
        wbStyle ? wbStyle.backgroundColor : "",
      ];
      for (const c of candidates) {
        rgb = parseCssColorRgb(c);
        if (rgb) break;
      }
    } catch (_) {}
    const r = rgb ? rgb[0] : 255;
    const g = rgb ? rgb[1] : 255;
    const b = rgb ? rgb[2] : 255;
    let gray;
    if (r === g && g === b) {
      gray = r < 128 ? Math.min(255, r + 20) : Math.max(0, r - 20);
    } else {
      gray = Math.max(0, Math.min(255, Math.round((r + g + b) / 3)));
    }
    return "rgb(" + gray + ", " + gray + ", " + gray + ")";
  }

  let lastChartSig = "";
  window.__antiHelperFloatSync = (_unusedHtml, isOpen, payload) => {
    if (!host || !host.isConnected) buildUI();
    if (payload && payload.usage) {
      state.usage = payload.usage;
    }
    hookStatusBarIcon();
    if (usageHoverOpen) renderUsageHover();
    const acts = window.__antiHelperFloatActions.splice(0, window.__antiHelperFloatActions.length);
    const hasPendingClose = acts.some(a => a && a.type === "closePanel");
    const hasPendingLang = acts.findLast ? acts.findLast(a => a && a.type === "updateConfig" && a.key === "language") : null;
    const wasVisible = visible;
    if (hasPendingClose) {
      visible = false;
    } else {
      visible = Boolean(isOpen);
    }
    if (visible && usageHoverOpen) closeUsageHover();
    if (visible && colorPickerOpen) closeColorPicker();
    host.style.display = visible ? "block" : "none";
    if (!wasVisible && visible) {
      try { host.focus({ preventScroll: true }); } catch (_) {}
    }
    if (visible && payload) {
      const prevConvId = state.convId || "";
      const nextPayload = Object.assign({}, payload);
      if (hasPendingLang) nextPayload.lang = hasPendingLang.value;
      state = Object.assign({}, state, nextPayload);
      if (
        typeof nextPayload.convId === "string" &&
        prevConvId &&
        nextPayload.convId !== prevConvId &&
        selectedTurn !== null
      ) {
        togglePromptViewer(null);
      }
      applyState();
      const sig = [
        state.lang,
        state.convId || "",
        state.transcriptRev || 0,
        state.turns ? state.turns.length : 0,
        state.calls ? state.calls.length : 0,
        state.turns && state.turns.length ? state.turns[state.turns.length - 1].n : 0,
        computeBandBg(),
      ].join(":");
      if (sig !== lastChartSig) {
        lastChartSig = sig;
        renderChart();
      }
    }
    return { visible, actions: acts };
  };

  return "mounted";
})();`;
}

module.exports = { buildFloatingHostJs };
