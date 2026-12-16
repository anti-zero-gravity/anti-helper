"use strict";

const fs = require("fs");
const path = require("path");

const MASKED_BUILTIN_WORDS = [
  "_幼_", "_児_", "_妹_", "_娘_", "_弟_", "_姉_", "_若_", "_年_上_",
  "_年_下_", "_少_女_", "_童_女_", "_女_の_子_", "_男_の_子_", "_女_子_", "_男_子_", "_少_年_",
  "_小_僧_", "_ガ_キ_", "_ロ_リ_", "_シ_ョ_タ_", "_メ_ス_ガ_キ_", "_J_C_", "_J_K_", "_J_S_",
  "_子_ど_も_", "_子_供_", "_赤_ち_ゃ_ん_", "_未_熟_", "_処_女_", "_童_貞_", "_小_学_", "_中_学_",
  "_高_校_", "_学_校_", "_学_園_", "_学_年_", "_年_生_", "_ク_ラ_ス_", "_委_員_", "_生_徒_",
  "_優_等_生_", "_先_輩_", "_後_輩_", "_制_服_", "_華_奢_", "_小_柄_", "_思_春_期_", "_l_o_l_i_c_o_n_",
  "_l_o_l_i_", "_o_n_e_e_-_s_h_o_t_a_", "_s_h_o_t_a_", "_y_o_u_n_g_ _g_i_r_l_", "_l_i_t_t_l_e_ _g_i_r_l_",
  "_y_o_u_n_g_ _b_o_y_", "_l_i_t_t_l_e_ _b_o_y_", "_c_h_i_l_d_", "_k_i_d_",
];

function getBuiltinWords() {
  return MASKED_BUILTIN_WORDS.map((w) => w.replace(/_/g, "").trim()).filter(Boolean);
}

function parseWordsContent(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    return { words: [], validJson: false };
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((x) => typeof x === "string")) {
      const cleaned = [];
      const seen = new Set();
      let normalizedSame = true;
      for (const item of parsed) {
        const t = item.trim();
        if (!t || seen.has(t)) {
          normalizedSame = false;
          continue;
        }
        if (t !== item) normalizedSame = false;
        seen.add(t);
        cleaned.push(t);
      }
      return { words: cleaned, validJson: normalizedSame };
    }
  } catch (_) {
    // Fall through to loose parser for missing commas / unquoted lines
  }

  const body = raw.replace(/^\s*\[/, "").replace(/\]\s*$/, "");
  const result = [];
  const seen = new Set();
  const tokenRe = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^"',，、\[\]\r\n]+)/g;
  let m;
  while ((m = tokenRe.exec(body)) !== null) {
    const candidate = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    result.push(candidate);
  }
  return { words: result, validJson: false };
}

function readJsonArray(filePath, autoRepair = false) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf8");
    const { words, validJson } = parseWordsContent(raw);
    if (autoRepair && !validJson) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(words, null, 4) + "\n", "utf8");
    }
    return words;
  } catch (_) {
    return [];
  }
}

function getHelperDir(workspaceRoot) {
  return path.join(workspaceRoot, ".agents", "anti-helper");
}

function getWordsFilePath(workspaceRoot) {
  return path.join(getHelperDir(workspaceRoot), "words.json");
}

function getWorkspaceWords(workspaceRoot) {
  if (!workspaceRoot) return [];
  const wordsPath = getWordsFilePath(workspaceRoot);
  const legacyPath = path.join(workspaceRoot, ".agents", "words.json");
  const set = new Set(readJsonArray(wordsPath));
  if (fs.existsSync(legacyPath)) {
    for (const w of readJsonArray(legacyPath)) set.add(w);
  }
  return Array.from(set);
}

function getMergedGuardWords(workspaceRoot, useBuiltin) {
  const set = new Set();
  if (useBuiltin) {
    for (const w of getBuiltinWords()) set.add(w);
  }
  if (workspaceRoot) {
    for (const w of getWorkspaceWords(workspaceRoot)) set.add(w);
    for (const w of readJsonArray(path.join(workspaceRoot, ".agents", "input_mask_words.json"))) set.add(w);
  }
  return Array.from(set).sort((a, b) => b.length - a.length || a.localeCompare(b));
}

function addWorkspaceWord(workspaceRoot, word) {
  if (!workspaceRoot || typeof word !== "string") return false;
  const cleaned = word.trim();
  if (!cleaned) return false;
  const wordsPath = getWordsFilePath(workspaceRoot);
  const current = readJsonArray(wordsPath);
  if (current.includes(cleaned)) return false;
  current.push(cleaned);
  fs.mkdirSync(path.dirname(wordsPath), { recursive: true });
  fs.writeFileSync(wordsPath, JSON.stringify(current, null, 4) + "\n", "utf8");
  return true;
}

function removeWorkspaceWord(workspaceRoot, word) {
  if (!workspaceRoot || typeof word !== "string") return false;
  const wordsPath = getWordsFilePath(workspaceRoot);
  const current = readJsonArray(wordsPath);
  const next = current.filter((w) => w !== word);
  if (next.length === current.length) return false;
  fs.mkdirSync(path.dirname(wordsPath), { recursive: true });
  fs.writeFileSync(wordsPath, JSON.stringify(next, null, 4) + "\n", "utf8");
  return true;
}

function writeDelimiterConfig(workspaceRoot, delimiter, allowCreate = false) {
  if (!workspaceRoot || typeof delimiter !== "string" || delimiter.length !== 1) return;
  const agentsDir = path.join(workspaceRoot, ".agents");
  if (!allowCreate && !fs.existsSync(agentsDir)) return;
  const helperDir = getHelperDir(workspaceRoot);
  const cfgPath = path.join(helperDir, "anti_helper.config.json");
  let data = {};
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed;
    }
  } catch (_) {
    data = {};
  }
  data.delimiter = delimiter;
  fs.mkdirSync(helperDir, { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function syncRestoreTemplate(workspaceRoot, forceCreate = false) {
  if (!workspaceRoot) return false;
  const agentsDir = path.join(workspaceRoot, ".agents");
  const helperDir = getHelperDir(workspaceRoot);
  const restorePath = path.join(helperDir, "restore.js");
  const legacyRestorePath = path.join(agentsDir, "restore.js");
  const tplRestorePath = path.resolve(__dirname, "..", "templates", "restore.js");
  if (!fs.existsSync(tplRestorePath)) return false;

  const shouldInstall = forceCreate || fs.existsSync(restorePath) || fs.existsSync(legacyRestorePath);
  if (!shouldInstall) return false;

  const tplContent = fs.readFileSync(tplRestorePath, "utf8");
  const curContent = fs.existsSync(restorePath) ? fs.readFileSync(restorePath, "utf8") : null;
  if (curContent !== tplContent) {
    fs.mkdirSync(helperDir, { recursive: true });
    fs.writeFileSync(restorePath, tplContent, "utf8");
  }
  if (fs.existsSync(legacyRestorePath)) {
    try { fs.unlinkSync(legacyRestorePath); } catch (_) {}
  }
  return true;
}

function migrateLegacyWorkspaceFiles(workspaceRoot) {
  if (!workspaceRoot) return;
  const agentsDir = path.join(workspaceRoot, ".agents");
  if (!fs.existsSync(agentsDir)) return;

  const helperDir = getHelperDir(workspaceRoot);
  const wordsPath = getWordsFilePath(workspaceRoot);
  const legacyWordsPath = path.join(agentsDir, "words.json");
  const legacyCfgPath = path.join(agentsDir, "anti_helper.config.json");
  const newCfgPath = path.join(helperDir, "anti_helper.config.json");

  try {
    if (fs.existsSync(legacyWordsPath)) {
      const merged = [];
      const seen = new Set();
      for (const w of readJsonArray(wordsPath)) {
        if (!seen.has(w)) { seen.add(w); merged.push(w); }
      }
      for (const w of readJsonArray(legacyWordsPath)) {
        if (!seen.has(w)) { seen.add(w); merged.push(w); }
      }
      fs.mkdirSync(helperDir, { recursive: true });
      fs.writeFileSync(wordsPath, JSON.stringify(merged, null, 4) + "\n", "utf8");
      try { fs.unlinkSync(legacyWordsPath); } catch (_) {}
    } else if (fs.existsSync(wordsPath)) {
      readJsonArray(wordsPath, true);
    }

    if (fs.existsSync(legacyCfgPath)) {
      if (!fs.existsSync(newCfgPath)) {
        fs.mkdirSync(helperDir, { recursive: true });
        fs.copyFileSync(legacyCfgPath, newCfgPath);
      }
      if (fs.existsSync(path.join(helperDir, "restore.js"))) {
        try { fs.unlinkSync(legacyCfgPath); } catch (_) {}
      }
    }

    const agentsMdPath = path.join(agentsDir, "AGENTS.md");
    if (fs.existsSync(agentsMdPath)) {
      const mdOrig = fs.readFileSync(agentsMdPath, "utf8");
      const mdUpdated = mdOrig
        .replace(/\[words\.json\]\(\.\.\/words\.json\)/g, "[words.json](./anti-helper/words.json)")
        .replace(/\.agents[\\/]words\.json/g, ".agents/anti-helper/words.json")
        .replace(/\.agents[\\/]anti_helper\.config\.json/g, ".agents/anti-helper/anti_helper.config.json");
      if (mdUpdated !== mdOrig) {
        fs.writeFileSync(agentsMdPath, mdUpdated, "utf8");
      }
    }
  } catch (_) {
    // ignore migration errors
  }
}

function hasOutputHookFiles(workspaceRoot) {
  if (!workspaceRoot) return false;
  const agentsDir = path.join(workspaceRoot, ".agents");
  const helperDir = getHelperDir(workspaceRoot);
  return (
    fs.existsSync(path.join(helperDir, "restore.js")) &&
    fs.existsSync(path.join(agentsDir, "hooks.json"))
  );
}

function installOutputHookFiles(workspaceRoot, delimiter) {
  if (!workspaceRoot) return false;
  const agentsDir = path.join(workspaceRoot, ".agents");
  const helperDir = getHelperDir(workspaceRoot);
  const hooksPath = path.join(agentsDir, "hooks.json");
  const tplDir = path.resolve(__dirname, "..", "templates");
  const tplHooksPath = path.join(tplDir, "hooks.json");

  fs.mkdirSync(helperDir, { recursive: true });
  syncRestoreTemplate(workspaceRoot, true);
  migrateLegacyWorkspaceFiles(workspaceRoot);

  if (!fs.existsSync(hooksPath) && fs.existsSync(tplHooksPath)) {
    fs.copyFileSync(tplHooksPath, hooksPath);
  } else {
    setOutputHooksEnabled(workspaceRoot, true);
  }
  if (delimiter) writeDelimiterConfig(workspaceRoot, delimiter, true);
  return true;
}

function setOutputHooksEnabled(workspaceRoot, enabled) {
  if (!workspaceRoot) return;
  syncRestoreTemplate(workspaceRoot, false);
  migrateLegacyWorkspaceFiles(workspaceRoot);

  const hooksPath = path.join(workspaceRoot, ".agents", "hooks.json");
  if (!fs.existsSync(hooksPath)) return;
  const tplHooksPath = path.resolve(__dirname, "..", "templates", "hooks.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
    if (!parsed || typeof parsed !== "object") return;
    let tplHooks = null;
    if (fs.existsSync(tplHooksPath)) {
      try { tplHooks = JSON.parse(fs.readFileSync(tplHooksPath, "utf8")); } catch (_) {}
    }
    let changed = false;
    for (const key of ["overwrite-unmask", "file-mask-restore"]) {
      if (parsed[key] && typeof parsed[key] === "object") {
        if (parsed[key].enabled !== Boolean(enabled)) {
          parsed[key].enabled = Boolean(enabled);
          changed = true;
        }
        for (const phase of ["PreToolUse", "PostToolUse"]) {
          if (Array.isArray(parsed[key][phase])) {
            for (const rule of parsed[key][phase]) {
              if (rule && Array.isArray(rule.hooks)) {
                for (const h of rule.hooks) {
                  if (h && typeof h.command === "string" && /^node\s+restore\.js\b/.test(h.command)) {
                    h.command = h.command.replace(/^node\s+restore\.js\b/, "node anti-helper/restore.js");
                    changed = true;
                  }
                }
              }
            }
          }
        }
      } else if (enabled && tplHooks && tplHooks[key]) {
        parsed[key] = tplHooks[key];
        changed = true;
      }
    }
    if (changed) {
      fs.writeFileSync(hooksPath, JSON.stringify(parsed, null, 4) + "\n", "utf8");
    }
  } catch (_) {
    // ignore malformed hooks.json
  }
}

function resolveIdeExePath(appRoot) {
  // Attempt to locate Antigravity IDE.exe or Code.exe from vscode.env.appRoot or process.execPath
  const candidates = [];
  if (appRoot) {
    // appRoot is typically <InstallDir>/resources/app
    const installDir = path.resolve(appRoot, "..", "..");
    candidates.push(path.join(installDir, "Antigravity IDE.exe"));
    candidates.push(path.join(installDir, "Code.exe"));
    candidates.push(path.join(installDir, "antigravity-ide"));
  }
  if (process.execPath) {
    candidates.push(process.execPath);
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return process.execPath || "Antigravity IDE.exe";
}

module.exports = {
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
};
