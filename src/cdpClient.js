"use strict";

const crypto = require("crypto");
const http = require("http");
const net = require("net");

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function fetchTargets(port, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: "127.0.0.1", port: Number(port) || 9222, path: "/json", timeout: timeoutMs },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { data += chunk; });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            resolve(Array.isArray(parsed) ? parsed : []);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("CDP /json timeout"));
    });
    req.on("error", reject);
  });
}

function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x81;
    header[1] = 0x80 | len;
    mask.copy(header, 2);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    mask.copy(header, 4);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    mask.copy(header, 10);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    masked[i] = payload[i] ^ mask[i % 4];
  }
  return Buffer.concat([header, masked]);
}

function evaluateOnTarget(wsUrl, expression, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    if (!wsUrl || !wsUrl.startsWith("ws://")) {
      return reject(new Error("Unsupported wsUrl"));
    }
    const rest = wsUrl.slice(5);
    const slashIdx = rest.indexOf("/");
    const hostPort = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const reqPath = slashIdx === -1 ? "/" : rest.slice(slashIdx);
    const [host, portStr] = hostPort.split(":");
    const port = Number(portStr) || 80;

    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch (_) {}
      if (err) reject(err);
      else resolve(val);
    };

    const sock = net.createConnection({ host, port });
    const timer = setTimeout(() => finish(new Error("CDP eval timeout")), timeoutMs);

    const key = crypto.randomBytes(16).toString("base64");
    const expectedAccept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");

    let handshakeDone = false;
    let buf = Buffer.alloc(0);
    const reqId = 1;

    sock.on("connect", () => {
      const req =
        `GET ${reqPath} HTTP/1.1\r\n` +
        `Host: ${hostPort}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`;
      sock.write(req);
    });

    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshakeDone) {
        const sep = buf.indexOf("\r\n\r\n");
        if (sep === -1) return;
        const header = buf.slice(0, sep).toString("latin1");
        if (!header.includes("101 ") || !header.includes(expectedAccept)) {
          return finish(new Error("WS handshake failed"));
        }
        handshakeDone = true;
        buf = buf.slice(sep + 4);
        const msg = JSON.stringify({
          id: reqId,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true },
        });
        sock.write(encodeWsTextFrame(msg));
      }

      while (buf.length >= 2) {
        const b1 = buf[0];
        const b2 = buf[1];
        const opcode = b1 & 0x0f;
        const isMasked = (b2 & 0x80) !== 0;
        let payloadLen = b2 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buf.length < 4) return;
          payloadLen = buf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buf.length < 10) return;
          payloadLen = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = isMasked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen) return;

        let payload = buf.slice(offset + maskLen, offset + maskLen + payloadLen);
        if (isMasked) {
          const mask = buf.slice(offset, offset + 4);
          const unmasked = Buffer.alloc(payloadLen);
          for (let i = 0; i < payloadLen; i++) {
            unmasked[i] = payload[i] ^ mask[i % 4];
          }
          payload = unmasked;
        }
        buf = buf.slice(offset + maskLen + payloadLen);

        if (opcode === 0x8) return finish(new Error("WS closed"));
        if (opcode === 0x1 || opcode === 0x0) {
          try {
            const parsed = JSON.parse(payload.toString("utf8"));
            if (parsed.id === reqId) {
              return finish(null, parsed.result && parsed.result.result ? parsed.result.result.value : undefined);
            }
          } catch (_) {
            // wait for next frame
          }
        }
      }
    });

    sock.on("error", (err) => finish(err));
    sock.on("close", () => finish(new Error("WS closed before response")));
  });
}

module.exports = {
  fetchTargets,
  evaluateOnTarget,
};
