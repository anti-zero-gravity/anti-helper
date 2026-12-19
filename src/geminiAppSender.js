"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const CHECK_APP_PS = [
  "Add-Type @'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class AhVis {",
  "  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr hWnd);",
  "}",
  "'@",
  "$p = Get-Process -Name 'Gemini' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and [AhVis]::IsWindowVisible($_.MainWindowHandle) } | Select-Object -First 1",
  "if ($p) { Write-Output 'OK' }",
].join("\n");
const CHECK_APP_ENCODED = Buffer.from(CHECK_APP_PS, "utf16le").toString("base64");

function checkGeminiAppRunning() {
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve(false);
    execFile(
      "powershell.exe",
      ["-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", CHECK_APP_ENCODED],
      { timeout: 4000, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve(false);
        resolve(String(stdout || "").trim() === "OK");
      }
    );
  });
}

function collectFilesRecursive(dir, filterFn, results = [], depth = 0) {
  if (depth > 6 || !dir || !fs.existsSync(dir)) return results;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return results;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === ".git" || ent.name === "node_modules") continue;
      collectFilesRecursive(full, filterFn, results, depth + 1);
    } else if (ent.isFile() && filterFn(full, ent.name)) {
      results.push(full);
    }
  }
  return results;
}

function readTextSafe(filePath, maxBytes = 256 * 1024) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size > maxBytes) return null;
    return fs.readFileSync(filePath, "utf8");
  } catch (_) {
    return null;
  }
}

const SKILL_EXTS = new Set([".md", ".txt", ".json", ".yaml", ".yml"]);

function readMcpServersSafe(mcpConfigPath) {
  const raw = readTextSafe(mcpConfigPath, 256 * 1024);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const servers =
      parsed.mcpServers && typeof parsed.mcpServers === "object"
        ? parsed.mcpServers
        : parsed;
    const out = {};
    for (const [k, v] of Object.entries(servers)) {
      if (v && typeof v === "object") out[k] = v;
    }
    return out;
  } catch (_) {
    return {};
  }
}

function listWorkspaceSkills(wsRoot) {
  if (!wsRoot) return [];
  const wsSkillRoots = [
    path.join(wsRoot, ".agent", "skills"),
    path.join(wsRoot, ".agents", "skills"),
  ];
  const found = [];
  for (const sr of wsSkillRoots) {
    collectFilesRecursive(sr, (_full, name) => /^skill\.md$/i.test(name), found);
  }
  found.sort();
  return found.map((fullPath) => {
    const dirName = path.basename(path.dirname(fullPath));
    return { name: dirName || path.basename(fullPath), path: fullPath };
  });
}

function listWorkspaceRuleFiles(wsRoot) {
  if (!wsRoot) return [];
  const results = [];
  const seen = new Set();
  const addIfExists = (relPosix, fullPath) => {
    try {
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const norm = fullPath.toLowerCase();
        if (!seen.has(norm)) {
          seen.add(norm);
          results.push({ label: relPosix, path: fullPath });
        }
      }
    } catch (_) {}
  };
  const fixedCandidates = [
    ["GEMINI.md", path.join(wsRoot, "GEMINI.md")],
    ["AGENTS.md", path.join(wsRoot, "AGENTS.md")],
    [".agent/GEMINI.md", path.join(wsRoot, ".agent", "GEMINI.md")],
    [".agent/AGENTS.md", path.join(wsRoot, ".agent", "AGENTS.md")],
    [".agents/GEMINI.md", path.join(wsRoot, ".agents", "GEMINI.md")],
    [".agents/AGENTS.md", path.join(wsRoot, ".agents", "AGENTS.md")],
  ];
  for (const [label, full] of fixedCandidates) addIfExists(label, full);

  const ruleDirs = [
    [".agent/rules", path.join(wsRoot, ".agent", "rules")],
    [".agents/rules", path.join(wsRoot, ".agents", "rules")],
  ];
  for (const [prefix, dir] of ruleDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const mdFiles = entries
        .filter((e) => e.isFile() && path.extname(e.name).toLowerCase() === ".md")
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
      for (const name of mdFiles) {
        addIfExists(`${prefix}/${name}`, path.join(dir, name));
      }
    } catch (_) {}
  }
  return results;
}

function listGlobalRuleFiles(homeDir) {
  const rulesDir = path.join(homeDir, ".gemini", "config", "rules");
  const results = [];
  try {
    if (!fs.existsSync(rulesDir)) return results;
    const entries = fs.readdirSync(rulesDir, { withFileTypes: true });
    const mdFiles = entries
      .filter((e) => e.isFile() && path.extname(e.name).toLowerCase() === ".md")
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
    for (const name of mdFiles) {
      results.push({ label: `rules/${name}`, path: path.join(rulesDir, name) });
    }
  } catch (_) {}
  return results;
}

function getGlobalConfigPaths(homeDir = os.homedir()) {
  return {
    homeDir,
    globalGeminiMd: path.join(homeDir, ".gemini", "GEMINI.md"),
    globalSkillsDir: path.join(homeDir, ".gemini", "config", "skills"),
    globalMcpConfig: path.join(homeDir, ".gemini", "config", "mcp_config.json"),
  };
}

function listGlobalSkillNames(globalSkillsDir) {
  const skills = [];
  try {
    if (!fs.existsSync(globalSkillsDir)) return skills;
    for (const ent of fs.readdirSync(globalSkillsDir, { withFileTypes: true })) {
      if (ent.name === ".git" || ent.name === "node_modules") continue;
      const full = path.join(globalSkillsDir, ent.name);
      if (ent.isDirectory()) {
        const files = collectFilesRecursive(full, (_f, name) => SKILL_EXTS.has(path.extname(name).toLowerCase()));
        if (files.length > 0) skills.push(ent.name);
      } else if (ent.isFile() && SKILL_EXTS.has(path.extname(ent.name).toLowerCase())) {
        skills.push(ent.name);
      }
    }
  } catch (_) {}
  return skills.sort((a, b) => a.localeCompare(b));
}

function listGlobalContextItems(wsRoot = "") {
  const { homeDir, globalGeminiMd, globalSkillsDir, globalMcpConfig } = getGlobalConfigPaths();
  const hasGlobalGeminiMd = readTextSafe(globalGeminiMd) !== null;
  const mcpServers = readMcpServersSafe(globalMcpConfig);
  const mcps = Object.keys(mcpServers)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name }));
  const skills = listGlobalSkillNames(globalSkillsDir);
  const globalRules = listGlobalRuleFiles(homeDir);
  const workspaceSkills = listWorkspaceSkills(wsRoot);
  const workspaceRules = listWorkspaceRuleFiles(wsRoot);
  return { wsRoot: wsRoot ? String(wsRoot).trim() : "", mcps, skills, globalRules, hasGlobalGeminiMd, workspaceSkills, workspaceRules };
}

function generateForAppMd(wsRoot, selection = null) {
  const { homeDir, globalGeminiMd, globalSkillsDir, globalMcpConfig } = getGlobalConfigPaths();
  const includeGlobalGemini = !selection || selection.includeGlobalGemini !== false;
  const selectedMcpSet =
    selection && Array.isArray(selection.selectedMcps)
      ? new Set(selection.selectedMcps)
      : null;
  const selectedSkillSet =
    selection && Array.isArray(selection.selectedGlobalSkills)
      ? new Set(selection.selectedGlobalSkills)
      : null;
  const selectedGlobalRuleSet =
    selection && Array.isArray(selection.selectedGlobalRules)
      ? new Set(selection.selectedGlobalRules)
      : null;
  const selectedWsSkillSet =
    selection && Array.isArray(selection.selectedWorkspaceSkills)
      ? new Set(selection.selectedWorkspaceSkills)
      : null;
  const selectedWsRuleSet =
    selection && Array.isArray(selection.selectedWorkspaceRules)
      ? new Set(selection.selectedWorkspaceRules)
      : null;

  const outDir = wsRoot
    ? path.join(wsRoot, ".agents", "anti-helper")
    : path.join(os.tmpdir(), "anti-helper");
  const mcpRunnerPath = path.join(outDir, "mcp-call.ps1");
  const mcpSelectedPath = path.join(outDir, "mcp-selected.json");

  const lines = [];
  lines.push("# Context & Rules for Gemini App");
  lines.push("");
  lines.push(`Generated: ${new Date().toISOString()}`);
  if (wsRoot) lines.push(`Workspace: ${wsRoot}`);
  lines.push("");
  lines.push("## Unforwarded Attachments");
  lines.push("- If a user message contains `[ATT:N]` (where `N` is a count), `N` attachment(s) in the IDE input box could not be forwarded automatically. Tell the user clearly and ask them to attach/send them directly from the Gemini App input box.");
  lines.push("");

  // 1. Global GEMINI.md (embedded content, if selected)
  if (includeGlobalGemini) {
    lines.push("## Global GEMINI.md");
    const globalMdContent = readTextSafe(globalGeminiMd);
    if (globalMdContent !== null && globalMdContent.trim()) {
      lines.push(globalMdContent.trimEnd());
    } else {
      lines.push("_(Not found or empty)_");
    }
    lines.push("");
  }

  // 2. Global MCP Servers from ~/.gemini/config/mcp_config.json (filtered by selection)
  const allMcpServers = readMcpServersSafe(globalMcpConfig);
  const selectedMcpObj = {};
  for (const name of Object.keys(allMcpServers).sort((a, b) => a.localeCompare(b))) {
    if (!selectedMcpSet || selectedMcpSet.has(name)) {
      selectedMcpObj[name] = allMcpServers[name];
    }
  }
  const hasSelectedMcps = Object.keys(selectedMcpObj).length > 0;
  if (hasSelectedMcps) {
    const serverNames = Object.keys(selectedMcpObj);
    lines.push("## Global MCP Servers");
    lines.push(`Available servers: ${serverNames.map((n) => `\`${n}\``).join(", ")}`);
    lines.push("");
    lines.push("- These servers are already running via the IDE persistent bridge. Do NOT rely on built-in MCP client lists (`list_mcp`), do NOT read server source files, and do NOT spawn server processes directly.");
    lines.push(`- List tools: \`& "${mcpRunnerPath}" <serverName> --list\``);
    lines.push(`- Call tool: \`& "${mcpRunnerPath}" <serverName> <toolName> '<jsonArgs>'\``);
    lines.push(`- If a call exceeds \`syncTimeoutSec\` (default 10s, configurable in \`${path.join(outDir, "mcp-config.json")}\`), it returns \`{"status":"pending","resultFile":"..."}\`; read \`resultFile\` once \`status\` becomes \`"done"\` or \`"error"\`.`);
    lines.push("");
  }

  // 3. Global skills under ~/.gemini/config/skills (embedded content, filtered by selection)
  const globalSkillFiles = collectFilesRecursive(
    globalSkillsDir,
    (_full, name) => SKILL_EXTS.has(path.extname(name).toLowerCase())
  )
    .filter((sf) => {
      if (!selectedSkillSet) return true;
      const top = path.relative(globalSkillsDir, sf).split(/[\\/]/)[0];
      return selectedSkillSet.has(top);
    })
    .sort();
  if (!selectedSkillSet || globalSkillFiles.length > 0) {
    lines.push("## Global Skills");
    if (globalSkillFiles.length === 0) {
      lines.push("_(No global skill files found)_");
    } else {
      for (const sf of globalSkillFiles) {
        const rel = path.relative(globalSkillsDir, sf);
        const body = readTextSafe(sf, 128 * 1024);
        if (body === null) continue;
        lines.push(`### ${rel}`);
        lines.push(body.trimEnd());
        lines.push("");
      }
    }
    lines.push("");
  }

  // 3b. Global rules under ~/.gemini/config/rules/*.md (embedded content, filtered by selection)
  const allGlobalRules = listGlobalRuleFiles(homeDir);
  const filteredGlobalRules = selectedGlobalRuleSet
    ? allGlobalRules.filter((item) => selectedGlobalRuleSet.has(item.path) || selectedGlobalRuleSet.has(item.label))
    : [];
  if (filteredGlobalRules.length > 0) {
    lines.push("## Global Rules");
    for (const r of filteredGlobalRules) {
      const body = readTextSafe(r.path, 128 * 1024);
      if (body === null) continue;
      lines.push(`### ${r.label}`);
      lines.push(body.trimEnd());
      lines.push("");
    }
  }

  // 4. Workspace rules (GEMINI.md / AGENTS.md / rules/*.md) & skills (paths only, filtered by selection)
  if (wsRoot) {
    const allWsRules = listWorkspaceRuleFiles(wsRoot);
    const filteredWsRules = selectedWsRuleSet
      ? allWsRules.filter((item) => selectedWsRuleSet.has(item.path) || selectedWsRuleSet.has(item.label))
      : allWsRules;
    const allWsSkills = listWorkspaceSkills(wsRoot);
    const filteredWsSkills = selectedWsSkillSet
      ? allWsSkills.filter((item) => selectedWsSkillSet.has(item.path) || selectedWsSkillSet.has(item.name))
      : allWsSkills;
    if (filteredWsRules.length > 0 || filteredWsSkills.length > 0) {
      lines.push("## Workspace Rules & Skills (Paths)");
      if (filteredWsRules.length > 0) {
        lines.push("- Workspace Rules:");
        for (const r of filteredWsRules) {
          lines.push(`  - ${r.path}`);
        }
      }
      if (filteredWsSkills.length > 0) {
        lines.push("- Workspace Skills:");
        for (const s of filteredWsSkills) {
          lines.push(`  - ${s.path}`);
        }
      }
      lines.push("");
    }
  }

  const mcpConfigPath = path.join(outDir, "mcp-config.json");
  fs.mkdirSync(outDir, { recursive: true });
  if (hasSelectedMcps) {
    fs.writeFileSync(mcpSelectedPath, JSON.stringify({ mcpServers: selectedMcpObj }, null, 2) + "\n", "utf8");
    fs.writeFileSync(mcpRunnerPath, buildMcpCallPs1(), "utf8");
    if (!fs.existsSync(mcpConfigPath)) {
      fs.writeFileSync(
        mcpConfigPath,
        JSON.stringify({ syncTimeoutSec: 10, bridgeTimeoutSec: 300 }, null, 2) + "\n",
        "utf8"
      );
    }
  } else {
    try { if (fs.existsSync(mcpSelectedPath)) fs.unlinkSync(mcpSelectedPath); } catch (_) {}
    try { if (fs.existsSync(mcpRunnerPath)) fs.unlinkSync(mcpRunnerPath); } catch (_) {}
  }
  const outPath = path.join(outDir, "for-app.md");
  fs.writeFileSync(outPath, lines.join("\n"), "utf8");
  return outPath;
}

function buildMcpCallPs1() {
  return [
    "param(",
    "  [Parameter(Mandatory=$true, Position=0)][string]$Server,",
    "  [Parameter(Position=1)][string]$Tool = '--list',",
    "  [Parameter(Position=2)][string]$ArgsJson = '{}',",
    "  [int]$TimeoutSec = 0",
    ")",
    "$ErrorActionPreference = 'Stop'",
    "$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
    "[Console]::InputEncoding = $utf8NoBom",
    "[Console]::OutputEncoding = $utf8NoBom",
    "$mcpConfigPath = Join-Path $PSScriptRoot 'mcp-config.json'",
    "$effectiveTimeout = $TimeoutSec",
    "if ($effectiveTimeout -le 0) {",
    "  $effectiveTimeout = 10",
    "  if (Test-Path -LiteralPath $mcpConfigPath) {",
    "    try {",
    "      $mc = Get-Content -LiteralPath $mcpConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json",
    "      if ($mc.syncTimeoutSec -and ([int]$mc.syncTimeoutSec -ge 1)) { $effectiveTimeout = [int]$mc.syncTimeoutSec }",
    "    } catch {}",
    "  }",
    "}",
    "$bridgePath = Join-Path $PSScriptRoot 'mcp-bridge.json'",
    "$ipcDir = Join-Path $PSScriptRoot 'mcp-ipc'",
    "$useBridge = $false",
    "if ((Test-Path -LiteralPath $bridgePath) -and (Test-Path -LiteralPath $ipcDir)) {",
    "  try {",
    "    $bm = Get-Content -LiteralPath $bridgePath -Raw -Encoding UTF8 | ConvertFrom-Json",
    "    if ($bm.servers -contains $Server) { $useBridge = $true }",
    "  } catch {}",
    "}",
    "if ($useBridge) {",
    "  $reqId = [Guid]::NewGuid().ToString('N')",
    "  $reqTmp = Join-Path $ipcDir ('req-' + $reqId + '.json.tmp')",
    "  $reqFile = Join-Path $ipcDir ('req-' + $reqId + '.json')",
    "  $resFile = Join-Path $ipcDir ('res-' + $reqId + '.json')",
    "  $reqObj = @{ id=$reqId; server=$Server; tool=$Tool; argsJson=$ArgsJson; timeoutSec=$effectiveTimeout } | ConvertTo-Json -Depth 10 -Compress",
    "  [System.IO.File]::WriteAllText($reqTmp, $reqObj, $utf8NoBom)",
    "  [System.IO.File]::Move($reqTmp, $reqFile)",
    "  $pickupDeadline = [DateTime]::UtcNow.AddSeconds(2)",
    "  $deadline = [DateTime]::UtcNow.AddSeconds($effectiveTimeout + 5)",
    "  $bridgeAlive = $true",
    "  while (-not (Test-Path -LiteralPath $resFile)) {",
    "    $now = [DateTime]::UtcNow",
    "    if (($now -ge $pickupDeadline) -and (Test-Path -LiteralPath $reqFile)) {",
    "      try { Remove-Item -LiteralPath $reqFile -Force -ErrorAction SilentlyContinue } catch {}",
    "      $bridgeAlive = $false",
    "      break",
    "    }",
    "    if ($now -ge $deadline) { throw ('Timeout waiting for MCP bridge response') }",
    "    Start-Sleep -Milliseconds 15",
    "  }",
    "  if ($bridgeAlive) {",
    "    $resRaw = [System.IO.File]::ReadAllText($resFile, $utf8NoBom)",
    "    try { Remove-Item -LiteralPath $resFile -Force -ErrorAction SilentlyContinue } catch {}",
    "    $res = $resRaw | ConvertFrom-Json",
    "    if (-not $res.ok) { Write-Error ([string]$res.error); exit 1 }",
    "    if ($res.pending) {",
    "      $pendingOut = [ordered]@{ status='pending'; id=$res.id; resultFile=$res.resultFile; configFile=$res.configFile; syncTimeoutSec=$res.syncTimeoutSec; message=$res.message }",
    "      Write-Output ($pendingOut | ConvertTo-Json -Depth 10)",
    "      exit 0",
    "    }",
    "    Write-Output ($res.result | ConvertTo-Json -Depth 20)",
    "    exit 0",
    "  }",
    "}",
    "$TimeoutSec = $effectiveTimeout",
    "$cfgPath = Join-Path $PSScriptRoot 'mcp-selected.json'",
    "if (-not (Test-Path -LiteralPath $cfgPath)) { throw 'mcp-selected.json not found' }",
    "$cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json",
    "$srvProp = $cfg.mcpServers.PSObject.Properties[$Server]",
    "if (-not $srvProp) { throw ('MCP server not found: ' + $Server) }",
    "$srv = $srvProp.Value",
    "function Quote-Arg([string]$a) { if ($a -match '[\s\"]') { return '\"' + ($a -replace '\"', '\\\"') + '\"' }; return $a }",
    "$argList = @()",
    "if ($srv.args) { foreach ($a in $srv.args) { $argList += (Quote-Arg ([string]$a)) } }",
    "$psi = New-Object System.Diagnostics.ProcessStartInfo",
    "$psi.FileName = [string]$srv.command",
    "$psi.Arguments = ($argList -join ' ')",
    "$psi.UseShellExecute = $false",
    "$psi.CreateNoWindow = $true",
    "$psi.RedirectStandardInput = $true",
    "$psi.RedirectStandardOutput = $true",
    "$psi.RedirectStandardError = $true",
    "$psi.StandardOutputEncoding = $utf8NoBom",
    "$psi.StandardErrorEncoding = $utf8NoBom",
    "if ($srv.env) { foreach ($p in $srv.env.PSObject.Properties) { $psi.EnvironmentVariables[$p.Name] = [string]$p.Value } }",
    "$proc = [System.Diagnostics.Process]::Start($psi)",
    "try {",
    "  $sw = New-Object System.IO.StreamWriter($proc.StandardInput.BaseStream, $utf8NoBom)",
    "  $sw.AutoFlush = $true",
    "  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSec)",
    "  function Read-RpcResponse([int]$targetId) {",
    "    while ($true) {",
    "      $rem = [int][Math]::Ceiling(($deadline - [DateTime]::UtcNow).TotalMilliseconds)",
    "      if ($rem -le 0) { throw ('Timeout waiting for MCP response id=' + $targetId) }",
    "      $task = $proc.StandardOutput.ReadLineAsync()",
    "      if (-not $task.Wait($rem)) { throw ('Timeout waiting for MCP response id=' + $targetId) }",
    "      $line = $task.Result",
    "      if ($null -eq $line) { throw 'MCP server closed stdout unexpectedly' }",
    "      if (-not $line.Trim()) { continue }",
    "      try { $obj = $line | ConvertFrom-Json } catch { continue }",
    "      if ($null -ne $obj.id -and ([int]$obj.id -eq $targetId)) { return $obj }",
    "    }",
    "  }",
    "  $initReq = @{ jsonrpc='2.0'; id=1; method='initialize'; params=@{ protocolVersion='2024-11-05'; capabilities=@{}; clientInfo=@{ name='anti-helper-mcp'; version='1.0.0' } } } | ConvertTo-Json -Depth 10 -Compress",
    "  $sw.WriteLine($initReq)",
    "  [void](Read-RpcResponse 1)",
    "  $sw.WriteLine('{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}')",
    "  if (-not $Tool -or $Tool -eq '--list') {",
    "    $req2 = @{ jsonrpc='2.0'; id=2; method='tools/list'; params=@{} } | ConvertTo-Json -Depth 10 -Compress",
    "  } else {",
    "    if ($srv.disabledTools -and ($srv.disabledTools -contains $Tool)) { Write-Error ('Tool is disabled by mcp_config.json: ' + $Tool); exit 1 }",
    "    $parsedArgs = if ($ArgsJson -and $ArgsJson.Trim()) { $ArgsJson | ConvertFrom-Json } else { @{} }",
    "    $req2 = @{ jsonrpc='2.0'; id=2; method='tools/call'; params=@{ name=$Tool; arguments=$parsedArgs } } | ConvertTo-Json -Depth 20 -Compress",
    "  }",
    "  $sw.WriteLine($req2)",
    "  $resp = Read-RpcResponse 2",
    "  if ($resp.error) { Write-Error ($resp.error | ConvertTo-Json -Depth 10); exit 1 }",
    "  if ((-not $Tool -or $Tool -eq '--list') -and $srv.disabledTools -and $resp.result.tools) {",
    "    $resp.result.tools = @($resp.result.tools | Where-Object { $srv.disabledTools -notcontains $_.name })",
    "  }",
    "  Write-Output ($resp.result | ConvertTo-Json -Depth 20)",
    "} finally {",
    "  try { if (-not $proc.HasExited) { $proc.Kill() } } catch {}",
    "}",
    "",
  ].join("\n");
}

function buildPowerShellScript(textBase64) {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms",
    "Add-Type @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    "public static class AhWin32 {",
    "  [DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(IntPtr hWnd);",
    "  [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);",
    "  [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr hWnd);",
    "  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr hWnd);",
    "}",
    "'@",
    `$bytes = [System.Convert]::FromBase64String('${textBase64}')`,
    "$text = [System.Text.Encoding]::UTF8.GetString($bytes)",
    "$p = Get-Process -Name 'Gemini' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and [AhWin32]::IsWindowVisible($_.MainWindowHandle) } | Select-Object -First 1",
    "if (-not $p) { exit 2 }",
    "$hwnd = $p.MainWindowHandle",
    "if ([AhWin32]::IsIconic($hwnd)) { [void][AhWin32]::ShowWindow($hwnd, 9); Start-Sleep -Milliseconds 120 }",
    "[void][AhWin32]::SetForegroundWindow($hwnd)",
    "Start-Sleep -Milliseconds 100",
    "$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
    "$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)",
    "$edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)",
    "$target = $null",
    "foreach ($e in $edits) { if ($e.Current.ClassName -match 'ql-editor') { $target = $e; break } }",
    "if (-not $target) { foreach ($e in $edits) { if ($e.Current.Name -match 'Gemini|プロンプト|prompt') { $target = $e; break } } }",
    "if (-not $target -and $edits.Count -gt 0) { $target = $edits[0] }",
    "if (-not $target) { exit 3 }",
    "$prevClip = $null",
    "$hasPrevClip = $false",
    "try { if ([System.Windows.Forms.Clipboard]::ContainsText()) { $prevClip = [System.Windows.Forms.Clipboard]::GetText(); $hasPrevClip = $true } } catch {}",
    "[System.Windows.Forms.Clipboard]::SetText($text)",
    "try { $target.SetFocus() } catch {}",
    "Start-Sleep -Milliseconds 90",
    "[System.Windows.Forms.SendKeys]::SendWait('^v')",
    "Start-Sleep -Milliseconds 150",
    "[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')",
    "Start-Sleep -Milliseconds 180",
    "if ($hasPrevClip) { try { [System.Windows.Forms.Clipboard]::SetText($prevClip) } catch {} }",
    "Write-Output 'OK'",
  ].join("\n");
}

function sendToGeminiApp(text) {
  return new Promise((resolve, reject) => {
    const payload = typeof text === "string" ? text : "";
    if (!payload.trim()) return resolve({ ok: true, skipped: true });
    if (process.platform !== "win32") {
      const e = new Error("Windows only");
      e.code = "UNSUPPORTED_OS";
      return reject(e);
    }
    const textBase64 = Buffer.from(payload, "utf8").toString("base64");
    const psScript = buildPowerShellScript(textBase64);
    const encodedCmd = Buffer.from(psScript, "utf16le").toString("base64");

    execFile(
      "powershell.exe",
      ["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-EncodedCommand", encodedCmd],
      { timeout: 12000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const code = err.code === 2 ? "NOT_RUNNING" : err.code === 3 ? "EDITOR_NOT_FOUND" : "SEND_FAILED";
          const outErr = new Error((stderr || err.message || code).trim());
          outErr.code = code;
          return reject(outErr);
        }
        resolve({ ok: true, output: String(stdout || "").trim() });
      }
    );
  });
}

module.exports = {
  checkGeminiAppRunning,
  listGlobalContextItems,
  generateForAppMd,
  sendToGeminiApp,
};
