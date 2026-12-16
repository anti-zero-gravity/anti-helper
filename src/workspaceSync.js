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

function readJsonArray(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf8");
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x) => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
        : [];
    } catch (_) {
      // Fallback for malformed JSON (e.g. missing comma, trailing comma)
      const quoted = [];
      const re = /"([^"\\]*(?:\\.[^"\\]*)*)"/g;
      let m;
      while ((m = re.exec(raw)) !== null) {
        const val = m[1].trim();
        if (val) quoted.push(val);
      }
      if (quoted.length > 0) return Array.from(new Set(quoted));
      return raw
        .replace(/[\[\]]/g, "")
        .split(/[\r\n,]+/)
        .map((s) => s.replace(/^["'\s]+|["'\s]+$/g, "").trim())
        .filter(Boolean);
    }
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
  return readJsonArray(wordsPath);
}

function getMergedGuardWords(workspaceRoot, useBuiltin) {
  const set = new Set();
  if (useBuiltin) {
    for (const w of getBuiltinWords()) set.add(w);
  }
  if (workspaceRoot) {
    for (const w of readJsonArray(getWordsFilePath(workspaceRoot))) set.add(w);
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
  const restorePath = path.join(helperDir, "restore.js");
  const tplDir = path.resolve(__dirname, "..", "templates");
  const tplHooksPath = path.join(tplDir, "hooks.json");
  const tplRestorePath = path.join(tplDir, "restore.js");

  fs.mkdirSync(helperDir, { recursive: true });
  if (!fs.existsSync(restorePath) && fs.existsSync(tplRestorePath)) {
    fs.copyFileSync(tplRestorePath, restorePath);
  }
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
  const hooksPath = path.join(workspaceRoot, ".agents", "hooks.json");
  if (!fs.existsSync(hooksPath)) return;
  const tplHooksPath = path.resolve(__dirname, "..", "templates", "hooks.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
    if (!parsed || typeof parsed !== "object") return;
    let tplHooks = null;
    if (enabled && fs.existsSync(tplHooksPath)) {
      try { tplHooks = JSON.parse(fs.readFileSync(tplHooksPath, "utf8")); } catch (_) {}
    }
    let changed = false;
    for (const key of ["overwrite-unmask", "file-mask-restore"]) {
      if (parsed[key] && typeof parsed[key] === "object") {
        if (parsed[key].enabled !== Boolean(enabled)) {
          parsed[key].enabled = Boolean(enabled);
          changed = true;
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
  getWorkspaceWords,
  getWordsFilePath,
  getMergedGuardWords,
  addWorkspaceWord,
  removeWorkspaceWord,
  writeDelimiterConfig,
  hasOutputHookFiles,
  installOutputHookFiles,
  setOutputHooksEnabled,
  resolveIdeExePath,
};
