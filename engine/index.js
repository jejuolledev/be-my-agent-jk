// 도구 네 개의 속. 입력은 글과 간단한 표, 출력은 {data, text}. 서버와 화면이 함께 쓴다.
import { DAY, DAYS, InputError, clock, dateText, hoursText, rangeText, weekDates } from "./time.js";
import { buildStaff, formatRoster, parseNeeds, parseRoster, sameName } from "./roster.js";
import { HOLIDAYS_FROM, LAW, checkShifts, holidayAt, makeShop, minWageAt, weekOfPerson } from "./rules.js";
import { applyCover, findAbsent, findCover } from "./cover.js";
import { buildRoster } from "./build.js";

export { InputError };
const won = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const changeText = (n) => (n === 0 ? "그대로입니다" : `${won(Math.abs(n))}쯤 ${n > 0 ? "늘어납니다" : "줄어듭니다"}`);
const PAY_NOTE = "급여는 시급과 근무 시간으로 어림한 값이고 주휴수당은 넣지 않았습니다.";

const wageNote = (staff, shop, names, at) =>
  names.some((n) => staff.find((p) => p.name === n)?.wage === null) ? ` 시급을 적지 않은 분은 최저임금 ${won(minWageAt(shop, at))}으로 계산했습니다.` : "";

/** 5명 이상 가게인지 어떻게 보았는지 한 줄로 적는다 */
export function sizeText(shop, staff) {
  const avg = Number.isInteger(shop.daily) ? `${shop.daily}명` : `약 ${shop.daily.toFixed(1)}명`;
  const how = shop.given ? `하루에 일하는 직원이 평균 ${avg}이라고 하셔서` : `직원이 ${staff.length}명이어도 법에서는 날마다 일한 사람 수로 셉니다. 이 근무표는 하루 평균 ${avg}이고 5명 이상 일하는 날이 ${shop.count.five ? `${shop.count.five}일이라` : "없어"}`;
  return shop.fivePlus
    ? `${how} 5명 이상 가게로 보고 밤·연장·공휴일 가산수당을 넣었습니다(${LAW.five}, ${LAW.premium}). 연장은 계약한 한 주 시간을 넘는 시간부터 셌습니다.`
    : `${how} 5명 미만 가게로 봤습니다. 밤·연장·공휴일 가산수당을 주지 않아도 되는 가게입니다(${LAW.five}).`;
}
const sizeMore = (shop) => (shop.given ? "" : " 정확히는 지난 한 달의 근무로 셉니다. 근무표에 안 적은 직원이 있으면 하루 평균 몇 명인지 알려 주세요.");

function holidayNote(shop, at) {
  if (!shop.dates) return shop.fivePlus ? "그 주에 공휴일이 있으면 가산이 더 붙습니다. 그 주 월요일 날짜를 알려 주시면 넣어 계산합니다." : "";
  const h = holidayAt(shop, at);
  if (h) return shop.fivePlus ? `${dateText(at, shop.dates)}은 공휴일(${h})이라 휴일 가산 50%를 넣었습니다(${LAW.premium}제2항). 직원 대표와 글로 합의해 다른 날 쉬기로 했다면 빼고 보세요.` : `${dateText(at, shop.dates)}은 공휴일(${h})이지만 5명 미만 가게라 휴일 가산은 넣지 않았습니다.`;
  return shop.dates[0].iso < HOLIDAYS_FROM && shop.fivePlus ? "2026년 12월보다 앞선 주는 공휴일을 따로 확인해 주세요." : "";
}

function load(input) {
  const dates = weekDates(input.week_of);
  const { shifts, unread, memos, guessed, spaced, twice } = parseRoster(input.roster, buildStaff(input.staff).map((p) => p.name));
  const shop = makeShop(input, dates, shifts);
  const staff = buildStaff(input.staff, shifts);
  // 계약 시간을 모르면 지금 근무표에 적힌 시간을 계약 시간으로 보고 추가 근무를 계산한다.
  for (const p of staff) p.base = p.contract ?? (weekOfPerson(shifts, p.name).work / 60 || null);
  return { dates, shop, shifts, unread, staff, asks: readNotes(unread, memos, guessed, staff, spaced, twice) };
}
/** 읽지 못했거나 짐작해서 읽은 것을 모아 되묻는다 */
function readNotes(unread, memos = [], guessed = [], staff = [], spaced = [], twice = []) {
  const q = [];
  if (unread.length) q.push(`읽지 못해 빼고 계산한 줄: ${unread.map((x) => `「${x}」`).join(", ")}. 요일, 시작과 끝 시각(오전·오후), 이름이 맞는지 봐 주세요.`);
  if (memos.length) q.push(`이름이 아니라 메모로 본 말: ${memos.map((x) => `「${x.words.join(" ")}」(${x.line})`).join(", ")}. 직원 이름이면 알려 주세요.`);
  if (twice.length) q.push(`한 사람의 시간이 겹칩니다: ${twice.join(", ")}. 맞는 시간을 알려 주세요.`);
  if (spaced.length) q.push(`띄어 쓴 말을 모두 직원 이름으로 읽었습니다: ${spaced.map((x) => `「${x.words.join(", ")}」(${x.line})`).join(", ")}. 이름이 아닌 말이 있으면 알려 주세요.`);
  const seen = new Map(guessed.map((g) => [g.text, g.as]));
  if (seen.size) q.push(`오전·오후가 없어 이렇게 읽었습니다: ${[...seen].map(([a, b]) => `「${a}」→ ${b}`).join(", ")}`);
  const who = staff.filter((p) => p.unlisted).map((p) => p.name);
  if (who.length) q.push(`직원 정보에 없는 이름: ${who.join(", ")}. 실제 직원이면 일할 수 있는 시간을 알려 주세요. 그 전에는 대신할 사람으로 권하지 않습니다.`);
  return q;
}
const askText = (q) => (q.length ? `\n\n### 확인해 주세요\n${q.map((x) => `- ${x}`).join("\n")}` : "");

/** 1. 빠진 자리 메울 방법 찾기 */
export function coverPlans(input) {
  const { dates, shop, shifts, unread, staff, asks } = load(input);
  const names = staff.map((p) => p.name);
  const declined = (input.declined ?? []).map((x) => {
    const n = sameName(x, names);
    if (!n) throw new InputError(`어렵다고 한 「${x}」 님을 찾지 못했습니다. 누구인지 알려 주세요: ${names.join(", ")}`);
    return n;
  });
  const r = findCover({ shifts, staff, absent: findAbsent(shifts, input.absent_name, input.absent_when), shop, declined, dates, now: input.now });
  const { absent } = r;
  const head = `${dateText(absent.start, dates)} ${clock(absent.start)}-${clock(absent.end)} ${absent.name} 님${absent.skill ? ` [${absent.skill}]` : ""} 자리`;
  const t = [];
  if (!r.plans.length) {
    t.push(`## ${head}\n\n지금 직원으로는 이 시간을 메울 방법이 없습니다. 근무 시간을 줄이거나 사장님이 직접 나오셔야 합니다.`);
  } else {
    t.push(`## ${head}를 메우는 방법 ${r.plans.length}가지`, r.rush ? "시작까지 얼마 남지 않았습니다. 차례로 기다리지 말고 한꺼번에 물어보고, 먼저 좋다고 한 분으로 정하세요." : "위에서부터 차례로 물어보세요. 받는 분이 좋다고 답하기 전에는 근무표를 바꾸지 않습니다.");
    if (r.late) t.push(`${clock(absent.was)}에 시작한 근무라 남은 시간만 찾았습니다.`);
    for (const p of r.plans) {
      const who = p.parts.map((x) => `${x.name} ${clock(x.start)}-${clock(x.end)}`).join(" + ");
      t.push(`### ${p.no}. ${p.kind}: ${who}`);
      const extra = p.parts.reduce((a, x) => a + x.cost.won, 0);
      const prem = p.parts.reduce((a, x) => a + x.cost.premium, 0);
      t.push(
        [
          ...p.why.map((w) => `- ${w}`),
          ...p.notes.map((w) => `- 알아둘 것: ${w}`),
          p.kind === "맞바꿔서" ? `- 두 사람 급여 합계: ${changeText(p.change)}` : `- 더 드릴 급여: ${won(extra)}쯤${prem > 0 ? ` (가산수당 ${won(prem)} 포함)` : ""}`,
          ...(r.deadline ? [`- ${clock(r.deadline[p.no - 1])}까지 답이 없으면 다음 방법으로`] : []),
        ].join("\n"),
      );
      for (const m of p.messages) t.push(`보낼 카톡 (${m.to} 님)\n> ${m.text}`);
    }
  }
  if (r.cannot.length) t.push(`### 혼자 다 맡을 수 없는 분\n${r.cannot.map((c) => `- ${c.name}: ${c.why.join(", ")}`).join("\n")}`);
  const asked = r.plans.flatMap((p) => p.parts.map((x) => x.name));
  t.push(`### 급여를 이렇게 계산했습니다\n${[sizeText(shop, staff) + sizeMore(shop), holidayNote(shop, absent.start), `${PAY_NOTE}${wageNote(staff, shop, asked, absent.start)}`].filter(Boolean).map((x) => `- ${x}`).join("\n")}`);
  t.push(r.plans.length ? "답을 받으면 confirm_cover로 근무표를 고칩니다. 어렵다는 답이면 그분 이름을 declined에 넣고 find_cover를 다시 부릅니다." : "");
  const data = {
    absent: { name: absent.name, when: rangeText(absent.start, absent.end), skill: absent.skill },
    plans: r.plans.map((p) => ({
      no: p.no,
      kind: p.kind,
      parts: p.parts.map((x) => ({ name: x.name, from: clock(x.start), to: clock(x.end), extra_pay: x.cost.won, week_hours_after: +(x.workAfter / 60).toFixed(1) })),
      swap: p.swap ? { name: p.swap.from, when: rangeText(p.swap.start, p.swap.end) } : null,
      pay_change: p.change ?? p.parts.reduce((a, x) => a + x.cost.won, 0),
      why: p.why,
      notes: p.notes,
      ask_until: r.deadline ? clock(r.deadline[p.no - 1]) : null,
      messages: p.messages,
    })),
    cannot: r.cannot,
    ask_all_at_once: r.rush,
    shop: { average_per_day: +shop.daily.toFixed(1), five_or_more: shop.fivePlus, text: sizeText(shop, staff) },
    ask_user: asks,
  };
  return { data, text: t.filter(Boolean).join("\n\n") + askText(asks), shifts, absentShift: absent };
}

/** 2. 답을 받은 뒤 근무표 고치기 */
export function confirmCover(input) {
  const { dates, shop, shifts, staff, asks } = load(input);
  const absent = findAbsent(shifts, input.absent_name, input.absent_when);
  if (!input.by?.length) throw new InputError("누가 맡기로 했는지 by에 적어 주세요.");
  const r = applyCover({ shifts, staff, absent, by: input.by, swap: input.swap, shop, dates });
  if (!r.ok) {
    return { data: { ok: false, problems: r.problems }, text: `## 근무표를 바꾸지 않았습니다\n\n${r.problems.map((p) => `- ${p}`).join("\n")}\n\nfind_cover로 다른 방법을 찾아 주세요.` };
  }
  const roster = formatRoster(r.shifts);
  const text = [
    "## 고친 근무표",
    "```\n" + roster + "\n```",
    `바뀐 곳은 ${r.changes.length}칸입니다.\n${r.changes.map((c) => `- ${c}`).join("\n")}`,
    `단톡방에 올릴 글\n> ${r.notice.replace(/\n/g, "\n> ")}`,
    r.open.length ? "아직 빈 시간이 있습니다. 빈 시간을 누가 맡을지 정한 뒤 다시 고쳐 주세요." : "",
    "다음에 근무표를 쓸 때는 위 「고친 근무표」를 그대로 넣어 주세요.",
  ];
  return { data: { ok: true, roster, changes: r.changes, notice: r.notice, open: r.open.map((o) => rangeText(o.start, o.end)) }, text: text.filter(Boolean).join("\n\n") + askText(asks), shifts: r.shifts };
}

/** 3. 근무표 점검 */
export function checkRoster(input) {
  const { dates, shop, shifts, staff, asks } = load(input);
  const r = checkShifts(shifts, staff, shop, dates);
  const line = (x) => `- ${[x.who ? `${x.who} 님` : "", x.when].filter(Boolean).join(" ")}: ${x.text}${x.law ? ` (${x.law})` : ""}`;
  const hours = staff.map((p) => ({ name: p.name, work: weekOfPerson(shifts, p.name).work, contract: p.contract })).filter((x) => x.work);
  const text = [
    r.fix.length ? `## 고쳐야 할 것 ${r.fix.length}가지\n\n${r.fix.map(line).join("\n")}` : asks.length ? "## 읽은 근무에서는 고칠 것이 없습니다. 아래 확인할 것을 먼저 봐 주세요" : "## 고쳐야 할 것은 없습니다",
    r.know.length ? `### 알아둘 것\n${r.know.map(line).join("\n")}` : "",
    `### 한 주 일하는 시간(쉬는 시간 뺌)\n${hours.map((h) => `- ${h.name}: ${hoursText(h.work)}${h.contract !== null ? ` / 계약 ${h.contract}시간` : ""}`).join("\n")}`,
    `${sizeText(shop, staff)}${sizeMore(shop)} 개별 사정에 따라 달라질 수 있으니 분쟁이 있으면 고용노동부 상담전화 1350에 물어보세요.`,
  ];
  return { data: { fix: r.fix, know: r.know, hours: hours.map((h) => ({ name: h.name, hours: +(h.work / 60).toFixed(1), contract: h.contract })), shop: { average_per_day: +shop.daily.toFixed(1), five_or_more: shop.fivePlus, text: sizeText(shop, staff) }, ask_user: asks }, text: text.filter(Boolean).join("\n\n") + askText(asks), shifts };
}

/** 4. 한 주 근무표 새로 짜기 */
export function makeRoster(input) {
  const dates = weekDates(input.week_of);
  const { slots, unread, guessed } = parseNeeds(input.needs);
  const staff = buildStaff(input.staff);
  if (!staff.length) throw new InputError("직원을 한 명 이상 적어 주세요.");
  // 자리마다 다른 사람이 선다고 보고 먼저 짠 뒤, 실제로 짠 표로 다시 센다
  const r = buildRoster({ slots, staff, shop: makeShop(input, dates, slots.map((s) => ({ ...s, name: null }))) });
  const shop = makeShop(input, dates, r.shifts);
  const roster = formatRoster(r.shifts);
  const check = checkShifts(r.shifts, staff, shop, dates);
  const text = [
    `## 한 주 근무표\n\n\`\`\`\n${roster}\n\`\`\``,
    r.empty.length
      ? `### 채우지 못한 자리 ${r.empty.length}곳\n${r.empty.map((e) => `- ${e.when}${e.skill ? ` [${e.skill}]` : ""}\n${e.why.map((w) => `  - ${w.name}: ${w.why.join(", ")}`).join("\n")}`).join("\n")}`
      : "모든 자리를 채웠습니다.",
    `### 한 주 일하는 시간(쉬는 시간 뺌)\n${r.people.map((p) => `- ${p.name}: ${hoursText(p.work)}, ${p.days}일${p.contract !== null ? ` / 계약 ${p.contract}시간` : ""}`).join("\n")}`,
    check.know.length ? `### 알아둘 것\n${check.know.map((x) => `- ${x.who} 님 ${x.when}: ${x.text}${x.law ? ` (${x.law})` : ""}`).join("\n")}` : "",
    "누가 빠지면 이 근무표를 그대로 넣고 find_cover를 부르세요.",
  ];
  return { data: { roster, empty: r.empty, people: r.people.map((p) => ({ name: p.name, hours: +(p.work / 60).toFixed(1), days: p.days, contract: p.contract })), know: check.know, ask_user: readNotes(unread, [], guessed) }, text: text.filter(Boolean).join("\n\n") + askText(readNotes(unread, [], guessed)), shifts: r.shifts };
}

export { DAY, DAYS, clock, dateText, hoursText, rangeText, weekDates, parseRoster, formatRoster };
