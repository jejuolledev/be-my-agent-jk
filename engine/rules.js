// 근무 시간·휴게·수당 규칙. 조문과 확인한 곳은 docs/법령근거.md에 있다.
import { DAY, InputError, WEEK, clock, hoursText, merge, overlap, rangeText, within } from "./time.js";

export const MIN_WAGE = { 2026: 10320, 2027: 10700 };
// 관공서의 공휴일과 대체공휴일(일요일 빼고). 출처는 docs/법령근거.md. 선거일과 임시공휴일은 정해지면 더한다.
export const HOLIDAYS = {
  "2026-12-25": "기독탄신일",
  "2027-01-01": "1월 1일", "2027-02-06": "설 연휴", "2027-02-07": "설날", "2027-02-08": "설 연휴", "2027-02-09": "설날 대체공휴일",
  "2027-03-01": "3·1절", "2027-05-01": "노동절", "2027-05-03": "노동절 대체공휴일", "2027-05-05": "어린이날", "2027-05-13": "부처님오신날",
  "2027-06-06": "현충일", "2027-07-17": "제헌절", "2027-07-19": "제헌절 대체공휴일", "2027-08-15": "광복절", "2027-08-16": "광복절 대체공휴일",
  "2027-09-14": "추석 연휴", "2027-09-15": "추석", "2027-09-16": "추석 연휴", "2027-10-03": "개천절", "2027-10-04": "개천절 대체공휴일",
  "2027-10-09": "한글날", "2027-10-11": "한글날 대체공휴일", "2027-12-25": "기독탄신일", "2027-12-27": "기독탄신일 대체공휴일",
};
export const HOLIDAYS_FROM = "2026-12-01";
export const BREAK_CHOICE_FROM = "2026-12-10"; // 근로기준법 제54조제1항 단서 시행일

export const LAW = {
  break: "근로기준법 제54조",
  minorHours: "근로기준법 제69조",
  minorNight: "근로기준법 제70조제2항",
  weekly52: "근로기준법 제53조",
  partTimeOver: "기간제법 제6조",
  premium: "근로기준법 제56조",
  five: "근로기준법 시행령 제7조의2",
  weeklyRest: "근로기준법 제18조제3항·제55조",
};

/** 가게에 있는 시간에서 쉬는 시간을 뺀 일한 시간 */
export function breakMinutes(span) {
  if (span >= 510) return 60; // 30분만 쉬면 일한 시간이 8시간이 된다
  if (span >= 240) return 30;
  return 0;
}
export const workMinutes = (span) => span - breakMinutes(span);

export function nightMinutes(s, e) {
  let n = 0;
  for (let d = -1; d < 9; d++) n += overlap(s, e, d * DAY + 1320, d * DAY + 1800); // 22:00~다음 날 06:00
  return n;
}

export function blocksOf(shifts, name) {
  return merge(shifts.filter((s) => s.name === name));
}

export function weekOfPerson(shifts, name) {
  const blocks = blocksOf(shifts, name);
  const byDay = new Map();
  let work = 0;
  let night = 0;
  for (const b of blocks) {
    const w = workMinutes(b.end - b.start);
    const d = Math.floor(b.start / DAY);
    work += w;
    night += nightMinutes(b.start, b.end);
    byDay.set(d, (byDay.get(d) ?? 0) + w);
  }
  return { blocks, byDay, work, night };
}

const isoAt = (shop, min) => shop.dates?.[Math.floor(min / DAY) % 7]?.iso ?? null;
export const holidayAt = (shop, min) => HOLIDAYS[isoAt(shop, min)] ?? null;
export const minWageAt = (shop, min) => MIN_WAGE[isoAt(shop, min)?.slice(0, 4)] ?? shop.minWage;

/** 한 사람의 한 주 급여 어림값(주휴수당 빼고). 가산은 하루 5명 이상 일하는 가게만 붙는다. 최저임금보다 적은 시급은 최저임금으로 셈한다. */
export function weekPay(person, shifts, shop) {
  const w = weekOfPerson(shifts, person.name);
  let base = 0;
  let night = 0;
  let top = person.wage ?? 0;
  const day = new Map();
  for (const b of w.blocks) {
    const rate = Math.max(person.wage ?? 0, minWageAt(shop, b.start));
    const m = workMinutes(b.end - b.start);
    const d = Math.floor(b.start / DAY);
    base += m * rate;
    night += Math.min(m, nightMinutes(b.start, b.end)) * rate; // 쉬는 시간은 밤 근무에서도 뺀다
    top = Math.max(top, rate);
    const x = day.get(d) ?? { m: 0, rate };
    day.set(d, { m: x.m + m, rate });
  }
  let premium = 0;
  if (shop.fivePlus) {
    let holiday = 0;
    let daily = 0;
    for (const [d, x] of day) {
      if (holidayAt(shop, d * DAY)) {
        holiday += x.m;
        premium += (Math.min(x.m, 480) * 0.5 + Math.max(0, x.m - 480)) * x.rate; // 제56조제2항
      } else daily += Math.max(0, x.m - 480);
    }
    const own = person.base ?? person.contract;
    const contract = own !== null && own < 40 ? Math.max(0, w.work - own * 60 - holiday) : 0;
    const over = Math.max(daily, w.work - holiday - 2400, contract);
    premium += (over * top + night) * 0.5;
  }
  return { total: Math.round((base + premium) / 60), premium: Math.round(premium / 60), work: w.work };
}

/** 이 사람이 이 시간을 더 맡을 수 있는가. blocks에 하나라도 있으면 안 된다. */
export function canTake(person, start, end, shifts, shop, { skill = null, declined = [] } = {}) {
  const blocks = [];
  const notes = [];
  if (person.unlisted) return { ok: false, blocks: ["직원 정보에 없는 이름입니다. 실제 직원이면 일할 수 있는 시간을 알려 주세요"], notes };
  if (declined.includes(person.name)) blocks.push("이미 어렵다고 답했습니다");
  if (skill && !person.skills.includes(skill)) blocks.push(`[${skill}] 자리를 맡아 본 적이 없습니다`);
  const before = weekOfPerson(shifts, person.name);
  const clash = before.blocks.find((b) => overlap(b.start, b.end, start, end) > 0);
  if (clash) blocks.push(`같은 시간에 이미 근무합니다(${rangeText(clash.start, clash.end)})`);
  if (person.can && !within(person.can, start, end)) blocks.push("일할 수 있다고 한 시간이 아닙니다");
  const off = person.cannot.find((w) => overlap(w.start, w.end, start, end) > 0);
  if (off) blocks.push("그 시간은 안 된다고 했습니다");
  if (blocks.length) return { ok: false, blocks, notes };

  const after = [...shifts, { name: person.name, start, end }];
  const w = weekOfPerson(after, person.name);
  const block = w.blocks.find((b) => b.start <= start && b.end >= end);
  const day = Math.floor(block.start / DAY);
  const dayWork = w.byDay.get(day) ?? 0;

  if (person.minor) {
    if (nightMinutes(block.start, block.end) > 0) blocks.push(`18세 미만은 밤 10시부터 아침 6시까지 일할 수 없습니다(${LAW.minorNight})`);
    if (dayWork > 420) blocks.push(`18세 미만은 하루 7시간까지입니다(${LAW.minorHours})`);
    if (w.work > 2100) blocks.push(`18세 미만은 한 주 35시간까지입니다(${LAW.minorHours})`);
    if (shop.fivePlus && holidayAt(shop, start)) blocks.push(`18세 미만은 공휴일에 고용노동부 인가를 받아야 일할 수 있습니다(${LAW.minorNight})`);
  }
  if (dayWork > 720) blocks.push("그날 일한 시간이 12시간을 넘습니다");
  if (shop.fivePlus) {
    if (w.work > 3120) blocks.push(`한 주 52시간을 넘습니다(${LAW.weekly52})`);
    const base = person.base ?? person.contract;
    if (base !== null && base < 40 && w.work - base * 60 > 720) {
      blocks.push(`계약한 시간보다 한 주 12시간 넘게 더 일하게 됩니다(${LAW.partTimeOver})`);
    }
  }
  const prev = before.blocks.filter((b) => b.end <= start).pop();
  const next = before.blocks.find((b) => b.start >= end);
  const rest = Math.min(prev && prev.end < start ? start - prev.end : Infinity, next && next.start > end ? next.start - end : Infinity);
  const attached = (prev && prev.end === start) || (next && next.start === end);
  const sameDay = !attached && before.blocks.some((b) => Math.floor(b.start / DAY) === Math.floor(start / DAY));
  if (sameDay) notes.push("그날 두 번 나와야 합니다");
  if (rest < 480 && !sameDay) notes.push(`다른 근무와 ${hoursText(rest)}밖에 떨어져 있지 않습니다`);
  if (person.minor && shop.fivePlus && !shop.dates) notes.push(`그날이 공휴일이면 18세 미만은 고용노동부 인가를 받아야 일할 수 있습니다(${LAW.minorNight})`);
  if (person.wage !== null && person.wage < minWageAt(shop, start)) notes.push(`적어 주신 시급 ${person.wage.toLocaleString("ko-KR")}원은 최저임금보다 적어 ${minWageAt(shop, start).toLocaleString("ko-KR")}원으로 계산했습니다`);
  if (person.can && end > (Math.floor(start / DAY) + 1) * DAY && !person.can.some((x) => x.start <= start && x.end >= end)) notes.push("종일 된다고 한 날의 근무가 다음 날 새벽에 끝납니다. 새벽까지 되는지 물어보세요");
  if (!person.can) notes.push("일할 수 있는 시간을 적어 두지 않아 물어봐야 합니다");
  if (person.contract !== null && person.contract < 15 && before.work < 900 && w.work >= 900) {
    notes.push("이번 주에 실제로 15시간 이상 일하게 됩니다. 주휴수당은 계약한 시간으로 따지므로 한 번으로 바로 생기지는 않지만, 자주 되풀이되면 계약 시간을 다시 정해야 합니다");
  }
  return { ok: !blocks.length, blocks, notes, attached: !!attached, sameDay, shortRest: rest < 480 && !sameDay, workAfter: w.work, workBefore: before.work, span: block };
}

/** 근무표 전체 점검 */
export function checkShifts(shifts, staff, shop, dates) {
  const fix = [];
  const know = [];
  for (const s of shifts) if (!s.name) fix.push({ who: null, when: rangeText(s.start, s.end), text: "맡은 사람이 없습니다" });
  for (const p of staff) {
    const mine = shifts.filter((s) => s.name === p.name).sort((a, b) => a.start - b.start);
    if (!mine.length) continue;
    for (let i = 1; i < mine.length; i++) {
      if (mine[i].start < mine[i - 1].end) fix.push({ who: p.name, when: rangeText(mine[i].start, mine[i].end), text: "같은 시간에 두 번 들어 있습니다" });
    }
    const w = weekOfPerson(shifts, p.name);
    for (const b of w.blocks) {
      if (p.can && !within(p.can, b.start, b.end)) fix.push({ who: p.name, when: rangeText(b.start, b.end), text: "일할 수 있다고 한 시간이 아닙니다" });
      if (p.cannot.some((x) => overlap(x.start, x.end, b.start, b.end) > 0)) fix.push({ who: p.name, when: rangeText(b.start, b.end), text: "안 된다고 한 시간입니다" });
      if (p.minor && nightMinutes(b.start, b.end) > 0) fix.push({ who: p.name, when: rangeText(b.start, b.end), text: "18세 미만은 밤 10시부터 아침 6시까지 일할 수 없습니다", law: LAW.minorNight });
      if (p.minor && shop.fivePlus && holidayAt(shop, b.start)) fix.push({ who: p.name, when: rangeText(b.start, b.end), text: `${holidayAt(shop, b.start)}입니다. 18세 미만은 공휴일에 고용노동부 인가를 받아야 일할 수 있습니다`, law: LAW.minorNight });
      const span = b.end - b.start;
      if (workMinutes(span) > 720) know.push({ who: p.name, when: rangeText(b.start, b.end), text: `쉬는 시간을 빼고도 ${hoursText(workMinutes(span))} 일합니다. 둘이 나눠 맡을 수 있는지 보세요` });
      const iso = dates?.[Math.floor(b.start / DAY)]?.iso;
      if (span >= 240 && span < 270) {
        const choice = iso && iso >= BREAK_CHOICE_FROM;
        know.push({
          who: p.name,
          when: rangeText(b.start, b.end),
          law: LAW.break,
          text: choice
            ? "쉬는 시간 30분이 들어가야 합니다. 일한 시간이 딱 4시간이면, 본인이 먼저 쉬지 않겠다고 분명히 말한 때에는 쉬지 않고 바로 퇴근할 수 있습니다(2026년 12월 10일부터). 사장이 정하면 안 됩니다"
            : "쉬는 시간 30분이 근무 중간에 들어가야 합니다",
        });
      } else if (span >= 510) {
        know.push({ who: p.name, when: rangeText(b.start, b.end), law: LAW.break, text: "쉬는 시간 1시간이 근무 중간에 들어가야 합니다" });
      }
    }
    const sunday = w.blocks.find((b) => b.end > WEEK);
    const monday = w.blocks[0];
    if (sunday && monday !== sunday && monday.start < sunday.end - WEEK) know.push({ who: p.name, when: rangeText(sunday.start, sunday.end), text: `다음 주에도 같은 표를 쓰면 ${rangeText(monday.start, monday.end)} 근무와 겹칩니다` });
    if (p.minor) {
      for (const [d, m] of w.byDay) if (m > 420) fix.push({ who: p.name, when: "월화수목금토일"[d] + "요일", text: `18세 미만은 하루 7시간까지입니다(지금 ${hoursText(m)})`, law: LAW.minorHours });
      if (w.work > 2100) fix.push({ who: p.name, when: "한 주", text: `18세 미만은 한 주 35시간까지입니다(지금 ${hoursText(w.work)})`, law: LAW.minorHours });
    }
    if (shop.fivePlus && w.work > 3120) fix.push({ who: p.name, when: "한 주", text: `한 주 52시간을 넘습니다(지금 ${hoursText(w.work)})`, law: LAW.weekly52 });
    if (p.contract !== null) {
      const over = w.work - p.contract * 60;
      if (shop.fivePlus && p.contract < 40 && over > 720) fix.push({ who: p.name, when: "한 주", text: `계약한 시간보다 ${hoursText(over)} 많습니다. 본인이 동의해도 한 주 12시간까지입니다`, law: LAW.partTimeOver });
      else if (over > 0) know.push({ who: p.name, when: "한 주", text: `계약한 시간(${p.contract}시간)보다 ${hoursText(over)} 많습니다. 본인 동의를 받아 두세요`, law: shop.fivePlus && p.contract < 40 ? LAW.partTimeOver : undefined });
      if (p.contract < 15 && w.work >= 900) know.push({ who: p.name, when: "한 주", text: "계약은 주 15시간 미만인데 이번 주에 15시간 이상 일합니다. 자주 되풀이되면 주휴수당을 줘야 하는 계약인지 다시 봐야 합니다", law: LAW.weeklyRest });
    }
    if (p.wage !== null) {
      const low = mine.filter((x) => p.wage < minWageAt(shop, x.start)).pop();
      if (low) fix.push({ who: p.name, when: "시급", text: `시급 ${p.wage.toLocaleString("ko-KR")}원은 ${isoAt(shop, low.start)?.slice(0, 4) ?? shop.year}년 최저임금 ${minWageAt(shop, low.start).toLocaleString("ko-KR")}원보다 적습니다`, law: "최저임금법 제6조" });
    }
  }
  return { fix, know };
}

/** 날마다 일하는 사람을 세어 5명 이상 가게인지 본다. 5명이 안 되는 날이 문 연 날의 절반이 안 될 때만 5명 이상이다(시행령 제7조의2). */
export function headcount(shifts) {
  const days = new Map();
  shifts.forEach((s, i) => {
    const d = Math.floor(s.start / DAY);
    if (!days.has(d)) days.set(d, new Set());
    days.get(d).add(s.name ?? `빈자리${i}`);
  });
  const n = [...days.values()].map((x) => x.size);
  const five = n.filter((x) => x >= 5).length;
  return { open: n.length, average: n.reduce((a, b) => a + b, 0) / (n.length || 1), five, fivePlus: n.length > 0 && n.length - five < n.length / 2 };
}

export function makeShop({ daily_average = null } = {}, dates = null, shifts = []) {
  if (dates && (dates[0].iso < "2026-01-01" || dates[6].iso > "2027-12-31")) throw new InputError("2026년과 2027년의 주만 계산합니다. 최저임금이 정해진 해가 그 두 해입니다. 날짜를 확인해 주세요.");
  const thisYear = new Date(Date.now() + 9 * 3600000).getUTCFullYear();
  const year = dates ? Number(dates[0].iso.slice(0, 4)) : MIN_WAGE[thisYear] ? thisYear : 2027;
  const count = headcount(shifts);
  const given = typeof daily_average === "number";
  if (given && !(daily_average >= 0 && daily_average <= 500)) throw new InputError("하루에 일하는 직원 수의 평균을 0에서 500 사이로 적어 주세요.");
  return { fivePlus: given ? daily_average >= 5 : count.fivePlus, given, daily: given ? daily_average : count.average, count, year, minWage: MIN_WAGE[year], dates };
}
export { clock };
