"use strict";

const { exec } = require("child_process");
const { promisify } = require("util");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const https = require("https");

const execAsync = promisify(exec);

const METADATA = {
  ideName: "antigravity",
  extensionName: "antigravity",
  locale: "en",
};

function isAntigravityCommand(cmd) {
  if (!cmd) return false;
  const lower = cmd.toLowerCase();
  if (/--app_data_dir[=\s]+[^\s]*antigravity/i.test(cmd)) return true;
  if (lower.includes("antigravity")) return true;
  if (lower.includes("agy") && lower.includes("--hub")) return true;
  return false;
}

function resolveCsrfToken(pid, commandLine, homeDir = os.homedir()) {
  const cli = commandLine.match(/--csrf_token[=\s]+([a-zA-Z0-9-]+)/i);
  if (cli && cli[1]) return cli[1];

  const hubMatch = commandLine.match(/--hub-port[=\s]+(\d+)/i);
  if (!hubMatch) return null;

  const hubFile = path.join(homeDir, ".gemini", "antigravity", "daemon", `hub_${hubMatch[1]}.json`);
  try {
    const data = JSON.parse(fs.readFileSync(hubFile, "utf8"));
    if (data && data.pid === pid && typeof data.csrfToken === "string" && /^[a-zA-Z0-9-]+$/.test(data.csrfToken)) {
      return data.csrfToken;
    }
  } catch (_) {}
  return null;
}

function getProcessNames() {
  if (process.platform === "win32") {
    return [
      "agy.exe",
      `language_server_windows_${process.arch === "arm64" ? "arm" : "x64"}.exe`,
    ];
  }
  if (process.platform === "darwin") {
    return [
      "agy",
      "language_server",
      `language_server_macos${process.arch === "arm64" ? "_arm" : ""}`,
    ];
  }
  return [
    "agy",
    "language_server",
    `language_server_linux${process.arch === "arm64" ? "_arm" : "_x64"}`,
  ];
}

async function listCandidates() {
  const names = getProcessNames();
  const candidates = [];

  if (process.platform === "win32") {
    const filter = names.map((n) => `name='${n}'`).join(" or ");
    const cmd = `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"${filter}\\" | Select-Object ProcessId,CommandLine | ConvertTo-Json"`;
    const { stdout } = await execAsync(cmd, { timeout: 8000 });
    const trimmed = (stdout || "").trim();
    if (!trimmed) return [];

    let data;
    try {
      data = JSON.parse(trimmed);
    } catch (_) {
      return [];
    }
    const items = Array.isArray(data) ? data : [data];
    for (const item of items) {
      const pid = Number(item.ProcessId);
      const commandLine = item.CommandLine || "";
      if (!pid || !isAntigravityCommand(commandLine)) continue;
      const csrfToken = resolveCsrfToken(pid, commandLine);
      if (!csrfToken) continue;
      const portMatch = commandLine.match(/--(?:extension_server_port|hub-port)[=\s]+(\d+)/i);
      candidates.push({
        pid,
        extensionPort: portMatch ? parseInt(portMatch[1], 10) : 0,
        csrfToken,
        isHub: /(?:^|\s)--hub(?:\s|=|$)/i.test(commandLine),
        commandLine,
      });
    }
    return candidates;
  }

  // macOS / Linux
  const pattern = names.length > 1 ? `(${names.join("|")})` : names[0];
  const cmd = process.platform === "darwin"
    ? `LC_ALL=C pgrep -fl "${pattern}"`
    : `LC_ALL=C pgrep -af "${pattern}"`;
  const { stdout } = await execAsync(cmd, { timeout: 8000 });
  const lines = (stdout || "").split("\n").filter((l) => l.trim().length > 0);
  for (const line of lines) {
    if (!line.includes("--extension_server_port") && !line.includes("--hub-port") && !line.includes("--csrf_token")) {
      continue;
    }
    const parts = line.trim().split(/\s+/);
    const pid = parseInt(parts[0], 10);
    const commandLine = line.substring(parts[0].length).trim();
    if (!pid || !isAntigravityCommand(commandLine)) continue;
    const csrfToken = resolveCsrfToken(pid, commandLine);
    if (!csrfToken) continue;
    const portMatch = commandLine.match(/--(?:extension_server_port|hub-port)[=\s]+(\d+)/i);
    candidates.push({
      pid,
      extensionPort: portMatch ? parseInt(portMatch[1], 10) : 0,
      csrfToken,
      isHub: /(?:^|\s)--hub(?:\s|=|$)/i.test(commandLine),
      commandLine,
    });
  }
  return candidates;
}

async function getListeningPorts(pid) {
  const ports = [];
  try {
    if (process.platform === "win32") {
      const cmd = `powershell -NoProfile -Command "Get-NetTCPConnection -OwningProcess ${pid} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort | ConvertTo-Json"`;
      const { stdout } = await execAsync(cmd, { timeout: 5000 });
      const trimmed = (stdout || "").trim();
      if (trimmed) {
        const parsed = JSON.parse(trimmed);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        for (const p of arr) {
          const n = Number(p);
          if (Number.isInteger(n) && n > 0 && !ports.includes(n)) ports.push(n);
        }
      }
      if (ports.length === 0) {
        const { stdout: nsOut } = await execAsync("netstat -ano", { timeout: 5000 });
        const re = new RegExp(`TCP\\s+(?:127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1?\\]):(\\d+)\\s+\\S+\\s+LISTENING\\s+${pid}\\b`, "gi");
        let m;
        while ((m = re.exec(nsOut || "")) !== null) {
          const n = parseInt(m[1], 10);
          if (!ports.includes(n)) ports.push(n);
        }
      }
    } else if (process.platform === "darwin") {
      const { stdout } = await execAsync(`lsof -nP -a -iTCP -sTCP:LISTEN -p ${pid}`, { timeout: 5000 });
      const re = new RegExp(`^\\S+\\s+${pid}\\s+.*?TCP\\s+(?:\\*|[\\d.]+|\\[[\\da-f:]+\\]):(\\d+)\\s+\\(LISTEN\\)`, "gim");
      let m;
      while ((m = re.exec(stdout || "")) !== null) {
        const n = parseInt(m[1], 10);
        if (!ports.includes(n)) ports.push(n);
      }
    } else {
      const { stdout } = await execAsync(
        `ss -tlnp 2>/dev/null | grep "pid=${pid}" || lsof -nP -a -iTCP -sTCP:LISTEN -p ${pid} 2>/dev/null`,
        { timeout: 5000 }
      );
      const ssRe = new RegExp(`LISTEN\\s+\\d+\\s+\\d+\\s+(?:\\*|[\\d.]+|\\[[\\da-f:]*\\]):(\\d+).*?users:.*?,pid=${pid},`, "gi");
      let m;
      while ((m = ssRe.exec(stdout || "")) !== null) {
        const n = parseInt(m[1], 10);
        if (!ports.includes(n)) ports.push(n);
      }
    }
  } catch (_) {}
  return ports.sort((a, b) => a - b);
}

function postJson(port, csrfToken, useTls, reqPath, payload, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const options = {
      hostname: "127.0.0.1",
      port,
      path: reqPath,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(data),
        "Connect-Protocol-Version": "1",
        "X-Codeium-Csrf-Token": csrfToken,
      },
      rejectUnauthorized: false,
      timeout: timeoutMs,
    };
    const transport = useTls ? https : http;
    const req = transport.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => {
        const status = res.statusCode || 0;
        if (status < 200 || status >= 300) {
          const err = new Error(`HTTP ${status}: ${body.substring(0, 200)}`);
          err.statusCode = status;
          reject(err);
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (_) {
          reject(new Error("Invalid JSON response"));
        }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timeout"));
    });
    req.write(data);
    req.end();
  });
}

async function testPort(port, csrfToken, useTls) {
  try {
    const res = await postJson(
      port,
      csrfToken,
      useTls,
      "/exa.language_server_pb.LanguageServerService/GetUnleashData",
      { metadata: { ...METADATA, ideVersion: "unknown" } },
      3000
    );
    if (res && typeof res === "object") return true;
  } catch (err) {
    if (err && err.statusCode === 404) {
      try {
        const st = await postJson(
          port,
          csrfToken,
          useTls,
          "/exa.language_server_pb.LanguageServerService/GetUserStatus",
          { metadata: METADATA },
          3000
        );
        return Boolean(st && typeof st.userStatus === "object" && st.userStatus !== null);
      } catch (_) {
        return false;
      }
    }
  }
  return false;
}

function candidateMatchesWorkspace(commandLine, workspaceRoot) {
  if (!commandLine || !workspaceRoot) return false;
  const normWs = path.resolve(workspaceRoot).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const normCmd = String(commandLine).replace(/\\/g, "/").toLowerCase();
  const idx = normCmd.indexOf(normWs);
  if (idx !== -1) {
    const after = normCmd[idx + normWs.length];
    if (!after || after === '"' || after === "'" || after === " " || after === "/") {
      return true;
    }
  }
  const slug = normWs.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (slug && normCmd.includes(slug)) return true;
  return false;
}

async function detectConnection(workspaceRoot = null) {
  const candidates = await listCandidates();
  if (workspaceRoot && candidates.length > 1) {
    candidates.sort((a, b) => {
      const aMatch = candidateMatchesWorkspace(a.commandLine, workspaceRoot) ? 1 : 0;
      const bMatch = candidateMatchesWorkspace(b.commandLine, workspaceRoot) ? 1 : 0;
      return bMatch - aMatch;
    });
  }
  for (const info of candidates) {
    const ports = await getListeningPorts(info.pid);
    const portsToTest = info.extensionPort > 0
      ? [info.extensionPort, ...ports.filter((p) => p !== info.extensionPort)]
      : ports;
    const protocols = info.isHub ? [false, true] : [true, false];
    for (const port of portsToTest) {
      for (const useTls of protocols) {
        if (await testPort(port, info.csrfToken, useTls)) {
          return { port, csrfToken: info.csrfToken, useTls, pid: info.pid };
        }
      }
    }
  }
  return null;
}

function resolveRemainingFraction(quotaInfo, resetTimeRaw, nowMs = Date.now()) {
  if (!quotaInfo || typeof quotaInfo !== "object") return undefined;
  if (quotaInfo.disabled === true) return 0;
  const raw = quotaInfo.remainingFraction ?? quotaInfo.remaining_fraction;
  if (raw !== undefined && raw !== null) {
    const parsed = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
    if (typeof parsed === "number" && Number.isFinite(parsed)) {
      return Math.max(0, Math.min(1, parsed));
    }
  }
  const rt = typeof resetTimeRaw === "string" ? resetTimeRaw.trim() : "";
  if (!rt) return undefined;
  const parsedTime = Date.parse(rt);
  if (!Number.isFinite(parsedTime)) return undefined;
  // Proto3 omits remainingFraction when exactly 0.0; treat as 0% only if resetTime is still in the future
  return parsedTime > nowMs ? 0 : undefined;
}

function classifyBucketWindow(bucket, nowMs = Date.now()) {
  const win = String(bucket.window || "").trim().toLowerCase();
  const idAndName = `${bucket.bucketId || bucket.bucket_id || ""} ${bucket.displayName || bucket.display_name || ""}`.toLowerCase();
  if (
    win === "5h" ||
    /(?:^|[-_\s])5h(?:$|[-_\s])|5[-_\s]?hour|five[-_\s]?hour/.test(win) ||
    /(?:^|[-_\s])5h(?:$|[-_\s])|5[-_\s]?hour|five[-_\s]?hour/.test(idAndName)
  ) {
    return "5h";
  }
  if (win === "weekly" || win === "7d" || /week/.test(win) || /week/.test(idAndName)) {
    return "weekly";
  }
  const resetRaw = bucket.resetTime || bucket.reset_time;
  const resetMs = typeof resetRaw === "string" ? Date.parse(resetRaw) : NaN;
  if (Number.isFinite(resetMs) && resetMs > 0) {
    return resetMs <= nowMs + 6 * 3600 * 1000 ? "5h" : "weekly";
  }
  return null;
}

function minPct(cur, next) {
  return cur === null ? next : Math.min(cur, next);
}

function extractUsageFromResponses(quotaSummary, userStatus) {
  const nowMs = Date.now();
  const result = {
    geminiWeekly: null,
    gemini5h: null,
    claudeWeekly: null,
    claude5h: null,
    geminiWeeklyReset: null,
    gemini5hReset: null,
    claudeWeeklyReset: null,
    claude5hReset: null,
  };

  const applyBucket = (pctKey, resetKey, pct, resetRaw) => {
    const rt = typeof resetRaw === "string" && resetRaw.trim() ? resetRaw.trim() : null;
    if (result[pctKey] === null || pct < result[pctKey]) {
      result[pctKey] = pct;
      if (rt) result[resetKey] = rt;
    } else if (pct === result[pctKey] && rt && !result[resetKey]) {
      result[resetKey] = rt;
    } else if (rt && !result[resetKey]) {
      result[resetKey] = rt;
    }
  };

  const summaryPayload =
    quotaSummary && typeof quotaSummary.response === "object" && quotaSummary.response !== null
      ? quotaSummary.response
      : quotaSummary;

  const rawGroups = summaryPayload && Array.isArray(summaryPayload.groups)
    ? [...summaryPayload.groups]
    : [];
  if (
    rawGroups.length === 0 &&
    summaryPayload &&
    Array.isArray(summaryPayload.buckets) &&
    summaryPayload.buckets.length > 0
  ) {
    rawGroups.push({ displayName: "", buckets: summaryPayload.buckets });
  }

  for (const g of rawGroups) {
    const gName = String(g.displayName || g.display_name || "").toLowerCase();
    const gDesc = String(g.description || "").toLowerCase();
    const buckets = Array.isArray(g.buckets) ? g.buckets : [];

    for (const b of buckets) {
      const bId = String(b.bucketId || b.bucket_id || "").toLowerCase();
      const bName = String(b.displayName || b.display_name || "").toLowerCase();
      const primaryText = `${bId} ${bName} ${gName}`;

      const isClaude =
        /claude|gpt|anthropic|openai|^3p[-_]/i.test(primaryText) ||
        (!/gemini/i.test(primaryText) && /claude|gpt/i.test(gDesc));
      const isGemini = !isClaude && /gemini|carbon|argon|neon|hydrogen/i.test(`${primaryText} ${gDesc}`);
      if (!isGemini && !isClaude) continue;

      const resetRaw = b.resetTime || b.reset_time;
      const frac = resolveRemainingFraction(b, resetRaw, nowMs);
      if (frac === undefined) continue;
      const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
      const winType = classifyBucketWindow(b, nowMs);

      if (isGemini) {
        if (winType === "weekly") applyBucket("geminiWeekly", "geminiWeeklyReset", pct, resetRaw);
        else if (winType === "5h") applyBucket("gemini5h", "gemini5hReset", pct, resetRaw);
      } else if (isClaude) {
        if (winType === "weekly") applyBucket("claudeWeekly", "claudeWeeklyReset", pct, resetRaw);
        else if (winType === "5h") applyBucket("claude5h", "claude5hReset", pct, resetRaw);
      }
    }
  }

  // Fallback to GetUserStatus model configs if quotaSummary had no group data
  const statusPayload =
    userStatus && typeof userStatus.response === "object" && userStatus.response !== null
      ? userStatus.response
      : userStatus;
  if (
    result.geminiWeekly === null &&
    result.gemini5h === null &&
    result.claudeWeekly === null &&
    result.claude5h === null &&
    statusPayload &&
    statusPayload.userStatus &&
    statusPayload.userStatus.cascadeModelConfigData &&
    Array.isArray(statusPayload.userStatus.cascadeModelConfigData.clientModelConfigs)
  ) {
    const configs = statusPayload.userStatus.cascadeModelConfigData.clientModelConfigs;
    for (const m of configs) {
      const label = String(m.label || "").toLowerCase();
      const qi = m.quotaInfo || m.quota_info;
      if (!qi) continue;
      const resetRaw = qi.resetTime || qi.reset_time;
      const frac = resolveRemainingFraction(qi, resetRaw, nowMs);
      if (frac === undefined) continue;
      const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
      if (label.includes("gemini") || label.includes("carbon") || label.includes("argon")) {
        applyBucket("gemini5h", "gemini5hReset", pct, resetRaw);
      } else if (label.includes("claude") || label.includes("gpt")) {
        applyBucket("claude5h", "claude5hReset", pct, resetRaw);
      }
    }
  }

  return result;
}

class QuotaClient {
  constructor(onUpdate, getWorkspaceRootFn = null) {
    this.onUpdate = onUpdate;
    this.getWorkspaceRootFn = getWorkspaceRootFn;
    this.conn = null;
    this.connWorkspace = null;
    this.timer = null;
    this.quickTimer = null;
    this.afterSendTimers = [];
    this.fetching = false;
    this.lastFetchAt = 0;
    this.consecutiveErrors = 0;
  }

  start(intervalMs = 0) {
    this.stop();
    this.poll();
    if (intervalMs > 0) {
      this.timer = setInterval(() => { this.poll(); }, intervalMs);
    }
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.quickTimer) {
      clearTimeout(this.quickTimer);
      this.quickTimer = null;
    }
    for (const t of this.afterSendTimers) clearTimeout(t);
    this.afterSendTimers = [];
  }

  triggerRefresh(delayMs = 0, minCooldownMs = 3000) {
    if (this.quickTimer) return;
    const elapsed = Date.now() - this.lastFetchAt;
    const wait = Math.max(delayMs, elapsed < minCooldownMs ? minCooldownMs - elapsed : 0);
    this.quickTimer = setTimeout(() => {
      this.quickTimer = null;
      this.poll();
    }, wait);
  }

  cancelAfterSend() {
    for (const t of this.afterSendTimers) clearTimeout(t);
    this.afterSendTimers = [];
  }

  scheduleAfterSend(delaysMs = [20000, 60000]) {
    this.cancelAfterSend();
    for (const ms of delaysMs) {
      const id = setTimeout(() => {
        this.afterSendTimers = this.afterSendTimers.filter((x) => x !== id);
        this.poll();
      }, ms);
      this.afterSendTimers.push(id);
    }
  }

  async fetchOnce() {
    const wsRoot = typeof this.getWorkspaceRootFn === "function" ? this.getWorkspaceRootFn() : null;
    if (this.conn && wsRoot && this.connWorkspace !== wsRoot) {
      this.conn = null;
    }
    if (!this.conn) {
      this.conn = await detectConnection(wsRoot);
      this.connWorkspace = wsRoot;
      if (!this.conn) return null;
    }

    const { port, csrfToken, useTls } = this.conn;
    const fetchSummary = () =>
      postJson(
        port,
        csrfToken,
        useTls,
        "/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary",
        { metadata: METADATA, forceRefresh: true },
        6000
      ).catch((err) => {
        if (err && err.statusCode === 400) {
          return postJson(
            port,
            csrfToken,
            useTls,
            "/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary",
            { metadata: METADATA },
            6000
          );
        }
        throw err;
      });

    const [summaryRes, statusRes] = await Promise.allSettled([
      fetchSummary(),
      postJson(port, csrfToken, useTls, "/exa.language_server_pb.LanguageServerService/GetUserStatus", { metadata: METADATA }, 4000),
    ]);

    if (summaryRes.status === "rejected" && statusRes.status === "rejected") {
      throw summaryRes.reason || statusRes.reason;
    }

    this.lastFetchAt = Date.now();
    const summaryData = summaryRes.status === "fulfilled" ? summaryRes.value : null;
    const statusData = statusRes.status === "fulfilled" ? statusRes.value : null;
    return extractUsageFromResponses(summaryData, statusData);
  }

  async poll() {
    if (this.fetching) return;
    this.fetching = true;
    try {
      const usage = await this.fetchOnce();
      if (usage && (
        usage.geminiWeekly !== null ||
        usage.gemini5h !== null ||
        usage.claudeWeekly !== null ||
        usage.claude5h !== null
      )) {
        this.consecutiveErrors = 0;
        if (typeof this.onUpdate === "function") {
          this.onUpdate(usage);
        }
      }
    } catch (_) {
      this.consecutiveErrors++;
      if (this.consecutiveErrors >= 2) {
        this.conn = null;
        this.consecutiveErrors = 0;
      }
    } finally {
      this.fetching = false;
    }
  }
}

module.exports = {
  QuotaClient,
  detectConnection,
  extractUsageFromResponses,
  postJson,
  METADATA,
};
