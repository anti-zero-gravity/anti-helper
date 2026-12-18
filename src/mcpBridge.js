"use strict";

const fs = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");

function killProcessTree(pid) {
  if (!pid || typeof pid !== "number") return;
  if (process.platform === "win32") {
    try {
      execFile(
        "taskkill",
        ["/PID", String(pid), "/T", "/F"],
        { timeout: 4000, windowsHide: true },
        () => {}
      );
    } catch (_) {}
  } else {
    try { process.kill(pid, "SIGKILL"); } catch (_) {}
  }
}

class McpBridgeManager {
  constructor() {
    this.outDir = null;
    this.ipcDir = null;
    this.bridgeFile = null;
    this.configFile = null;
    this.servers = new Map();
    this.watcher = null;
    this.pollTimer = null;
    this.processingReqs = new Set();
    this.usedJobIds = new Set();
    this.runToken = 0;
  }

  _readBridgeConfig() {
    const defaults = { syncTimeoutSec: 10, bridgeTimeoutSec: 300 };
    if (!this.configFile) return defaults;
    try {
      if (fs.existsSync(this.configFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.configFile, "utf8"));
        const syncSec = Number(parsed && parsed.syncTimeoutSec);
        const bridgeSec = Number(parsed && parsed.bridgeTimeoutSec);
        const syncTimeoutSec = Number.isFinite(syncSec) && syncSec >= 1 ? syncSec : defaults.syncTimeoutSec;
        const bridgeTimeoutSec = Number.isFinite(bridgeSec) && bridgeSec >= Math.max(syncTimeoutSec, 30)
          ? bridgeSec
          : Math.max(defaults.bridgeTimeoutSec, syncTimeoutSec + 30);
        return { syncTimeoutSec, bridgeTimeoutSec };
      }
    } catch (_) {}
    return defaults;
  }

  _writeJsonAtomic(filePath, obj) {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + "\n", "utf8");
    fs.renameSync(tmpPath, filePath);
  }

  _allocateJobId() {
    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, "0");
    const prefix = `id-${String(now.getFullYear()).slice(-2)}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}${pad2(now.getHours())}`;
    for (let i = 0; i < 100; i++) {
      const candidate = `${prefix}${pad2(i)}`;
      const fullPath = path.join(this.ipcDir, `${candidate}.json`);
      if (!this.usedJobIds.has(candidate) && !fs.existsSync(fullPath)) {
        this.usedJobIds.add(candidate);
        return candidate;
      }
    }
    const fallback = `${prefix}99`;
    this.usedJobIds.add(fallback);
    return fallback;
  }

  _cleanIpcDir() {
    if (!this.ipcDir) return;
    try {
      if (!fs.existsSync(this.ipcDir)) return;
      for (const f of fs.readdirSync(this.ipcDir)) {
        if (f.startsWith("req-") || f.startsWith("res-") || f.startsWith("id-") || f.endsWith(".tmp")) {
          try { fs.unlinkSync(path.join(this.ipcDir, f)); } catch (_) {}
        }
      }
    } catch (_) {}
  }

  startFromSelectedFile(outDir) {
    if (!outDir) return;
    const selectedPath = path.join(outDir, "mcp-selected.json");
    if (!fs.existsSync(selectedPath)) {
      this.stopAll();
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(selectedPath, "utf8"));
    } catch (_) {
      this.stopAll();
      return;
    }
    const mcpServers =
      parsed && parsed.mcpServers && typeof parsed.mcpServers === "object"
        ? parsed.mcpServers
        : {};
    const names = Object.keys(mcpServers);
    if (names.length === 0) {
      this.stopAll();
      return;
    }
    this.start(outDir, mcpServers);
  }

  start(outDir, mcpServers) {
    this.stopAll();
    this.runToken++;
    this.outDir = outDir;
    this.ipcDir = path.join(outDir, "mcp-ipc");
    this.bridgeFile = path.join(outDir, "mcp-bridge.json");
    this.configFile = path.join(outDir, "mcp-config.json");
    fs.mkdirSync(this.ipcDir, { recursive: true });
    this._cleanIpcDir();

    for (const [name, cfg] of Object.entries(mcpServers)) {
      if (!cfg || typeof cfg !== "object" || !cfg.command) continue;
      this._spawnServer(name, cfg);
    }

    const meta = {
      bridgePid: process.pid,
      startedAt: Date.now(),
      servers: Array.from(this.servers.keys()),
    };
    try {
      fs.writeFileSync(this.bridgeFile, JSON.stringify(meta, null, 2) + "\n", "utf8");
    } catch (_) {}

    try {
      this.watcher = fs.watch(this.ipcDir, () => this._scanRequests());
    } catch (_) {
      this.watcher = null;
    }
    this.pollTimer = setInterval(() => this._scanRequests(), 40);
  }

  _spawnServer(name, cfg) {
    const args = Array.isArray(cfg.args) ? cfg.args.map(String) : [];
    const env = Object.assign({}, process.env, cfg.env && typeof cfg.env === "object" ? cfg.env : {});
    const proc = spawn(String(cfg.command), args, {
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const disabledTools = new Set(
      Array.isArray(cfg.disabledTools) ? cfg.disabledTools.map((t) => String(t)) : []
    );
    const entry = {
      name,
      cfg,
      disabledTools,
      proc,
      nextId: 2,
      pending: new Map(),
      buf: "",
      exited: false,
      initialized: false,
      initPromise: null,
    };

    proc.stdout.on("data", (chunk) => {
      entry.buf += chunk.toString("utf8");
      const lines = entry.buf.split(/\r?\n/);
      entry.buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch (_) { continue; }
        if (msg && msg.id !== undefined && msg.id !== null) {
          const p = entry.pending.get(msg.id);
          if (p) {
            entry.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
            else p.resolve(msg.result);
          }
        }
      }
    });

    proc.stderr.on("data", () => {});

    proc.on("exit", () => {
      entry.exited = true;
      for (const [, p] of entry.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(new Error(`MCP server exited: ${name}`));
      }
      entry.pending.clear();
    });

    proc.on("error", (err) => {
      entry.exited = true;
      for (const [, p] of entry.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(err);
      }
      entry.pending.clear();
    });

    entry.initPromise = this._sendRpc(entry, 1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "anti-helper-mcp-bridge", version: "1.0.5" },
    }, 15000).then(() => {
      try {
        entry.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n", "utf8");
      } catch (_) {}
      entry.initialized = true;
    });

    this.servers.set(name, entry);
    return entry;
  }

  _sendRpc(entry, id, method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (entry.exited || !entry.proc || !entry.proc.stdin || entry.proc.stdin.destroyed) {
        return reject(new Error(`MCP server not running: ${entry.name}`));
      }
      const timer = setTimeout(() => {
        entry.pending.delete(id);
        reject(new Error(`Timeout waiting for MCP response id=${id}`));
      }, timeoutMs);
      entry.pending.set(id, { resolve, reject, timer });
      try {
        entry.proc.stdin.write(
          JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
          "utf8"
        );
      } catch (err) {
        entry.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  async _invoke(serverName, tool, argsJson, timeoutSec) {
    let entry = this.servers.get(serverName);
    if (!entry) throw new Error(`MCP server not active in bridge: ${serverName}`);
    if (entry.exited) {
      entry = this._spawnServer(serverName, entry.cfg);
    }
    await entry.initPromise;
    const id = entry.nextId++;
    const timeoutMs = Math.max(5, Number(timeoutSec) || 15) * 1000;
    if (!tool || tool === "--list") {
      const res = await this._sendRpc(entry, id, "tools/list", {}, timeoutMs);
      if (res && Array.isArray(res.tools) && entry.disabledTools && entry.disabledTools.size > 0) {
        return Object.assign({}, res, {
          tools: res.tools.filter((t) => !t || !entry.disabledTools.has(String(t.name || ""))),
        });
      }
      return res;
    }
    if (entry.disabledTools && entry.disabledTools.has(String(tool))) {
      throw new Error(`Tool is disabled by mcp_config.json: ${tool}`);
    }
    let parsedArgs = {};
    if (typeof argsJson === "string" && argsJson.trim()) {
      parsedArgs = JSON.parse(argsJson);
    } else if (argsJson && typeof argsJson === "object") {
      parsedArgs = argsJson;
    }
    return this._sendRpc(entry, id, "tools/call", { name: tool, arguments: parsedArgs }, timeoutMs);
  }

  _scanRequests() {
    if (!this.ipcDir) return;
    let files;
    try { files = fs.readdirSync(this.ipcDir); } catch (_) { return; }
    for (const f of files) {
      if (!f.startsWith("req-") || !f.endsWith(".json")) continue;
      if (this.processingReqs.has(f)) continue;
      this.processingReqs.add(f);
      this._handleRequestFile(f).finally(() => this.processingReqs.delete(f));
    }
  }

  async _handleRequestFile(fname) {
    const reqPath = path.join(this.ipcDir, fname);
    let req;
    try {
      const raw = fs.readFileSync(reqPath, "utf8");
      try { fs.unlinkSync(reqPath); } catch (_) {}
      req = JSON.parse(raw);
    } catch (_) {
      return;
    }
    const myRunToken = this.runToken;
    const reqId = String(req.id || fname.slice(4, -5));
    const resPath = path.join(this.ipcDir, `res-${reqId}.json`);
    const cfg = this._readBridgeConfig();
    const reqTimeout = Number(req.timeoutSec);
    const syncTimeoutSec = Number.isFinite(reqTimeout) && reqTimeout >= 1 ? reqTimeout : cfg.syncTimeoutSec;
    const bridgeTimeoutSec = Math.max(cfg.bridgeTimeoutSec, syncTimeoutSec + 30);
    const startedAt = new Date().toISOString();

    let switchedToAsync = false;
    let jobId = null;
    let jobFile = null;

    const syncTimer = setTimeout(() => {
      if (myRunToken !== this.runToken) return;
      switchedToAsync = true;
      jobId = this._allocateJobId();
      jobFile = path.join(this.ipcDir, `${jobId}.json`);
      try {
        this._writeJsonAtomic(jobFile, {
          status: "running",
          id: jobId,
          server: req.server,
          tool: req.tool,
          startedAt,
        });
      } catch (_) {}
      try {
        this._writeJsonAtomic(resPath, {
          ok: true,
          pending: true,
          id: jobId,
          resultFile: jobFile,
          configFile: this.configFile,
          syncTimeoutSec,
          message: `${syncTimeoutSec}秒以内に完了しなかったため、結果はこのファイルに出力します。タイムアウト時間を変更したい場合は configFile の syncTimeoutSec を編集してください。`,
        });
      } catch (_) {}
    }, syncTimeoutSec * 1000);

    let ok = false;
    let result = null;
    let errorMsg = null;
    try {
      result = await this._invoke(req.server, req.tool, req.argsJson, bridgeTimeoutSec);
      ok = true;
    } catch (err) {
      errorMsg = err && err.message ? err.message : String(err);
    }
    clearTimeout(syncTimer);

    if (myRunToken !== this.runToken) return;

    if (switchedToAsync && jobFile) {
      const completedAt = new Date().toISOString();
      const jobPayload = ok
        ? { status: "done", id: jobId, server: req.server, tool: req.tool, result, startedAt, completedAt }
        : { status: "error", id: jobId, server: req.server, tool: req.tool, error: errorMsg, startedAt, completedAt };
      try {
        this._writeJsonAtomic(jobFile, jobPayload);
      } catch (_) {}
      return;
    }

    const payload = ok ? { ok: true, result } : { ok: false, error: errorMsg };
    try {
      this._writeJsonAtomic(resPath, payload);
    } catch (_) {}
  }

  stopAll() {
    this.runToken++;
    if (this.watcher) {
      try { this.watcher.close(); } catch (_) {}
      this.watcher = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.bridgeFile) {
      try { if (fs.existsSync(this.bridgeFile)) fs.unlinkSync(this.bridgeFile); } catch (_) {}
    }
    for (const [, entry] of this.servers.entries()) {
      for (const [, p] of entry.pending.entries()) {
        clearTimeout(p.timer);
        p.reject(new Error("MCP bridge stopped"));
      }
      entry.pending.clear();
      if (entry.proc && !entry.exited) {
        const pid = entry.proc.pid;
        try { entry.proc.stdin.end(); } catch (_) {}
        killProcessTree(pid);
      }
    }
    this.servers.clear();
    this.processingReqs.clear();
    this.usedJobIds.clear();
    this._cleanIpcDir();
  }
}

module.exports = { McpBridgeManager };
