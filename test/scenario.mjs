// 기획서에 적은 테스트 시나리오를 그대로 부른다: node test/scenario.mjs http://127.0.0.1:8791/mcp
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { SAMPLE } from "../engine/sample.js";
const c = new Client({ name: "scenario", version: "1" });
await c.connect(new StreamableHTTPClientTransport(new URL(process.argv[2] ?? "http://127.0.0.1:8080/mcp")));
const base = { roster: SAMPLE.roster, staff: SAMPLE.staff, week_of: SAMPLE.week_of };
const call = async (title, name, args) => {
  const r = await c.callTool({ name, arguments: args });
  console.log(`\n===== ${title} (${name})\n${r.content[0].text}`);
};
const gone = { ...base, absent_name: "서준", absent_when: "수", now: "수 14:30" };
await call("1. 서준이 못 나온다", "find_cover", gone);
await call("2. 하린이 어렵다고 했다", "find_cover", { ...gone, declined: ["하린"] });
await call("3. 도윤이 토요일과 맞바꾸자고 했다", "confirm_cover", { ...base, absent_name: "서준", absent_when: "수", by: [{ name: "도윤" }], swap: { name: "도윤", when: "토" } });
await call("4. 화요일 아침에 지민이 빠진다", "find_cover", { ...base, absent_name: "지민", absent_when: "화" });
await call("5. 토요일 저녁에 유나가 빠진다", "find_cover", { ...base, absent_name: "유나", absent_when: "토" });
await call("6. 하루 평균 여섯 명이 일하는 가게라면", "find_cover", { ...gone, daily_average: 6 });
await call("7. 다음 주 근무표 점검", "check_roster", base);
await call("8. 다음 주 근무표 짜기", "build_week_roster", { needs: SAMPLE.needs, staff: SAMPLE.staff, week_of: "2026-12-14" });
await c.close();
