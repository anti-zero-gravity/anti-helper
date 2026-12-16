"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

function renderClockHit(sr, isTick, vol) {
  const dur = 0.04;
  const n = Math.floor(sr * dur);
  const attackSamples = Math.max(1, Math.floor(0.00025 * sr));
  const out = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const ramp = Math.min(1.0, i / attackSamples);
    const transient =
      (Math.sin(2 * Math.PI * 3150 * t) +
        0.8 * Math.sin(2 * Math.PI * 4520 * t) +
        0.6 * Math.sin(2 * Math.PI * 6180 * t)) *
      Math.exp(-t / 0.00055);

    let body = 0;
    let lock = 0;
    if (isTick) {
      body =
        0.92 * Math.sin(2 * Math.PI * 2200 * t) * Math.exp(-t / 0.003) +
        0.55 * Math.sin(2 * Math.PI * 3480 * t) * Math.exp(-t / 0.0018) +
        0.3 * Math.sin(2 * Math.PI * 5300 * t) * Math.exp(-t / 0.0009);
      if (t >= 0.0055) {
        const dt = t - 0.0055;
        lock = 0.22 * Math.sin(2 * Math.PI * 2650 * dt) * Math.exp(-dt / 0.0014);
      }
    } else {
      body =
        0.96 * Math.sin(2 * Math.PI * 1450 * t) * Math.exp(-t / 0.004) +
        0.55 * Math.sin(2 * Math.PI * 2240 * t) * Math.exp(-t / 0.0023) +
        0.28 * Math.sin(2 * Math.PI * 3750 * t) * Math.exp(-t / 0.001);
      if (t >= 0.0065) {
        const dt = t - 0.0065;
        lock = 0.22 * Math.sin(2 * Math.PI * 1780 * dt) * Math.exp(-dt / 0.0016);
      }
    }

    const raw = (0.42 * transient + body + lock) * ramp;
    out[i] = Math.tanh(raw * 2.0) * vol;
  }
  return out;
}

function encodeStereoWav(pcmInt16, sr) {
  const dataBytes = pcmInt16.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // Stereo
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < pcmInt16.length; i++) {
    buf.writeInt16LE(pcmInt16[i], 44 + i * 2);
  }
  return buf;
}

function buildTickTockWav(volumePct) {
  const sr = 44100;
  const gain = Math.max(0.05, Math.min(1.0, (Number(volumePct) || 100) / 100));
  const totalFrames = sr * 2;
  const pcm = new Int16Array(totalFrames * 2);

  const tick = renderClockHit(sr, true, 0.96 * gain);
  const tock = renderClockHit(sr, false, 0.96 * gain);
  const tickStart = Math.floor(0.025 * sr);
  const tockStart = tickStart + sr;

  for (let i = 0; i < tick.length; i++) {
    const pos = (tickStart + i) * 2;
    pcm[pos] = Math.round(Math.max(-1, Math.min(1, tick[i] * 1.0)) * 32767);
    pcm[pos + 1] = Math.round(Math.max(-1, Math.min(1, tick[i] * 0.14)) * 32767);
  }
  for (let i = 0; i < tock.length; i++) {
    const pos = (tockStart + i) * 2;
    pcm[pos] = Math.round(Math.max(-1, Math.min(1, tock[i] * 0.14)) * 32767);
    pcm[pos + 1] = Math.round(Math.max(-1, Math.min(1, tock[i] * 1.0)) * 32767);
  }
  return encodeStereoWav(pcm, sr);
}

class SoundPlayer {
  constructor() {
    this.loopProc = null;
    this.isPlaying = false;
    this.currentVolume = 100;
  }

  ensureWav(volumePct) {
    const vol = [100, 80, 60, 20].includes(Number(volumePct)) ? Number(volumePct) : 100;
    const wavPath = path.join(os.tmpdir(), `anti_helper_ticktock_${vol}.wav`);
    if (!fs.existsSync(wavPath)) {
      fs.writeFileSync(wavPath, buildTickTockWav(vol));
    }
    return wavPath;
  }

  startLoop(volumePct) {
    if (process.platform !== "win32") return;
    const vol = Number(volumePct) || 100;
    if (this.isPlaying && this.currentVolume === vol) return;
    this.stop();

    const wavPath = this.ensureWav(vol);
    this.currentVolume = vol;
    this.isPlaying = true;

    const escaped = wavPath.replace(/'/g, "''");
    const psScript = `$p = New-Object System.Media.SoundPlayer '${escaped}'; $p.PlayLooping(); Start-Sleep -Seconds 300`;
    try {
      this.loopProc = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psScript], {
        stdio: "ignore",
        windowsHide: true,
      });
      this.loopProc.on("exit", () => {
        this.loopProc = null;
        this.isPlaying = false;
      });
    } catch (_) {
      this.loopProc = null;
      this.isPlaying = false;
    }
  }

  stop() {
    this.isPlaying = false;
    if (this.loopProc) {
      try {
        this.loopProc.kill();
      } catch (_) {
        // ignore
      }
      this.loopProc = null;
    }
  }
}

module.exports = { SoundPlayer };
