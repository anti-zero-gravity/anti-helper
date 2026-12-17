"use strict";

function buildFloatingHostJs() {
  return `(() => {
  const HOST_VER = 22;
  if (Number(window.__antiHelperFloatVer || 0) >= HOST_VER) return "already_mounted";
  window.__antiHelperFloatVer = HOST_VER;

  const prevFrame = document.getElementById("anti-helper-float-frame");
  if (prevFrame) prevFrame.remove();
  const prevHost = document.getElementById("anti-helper-float-host");
  if (prevHost) prevHost.remove();
  const prevUsageHover = document.getElementById("anti-helper-usage-hover");
  if (prevUsageHover) prevUsageHover.remove();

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
    tip.appendChild(el("div", "tip-head", text));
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
      "z-index:99999;border:1px solid rgba(148,163,184,0.55);border-radius:10px;" +
      "box-shadow:0 12px 32px rgba(0,0,0,0.28);background:#ffffff;overflow:hidden;outline:none;";
    root = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = \`
      :host {
        --bg: #ffffff; --fg: #1e293b; --muted: #64748b; --card: #f8fafc;
        --border: rgba(148, 163, 184, 0.38); --primary: #2563eb; --primary-fg: #ffffff;
        --input-bg: #ffffff;
        font-family: "Segoe UI", system-ui, sans-serif; font-size: 12px; color: var(--fg);
      }
      * { box-sizing: border-box; }
      .wrap { display: flex; flex-direction: column; max-height: calc(100vh - 50px); background: var(--bg); }
      .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
      .muted { color: var(--muted); }
      main { padding: 4px 10px 4px; display: flex; flex-direction: column; gap: 4px; overflow-y: auto; }
      .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
      .card-header { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 3px 8px; border-bottom: 1px solid var(--border); flex-wrap: wrap; min-height: 22px; }
      .header-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .title { font-weight: 600; font-size: 11px; }
      .legend { display: inline-flex; align-items: center; gap: 7px; font-size: 10px; }
      .legend-item { display: inline-flex; align-items: center; gap: 3px; }
      .swatch { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
      .swatch-split { width: 13px; height: 9px; border-radius: 2px; display: inline-block; border: 1px solid var(--border); background: linear-gradient(90deg, rgb(245, 240, 240) 50%, rgb(240, 240, 245) 50%); }
      .btn-group-right { display: inline-flex; align-items: center; gap: 5px; margin-left: auto; }
      .btn { padding: 1px 6px; font-size: 10px; line-height: 1.25; border-radius: 4px; border: 1px solid var(--border); background: var(--bg); color: var(--fg); cursor: pointer; white-space: nowrap; }
      .btn.active { background: var(--primary); color: var(--primary-fg); border-color: var(--primary); }
      .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; background: var(--bg); }
      .seg .btn { border: none; border-radius: 0; }
      .chart-wrap { display: flex; align-items: stretch; padding: 0 10px 2px 4px; background: #ffffff; }
      .y-axis { position: relative; flex-shrink: 0; width: 38px; height: 160px; border-right: 1px solid var(--border); font-size: 9.5px; color: var(--muted); user-select: none; }
      .chart-scroll { flex: 1; min-width: 0; overflow-x: auto; cursor: grab; user-select: none; scrollbar-width: none; }
      .chart-scroll::-webkit-scrollbar { display: none; }
      .chart-stage { position: relative; display: flex; align-items: flex-end; gap: 0; min-width: 100%; width: max-content; height: 160px; border-bottom: 1px solid var(--border); }
      .chart-labels { display: flex; align-items: center; gap: 0; min-width: 100%; width: max-content; padding-top: 0; font-size: 8.5px; color: var(--muted); }
      .spacer { flex: 1; min-width: 0; }
      .band { position: relative; flex-shrink: 0; display: flex; align-items: flex-end; height: 160px; }
      .band-dur { position: absolute; top: 1px; left: 0; right: 0; z-index: 8; color: #111827; font-size: 9px; line-height: 1; white-space: nowrap; text-align: center; pointer-events: none; }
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
      .usage-row { display: flex; align-items: center; gap: 6px; padding: 0 2px; }
      .usage-bar { position: relative; height: 11px; border-radius: 3px; background: #d1d5db; overflow: hidden; }
      .usage-seg { position: absolute; top: 0; bottom: 0; }
      .usage-5h-line { position: absolute; left: 0; top: 50%; height: 40%; min-height: 4px; transform: translateY(-50%); z-index: 2; pointer-events: none; }
      .usage-lbl { position: absolute; left: 4px; top: 50%; transform: translateY(-50%); font-size: 8.5px; line-height: 1; color: #ffffff; text-shadow: 0 0 2px rgba(0, 0, 0, 0.75); font-weight: 600; pointer-events: none; z-index: 3; opacity: 0.92; }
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
      .spacebar-close:hover { background: #e2e8f0; }
      .spacebar-pill { width: 42px; height: 3px; border-radius: 999px; background: #64748b; opacity: 0.65; pointer-events: none; }
      .brand-right { display: flex; align-items: center; justify-content: flex-end; gap: 6px; font-weight: 600; font-size: 11px; flex-shrink: 0; }
      .badge { font-size: 10.5px; font-weight: 500; color: var(--muted); }
      .float-tip { display: none; position: fixed; z-index: 100000; pointer-events: none; padding: 5px 8px; border-radius: 6px; background: var(--card); border: 1px solid var(--border); color: var(--fg); box-shadow: 0 4px 12px rgba(0,0,0,0.18); transform: translate(-50%, -100%); max-width: min(640px, calc(100vw - 24px)); }
      .tip-head { white-space: nowrap; }
      .tip-prompt { margin-top: 3px; font-size: 11px; line-height: 1.35; color: rgb(0, 0, 0); white-space: normal; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .tip-tools { margin-top: 3px; font-family: Consolas, monospace; font-size: 11px; line-height: 1.35; color: rgb(60, 160, 60); white-space: normal; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
      .tip-tool-target { color: rgb(0, 0, 0); }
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
    ui.secTokens = el("span", "title", "トークン履歴");

    const legM = el("div", "legend");
    [
      ["rgba(56,189,248,0.25)", "rgba(56,189,248,0.5)", "Hydrogen"],
      ["rgba(34,197,94,0.25)", "rgba(34,197,94,0.5)", "Neon"],
      ["rgba(239,68,68,0.25)", "rgba(239,68,68,0.5)", "Carbon"]
    ].forEach(([bg, bd, name]) => {
      const it = el("span", "legend-item");
      const sw = el("span", "swatch"); sw.style.background = bg; sw.style.border = "1px solid " + bd;
      it.append(sw, el("span", "", name));
      legM.appendChild(it);
    });

    const legT = el("div", "legend");
    const mkSw = (bg, lblNode) => { const it = el("span", "legend-item"); const sw = el("span", "swatch"); sw.style.background = bg; it.append(sw, lblNode); return it; };
    ui.legCache = el("span", "", "キャッシュ(1/20)");
    ui.legInput = el("span", "", "入力");
    ui.legOutput = el("span", "", "出力(×5)");
    ui.legSpan = el("span", "", "維持時間");
    const itSpan = el("span", "legend-item"); itSpan.append(el("span", "swatch-split"), ui.legSpan);
    legT.append(mkSw("rgba(56,189,248,0.72)", ui.legCache), mkSw("rgba(34,197,94,0.72)", ui.legInput), mkSw("rgba(191,102,102,0.88)", ui.legOutput), itSpan);
    hl.append(ui.secTokens, legM, legT);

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
    ch.append(hl, bgr);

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
    ui.chartScroll.addEventListener("click", () => {
      if (dragged) { dragged = false; return; }
      chartMode = chartMode === "time" ? "turn" : "time";
      renderChart();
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

    // Row 3: Usage Dual Color Bars (Gemini 9 : Claude 1) between chart bottom axis and close bar
    const usageRow = el("div", "usage-row");
    const makeUsageBar = (flexVal, label, keyPrefix, barColor, lineColor, glowColor) => {
      const box = el("div", "usage-bar");
      box.style.flex = String(flexVal);
      const segWeekly = el("div", "usage-seg");
      segWeekly.style.background = barColor;
      segWeekly.style.zIndex = "1";
      const seg5h = el("div", "usage-5h-line");
      seg5h.style.background = lineColor;
      seg5h.style.boxShadow = "0 0 4px " + glowColor;
      const lbl = el("span", "usage-lbl", label);
      box.append(segWeekly, seg5h, lbl);
      const getTip = () => {
        const u = state.usage || {};
        const w = u[keyPrefix + "Weekly"];
        const h = u[keyPrefix + "5h"];
        if (typeof w !== "number" && typeof h !== "number") {
          return label + ": (取得中...)";
        }
        return label + "  Weekly: " + (w ?? "-") + "%  /  5h: " + (h ?? "-") + "%";
      };
      box.addEventListener("mouseenter", e => showTip(getTip(), e));
      box.addEventListener("mousemove", e => showTip(getTip(), e));
      box.addEventListener("mouseleave", hideTip);
      return { box, segWeekly, seg5h };
    };
    ui.uGemini = makeUsageBar(9, "gemini", "gemini", "#508200", "#00CC4A", "rgba(0, 204, 74, 0.75)");
    ui.uClaude = makeUsageBar(1, "claude", "claude", "#826800", "#FFAE00", "rgba(255, 174, 0, 0.75)");
    usageRow.append(ui.uGemini.box, ui.uClaude.box);

    main.append(setBar, tokCard, usageRow);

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
    document.body.appendChild(host);
  }

  function applyState() {
    const c = state.cfg || {};
    ui.btnJa.textContent = state.lang === "en" ? "Japanese" : "日本語";
    ui.btnJa.classList.toggle("active", state.lang === "ja");
    ui.btnEn.classList.toggle("active", state.lang === "en");
    ui.connBadge.textContent = (state.connected ? t("connOk") : t("connNg")) + " (:" + (c.port || 9222) + ")";
    ui.secTokens.textContent = t("secTokens");
    ui.legCache.textContent = t("legCacheCost");
    ui.legInput.textContent = t("legInput");
    ui.legOutput.textContent = valueMode === "cost" ? t("legOutputCost") : t("legOutputRaw");
    ui.legSpan.textContent = t("legSpan");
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

    const renderUsageBar = (barObj, weeklyPct, h5Pct) => {
      if (!barObj) return;
      const w = typeof weeklyPct === "number" ? Math.max(0, Math.min(100, weeklyPct)) : 0;
      const h = typeof h5Pct === "number" ? Math.max(0, Math.min(100, h5Pct)) : 0;
      barObj.seg5h.style.left = "0%";
      barObj.seg5h.style.width = h + "%";
      barObj.segWeekly.style.left = "0%";
      barObj.segWeekly.style.width = w + "%";
    };
    const u = state.usage || {};
    renderUsageBar(ui.uGemini, u.geminiWeekly, u.gemini5h);
    renderUsageBar(ui.uClaude, u.claudeWeekly, u.claude5h);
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
          const gEl = el("div", "gap-col");
          gEl.style.cssText = "width:" + gPx + "px;height:" + STAGE_H + "px;";
          const gTxt = "#" + cy.prevN + "→#" + first.n + "  " + fmtMSS(cy.flushGap);
          gEl.addEventListener("mouseenter", e => showTip(gTxt, e));
          gEl.addEventListener("mousemove", e => showTip(gTxt, e));
          gEl.addEventListener("mouseleave", hideTip);
          ui.chartStage.appendChild(gEl);

          const prevCyItem = cycles[cIdx - 1].items[cycles[cIdx - 1].items.length - 1].item;
          const sameModel = modelGroup(prevCyItem.model) && modelGroup(prevCyItem.model) === modelGroup(first.model);
          const gLbl = el("div");
          gLbl.style.cssText = "flex-shrink:0;width:" + gPx + "px;height:10px;background:" + (sameModel ? modelBandBg(first.model) : "transparent") + ";";
          if (sameModel && first.model) {
            gLbl.addEventListener("mouseenter", e => showTip(first.model, e));
            gLbl.addEventListener("mousemove", e => showTip(first.model, e));
            gLbl.addEventListener("mouseleave", hideTip);
          }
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
      band.style.background = (cIdx % 2 === 1) ? "rgb(240, 240, 245)" : "rgb(245, 240, 240)";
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
            const gEl = el("div", "gap-col");
            gEl.style.cssText = "width:" + gPx + "px;height:" + BAR_H + "px;";
            const gTxt = "#" + prev.n + "→#" + item.n + "  " + fmtMSS(gSec);
            gEl.addEventListener("mouseenter", e => showTip(gTxt, e));
            gEl.addEventListener("mousemove", e => showTip(gTxt, e));
            gEl.addEventListener("mouseleave", hideTip);
            band.appendChild(gEl);

            const sameModel = modelGroup(prev.model) && modelGroup(prev.model) === modelGroup(item.model);
            const gLbl = el("div");
            gLbl.style.cssText = "flex-shrink:0;width:" + gPx + "px;height:10px;background:" + (sameModel ? modelBandBg(item.model) : "transparent") + ";";
            if (sameModel && item.model) {
              gLbl.addEventListener("mouseenter", e => showTip(item.model, e));
              gLbl.addEventListener("mousemove", e => showTip(item.model, e));
              gLbl.addEventListener("mouseleave", hideTip);
            }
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
        xl.style.cssText = "flex-shrink:0;width:" + BAR_W + "px;height:10px;line-height:10px;text-align:center;overflow:visible;background:" + modelBandBg(item.model) + ";";
        if (item.model) {
          xl.addEventListener("mouseenter", e => showTip(item.model, e));
          xl.addEventListener("mousemove", e => showTip(item.model, e));
          xl.addEventListener("mouseleave", hideTip);
        }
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
    usageHoverHost.style.cssText = "position:fixed;right:12px;bottom:28px;width:300px;z-index:2147483645;display:none;outline:none;";
    usageHoverHost.addEventListener("blur", () => {
      if (usageHoverOpen) closeUsageHover();
    });
    const sr = usageHoverHost.attachShadow({ mode: "open" });
    const st = document.createElement("style");
    st.textContent = \`
      * { box-sizing: border-box; }
      .uh-card {
        background: #ffffff; color: #1f2937;
        border: 1px solid #cbd5e1; border-radius: 7px;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22);
        padding: 7px 9px; display: flex; flex-direction: column; gap: 5px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .uh-bars { display: flex; align-items: center; gap: 6px; }
      .uh-bar { position: relative; height: 12px; border-radius: 3px; background: #d1d5db; overflow: hidden; }
      .uh-seg { position: absolute; top: 0; bottom: 0; left: 0; z-index: 1; }
      .uh-line { position: absolute; left: 0; top: 50%; height: 40%; min-height: 4px; transform: translateY(-50%); z-index: 2; }
      .uh-lbl { position: absolute; left: 4px; top: 50%; transform: translateY(-50%); font-size: 8.5px; line-height: 1; color: #ffffff; text-shadow: 0 0 2px rgba(0,0,0,0.75); font-weight: 600; z-index: 3; pointer-events: none; }
      .uh-meta { display: flex; align-items: center; justify-content: space-between; font-size: 10px; color: #475569; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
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
    const gBar = mkBar(9, "gemini", "#508200", "#00CC4A", "rgba(0,204,74,0.75)");
    const cBar = mkBar(1, "claude", "#826800", "#FFAE00", "rgba(255,174,0,0.75)");
    bars.append(gBar.box, cBar.box);

    const meta = document.createElement("div"); meta.className = "uh-meta";
    const gTxt = document.createElement("span");
    const cTxt = document.createElement("span");
    meta.append(gTxt, cTxt);

    card.append(bars, meta);
    sr.appendChild(card);
    document.documentElement.appendChild(usageHoverHost);
    uhUI = { gBar, cBar, gTxt, cTxt };
  }

  function renderUsageHover() {
    if (!uhUI) return;
    const u = state.usage || {};
    const apply = (barObj, wPct, hPct) => {
      const w = typeof wPct === "number" ? Math.max(0, Math.min(100, wPct)) : 0;
      const h = typeof hPct === "number" ? Math.max(0, Math.min(100, hPct)) : 0;
      barObj.sw.style.width = w + "%";
      barObj.sh.style.width = h + "%";
    };
    apply(uhUI.gBar, u.geminiWeekly, u.gemini5h);
    apply(uhUI.cBar, u.claudeWeekly, u.claude5h);
    uhUI.gTxt.textContent = "gemini W:" + (u.geminiWeekly ?? "-") + "% / 5h:" + (u.gemini5h ?? "-") + "%";
    uhUI.cTxt.textContent = "claude W:" + (u.claudeWeekly ?? "-") + "% / 5h:" + (u.claude5h ?? "-") + "%";
  }

  function openUsageHoverAt(anchorEl) {
    if (visible) return;
    buildUsageHoverUI();
    renderUsageHover();
    usageHoverOpen = true;
    post({ type: "refreshUsage" });
    usageHoverHost.style.display = "block";
    if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
      const r = anchorEl.getBoundingClientRect();
      const w = 300;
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
    isMainOpen: () => visible,
    getMainHost: () => host,
    closeMain: closeMainPanel,
  };

  function hookStatusBarIcon() {
    const items = document.querySelectorAll(".statusbar-item");
    for (const item of items) {
      if (hookedSbItems.has(item)) continue;
      const id = String(item.id || "").toLowerCase();
      const txt = (item.textContent || "").trim();
      if (id.includes("anti-helper") || txt === "⭕") {
        hookedSbItems.add(item);
        item.addEventListener("mouseenter", () => {
          openUsageHoverAt(item);
        });
      }
    }
  }

  if (window.__antiHelperUhDismissVer !== 3) {
    window.__antiHelperUhDismissVer = 3;
    const isStatusBarIcon = (path) => {
      for (const elNode of path) {
        if (elNode && elNode.classList && elNode.classList.contains("statusbar-item")) {
          const id = String(elNode.id || "").toLowerCase();
          if (id.includes("anti-helper") || (elNode.textContent || "").trim() === "⭕") return true;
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
    };
    document.addEventListener("pointerdown", (e) => {
      const api = window.__antiHelperUhApi;
      if (!api) return;
      if (api.isOpen() && !isInsideElOrIcon(e, api.getHost())) api.close();
      if (api.isMainOpen() && !isInsideElOrIcon(e, api.getMainHost())) api.closeMain();
    }, true);
    document.addEventListener("focusin", (e) => {
      const api = window.__antiHelperUhApi;
      if (!api || !document.hasFocus()) return;
      if (api.isOpen() && !isInsideElOrIcon(e, api.getHost())) api.close();
      if (api.isMainOpen() && !isInsideElOrIcon(e, api.getMainHost())) api.closeMain();
    }, true);
    window.addEventListener("blur", closeIfOpen);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeIfOpen();
    }, true);
    setInterval(() => {
      const api = window.__antiHelperUhApi;
      if (!api) return;
      const ae = document.activeElement;
      if (api.isOpen()) {
        const h = api.getHost();
        if (!document.hasFocus() || (ae && ae !== h && ae !== document.body && (ae.tagName === "IFRAME" || ae.tagName === "WEBVIEW"))) {
          api.close();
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

  let lastChartSig = "";
  window.__antiHelperFloatSync = (_unusedHtml, isOpen, payload) => {
    if (!host || !host.isConnected) buildUI();
    hookStatusBarIcon();
    if (payload && payload.usage) {
      state.usage = payload.usage;
      if (usageHoverOpen) renderUsageHover();
    }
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
