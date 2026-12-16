const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function hashText(text) {
  return crypto.createHash("sha1").update(String(text || ""), "utf8").digest("hex");
}

function isMostlyJapanese(text) {
  const s = String(text || "").replace(/\s+/g, "");
  if (!s) return true;
  const kanaMatches = s.match(/[\u3040-\u309F\u30A0-\u30FF]/g);
  const kanaCount = kanaMatches ? kanaMatches.length : 0;
  return kanaCount >= 15 || (kanaCount / s.length) >= 0.2;
}

function splitChunks(text, maxLen = 1200) {
  const s = String(text || "");
  if (s.length <= maxLen) return [s];
  const paras = s.split(/\n\n+/);
  const chunks = [];
  let cur = "";
  for (const p of paras) {
    if (!cur) {
      if (p.length <= maxLen) {
        cur = p;
      } else {
        for (let i = 0; i < p.length; i += maxLen) {
          chunks.push(p.slice(i, i + maxLen));
        }
      }
    } else if (cur.length + 2 + p.length <= maxLen) {
      cur += "\n\n" + p;
    } else {
      chunks.push(cur);
      if (p.length <= maxLen) {
        cur = p;
      } else {
        cur = "";
        for (let i = 0; i < p.length; i += maxLen) {
          chunks.push(p.slice(i, i + maxLen));
        }
      }
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

function httpsGetJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA }, timeout: timeoutMs }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { data += d; });
      res.on("end", () => {
        if (res.statusCode === 429) {
          const err = new Error("RATE_LIMITED");
          err.statusCode = 429;
          return reject(err);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP_${res.statusCode}`));
        }
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on("timeout", () => {
      req.destroy(new Error("TIMEOUT"));
    });
    req.on("error", reject);
  });
}

async function translateClients5Chunk(chunk, targetLang = "ja") {
  const url =
    `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(targetLang)}&q=` +
    encodeURIComponent(chunk);
  const parsed = await httpsGetJson(url);
  if (Array.isArray(parsed)) {
    if (Array.isArray(parsed[0]) && typeof parsed[0][0] === "string") {
      return parsed[0][0];
    }
    if (typeof parsed[0] === "string") {
      return parsed[0];
    }
  }
  throw new Error("INVALID_CLIENTS5_RESPONSE");
}

async function translateMyMemoryChunk(chunk, targetLang = "ja") {
  const url =
    `https://api.mymemory.translated.net/get?langpair=en|${encodeURIComponent(targetLang)}&q=` +
    encodeURIComponent(chunk);
  const parsed = await httpsGetJson(url);
  if (parsed && parsed.responseData && typeof parsed.responseData.translatedText === "string") {
    return parsed.responseData.translatedText;
  }
  throw new Error("INVALID_MYMEMORY_RESPONSE");
}

async function translateText(text, targetLang = "ja") {
  const chunks = splitChunks(text, 1200);
  const out = [];
  for (let i = 0; i < chunks.length; i++) {
    let part = "";
    try {
      part = await translateClients5Chunk(chunks[i], targetLang);
    } catch (_) {
      const subChunks = splitChunks(chunks[i], 450);
      const subOut = [];
      for (const sc of subChunks) {
        subOut.push(await translateMyMemoryChunk(sc, targetLang));
      }
      part = subOut.join("\n\n");
    }
    out.push(part);
    if (i < chunks.length - 1) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return out.join("\n\n");
}

class ThinkingTranslator {
  constructor() {
    this.cache = new Map();
    this.pending = new Set();
    this.queue = [];
    this.running = false;
    this.disposed = false;
    this.backoffUntil = 0;
    this.rev = 0;
    this.timer = null;
    this.cacheFilePath = null;
    this.saveTimer = null;
    this.dirty = false;
  }

  setTranscriptPath(transcriptPath) {
    if (!transcriptPath) return;
    const nextCachePath = path.join(path.dirname(transcriptPath), "thinking_ja_cache.json");
    if (this.cacheFilePath === nextCachePath) return;
    if (this.dirty) this._flushSave();
    this.cacheFilePath = nextCachePath;
    try {
      if (fs.existsSync(nextCachePath)) {
        const parsed = JSON.parse(fs.readFileSync(nextCachePath, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          let loaded = 0;
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === "string" && v && !this.cache.has(k)) {
              this._setCache(k, v, false);
              loaded += 1;
            }
          }
          if (loaded > 0) this.rev += 1;
        }
      }
    } catch (_) {
      // ignore corrupted cache file
    }
  }

  enrichAndEnqueue(thinkingList) {
    if (!Array.isArray(thinkingList) || thinkingList.length === 0) return [];
    // Enqueue only latest 20 items to avoid flooding endpoints on huge logs
    const enqueueStartIdx = Math.max(0, thinkingList.length - 20);
    const enriched = thinkingList.map((item, idx) => {
      const text = String(item.text || "");
      const key = hashText(text);
      if (this.cache.has(key)) {
        return { ...item, ja: this.cache.get(key) };
      }
      if (isMostlyJapanese(text)) {
        this._setCache(key, text);
        return { ...item, ja: text };
      }
      if (idx >= enqueueStartIdx && !this.pending.has(key)) {
        this.pending.add(key);
        this.queue.push({ key, text });
      }
      return { ...item, ja: "" };
    });

    if (this.queue.length > 0 && !this.running && !this.disposed) {
      this._scheduleDrain(0);
    }
    return enriched;
  }

  _setCache(key, val, persist = true) {
    if (this.cache.size >= 500) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, val);
    if (persist && this.cacheFilePath) {
      this.dirty = true;
      this._scheduleSave();
    }
  }

  _scheduleSave() {
    if (this.disposed || this.saveTimer || !this.cacheFilePath) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this._flushSave();
    }, 1000);
  }

  _flushSave() {
    if (!this.dirty || !this.cacheFilePath) return;
    this.dirty = false;
    try {
      const obj = {};
      for (const [k, v] of this.cache.entries()) obj[k] = v;
      fs.mkdirSync(path.dirname(this.cacheFilePath), { recursive: true });
      fs.writeFileSync(this.cacheFilePath, JSON.stringify(obj, null, 2) + "\n", "utf8");
    } catch (_) {
      // ignore write errors
    }
  }

  _scheduleDrain(delayMs) {
    if (this.disposed || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this._drain();
    }, delayMs);
  }

  async _drain() {
    if (this.running || this.disposed) return;
    const now = Date.now();
    if (now < this.backoffUntil) {
      this._scheduleDrain(this.backoffUntil - now);
      return;
    }
    this.running = true;
    try {
      while (!this.disposed && this.queue.length > 0) {
        if (Date.now() < this.backoffUntil) break;
        // LIFO: translate newest thinking first
        const job = this.queue.pop();
        if (!job) continue;
        if (this.cache.has(job.key)) {
          this.pending.delete(job.key);
          continue;
        }
        try {
          const translated = await translateText(job.text, "ja");
          if (translated) {
            this._setCache(job.key, translated);
            this.rev += 1;
          }
          this.pending.delete(job.key);
          await new Promise((r) => setTimeout(r, 250));
        } catch (err) {
          this.pending.delete(job.key);
          if (err && err.statusCode === 429) {
            this.queue.push(job);
            this.pending.add(job.key);
            this.backoffUntil = Date.now() + 15000;
            break;
          }
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    } finally {
      this.running = false;
      if (!this.disposed && this.queue.length > 0) {
        const wait = Math.max(300, this.backoffUntil - Date.now());
        this._scheduleDrain(wait);
      }
    }
  }

  dispose() {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this._flushSave();
    this.queue = [];
    this.pending.clear();
  }
}

module.exports = { ThinkingTranslator };
