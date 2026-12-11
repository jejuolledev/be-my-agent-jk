import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createServer } from "./mcp.js";

const PORT = Number(process.env.PORT ?? 8000);
const WEB = process.env.WEB === "1"; // 빌더 안에서는 MCP만, 웹 화면은 WEB=1일 때만
const HOST = process.env.HOST ?? "127.0.0.1"; // 컨테이너에서는 HOST=0.0.0.0
const ROOT = import.meta.dirname;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };
const mcp = toNodeHandler(createMcpHandler(createServer, { onerror: (e) => console.error("mcp error:", e.name) }));

async function file(res, rel) {
  try {
    const body = await readFile(path.join(ROOT, rel));
    res.writeHead(200, {
      "content-type": TYPES[path.extname(rel)] ?? "application/octet-stream",
      "content-security-policy": "default-src 'self'; style-src 'self'; connect-src 'none'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("없는 주소입니다.");
  }
}

http
  .createServer((req, res) => {
    const pathname = URL.canParse(req.url, "http://x") ? new URL(req.url, "http://x").pathname : null;
    if (pathname === null) return res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }).end("주소를 읽지 못했습니다.");
    if (pathname === "/mcp" || (pathname === "/" && (!WEB || req.method !== "GET"))) {
      if (Number(req.headers["content-length"] ?? 0) > 200000) return res.writeHead(413).end();
      return Promise.resolve(mcp(req, res)).catch((e) => {
        console.error("request error:", e.name);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    }
    if (req.method !== "GET") return res.writeHead(405).end();
    if (pathname === "/health") return res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
    if (!WEB) return res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("없는 주소입니다.");
    if (pathname === "/") return file(res, "web/index.html");
    if (/^\/(web|engine)\/[\w-]+\.(js|css|woff2|svg|txt)$/.test(pathname)) return file(res, pathname.slice(1));
    return res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("없는 주소입니다.");
  })
  .listen(PORT, HOST, () => console.log(`http://${HOST}:${PORT} (MCP: /mcp)`));
