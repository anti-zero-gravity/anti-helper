const fs = require("fs");
const path = require("path");

const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const WORDS_PATH = path.resolve(__dirname, "words.json");
const CONFIG_PATH = path.resolve(__dirname, "anti_helper.config.json");

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function loadDelimiter() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
            if (parsed && typeof parsed.delimiter === "string" && parsed.delimiter.length > 0) {
                return parsed.delimiter;
            }
        }
    } catch (_) {
        // Ignore malformed config and fall back to "_"
    }
    return "_";
}

const DELIM = loadDelimiter();
const ESC_DELIM = escapeRegExp(DELIM);
const STRIP_DELIM_RE = new RegExp(ESC_DELIM, "g");

function loadWords() {
    try {
        if (!fs.existsSync(WORDS_PATH)) return [];
        const parsed = JSON.parse(fs.readFileSync(WORDS_PATH, "utf8"));
        if (!Array.isArray(parsed)) return [];

        const cleaned = [];
        const seen = new Set();
        let needsNormalize = false;

        for (const item of parsed) {
            if (typeof item !== "string") {
                needsNormalize = true;
                continue;
            }
            const t = item.trim().replace(STRIP_DELIM_RE, "");
            if (!t || seen.has(t)) {
                needsNormalize = true;
                continue;
            }
            if (t !== item) needsNormalize = true;
            seen.add(t);
            cleaned.push(t);
        }

        if (needsNormalize) {
            fs.mkdirSync(path.dirname(WORDS_PATH), { recursive: true });
            fs.writeFileSync(WORDS_PATH, JSON.stringify(cleaned, null, 4) + "\n", "utf8");
        }
        return cleaned;
    } catch (_) {
        return [];
    }
}

const WORDS = loadWords();
const SORTED_WORDS = [...WORDS].sort((a, b) => Array.from(b).length - Array.from(a).length);

function isWordsJsonFile(fullPath) {
    return Boolean(fullPath) && path.resolve(fullPath).toLowerCase() === WORDS_PATH.toLowerCase();
}

// East Asian lexical character ranges (excludes punctuation and brackets)
const CJK_LEXICAL_CHAR_SRC =
    "[\\u3040-\\u309F\\u30A0-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\uFF66-\\uFF9F\\u3005-\\u3007\\u30F5\\u30F6\\u30FC]";

function formatDelimitedWord(word) {
    const chars = Array.from(word);
    return chars.length === 1 ? `${DELIM}${word}${DELIM}` : chars.join(DELIM);
}

const RESTORE_MAP = new Map();
const APPLY_MAP = new Map();

for (const word of SORTED_WORDS) {
    if (!word) continue;
    const masked = formatDelimitedWord(word);
    if (masked !== word && !RESTORE_MAP.has(masked)) {
        RESTORE_MAP.set(masked, word);
    }
    if (!APPLY_MAP.has(word)) {
        APPLY_MAP.set(word, masked);
    }
}

const RESTORE_KEYS = Array.from(RESTORE_MAP.keys()).sort((a, b) => Array.from(b).length - Array.from(a).length);
const RESTORE_RE = RESTORE_KEYS.length > 0 ? new RegExp(RESTORE_KEYS.map(escapeRegExp).join("|"), "g") : null;
const APPLY_RE = SORTED_WORDS.length > 0 ? new RegExp(SORTED_WORDS.map(escapeRegExp).join("|"), "g") : null;

const WRAPPED_SINGLE_RE = new RegExp(
    `(?<![A-Za-z0-9${ESC_DELIM}])${ESC_DELIM}(${CJK_LEXICAL_CHAR_SRC})${ESC_DELIM}(?![A-Za-z0-9${ESC_DELIM}])`,
    "g"
);
const NUMERIC_UNIT_RE = new RegExp(
    `(?<![A-Za-z0-9${ESC_DELIM}/\\\\\\[\\]()"'.:-])[1-9](?:${ESC_DELIM}\\d)*${ESC_DELIM}(?=${CJK_LEXICAL_CHAR_SRC}(?![^\\s\\r\\n/\\\\\\[\\]()]*\\.[A-Za-z0-9]{1,6}\\b))`,
    "g"
);
const INTER_NON_ASCII_RE = new RegExp(`([^\\x00-\\x7F])${ESC_DELIM}(?=[^\\x00-\\x7F])`, "g");

function unmaskText(text) {
    if (typeof text !== "string" || !text) return text;
    let result = RESTORE_RE ? text.replace(RESTORE_RE, (m) => RESTORE_MAP.get(m) ?? m) : text;
    result = result.replace(WRAPPED_SINGLE_RE, "$1");
    result = result.replace(NUMERIC_UNIT_RE, (m) => m.replace(STRIP_DELIM_RE, ""));
    result = result.replace(INTER_NON_ASCII_RE, "$1");
    return result;
}

function maskText(text) {
    if (typeof text !== "string" || !text) return text;
    const normalized = unmaskText(text);
    return APPLY_RE ? normalized.replace(APPLY_RE, (m) => APPLY_MAP.get(m) ?? m) : normalized;
}

// Stateless 1-step disable header directive ("@0" on line 1)
const DISABLE_DIRECTIVE_RE = /^@0[ \t]*(?:\r?\n|$)/;

function parseDisableDirective(text) {
    if (typeof text !== "string" || !text.startsWith("@0")) {
        return { off: false, body: text };
    }
    const match = DISABLE_DIRECTIVE_RE.exec(text);
    if (!match) {
        return { off: false, body: text };
    }
    return { off: true, body: text.slice(match[0].length) };
}

function hasExplicitReadBypass(rawPath) {
    return typeof rawPath === "string" && /(?:^|[\\/])\.(?:[\\/])/.test(rawPath);
}

function getRelativePathUnder(rootDir, fullPath) {
    if (!rootDir || !fullPath) return null;
    const rel = path.relative(path.resolve(rootDir), path.resolve(fullPath));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return rel.replace(/\\/g, "/").toLowerCase();
}

function isProtectedInternalPath(fullPath, cwd = null) {
    if (!fullPath || isWordsJsonFile(fullPath)) return true;
    const rel = getRelativePathUnder(WORKSPACE_ROOT, fullPath) || (cwd ? getRelativePathUnder(cwd, fullPath) : null);
    if (rel && (rel.startsWith(".agents/") || rel.startsWith(".agent/"))) {
        return true;
    }
    const normalized = path.resolve(fullPath).replace(/\\/g, "/").toLowerCase();
    return normalized.includes("/.system_generated/");
}

function isMarkdownOrTextFile(fullPath) {
    return Boolean(fullPath) && /\.(md|txt)$/i.test(fullPath);
}

function isSessionArtifactTextFile(fullPath) {
    const normalized = path.resolve(fullPath).replace(/\\/g, "/").toLowerCase();
    if (!/\/\.gemini\/antigravity\/brain\/[^/]+\//.test(normalized)) return false;
    if (normalized.includes("/.system_generated/")) return false;
    return isMarkdownOrTextFile(normalized);
}

function isEligibleTextFile(fullPath, cwd = null) {
    if (!fullPath || isProtectedInternalPath(fullPath, cwd)) return false;
    const rel = getRelativePathUnder(WORKSPACE_ROOT, fullPath) || (cwd ? getRelativePathUnder(cwd, fullPath) : null);
    if (rel) {
        return isMarkdownOrTextFile(rel);
    }
    return isSessionArtifactTextFile(fullPath);
}

function processFile(filepath) {
    const fullPath = path.resolve(filepath);
    if (!fs.existsSync(fullPath)) {
        console.error(`File not found: ${filepath}`);
        return false;
    }
    const original = fs.readFileSync(fullPath, "utf8");
    const updated = unmaskText(original);
    if (updated !== original) {
        fs.writeFileSync(fullPath, updated, "utf8");
        console.log(`Restored: ${filepath}`);
        return true;
    }
    console.log(`No changes needed: ${filepath}`);
    return false;
}

function extractLinesCommand(cmdArgs) {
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
    const extractedText = (flags.has("--raw") ? extractedSlice : unmaskText(extractedSlice)) + eol;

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

function checkDictionaryCommand(cmdArgs) {
    console.log(`Dictionary entries loaded: ${WORDS.length} (delimiter: "${DELIM}")`);
    const singleCharEntries = WORDS.filter((w) => Array.from(w).length === 1);
    if (singleCharEntries.length > 0) {
        console.log(
            `Single-character entries (${singleCharEntries.length}): ${singleCharEntries.join(", ")} (verify they do not collide with general compound terms)`
        );
    } else {
        console.log("No single-character entries registered.");
    }

    const patIdx = cmdArgs.indexOf("--pattern");
    if (patIdx === -1) return;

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
        const text = unmaskText(fs.readFileSync(fullPath, "utf8"));
        const unmatched = new Set();
        for (const tok of text.match(scanRegex) || []) {
            if (tok && !wordSet.has(tok)) unmatched.add(tok);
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

function parseHookPayload() {
    const raw = fs.readFileSync(0, "utf8");
    if (!raw || !raw.trim()) return null;

    const payload = JSON.parse(raw);
    const eventName = payload.hookEventName || "PreToolUse";
    const args = (payload.toolCall && payload.toolCall.args) || {};
    const rawTarget = args.Path || args.TargetFile || args.AbsolutePath || args.file_path || null;
    const cwd = payload.cwd || null;
    const fullPath =
        rawTarget && typeof rawTarget === "string" ? path.resolve(cwd || WORKSPACE_ROOT, rawTarget) : null;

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
    const stripAll = (val) => val.replace(STRIP_DELIM_RE, "");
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

function resolvePairTransform(targetStr, replacementStr, shouldUnmask) {
    const parsedRep = typeof replacementStr === "string" ? parseDisableDirective(replacementStr) : null;
    const parsedTgt = typeof targetStr === "string" ? parseDisableDirective(targetStr) : null;
    const isOff = Boolean((parsedRep && parsedRep.off) || (parsedTgt && parsedTgt.off));
    const cleanRep = parsedRep ? parsedRep.body : replacementStr;
    const cleanTgt = parsedTgt ? parsedTgt.body : targetStr;

    if (isOff || !shouldUnmask) {
        return { nextTarget: cleanTgt, nextReplacement: cleanRep };
    }
    return {
        nextTarget: typeof cleanTgt === "string" ? unmaskText(cleanTgt) : cleanTgt,
        nextReplacement: typeof cleanRep === "string" ? unmaskText(cleanRep) : cleanRep,
    };
}

function buildHookOverwrite(args, shouldUnmask) {
    const nextOverwrite = {};

    if (typeof args.Content === "string") {
        const parsed = parseDisableDirective(args.Content);
        const finalContent = !parsed.off && shouldUnmask ? unmaskText(parsed.body) : parsed.body;
        if (finalContent !== args.Content) {
            nextOverwrite.Content = finalContent;
        }
    }

    if (typeof args.Target === "string" || typeof args.Replacement === "string") {
        const { nextTarget, nextReplacement } = resolvePairTransform(args.Target, args.Replacement, shouldUnmask);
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
            const { nextTarget, nextReplacement } = resolvePairTransform(item.Target, item.Replacement, shouldUnmask);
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
        if (changed) nextOverwrite.Edits = nextEdits;
    }

    return Object.keys(nextOverwrite).length > 0 ? nextOverwrite : null;
}

function runOverwriteHook() {
    let overwrite = null;
    try {
        const parsed = parseHookPayload();
        if (parsed && parsed.eventName === "PreToolUse" && parsed.fullPath) {
            const { args, cwd, fullPath } = parsed;
            if (isWordsJsonFile(fullPath)) {
                overwrite = buildWordsJsonOverwrite(args);
            } else if (isMarkdownOrTextFile(fullPath)) {
                const shouldUnmask = isEligibleTextFile(fullPath, cwd);
                overwrite = buildHookOverwrite(args, shouldUnmask);
            }
        }
    } catch (_) {
        // Do not block tool execution on unexpected hook payload errors
    }
    const out = overwrite ? { decision: "allow", overwrite } : { decision: "allow" };
    process.stdout.write(JSON.stringify(out));
}

function runReadMaskHook() {
    try {
        const parsed = parseHookPayload();
        if (
            parsed &&
            parsed.eventName === "PostToolUse" &&
            !parsed.error &&
            typeof parsed.result === "string" &&
            parsed.fullPath &&
            !hasExplicitReadBypass(parsed.rawTarget) &&
            isEligibleTextFile(parsed.fullPath, parsed.cwd)
        ) {
            const masked = maskText(parsed.result);
            if (masked !== parsed.result) {
                process.stdout.write(JSON.stringify({ overwriteResult: masked }));
                return;
            }
        }
    } catch (_) {
        // Do not block tool execution on unexpected hook payload errors
    }
    process.stdout.write(JSON.stringify({}));
}

const rawArgs = process.argv.slice(2);
if (rawArgs.includes("--hook-overwrite")) {
    runOverwriteHook();
} else if (rawArgs.includes("--hook-read-mask")) {
    runReadMaskHook();
} else if (rawArgs.includes("--stdin-mask")) {
    process.stdout.write(maskText(fs.readFileSync(0, "utf8")));
} else if (rawArgs[0] === "--extract") {
    extractLinesCommand(rawArgs.slice(1));
} else if (rawArgs[0] === "--check-dict") {
    checkDictionaryCommand(rawArgs.slice(1));
} else if (rawArgs.length > 0 && !rawArgs[0].startsWith("--")) {
    for (const file of rawArgs) {
        processFile(file);
    }
} else {
    console.error(
        "Usage:\n" +
            "  node .agents/anti-helper/restore.js <filepath ...>\n" +
            "  node .agents/anti-helper/restore.js --stdin-mask\n" +
            "  node .agents/anti-helper/restore.js --extract <src> <start>-<end> <dest> [--append] [--delete-source] [--raw]\n" +
            "  node .agents/anti-helper/restore.js --check-dict [--pattern <regex> <filepath ...>]"
    );
    process.exit(1);
}
