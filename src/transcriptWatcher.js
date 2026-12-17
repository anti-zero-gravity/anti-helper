"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function getCandidateBrainDirs() {
  const home = os.homedir();
  return [
    path.join(home, ".gemini", "antigravity", "brain"),
    path.join(home, ".gemini", "antigravity-ide", "brain"),
  ].filter((d) => fs.existsSync(d));
}

const wsMatchCache = new Map();

function normalizeFsPath(p) {
  if (!p || typeof p !== "string") return "";
  return path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function extractConvIdFromPath(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== "string") return null;
  const norm = transcriptPath.replace(/\\/g, "/");
  const m = norm.match(/\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/\.system_generated\/logs\/transcript\.jsonl$/i);
  return m ? m[1].toLowerCase() : null;
}

function findTranscriptByConvId(convId) {
  if (!convId || typeof convId !== "string") return null;
  const id = convId.trim().toLowerCase();
  if (!id) return null;
  for (const brainDir of getCandidateBrainDirs()) {
    const p = path.join(brainDir, id, ".system_generated", "logs", "transcript.jsonl");
    try {
      const st = fs.statSync(p);
      return { path: p, mtimeMs: st.mtimeMs, size: st.size, convId: id };
    } catch (_) {
      // ignore missing
    }
  }
  return null;
}

function containsWorkspaceBoundary(haystack, normWs) {
  let idx = haystack.indexOf(normWs);
  while (idx !== -1) {
    const after = haystack[idx + normWs.length];
    if (
      !after ||
      after === "/" ||
      after === '"' ||
      after === "'" ||
      after === " " ||
      after === "\n" ||
      after === "\r" ||
      after === "\t" ||
      after === "]" ||
      after === ")" ||
      after === ":"
    ) {
      return true;
    }
    idx = haystack.indexOf(normWs, idx + 1);
  }
  return false;
}

function transcriptMatchesWorkspace(transcriptPath, normWs, fileSize = 0) {
  if (!transcriptPath || !normWs) return false;
  const maxBytes = 65536;
  const cacheKey = `${normWs}::${transcriptPath}`;
  const cached = wsMatchCache.get(cacheKey);
  if (cached) {
    if (cached.matched) return true;
    if (fileSize > 0 && fileSize <= cached.checkedBytes) return false;
    if (cached.checkedBytes >= maxBytes) return false;
  }

  let matched = false;
  let bytesRead = 0;
  let fd = null;
  try {
    fd = fs.openSync(transcriptPath, "r");
    const toRead = fileSize > 0 ? Math.min(maxBytes, fileSize) : maxBytes;
    const buf = Buffer.alloc(Math.max(1, toRead));
    bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    const raw = buf.slice(0, bytesRead).toString("utf8");
    const normText = raw.replace(/\\\\/g, "/").replace(/\\/g, "/").toLowerCase();
    matched = containsWorkspaceBoundary(normText, normWs);
  } catch (_) {
    return false;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch (_) {}
    }
  }

  if (wsMatchCache.size > 400) {
    const oldest = wsMatchCache.keys().next().value;
    if (oldest !== undefined) wsMatchCache.delete(oldest);
  }
  wsMatchCache.set(cacheKey, { checkedBytes: bytesRead, matched });
  return matched;
}

function findLatestTranscript(wsRoot = null) {
  const normWs = wsRoot ? normalizeFsPath(wsRoot) : "";
  const candidates = [];

  for (const brainDir of getCandidateBrainDirs()) {
    let entries;
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const p = path.join(brainDir, ent.name, ".system_generated", "logs", "transcript.jsonl");
      try {
        const st = fs.statSync(p);
        candidates.push({
          path: p,
          mtimeMs: st.mtimeMs,
          size: st.size,
          convId: ent.name.toLowerCase(),
        });
      } catch (_) {
        // ignore missing
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

  if (!normWs) {
    return candidates[0];
  }

  const limit = Math.min(candidates.length, 40);
  for (let i = 0; i < limit; i++) {
    const cand = candidates[i];
    if (transcriptMatchesWorkspace(cand.path, normWs, cand.size)) {
      return cand;
    }
  }
  return null;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function decodeMaskedText(text, words, delimiter) {
  if (!text || typeof text !== "string") return "";
  const d = typeof delimiter === "string" && delimiter.length === 1 ? delimiter : "_";
  let result = text;
  if (Array.isArray(words)) {
    const sorted = [...words].sort((a, b) => b.length - a.length);
    for (const w of sorted) {
      if (!w) continue;
      const masked = w.length === 1 ? `${d}${w}${d}` : Array.from(w).join(d);
      if (result.includes(masked)) {
        result = result.split(masked).join(w);
      }
    }
  }
  const esc = escapeRegExp(d);
  result = result.replace(new RegExp(`([^\\x00-\\x7F])${esc}(?=[^\\x00-\\x7F])`, "g"), "$1");
  return result;
}

function formatHHMM(isoStr) {
  if (!isoStr) return "";
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return "";
  return `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
}

function extractUserPrompt(content) {
  if (typeof content !== "string" || !content) return "";
  const m = content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
  const raw = (m ? m[1] : content).trim();
  return raw.length > 20000 ? raw.slice(0, 20000) : raw;
}

function extractUploadedImages(content) {
  if (typeof content !== "string" || !content) return [];
  const idx = content.indexOf("The user has uploaded ");
  if (idx < 0) return [];
  const tail = content.slice(idx);
  const lines = tail.split(/\r?\n/);
  const imgs = [];
  for (let i = 1; i < lines.length; i++) {
    const m = lines[i].match(/^\s*-\s+(.+\.(?:png|jpe?g|gif|webp|bmp))\s*$/i);
    if (m) {
      imgs.push(m[1].trim());
    } else if (lines[i].trim() && !lines[i].trim().startsWith("You can embed")) {
      break;
    }
  }
  return imgs;
}

function unquoteArg(val) {
  if (typeof val !== "string") return "";
  let s = val.trim();
  if (!s) return "";
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === "string") s = parsed;
    } catch {
      s = s.slice(1, -1);
    }
  }
  return s.replace(/\s+/g, " ").trim();
}

function clipText(s, maxLen) {
  if (!s) return "";
  return s.length > maxLen ? s.slice(0, maxLen - 1) + "…" : s;
}

const FILE_TOOL_PREFIX = {
  read_file: "read_",
  edit_file: "edit_",
  write_file: "write_",
};

function formatToolCallItem(nm, args) {
  if (!args || typeof args !== "object") return { p: nm, t: "" };
  const filePrefix = FILE_TOOL_PREFIX[nm];
  if (filePrefix) {
    const rawPath = unquoteArg(args.Path ?? args.path ?? args.TargetFile ?? args.AbsolutePath ?? "");
    const parts = rawPath.split(/[\\/]/).filter(Boolean);
    const base = parts.length > 0 ? parts[parts.length - 1] : "";
    return base ? { p: filePrefix, t: base } : { p: nm, t: "" };
  }
  if (nm === "run_command") {
    const summary = clipText(unquoteArg(args.toolSummary ?? args.CommandLine ?? ""), 40);
    return summary ? { p: "run_", t: summary } : { p: nm, t: "" };
  }
  if (nm === "search_web") {
    const q = clipText(unquoteArg(args.query ?? args.Query ?? ""), 40);
    return q ? { p: "search_", t: q } : { p: nm, t: "" };
  }
  return { p: nm, t: "" };
}

class TranscriptWatcher {
  constructor() {
    this.convId = null;
    this.rev = 0;
    this.lastPath = null;
    this.lastMtimeMs = 0;
    this.lastSize = 0;
    this.turns = [];
    this.calls = [];
    this.thinking = [];
  }

  _resetToEmpty(nextConvId) {
    const hadData =
      this.convId !== nextConvId ||
      this.lastPath !== null ||
      this.turns.length > 0 ||
      this.calls.length > 0 ||
      this.thinking.length > 0;
    this.convId = nextConvId;
    this.lastPath = null;
    this.lastMtimeMs = 0;
    this.lastSize = 0;
    this.turns = [];
    this.calls = [];
    this.thinking = [];
    if (hadData) this.rev += 1;
    return {
      changed: hadData,
      turns: this.turns,
      calls: this.calls,
      thinking: this.thinking,
      path: null,
      convId: this.convId,
      rev: this.rev,
    };
  }

  poll(words, delimiter, preferredConvId, wsRoot = null) {
    const normConvId =
      typeof preferredConvId === "string" && preferredConvId.trim()
        ? preferredConvId.trim().toLowerCase()
        : null;

    // When active conversation ID is known from this window's chat pane, NEVER fall back
    // to another window's or subagent's latest transcript.
    const found = normConvId
      ? findTranscriptByConvId(normConvId)
      : findLatestTranscript(wsRoot);

    if (!found) {
      if (normConvId) {
        return this._resetToEmpty(normConvId);
      }
      if (wsRoot && this.lastPath !== null) {
        return this._resetToEmpty(null);
      }
      return {
        changed: false,
        turns: this.turns,
        calls: this.calls,
        thinking: this.thinking,
        path: null,
        convId: this.convId,
        rev: this.rev,
      };
    }

    const resolvedConvId = found.convId || normConvId || extractConvIdFromPath(found.path);
    let size = 0;
    try {
      size = typeof found.size === "number" ? found.size : fs.statSync(found.path).size;
    } catch (_) {
      return {
        changed: false,
        turns: this.turns,
        calls: this.calls,
        thinking: this.thinking,
        path: this.lastPath,
        convId: this.convId,
        rev: this.rev,
      };
    }

    if (
      found.path === this.lastPath &&
      found.mtimeMs === this.lastMtimeMs &&
      size === this.lastSize &&
      resolvedConvId === this.convId
    ) {
      return {
        changed: false,
        turns: this.turns,
        calls: this.calls,
        thinking: this.thinking,
        path: this.lastPath,
        convId: this.convId,
        rev: this.rev,
      };
    }

    this.convId = resolvedConvId;
    this.lastPath = found.path;
    this.lastMtimeMs = found.mtimeMs;
    this.lastSize = size;

    const turns = [];
    const calls = [];
    const thinking = [];
    let turnNum = 0;
    let prevEpochSec = null;
    let prevCallEpochSec = null;
    let prevCallCache = null;

    let raw = "";
    try {
      raw = fs.readFileSync(found.path, "utf8");
    } catch (_) {
      return {
        changed: false,
        turns: this.turns,
        calls: this.calls,
        thinking: this.thinking,
        path: this.lastPath,
        convId: this.convId,
        rev: this.rev,
      };
    }

    let curTurn = null;
    const lines = raw.split(/\r?\n/);

    const flushTurn = () => {
      if (!curTurn) return;
      if (curTurn.hasTokens) {
        const effEpoch = curTurn.lastEpochSec !== null ? curTurn.lastEpochSec : curTurn.epochSec;
        const gapSec =
          prevEpochSec !== null && effEpoch !== null
            ? Math.max(0, Math.round(effEpoch - prevEpochSec))
            : 0;
        const isMiss = Boolean(curTurn.hasCacheMiss);
        turns.push({
          n: curTurn.n,
          time: curTurn.time,
          cache: Number((curTurn.cacheRaw / 1000).toFixed(1)),
          input: Number((curTurn.inputRaw / 1000).toFixed(1)),
          output: Number((curTurn.outputRaw / 1000).toFixed(1)),
          gapSec,
          isMiss,
          model: curTurn.model || "",
          prompt: decodeMaskedText(curTurn.prompt || "", words, delimiter),
          images: curTurn.images || [],
        });
        if (effEpoch !== null) prevEpochSec = effEpoch;
      }
      if (curTurn.thinkingParts.length > 0) {
        const joined = curTurn.thinkingParts.join("\n\n").trim();
        if (joined) {
          thinking.push({
            n: curTurn.n,
            time: curTurn.time,
            text: decodeMaskedText(joined, words, delimiter),
          });
        }
      }
      curTurn = null;
    };

    for (const line of lines) {
      if (!line.trim()) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch (_) {
        continue;
      }
      const type = obj.type;
      if (type === "USER_INPUT") {
        flushTurn();
        turnNum += 1;
        const ts = obj.created_at || null;
        const ep = ts ? Date.parse(ts) / 1000 : null;
        curTurn = {
          n: turnNum,
          time: formatHHMM(ts),
          epochSec: Number.isFinite(ep) ? ep : null,
          lastEpochSec: Number.isFinite(ep) ? ep : null,
          cacheRaw: 0,
          inputRaw: 0,
          outputRaw: 0,
          hasTokens: false,
          hasCacheMiss: false,
          callCount: 0,
          prevToolNames: [],
          model: "",
          prompt: extractUserPrompt(obj.content),
          promptDecoded: decodeMaskedText(extractUserPrompt(obj.content) || "", words, delimiter),
          images: extractUploadedImages(obj.content),
          thinkingParts: [],
        };
      } else if (type === "SYSTEM_MESSAGE" && curTurn) {
        const ts = obj.created_at || null;
        const ep = ts ? Date.parse(ts) / 1000 : null;
        if (Number.isFinite(ep)) curTurn.lastEpochSec = ep;
      } else if (type === "PLANNER_RESPONSE") {
        if (!curTurn) {
          turnNum += 1;
          const ts = obj.created_at || null;
          const ep = ts ? Date.parse(ts) / 1000 : null;
          curTurn = {
            n: turnNum,
            time: formatHHMM(ts),
            epochSec: Number.isFinite(ep) ? ep : null,
            lastEpochSec: Number.isFinite(ep) ? ep : null,
            cacheRaw: 0,
            inputRaw: 0,
            outputRaw: 0,
            hasTokens: false,
            hasCacheMiss: false,
            callCount: 0,
            prevToolNames: [],
            promptDecoded: "",
            thinkingParts: [],
          };
        }
        const cTok = Number(obj.cache_read_tokens || 0);
        const iTok = Number(obj.input_tokens || 0);
        const oTok = Number(obj.output_tokens || 0);
        if (cTok > 0 || iTok > 0 || oTok > 0) {
          // Matches token_monitor.py L189-191: input_tokens is already new_input (excluding cache_read)
          let callIsMiss = false;
          if (iTok > 0 || cTok > 0) {
            if (
              iTok > 0 &&
              (cTok === 0 || (prevCallCache !== null && prevCallCache > 0 && cTok < prevCallCache * 0.5))
            ) {
              callIsMiss = true;
              curTurn.hasCacheMiss = true;
            }
            prevCallCache = cTok;
          }
          const callTs = obj.created_at || null;
          const callEp = callTs ? Date.parse(callTs) / 1000 : null;
          const effCallEp = Number.isFinite(callEp)
            ? callEp
            : (curTurn.lastEpochSec !== null ? curTurn.lastEpochSec : curTurn.epochSec);
          const callGapSec =
            prevCallEpochSec !== null && effCallEp !== null
              ? Math.max(0, Math.round(effCallEp - prevCallEpochSec))
              : 0;
          const callModel =
            typeof obj.model === "string" && obj.model.trim()
              ? obj.model.trim()
              : (curTurn.model || "");
          curTurn.callCount += 1;
          const prevToolItems =
            curTurn.callCount > 1 && Array.isArray(curTurn.prevToolItems) && curTurn.prevToolItems.length > 0
              ? curTurn.prevToolItems
              : [];
          const prevToolsStr =
            prevToolItems.length > 0
              ? "← " + prevToolItems.map(it => {
                  if (Array.isArray(it.ts) && it.ts.length > 0) {
                    return it.p + it.ts.map(x => x.t + (x.c > 1 ? `×${x.c}` : "")).join(", ");
                  }
                  return it.p + (it.c > 1 ? `×${it.c}` : "");
                }).join(", ")
              : "";
          calls.push({
            n: curTurn.n,
            sub: curTurn.callCount,
            time: formatHHMM(callTs) || curTurn.time,
            cache: Number((cTok / 1000).toFixed(1)),
            input: Number((iTok / 1000).toFixed(1)),
            output: Number((oTok / 1000).toFixed(1)),
            gapSec: callGapSec,
            isMiss: callIsMiss,
            model: callModel,
            prompt: curTurn.promptDecoded || "",
            tools: prevToolsStr,
            toolItems: prevToolItems,
            images: curTurn.images || [],
          });
          if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
            const groups = new Map();
            for (const tc of obj.tool_calls) {
              const nm = tc && typeof tc.name === "string" ? tc.name.trim() : "";
              if (!nm) continue;
              const { p, t } = formatToolCallItem(nm, tc.args);
              let grp = groups.get(p);
              if (!grp) {
                grp = t ? { p, ts: [], _map: new Map() } : { p, c: 0 };
                groups.set(p, grp);
              }
              if (t) {
                if (!grp.ts) { grp.ts = []; grp._map = new Map(); }
                let ex = grp._map.get(t);
                if (ex) {
                  ex.c += 1;
                } else {
                  ex = { t, c: 1 };
                  grp._map.set(t, ex);
                  grp.ts.push(ex);
                }
              } else {
                grp.c = (grp.c || 0) + 1;
              }
            }
            curTurn.prevToolItems = Array.from(groups.values()).map(g =>
              g.ts && g.ts.length > 0 ? { p: g.p, ts: g.ts } : { p: g.p, c: g.c || 1 }
            );
          } else {
            curTurn.prevToolItems = [];
          }
          if (effCallEp !== null) prevCallEpochSec = effCallEp;
          curTurn.cacheRaw += cTok;
          curTurn.inputRaw += iTok;
          curTurn.outputRaw += oTok;
          curTurn.hasTokens = true;
        }
        if (typeof obj.model === "string" && obj.model.trim()) {
          curTurn.model = obj.model.trim();
        }
        if (typeof obj.thinking === "string" && obj.thinking.trim()) {
          curTurn.thinkingParts.push(obj.thinking.trim());
        }
      }
    }
    flushTurn();

    this.turns = turns;
    this.calls = calls;
    this.thinking = thinking;
    this.rev += 1;
    return {
      changed: true,
      turns: this.turns,
      calls: this.calls,
      thinking: this.thinking,
      path: this.lastPath,
      convId: this.convId,
      rev: this.rev,
    };
  }
}

module.exports = {
  TranscriptWatcher,
  findTranscriptByConvId,
  findLatestTranscript,
  decodeMaskedText,
};
