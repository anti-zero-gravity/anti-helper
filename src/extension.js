"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { fileURLToPath } = require("url");
const vscode = require("vscode");
const { fetchTargets, evaluateOnTarget } = require("./cdpClient");
const { buildComposerInjectedJs } = require("./injectedScript");
const { checkGeminiAppRunning, listGlobalContextItems, generateForAppMd, sendToGeminiApp } = require("./geminiAppSender");
const { McpBridgeManager } = require("./mcpBridge");
let activeMcpBridge = null;
const { buildFloatingHostJs } = require("./floatingHostScript");
const { buildPanelHtml } = require("./panelHtml");
const { SoundPlayer } = require("./soundPlayer");
const { TranscriptWatcher } = require("./transcriptWatcher");
const { ThinkingTranslator } = require("./translator");
const { QuotaClient } = require("./quotaClient");
const {
  readJsonArray,
  getWorkspaceWords,
  getWordsFilePath,
  getMergedGuardWords,
  addWorkspaceWord,
  removeWorkspaceWord,
  writeDelimiterConfig,
  migrateLegacyWorkspaceFiles,
  hasOutputHookFiles,
  installOutputHookFiles,
  setOutputHooksEnabled,
  resolveIdeExePath,
} = require("./workspaceSync");

function getWorkspaceRoot() {
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length > 0 ? folders[0].uri.fsPath : null;
}

function normalizeWsPath(p) {
  if (!p || typeof p !== "string") return "";
  return path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function extractTargetWorkspacePath(tgt) {
  const raw = String((tgt && (tgt.url || tgt.title)) || "");
  const m = raw.match(/[?&]workspaceUri=([^&#]+)/i);
  if (!m || !m[1]) return "";
  try {
    const decodedUri = decodeURIComponent(m[1].replace(/&amp;/gi, "&"));
    if (!decodedUri) return "";
    if (/^file:\/\//i.test(decodedUri)) {
      try {
        return normalizeWsPath(fileURLToPath(decodedUri));
      } catch (_) {
        const stripped = decodeURIComponent(decodedUri.replace(/^file:\/\/\/?/i, ""));
        return normalizeWsPath(stripped);
      }
    }
    return normalizeWsPath(decodeURIComponent(decodedUri));
  } catch (_) {
    return "";
  }
}

function selectOwnWindowTargets(targets, wsRoot) {
  const all = Array.isArray(targets) ? targets : [];
  const pages = all.filter((t) => t && t.type === "page");
  if (pages.length === 0) {
    return { ownTargets: [], ownPages: [] };
  }

  const byId = new Map();
  for (const t of all) {
    if (t && t.id) byId.set(t.id, t);
  }

  const findRootPageId = (tgt) => {
    let cur = tgt;
    for (let depth = 0; depth < 8 && cur; depth++) {
      if (cur.type === "page" && cur.id) return cur.id;
      if (!cur.parentId) break;
      cur = byId.get(cur.parentId);
    }
    return null;
  };

  // Map each root page ID -> Set of normalized workspace paths found on its child frames
  const pageWsMap = new Map();
  for (const t of all) {
    const wsPath = extractTargetWorkspacePath(t);
    if (!wsPath) continue;
    const pid = findRootPageId(t);
    if (!pid) continue;
    if (!pageWsMap.has(pid)) pageWsMap.set(pid, new Set());
    pageWsMap.get(pid).add(wsPath);
  }

  const normWs = wsRoot ? normalizeWsPath(wsRoot) : "";
  let ownPages = [];

  if (normWs) {
    // 1. Exact full-path match via child iframe workspaceUri parameter
    ownPages = pages.filter((p) => p.id && pageWsMap.has(p.id) && pageWsMap.get(p.id).has(normWs));

    // 2. Fallback to window title match only among pages not already bound to a different workspace
    if (ownPages.length === 0) {
      const unboundPages = pages.filter((p) => !p.id || !pageWsMap.has(p.id) || pageWsMap.get(p.id).size === 0);
      const names = [path.basename(wsRoot).toLowerCase()];
      if (vscode && vscode.workspace && vscode.workspace.name) {
        names.push(String(vscode.workspace.name).toLowerCase());
      }
      const uniqNames = Array.from(new Set(names.filter(Boolean)));
      if (uniqNames.length > 0) {
        ownPages = unboundPages.filter((p) => {
          const title = String(p.title || "").toLowerCase();
          return uniqNames.some((n) => title.startsWith(n + " - ") || title === n);
        });
        if (ownPages.length === 0) {
          ownPages = unboundPages.filter((p) => {
            const title = String(p.title || "").toLowerCase();
            return uniqNames.some((n) => title.includes(n));
          });
        }
      }
      if (ownPages.length === 0 && pages.length === 1 && unboundPages.length === 1) {
        ownPages = unboundPages;
      }
    }
  } else {
    // Untitled / no-folder window: prefer pages without a folder workspaceUri
    const unboundPages = pages.filter((p) => !p.id || !pageWsMap.has(p.id) || pageWsMap.get(p.id).size === 0);
    if (unboundPages.length > 0) {
      ownPages = unboundPages;
    } else if (pages.length === 1) {
      ownPages = pages;
    }
  }

  if (ownPages.length === 0) {
    return { ownTargets: [], ownPages: [] };
  }

  const ownPageIds = new Set(ownPages.map((p) => p.id).filter(Boolean));
  const belongsToOwnPage = (tgt) => {
    let cur = tgt;
    for (let depth = 0; depth < 8 && cur; depth++) {
      if (cur.id && ownPageIds.has(cur.id)) return true;
      if (!cur.parentId) break;
      cur = byId.get(cur.parentId);
    }
    return false;
  };
  return { ownTargets: all.filter(belongsToOwnPage), ownPages };
}

function extractActiveConvId(ownTargets) {
  for (const t of ownTargets) {
    const s = String((t && (t.url || t.title)) || "");
    const m = s.match(/\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (m) return m[1];
  }
  return null;
}

const WS_CONFIG_STATE_KEY = "antiHelper.wsConfig";
const WS_SETTING_KEYS = new Set([
  "language",
  "timerSeconds",
  "showTimer",
  "soundEnabled",
  "volume",
  "sendKey",
  "delimiter",
  "guardInput",
  "guardOutput",
  "useBuiltinWords",
  "keepAliveMessage",
  "maxAutoSend",
]);

function activate(context) {
  let sendToGeminiAppState = false;
  function getWsConfigMap() {
    const raw = context.workspaceState.get(WS_CONFIG_STATE_KEY);
    return raw && typeof raw === "object" ? raw : {};
  }
  async function saveSettingValue(key, value) {
    if (key === "sendToGeminiApp") {
      sendToGeminiAppState = Boolean(value);
      return;
    }
    if (getWorkspaceRoot() && WS_SETTING_KEYS.has(key)) {
      const next = Object.assign({}, getWsConfigMap(), { [key]: value });
      await context.workspaceState.update(WS_CONFIG_STATE_KEY, next);
      return;
    }
    const c = vscode.workspace.getConfiguration("antiHelper");
    await c.update(key, value, vscode.ConfigurationTarget.Global);
  }
  function readSettings() {
    const c = vscode.workspace.getConfiguration("antiHelper");
    const wsMap = getWorkspaceRoot() ? getWsConfigMap() : {};
    const getVal = (key, fallback) =>
      Object.prototype.hasOwnProperty.call(wsMap, key) ? wsMap[key] : c.get(key, fallback);
    const langPref = getVal("language", "auto");
    const lang = langPref === "auto" ? (vscode.env.language.startsWith("ja") ? "ja" : "en") : langPref;
    return {
      lang,
      port: Number(c.get("port", 9222)) || 9222,
      timerSeconds: Math.max(30, Number(getVal("timerSeconds", 280)) || 280),
      showTimer: Boolean(getVal("showTimer", false)),
      soundEnabled: Boolean(getVal("soundEnabled", true)),
      volume: Number(getVal("volume", 100)) || 100,
      sendKey: String(getVal("sendKey", "Ctrl+Enter")),
      delimiter: String(getVal("delimiter", "_")),
      guardInput: Boolean(getVal("guardInput", true)),
      sendToGeminiApp: Boolean(sendToGeminiAppState),
      guardOutput: Boolean(getVal("guardOutput", true)),
      useBuiltinWords: Boolean(getVal("useBuiltinWords", true)),
      keepAliveMessage: String(getVal("keepAliveMessage", "Reply OK")),
      maxAutoSend: Number(getVal("maxAutoSend", 100)) || 100,
    };
  }
  const watcher = new TranscriptWatcher();
  const translator = new ThinkingTranslator();
  const soundPlayer = new SoundPlayer();
  const ideExePath = resolveIdeExePath(vscode.env.appRoot);
  const injectedJs = buildComposerInjectedJs();
  const floatingHostJs = buildFloatingHostJs();
  const floatHtml = buildPanelHtml(crypto.randomBytes(16).toString("hex"), "data:");
  const imgDataUriCache = new Map();

  let panel = null;
  let floatOpen = false;
  let lastPageTargetUrls = [];
  let cachedUsage = context.globalState.get("antiHelper.usage", null);
  let usageSyncNeeded = true;
  let quotaClient = null;
  let cdpConnected = false;
  let lastActiveConvId = null;
  let appSendAlertSeq = 0;
  const mcpBridge = new McpBridgeManager();
  activeMcpBridge = mcpBridge;
  let appCheckOkSeq = 0;
  let cachedGlobalContext = null;
  let cachedGlobalContextAt = 0;
  let cachedGlobalContextWs = "";
  function getGlobalContextCached(wsRoot) {
    const now = Date.now();
    const key = wsRoot || "";
    if (!cachedGlobalContext || cachedGlobalContextWs !== key || now - cachedGlobalContextAt > 3000) {
      cachedGlobalContext = listGlobalContextItems(wsRoot);
      cachedGlobalContextWs = key;
      cachedGlobalContextAt = now;
    }
    return cachedGlobalContext;
  }
  sendToGeminiAppState = false;
  let polling = false;
  let pollTimer = null;

  function fileToDataUri(filePath) {
    if (!filePath) return "";
    if (imgDataUriCache.has(filePath)) return imgDataUriCache.get(filePath);
    try {
      const st = fs.statSync(filePath);
      if (st.size > 2 * 1024 * 1024) return "";
      const ext = path.extname(filePath).toLowerCase();
      const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg"
        : ext === ".gif" ? "image/gif"
        : ext === ".webp" ? "image/webp"
        : "image/png";
      const uri = `data:${mime};base64,${fs.readFileSync(filePath).toString("base64")}`;
      if (imgDataUriCache.size > 60) {
        const oldest = imgDataUriCache.keys().next().value;
        if (oldest !== undefined) imgDataUriCache.delete(oldest);
      }
      imgDataUriCache.set(filePath, uri);
      return uri;
    } catch (_) {
      return "";
    }
  }

  function buildPanelPayload(forFloat) {
    const s = readSettings();
    const attachImageUris = (item) => {
      if (!Array.isArray(item.images) || item.images.length === 0) return item;
      return {
        ...item,
        imageItems: item.images.map((p) => ({
          path: p,
          uri: forFloat
            ? fileToDataUri(p)
            : (panel ? panel.webview.asWebviewUri(vscode.Uri.file(p)).toString() : ""),
        })),
      };
    };
    const turnsWithUris = watcher.turns.map(attachImageUris);
    const callsWithUris = (watcher.calls || []).map(attachImageUris);
    return {
      lang: s.lang,
      connected: cdpConnected,
      ideExePath,
      convId: watcher.convId || lastActiveConvId || "",
      transcriptRev: watcher.rev || 0,
      turns: turnsWithUris,
      calls: callsWithUris,
      usage: cachedUsage,
      cfg: s,
    };
  }

  async function handlePanelMessage(msg, fromFloat) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "ready") {
      if (!fromFloat) pushPanelState();
    } else if (msg.type === "closePanel") {
      if (fromFloat) {
        floatOpen = false;
      } else if (panel) {
        panel.dispose();
        panel = null;
      }
    } else if (msg.type === "copyText" && typeof msg.text === "string") {
      await vscode.env.clipboard.writeText(msg.text);
    } else if (msg.type === "openExternalFile" && typeof msg.path === "string") {
      await vscode.env.openExternal(vscode.Uri.file(msg.path));
    } else if (msg.type === "openFileDir" && typeof msg.path === "string") {
      await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(msg.path));
    } else if (msg.type === "refreshUsage") {
      if (quotaClient) quotaClient.triggerRefresh(0, 4000);
    } else if (msg.type === "updateConfig" && typeof msg.key === "string") {
      await saveSettingValue(msg.key, msg.value);
      const wsRoot = getWorkspaceRoot();
      if (msg.key === "delimiter") writeDelimiterConfig(wsRoot, msg.value, false);
      if (msg.key === "guardOutput") {
        if (msg.value && wsRoot && !hasOutputHookFiles(wsRoot)) {
          promptInstallHooksIfNeeded(true);
        } else {
          setOutputHooksEnabled(wsRoot, msg.value);
        }
      }
      updateStatusBar();
      pushPanelState();
      if (floatOpen) await syncFloatingNow();
    }
  }

  async function syncFloatingToTargets(pageUrls) {
    const floatActions = [];
    const payloadJson = JSON.stringify(buildPanelPayload(true));
    const htmlJson = JSON.stringify(floatHtml);
    for (const wsUrl of pageUrls) {
      try {
        await evaluateOnTarget(wsUrl, floatingHostJs, 1500);
        const res = await evaluateOnTarget(
          wsUrl,
          `window.__antiHelperFloatSync ? window.__antiHelperFloatSync(${htmlJson}, ${floatOpen ? "true" : "false"}, ${payloadJson}) : null`,
          2000
        );
        if (res && Array.isArray(res.actions)) {
          floatActions.push(...res.actions);
        }
      } catch (_) {
        // ignore
      }
    }
    for (const act of floatActions) {
      await handlePanelMessage(act, true);
    }
  }

  async function syncUsageAndHoverTargets(pageUrls, forcePushUsage) {
    const floatActions = [];
    const usageJson = JSON.stringify({ usage: cachedUsage });
    for (const wsUrl of pageUrls) {
      try {
        const mounted = await evaluateOnTarget(
          wsUrl,
          'typeof window.__antiHelperFloatSync === "function"',
          1000
        );
        if (!mounted) {
          await evaluateOnTarget(wsUrl, floatingHostJs, 1500);
        }
        if (!mounted || forcePushUsage) {
          const res = await evaluateOnTarget(
            wsUrl,
            `window.__antiHelperFloatSync ? window.__antiHelperFloatSync(null, false, ${usageJson}) : null`,
            1500
          );
          if (res && Array.isArray(res.actions)) floatActions.push(...res.actions);
        } else {
          const res = await evaluateOnTarget(
            wsUrl,
            `window.__antiHelperFloatActions && window.__antiHelperFloatActions.length > 0 && window.__antiHelperFloatSync ? window.__antiHelperFloatSync(null, false, null) : null`,
            1000
          );
          if (res && Array.isArray(res.actions)) floatActions.push(...res.actions);
        }
      } catch (_) {
        // ignore
      }
    }
    for (const act of floatActions) {
      await handlePanelMessage(act, true);
    }
  }

  async function syncFloatingNow() {
    if (lastPageTargetUrls.length > 0) {
      await syncFloatingToTargets(lastPageTargetUrls);
      return;
    }
    try {
      const s = readSettings();
      const targets = await fetchTargets(s.port, 1200);
      const { ownPages } = selectOwnWindowTargets(targets, getWorkspaceRoot());
      const pageUrls = ownPages
        .filter((t) => t && t.webSocketDebuggerUrl)
        .map((t) => t.webSocketDebuggerUrl);
      lastPageTargetUrls = pageUrls;
      await syncFloatingToTargets(pageUrls);
    } catch (_) {
      // ignore
    }
  }

  // Status bar item: icon only (⭕ or ❓)
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "antiHelper.togglePanel";
  context.subscriptions.push(statusBar);

  function updateStatusBar() {
    const s = readSettings();
    statusBar.text = cdpConnected ? "⭕" : "❓";
    if (cdpConnected) {
      statusBar.tooltip = undefined;
    } else if (s.lang === "ja") {
      statusBar.tooltip = `❓ 要デバッグモード (:${s.port})\nクリックで設定・トークン履歴を表示 / 非表示`;
    } else {
      statusBar.tooltip = `❓ Debug mode required (:${s.port})\nClick to toggle Settings & Token History`;
    }
    statusBar.show();
  }

  function pushPanelState() {
    if (!panel) return;
    panel.webview.postMessage({
      type: "state",
      payload: buildPanelPayload(false),
    });
  }

  async function togglePanel() {
    // When CDP is connected, toggle the floating panel above bottom-right status bar (no editor split)
    if (cdpConnected || lastPageTargetUrls.length > 0) {
      if (panel) {
        panel.dispose();
        panel = null;
      }
      floatOpen = !floatOpen;
      if (floatOpen && quotaClient) quotaClient.triggerRefresh(0, 4000);
      await syncFloatingNow();
      return;
    }
    // Fallback to standard Webview tab when CDP is not connected yet (for setup/copying shortcut)
    if (panel) {
      panel.dispose();
      panel = null;
      return;
    }
    const brainRoot = path.join(os.homedir(), ".gemini", "antigravity", "brain");
    panel = vscode.window.createWebviewPanel(
      "antiHelperPanel",
      "Anti Helper",
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.file(brainRoot)],
      }
    );
    const nonce = crypto.randomBytes(16).toString("hex");
    panel.webview.html = buildPanelHtml(nonce, panel.webview.cspSource);
    panel.onDidDispose(() => { panel = null; });
    panel.webview.onDidReceiveMessage(async (msg) => {
      await handlePanelMessage(msg, false);
    });
  }

  let hookPromptActive = false;
  async function promptInstallHooksIfNeeded(forceAsk) {
    if (hookPromptActive) return;
    const wsRoot = getWorkspaceRoot();
    if (!wsRoot || hasOutputHookFiles(wsRoot)) return;
    if (!forceAsk && context.workspaceState.get("antiHelper.skipHookPrompt")) return;
    hookPromptActive = true;
    try {
      const s = readSettings();
      const isJa = s.lang === "ja";
      const msg = isJa
        ? "Anti Helper: このワークスペースに .agents/restore.js / hooks.json がありません。出力保護フックを配置しますか？"
        : "Anti Helper: Output guard hook files (.agents/restore.js, hooks.json) are missing in this workspace. Install them?";
      const btnInstall = isJa ? "配置する" : "Install";
      const btnLater = isJa ? "今はしない" : "Not Now";
      const btnNever = isJa ? "このWSでは聞かない" : "Don't Ask Again";
      const choice = await vscode.window.showInformationMessage(msg, btnInstall, btnLater, btnNever);
      if (choice === btnInstall) {
        installOutputHookFiles(wsRoot, s.delimiter);
        const doneMsg = isJa
          ? "Anti Helper: .agents/ へ出力保護フックを配置しました（新しいチャットから有効になります）。"
          : "Anti Helper: Installed output guard hooks to .agents/ (active in new chats).";
        vscode.window.showInformationMessage(doneMsg);
      } else if (choice === btnNever) {
        await context.workspaceState.update("antiHelper.skipHookPrompt", true);
      }
    } finally {
      hookPromptActive = false;
    }
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("antiHelper.togglePanel", togglePanel),
    vscode.commands.registerCommand("antiHelper.installHooks", () => promptInstallHooksIfNeeded(true)),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const wsRoot = getWorkspaceRoot();
      if (!wsRoot || !doc || !doc.uri || !doc.uri.fsPath) return;
      const saved = path.resolve(doc.uri.fsPath).toLowerCase();
      const targetNew = path.resolve(getWordsFilePath(wsRoot)).toLowerCase();
      const targetLegacy = path.resolve(wsRoot, ".agents", "words.json").toLowerCase();
      if (saved === targetNew) {
        readJsonArray(doc.uri.fsPath, true);
      } else if (saved === targetLegacy) {
        migrateLegacyWorkspaceFiles(wsRoot);
      }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("antiHelper")) return;
      const s = readSettings();
      const wsRoot = getWorkspaceRoot();
      writeDelimiterConfig(wsRoot, s.delimiter);
      setOutputHooksEnabled(wsRoot, s.guardOutput);
      updateStatusBar();
      pushPanelState();
    })
  );

  async function tick() {
    if (polling) return;
    polling = true;
    try {
      const s = readSettings();
      const wsRoot = getWorkspaceRoot();
      const wsWords = getWorkspaceWords(wsRoot);
      const guardWords = getMergedGuardWords(wsRoot, s.useBuiltinWords);

      let anyMounted = false;
      let anyWarnSound = false;
      const allActions = [];
      let mountedTargetUrls = [];
      let tr = { changed: false, path: null };

      try {
        const allTargets = await fetchTargets(s.port, 1200);
        const { ownTargets, ownPages } = selectOwnWindowTargets(allTargets, wsRoot);
        const pageUrls = ownPages
          .filter((t) => t && t.webSocketDebuggerUrl)
          .map((t) => t.webSocketDebuggerUrl);
        lastPageTargetUrls = pageUrls;

        const curThinking =
          s.lang === "ja" ? translator.enrichAndEnqueue(watcher.thinking) : watcher.thinking;
        const syncPayload = JSON.stringify({
          cfg: s,
          guardWords,
          workspaceWords: wsWords,
          thinking: curThinking,
          trRev: translator.rev,
          convId: watcher.convId || lastActiveConvId || "",
          appSendAlertSeq,
          appCheckOkSeq,
          globalContext: getGlobalContextCached(wsRoot),
        });

        let detectedConvId = null;
        mountedTargetUrls = [];
        for (const tgt of ownTargets) {
          if (!tgt || !tgt.webSocketDebuggerUrl) continue;
          if (!["page", "iframe", "webview"].includes(tgt.type)) continue;
          try {
            const hasChatPane = await evaluateOnTarget(
              tgt.webSocketDebuggerUrl,
              'Boolean(document.querySelector(\'[aria-label="Message input"][data-lexical-editor="true"], [aria-label="Side question message"][data-lexical-editor="true"], [data-quotable-pane-cascade-id], [data-chat-drop-id]\'))',
              1200
            );
            if (!hasChatPane) continue;
            await evaluateOnTarget(tgt.webSocketDebuggerUrl, injectedJs, 1800);
            const res = await evaluateOnTarget(
              tgt.webSocketDebuggerUrl,
              `window.__antiHelperSync ? window.__antiHelperSync(${syncPayload}) : null`,
              1800
            );
            if (res && typeof res === "object") {
              anyMounted = true;
              mountedTargetUrls.push(tgt.webSocketDebuggerUrl);
              if (res.shouldWarnSound) anyWarnSound = true;
              if (Array.isArray(res.actions)) allActions.push(...res.actions);
              if (typeof res.activeConvId === "string" && res.activeConvId) {
                detectedConvId = res.activeConvId;
              }
            }
          } catch (_) {
            // skip unreachable target
          }
        }

        if (detectedConvId) {
          lastActiveConvId = detectedConvId;
        }
        const effectiveConvId =
          lastActiveConvId || (!wsRoot ? extractActiveConvId(ownTargets) : null);
        tr = watcher.poll(guardWords, s.delimiter, effectiveConvId, wsRoot);
        if (tr && tr.path) translator.setTranscriptPath(tr.path);

        if (tr && tr.changed && mountedTargetUrls.length > 0) {
          const nextThinking =
            s.lang === "ja" ? translator.enrichAndEnqueue(watcher.thinking) : watcher.thinking;
          const thinkPushPayload = JSON.stringify({
            thinking: nextThinking,
            trRev: translator.rev,
            convId: watcher.convId || lastActiveConvId || "",
          });
          for (const wsUrl of mountedTargetUrls) {
            try {
              await evaluateOnTarget(
                wsUrl,
                `window.__antiHelperSync ? window.__antiHelperSync(${thinkPushPayload}) : null`,
                1200
              );
            } catch (_) {
              // ignore
            }
          }
        }

        if (pageUrls.length > 0) {
          if (floatOpen) {
            await syncFloatingToTargets(pageUrls);
            usageSyncNeeded = false;
          } else {
            const needPush = usageSyncNeeded;
            usageSyncNeeded = false;
            await syncUsageAndHoverTargets(pageUrls, needPush);
          }
        }
      } catch (_) {
        anyMounted = false;
        tr = watcher.poll(guardWords, s.delimiter, lastActiveConvId, wsRoot);
        if (tr && tr.path) translator.setTranscriptPath(tr.path);
      }

      // Process actions coming back from composer DOM
      for (const act of allActions) {
        if (act.type === "addWord") addWorkspaceWord(wsRoot, act.word);
        else if (act.type === "removeWord") removeWorkspaceWord(wsRoot, act.word);
        else if (act.type === "openWordsFile" && wsRoot) {
          const wp = getWordsFilePath(wsRoot);
          if (!fs.existsSync(wp)) {
            fs.mkdirSync(path.dirname(wp), { recursive: true });
            fs.writeFileSync(wp, "[]\n", "utf8");
          }
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(wp));
          await vscode.window.showTextDocument(doc, { preview: false });
        }
        else if (act.type === "usageUpdate" && act.usage && typeof act.usage === "object") {
          cachedUsage = Object.assign({}, cachedUsage || {}, act.usage);
          await context.globalState.update("antiHelper.usage", cachedUsage);
        } else if (act.type === "quotaRefreshNow") {
          if (quotaClient) {
            quotaClient.cancelAfterSend();
            quotaClient.triggerRefresh(0, 3000);
          }
        } else if (act.type === "quotaRefreshAfterSend") {
          if (quotaClient) quotaClient.scheduleAfterSend([20000, 60000]);
        } else if (act.type === "setSound") {
          await saveSettingValue("soundEnabled", Boolean(act.enabled));
        } else if (act.type === "requestAppSendToggle") {
          const running = await checkGeminiAppRunning();
          if (running) {
            sendToGeminiAppState = true;
          } else {
            sendToGeminiAppState = false;
            mcpBridge.stopAll();
            appSendAlertSeq += 1;
          }
          const quickPayload = JSON.stringify({
            cfg: Object.assign({}, s, { sendToGeminiApp: Boolean(running) }),
            appSendAlertSeq,
            appCheckOkSeq,
          });
          for (const wsUrl of mountedTargetUrls) {
            try { await evaluateOnTarget(wsUrl, `window.__antiHelperSync ? window.__antiHelperSync(${quickPayload}) : null`, 1200); } catch (_) {}
          }
        } else if (act.type === "checkGeminiAppForSend") {
          const running = await checkGeminiAppRunning();
          if (running) {
            appCheckOkSeq += 1;
          } else {
            sendToGeminiAppState = false;
            mcpBridge.stopAll();
            appSendAlertSeq += 1;
          }
          const quickPayload = JSON.stringify({
            cfg: Object.assign({}, s, { sendToGeminiApp: Boolean(running) }),
            appSendAlertSeq,
            appCheckOkSeq,
          });
          for (const wsUrl of mountedTargetUrls) {
            try { await evaluateOnTarget(wsUrl, `window.__antiHelperSync ? window.__antiHelperSync(${quickPayload}) : null`, 1200); } catch (_) {}
          }
        } else if (act.type === "setSendToGeminiApp") {
          sendToGeminiAppState = Boolean(act.enabled);
          if (act.resetBridge) mcpBridge.stopAll();
        } else if (act.type === "sendToGeminiApp" && typeof act.text === "string") {
          let finalText = act.text;
          if (act.includeForApp) {
            try {
              const forAppPath = generateForAppMd(wsRoot, act.forAppSelection || null);
              mcpBridge.startFromSelectedFile(path.dirname(forAppPath));
              const safePath = forAppPath.includes(" ") ? `"${forAppPath}"` : forAppPath;
              const prefix = s.lang === "ja"
                ? `${safePath} を参照してください。\n\n`
                : `Please refer to ${safePath}.\n\n`;
              finalText = prefix + finalText;
            } catch (_) {}
          }
          sendToGeminiApp(finalText).catch(async () => {
            try { await vscode.env.clipboard.writeText(act.text); } catch (_) {}
            sendToGeminiAppState = false;
            mcpBridge.stopAll();
            appSendAlertSeq += 1;
          });
        }
      }

      if (anyWarnSound && s.soundEnabled && s.showTimer) {
        soundPlayer.startLoop(s.volume);
      } else {
        soundPlayer.stop();
      }

      const connChanged = anyMounted !== cdpConnected;
      cdpConnected = anyMounted;
      if (connChanged) updateStatusBar();
      if (panel && (connChanged || tr.changed)) pushPanelState();
    } finally {
      polling = false;
    }
  }

  // Initial sync of workspace delimiter, output hooks & status bar
  const initSettings = readSettings();
  const initWs = getWorkspaceRoot();
  migrateLegacyWorkspaceFiles(initWs);
  writeDelimiterConfig(initWs, initSettings.delimiter, false);
  if (initSettings.guardOutput) {
    if (initWs && hasOutputHookFiles(initWs)) {
      setOutputHooksEnabled(initWs, true);
    } else {
      promptInstallHooksIfNeeded(false);
    }
  } else {
    setOutputHooksEnabled(initWs, false);
  }
  updateStatusBar();

  quotaClient = new QuotaClient((usage) => {
    cachedUsage = Object.assign({}, cachedUsage || {}, usage);
    usageSyncNeeded = true;
    context.globalState.update("antiHelper.usage", cachedUsage);
    if (panel) pushPanelState();
  }, getWorkspaceRoot);
  quotaClient.start(0);

  pollTimer = setInterval(() => { tick(); }, 1000);
  tick();

  context.subscriptions.push({
    dispose: () => {
      if (pollTimer) clearInterval(pollTimer);
      quotaClient.stop();
      translator.dispose();
      soundPlayer.stop();
      if (panel) panel.dispose();
    },
  });
}

function deactivate() {
  try { if (activeMcpBridge) activeMcpBridge.stopAll(); } catch (_) {}
}

module.exports = { activate, deactivate, selectOwnWindowTargets };
