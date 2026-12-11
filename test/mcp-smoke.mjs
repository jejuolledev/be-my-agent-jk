// 실행 중인 서버에 MCP로 붙어 도구를 부른다: node test/mcp-smoke.mjs http://127.0.0.1:8791/mcp
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { SAMPLE } from "../engine/sample.js";
const url = process.argv[2] ?? "http://127.0.0.1:8080/mcp";
const c = new Client({ name: "smoke", version: "1" });
await c.connect(new StreamableHTTPClientTransport(new URL(url)));
const { tools } = await c.listTools();
for (const t of tools) console.log(t.name, "설명", t.description.length, "자", Object.keys(t.annotations).length, "annotations");
const base = { roster: SAMPLE.roster, staff: SAMPLE.staff, week_of: SAMPLE.week_of };
const calls = [
  ["find_cover", { ...base, absent_name: "서준", absent_when: "수", now: "수 14:30" }],
  ["confirm_cover", { ...base, absent_name: "서준", absent_when: "수", by: [{ name: "도윤" }], swap: { name: "도윤", when: "토" } }],
  ["check_roster", base],
  ["build_week_roster", { needs: SAMPLE.needs, staff: SAMPLE.staff }],
  ["find_cover", { ...base, absent_name: "없는사람", absent_when: "수" }],
];
for (const [name, args] of calls) {
  const out = new Set();
  const ms = [];
  for (let i = 0; i < 20; i++) {
    const t = performance.now();
    const r = await c.callTool({ name, arguments: args });
    ms.push(performance.now() - t);
    out.add(JSON.stringify(r));
  }
  ms.sort((a, b) => a - b);
  const r = JSON.parse([...out][0]);
  console.log(name, "서로 다른 답", out.size, "| 길이", r.content[0].text.length, "| 중앙", ms[10].toFixed(1), "ms 최대", ms[19].toFixed(1), "ms", r.isError ? "| 오류 안내: " + r.content[0].text : "");
}
await c.close();
