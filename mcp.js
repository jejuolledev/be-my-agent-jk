import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { ko } from "zod/v4/locales";
import { InputError, checkRoster, confirmCover, coverPlans, makeRoster } from "./engine/index.js";

z.config(ko()); // 값이 틀렸을 때 안내가 한국어로 나간다
const LIMIT = 24000; // PlayMCP는 응답이 24,000자를 넘으면 오류로 본다
const person = z.object({
  name: z.string().max(20).describe("직원 이름. 근무표에 쓴 이름과 같게"),
  can: z.string().max(300).optional().describe("일할 수 있는 시간. 예: '월-금 17:00-23:00, 토 종일'. 모르면 비움"),
  cannot: z.string().max(300).optional().describe("안 되는 시간. 예: '수 18:00-20:00'"),
  contract_hours: z.number().optional().describe("한 주 계약 근로시간"),
  wage: z.number().optional().describe("시급(원)"),
  minor: z.boolean().optional().describe("18세 미만이면 true"),
  skills: z.array(z.string().max(20)).max(10).optional().describe("맡을 수 있는 자리. 예: ['마감']"),
});
const common = {
  week_of: z.string().optional().describe("그 주 월요일 날짜(YYYY-MM-DD). 넣으면 날짜, 공휴일, 그 해 최저임금이 반영된다"),
  daily_average: z.number().optional().describe("하루에 일하는 직원 수의 한 달 평균(일한 사람을 날마다 더해 문 연 날로 나눈 값). 직원 명단이 몇 명인지가 아니다. 사용자가 이 평균을 말했을 때만 넣고, 모르면 비운다. 비우면 근무표에서 센다. 5 이상이면 가산수당이 붙는다"),
};
const roster = z.string().max(6000).describe("이번 주 근무표. 한 줄에 한 근무, 24시간제: '월 09:00-14:00 지민', 특별한 자리는 '금 18:00-23:00 서준 [마감]'. 사용자가 붙여 넣은 글을 이 모양으로 옮긴다");
const absent = {
  absent_name: z.string().max(20).describe("못 나오는 사람 이름"),
  absent_when: z.string().max(40).describe("못 나오는 근무. '수' 또는 하루 두 번 근무면 '수 18:00'"),
};
const hints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function run(fn) {
  return (args) => {
    try {
      const r = fn(args);
      if (r.text.length > LIMIT) return { isError: true, content: [{ type: "text", text: "결과가 너무 깁니다. 근무표를 반으로 나눠 다시 불러 주세요." }] };
      return { content: [{ type: "text", text: r.text }], structuredContent: r.data };
    } catch (e) {
      if (e instanceof InputError) return { isError: true, content: [{ type: "text", text: e.message }] };
      console.error("tool error:", e.name); // 이름·근무표가 기록에 남지 않게 종류만 적는다
      return { isError: true, content: [{ type: "text", text: "계산하지 못했습니다. 근무표 줄 모양을 확인하고 다시 불러 주세요." }] };
    }
  };
}

export function createServer() {
  const server = new McpServer(
    { name: "shift-cover", title: "사장님, 저 오늘 못 가요", version: "0.1.0" },
    {
      instructions:
        "작은 가게 사장을 돕는 근무표 도구입니다. 누가 못 나온다고 하면 find_cover로 대신할 사람과 보낼 카톡 글을 찾고, 답을 받으면 confirm_cover로 근무표를 고칩니다. 도구는 카톡을 보내지 않으며 근무표를 저장하지 않습니다. 앞 도구가 돌려준 근무표 글을 다음 도구에 그대로 넣으세요. 근무표에 없는 사람이나 시간은 지어내지 말고, 답에 「확인해 주세요」가 있으면 사용자에게 물어보세요.",
    },
  );
  server.registerTool(
    "find_cover",
    {
      title: "못 나온 자리 메울 사람 찾기",
      description:
        "알바나 직원이 갑자기 못 나올 때 그 시간을 메울 방법을 찾는다. 한 사람이 통째로 맡기, 두 사람이 나눠 맡기, 다른 근무와 맞바꾸기를 모두 따져 물어볼 순서, 더 드릴 급여, 보낼 카톡 글, 안 되는 사람의 까닭을 돌려준다. 누가 어렵다고 답하면 declined에 넣고 다시 부른다. 근무표가 있어야 하며, 새로 짤 때는 build_week_roster를 쓴다.\nFind who can cover a shift when a worker calls out: one person, a split, or a swap. Returns ranked options with reasons, extra pay, and a ready-to-send message. Sends nothing.",
      inputSchema: z.object({ ...absent, roster, staff: z.array(person).max(40).default([]).describe("직원 정보. 근무표에 나온 직원을 모두 넣고, 모르는 칸은 비운다"), declined: z.array(z.string()).max(40).default([]).describe("이미 어렵다고 답한 사람"), now: z.string().max(20).optional().describe("지금 요일과 시각. 예: '수 14:30'. 넣으면 몇 시까지 답을 기다릴지 정한다"), ...common }),
      annotations: { title: "못 나온 자리 메울 사람 찾기", ...hints },
    },
    run(coverPlans),
  );
  server.registerTool(
    "confirm_cover",
    {
      title: "근무표 고치기",
      description:
        "대신 나오겠다는 답을 받은 뒤 근무표를 고친다. 고친 근무표 전체, 바뀐 칸, 단톡방에 올릴 글을 돌려준다. 맡을 수 없는 사람이면 고치지 않고 까닭을 알려 준다. 사용자가 답을 받았다고 말했을 때만 부른다.\nUpdate the roster after someone agreed to cover. Returns the full new roster, changed cells, and a group notice. Refuses assignments that break a rule.",
      inputSchema: z.object({
        ...absent,
        roster,
        by: z.array(z.object({ name: z.string().max(20), from: z.string().optional().describe("나눠 맡을 때 시작 시각"), to: z.string().optional().describe("나눠 맡을 때 끝 시각") })).max(4).describe("대신 나오는 사람. 통째로 맡으면 이름만"),
        swap: z.object({ name: z.string().max(20).describe("바꿔 주는 사람"), when: z.string().max(40).describe("못 나오는 사람이 대신할 근무. 예: '토 10:00'") }).optional().describe("맞바꿀 때만"),
        staff: z.array(person).max(40).default([]).describe("find_cover에 넣은 직원 정보 그대로"),
        ...common,
      }),
      annotations: { title: "근무표 고치기", ...hints },
    },
    run(confirmCover),
  );
  server.registerTool(
    "check_roster",
    {
      title: "근무표 점검",
      description:
        "한 주 근무표에서 겹친 근무, 빈자리, 안 된다고 한 시간, 쉬는 시간, 18세 미만 근무 시간, 주 52시간, 최저임금을 살펴 고쳐야 할 것과 알아둘 것을 나눠 알려 준다. 법 조문 번호를 함께 적는다.\nCheck a weekly roster for overlaps, gaps, breaks, limits for workers under 18, weekly hour caps and minimum wage under Korean labor law.",
      inputSchema: z.object({ roster, staff: z.array(person).max(40).default([]).describe("직원 정보. 근무표에 나온 직원을 모두 넣고, 모르는 칸은 비운다"), ...common }),
      annotations: { title: "근무표 점검", ...hints },
    },
    run(checkRoster),
  );
  server.registerTool(
    "build_week_roster",
    {
      title: "한 주 근무표 새로 짜기",
      description:
        "필요한 자리와 직원별 가능 시간, 계약 시간을 받아 한 주 근무표를 짠다. 채우지 못한 자리는 사람마다 왜 안 되는지 알려 준다. 같은 것을 넣으면 늘 같은 표가 나온다.\nBuild a weekly roster from needed slots and staff availability, close to each person's contract hours. Explains every unfilled slot.",
      inputSchema: z.object({ needs: z.string().max(3000).describe("필요한 자리. 한 줄에 하나: '월-금 09:00-14:00 2명', '토일 18:00-23:00 1명 [마감]'"), staff: z.array(person).max(40), ...common }),
      annotations: { title: "한 주 근무표 새로 짜기", ...hints },
    },
    run(makeRoster),
  );
  return server;
}
