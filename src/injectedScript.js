"use strict";

const COMPOSER_SCRIPT_VER = 139;

function buildComposerInjectedJs() {
  return `(() => {
  const SCRIPT_VER = ${COMPOSER_SCRIPT_VER};
  if (window.__antiHelperVer === SCRIPT_VER) return "already_mounted";
  if (window.__antiHelperTimer) {
    clearInterval(window.__antiHelperTimer);
    window.__antiHelperTimer = null;
  }
  if (window.__antiHelperAbort) {
    try { window.__antiHelperAbort.abort(); } catch (_) {}
  }
  const abortCtrl = new AbortController();
  window.__antiHelperAbort = abortCtrl;
  document.querySelectorAll(".ah-timer-btn, .ah-sound-btn, .ah-split-bar, .ah-dict-win, .ah-think-win, .ah-app-dlg").forEach(el => el.remove());
  const prevStyle = document.getElementById("anti-helper-style");
  if (prevStyle) prevStyle.remove();

  window.__antiHelperVer = SCRIPT_VER;
  window.__antiHelperMounted = true;

  let cfg = {
    lang: "ja",
    timerSeconds: 280,
    showTimer: false,
    soundEnabled: true,
    sendKey: "Ctrl+Enter",
    delimiter: "_",
    guardInput: true,
    sendToGeminiApp: false,
    keepAliveMessage: "Reply OK",
    maxAutoSend: 100
  };

  let guardWords = [];
  let workspaceWords = [];
  let thinkingHistory = [];
  let thinkingRev = 0;
  let thinkingConvId = "";
  let lastFocusedCascadeId = null;
  let maskCompiled = [];
  let pendingAppSend = null;
  let appContextAttached = false;
  let appChecking = false;
  let appBlinkTimer = null;
  let appBlinkRed = false;
  let lastAlertSeq = 0;
  let lastCheckOkSeq = 0;
  let pendingSendBeforeDialog = null;
  let globalContext = { mcps: [], skills: [], hasGlobalGeminiMd: true };
  const pendingActions = [];
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function readCascadeAttr(el) {
    if (!el || typeof el.getAttribute !== "function") return null;
    const raw =
      el.getAttribute("data-quotable-pane-cascade-id") ||
      el.getAttribute("data-chat-drop-id") ||
      el.getAttribute("data-cascade-id") ||
      "";
    const s = String(raw).trim();
    return UUID_RE.test(s) ? s.toLowerCase() : null;
  }

  function findCascadeIdForNode(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || typeof el.closest !== "function") return null;
    const paneEl = el.closest("[data-quotable-pane-cascade-id], [data-chat-drop-id]");
    const paneCid = readCascadeAttr(paneEl);
    if (paneCid) return paneCid;
    const inpEl = el.closest('[aria-label="Message input"][data-lexical-editor="true"]');
    if (inpEl) {
      return readCascadeAttr(inpEl.closest("[data-cascade-id]"));
    }
    return null;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.offsetParent !== null) return true;
    const rects = typeof el.getClientRects === "function" ? el.getClientRects() : null;
    return Boolean(rects && rects.length > 0 && (rects[0].width > 0 || rects[0].height > 0));
  }

  function detectActiveConvId() {
    const activeCid = findCascadeIdForNode(document.activeElement);
    if (activeCid) {
      lastFocusedCascadeId = activeCid;
      return activeCid;
    }

    const visibleIds = [];
    const allPaneIds = [];
    const pushUniq = (arr, id) => {
      if (id && !arr.includes(id)) arr.push(id);
    };

    const paneEls = document.querySelectorAll("[data-quotable-pane-cascade-id], [data-chat-drop-id]");
    for (const el of paneEls) {
      const cid = readCascadeAttr(el);
      if (!cid) continue;
      pushUniq(allPaneIds, cid);
      if (isElementVisible(el)) pushUniq(visibleIds, cid);
    }

    for (const pane of panes.values()) {
      if (pane.isSide || !pane.inp || !pane.inp.isConnected) continue;
      const cid = readCascadeAttr(pane.inp.closest("[data-cascade-id]"));
      if (!cid) continue;
      pushUniq(allPaneIds, cid);
      if (isElementVisible(pane.inp)) pushUniq(visibleIds, cid);
    }

    if (lastFocusedCascadeId && visibleIds.includes(lastFocusedCascadeId)) {
      return lastFocusedCascadeId;
    }
    if (visibleIds.length > 0) {
      lastFocusedCascadeId = visibleIds[0];
      return visibleIds[0];
    }
    if (lastFocusedCascadeId && allPaneIds.includes(lastFocusedCascadeId)) {
      return lastFocusedCascadeId;
    }
    if (allPaneIds.length > 0) {
      lastFocusedCascadeId = allPaneIds[0];
      return allPaneIds[0];
    }

    const m = String(location.href || "").match(new RegExp("/c/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})", "i"));
    return m ? m[1].toLowerCase() : null;
  }

  document.addEventListener("focusin", (e) => {
    const cid = findCascadeIdForNode(e.target);
    if (cid) lastFocusedCascadeId = cid;
  }, { capture: true, signal: abortCtrl.signal });

  document.addEventListener("pointerdown", (e) => {
    const cid = findCascadeIdForNode(e.target);
    if (cid) lastFocusedCascadeId = cid;
  }, { capture: true, signal: abortCtrl.signal });

  function escapeRegExp(str) {
    return str.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
  }

  function toMaskedWord(word) {
    const d = cfg.delimiter || "_";
    const chars = Array.from(word);
    return chars.length === 1 ? (d + word + d) : chars.join(d);
  }

  function rebuildMaskCompiled() {
    const d = cfg.delimiter || "_";
    const escD = escapeRegExp(d);
    maskCompiled = guardWords.map((w) => {
      const isAscii = /^[A-Za-z0-9_\\- ]+$/.test(w);
      const esc = escapeRegExp(w);
      let re;
      if (Array.from(w).length === 1) {
        re = new RegExp("(?<!" + escD + ")" + esc + "(?!" + escD + ")", "g");
      } else if (isAscii) {
        re = new RegExp("(?<![A-Za-z0-9_])" + esc + "(?![A-Za-z0-9_])", "gi");
      } else {
        re = new RegExp(esc, "g");
      }
      return { word: w, re };
    });
  }

  function maskInputText(text) {
    if (!text || maskCompiled.length === 0) return text;
    let res = text;
    for (const item of maskCompiled) {
      item.re.lastIndex = 0;
      if (item.re.test(res)) {
        item.re.lastIndex = 0;
        res = res.replace(item.re, (m) => toMaskedWord(m));
      }
    }
    return res;
  }

  function ensureStyle() {
    if (document.getElementById("anti-helper-style")) return;
    const style = document.createElement("style");
    style.id = "anti-helper-style";
    style.textContent = \`
      @keyframes ahBlink {
        0%, 49% { background: rgba(239, 68, 68, 0.25); border-color: rgba(239, 68, 68, 0.85); }
        50%, 100% { background: rgba(34, 197, 94, 0.25); border-color: rgba(34, 197, 94, 0.85); }
      }
      .ah-timer-btn.ah-blink { animation: ahBlink 1s linear infinite !important; font-weight: 600; }
      .ah-no-sb { scrollbar-width: none; -ms-overflow-style: none; }
      .ah-no-sb::-webkit-scrollbar { display: none; }
      .ah-dict-list { direction: rtl; overflow-y: auto; scrollbar-gutter: stable; }
      .ah-dict-list::-webkit-scrollbar { width: 8px; }
      .ah-dict-list::-webkit-scrollbar-track { background: transparent; }
      .ah-dict-list.hide-bar::-webkit-scrollbar-thumb { background: transparent; }
      .ah-dict-list.show-bar::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.55); border-radius: 4px; }
      .ah-think-win { user-select: text; -webkit-user-select: text; outline: none; }
      .ah-think-win:focus { box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.7); }
      .ah-dict-win { display:none; align-self:flex-start; width:fit-content; min-width:max(15%,148px); max-width:100%; border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.45)); border-bottom:none; border-radius:8px 8px 0 0; background:var(--vscode-editorWidget-background,var(--vscode-editor-background,rgba(248,250,252,0.97))); color:var(--vscode-editor-foreground,var(--vscode-foreground,#1e293b)); font-size:12px; overflow:hidden; flex-direction:column; }
      .ah-split-bar { width:100%; height:18px; margin-bottom:4px; display:flex; align-items:stretch; border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.45)); border-radius:6px; background:var(--vscode-sideBar-background,var(--vscode-editorWidget-background,rgba(241,245,249,0.85))); overflow:hidden; user-select:none; }
      .ah-app-dlg { position:fixed; z-index:999999; width:450px; max-width:94vw; max-height:calc(100vh - 16px); display:flex; flex-direction:column; background:var(--vscode-editorWidget-background,var(--vscode-editor-background,#ffffff)); color:var(--vscode-editor-foreground,var(--vscode-foreground,#1e293b)); border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.65)); border-radius:10px; box-shadow:0 10px 28px var(--vscode-widget-shadow,rgba(15,23,42,0.22)); font-size:12px; line-height:1.5; overflow:hidden; user-select:none; }
      .ah-dlg-head { display:flex; align-items:center; justify-content:space-between; padding:7px 10px; background:var(--vscode-sideBar-background,var(--vscode-editorWidget-background,rgba(241,245,249,0.95))); border-bottom:1px solid var(--vscode-widget-border,rgba(148,163,184,0.35)); cursor:move; font-weight:700; flex-shrink:0; }
      .ah-dlg-x { border:none; background:transparent; color:var(--vscode-descriptionForeground,#64748b); cursor:pointer; font-size:14px; line-height:1; padding:0 2px; }
      .ah-dlg-body { padding:10px 12px; }
      .ah-dlg-list { padding:8px 10px; border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.35)); border-radius:7px; background:var(--vscode-editor-background,rgba(248,250,252,0.9)); overflow-y:auto; }
      .ah-dlg-sec-title { font-size:11px; font-weight:700; color:var(--vscode-descriptionForeground,#475569); margin-bottom:4px; }
      .ah-dlg-sec-title.top-sep { margin-top:6px; padding-top:6px; border-top:1px solid var(--vscode-widget-border,rgba(148,163,184,0.28)); }
      .ah-dlg-sec-title.compact { font-size:10px; letter-spacing:-0.1px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .ah-dlg-empty { font-size:11px; color:var(--vscode-descriptionForeground,#94a3b8); padding:2px 0 4px; }
      .ah-dlg-row { display:flex; align-items:center; gap:6px; padding:2px 0; cursor:pointer; font-size:12px; color:var(--vscode-editor-foreground,var(--vscode-foreground,#1e293b)); }
      .ah-dlg-row.bold { font-weight:600; }
      .ah-dlg-row.top-sep { padding:6px 0 0; margin-top:6px; border-top:1px solid var(--vscode-widget-border,rgba(148,163,184,0.28)); font-weight:600; }
      .ah-dlg-cb { margin:0; cursor:pointer; accent-color:#e59252; }
      .ah-dlg-note { margin-top:6px; font-size:10px; line-height:1.4; letter-spacing:-0.1px; color:var(--vscode-descriptionForeground,#64748b); }
      .ah-dlg-warn { margin-top:6px; font-size:11px; line-height:1.4; font-weight:700; color:#dc2626; }
      .ah-dlg-foot { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 12px; border-top:1px solid var(--vscode-widget-border,rgba(148,163,184,0.25)); background:var(--vscode-sideBar-background,var(--vscode-editorWidget-background,rgba(248,250,252,0.85))); flex-shrink:0; }
      .ah-dlg-foot-note { font-size:10px; line-height:1.35; color:var(--vscode-descriptionForeground,#64748b); text-align:left; }
      .ah-dlg-btn-wrap { display:flex; align-items:center; gap:8px; flex-shrink:0; }
      .ah-dlg-btn { padding:4px 12px; border-radius:6px; border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.6)); background:var(--vscode-button-secondaryBackground,var(--vscode-editor-background,#ffffff)); color:var(--vscode-button-secondaryForeground,var(--vscode-foreground,#334155)); cursor:pointer; font-size:12px; }
      .ah-dlg-btn-primary { padding:4px 14px; border-radius:6px; border:none; background:rgba(229,146,82,0.95); color:#ffffff; cursor:pointer; font-size:12px; font-weight:700; }
    \`;
    (document.head || document.documentElement).appendChild(style);
  }

  const panes = new Map();
  let seq = 0;
  const fallbackKeys = new WeakMap();
  const hookedInputs = new WeakSet();
  const hookedSendBtns = new WeakSet();
  let globalSendingLock = false;

  const SEND_BTN_SEL = 'button[aria-label="Send message"], button[aria-label^="Send"]';

  function getPaneKey(inp) {
    const sideTag = (inp && inp.getAttribute("aria-label") === "Side question message") ? "side_" : "main_";
    const ed = inp && inp.__lexicalEditor;
    if (ed && typeof ed.getKey === "function") return sideTag + "lex_" + ed.getKey();
    if (!fallbackKeys.has(inp)) fallbackKeys.set(inp, sideTag + "inp_" + (++seq));
    return fallbackKeys.get(inp);
  }

  function findPaneRoot(inp) {
    if (!inp) return null;
    const card = inp.closest(".surface-composer-card");
    if (card) return card;
    let cur = inp;
    for (let i = 0; i < 7 && cur; i++) {
      if (
        cur.querySelector(SEND_BTN_SEL) ||
        cur.querySelector('button[aria-label^="Cancel"]')
      ) return cur;
      cur = cur.parentElement;
    }
    return inp.parentElement;
  }

  function getPaneControls(inp) {
    const root = findPaneRoot(inp);
    if (!root) return { sendBtn: null, cancelBtn: null, isIdle: false };
    const sendBtn = root.querySelector(SEND_BTN_SEL);
    const cancelBtn = root.querySelector('button[aria-label^="Cancel"]');
    return { sendBtn, cancelBtn, isIdle: Boolean(sendBtn) && !cancelBtn };
  }

  function hasEditorContent(inp) {
    if (!inp) return false;
    if ((inp.innerText || "").trim().length > 0) return true;
    const ed = inp.__lexicalEditor;
    if (ed && typeof ed.getEditorState === "function") {
      try {
        const j = ed.getEditorState().toJSON();
        const ch = (j && j.root && j.root.children) || [];
        return ch.some(p => p && Array.isArray(p.children) && p.children.length > 0);
      } catch (_) {}
    }
    return false;
  }

  function findToolbar(inp) {
    const root = findPaneRoot(inp);
    if (!root) return null;
    // Prefer the bottom toolbar row (below the message input, excluding image thumbnail close buttons)
    const inpRect = inp.getBoundingClientRect();
    const allBtns = Array.from(root.querySelectorAll("button")).filter(
      (b) => !b.classList.contains("ah-timer-btn") && !b.classList.contains("ah-sound-btn")
    );
    const belowBtns = allBtns.filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= inpRect.bottom - 6;
    });
    if (belowBtns.length > 0) {
      return belowBtns[0].parentElement;
    }
    // Fallback: locate via Send/Cancel button's toolbar container
    const sendOrCancel =
      root.querySelector(SEND_BTN_SEL) ||
      root.querySelector('button[aria-label^="Cancel"]');
    if (sendOrCancel && sendOrCancel.parentElement) {
      return sendOrCancel.parentElement;
    }
    return null;
  }

  function maskLexicalInPlace(inp) {
    if (!inp || !inp.isConnected) return false;
    const ed = inp.__lexicalEditor;
    let changed = false;
    if (ed && typeof ed.update === "function") {
      try {
        ed.update(() => {
          const state = ed._pendingEditorState || ed.getEditorState();
          const root = state && state._nodeMap ? state._nodeMap.get("root") : null;
          if (!root || typeof root.getChildren !== "function") return;
          const visit = (node) => {
            if (!node) return;
            const nt = typeof node.getType === "function" ? node.getType() : "";
            if (nt === "text" && typeof node.getTextContent === "function" && typeof node.setTextContent === "function") {
              const orig = node.getTextContent();
              const next = maskInputText(orig);
              if (next !== orig) {
                node.setTextContent(next);
                changed = true;
              }
              return;
            }
            if (typeof node.getChildren === "function") {
              for (const c of node.getChildren()) visit(c);
            }
          };
          visit(root);
        }, { discrete: true });
      } catch (_) {}
    }
    return changed;
  }

  function clearComposerInput(inp) {
    if (!inp || !inp.isConnected) return;
    let cleared = false;
    try {
      const ed = inp.__lexicalEditor;
      if (ed && ed._nodes && typeof ed.update === "function") {
        const pE = ed._nodes.get("paragraph");
        if (pE && pE.klass) {
          ed.update(() => {
            const st = ed._pendingEditorState || ed.getEditorState();
            const root = st._nodeMap.get("root");
            const wr = root.clear();
            const p = new pE.klass();
            wr.append(p);
            if (typeof p.select === "function") p.select();
          }, { discrete: true });
          cleared = true;
        }
      }
    } catch (_) {}
    if (!cleared) {
      try {
        inp.focus();
        document.execCommand("selectAll", false, null);
        document.execCommand("delete", false, null);
      } catch (_) {}
    }
  }

  function updateAppSendZone(pane) {
    if (!pane || !pane.appSendZone || !pane.appSendHandle) return;
    const isEn = cfg.lang === "en";
    if (appBlinkTimer) {
      pane.appSendZone.style.background = "transparent";
      pane.appSendHandle.style.background = appBlinkRed ? "#ef4444" : "transparent";
      pane.appSendHandle.style.opacity = appBlinkRed ? "0.95" : "0";
      pane.appSendZone.title = isEn ? "Gemini App not found" : "Gemini アプリが見つかりません";
      return;
    }
    const on = Boolean(cfg.sendToGeminiApp);
    pane.appSendZone.style.background = on ? "rgba(229,146,82,0.88)" : "transparent";
    if (on) {
      pane.appSendHandle.style.background = "#ffffff";
      pane.appSendHandle.style.opacity = "0.9";
    } else if (appChecking || appContextAttached) {
      pane.appSendHandle.style.background = "#f97316";
      pane.appSendHandle.style.opacity = "0.95";
    } else {
      pane.appSendHandle.style.background = "#3b82f6";
      pane.appSendHandle.style.opacity = "0.75";
    }
    pane.appSendZone.title = on
      ? (isEn ? "Target: Gemini App (Click: IDE / Ctrl+Click: Reset)" : "送信先: Gemini App（クリック: IDE / Ctrl+クリック: 強制消灯・再読込）")
      : appChecking
        ? (isEn ? "Checking Gemini App..." : "Gemini アプリを確認中...")
        : appContextAttached
          ? (isEn ? "Target: IDE (App connected / Click: Gemini App / Ctrl+Click: Reset)" : "送信先: IDE（App接続済み / クリック: Gemini App / Ctrl+クリック: 強制消灯）")
          : (isEn ? "Target: IDE (Click: Gemini App)" : "送信先: IDE（クリックで Gemini App へ切替）");
  }

  function triggerAppRedBlink() {
    if (appBlinkTimer) { clearInterval(appBlinkTimer); appBlinkTimer = null; }
    appChecking = false;
    cfg.sendToGeminiApp = false;
    appContextAttached = false;
    pendingAppSend = { value: false, until: Date.now() + 3500 };
    let steps = 0;
    appBlinkRed = true;
    for (const p of panes.values()) updateAppSendZone(p);
    appBlinkTimer = setInterval(() => {
      steps += 1;
      if (steps >= 6) {
        clearInterval(appBlinkTimer);
        appBlinkTimer = null;
        appBlinkRed = false;
        for (const p of panes.values()) updateAppSendZone(p);
        return;
      }
      appBlinkRed = (steps % 2 === 0);
      for (const p of panes.values()) updateAppSendZone(p);
    }, 500);
  }

  function showForAppDialog(onChoice) {
    ensureStyle();
    document.querySelectorAll(".ah-app-dlg").forEach(el => el.remove());
    const isEn = cfg.lang === "en";
    const mkEl = (tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    const dlg = mkEl("div", "ah-app-dlg");
    const head = mkEl("div", "ah-dlg-head");
    const title = mkEl("span", "", isEn ? "Send Initial Context" : "初期設定送信");
    const btnX = mkEl("button", "ah-dlg-x", "×");
    btnX.type = "button";
    head.append(title, btnX);

    let rawWsKey = String((globalContext && globalContext.wsRoot) || "").trim().toLowerCase().split(String.fromCharCode(92)).join("/");
    while (rawWsKey.endsWith("/")) rawWsKey = rawWsKey.slice(0, -1);
    const isInDotGemini = rawWsKey.includes("/.gemini/") || rawWsKey.endsWith("/.gemini");
    const wsStorageSuffix = rawWsKey ? (":" + rawWsKey) : "";
    const SEL_KEY = "ah_for_app_selection" + wsStorageSuffix;
    let savedSel = { globalGemini: false, mcps: {}, skills: {}, globalRules: {}, wsSkills: {}, wsRules: {} };
    try {
      const rawSel = JSON.parse(localStorage.getItem(SEL_KEY) || "null");
      if (rawSel && typeof rawSel === "object") {
        for (const k of ["mcps", "skills", "globalRules", "wsSkills", "wsRules"]) {
          if (rawSel[k] && typeof rawSel[k] === "object") savedSel[k] = rawSel[k];
        }
        savedSel.globalGemini = rawSel.globalGemini === true;
      }
    } catch (_) {}

    const normList = (arr, labelField, usePathKey) =>
      (Array.isArray(arr) ? arr : []).map((item) => {
        if (typeof item === "string") return { key: item, label: item };
        const label = String((item && item[labelField]) || "");
        const key = usePathKey ? (String((item && item.path) || "") || label) : label;
        return { key, label };
      }).filter((item) => item.label);

    const mcpItems = normList(globalContext && globalContext.mcps, "name", false);
    const wsSkillItems = normList(globalContext && globalContext.workspaceSkills, "name", true);
    const wsRuleItems = normList(globalContext && globalContext.workspaceRules, "label", true);
    const skillItems = normList(globalContext && globalContext.skills, "name", false);
    const globalRuleItems = normList(globalContext && globalContext.globalRules, "label", true);

    const body = mkEl("div", "ah-dlg-body");
    const listMaxH = Math.max(120, window.innerHeight - (isInDotGemini ? 210 : 170));
    const listBox = mkEl("div", "ah-dlg-list");
    listBox.style.maxHeight = listMaxH + "px";

    const checkMaps = { mcps: {}, wsSkills: {}, wsRules: {}, skills: {}, globalRules: {} };
    const persistSelection = () => {
      const next = { globalGemini: Boolean(geminiCb.checked) };
      for (const mapKey of Object.keys(checkMaps)) {
        const merged = Object.assign({}, savedSel[mapKey]);
        for (const [k, cb] of Object.entries(checkMaps[mapKey])) {
          merged[k] = Boolean(cb.checked);
        }
        next[mapKey] = merged;
      }
      savedSel = next;
      try { localStorage.setItem(SEL_KEY, JSON.stringify(savedSel)); } catch (_) {}
    };

    const mkSecTitle = (text, topSep, compact) =>
      mkEl("div", "ah-dlg-sec-title" + (topSep ? " top-sep" : "") + (compact ? " compact" : ""), text);
    const mkEmptyNote = (text) => mkEl("div", "ah-dlg-empty", text);
    const mkCheckRow = (labelText, checked, onChange, extraCls) => {
      const row = mkEl("label", "ah-dlg-row" + (extraCls ? (" " + extraCls) : ""));
      const cb = mkEl("input", "ah-dlg-cb");
      cb.type = "checkbox";
      cb.checked = Boolean(checked);
      cb.addEventListener("change", onChange);
      row.append(cb, mkEl("span", "", labelText));
      return { row, cb };
    };
    const appendItems = (items, mapKey, bold) => {
      for (const item of items) {
        const { row, cb } = mkCheckRow(item.label, savedSel[mapKey][item.key] === true, persistSelection, bold ? "bold" : "");
        listBox.appendChild(row);
        checkMaps[mapKey][item.key] = cb;
      }
    };

    listBox.appendChild(mkSecTitle("MCP", false, false));
    if (mcpItems.length === 0) {
      listBox.appendChild(mkEmptyNote(isEn ? "(No MCP servers found)" : "（MCP 設定なし）"));
    } else {
      appendItems(mcpItems, "mcps", false);
    }

    listBox.appendChild(mkSecTitle(isEn ? "Workspace Local Settings" : "ワークスペース内ローカル設定", true, false));
    if (wsRuleItems.length === 0 && wsSkillItems.length === 0) {
      listBox.appendChild(mkEmptyNote(isEn ? "(No workspace local settings found)" : "（ワークスペース内ローカル設定なし）"));
    } else {
      appendItems(wsSkillItems, "wsSkills", false);
      appendItems(wsRuleItems, "wsRules", true);
    }

    listBox.appendChild(mkSecTitle(
      isEn ? "Global settings below are copied by content (not path)" : "以下のグローバル設定ではpathではなく内容をコピー添付します",
      true,
      true
    ));
    if (skillItems.length === 0 && globalRuleItems.length === 0) {
      listBox.appendChild(mkEmptyNote(isEn ? "(No global skills/rules found)" : "（グローバルスキル・ルールなし）"));
    } else {
      appendItems(skillItems, "skills", false);
      appendItems(globalRuleItems, "globalRules", false);
    }

    const { row: geminiRow, cb: geminiCb } = mkCheckRow("GEMINI.md", savedSel.globalGemini === true, persistSelection, "top-sep");
    listBox.appendChild(geminiRow);
    body.appendChild(listBox);

    const p2 = mkEl("div", "ah-dlg-note");
    const p2Line1 = mkEl("div", "", isEn
      ? "App will not auto-reload files edited by you or IDE."
      : "ユーザーやIDEからファイルを更新してもappは自動で読み直しません");
    p2Line1.style.whiteSpace = "nowrap";
    const p2Line2 = mkEl("div", "", isEn
      ? "Use Ctrl+App OFF to reopen this dialog and resend."
      : "Ctrl+app offでダイアログを再表示、再送信できます");
    p2Line2.style.whiteSpace = "nowrap";
    p2.append(p2Line1, p2Line2);
    body.appendChild(p2);

    if (isInDotGemini) {
      const warn = mkEl("div", "ah-dlg-warn");
      warn.append(
        mkEl("div", "", isEn ? "This workspace is inside .gemini" : "このワークスペースは .gemini 内です"),
        mkEl("div", "", isEn ? "Gemini App cannot see it or access its files" : "Geminiアプリからは見えません。ファイル操作もできません")
      );
      body.appendChild(warn);
    }

    const foot = mkEl("div", "ah-dlg-foot");
    const footNote = mkEl("div", "ah-dlg-foot-note");
    footNote.append(
      mkEl("div", "", isEn ? "In a new chat, confirm Task mode and" : "新規チャットからタスクモード、ファイルには"),
      mkEl("div", "", isEn ? "that your workspace is added to Files" : "ワークスペースが追加されていることを確認して下さい")
    );
    const btnWrap = mkEl("div", "ah-dlg-btn-wrap");
    const btnNo = mkEl("button", "ah-dlg-btn", isEn ? "Skip" : "スキップ");
    btnNo.type = "button";
    const btnYes = mkEl("button", "ah-dlg-btn-primary", isEn ? "Set" : "設定");
    btnYes.type = "button";
    btnWrap.append(btnNo, btnYes);
    foot.append(footNote, btnWrap);

    dlg.append(head, body, foot);
    document.body.appendChild(dlg);

    const itemRows = Math.max(1, mcpItems.length) + Math.max(1, wsSkillItems.length + wsRuleItems.length) + Math.max(1, skillItems.length + globalRuleItems.length) + 1;
    const estListH = Math.min(listMaxH, 84 + itemRows * 22);
    const estDlgH = (isInDotGemini ? 205 : 165) + estListH;
    const dlgW = dlg.offsetWidth || 450;
    const dlgH = Math.min(window.innerHeight - 16, Math.max(dlg.offsetHeight || 0, estDlgH));
    const maxLeft = Math.max(8, window.innerWidth - dlgW - 8);
    const maxTop = Math.max(8, window.innerHeight - dlgH - 8);

    const POS_KEY = "ah_for_app_dlg_pos" + wsStorageSuffix;
    let left = Math.min(maxLeft, Math.max(8, Math.floor((window.innerWidth - dlgW) / 2)));
    let top = 8;
    try {
      const saved = JSON.parse(localStorage.getItem(POS_KEY) || "null");
      if (saved && typeof saved.left === "number" && typeof saved.top === "number") {
        left = Math.min(Math.max(8, saved.left), maxLeft);
        top = Math.min(Math.max(8, saved.top), maxTop);
      }
    } catch (_) {}
    dlg.style.left = left + "px";
    dlg.style.top = top + "px";

    if (listBox.scrollHeight > listBox.clientHeight + 2) {
      setTimeout(() => {
        try { listBox.scrollTo({ top: listBox.scrollHeight, behavior: "smooth" }); } catch (_) { listBox.scrollTop = listBox.scrollHeight; }
      }, 150);
    }

    let drag = null;
    const onMove = (ev) => {
      if (!drag) return;
      const nl = Math.min(Math.max(4, ev.clientX - drag.dx), Math.max(4, window.innerWidth - dlg.offsetWidth - 4));
      const nt = Math.min(Math.max(4, ev.clientY - drag.dy), Math.max(4, window.innerHeight - dlg.offsetHeight - 4));
      dlg.style.left = nl + "px";
      dlg.style.top = nt + "px";
    };
    const onUp = () => {
      if (!drag) return;
      drag = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      try { localStorage.setItem(POS_KEY, JSON.stringify({ left: parseInt(dlg.style.left, 10) || 0, top: parseInt(dlg.style.top, 10) || 0 })); } catch (_) {}
    };
    head.addEventListener("mousedown", (ev) => {
      if (ev.target === btnX) return;
      const r = dlg.getBoundingClientRect();
      drag = { dx: ev.clientX - r.left, dy: ev.clientY - r.top };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    const LAST_BTN_KEY = "ah_for_app_last_btn" + wsStorageSuffix;
    const checkedKeys = (items, mapKey) =>
      items.filter(item => checkMaps[mapKey][item.key] && checkMaps[mapKey][item.key].checked).map(item => item.key);
    const close = (choice) => {
      persistSelection();
      if (choice === true || choice === false) {
        try { localStorage.setItem(LAST_BTN_KEY, choice ? "yes" : "no"); } catch (_) {}
      }
      const selection = {
        includeGlobalGemini: Boolean(geminiCb.checked),
        selectedMcps: checkedKeys(mcpItems, "mcps"),
        selectedWorkspaceSkills: checkedKeys(wsSkillItems, "wsSkills"),
        selectedWorkspaceRules: checkedKeys(wsRuleItems, "wsRules"),
        selectedGlobalSkills: checkedKeys(skillItems, "skills"),
        selectedGlobalRules: checkedKeys(globalRuleItems, "globalRules"),
      };
      window.removeEventListener("keydown", onKey, true);
      dlg.remove();
      if (choice !== null) onChoice(choice, selection);
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") { ev.preventDefault(); close(null); }
    };
    window.addEventListener("keydown", onKey, true);
    btnYes.addEventListener("click", () => close(true));
    btnNo.addEventListener("click", () => close(false));
    btnX.addEventListener("click", () => close(null));
    let lastBtn = "yes";
    try {
      const savedBtn = localStorage.getItem(LAST_BTN_KEY);
      if (savedBtn === "no" || savedBtn === "yes") lastBtn = savedBtn;
    } catch (_) {}
    if (lastBtn === "no") btnNo.focus();
    else btnYes.focus();
  }

  function fileUriToWinPath(uri) {
    if (!uri || typeof uri !== "string") return "";
    let p = uri.trim();
    if (p.toLowerCase().startsWith("file://")) {
      p = p.slice(7);
      try { p = decodeURIComponent(p); } catch (_) {}
      if (p.length >= 3 && p[0] === "/" && p[2] === ":") p = p.slice(1);
      if (p.length >= 2 && p[1] === ":") p = p[0].toUpperCase() + p.slice(1);
      p = p.split("/").join("\\\\");
    }
    return p.indexOf(" ") >= 0 ? '"' + p + '"' : p;
  }

  function extractUriFromMentionNode(node) {
    if (!node || typeof node !== "object") return "";
    const findUri = (obj, depth) => {
      if (!obj || typeof obj !== "object" || depth > 4) return "";
      if (typeof obj.absoluteUri === "string" && obj.absoluteUri) return obj.absoluteUri;
      if (typeof obj.uri === "string" && obj.uri) return obj.uri;
      if (typeof obj.fsPath === "string" && obj.fsPath) return obj.fsPath;
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (v && typeof v === "object") {
          const found = findUri(v, depth + 1);
          if (found) return found;
        }
      }
      return "";
    };
    if (node.data && typeof node.data.data === "string") {
      try {
        const parsed = JSON.parse(node.data.data);
        const u = findUri(parsed, 0);
        if (u) return u;
      } catch (_) {}
    }
    return findUri(node.data, 0) || findUri(node, 0);
  }

  function extractLineSuffixFromMentionNode(node) {
    if (!node || typeof node !== "object") return "";
    const toInt = (v) => {
      if (v === null || v === undefined || v === "") return -1;
      const n = Number(v);
      return Number.isInteger(n) && n >= 0 ? n : -1;
    };
    const fmtRange = (s1, e1) => {
      if (s1 <= 0) return "";
      return (e1 > s1) ? ("#L" + s1 + "-L" + e1) : ("#L" + s1);
    };
    const findRange = (obj, depth) => {
      if (!obj || typeof obj !== "object" || depth > 5) return "";
      if (obj.fileLineRange && typeof obj.fileLineRange === "object") {
        const flr = obj.fileLineRange;
        const s0 = toInt(flr.startLine);
        const e0 = toInt(flr.endLine);
        if (s0 >= 0) {
          const s1 = s0 + 1;
          const e1 = e0 >= s1 ? e0 : s1;
          return fmtRange(s1, e1);
        }
      }
      const s0 = toInt(obj.startLine);
      if (s0 >= 0) {
        const e0 = toInt(obj.endLine);
        const s1 = s0 + 1;
        const e1 = e0 >= s1 ? e0 : s1;
        return fmtRange(s1, e1);
      }
      const sn = toInt(obj.startLineNumber);
      if (sn > 0) return fmtRange(sn, toInt(obj.endLineNumber));
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (v && typeof v === "object") {
          const found = findRange(v, depth + 1);
          if (found) return found;
        }
      }
      return "";
    };
    const roots = [];
    if (node.data && typeof node.data.data === "string") {
      try { roots.push(JSON.parse(node.data.data)); } catch (_) {}
    }
    if (node.data && typeof node.data === "object") roots.push(node.data);
    roots.push(node);
    for (const r of roots) {
      const rng = findRange(r, 0);
      if (rng) return rng;
    }
    return "";
  }

  function detectExternalAttachments(inp) {
    try {
      const root = findPaneRoot(inp);
      if (!root) return 0;
      const inpRect = inp.getBoundingClientRect();
      const imgItems = [];
      for (const img of root.querySelectorAll("img")) {
        if (inp.contains(img)) continue;
        const r = img.getBoundingClientRect();
        if (r.width >= 24 && r.height >= 24 && r.bottom <= inpRect.top + 8) {
          imgItems.push({ el: img, rect: r });
        }
      }
      let extraBtns = 0;
      for (const btn of root.querySelectorAll('button[aria-label]')) {
        if (inp.contains(btn)) continue;
        if (btn.classList.contains("ah-timer-btn") || btn.classList.contains("ah-sound-btn")) continue;
        const r = btn.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || r.bottom > inpRect.top + 8) continue;
        const al = String(btn.getAttribute("aria-label") || "").toLowerCase();
        const isPanelClose = al.includes("side") || al.includes("panel") || al.includes("dialog") || al.includes("modal") || al.includes("chat");
        const isRm = !isPanelClose && (al.includes("remove") || al.includes("delete") || al.includes("close") || al.includes("削除"));
        if (!isRm) continue;
        const p = btn.parentElement;
        const dupImg = imgItems.some(({ el, rect: ir }) => {
          const near = r.left <= ir.right + 8 && r.right >= ir.left - 8 && r.top <= ir.bottom + 8 && r.bottom >= ir.top - 8;
          const sameParent = Boolean(p && p !== root && !p.contains(inp) && p.contains(el));
          return near || sameParent;
        });
        if (!dupImg) extraBtns++;
      }
      return imgItems.length + extraBtns;
    } catch (_) {
      return 0;
    }
  }

  function extractComposerTextForApp(inp, applyMask) {
    const fallback = () => {
      const raw = (inp && inp.innerText) || "";
      return applyMask ? maskInputText(raw) : raw;
    };
    try {
      const ed = inp && inp.__lexicalEditor;
      if (!ed || typeof ed.getEditorState !== "function") return fallback();
      const json = ed.getEditorState().toJSON();
      const root = json && json.root;
      if (!root || !Array.isArray(root.children)) return fallback();
      const walk = (n) => {
        if (!n || typeof n !== "object") return "";
        if (n.type === "text") {
          const t = typeof n.text === "string" ? n.text : "";
          return applyMask ? maskInputText(t) : t;
        }
        if (n.type === "linebreak") return "\\n";
        if (n.type === "contextScopeItemMention" || (n.data && typeof n.data.data === "string")) {
          const uri = extractUriFromMentionNode(n);
          if (uri) {
            const winPath = fileUriToWinPath(uri);
            let lineSuf = "";
            try {
              if (!/#L\\d+/i.test(winPath)) lineSuf = extractLineSuffixFromMentionNode(n);
            } catch (_) {}
            return winPath + lineSuf;
          }
        }
        if (Array.isArray(n.children)) return n.children.map(walk).join("");
        return typeof n.text === "string" ? (applyMask ? maskInputText(n.text) : n.text) : "";
      };
      return root.children.map(walk).join("\\n");
    } catch (_) {
      return fallback();
    }
  }

  function interceptBeforeSend(pane, e) {
    if (pane.isSending || pane.bypassMaskOnce) return;
    const inp = pane.inp;
    if (!inp || !inp.isConnected) return;

    if (cfg.sendToGeminiApp) {
      let outText = extractComposerTextForApp(inp, Boolean(cfg.guardInput));
      const extAttCount = detectExternalAttachments(inp);
      if (!outText.trim() && extAttCount === 0) return;
      if (extAttCount > 0) {
        const tag = "[ATT:" + extAttCount + "]";
        outText = outText.trim() ? (outText + "\\n" + tag) : tag;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!appContextAttached) {
        pendingSendBeforeDialog = { inp, outText };
        pendingActions.push({ type: "checkGeminiAppForSend" });
      } else {
        clearComposerInput(inp);
        pendingActions.push({ type: "sendToGeminiApp", text: outText, includeForApp: false });
      }
      return;
    }

    const raw = inp.innerText || "";
    if (!raw.trim()) return;

    if (!cfg.guardInput) return;
    if (maskInputText(raw) === raw) return;
    const ctrls = getPaneControls(inp);
    if (!ctrls.sendBtn || ctrls.sendBtn.disabled) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    maskLexicalInPlace(inp);
    pane.bypassMaskOnce = true;
    setTimeout(() => {
      const nc = getPaneControls(pane.inp);
      if (nc.sendBtn && !nc.sendBtn.disabled) nc.sendBtn.click();
      setTimeout(() => { pane.bypassMaskOnce = false; }, 150);
    }, 40);
  }

  function attachInputHooks(pane) {
    const inp = pane.inp;
    if (inp && !hookedInputs.has(inp)) {
      hookedInputs.add(inp);
      let wasEmpty = !hasEditorContent(inp);
      inp.addEventListener("input", () => {
        if (!window.__antiHelperMounted || window.__antiHelperVer !== SCRIPT_VER) return;
        const nowHas = hasEditorContent(inp);
        if (wasEmpty && nowHas) {
          pendingActions.push({ type: "quotaRefreshNow" });
        }
        wasEmpty = !nowHas;
      });
      inp.addEventListener("keydown", (e) => {
        if (!window.__antiHelperMounted || window.__antiHelperVer !== SCRIPT_VER) return;
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key !== "Enter" || e.shiftKey || e.altKey) return;
        const wantPlain = cfg.sendKey === "Enter";
        const isSend = (e.ctrlKey || e.metaKey) || (wantPlain && !e.ctrlKey && !e.metaKey);
        if (!isSend) return;
        const cid = findCascadeIdForNode(inp);
        if (cid) lastFocusedCascadeId = cid;
        pendingActions.push({ type: "quotaRefreshAfterSend" });
        interceptBeforeSend(pane, e);
      }, true);
    }
    const ctrls = getPaneControls(inp);
    if (ctrls.sendBtn && !hookedSendBtns.has(ctrls.sendBtn)) {
      hookedSendBtns.add(ctrls.sendBtn);
      ctrls.sendBtn.addEventListener("click", (e) => {
        if (!window.__antiHelperMounted || window.__antiHelperVer !== SCRIPT_VER) return;
        const cid = findCascadeIdForNode(inp);
        if (cid) lastFocusedCascadeId = cid;
        pendingActions.push({ type: "quotaRefreshAfterSend" });
        interceptBeforeSend(pane, e);
      }, true);
    }
  }

  function sendKeepAlive(pane, isManual) {
    if (pane.isSending || globalSendingLock) return;
    const inp = pane.inp;
    const ctrls = getPaneControls(inp);
    if (!inp || !inp.isConnected || !ctrls.sendBtn) return;

    pane.isSending = true;
    globalSendingLock = true;
    const release = () => { pane.isSending = false; globalSendingLock = false; };
    const msg = cfg.keepAliveMessage || "Reply OK";
    const ed = inp.__lexicalEditor || null;
    const savedState = ed && typeof ed.getEditorState === "function" ? ed.getEditorState() : null;
    const savedText = inp.innerText || "";
    const hasDraft = hasEditorContent(inp);

    const restoreDraft = (targetInp) => {
      if (!targetInp || !targetInp.isConnected) return;
      try {
        const ted = targetInp.__lexicalEditor;
        if (ted && savedState && typeof ted.setEditorState === "function") {
          ted.setEditorState(savedState);
          if (typeof ted.focus === "function") ted.focus();
          return;
        }
        targetInp.focus();
        document.execCommand("selectAll", false, null);
        setTimeout(() => document.execCommand("insertText", false, savedText), 50);
      } catch (_) {}
    };

    const finishRestore = (attempt) => {
      const ci = pane.inp;
      if (!ci || !ci.isConnected) { release(); return; }
      if (hasDraft) {
        if (hasEditorContent(ci) && attempt < 25) {
          setTimeout(() => finishRestore(attempt + 1), 80);
          return;
        }
        restoreDraft(ci);
      }
      release();
      pane.elapsedSec = 0;
      if (isManual) pane.autoCount = 0;
      updatePaneUI(pane);
    };

    const tryClick = () => {
      const ci = pane.inp;
      const cc = getPaneControls(ci);
      const nowText = (ci && ci.innerText || "").trim();
      if (cc.sendBtn && !cc.sendBtn.disabled && nowText === msg.trim()) {
        cc.sendBtn.click();
        setTimeout(() => finishRestore(0), 100);
      } else {
        if (hasDraft) restoreDraft(ci);
        release();
        updatePaneUI(pane);
      }
    };

    let replaced = false;
    try {
      if (ed && ed._nodes && typeof ed.update === "function") {
        const pE = ed._nodes.get("paragraph");
        const tE = ed._nodes.get("text");
        if (pE && pE.klass && tE && tE.klass) {
          ed.update(() => {
            const st = ed._pendingEditorState || ed.getEditorState();
            const root = st._nodeMap.get("root");
            const wr = root.clear();
            const p = new pE.klass();
            const t = new tE.klass(msg);
            p.append(t);
            wr.append(p);
            t.select();
          }, { discrete: true });
          replaced = true;
        }
      }
    } catch (_) {}

    if (replaced) {
      setTimeout(tryClick, 60);
    } else {
      inp.focus();
      document.execCommand("selectAll", false, null);
      setTimeout(() => {
        document.execCommand("insertText", false, msg);
        setTimeout(tryClick, 60);
      }, 50);
    }
  }

  function renderSplitBar(pane) {
    const composer = pane.inp.closest(".surface-composer") || findPaneRoot(pane.inp);
    if (!composer || !composer.parentElement) return;

    if (!pane.splitBar || !pane.splitBar.isConnected || pane.splitBar.parentElement !== composer.parentElement) {
      // Create Dict Window (Left-aligned, auto-width, left scrollbar, left ×, right-aligned words)
      const dictWin = document.createElement("div");
      dictWin.className = "ah-dict-win";

      const dictList = document.createElement("div");
      dictList.className = "ah-dict-list hide-bar";
      dictList.style.cssText = "padding:6px 8px;display:flex;flex-direction:column;gap:2px;";

      const dictInputRow = document.createElement("div");
      dictInputRow.style.cssText = "border-top:1px solid var(--vscode-widget-border,rgba(148,163,184,0.35));padding:5px 8px;display:flex;align-items:center;gap:6px;background:var(--vscode-input-background,var(--vscode-sideBar-background,rgba(241,245,249,0.9)));";
      const dictOpenBtn = document.createElement("button");
      dictOpenBtn.type = "button";
      dictOpenBtn.title = "words.json を開く";
      dictOpenBtn.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:none;background:transparent;color:var(--vscode-descriptionForeground,#94a3b8);cursor:pointer;flex-shrink:0;border-radius:3px;";
      const openSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      openSvg.setAttribute("viewBox", "0 0 16 16");
      openSvg.setAttribute("width", "13");
      openSvg.setAttribute("height", "13");
      openSvg.setAttribute("fill", "none");
      openSvg.setAttribute("stroke", "currentColor");
      openSvg.setAttribute("stroke-width", "1.4");
      openSvg.setAttribute("stroke-linecap", "round");
      openSvg.setAttribute("stroke-linejoin", "round");
      const openPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      openPath.setAttribute("d", "M2.5 4.5a1 1 0 0 1 1-1H6l1.2 1.5h5.3a1 1 0 0 1 1 1v1.2M2.5 4.5v7a1 1 0 0 0 1 1h9.2a1 1 0 0 0 1-.8l.8-4a1 1 0 0 0-1-1.2H4.2a1 1 0 0 0-1 .8L2.5 11.5");
      openSvg.appendChild(openPath);
      dictOpenBtn.appendChild(openSvg);
      dictOpenBtn.addEventListener("mouseenter", () => { dictOpenBtn.style.color = "var(--vscode-editor-foreground,#475569)"; });
      dictOpenBtn.addEventListener("mouseleave", () => { dictOpenBtn.style.color = "var(--vscode-descriptionForeground,#94a3b8)"; });
      dictOpenBtn.addEventListener("mousedown", (e) => { e.preventDefault(); });
      dictOpenBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        pendingActions.push({ type: "openWordsFile" });
      });
      const dictInput = document.createElement("input");
      dictInput.type = "text";
      dictInput.placeholder = "追加...";
      dictInput.style.cssText = "flex:1;min-width:0;background:transparent;border:none;outline:none;font-size:12px;color:var(--vscode-input-foreground,var(--vscode-editor-foreground,#1e293b));text-align:right;";
      const commitDictInput = () => {
        const v = dictInput.value.trim();
        if (v) {
          if (!workspaceWords.includes(v)) workspaceWords.push(v);
          pendingActions.push({ type: "addWord", word: v });
          dictInput.value = "";
          updateSplitBarPanels(pane, true);
        }
      };
      dictInput.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") {
          e.preventDefault();
          commitDictInput();
        } else if (e.key === "Escape") {
          dictInput.value = "";
          dictInput.blur();
        }
      });
      dictInput.addEventListener("blur", () => {
        commitDictInput();
      });
      const dictCount = document.createElement("span");
      dictCount.style.cssText = "font-family:monospace;font-size:11px;color:var(--vscode-descriptionForeground,#64748b);";
      dictInputRow.appendChild(dictOpenBtn);
      dictInputRow.appendChild(dictInput);
      dictInputRow.appendChild(dictCount);
      dictWin.appendChild(dictList);
      dictWin.appendChild(dictInputRow);

      // Create Thinking Window (Upward-expanding, no titlebar, Ctrl+A scoped)
      const thinkWin = document.createElement("div");
      thinkWin.className = "ah-think-win ah-no-sb";
      thinkWin.tabIndex = 0;
      thinkWin.style.cssText = "display:none;width:100%;border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.45));border-bottom:none;border-radius:8px 8px 0 0;background:var(--vscode-editorWidget-background,var(--vscode-editor-background,rgba(248,250,252,0.97)));color:var(--vscode-editor-foreground,var(--vscode-foreground,#1e293b));font-size:12px;line-height:1.65;padding:10px 12px;";
      thinkWin.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          const range = document.createRange();
          range.selectNodeContents(thinkWin);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
      });

      // Fixed Slim Split Bar (height 18px, Left 15% Dict | Center 70% Thinking | Right 15% Send Target Toggle)
      const splitBar = document.createElement("div");
      splitBar.className = "ah-split-bar";

      const dictZone = document.createElement("div");
      dictZone.style.cssText = "width:15%;display:flex;align-items:center;justify-content:center;border-right:1px solid var(--vscode-widget-border,rgba(148,163,184,0.4));cursor:pointer;";
      dictZone.innerHTML = '<span style="width:16px;height:3px;border-radius:999px;background:#3b82f6;opacity:0.75;"></span>';
      dictZone.addEventListener("click", () => {
        if (pane.barMode !== "dict") {
          pane.barMode = "dict";
          pane.dictStage = 2;
          pane.thinkStage = 1;
          pane.stage2At = Date.now();
        } else if (pane.dictStage === 2) {
          pane.dictStage = (Date.now() - pane.stage2At) < 1000 ? 3 : 1;
          if (pane.dictStage === 1) pane.barMode = "none";
        } else {
          pane.dictStage = 1;
          pane.barMode = "none";
        }
        updateSplitBarPanels(pane, true);
        if (pane.dictStage >= 2) dictInput.focus();
      });

      const thinkZone = document.createElement("div");
      thinkZone.style.cssText = "flex:1;position:relative;display:flex;align-items:center;justify-content:center;border-right:1px solid var(--vscode-widget-border,rgba(148,163,184,0.4));cursor:pointer;padding:0 6px;";

      const thinkHandle = document.createElement("span");
      thinkHandle.style.cssText = "width:40px;height:3px;border-radius:999px;background:var(--vscode-descriptionForeground,#64748b);opacity:0.5;pointer-events:none;";
      thinkZone.appendChild(thinkHandle);

      const thinkCtrls = document.createElement("div");
      thinkCtrls.style.cssText = "display:none;position:absolute;right:4px;top:50%;transform:translateY(-50%);align-items:center;gap:4px;";

      const langSeg = document.createElement("div");
      langSeg.style.cssText = "display:inline-flex;border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.55));border-radius:4px;overflow:hidden;background:var(--vscode-input-background,var(--vscode-editor-background,#fff));";
      const btnOrig = document.createElement("button");
      btnOrig.type = "button";
      btnOrig.textContent = "原文";
      btnOrig.style.cssText = "border:none;padding:1px 5px;font-size:10px;line-height:1.1;cursor:pointer;background:transparent;color:var(--vscode-descriptionForeground,#475569);";
      const btnJa = document.createElement("button");
      btnJa.type = "button";
      btnJa.textContent = "訳文";
      btnJa.style.cssText = "border:none;padding:1px 5px;font-size:10px;line-height:1.1;cursor:pointer;background:var(--vscode-button-background,#3b82f6);color:var(--vscode-button-foreground,#fff);";
      langSeg.appendChild(btnOrig);
      langSeg.appendChild(btnJa);

      const btnCopy = document.createElement("button");
      btnCopy.type = "button";
      btnCopy.textContent = "コピー";
      btnCopy.style.cssText = "border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.55));border-radius:4px;padding:1px 6px;font-size:10px;line-height:1.1;cursor:pointer;background:var(--vscode-button-secondaryBackground,var(--vscode-editor-background,#fff));color:var(--vscode-button-secondaryForeground,var(--vscode-foreground,#334155));";

      thinkCtrls.appendChild(langSeg);
      thinkCtrls.appendChild(btnCopy);
      thinkZone.appendChild(thinkCtrls);

      btnOrig.addEventListener("click", (e) => {
        e.stopPropagation();
        if (pane.thinkLang === "orig") return;
        pane.thinkLang = "orig";
        updateSplitBarPanels(pane, true);
      });
      btnJa.addEventListener("click", (e) => {
        e.stopPropagation();
        if (pane.thinkLang === "ja") return;
        pane.thinkLang = "ja";
        updateSplitBarPanels(pane, true);
      });
      btnCopy.addEventListener("click", (e) => {
        e.stopPropagation();
        let outText = "";
        const isEn = cfg.lang === "en";
        if (thinkingHistory.length > 0) {
          const pick = (item) => (!isEn && pane.thinkLang === "ja" && item.ja ? item.ja : (item.text || ""));
          if (pane.thinkStage === 3) {
            outText = thinkingHistory.map((item) => {
              const hdr = "#" + item.n + (item.time ? " · " + item.time : "");
              return hdr + "\\n" + pick(item);
            }).join("\\n\\n---\\n\\n");
          } else {
            outText = pick(thinkingHistory[thinkingHistory.length - 1]);
          }
        }
        const done = () => {
          btnCopy.textContent = "✓";
          setTimeout(() => { btnCopy.textContent = cfg.lang === "en" ? "Copy" : "コピー"; }, 1100);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(outText).then(done).catch(() => {
            try {
              const ta = document.createElement("textarea");
              ta.value = outText;
              ta.style.cssText = "position:fixed;opacity:0;";
              document.body.appendChild(ta);
              ta.select();
              document.execCommand("copy");
              ta.remove();
              done();
            } catch (_) {}
          });
        } else {
          try {
            const ta = document.createElement("textarea");
            ta.value = outText;
            ta.style.cssText = "position:fixed;opacity:0;";
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            ta.remove();
            done();
          } catch (_) {}
        }
      });

      thinkZone.addEventListener("click", () => {
        if (pane.barMode !== "think") {
          pane.barMode = "think";
          pane.thinkStage = 2;
          pane.dictStage = 1;
          pane.stage2At = Date.now();
        } else if (pane.thinkStage === 2) {
          pane.thinkStage = (Date.now() - pane.stage2At) < 1000 ? 3 : 1;
          if (pane.thinkStage === 1) pane.barMode = "none";
        } else {
          pane.thinkStage = 1;
          pane.barMode = "none";
        }
        updateSplitBarPanels(pane, true);
      });

      const appSendZone = document.createElement("div");
      appSendZone.style.cssText = "width:15%;display:flex;align-items:center;justify-content:center;cursor:pointer;";
      const appSendHandle = document.createElement("span");
      appSendHandle.style.cssText = "width:16px;height:3px;border-radius:999px;background:#3b82f6;opacity:0.75;pointer-events:none;";
      appSendZone.appendChild(appSendHandle);
      appSendZone.addEventListener("click", (e) => {
        e.stopPropagation();
        if (appBlinkTimer) { clearInterval(appBlinkTimer); appBlinkTimer = null; appBlinkRed = false; }
        if (e.ctrlKey) {
          appChecking = false;
          cfg.sendToGeminiApp = false;
          appContextAttached = false;
          pendingAppSend = { value: false, until: Date.now() + 4000 };
          for (const p of panes.values()) updateAppSendZone(p);
          pendingActions.push({ type: "setSendToGeminiApp", enabled: false, resetBridge: true });
        } else if (cfg.sendToGeminiApp) {
          appChecking = false;
          cfg.sendToGeminiApp = false;
          pendingAppSend = { value: false, until: Date.now() + 4000 };
          for (const p of panes.values()) updateAppSendZone(p);
          pendingActions.push({ type: "setSendToGeminiApp", enabled: false });
        } else {
          if (appChecking) return;
          appChecking = true;
          pendingAppSend = null;
          for (const p of panes.values()) updateAppSendZone(p);
          pendingActions.push({ type: "requestAppSendToggle" });
        }
      });

      splitBar.appendChild(dictZone);
      splitBar.appendChild(thinkZone);
      splitBar.appendChild(appSendZone);

      composer.parentElement.insertBefore(dictWin, composer);
      composer.parentElement.insertBefore(thinkWin, composer);
      composer.parentElement.insertBefore(splitBar, composer);

      pane.dictWin = dictWin;
      pane.dictList = dictList;
      pane.dictInput = dictInput;
      pane.dictCount = dictCount;
      pane.thinkWin = thinkWin;
      pane.thinkHandle = thinkHandle;
      pane.thinkCtrls = thinkCtrls;
      pane.langSeg = langSeg;
      pane.btnOrig = btnOrig;
      pane.btnJa = btnJa;
      pane.btnCopy = btnCopy;
      pane.appSendZone = appSendZone;
      pane.appSendHandle = appSendHandle;
      pane.splitBar = splitBar;
      updateAppSendZone(pane);
    }
  }

  function updateSplitBarPanels(pane, force) {
    if (!pane.splitBar) return;
    const isEn = cfg.lang === "en";
    pane.dictCount.textContent = String(workspaceWords.length);
    if (pane.dictInput) pane.dictInput.placeholder = isEn ? "Add..." : "追加...";

    const showThinkCtrls = pane.barMode === "think" && pane.thinkStage >= 2;
    if (pane.thinkCtrls) {
      pane.thinkCtrls.style.display = showThinkCtrls ? "inline-flex" : "none";
      if (pane.thinkHandle) pane.thinkHandle.style.display = showThinkCtrls ? "none" : "inline-block";
      if (pane.langSeg) pane.langSeg.style.display = isEn ? "none" : "inline-flex";
      if (pane.btnCopy && pane.btnCopy.textContent !== "✓") {
        pane.btnCopy.textContent = isEn ? "Copy" : "コピー";
      }
      if (pane.btnOrig && pane.btnJa) {
        const isJa = pane.thinkLang !== "orig";
        pane.btnOrig.style.background = isJa ? "transparent" : "var(--vscode-button-background,#3b82f6)";
        pane.btnOrig.style.color = isJa ? "var(--vscode-descriptionForeground,#475569)" : "var(--vscode-button-foreground,#ffffff)";
        pane.btnJa.style.background = isJa ? "var(--vscode-button-background,#3b82f6)" : "transparent";
        pane.btnJa.style.color = isJa ? "var(--vscode-button-foreground,#ffffff)" : "var(--vscode-descriptionForeground,#475569)";
      }
    }

    if (pane.barMode === "dict" && pane.dictStage >= 2) {
      pane.thinkWin.style.display = "none";
      pane.thinkWin.dataset.renderKey = "";
      pane.dictWin.style.display = "flex";
      pane.splitBar.style.borderRadius = "0 0 6px 6px";

      const dictKey = pane.dictStage + ":" + JSON.stringify(workspaceWords);
      if (!force && pane.dictWin.dataset.renderKey === dictKey) return;
      pane.dictWin.dataset.renderKey = dictKey;

      const maxAvailH = Math.max(180, Math.floor(pane.splitBar.getBoundingClientRect().top - 12));
      pane.dictList.style.maxHeight = pane.dictStage === 2 ? "188px" : (maxAvailH - 36) + "px";
      pane.dictList.classList.toggle("hide-bar", pane.dictStage === 2);
      pane.dictList.classList.toggle("show-bar", pane.dictStage === 3);
      pane.dictList.innerHTML = "";

      workspaceWords.forEach((w) => {
        const row = document.createElement("div");
        row.style.cssText = "direction:ltr;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:2px 4px;font-family:monospace;white-space:nowrap;";
        const rm = document.createElement("button");
        rm.type = "button";
        rm.textContent = "×";
        rm.style.cssText = "border:none;background:transparent;color:var(--vscode-descriptionForeground,#64748b);cursor:pointer;padding:0 2px;font-size:12px;";
        rm.onclick = () => {
          workspaceWords = workspaceWords.filter(x => x !== w);
          pendingActions.push({ type: "removeWord", word: w });
          updateSplitBarPanels(pane, true);
        };
        const lbl = document.createElement("span");
        lbl.style.cssText = "text-align:right;flex:1;";
        lbl.textContent = w;
        row.appendChild(rm);
        row.appendChild(lbl);
        pane.dictList.appendChild(row);
      });
      requestAnimationFrame(() => { pane.dictList.scrollTop = pane.dictList.scrollHeight; });
    } else if (pane.barMode === "think" && pane.thinkStage >= 2) {
      pane.dictWin.style.display = "none";
      pane.dictWin.dataset.renderKey = "";
      pane.thinkWin.style.display = "block";
      pane.splitBar.style.borderRadius = "0 0 6px 6px";

      const lastThink = thinkingHistory.length > 0 ? thinkingHistory[thinkingHistory.length - 1] : null;
      const prevCount = Number(pane.thinkWin.dataset.itemCount || "0");
      const prevStage = Number(pane.thinkWin.dataset.stage || "0");
      const thinkKey = pane.thinkStage + ":" + thinkingConvId + ":" + cfg.lang + ":" + pane.thinkLang + ":" + thinkingRev + ":" + thinkingHistory.length + ":" + (lastThink ? lastThink.n + ":" + (lastThink.text || "").length + ":" + (lastThink.ja || "").length : "empty");
      if (!force && pane.thinkWin.dataset.renderKey === thinkKey) return;
      const keepScrollTop = pane.thinkWin.scrollTop;
      const shouldStickBottom = (prevStage !== pane.thinkStage) || (prevCount !== thinkingHistory.length);
      pane.thinkWin.dataset.renderKey = thinkKey;
      pane.thinkWin.dataset.itemCount = String(thinkingHistory.length);
      pane.thinkWin.dataset.stage = String(pane.thinkStage);

      const pickText = (item) => {
        if (!item) return "";
        if (!isEn && pane.thinkLang === "ja" && item.ja) return item.ja;
        return item.text || "";
      };

      if (thinkingHistory.length === 0) {
        pane.thinkWin.style.maxHeight = "140px";
        pane.thinkWin.style.overflowY = "auto";
        pane.thinkWin.textContent = isEn ? "(Waiting for thinking...)" : "(思考ログ待機中)";
      } else if (pane.thinkStage === 2) {
        pane.thinkWin.classList.add("ah-no-sb");
        pane.thinkWin.style.maxHeight = "160px";
        pane.thinkWin.style.overflowY = "auto";
        pane.thinkWin.textContent = pickText(lastThink);
        pane.thinkWin.style.whiteSpace = "pre-wrap";
      } else {
        pane.thinkWin.classList.remove("ah-no-sb");
        const maxAvailH = Math.max(180, Math.floor(pane.splitBar.getBoundingClientRect().top - 12));
        pane.thinkWin.style.maxHeight = maxAvailH + "px";
        pane.thinkWin.style.overflowY = "auto";
        pane.thinkWin.style.whiteSpace = "normal";
        pane.thinkWin.innerHTML = "";
        thinkingHistory.forEach((item) => {
          const block = document.createElement("div");
          block.style.cssText = "padding:6px 0;border-bottom:1px solid rgba(148,163,184,0.3);";
          const meta = document.createElement("div");
          meta.style.cssText = "font-family:monospace;font-size:11px;color:#64748b;margin-bottom:2px;";
          meta.textContent = "#" + item.n + (item.time ? " · " + item.time : "");
          const body = document.createElement("div");
          body.style.cssText = "white-space:pre-wrap;";
          body.textContent = pickText(item);
          block.appendChild(meta);
          block.appendChild(body);
          pane.thinkWin.appendChild(block);
        });
        requestAnimationFrame(() => {
          pane.thinkWin.scrollTop = shouldStickBottom ? pane.thinkWin.scrollHeight : keepScrollTop;
        });
      }
    } else {
      pane.dictWin.style.display = "none";
      pane.thinkWin.style.display = "none";
      pane.dictWin.dataset.renderKey = "";
      pane.thinkWin.dataset.renderKey = "";
      pane.splitBar.style.borderRadius = "6px";
    }
  }

  function updatePaneUI(pane) {
    if (pane.timerBtn) {
      pane.timerBtn.style.display = cfg.showTimer ? "inline-flex" : "none";
      if (!pane.timerEnabled) {
        pane.timerBtn.classList.remove("ah-blink");
        pane.timerBtn.textContent = "OFF";
      } else {
        const maxS = Math.max(30, Number(cfg.timerSeconds) || 280);
        pane.timerBtn.textContent = pane.elapsedSec + "/" + maxS + "s";
        if (maxS - pane.elapsedSec <= 20) {
          pane.timerBtn.classList.add("ah-blink");
        } else {
          pane.timerBtn.classList.remove("ah-blink");
        }
      }
    }
    if (pane.soundBtn) {
      pane.soundBtn.style.display = cfg.showTimer ? "inline-flex" : "none";
      pane.soundBtn.textContent = cfg.soundEnabled ? "🎵" : "🔇";
      pane.soundBtn.style.opacity = cfg.soundEnabled ? "1" : "0.55";
    }
  }

  function syncPanes() {
    ensureStyle();
    const inps = Array.from(
      document.querySelectorAll(
        '[aria-label="Message input"][data-lexical-editor="true"], [aria-label="Side question message"][data-lexical-editor="true"]'
      )
    );
    const active = new Set();

    for (const inp of inps) {
      if (!inp.isConnected) continue;
      const isSide = inp.getAttribute("aria-label") === "Side question message";
      const key = getPaneKey(inp);
      active.add(key);
      let pane = panes.get(key);
      if (!pane) {
        pane = {
          key, inp, isSide,
          timerBtn: null, soundBtn: null,
          splitBar: null, dictWin: null, dictList: null, dictInput: null, dictCount: null, thinkWin: null,
          thinkHandle: null, thinkCtrls: null, langSeg: null, btnOrig: null, btnJa: null, btnCopy: null,
          barMode: "none", dictStage: 1, thinkStage: 1, thinkLang: "ja", stage2At: 0,
          timerEnabled: true, elapsedSec: 0, autoCount: 0,
          isSending: false, bypassMaskOnce: false
        };
        panes.set(key, pane);
      } else {
        pane.inp = inp;
        pane.isSide = isSide;
      }

      attachInputHooks(pane);
      if (!pane.isSide) renderSplitBar(pane);

      const bar = findToolbar(inp);
      if (bar) {
        if (!pane.timerBtn) {
          const tb = document.createElement("button");
          tb.type = "button";
          tb.className = "ah-timer-btn";
          tb.style.cssText = "font-size:11px;line-height:1;padding:4px 7px;margin-left:6px;border-radius:6px;border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.45));background:var(--vscode-editorWidget-background,rgba(248,250,252,0.9));color:var(--vscode-editor-foreground,var(--vscode-foreground,#1e293b));cursor:pointer;font-family:monospace;white-space:nowrap;";
          tb.addEventListener("mousedown", e => e.preventDefault());
          tb.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            const maxS = Math.max(30, Number(cfg.timerSeconds) || 280);
            if (pane.timerEnabled && (maxS - pane.elapsedSec <= 20)) {
              sendKeepAlive(pane, true);
            } else {
              pane.timerEnabled = !pane.timerEnabled;
              pane.elapsedSec = 0;
              pane.autoCount = 0;
              updatePaneUI(pane);
            }
          });
          pane.timerBtn = tb;
        }
        if (!pane.soundBtn) {
          const sb = document.createElement("button");
          sb.type = "button";
          sb.className = "ah-sound-btn";
          sb.style.cssText = "font-size:11px;line-height:1;padding:4px 6px;margin-left:4px;border-radius:6px;border:1px solid var(--vscode-widget-border,rgba(148,163,184,0.45));background:var(--vscode-editorWidget-background,rgba(248,250,252,0.9));color:var(--vscode-editor-foreground,var(--vscode-foreground,#1e293b));cursor:pointer;";
          sb.addEventListener("mousedown", e => e.preventDefault());
          sb.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            cfg.soundEnabled = !cfg.soundEnabled;
            pendingActions.push({ type: "setSound", enabled: cfg.soundEnabled });
            for (const p of panes.values()) updatePaneUI(p);
          });
          pane.soundBtn = sb;
        }
        if (pane.timerBtn.parentElement !== bar) bar.appendChild(pane.timerBtn);
        if (pane.soundBtn.parentElement !== bar) bar.appendChild(pane.soundBtn);
        updatePaneUI(pane);
      }
    }

    for (const [k, p] of Array.from(panes.entries())) {
      if (!active.has(k) || !p.inp || !p.inp.isConnected) {
        [p.timerBtn, p.soundBtn, p.splitBar, p.dictWin, p.thinkWin].forEach(el => { if (el && el.isConnected) el.remove(); });
        panes.delete(k);
      }
    }
  }

  window.__antiHelperSync = (payload) => {
    if (payload && typeof payload.appSendAlertSeq === "number" && payload.appSendAlertSeq > lastAlertSeq) {
      lastAlertSeq = payload.appSendAlertSeq;
      appChecking = false;
      pendingSendBeforeDialog = null;
      triggerAppRedBlink();
    }
    if (payload && payload.cfg && payload.cfg.sendToGeminiApp === true) {
      appChecking = false;
    }
    if (payload && typeof payload.appCheckOkSeq === "number" && payload.appCheckOkSeq > lastCheckOkSeq) {
      lastCheckOkSeq = payload.appCheckOkSeq;
      if (pendingSendBeforeDialog) {
        const req = pendingSendBeforeDialog;
        pendingSendBeforeDialog = null;
        showForAppDialog((includeForApp, forAppSelection) => {
          appContextAttached = true;
          for (const p of panes.values()) updateAppSendZone(p);
          if (req.inp && req.inp.isConnected) clearComposerInput(req.inp);
          pendingActions.push({
            type: "sendToGeminiApp",
            text: req.outText,
            includeForApp: Boolean(includeForApp),
            forAppSelection: forAppSelection || null,
          });
        });
      }
    }
    if (payload && payload.cfg) {
      const delimChanged = payload.cfg.delimiter !== cfg.delimiter;
      cfg = Object.assign({}, cfg, payload.cfg);
      if (appBlinkTimer) {
        cfg.sendToGeminiApp = false;
      } else if (pendingAppSend) {
        if (Boolean(payload.cfg.sendToGeminiApp) === pendingAppSend.value || Date.now() >= pendingAppSend.until) {
          pendingAppSend = null;
        } else {
          cfg.sendToGeminiApp = pendingAppSend.value;
        }
      }
      if (delimChanged) rebuildMaskCompiled();
    }
    if (payload && Array.isArray(payload.guardWords)) {
      guardWords = payload.guardWords;
      rebuildMaskCompiled();
    }
    if (payload && Array.isArray(payload.workspaceWords)) {
      workspaceWords = payload.workspaceWords;
    }
    if (payload && Array.isArray(payload.thinking)) {
      thinkingHistory = payload.thinking;
    }
    if (payload && payload.globalContext && typeof payload.globalContext === "object") {
      globalContext = payload.globalContext;
    }
    if (payload && typeof payload.trRev === "number") {
      thinkingRev = payload.trRev;
    }
    if (payload && typeof payload.convId === "string") {
      thinkingConvId = payload.convId;
    }

    syncPanes();

    const maxS = Math.max(30, Number(cfg.timerSeconds) || 280);
    const maxAuto = Number(cfg.maxAutoSend) || 100;
    let shouldWarnSound = false;

    for (const pane of panes.values()) {
      const ctrls = getPaneControls(pane.inp);
      if (!cfg.showTimer || !pane.timerEnabled || !ctrls.isIdle) {
        if (!pane.isSending) pane.elapsedSec = 0;
        updatePaneUI(pane);
      } else if (!pane.isSending) {
        const hasDraft = hasEditorContent(pane.inp);
        pane.elapsedSec += 1;
        const rem = Math.max(0, maxS - pane.elapsedSec);
        if (rem >= 1 && rem <= 20 && hasDraft) {
          shouldWarnSound = true;
        }
        if (pane.elapsedSec >= maxS) {
          if (hasDraft || pane.autoCount >= maxAuto) {
            pane.timerEnabled = false;
            pane.elapsedSec = 0;
          } else if (!globalSendingLock) {
            pane.elapsedSec = 0;
            pane.autoCount += 1;
            sendKeepAlive(pane, false);
          } else {
            pane.elapsedSec = Math.max(0, maxS - 2);
          }
        }
        updatePaneUI(pane);
      }
      if (!pane.isSide) {
        updateAppSendZone(pane);
        if (pane.barMode !== "none") {
          updateSplitBarPanels(pane, false);
        }
      }
    }

    const actions = pendingActions.splice(0, pendingActions.length);
    return { paneCount: panes.size, shouldWarnSound, actions, activeConvId: detectActiveConvId() };
  };

  syncPanes();
  return "mounted";
})();`;
}

module.exports = { buildComposerInjectedJs, COMPOSER_SCRIPT_VER };
