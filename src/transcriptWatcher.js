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

function findTranscriptByConvId(convId) {
  if (!convId || typeof convId !== "string") return null;
  for (const brainDir of getCandidateBrainDirs()) {
    const p = path.join(brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
    try {
      const st = fs.statSync(p);
      return { path: p, mtimeMs: st.mtimeMs };
    } catch (_) {
      // ignore missing
    }
  }
  return null;
}

function findLatestTranscript() {
  let latestPath = null;
  let latestMtime = 0;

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
        if (st.mtimeMs > latestMtime) {
          latestMtime = st.mtimeMs;
          latestPath = p;
        }
      } catch (_) {
        // ignore missing
      }
    }
  }
  return latestPath ? { path: latestPath, mtimeMs: latestMtime } : null;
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

class TranscriptWatcher {
  constructor() {
    this.lastPath = null;
    this.lastMtimeMs = 0;
    this.lastSize = 0;
    this.turns = [];
    this.calls = [];
    this.thinking = [];
  }

  poll(words, delimiter, preferredConvId) {
    const found = (preferredConvId && findTranscriptByConvId(preferredConvId)) || findLatestTranscript();
    if (!found) {
      return { changed: false, turns: this.turns, calls: this.calls, thinking: this.thinking, path: null };
    }

    let size = 0;
    try {
      size = fs.statSync(found.path).size;
    } catch (_) {
      return { changed: false, turns: this.turns, calls: this.calls, thinking: this.thinking, path: this.lastPath };
    }

    if (found.path === this.lastPath && found.mtimeMs === this.lastMtimeMs && size === this.lastSize) {
      return { changed: false, turns: this.turns, calls: this.calls, thinking: this.thinking, path: this.lastPath };
    }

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
      return { changed: false, turns: this.turns, calls: this.calls, thinking: this.thinking, path: this.lastPath };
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
          const prevToolsStr =
            curTurn.callCount > 1 && Array.isArray(curTurn.prevToolNames) && curTurn.prevToolNames.length > 0
              ? "← " + curTurn.prevToolNames.join(", ")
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
            images: curTurn.images || [],
          });
          if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
            const counts = new Map();
            for (const tc of obj.tool_calls) {
              const nm = tc && typeof tc.name === "string" ? tc.name.trim() : "";
              if (!nm) continue;
              counts.set(nm, (counts.get(nm) || 0) + 1);
            }
            curTurn.prevToolNames = Array.from(counts.entries()).map(([nm, cnt]) =>
              cnt > 1 ? `${nm}×${cnt}` : nm
            );
          } else {
            curTurn.prevToolNames = [];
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
    return { changed: true, turns: this.turns, calls: this.calls, thinking: this.thinking, path: this.lastPath };
  }
}

module.exports = {
  TranscriptWatcher,
  findLatestTranscript,
  decodeMaskedText,
};
