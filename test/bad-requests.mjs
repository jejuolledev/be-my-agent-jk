// 공개 주소에 흔히 오는 잘못된 요청을 보내고 서버가 계속 사는지 본다: node test/bad-requests.mjs 8791
import net from "node:net";
const port = Number(process.argv[2] ?? 8080);
const raw = (text) => new Promise((ok) => {
  const s = net.connect(port, "127.0.0.1", () => s.write(text));
  let out = "";
  s.on("data", (d) => (out += d));
  s.on("error", () => ok("끊김"));
  s.on("close", () => ok(out.split("\r\n")[0] || "끊김"));
  setTimeout(() => s.destroy(), 1500);
});
const get = (p, m = "GET") => `${m} ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`;
const post = (b, h = "") => `POST /mcp HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: ${Buffer.byteLength(b)}\r\n${h}\r\n${b}`;
const cases = {
  "GET //": get("//"), "GET ///x": get("///x"), "GET http://": get("http://"), "GET /%": get("/%"), "GET /%00": get("/web/%00.js"), "GET *": get("*", "OPTIONS"),
  "위 폴더": get("/web/../package.json"), "위 폴더(숨김)": get("/web/%2e%2e/server.js"), "HEAD /": get("/", "HEAD"), "GET /mcp": get("/mcp"), "DELETE /mcp": get("/mcp", "DELETE"),
  "깨진 JSON": post("{"), "빈 글": post(""), "배열": post("[]"), "숫자": post("1"), "없는 방법": post('{"jsonrpc":"2.0","id":1,"method":"nope"}'), "HTTP 아님": "hello\r\n\r\n",
  "긴 글": `POST /mcp HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 999999999\r\n\r\n`,
};
for (const [name, text] of Object.entries(cases)) {
  const r = await raw(text);
  const h = await fetch(`http://127.0.0.1:${port}/health`).then((x) => x.status).catch(() => "죽음");
  console.log(name.padEnd(14), r, "| 그 뒤 상태", h);
}
