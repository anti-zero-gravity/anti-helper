const fs = require("fs");
const os = require("os");
const path = require("path");

const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const WORDS_PATH = path.resolve(__dirname, "words.json");
const LEGACY_WORDS_PATH = path.resolve(WORKSPACE_ROOT, ".agents", "words.json");
const CONFIG_PATH = path.resolve(__dirname, "anti_helper.config.json");
const CHAT_BRIDGE_PATH = path.join(os.tmpdir(), "agy_chat_bridge.json");
const CHAT_VIRTUAL_FILES = new Set(["chat_end.md", "chat_msg.md"]);

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeRuleName(rule) {
    if (typeof rule !== "string") return "smart";
    const r = rule.trim().toLowerCase();
    if (r === "s" || r === "strict") return "strict";
    if (r === "a" || r === "all" || r === "strip-all") return "all";
    return "smart";
}

function normalizeSingleStyle(style) {
    if (typeof style !== "string") return "wrap";
    const s = style.trim().toLowerCase();
    if (s === "prefix" || s === "p") return "prefix";
    if (s === "suffix" || s === "s") return "suffix";
    if (s === "no-read-mask" || s === "none" || s === "n") return "no-read-mask";
    return "wrap";
}

function loadConfig() {
    const cfg = {
        delimiter: "_",
        extraDelimiters: [],
        rule: "smart",
        singleCharStyle: "wrap",
        replacements: {},
        bidirectionalReplacements: true,
    };
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                if (typeof parsed.delimiter === "string" && parsed.delimiter.length > 0) {
                    cfg.delimiter = parsed.delimiter;
                }
                if (typeof parsed.delimiterOverride === "string" && parsed.delimiterOverride.length > 0) {
                    cfg.delimiter = parsed.delimiterOverride;
                }
                if (Array.isArray(parsed.extraDelimiters)) {
                    cfg.extraDelimiters = parsed.extraDelimiters.filter(
                        (d) => typeof d === "string" && d.length > 0
                    );
                }
                if (typeof parsed.rule === "string") {
                    cfg.rule = normalizeRuleName(parsed.rule);
                }
                if (typeof parsed.singleCharStyle === "string") {
                    cfg.singleCharStyle = normalizeSingleStyle(parsed.singleCharStyle);
                }
                if (parsed.replacements && typeof parsed.replacements === "object" && !Array.isArray(parsed.replacements)) {
                    for (const [k, v] of Object.entries(parsed.replacements)) {
                        if (k && typeof v === "string") {
                            cfg.replacements[k] = v;
                        }
                    }
                }
                if (typeof parsed.bidirectionalReplacements === "boolean") {
                    cfg.bidirectionalReplacements = parsed.bidirectionalReplacements;
                }
            }
        }
    } catch (_) {
        // Ignore malformed config and fall back to defaults
    }
    return cfg;
}

const CONFIG = loadConfig();
const BASE_DELIM = CONFIG.delimiter;
const STRIP_BASE_DELIM_REGEX = new RegExp(escapeRegExp(BASE_DELIM), "g");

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
                const t = item.trim().replace(STRIP_BASE_DELIM_REGEX, "");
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
        // Fall through to loose token parser for missing commas or unquoted lines
    }

    const body = raw.replace(/^\s*\[/, "").replace(/\]\s*$/, "");
    const result = [];
    const seen = new Set();
    const tokenRe = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^"',\uFF0C\u3001\[\]\r\n]+)/g;
    let m;
    while ((m = tokenRe.exec(body)) !== null) {
        const candidate = (m[1] ?? m[2] ?? m[3] ?? "").trim().replace(STRIP_BASE_DELIM_REGEX, "");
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
const SORTED_WORDS = [...WORDS].sort((a, b) => Array.from(b).length - Array.from(a).length);

function isWordsJsonFile(fullPath) {
    const resolved = path.resolve(fullPath).toLowerCase();
    return resolved === WORDS_PATH.toLowerCase() || resolved === LEGACY_WORDS_PATH.toLowerCase();
}

// East Asian lexical character ranges (excludes punctuation and brackets)
const CJK_LEXICAL_CHAR_SRC =
    "[\\u3040-\\u309F\\u30A0-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\uFF66-\\uFF9F\\u3005-\\u3007\\u30F5\\u30F6\\u30FC]";

function formatDelimitedWord(word, delim, singleStyle) {
    const chars = Array.from(word);
    if (chars.length !== 1) return chars.join(delim);
    if (singleStyle === "prefix") return `${delim}${word}`;
    if (singleStyle === "suffix") return `${word}${delim}`;
    return `${delim}${word}${delim}`;
}

function parseMapSpec(spec) {
    const out = {};
    if (typeof spec !== "string" || !spec) return out;
    const pairs = spec.split(";");
    for (const pair of pairs) {
        if (!pair) continue;
        let sepIdx = pair.indexOf("=>");
        let sepLen = 2;
        if (sepIdx === -1) {
            sepIdx = pair.indexOf(">");
            sepLen = 1;
        }
        if (sepIdx === -1) {
            sepIdx = pair.indexOf(":");
            sepLen = 1;
        }
        if (sepIdx > 0) {
            const from = pair.slice(0, sepIdx);
            const to = pair.slice(sepIdx + sepLen);
            if (from) out[from] = to;
        }
    }
    return out;
}

function buildDelimRegexes(delim) {
    const esc = escapeRegExp(delim);
    return {
        delim,
        stripAll: new RegExp(esc, "g"),
        wrappedSingle: new RegExp(
            `(?<![A-Za-z0-9${esc}])${esc}(${CJK_LEXICAL_CHAR_SRC})${esc}(?![A-Za-z0-9${esc}])`,
            "g"
        ),
        numericUnit: new RegExp(
            `(?<![A-Za-z0-9${esc}/\\\\\\[\\]()"'.:-])[1-9](?:${esc}\\d)*${esc}(?=${CJK_LEXICAL_CHAR_SRC}(?![^\\s\\r\\n/\\\\\\[\\]()]*\\.[A-Za-z0-9]{1,6}\\b))`,
            "g"
        ),
        interNonAscii: new RegExp(`([^\\x00-\\x7F])${esc}(?=[^\\x00-\\x7F])`, "g"),
    };
}

function createTransformer(overrides = {}) {
    const primaryDelim =
        typeof overrides.delim === "string" && overrides.delim.length > 0 ? overrides.delim : BASE_DELIM;
    const rule = overrides.rule ? normalizeRuleName(overrides.rule) : CONFIG.rule;
    const singleStyle = overrides.singleCharStyle
        ? normalizeSingleStyle(overrides.singleCharStyle)
        : CONFIG.singleCharStyle;

    const delimList = [];
    const seenDelims = new Set();
    for (const d of [primaryDelim, ...(overrides.extraDelimiters || []), ...CONFIG.extraDelimiters]) {
        if (typeof d === "string" && d.length > 0 && !seenDelims.has(d)) {
            seenDelims.add(d);
            delimList.push(d);
        }
    }

    const mergedReplacements = { ...CONFIG.replacements, ...(overrides.map || {}) };
    const replacementEntries = Object.entries(mergedReplacements).sort(
        (a, b) => Array.from(b[0]).length - Array.from(a[0]).length
    );

    const restoreMap = new Map();
    for (const [alias, actual] of replacementEntries) {
        if (alias && alias !== actual && !restoreMap.has(alias)) {
            restoreMap.set(alias, actual);
        }
    }
    for (const d of delimList) {
        for (const word of SORTED_WORDS) {
            if (!word) continue;
            const variants =
                Array.from(word).length === 1
                    ? [formatDelimitedWord(word, d, singleStyle), `${d}${word}${d}`]
                    : [Array.from(word).join(d)];
            for (const v of variants) {
                if (v !== word && !restoreMap.has(v)) {
                    restoreMap.set(v, word);
                }
            }
        }
    }

    const restoreKeys = Array.from(restoreMap.keys()).sort(
        (a, b) => Array.from(b).length - Array.from(a).length
    );
    const restoreRegex =
        restoreKeys.length > 0 ? new RegExp(restoreKeys.map(escapeRegExp).join("|"), "g") : null;

    const applyMap = new Map();
    if (CONFIG.bidirectionalReplacements) {
        for (const [alias, actual] of replacementEntries) {
            if (actual && alias && actual !== alias && !applyMap.has(actual)) {
                applyMap.set(actual, alias);
            }
        }
    }
    for (const word of SORTED_WORDS) {
        if (!word) continue;
        if (Array.from(word).length === 1 && singleStyle === "no-read-mask") continue;
        if (!applyMap.has(word)) {
            applyMap.set(word, formatDelimitedWord(word, primaryDelim, singleStyle));
        }
    }

    const applyKeys = Array.from(applyMap.keys()).sort(
        (a, b) => Array.from(b).length - Array.from(a).length
    );
    const applyRegex =
        applyKeys.length > 0 ? new RegExp(applyKeys.map(escapeRegExp).join("|"), "g") : null;

    const delimPatterns = delimList.map(buildDelimRegexes);

    function unmask(text) {
        if (typeof text !== "string" || !text) return text;
        let result = restoreRegex ? text.replace(restoreRegex, (m) => restoreMap.get(m) ?? m) : text;

        if (rule === "all") {
            for (const dp of delimPatterns) {
                result = result.replace(dp.stripAll, "");
            }
            return result;
        }

        if (rule === "strict") {
            return result;
        }

        for (const dp of delimPatterns) {
            result = result.replace(dp.wrappedSingle, "$1");
            result = result.replace(dp.numericUnit, (m) => m.replace(dp.stripAll, ""));
            result = result.replace(dp.interNonAscii, "$1");
        }
        return result;
    }

    function mask(text) {
        if (typeof text !== "string" || !text) return text;
        const normalized = unmask(text);
        return applyRegex ? normalized.replace(applyRegex, (m) => applyMap.get(m) ?? m) : normalized;
    }

    return { unmask, mask, primaryDelim, delimList };
}

const DEFAULT_TRANSFORMER = createTransformer();

function unmaskText(text) {
    return DEFAULT_TRANSFORMER.unmask(text);
}

function maskText(text) {
    return DEFAULT_TRANSFORMER.mask(text);
}

// Stateless 1-step inline header directive parser (e.g. "@0", "@1", "@d=/", "@r=s", "@m=A>B", "@1 @d=/ @r=s")
const INLINE_DIRECTIVE_LINE_RE =
    /^@((?:0|1|d=\S+|r=\S+|s=\S+|m=\S+)(?:[ \t]+@?(?:0|1|d=\S+|r=\S+|s=\S+|m=\S+))*)[ \t]*(?:\r?\n|$)/;

function parseInlineDirective(text) {
    if (typeof text !== "string" || !text.startsWith("@")) {
        return { hasDirective: false, body: text, directive: null };
    }
    const match = INLINE_DIRECTIVE_LINE_RE.exec(text);
    if (!match) {
        return { hasDirective: false, body: text, directive: null };
    }

    const tokens = match[1].trim().split(/[ \t]+/);
    const directive = {
        off: false,
        forceOn: false,
        delim: null,
        rule: null,
        singleCharStyle: null,
        map: null,
    };

    for (const rawTok of tokens) {
        const tok = rawTok.startsWith("@") ? rawTok.slice(1) : rawTok;
        if (tok === "0") {
            directive.off = true;
        } else if (tok === "1") {
            directive.forceOn = true;
        } else if (tok.startsWith("d=") && tok.length > 2) {
            directive.delim = tok.slice(2);
        } else if (tok.startsWith("r=") && tok.length > 2) {
            directive.rule = normalizeRuleName(tok.slice(2));
        } else if (tok.startsWith("s=") && tok.length > 2) {
            directive.singleCharStyle = normalizeSingleStyle(tok.slice(2));
        } else if (tok.startsWith("m=") && tok.length > 2) {
            directive.map = { ...(directive.map || {}), ...parseMapSpec(tok.slice(2)) };
        }
    }

    return {
        hasDirective: true,
        body: text.slice(match[0].length),
        directive,
    };
}

function hasCustomTransformOptions(directive) {
    return Boolean(
        directive && (directive.delim || directive.rule || directive.singleCharStyle || directive.map)
    );
}

function hasExplicitReadBypass(rawPath) {
    if (typeof rawPath !== "string") return false;
    return /(?:^|[\\/])\.(?:[\\/])/.test(rawPath);
}

function getRelativePathUnder(rootDir, fullPath) {
    if (!rootDir || !fullPath) return null;
    const resolvedRoot = path.resolve(rootDir);
    const resolvedTarget = path.resolve(fullPath);
    const rel = path.relative(resolvedRoot, resolvedTarget);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return rel.replace(/\\/g, "/").toLowerCase();
}

function isProtectedInternalPath(fullPath, cwd = null) {
    if (!fullPath || isWordsJsonFile(fullPath)) return true;
    const relWs = getRelativePathUnder(WORKSPACE_ROOT, fullPath);
    const relCwd = !relWs && cwd ? getRelativePathUnder(cwd, fullPath) : null;
    const rel = relWs || relCwd;
    if (rel && (rel.startsWith(".agents/") || rel.startsWith(".agent/"))) {
        return true;
    }
    const normalized = path.resolve(fullPath).replace(/\\/g, "/").toLowerCase();
    if (normalized.includes("/.system_generated/")) return true;
    return false;
}

function isSessionArtifactTextFile(fullPath) {
    const normalized = path.resolve(fullPath).replace(/\\/g, "/").toLowerCase();
    if (!/\/\.gemini\/antigravity\/brain\/[^/]+\//.test(normalized)) return false;
    if (normalized.includes("/.system_generated/")) return false;
    return /\.(md|txt)$/i.test(normalized);
}

function isEligibleTextFile(fullPath, cwd = null) {
    if (!fullPath || isProtectedInternalPath(fullPath, cwd)) return false;

    const relWs = getRelativePathUnder(WORKSPACE_ROOT, fullPath);
    const relCwd = !relWs && cwd ? getRelativePathUnder(cwd, fullPath) : null;
    const relNormalized = relWs || relCwd;

    if (relNormalized) {
        return /\.(md|txt)$/i.test(relNormalized);
    }

    return isSessionArtifactTextFile(fullPath);
}

function parseCliOverrides(rawArgs) {
    const overrides = { extraDelimiters: [], map: {} };
    const rest = [];
    for (let i = 0; i < rawArgs.length; i++) {
        const a = rawArgs[i];
        if (a === "--delim" && i + 1 < rawArgs.length) {
            overrides.delim = rawArgs[++i];
        } else if (a.startsWith("--delim=")) {
            overrides.delim = a.slice("--delim=".length);
        } else if (a === "--rule" && i + 1 < rawArgs.length) {
            overrides.rule = rawArgs[++i];
        } else if (a.startsWith("--rule=")) {
            overrides.rule = a.slice("--rule=".length);
        } else if (a === "--single" && i + 1 < rawArgs.length) {
            overrides.singleCharStyle = rawArgs[++i];
        } else if (a.startsWith("--single=")) {
            overrides.singleCharStyle = a.slice("--single=".length);
        } else if (a === "--map" && i + 1 < rawArgs.length) {
            Object.assign(overrides.map, parseMapSpec(rawArgs[++i]));
        } else if (a.startsWith("--map=")) {
            Object.assign(overrides.map, parseMapSpec(a.slice("--map=".length)));
        } else {
            rest.push(a);
        }
    }
    const hasOverrides = Boolean(
        overrides.delim ||
            overrides.rule ||
            overrides.singleCharStyle ||
            Object.keys(overrides.map).length > 0
    );
    return {
        transformer: hasOverrides ? createTransformer(overrides) : DEFAULT_TRANSFORMER,
        rest,
    };
}

function processFile(filepath, maskMode = false, silent = false, transformer = DEFAULT_TRANSFORMER) {
    const fullPath = path.resolve(filepath);
    if (!fs.existsSync(fullPath)) {
        if (!silent) console.error(`File not found: ${filepath}`);
        return false;
    }

    const original = fs.readFileSync(fullPath, "utf8");
    const updated = maskMode ? transformer.mask(original) : transformer.unmask(original);

    if (updated !== original) {
        fs.writeFileSync(fullPath, updated, "utf8");
        if (!silent) console.log(`${maskMode ? "Masked" : "Restored"}: ${filepath}`);
        return true;
    } else {
        if (!silent) console.log(`No changes needed: ${filepath}`);
        return false;
    }
}

function extractLinesCommand(cmdArgs, transformer = DEFAULT_TRANSFORMER) {
    const flags = new Set(cmdArgs.filter((a) => a.startsWith("--")));
    const positional = cmdArgs.filter((a) => !a.startsWith("--"));
    if (positional.length < 3) {
        console.error(
            "Usage: node .agents/anti-helper/restore.js --extract <src> <startLine>-<endLine> <dest> [--append] [--delete-source] [--raw]"
        );
        process.exit(1);
    }

    const [srcArg, rangeArg, destArg] = positional;
    const rangeMatch = /^(\d+)-(\d+)$/.exec(rangeArg.trim());
    if (!rangeMatch) {
        console.error(`Invalid line range "${rangeArg}". Expected: <startLine>-<endLine> (1-indexed, inclusive).`);
        process.exit(1);
    }

    const startLine = parseInt(rangeMatch[1], 10);
    const endLine = parseInt(rangeMatch[2], 10);
    if (startLine < 1 || endLine < startLine) {
        console.error(`Invalid line numbers: ${startLine}-${endLine}`);
        process.exit(1);
    }

    const srcPath = path.resolve(srcArg);
    const destPath = path.resolve(destArg);
    if (!fs.existsSync(srcPath)) {
        console.error(`Source file not found: ${srcArg}`);
        process.exit(1);
    }

    const raw = fs.readFileSync(srcPath, "utf8");
    const eol = raw.includes("\r\n") ? "\r\n" : "\n";
    const hasTrailingNewline = /\r?\n$/.test(raw);
    const lines = raw.replace(/\r?\n$/, "").split(/\r?\n/);

    if (endLine > lines.length) {
        console.error(`End line ${endLine} exceeds total lines (${lines.length}) in ${srcArg}`);
        process.exit(1);
    }

    const extractedSlice = lines.slice(startLine - 1, endLine).join(eol);
    const extractedText = (flags.has("--raw") ? extractedSlice : transformer.unmask(extractedSlice)) + eol;

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    if (flags.has("--append") && fs.existsSync(destPath)) {
        const existing = fs.readFileSync(destPath, "utf8");
        const sep = existing.length > 0 && !/\r?\n$/.test(existing) ? eol : "";
        fs.writeFileSync(destPath, existing + sep + extractedText, "utf8");
    } else {
        fs.writeFileSync(destPath, extractedText, "utf8");
    }

    if (flags.has("--delete-source")) {
        const remaining = [...lines.slice(0, startLine - 1), ...lines.slice(endLine)];
        if (startLine === 1) {
            while (remaining.length > 0 && remaining[0].trim() === "") {
                remaining.shift();
            }
        }
        const nextSrc = remaining.length > 0 ? remaining.join(eol) + (hasTrailingNewline ? eol : "") : "";
        fs.writeFileSync(srcPath, nextSrc, "utf8");
    }

    console.log(
        `Extracted lines ${startLine}-${endLine} (${endLine - startLine + 1} lines) from ${path.basename(srcPath)} -> ${path.basename(destPath)}${
            flags.has("--delete-source") ? " (deleted from source)" : ""
        }`
    );
}

function checkDictionaryCommand(cmdArgs, transformer = DEFAULT_TRANSFORMER) {
    console.log(`Dictionary entries loaded: ${WORDS.length} (delimiter: "${transformer.primaryDelim}")`);
    const singleCharEntries = WORDS.filter((w) => Array.from(w).length === 1);
    if (singleCharEntries.length > 0) {
        console.log(
            `Single-character entries (${singleCharEntries.length}): ${singleCharEntries.join(", ")} (verify they do not collide with general compound terms)`
        );
    } else {
        console.log("No single-character entries registered.");
    }
    const replacementCount = Object.keys(CONFIG.replacements).length;
    if (replacementCount > 0) {
        console.log(`Configured replacement pairs: ${replacementCount}`);
    }
    if (wordsFileRepaired) {
        console.log("Note: words.json formatting was automatically normalized.");
    }

    const patIdx = cmdArgs.indexOf("--pattern");
    if (patIdx !== -1) {
        const patternSrc = cmdArgs[patIdx + 1];
        if (!patternSrc) {
            console.error("Usage: node .agents/anti-helper/restore.js --check-dict --pattern <regex> <filepath ...>");
            process.exit(1);
        }
        let scanRegex;
        try {
            scanRegex = new RegExp(patternSrc, "g");
        } catch (err) {
            console.error(`Invalid regular expression "${patternSrc}": ${err.message}`);
            process.exit(1);
        }

        const targetFiles = cmdArgs.filter((_, i) => i !== patIdx && i !== patIdx + 1 && !cmdArgs[i].startsWith("--"));
        const wordSet = new Set(WORDS);
        for (const file of targetFiles) {
            const fullPath = path.resolve(file);
            if (!fs.existsSync(fullPath)) {
                console.error(`File not found: ${file}`);
                continue;
            }
            const text = transformer.unmask(fs.readFileSync(fullPath, "utf8"));
            const unmatched = new Set();
            const matches = text.match(scanRegex) || [];
            for (const tok of matches) {
                if (tok && !wordSet.has(tok)) {
                    unmatched.add(tok);
                }
            }
            console.log(
                `Scan [${path.basename(fullPath)}]: ${
                    unmatched.size > 0
                        ? `unregistered matches -> ${Array.from(unmatched).join(", ")}`
                        : "all matches registered"
                }`
            );
        }
    }
}

function parseHookPayload() {
    const raw = fs.readFileSync(0, "utf8");
    if (!raw || !raw.trim()) return null;

    const payload = JSON.parse(raw);
    const eventName = payload.hookEventName || "PreToolUse";
    const args = (payload.toolCall && payload.toolCall.args) || {};
    const rawTarget =
        args.Path || args.TargetFile || args.AbsolutePath || args.file_path || null;

    const cwd = payload.cwd || null;
    let fullPath = null;
    if (rawTarget && typeof rawTarget === "string") {
        const baseDir = cwd || WORKSPACE_ROOT;
        fullPath = path.resolve(baseDir, rawTarget);
    }

    return {
        eventName,
        args,
        cwd,
        rawTarget,
        fullPath,
        error: payload.error || null,
        result: typeof payload.result === "string" ? payload.result : null,
    };
}

function buildWordsJsonOverwrite(args) {
    const stripAll = (val) => val.replace(STRIP_BASE_DELIM_REGEX, "");
    const nextOverwrite = {};
    for (const key of ["Content", "Target", "Replacement"]) {
        if (typeof args[key] === "string") {
            const cleaned = stripAll(args[key]);
            if (cleaned !== args[key]) nextOverwrite[key] = cleaned;
        }
    }
    if (Array.isArray(args.Edits)) {
        let changed = false;
        const nextEdits = args.Edits.map((item) => {
            if (!item || typeof item !== "object") return item;
            const nextItem = { ...item };
            for (const k of ["Target", "Replacement"]) {
                if (typeof item[k] === "string") {
                    const cleaned = stripAll(item[k]);
                    if (cleaned !== item[k]) {
                        nextItem[k] = cleaned;
                        changed = true;
                    }
                }
            }
            return nextItem;
        });
        if (changed) nextOverwrite.Edits = nextEdits;
    }
    return Object.keys(nextOverwrite).length > 0 ? nextOverwrite : null;
}

function resolvePairTransform(targetStr, replacementStr, baseEligible) {
    const parsedRep = typeof replacementStr === "string" ? parseInlineDirective(replacementStr) : null;
    const parsedTgt = typeof targetStr === "string" ? parseInlineDirective(targetStr) : null;
    const directive =
        (parsedRep && parsedRep.hasDirective && parsedRep.directive) ||
        (parsedTgt && parsedTgt.hasDirective && parsedTgt.directive) ||
        null;

    const cleanRep = parsedRep ? parsedRep.body : replacementStr;
    const cleanTgt = parsedTgt ? parsedTgt.body : targetStr;

    if (directive && directive.off) {
        return { nextTarget: cleanTgt, nextReplacement: cleanRep };
    }

    const shouldApply = baseEligible || Boolean(directive && directive.forceOn);
    if (!shouldApply) {
        return { nextTarget: cleanTgt, nextReplacement: cleanRep };
    }

    const repTransformer = hasCustomTransformOptions(directive)
        ? createTransformer(directive)
        : DEFAULT_TRANSFORMER;
    const tgtTransformer =
        directive && directive.delim && directive.delim !== BASE_DELIM
            ? createTransformer({ ...directive, extraDelimiters: [BASE_DELIM] })
            : repTransformer;

    return {
        nextTarget: typeof cleanTgt === "string" ? tgtTransformer.unmask(cleanTgt) : cleanTgt,
        nextReplacement: typeof cleanRep === "string" ? repTransformer.unmask(cleanRep) : cleanRep,
    };
}

function buildHookOverwrite(args, baseEligible) {
    const nextOverwrite = {};

    if (typeof args.Content === "string") {
        const parsed = parseInlineDirective(args.Content);
        let finalContent = parsed.body;
        const shouldApply = (!parsed.directive || !parsed.directive.off) &&
            (baseEligible || Boolean(parsed.directive && parsed.directive.forceOn));
        if (shouldApply) {
            const tr = hasCustomTransformOptions(parsed.directive)
                ? createTransformer(parsed.directive)
                : DEFAULT_TRANSFORMER;
            finalContent = tr.unmask(finalContent);
        }
        if (finalContent !== args.Content) {
            nextOverwrite.Content = finalContent;
        }
    }

    if (typeof args.Target === "string" || typeof args.Replacement === "string") {
        const { nextTarget, nextReplacement } = resolvePairTransform(
            args.Target,
            args.Replacement,
            baseEligible
        );
        if (typeof args.Target === "string" && nextTarget !== args.Target) {
            nextOverwrite.Target = nextTarget;
        }
        if (typeof args.Replacement === "string" && nextReplacement !== args.Replacement) {
            nextOverwrite.Replacement = nextReplacement;
        }
    }

    if (Array.isArray(args.Edits)) {
        let changed = false;
        const nextEdits = args.Edits.map((item) => {
            if (!item || typeof item !== "object") return item;
            const { nextTarget, nextReplacement } = resolvePairTransform(
                item.Target,
                item.Replacement,
                baseEligible
            );
            const nextItem = { ...item };
            if (typeof item.Target === "string" && nextTarget !== item.Target) {
                nextItem.Target = nextTarget;
                changed = true;
            }
            if (typeof item.Replacement === "string" && nextReplacement !== item.Replacement) {
                nextItem.Replacement = nextReplacement;
                changed = true;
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
    const parsed = parseInlineDirective(rawContent);
    const tr = hasCustomTransformOptions(parsed.directive)
        ? createTransformer(parsed.directive)
        : DEFAULT_TRANSFORMER;
    const markdown = parsed.directive && parsed.directive.off ? parsed.body : tr.unmask(parsed.body);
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
            const { args, cwd, fullPath } = parsed;
            if (fullPath) {
                if (mode === "overwrite" && eventName === "PreToolUse") {
                    if (handleChatBridgePreTool(args, fullPath)) {
                        return;
                    }
                    if (isWordsJsonFile(fullPath)) {
                        overwrite = buildWordsJsonOverwrite(args);
                    } else if (!isProtectedInternalPath(fullPath, cwd)) {
                        const baseEligible = isEligibleTextFile(fullPath, cwd);
                        overwrite = buildHookOverwrite(args, baseEligible);
                    }
                } else if (
                    mode === "file-mask" &&
                    isEligibleTextFile(fullPath, cwd) &&
                    fs.existsSync(fullPath)
                ) {
                    const shouldMask = eventName === "PreToolUse";
                    processFile(fullPath, shouldMask, true);
                }
            }
        }
    } catch (_) {
        // Do not block tool execution on unexpected hook payload errors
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
            if (hasExplicitReadBypass(parsed.rawTarget)) {
                process.stdout.write(JSON.stringify({}));
                return;
            }
            if (isWordsJsonFile(parsed.fullPath) && wordsFileRepaired && fs.existsSync(WORDS_PATH)) {
                const fullMatch = /^Showing lines 1-(\d+) of \1\r?\n/.test(parsed.result);
                if (fullMatch) {
                    const cleanRaw = fs.readFileSync(WORDS_PATH, "utf8").replace(/\r?\n$/, "");
                    const lines = cleanRaw.split(/\r?\n/);
                    const header = `Showing lines 1-${lines.length} of ${lines.length}`;
                    const formatted = `${header}\n${cleanRaw}`;
                    if (formatted !== parsed.result) {
                        process.stdout.write(JSON.stringify({ overwriteResult: formatted }));
                        return;
                    }
                }
            } else if (isEligibleTextFile(parsed.fullPath, parsed.cwd)) {
                const masked = maskText(parsed.result);
                if (masked !== parsed.result) {
                    process.stdout.write(JSON.stringify({ overwriteResult: masked }));
                    return;
                }
            }
        }
    } catch (_) {
        // Do not block tool execution on unexpected hook payload errors
    }
    process.stdout.write(JSON.stringify({}));
}

const rawArgs = process.argv.slice(2);
if (rawArgs.includes("--hook-overwrite")) {
    runHook("overwrite");
} else if (rawArgs.includes("--hook-read-mask")) {
    runReadMaskHook();
} else if (rawArgs.includes("--hook-file-mask")) {
    runHook("file-mask");
} else {
    const { transformer, rest } = parseCliOverrides(rawArgs);
    if (rest.includes("--stdin-mask")) {
        const input = fs.readFileSync(0, "utf8");
        process.stdout.write(transformer.mask(input));
    } else if (rest.includes("--stdin-unmask")) {
        const input = fs.readFileSync(0, "utf8");
        process.stdout.write(transformer.unmask(input));
    } else if (rest[0] === "--extract") {
        extractLinesCommand(rest.slice(1), transformer);
    } else if (rest[0] === "--check-dict") {
        checkDictionaryCommand(rest.slice(1), transformer);
    } else {
        const maskMode = rest.includes("--mask");
        const files = rest.filter((a) => a !== "--mask");

        if (files.length === 0) {
            console.error(
                "Usage:\n" +
                    "  node .agents/anti-helper/restore.js [--mask] [--delim <str>] [--rule <smart|strict|all>] [--map <from>to>] <filepath ...>\n" +
                    "  node .agents/anti-helper/restore.js --stdin-mask | --stdin-unmask [--delim <str>] [--rule <smart|strict|all>] [--map <from>to>]\n" +
                    "  node .agents/anti-helper/restore.js --extract <src> <start>-<end> <dest> [--append] [--delete-source] [--raw]\n" +
                    "  node .agents/anti-helper/restore.js --check-dict [--pattern <regex> <filepath ...>]"
            );
            process.exit(1);
        }

        for (const file of files) {
            processFile(file, maskMode, false, transformer);
        }
    }
}
