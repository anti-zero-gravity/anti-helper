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

async function detectConnection() {
  const candidates = await listCandidates();
  for (const info of candidates) {
    const ports = await getListeningPorts(info.pid);
    const portsToTest = info.extensionPort > 0
      ? [info.extensionPort, ...ports.filter((p) => p !== info.extensionPort)]
      : ports;
    const protocols = info.isHub ? [false, true] : [true, false];
    for (const port of portsToTest) {
      for (const useTls of protocols) {
        if (await testPort(port, info.csrfToken, useTls)) {
          return { port, csrfToken: info.csrfToken, useTls };
        }
      }
    }
  }
  return null;
}

function resolveRemainingFraction(quotaInfo, resetTimeRaw) {
  const raw = quotaInfo ? (quotaInfo.remainingFraction ?? quotaInfo.remaining_fraction) : undefined;
  if (raw !== undefined && raw !== null) {
    const parsed = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
    return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : undefined;
  }
  if (!quotaInfo) return undefined;
  const rt = typeof resetTimeRaw === "string" ? resetTimeRaw.trim() : "";
  if (!rt) return 1;
  const parsedTime = Date.parse(rt);
  if (!Number.isFinite(parsedTime)) return undefined;
  if (parsedTime === 0) return 1;
  return parsedTime > 0 ? 0 : undefined;
}

function extractUsageFromResponses(quotaSummary, userStatus) {
  const result = {
    geminiWeekly: null,
    gemini5h: null,
    claudeWeekly: null,
    claude5h: null,
  };

  const rawGroups = quotaSummary && quotaSummary.response && Array.isArray(quotaSummary.response.groups)
    ? quotaSummary.response.groups
    : [];

  for (const g of rawGroups) {
    const gName = String(g.displayName || g.display_name || "").toLowerCase();
    const isGemini = gName.includes("gemini");
    const isClaude = gName.includes("claude");
    if (!isGemini && !isClaude) continue;

    const buckets = Array.isArray(g.buckets) ? g.buckets : [];
    for (const b of buckets) {
      const win = String(b.window || "").toLowerCase();
      const bName = String(b.displayName || b.display_name || b.bucketId || b.bucket_id || "").toLowerCase();
      const resetRaw = b.resetTime || b.reset_time;
      const frac = resolveRemainingFraction(b, resetRaw);
      if (frac === undefined) continue;
      const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));

      const isWeekly = win.includes("week") || win.includes("7d") || bName.includes("week");
      const is5h = win.includes("5h") || win.includes("5_hour") || win.includes("hour") || bName.includes("5h") || bName.includes("5 hour");

      if (isGemini) {
        if (isWeekly) result.geminiWeekly = pct;
        else if (is5h) result.gemini5h = pct;
      } else if (isClaude) {
        if (isWeekly) result.claudeWeekly = pct;
        else if (is5h) result.claude5h = pct;
      }
    }
  }

  // Fallback to GetUserStatus model configs if quotaSummary had no group data
  if (
    result.geminiWeekly === null &&
    result.gemini5h === null &&
    result.claudeWeekly === null &&
    result.claude5h === null &&
    userStatus &&
    userStatus.userStatus &&
    userStatus.userStatus.cascadeModelConfigData &&
    Array.isArray(userStatus.userStatus.cascadeModelConfigData.clientModelConfigs)
  ) {
    const configs = userStatus.userStatus.cascadeModelConfigData.clientModelConfigs;
    let minGemini = null;
    let minClaude = null;
    for (const m of configs) {
      const label = String(m.label || "").toLowerCase();
      const qi = m.quotaInfo || m.quota_info;
      if (!qi) continue;
      const frac = resolveRemainingFraction(qi, qi.resetTime || qi.reset_time);
      if (frac === undefined) continue;
      const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
      if (label.includes("gemini")) {
        minGemini = minGemini === null ? pct : Math.min(minGemini, pct);
      } else if (label.includes("claude")) {
        minClaude = minClaude === null ? pct : Math.min(minClaude, pct);
      }
    }
    if (minGemini !== null) result.gemini5h = minGemini;
    if (minClaude !== null) result.claude5h = minClaude;
  }

  return result;
}

class QuotaClient {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.conn = null;
    this.timer = null;
    this.fetching = false;
    this.consecutiveErrors = 0;
  }

  start(intervalMs = 60000) {
    this.stop();
    this.poll();
    this.timer = setInterval(() => { this.poll(); }, intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async fetchOnce() {
    if (!this.conn) {
      this.conn = await detectConnection();
      if (!this.conn) return null;
    }

    const { port, csrfToken, useTls } = this.conn;
    const [summaryRes, statusRes] = await Promise.allSettled([
      postJson(port, csrfToken, useTls, "/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary", { metadata: METADATA }),
      postJson(port, csrfToken, useTls, "/exa.language_server_pb.LanguageServerService/GetUserStatus", { metadata: METADATA }),
    ]);

    if (summaryRes.status === "rejected" && statusRes.status === "rejected") {
      throw summaryRes.reason || statusRes.reason;
    }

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
