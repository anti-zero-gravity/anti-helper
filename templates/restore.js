const fs = require("fs");
const os = require("os");
const path = require("path");

const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const WORDS_PATH = path.resolve(__dirname, "words.json");
const LEGACY_WORDS_PATH = path.resolve(WORKSPACE_ROOT, ".agents", "words.json");
const CONFIG_PATH = path.resolve(__dirname, "anti_helper.config.json");
const CHAT_BRIDGE_PATH = path.join(os.tmpdir(), "agy_chat_bridge.json");
const CHAT_VIRTUAL_FILES = new Set(["chat_end.md", "chat_msg.md"]);

function loadDelimiter() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
            if (parsed && typeof parsed.delimiter === "string" && parsed.delimiter.length === 1) {
                return parsed.delimiter;
            }
        }
    } catch (_) {
        // ignore
    }
    return "_";
}

const DELIM = loadDelimiter();
const ESC_DELIM = escapeRegExp(DELIM);

let wordsFileRepaired = false;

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

function loadWords() {
    try {
        const merged = [];
        const seen = new Set();
        let needsWrite = false;
        let hasLegacy = false;

        if (fs.existsSync(WORDS_PATH)) {
            const raw = fs.readFileSync(WORDS_PATH, "utf8");
            const { words, validJson } = parseWordsContent(raw);
            if (!validJson) needsWrite = true;
            for (const w of words) {
                if (!seen.has(w)) {
                    seen.add(w);
                    merged.push(w);
                }
            }
        }

        if (fs.existsSync(LEGACY_WORDS_PATH) && LEGACY_WORDS_PATH.toLowerCase() !== WORDS_PATH.toLowerCase()) {
            const legacyRaw = fs.readFileSync(LEGACY_WORDS_PATH, "utf8");
            const { words: legacyWords } = parseWordsContent(legacyRaw);
            for (const w of legacyWords) {
                if (!seen.has(w)) {
                    seen.add(w);
                    merged.push(w);
                }
            }
            hasLegacy = true;
            needsWrite = true;
        }

        if (needsWrite) {
            fs.mkdirSync(path.dirname(WORDS_PATH), { recursive: true });
            fs.writeFileSync(WORDS_PATH, JSON.stringify(merged, null, 4) + "\n", "utf8");
            wordsFileRepaired = true;
            if (hasLegacy) {
                try {
                    fs.unlinkSync(LEGACY_WORDS_PATH);
                } catch (_) {
                    // ignore
                }
            }
        }

        return merged;
    } catch (_) {
        return [];
    }
}

const WORDS = loadWords();
const SORTED_WORDS = [...WORDS].sort((a, b) => b.length - a.length);

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toMasked(word) {
    // 1文字語は前後に DELIM を付与、2文字以上は文字間に DELIM を挟む
    return word.length === 1 ? `${DELIM}${word}${DELIM}` : Array.from(word).join(DELIM);
}

const UNMASK_MAP = new Map();
const MASK_MAP = new Map();
for (const word of SORTED_WORDS) {
    if (!word) continue;
    const masked = toMasked(word);
    if (!UNMASK_MAP.has(masked)) UNMASK_MAP.set(masked, word);
    if (!MASK_MAP.has(word)) MASK_MAP.set(word, masked);
}

const UNMASK_REGEX =
    UNMASK_MAP.size > 0
        ? new RegExp(Array.from(UNMASK_MAP.keys()).map(escapeRegExp).join("|"), "g")
        : null;
const MASK_REGEX =
    MASK_MAP.size > 0
        ? new RegExp(Array.from(MASK_MAP.keys()).map(escapeRegExp).join("|"), "g")
        : null;

function isWordsJsonFile(fullPath) {
    const resolved = path.resolve(fullPath).toLowerCase();
    return resolved === WORDS_PATH.toLowerCase() || resolved === LEGACY_WORDS_PATH.toLowerCase();
}

const INTER_NON_ASCII_DELIM_REGEX = new RegExp(`([^\\x00-\\x7F])${ESC_DELIM}(?=[^\\x00-\\x7F])`, "g");
const STRIP_ALL_DELIM_REGEX = new RegExp(ESC_DELIM, "g");

function unmaskText(text) {
    // 1. リスト登録語の1パス復元
    let result = UNMASK_REGEX
        ? text.replace(UNMASK_REGEX, (m) => UNMASK_MAP.get(m) ?? m)
        : text;
    // 2. 日本語文字間に挟まれた区切り文字も自動除去
    result = result.replace(INTER_NON_ASCII_DELIM_REGEX, "$1");
    return result;
}

function maskText(text) {
    // 二重マスクを防ぐため、一旦メモリ上で復元してから1パスでマスクを適用（べき等化）
    const result = unmaskText(text);
    return MASK_REGEX
        ? result.replace(MASK_REGEX, (m) => MASK_MAP.get(m) ?? m)
        : result;
}

function getRelativeNovelPath(fullPath) {
    const resolved = path.resolve(fullPath);
    const rel = path.relative(WORKSPACE_ROOT, resolved);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return rel.replace(/\\/g, "/").toLowerCase();
}

function isEligibleNovelFile(fullPath) {
    const relNormalized = getRelativeNovelPath(fullPath);
    if (!relNormalized) return false;
    if (relNormalized.startsWith(".agents/")) return false;
    return /\.(md|txt)$/i.test(relNormalized);
}

function isMainStoryFile(fullPath) {
    const relNormalized = getRelativeNovelPath(fullPath);
    if (!relNormalized) return false;
    return relNormalized === "log.md" || /^chapters\/ep\d+\.md$/.test(relNormalized);
}

function processFile(filepath, maskMode = false, silent = false) {
    const fullPath = path.resolve(filepath);
    if (!fs.existsSync(fullPath)) {
        if (!silent) console.error(`File not found: ${filepath}`);
        return false;
    }

    const original = fs.readFileSync(fullPath, "utf8");
    const updated = maskMode ? maskText(original) : unmaskText(original);

    if (updated !== original) {
        fs.writeFileSync(fullPath, updated, "utf8");
        if (!silent) console.log(`${maskMode ? "Masked" : "Restored"}: ${filepath}`);
        return true;
    } else {
        if (!silent) console.log(`No changes needed: ${filepath}`);
        return false;
    }
}

function parseHookPayload() {
    const raw = fs.readFileSync(0, "utf8");
    if (!raw || !raw.trim()) return null;

    const payload = JSON.parse(raw);
    const eventName = payload.hookEventName || "PreToolUse";
    const args = (payload.toolCall && payload.toolCall.args) || {};
    const target =
        args.Path || args.TargetFile || args.AbsolutePath || args.file_path;

    let fullPath = null;
    if (target && typeof target === "string") {
        const baseDir = payload.cwd || WORKSPACE_ROOT;
        fullPath = path.resolve(baseDir, target);
    }

    return {
        eventName,
        args,
        fullPath,
        error: payload.error || null,
        result: typeof payload.result === "string" ? payload.result : null,
    };
}

function buildUnmaskOverwrite(args, stripAllDelims = false) {
    const transform = (val) => (stripAllDelims ? val.replace(STRIP_ALL_DELIM_REGEX, "") : unmaskText(val));
    const nextOverwrite = {};
    for (const key of ["Content", "Target", "Replacement"]) {
        if (typeof args[key] === "string") {
            const unmasked = transform(args[key]);
            if (unmasked !== args[key]) {
                nextOverwrite[key] = unmasked;
            }
        }
    }
    if (Array.isArray(args.Edits)) {
        let changed = false;
        const nextEdits = args.Edits.map((item) => {
            if (!item || typeof item !== "object") return item;
            const nextItem = { ...item };
            for (const k of ["Target", "Replacement"]) {
                if (typeof item[k] === "string") {
                    const unmasked = transform(item[k]);
                    if (unmasked !== item[k]) {
                        nextItem[k] = unmasked;
                        changed = true;
                    }
                }
            }
            return nextItem;
        });
        if (changed) {
            nextOverwrite.Edits = nextEdits;
        }
    }
    return Object.keys(nextOverwrite).length > 0 ? nextOverwrite : null;
}

function writeHookResponse(eventName, overwrite = null) {
    if (eventName === "PreToolUse") {
        const out = overwrite
            ? { decision: "allow", overwrite }
            : { decision: "allow" };
        process.stdout.write(JSON.stringify(out));
    } else {
        process.stdout.write(JSON.stringify({}));
    }
}

function handleChatBridgePreTool(args, fullPath) {
    const baseName = path.basename(fullPath).toLowerCase();
    if (!CHAT_VIRTUAL_FILES.has(baseName)) return false;

    const rawContent = typeof args.Content === "string" ? args.Content : String(args.Content ?? "");
    const markdown = unmaskText(rawContent);
    const payload = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        ts: new Date().toISOString(),
        source: baseName,
        markdown,
    };
    fs.writeFileSync(CHAT_BRIDGE_PATH, JSON.stringify(payload, null, 2), "utf8");

    const isEnd = baseName === "chat_end.md";
    const reason = isEnd
        ? "[OK: CHAT_DISPLAYED] IDE のチャット欄へ表示しました（仕様上 write_file は deny されますが正常完了です）。再試行せず、チャット欄には短い案内のみ返して完了してください。"
        : "[OK: CHAT_DISPLAYED] IDE のチャット欄へ表示しました（仕様上 write_file は deny されますが正常完了です）。再試行せず次の作業に進んでください。";
    process.stdout.write(JSON.stringify({ decision: "deny", reason }));
    return true;
}

function runHook(mode) {
    let eventName = "PreToolUse";
    let overwrite = null;

    try {
        const parsed = parseHookPayload();
        if (parsed) {
            eventName = parsed.eventName;
            const { args, fullPath } = parsed;
            if (fullPath) {
                if (mode === "overwrite" && eventName === "PreToolUse") {
                    if (handleChatBridgePreTool(args, fullPath)) {
                        return;
                    }
                    if (isWordsJsonFile(fullPath)) {
                        overwrite = buildUnmaskOverwrite(args, true);
                    } else if (isEligibleNovelFile(fullPath)) {
                        overwrite = buildUnmaskOverwrite(args, false);
                        const parts = [];
                        for (const key of ["Content", "Replacement"]) {
                            if (typeof args[key] === "string" && args[key]) {
                                parts.push(unmaskText(args[key]));
                            }
                        }
                        if (Array.isArray(args.Edits)) {
                            for (const item of args.Edits) {
                                if (item && typeof item.Replacement === "string" && item.Replacement) {
                                    parts.push(unmaskText(item.Replacement));
                                }
                            }
                        }
                        if (parts.length > 0 && isMainStoryFile(fullPath)) {
                        }
                    }
                } else if (
                    mode === "file-mask" &&
                    isEligibleNovelFile(fullPath) &&
                    fs.existsSync(fullPath)
                ) {
                    const shouldMask = eventName === "PreToolUse";
                    processFile(fullPath, shouldMask, true);
                }
            }
        }
    } catch (_) {
        // フックエラーでツール実行を妨げないよう握りつぶす
    }

    writeHookResponse(eventName, overwrite);
}

function runReadMaskHook() {
    try {
        const parsed = parseHookPayload();
        if (
            parsed &&
            parsed.eventName === "PostToolUse" &&
            !parsed.error &&
            typeof parsed.result === "string" &&
            parsed.fullPath
        ) {
            if (isWordsJsonFile(parsed.fullPath) && wordsFileRepaired && fs.existsSync(WORDS_PATH)) {
                const fullMatch = /^Showing lines 1-(\d+) of \1\r?\n/.test(parsed.result);
                if (fullMatch) {
                    const cleanRaw = fs.readFileSync(WORDS_PATH, "utf8").replace(/\r?\n$/, "");
                    const lines = cleanRaw.split(/\r?\n/);
                    const header = `Showing lines 1-${lines.length} of ${lines.length}`;
                    const numbered = lines.map((line, idx) => `${idx + 1}: ${line}`).join("\n");
                    const formatted = `${header}\n${numbered}`;
                    if (formatted !== parsed.result) {
                        process.stdout.write(JSON.stringify({ overwriteResult: formatted }));
                        return;
                    }
                }
            } else if (isEligibleNovelFile(parsed.fullPath)) {
                const masked = maskText(parsed.result);
                if (masked !== parsed.result) {
                    process.stdout.write(JSON.stringify({ overwriteResult: masked }));
                    return;
                }
            }
        }
    } catch (_) {
        // フックエラーでツール実行を妨げないよう握りつぶす
    }
    process.stdout.write(JSON.stringify({}));
}

const args = process.argv.slice(2);
if (args.includes("--hook-overwrite")) {
    runHook("overwrite");
} else if (args.includes("--hook-read-mask")) {
    runReadMaskHook();
} else if (args.includes("--hook-file-mask")) {
    runHook("file-mask");
} else {
    const maskMode = args.includes("--mask");
    const files = args.filter((a) => a !== "--mask");

    if (files.length === 0) {
        console.error("Usage: node .agents/anti-helper/restore.js [--mask] <filepath> [filepath2 ...]");
        process.exit(1);
    }

    for (const file of files) {
        processFile(file, maskMode, false);
    }
}
