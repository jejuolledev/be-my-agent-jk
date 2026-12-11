import test from "node:test";
import assert from "node:assert/strict";
import { SAMPLE } from "../engine/sample.js";
import { checkRoster, confirmCover, coverPlans, formatRoster, makeRoster, parseRoster } from "../engine/index.js";
import { parseRange, parseWindows, rangeText } from "../engine/time.js";
import { parseNeeds } from "../engine/roster.js";
import { breakMinutes, headcount, weekPay } from "../engine/rules.js";

// 씨앗이 같으면 늘 같은 수를 내는 작은 난수
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const D = "월화수목금토일";
const hh = (h) => `${String(Math.floor(h)).padStart(2, "0")}:${h % 1 ? "30" : "00"}`;

function scene(seed) {
  const r = rng(seed);
  const names = ["가온", "나래", "다솜", "라온", "마루", "바다", "사랑"].slice(0, 3 + Math.floor(r() * 5));
  const staff = names.map((name) => {
    const can = [...D].filter(() => r() < 0.75).map((d) => { const s = 7 + Math.floor(r() * 8); return `${d} ${hh(s)}-${hh(s + 5 + Math.floor(r() * 7))}`; });
    return { name, can: can.length ? can.join(", ") : "월 종일", contract_hours: 8 + Math.floor(r() * 30), wage: 10320 + Math.floor(r() * 20) * 100, minor: r() < 0.2, skills: r() < 0.5 ? ["마감"] : [] };
  });
  const needs = [...D].flatMap((d) => [`${d} 09:00-14:00 1명`, `${d} 14:00-18:00 ${1 + Math.floor(r() * 2)}명`, `${d} 18:00-23:00 1명${r() < 0.5 ? " [마감]" : ""}`]).join("\n");
  return { staff, needs, daily_average: r() < 0.5 ? 6 : 3, week_of: "2026-12-07" };
}

// 엔진 코드를 쓰지 않고 다시 따지는 검사기: 30분 칸으로 펼쳐 센다
function audit(roster, sc) {
  const bad = [];
  const cells = {};
  for (const line of roster.split("\n")) {
    const m = line.match(/^(.) (\d\d):(\d\d)-(\d\d):(\d\d) (.+?)(?: \[(.+)\])?$/);
    const d = D.indexOf(m[1]);
    const s = d * 48 + m[2] * 2 + m[3] / 30;
    let e = d * 48 + m[4] * 2 + m[5] / 30;
    if (e <= s) e += 48;
    for (const n of m[6].split(", ")) {
      if (n === "빈자리") continue;
      const p = sc.staff.find((x) => x.name === n);
      if (m[7] && !p.skills.includes(m[7])) bad.push(`${n} 자리 ${line}`);
      const wins = (p.can === "월 종일" ? ["월 00:00-24:00"] : p.can.split(", ")).map((w) => { const k = w.match(/^(.) (\d+):(\d+)-(\d+):(\d+)/); const a = D.indexOf(k[1]) * 48; return [a + k[2] * 2 + k[3] / 30, a + k[4] * 2 + k[5] / 30]; });
      cells[n] ??= new Set();
      for (let c = s; c < e; c++) {
        if (cells[n].has(c)) bad.push(`${n} 겹침 ${line}`);
        cells[n].add(c);
        if (!wins.some(([a, b]) => a <= c && c < b)) bad.push(`${n} 안 되는 시간 ${line}`);
        if (p.minor && (c % 48 >= 44 || c % 48 < 12)) bad.push(`${n} 연소자 밤 ${line}`);
      }
    }
  }
  for (const [n, set] of Object.entries(cells)) {
    const p = sc.staff.find((x) => x.name === n);
    let week = 0;
    for (let d = 0; d < 7; d++) {
      let day = 0, run = 0;
      for (let c = d * 48; c <= d * 48 + 48; c++) {
        if (set.has(c) && c < d * 48 + 48) run++;
        else { day += run * 30 - (run >= 17 ? 60 : run >= 8 ? 30 : 0); run = 0; }
      }
      if (p.minor && day > 420) bad.push(`${n} 연소자 하루 ${day}`);
      week += day;
    }
    if (p.minor && week > 2100) bad.push(`${n} 연소자 주 ${week}`);
    if (sc.daily_average >= 5 && week > 3120) bad.push(`${n} 주 52시간 ${week}`);
    if (sc.daily_average >= 5 && p.contract_hours < 40 && week > p.contract_hours * 60 + 720) bad.push(`${n} 단시간 초과 ${week}`);
  }
  return bad;
}
const manHours = (roster) => parseRoster(roster).shifts.reduce((a, s) => a + s.end - s.start, 0);

test("여러 가게를 만들어 짠 근무표와 대신 나올 방법이 모두 규칙을 지킨다", () => {
  let plans = 0;
  const kinds = {};
  for (let seed = 1; seed <= 150; seed++) {
    const sc = scene(seed);
    const { data } = makeRoster(sc);
    assert.deepEqual(audit(data.roster, sc), [], `seed ${seed}`);
    const { shifts } = parseRoster(data.roster);
    for (const s of shifts.filter((x, i) => x.name && i % 4 === seed % 4)) {
      const when = `${D[Math.floor(s.start / 1440)]} ${hh((s.start % 1440) / 60)}`;
      const base = { ...sc, roster: data.roster, absent_name: s.name, absent_when: when };
      const r = coverPlans(base);
      for (const p of r.data.plans) {
        plans++;
        kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
        const done = confirmCover({ ...base, by: p.parts.map(({ name, from, to }) => ({ name, from, to })), swap: p.swap ? { name: p.swap.name, when: p.swap.when } : undefined });
        assert.equal(done.data.ok, true, `seed ${seed} ${when} ${JSON.stringify(p.parts)} ${done.text}`);
        assert.deepEqual(audit(done.data.roster, sc), [], `seed ${seed} ${when}`);
        assert.equal(manHours(done.data.roster), manHours(data.roster), "사람 수 × 시간이 그대로여야 한다");
      }
    }
  }
  console.log(`확인한 방법 ${plans}개`, kinds);
  assert.ok(kinds["통째로"] && kinds["나눠서"] && kinds["맞바꿔서"]);
});

test("빈자리로 남긴 곳은 정말 아무도 맡을 수 없거나, 맡기면 시간이 넘치는 곳이다", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const sc = scene(seed);
    const { data } = makeRoster(sc);
    for (const e of data.empty) {
      for (const p of sc.staff) {
        const why = e.why.find((x) => x.name === p.name);
        assert.ok(why, `seed ${seed} ${e.when}: ${p.name}이 맡을 수 있는데 비워 두었다`);
      }
    }
  }
});

test("같은 것을 넣으면 같은 글이 나온다", () => {
  const a = { ...SAMPLE, absent_name: "서준", absent_when: "수", now: "수 14:30" };
  assert.equal(coverPlans(a).text, coverPlans(structuredClone(a)).text);
  assert.equal(makeRoster(SAMPLE).text, makeRoster(structuredClone(SAMPLE)).text);
});

test("근무표 글을 여러 모양으로 읽고, 쓴 글을 다시 읽으면 그대로다", () => {
  const { shifts } = parseRoster("월요일 9시-14시 지민\n- 화(12/8) 9:00~14:00 : 지민, 하린\n평일 18-23 서준 [마감]\n토일 22:00-02:00 유나님\n메모: 우유 주문");
  assert.equal(shifts.length, 1 + 2 + 5 + 2);
  assert.equal(formatRoster(parseRoster(formatRoster(shifts)).shifts), formatRoster(shifts));
  assert.deepEqual(parseRange("22:00-02:00").end, 1560);
  assert.equal(parseWindows(""), null);
});

test("쉬는 시간과 급여를 손으로 센 값과 같게 낸다", () => {
  assert.deepEqual([210, 240, 480, 510, 540].map(breakMinutes), [0, 30, 30, 60, 60]);
  const p = { name: "a", wage: 12000, contract: 9, base: 9 };
  // 18:00~23:00 두 번: 4.5시간 × 2 = 9시간, 밤 1시간씩 2시간
  const s = [{ name: "a", start: 1080, end: 1380 }, { name: "a", start: 2520, end: 2820 }];
  assert.equal(weekPay(p, s, { fivePlus: false, minWage: 10320 }).total, 108000);
  assert.equal(weekPay(p, s, { fivePlus: true, minWage: 10320 }).total, 120000);
  // 한 번 더 하면 4.5시간 초과: 13.5시간분 + (4.5 + 3)시간의 절반
  assert.equal(weekPay(p, [...s, { name: "a", start: 3960, end: 4260 }], { fivePlus: true, minWage: 10320 }).total, 207000);
});

test("잘못된 입력은 고칠 방법을 알려 준다", () => {
  assert.throws(() => coverPlans({ ...SAMPLE, absent_name: "없음", absent_when: "수" }), /근무표에 있는 이름/);
  assert.throws(() => coverPlans({ ...SAMPLE, absent_name: "서준", absent_when: "화" }), /서준 님 근무:/);
  assert.throws(() => checkRoster({ roster: "안녕하세요" }), /한 줄에 한 근무/);
  const no = confirmCover({ ...SAMPLE, absent_name: "서준", absent_when: "수", by: [{ name: "시우" }] });
  assert.equal(no.data.ok, false);
  assert.match(no.text, /18세 미만/);
});

test("어렵다고 답한 사람은 다시 나오지 않는다", () => {
  const r = coverPlans({ ...SAMPLE, absent_name: "서준", absent_when: "수", declined: ["하린"] });
  assert.ok(r.data.plans.every((p) => p.parts.every((x) => x.name !== "하린")));
});

/* 독립 검수에서 나온 이상한 입력 */
const gone = { ...SAMPLE, absent_name: "서준", absent_when: "수" };
const first = (r) => r.data.plans[0];
const range = (t) => { const r = parseRange(t); return r && [r.start / 60, r.end / 60]; };

test("5명 이상인지는 명단이 아니라 날마다 일한 사람으로 센다", () => {
  const c = headcount(parseRoster(SAMPLE.roster).shifts);
  assert.deepEqual([c.average.toFixed(2), c.five, c.fivePlus], ["2.86", 0, false]);
  assert.equal(first(coverPlans(gone)).pay_change, 47250);
  assert.match(coverPlans(gone).text, /5명 미만 가게/);
  assert.equal(first(coverPlans({ ...gone, daily_average: 6 })).pay_change, 73500); // 4.5시간 + 초과 4.5시간의 절반 + 밤 1시간의 절반
  assert.equal(coverPlans({ ...gone, daily_average: 4.9 }).data.shop.five_or_more, false);
  // 5명인 날이 문 연 날의 절반을 넘으면 평균이 5명이 안 돼도 5명 이상이다(시행령 제7조의2제2항제1호)
  const five = "가온, 나래, 다솜, 라온, 마루";
  const big = parseRoster(`월화수목 09:00-14:00 ${five}\n금토일 09:00-14:00 가온`).shifts;
  assert.ok(headcount(big).average < 5 && headcount(big).fivePlus);
  assert.equal(headcount(parseRoster(`월화수 09:00-14:00 ${five}\n목금토 09:00-14:00 가온`).shifts).fivePlus, false); // 딱 절반이면 아니다
});

test("오전과 오후를 읽고, 알 수 없으면 되묻는다", () => {
  assert.deepEqual(range("오후 6시-11시"), [18, 23]);
  assert.deepEqual(range("오후 6시 30분~밤 11시"), [18.5, 23]);
  assert.deepEqual(range("저녁 6시부터 12시까지"), [18, 24]);
  assert.deepEqual(range("오전 9시-2시"), [9, 14]);
  assert.deepEqual(range("밤 10시-새벽 2시"), [22, 26]);
  assert.deepEqual(range("밤 10시-6시"), [22, 30]);
  assert.deepEqual(range("낮 12시-5시"), [12, 17]);
  assert.deepEqual(range("정오-자정"), [12, 24]);
  assert.deepEqual(range("10시반-3시"), [10.5, 15]);
  assert.deepEqual(range("22-02"), [22, 26]);
  assert.deepEqual(range("18-1"), [18, 25]);
  for (const t of ["2시-6시", "09:00-09:00", "오전 14시-18시", "25:00-27:00"]) assert.equal(range(t), null, t);
  const r = checkRoster({ roster: "월 2시-6시 지민\n화 10시반-3시 지민\n수 오후 6시-11시 지민" });
  assert.match(r.text, /읽지 못해 빼고 계산한 줄: 「월 2시-6시 지민」/);
  assert.match(r.text, /「10시반-3시」→ 10:30-15:00/);
  assert.match(formatRoster(r.shifts), /수 18:00-23:00 지민/);
  assert.equal(coverPlans({ ...gone, absent_when: "수요일 오후 6시" }).data.absent.when, "수 18:00-23:00");
});

test("메모를 사람 이름으로 보지 않는다", () => {
  const who = (text, staff) => { const p = parseRoster(text, staff); return [[...new Set(p.shifts.map((s) => s.name))].sort(), p.memos.flatMap((m) => m.words)]; };
  const staff = SAMPLE.staff.map((p) => p.name);
  assert.deepEqual(who("목 09:00-14:00 지민 (교육)", staff), [["지민"], ["(교육)"]]);
  assert.deepEqual(who("수 18:00-23:00 서준 늦을 수도", staff), [["서준"], ["늦을", "수도"]]);
  assert.deepEqual(who("월 09:00-14:00 지민\n수 18:00-23:00 지민 늦을 수도"), [["지민"], ["늦을", "수도"]]);
  assert.deepEqual(who("월 09:00-14:00 하린이, 도윤 님", staff), [["도윤", "하린"], []]);
  assert.deepEqual(who("월 지민 09:00-14:00\n12/8(화) 09:00-14:00 지민 하린", staff), [["지민", "하린"], []]);
  assert.equal(parseRoster("금 18:00-23:00 서준 마감", staff).shifts[0].skill, "마감");
  assert.deepEqual(parseRoster("월 09:00-14:00 지민\n화 09:00-14:00 지민 휴무", staff).unread, ["화 09:00-14:00 지민 휴무"]);
  const r = coverPlans({ ...gone, roster: `${SAMPLE.roster}\n목 09:00-14:00 지민 (교육)\n일 09:00-12:00 민서` });
  assert.ok(!JSON.stringify(r.data.plans).match(/교육|민서/));
  assert.match(r.text, /직원 정보에 없는 이름: 민서/);
});

test("부르는 말이 달라도 같은 사람으로 본다", () => {
  for (const x of ["하린이", "하린 님", "하린이가", "김하린", " 하린씨 "]) {
    const r = coverPlans({ ...gone, absent_name: "서준이", declined: [x] });
    assert.ok(r.data.plans.every((p) => p.parts.every((y) => y.name !== "하린")), x);
  }
  assert.throws(() => coverPlans({ ...gone, declined: ["민호"] }), /「민호」 님을 찾지 못했습니다/);
  assert.equal(confirmCover({ ...gone, by: [{ name: "도윤이" }], swap: { name: "도윤 님", when: "토요일" } }).data.ok, true);
  assert.throws(() => confirmCover({ ...gone, by: [{ name: "서준" }] }), /못 나오는 분/);
  assert.throws(() => confirmCover({ ...gone, by: [{ name: "도윤" }], swap: { name: "유나", when: "토" } }), /대신 나오는 분의 다른 근무/);
});

test("답을 기다릴 시각은 지금보다 뒤이고 근무 시작보다 앞이다", () => {
  const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  for (let now = 8 * 60; now < 18 * 60; now += 5) {
    const r = coverPlans({ ...gone, now: `수 ${String(Math.floor(now / 60)).padStart(2, "0")}:${String(now % 60).padStart(2, "0")}` });
    for (const p of r.data.plans) if (p.ask_until) assert.ok(m(p.ask_until) > now && m(p.ask_until) < 1080, `${now} ${p.ask_until}`);
    assert.equal(r.data.ask_all_at_once, !r.data.plans[0].ask_until);
  }
  const rush = coverPlans({ ...gone, now: "수 17:55" });
  assert.match(rush.text, /한꺼번에 물어보고/);
  assert.doesNotMatch(rush.text, /까지 답이 없으면/);
  const late = coverPlans({ ...gone, now: "수 18:40" });
  assert.equal(late.data.absent.when, "수 19:00-23:00");
  assert.ok(late.data.plans.every((p) => p.parts[0].from >= "19:00"));
  assert.throws(() => coverPlans({ ...gone, now: "수 22:30" }), /한 시간도 남지/);
  assert.throws(() => coverPlans({ ...gone, now: "금 10:00" }), /앞에 있습니다/);
  for (const now of ["수 25:00", "14:30", "수 곧"]) assert.throws(() => coverPlans({ ...gone, now }), /「수 14:30」처럼/, now);
});

test("카톡 글의 시간과 금액이 시급과 맞는다", () => {
  const r = coverPlans({ roster: "월 14:00-17:00 지민\n월 17:00-20:00 하린", staff: [{ name: "지민", can: "월 종일", wage: 10320, contract_hours: 10 }, { name: "하린" }], absent_name: "하린", absent_when: "월", week_of: "2026-12-07" });
  assert.equal(first(r).pay_change, 25800);
  assert.match(first(r).messages[0].text, /쉬는 시간을 빼면 2시간 30분 근무이고, 급여는 25,800원쯤/);
  for (let seed = 1; seed <= 60; seed++) {
    const sc = { ...scene(seed), daily_average: 3 };
    const { data } = makeRoster(sc);
    const s = parseRoster(data.roster).shifts.find((x) => x.name);
    for (const p of coverPlans({ ...sc, roster: data.roster, absent_name: s.name, absent_when: `${D[Math.floor(s.start / 1440)]} ${hh((s.start % 1440) / 60)}` }).data.plans) {
      for (const g of p.kind === "맞바꿔서" ? [] : p.messages) {
        const t = g.text.match(/(?:(\d+)시간)?\s?(?:(\d+)분)? 근무이고, 급여는 ([\d,]+)원/);
        assert.equal(Number(t[3].replace(/,/g, "")), Math.round(((Number(t[1] ?? 0) * 60 + Number(t[2] ?? 0)) * sc.staff.find((x) => x.name === g.to).wage) / 60), g.text);
      }
    }
  }
});

test("공휴일과 해가 바뀌는 주를 날짜대로 계산한다", () => {
  const xmas = { roster: "금 10:00-15:00 서준\n목 10:00-15:00 하린", staff: [{ name: "서준", contract_hours: 40 }, { name: "하린", can: "매일 종일", contract_hours: 40, wage: 12000 }], absent_name: "서준", absent_when: "금", week_of: "2026-12-21" };
  assert.equal(first(coverPlans(xmas)).pay_change, 54000); // 4.5시간
  assert.match(coverPlans(xmas).text, /공휴일\(기독탄신일\)이지만 5명 미만/);
  assert.equal(first(coverPlans({ ...xmas, daily_average: 5 })).pay_change, 81000); // 절반을 더한다
  assert.match(coverPlans({ ...xmas, daily_average: 5 }).text, /휴일 가산 50%를 넣었습니다/);
  const kid = { ...xmas, daily_average: 5, staff: [xmas.staff[0], { ...xmas.staff[1], minor: true }] };
  assert.equal(coverPlans(kid).data.plans.length, 0);
  const year = { roster: "목 10:00-13:00 지민\n금 10:00-13:00 지민", staff: [{ name: "지민", wage: 10320 }], week_of: "2026-12-28" };
  assert.match(checkRoster(year).text, /2027년 최저임금 10,700원보다 적습니다/);
  const low = { ...gone, staff: gone.staff.map((p) => (p.name === "하린" ? { ...p, wage: 9000 } : p)) };
  assert.equal(first(coverPlans(low)).pay_change, 46440);
  assert.match(coverPlans(low).text, /시급 9,000원은 최저임금보다 적어/);
  for (const week_of of ["2025-12-01", "2028-02-07"]) assert.throws(() => checkRoster({ ...SAMPLE, week_of }), /2026년과 2027년/);
  for (const week_of of ["2026-13-01", "2026-02-30", "12월 7일"]) assert.throws(() => checkRoster({ ...SAMPLE, week_of }), /week_of/);
});

test("밤새 일하는 근무와 긴 근무를 알려 준다", () => {
  const p = { name: "a", wage: 10000, contract: 40, base: 40 };
  assert.equal(weekPay(p, [{ name: "a", start: 1320, end: 1800 }], { fivePlus: true, minWage: 10320 }).total, 116100); // 7.5시간 × 10,320원의 1.5배
  const r = checkRoster({ roster: "월 07:00-12:00 지민\n일 23:00-08:00 지민\n수 08:00-22:30 하린\n금 22:00-03:00 도윤", staff: [{ name: "지민" }, { name: "하린" }, { name: "도윤", can: "금 종일" }] });
  assert.match(r.text, /다음 주에도 같은 표를 쓰면/);
  assert.match(r.text, /13시간 30분 일합니다/);
  assert.equal(r.data.fix.length, 0);
});

/* 근무표 글을 여러 모양으로 붙여 넣었을 때: 맞게 읽거나, 읽지 못했다고 되묻는다 */
const NAMES = SAMPLE.staff.map((p) => p.name);
const readAs = (text, staff = NAMES) => {
  const r = parseRoster(`일 01:00-02:00 확인용\n${text}`, [...staff, ...(staff.length ? ["확인용"] : [])]);
  return { got: formatRoster(r.shifts.filter((s) => s.name !== "확인용")), unread: r.unread.join("\n") };
};
const TWO = "월 09:00-14:00 지민\n월 18:00-23:00 서준";
const ONE = "월 09:00-14:00 지민";

test("한 줄에 시간·사람·요일이 여럿이면 짝을 맞춰 읽는다", () => {
  for (const t of ["월 9-14 지민, 18-23 서준", "월: 지민 9-14 / 서준 18-23", "월 지민(9-14), 서준(18-23)", "월 9-14 지민 18-23 서준", "월 지민 9-14 서준 18-23", "월 9-14 지민 | 18-23 서준", "월 오전 9시~오후 2시 지민 오후 6시~11시 서준", "월 9시부터 14시까지 지민, 18시부터 23시까지 서준", "월요일\n9-14 지민\n18-23 서준", "12/7(월)\n- 지민 9-14\n- 서준 18-23"]) {
    for (const staff of [NAMES, []]) assert.deepEqual(readAs(t, staff), { got: TWO, unread: "" }, t);
  }
  assert.equal(readAs("월 9-14 지민 / 화 18-23 서준").got, "월 09:00-14:00 지민\n화 18:00-23:00 서준");
  assert.equal(readAs("12/7(월) 9-14 지민, 12/8(화) 18-23 서준").got, "월 09:00-14:00 지민\n화 18:00-23:00 서준");
  assert.equal(readAs("지민: 월 9-14, 수 18-23").got, "월 09:00-14:00 지민\n수 18:00-23:00 지민");
  assert.equal(readAs("월 9-14 지민, 하린 / 18-23 서준").got, "월 09:00-14:00 지민, 하린\n월 18:00-23:00 서준");
  assert.equal(readAs("월 오픈 9-14 지민, 마감 18-23 서준").got, "월 09:00-14:00 지민 [오픈]\n월 18:00-23:00 서준 [마감]");
  const r = coverPlans({ ...gone, roster: SAMPLE.roster.replace("월 08:00-13:00 지민\n월 13:00-18:00 하린\n월 18:00-23:00 서준 [마감]", "월 8-13 지민, 13-18 하린, 18-23 서준"), absent_when: "월" });
  assert.equal(r.data.absent.when, "월 18:00-23:00");
});

test("시각을 적는 법이 달라도 같게 읽는다", () => {
  for (const t of ["월 09.00-14.00 지민", "월 0900-1400 지민", "월 900-1400 지민", "월 9:00AM-2:00PM 지민", "월 9am~2pm 지민", "월 ９：００～１４：００ 지민", "월 9ㅡ14 지민", "월 9—14 지민", "월9-14지민", "월 9~14시 지민", "월\t09:00\t14:00\t지민", "2026-12-07\t월\t09:00:00\t14:00:00\t지민", "월 | 9-14 | 지민", "(월) 9-14 지민", "월 12/7 9-14 지민", "월(7일) 9-14 지민", "12.7.월 9-14 지민", "[사장님] [오후 3:12] 월 9-14 지민", "1. 월 9-14 지민"]) {
    for (const staff of [NAMES, []]) assert.deepEqual(readAs(t, staff), { got: ONE, unread: "" }, t);
  }
});

test("확실하지 않은 줄은 계산에 넣지 않고 되묻는다", () => {
  for (const t of ["월 9.5-14 지민", "월 9-14-18 지민", "월 9h-14h 지민", "월 9-14, 18-23 지민", "월 지민 9-14, 18-23", "월 지민 9-14 서준", "월 9-14 지민 13:00 서준", "월 9-14 지민 18시~ 서준", "월 18:00-마감 서준", "월 9-14 지민 휴게 12:00-13:00", "월 9-14 지민 / 화 서준", "월 9-14 지민(화)", "월 9-14 3명", "월 7 9-14 지민", "12/7 9-14 지민", "지민\t9-14\t\t18-23", "월 9-14 서준 대신 하린", "월 9-14 서준(X) 하린", "월 9-14 서준→하린", "월 9-14 ~~서준~~ 하린", "월 [홀] 9-14 지민 [마감] 18-23 서준", "월 9-14 지민?", "월~수,금 9-14 지민"]) {
    for (const staff of [NAMES, []]) assert.deepEqual(readAs(t, staff), { got: "", unread: t.trim() }, t);
  }
  assert.equal(readAs("월 9-14 지민\n18-23 서준").unread, "18-23 서준");
  assert.match(checkRoster({ roster: "월 9-14 지민, 18-23 서준\n화 9.5-14 지민" }).text, /읽지 못해 빼고 계산한 줄: 「화 9.5-14 지민」/);
  assert.match(checkRoster({ roster: "월 9-14 지민 서준" }).text, /모두 직원 이름으로 읽었습니다: 「지민 서준」/);
  const twice = checkRoster({ roster: "월 9-14 지민\n월 9-14 지민\n화 9-14 지민\n화 13-18 지민" });
  assert.match(twice.text, /한 번만 셌습니다/);
  assert.match(twice.text, /지민 님 화 09:00-14:00와 화 13:00-18:00/);
  assert.equal(twice.shifts.length, 3);
  assert.throws(() => coverPlans({ ...gone, absent_when: "월,수" }), /요일이 둘 이상/);
});

test("무작위 근무를 열 가지 모양으로 적어도 틀리게 읽는 일은 없다", () => {
  const t2 = (m) => [Math.floor(m / 60), String(m % 60).padStart(2, "0")];
  const styles = [
    (a, b) => `${t2(a).join(":")}-${t2(b).join(":")}`,
    (a, b) => `${t2(a).join(".")} ~ ${t2(b).join(".")}`,
    (a, b) => `${t2(a).join("").padStart(4, "0")}-${t2(b).join("").padStart(4, "0")}`,
    (a, b) => `${t2(a)[0]}시${a % 60 ? " 30분" : ""}~${t2(b)[0]}시${b % 60 ? "반" : ""}`,
    (a, b) => `${a < 720 ? "오전" : "오후"} ${((t2(a)[0] + 11) % 12) + 1}:${t2(a)[1]}-${b < 720 ? "오전" : "오후"} ${((t2(b)[0] + 11) % 12) + 1}:${t2(b)[1]}`,
  ];
  const rnd = rng(77);
  let read = 0;
  let total = 0;
  for (let k = 0; k < 1500; k++) {
    const day = D[Math.floor(rnd() * 7)];
    const at = styles[Math.floor(rnd() * styles.length)];
    const cut = [360, 540, 600, 690, 780, 840, 1020, 1080, 1230, 1380].filter(() => rnd() < 0.7);
    const n = Math.min(1 + Math.floor(rnd() * 3), cut.length - 1);
    if (n < 1) continue;
    const who = [...NAMES].sort(() => rnd() - 0.5);
    const rows = Array.from({ length: n }, (_, i) => ({ s: cut[i], e: cut[i + 1], name: who[i] }));
    const sep = [", ", " / ", " ", " | ", "; "][Math.floor(rnd() * 5)];
    const nameFirst = rnd() < 0.5;
    const text = `${day}${["", "요일", ":", " :"][Math.floor(rnd() * 4)]} ${rows.map((r) => (nameFirst ? `${r.name} ${at(r.s, r.e)}` : `${at(r.s, r.e)} ${r.name}`)).join(sep)}`;
    const { got, unread } = readAs(text, rnd() < 0.5 ? NAMES : []);
    const d = D.indexOf(day) * 1440;
    const want = rows.map((r) => `${rangeText(d + r.s, d + r.e)} ${r.name}`).join("\n");
    total++;
    if (unread) assert.equal(got, "", text);
    else {
      assert.equal(got, want, text);
      read++;
    }
  }
  assert.ok(read / total > 0.95, `${read}/${total}`);
});

test("가능 시간과 필요한 자리도 남는 말이 있으면 되묻는다", () => {
  const w = (t) => parseWindows(t, "지민 님의").map((x) => rangeText(x.start, x.end)).join(", ");
  assert.equal(w("월 9-14 18-23"), "월 09:00-14:00, 월 18:00-23:00");
  assert.equal(w("월, 수, 금 9-14"), "월 09:00-14:00, 수 09:00-14:00, 금 09:00-14:00");
  assert.equal(w("월 0900-1400 화 18.00-23.00"), "월 09:00-14:00, 화 18:00-23:00");
  for (const t of ["월-금 17-23 수요일 제외", "수요일 빼고 9-14", "월 9-14 불가", "토, 월-금 17-23", "월 9.5-14", "월 18시 이후"]) assert.throws(() => w(t), /가능 시간/, t);
  const n = (t) => parseNeeds(`${t}\n일 01:00-02:00 1명`);
  assert.equal(n("월-금 9-14 2명, 18-23 1명").slots.length, 16);
  for (const t of ["월-금 9-14 2", "월 9-14 2~3명", "월 9-14 지민"]) assert.deepEqual(n(t).unread, [t], t);
});
