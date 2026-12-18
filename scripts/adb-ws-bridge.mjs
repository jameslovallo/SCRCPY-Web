#!/usr/bin/env node
/**
 * Zero-dependency WebSocket-to-TCP bridge for local system ADB.
 * Lets Firefox, Safari, and Chromium talk to 127.0.0.1:5037 without
 * claiming USB interfaces or conflicting with Android Studio / adb.
 *
 * Usage:
 *   node scripts/adb-ws-bridge.mjs
 *
 * Optional env vars:
 *   WS_PORT=8037        WebSocket listen port (binds to 127.0.0.1 only)
 *   ADB_HOST=127.0.0.1  System ADB server host
 *   ADB_PORT=5037       System ADB server port
 *   ALLOWED_ORIGINS     Comma-separated origin allowlist (default: allow all loopback clients)
 */
import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";

const WS_PORT = Number(process.env.WS_PORT || 8037);
const WS_HOST = "127.0.0.1";
const ADB_HOST = process.env.ADB_HOST || "127.0.0.1";
const ADB_PORT = Number(process.env.ADB_PORT || 5037);
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
  : null;

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function createFrameDecoder(onMessage, onPing, onClose) {
  let buf = Buffer.alloc(0);
  let fragOpcode = null;
  let fragChunks = [];

  return (chunk) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);

    while (buf.length >= 2) {
      const byte0 = buf[0];
      const byte1 = buf[1];
      const fin = (byte0 & 0x80) !== 0;
      const opcode = byte0 & 0x0f;
      const masked = (byte1 & 0x80) !== 0;
      let payloadLen = byte1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(Number.MAX_SAFE_INTEGER)) {
          onClose(1009);
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskOffset = offset;
      if (masked) {
        offset += 4;
      }

      if (buf.length < offset + payloadLen) return;

      const payload = Buffer.from(buf.subarray(offset, offset + payloadLen));
      if (masked) {
        const mask = buf.subarray(maskOffset, maskOffset + 4);
        for (let i = 0; i < payload.length; i += 1) {
          payload[i] ^= mask[i & 3];
        }
      }

      buf = buf.subarray(offset + payloadLen);

      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        onClose(code);
        return;
      }
      if (opcode === 0x9) {
        onPing(payload);
        continue;
      }
      if (opcode === 0xa) {
        continue;
      }

      if (opcode === 0x0) {
        if (fragOpcode === null) continue;
        fragChunks.push(payload);
        if (fin) {
          onMessage(Buffer.concat(fragChunks));
          fragOpcode = null;
          fragChunks = [];
        }
      } else if (fin) {
        onMessage(payload);
      } else {
        fragOpcode = opcode;
        fragChunks = [payload];
      }
    }
  };
}

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("ADB WebSocket Bridge is running.\n");
});

server.on("upgrade", (req, wsSocket, head) => {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS && (!origin || !ALLOWED_ORIGINS.includes(origin))) {
    wsSocket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    wsSocket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (!key || typeof key !== "string") {
    wsSocket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    wsSocket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(key + WS_GUID)
    .digest("base64");

  wsSocket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"),
  );

  wsSocket.setNoDelay(true);

  const adbSocket = net.createConnection({ host: ADB_HOST, port: ADB_PORT });
  adbSocket.setNoDelay(true);

  let closed = false;
  const cleanup = (sendCloseFrame = false) => {
    if (closed) return;
    closed = true;
    if (sendCloseFrame && !wsSocket.destroyed) {
      wsSocket.write(encodeFrame(0x8, Buffer.alloc(0)));
    }
    adbSocket.destroy();
    wsSocket.end();
  };

  adbSocket.on("data", (chunk) => {
    if (closed || wsSocket.destroyed) return;
    const canContinue = wsSocket.write(encodeFrame(0x2, chunk));
    if (!canContinue) {
      adbSocket.pause();
      wsSocket.once("drain", () => {
        if (!closed && !adbSocket.destroyed) {
          adbSocket.resume();
        }
      });
    }
  });

  adbSocket.on("end", () => cleanup(true));
  adbSocket.on("close", () => cleanup(false));
  adbSocket.on("error", () => cleanup(true));

  const decode = createFrameDecoder(
    (payload) => {
      if (closed || adbSocket.destroyed) return;
      const canContinue = adbSocket.write(payload);
      if (!canContinue) {
        wsSocket.pause();
        adbSocket.once("drain", () => {
          if (!closed && !wsSocket.destroyed) {
            wsSocket.resume();
          }
        });
      }
    },
    (pingPayload) => {
      if (!closed && !wsSocket.destroyed) {
        wsSocket.write(encodeFrame(0xa, pingPayload));
      }
    },
    () => cleanup(true),
  );

  if (head && head.length > 0) {
    decode(head);
  }

  wsSocket.on("data", decode);
  wsSocket.on("end", () => cleanup(false));
  wsSocket.on("close", () => cleanup(false));
  wsSocket.on("error", () => cleanup(false));
});

server.listen(WS_PORT, WS_HOST, () => {
  console.log(
    `ADB WebSocket Bridge listening on ws://${WS_HOST}:${WS_PORT} -> ${ADB_HOST}:${ADB_PORT}`,
  );
  console.log("Make sure system adb is running (e.g. `adb start-server`).");
});
