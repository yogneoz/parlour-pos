#!/usr/bin/env node
// Small HTTPS front door for the shop LAN. No dependencies.
// Terminates HTTPS with your own certificate and forwards to the local Next.js server.
//
// Usage:
//   node scripts/https-proxy.mjs --cert certs/parlour.crt --key certs/parlour.key
// Options:
//   --port 3443            HTTPS port to listen on (default 3443)
//   --host 0.0.0.0         interface to listen on (default 0.0.0.0)
//   --target http://127.0.0.1:3000   local app address (default 127.0.0.1:3000)
// Environment variables HTTPS_CERT, HTTPS_KEY, HTTPS_PORT, HTTPS_HOST, HTTPS_TARGET work too.

import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";

function readArg(name, fallback) {
  const args = process.argv.slice(2);
  const idx = args.indexOf(name);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  return fallback;
}

function usage(message) {
  if (message) console.error(message);
  console.error(
    "Usage: node scripts/https-proxy.mjs --cert <cert.pem> --key <key.pem> [--port 3443] [--host 0.0.0.0] [--target http://127.0.0.1:3000]",
  );
  process.exit(1);
}

const certPath = readArg("--cert", process.env.HTTPS_CERT || "");
const keyPath = readArg("--key", process.env.HTTPS_KEY || "");
const port = Number(readArg("--port", process.env.HTTPS_PORT || "3443"));
const host = readArg("--host", process.env.HTTPS_HOST || "0.0.0.0");
const targetRaw = readArg("--target", process.env.HTTPS_TARGET || "http://127.0.0.1:3000");

if (!certPath || !keyPath) usage("Certificate and key files are required.");
if (!Number.isInteger(port) || port < 1 || port > 65535) usage("Port must be 1 to 65535.");

let target;
try {
  target = new URL(targetRaw);
} catch {
  usage(`Invalid target URL: ${targetRaw}`);
}
if (target.protocol !== "http:") usage("Target must be a plain http:// local address.");
const targetPort = Number(target.port || 80);
const targetHost = target.hostname;

let cert;
let key;
try {
  cert = fs.readFileSync(certPath);
  key = fs.readFileSync(keyPath);
} catch (err) {
  console.error(`Could not read certificate or key: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}

function forwardedHeaders(req) {
  const headers = { ...req.headers };
  const remote = req.socket.remoteAddress || "";
  headers["x-forwarded-proto"] = "https";
  headers["x-forwarded-for"] = headers["x-forwarded-for"]
    ? `${headers["x-forwarded-for"]}, ${remote}`
    : remote;
  if (req.headers.host) headers["x-forwarded-host"] = req.headers.host;
  return headers;
}

const server = https.createServer({ cert, key }, (req, res) => {
  const proxyReq = http.request(
    {
      hostname: targetHost,
      port: targetPort,
      method: req.method,
      path: req.url || "/",
      headers: forwardedHeaders(req),
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end(`The app server at ${targetRaw} is not reachable. Start it first.\n(${err.message})\n`);
    } else {
      res.destroy();
    }
  });
  req.on("aborted", () => proxyReq.destroy());
  req.pipe(proxyReq);
});

// Forward WebSocket upgrades (Next.js dev live reload) when present.
server.on("upgrade", (req, socket, head) => {
  const upstream = net.connect(targetPort, targetHost, () => {
    const headers = forwardedHeaders(req);
    const lines = [`${req.method || "GET"} ${req.url || "/"} HTTP/1.1`];
    for (const [name, value] of Object.entries(headers)) {
      if (Array.isArray(value)) {
        for (const v of value) lines.push(`${name}: ${v}`);
      } else if (value !== undefined) {
        lines.push(`${name}: ${value}`);
      }
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.on("error", (err) => {
  console.error(`HTTPS proxy could not start: ${err.message}`);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`HTTPS proxy is running.`);
  console.log(`  Open:   https://<shop-pc-ip>:${port}`);
  console.log(`  Forwards to: ${targetRaw}`);
  console.log("  Keep this window open while the shop uses the app. Press Ctrl+C to stop.");
});
