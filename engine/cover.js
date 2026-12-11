// 한 명이 빠졌을 때 메울 방법을 세 갈래(통째로·나눠서·맞바꿔서)로 모두 만들어 보고 순서를 정한다.
import { DAY, InputError, clock, dateText, hoursText, overlap, parseClock, parseDays, rangeText, tidy } from "./time.js";
import { canTake, weekOfPerson, weekPay } from "./rules.js";
import { sameName } from "./roster.js";

const won = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;

/** 「수」·「수 18:00」·「수 18:00-22:00」으로 빠지는 근무를 찾는다. */
export function findAbsent(shifts, name, when) {
  const names = [...new Set(shifts.map((s) => s.name).filter(Boolean))];
  const who = sameName(name, names);
  if (!who) throw new InputError(`근무표에 「${String(name).trim()}」 님 근무가 없습니다. 근무표에 있는 이름: ${names.join(", ")}`);
  const mine = shifts.filter((s) => s.name === who);
  const t = String(when ?? "").trim();
  const dm = tidy(t).trim().match(/^([월화수목금토일])(?:요일)?\s*(.*)$/);
  if (!dm) throw new InputError("빠지는 요일을 「수」나 「수 18:00」처럼 적어 주세요.");
  if (/^[-~,·/]?\s*[월화수목금토일](?:요일)?(?=[\s,\d]|$)/.test(dm[2])) throw new InputError(`「${t}」에 요일이 둘 이상 있습니다. 빠지는 근무를 한 번에 하나씩 알려 주세요.`);
  const d = parseDays(dm[1])[0];
  let found = mine.filter((s) => Math.floor(s.start / DAY) % 7 === d);
  const part = dm[2].split(/[-~–]|부터/)[0].replace(/에$/, "").trim();
  const at = part && /\d|정오|자정/.test(part) ? parseClock(part) : null;
  if (/\d/.test(part) && at === null) throw new InputError(`빠지는 근무 「${t}」의 시각을 읽지 못했습니다. 「수 18:00」처럼 적어 주세요.`);
  if (at !== null) found = found.filter((s) => s.start % DAY === at % DAY);
  if (!found.length) throw new InputError(`${who} 님의 ${t} 근무를 찾지 못했습니다. ${who} 님 근무: ${mine.map((s) => rangeText(s.start, s.end)).join(" / ")}`);
  if (found.length > 1) throw new InputError(`${who} 님은 그날 근무가 ${found.length}번입니다. 시작 시각까지 적어 주세요: ${found.map((s) => rangeText(s.start, s.end)).join(" / ")}`);
  return found[0];
}

function addCost(person, shifts, start, end, shop) {
  const a = weekPay(person, shifts, shop);
  const b = weekPay(person, [...shifts, { name: person.name, start, end }], shop);
  return { won: b.total - a.total, premium: b.premium - a.premium, work: b.work - a.work };
}

function scorePiece(person, r, cost) {
  let s = 0;
  const why = [];
  if (r.attached) {
    s -= 15;
    why.push("그날 이미 나와 있어 이어서 하면 됩니다");
  }
  if (r.sameDay) s += 20;
  if (r.shortRest) s += 20;
  if (!person.can) s += 30;
  else why.push("일할 수 있다고 한 시간입니다");
  if (cost.premium > 0) s += 10;
  const contract = person.contract === null ? r.workBefore : person.contract * 60;
  const gap = (r.workAfter - contract) / 60;
  if (person.contract !== null && gap <= 0) {
    s -= Math.min(10, (contract - r.workBefore) / 60);
    why.push(`계약한 시간(주 ${person.contract}시간)까지 아직 남아 있습니다`);
  } else s += gap * 2;
  if (person.contract !== null && person.contract < 15 && r.workAfter >= 900) s += 8;
  return { s, why };
}

export function findCover({ shifts, staff, absent, shop, declined = [], dates = null, now = null, limit = 4 }) {
  const rest = shifts.filter((s) => s !== absent);
  const clockNow = readNow(now, absent);
  const late = clockNow !== null && clockNow > absent.start; // 이미 시작한 근무는 남은 시간만 메운다
  if (late) {
    const from = Math.ceil(clockNow / 30) * 30;
    if (absent.end - from < 60) throw new InputError(`${absent.name} 님 근무(${rangeText(absent.start, absent.end)})가 한 시간도 남지 않았습니다. 새로 부르기보다 지금 있는 분들과 마무리하세요.`);
    absent = { ...absent, start: from, was: absent.start };
  }
  const { start, end, skill } = absent;
  const people = staff.filter((p) => p.name !== absent.name);
  const me = staff.find((p) => p.name === absent.name);
  const opt = { skill, declined };
  const plans = [];
  const cannot = [];

  for (const p of people) {
    const r = canTake(p, start, end, rest, shop, opt);
    if (!r.ok) {
      cannot.push({ name: p.name, why: r.blocks });
      continue;
    }
    const cost = addCost(p, rest, start, end, shop);
    const { s, why } = scorePiece(p, r, cost);
    plans.push({ kind: "통째로", score: s, parts: [{ name: p.name, start, end, cost, workAfter: r.workAfter }], why, notes: r.notes });
  }

  // 나눠서: 30분 단위로 자른다. 앞뒤 근무에 붙으면 1시간부터, 따로 나와야 하면 3시간부터.
  const seen = new Map();
  for (let cut = start + 60; cut <= end - 60; cut += 30) {
    const heads = people.map((p) => ({ p, r: canTake(p, start, cut, rest, shop, opt) })).filter((x) => x.r.ok && (x.r.attached || cut - start >= 180));
    const tails = people.map((p) => ({ p, r: canTake(p, cut, end, rest, shop, opt) })).filter((x) => x.r.ok && (x.r.attached || end - cut >= 180));
    for (const h of heads) {
      for (const t of tails) {
        if (h.p.name === t.p.name) continue;
        const hc = addCost(h.p, rest, start, cut, shop);
        const tc = addCost(t.p, rest, cut, end, shop);
        const a = scorePiece(h.p, h.r, hc);
        const b = scorePiece(t.p, t.r, tc);
        const balance = Math.abs(cut - start - (end - cut)) / 20;
        const plan = {
          kind: "나눠서",
          score: 25 + a.s + b.s + balance,
          parts: [
            { name: h.p.name, start, end: cut, cost: hc, workAfter: h.r.workAfter },
            { name: t.p.name, start: cut, end, cost: tc, workAfter: t.r.workAfter },
          ],
          why: [`${h.p.name} 님이 앞 ${hoursText(cut - start)}, ${t.p.name} 님이 뒤 ${hoursText(end - cut)}을 맡습니다`],
          notes: [...h.r.notes.map((n) => `${h.p.name}: ${n}`), ...t.r.notes.map((n) => `${t.p.name}: ${n}`)],
        };
        const k = `${h.p.name}>${t.p.name}`;
        if (!seen.has(k) || seen.get(k).score > plan.score) seen.set(k, plan);
      }
    }
  }
  plans.push(...seen.values());

  // 맞바꿔서: 상대가 이 근무를 맡고, 빠지는 사람이 상대의 뒤 근무를 맡는다.
  for (const p of late ? [] : people) {
    const gives = rest.filter((s) => s.name === p.name && s.start >= end && Math.floor(s.start / DAY) !== Math.floor(start / DAY));
    let best = null;
    for (const g of gives) {
      const without = rest.filter((s) => s !== g);
      const a = canTake(p, start, end, without, shop, opt);
      const b = canTake(me, g.start, g.end, without, shop, { skill: g.skill });
      if (!a.ok || !b.ok) continue;
      const diff = Math.abs(end - start - (g.end - g.start));
      let score = 12 + diff / 30 + (me.can ? 0 : 15) + (p.can ? 0 : 30) + (a.attached ? -10 : 0) + (a.sameDay ? 20 : 0) + (a.shortRest ? 20 : 0) + (b.sameDay ? 10 : 0) + (b.shortRest ? 20 : 0);
      if (best && best.score <= score) continue;
      const mineBefore = [...rest, absent];
      const after = [...without, { name: p.name, start, end }, { name: me.name, start: g.start, end: g.end }];
      const change = [p, me].reduce((sum, q) => sum + weekPay(q, after, shop).total - weekPay(q, mineBefore, shop).total, 0);
      best = {
        kind: "맞바꿔서",
        change,
        score,
        parts: [{ name: p.name, start, end, cost: { won: 0, premium: 0, work: 0 }, workAfter: a.workAfter }],
        swap: { name: absent.name, from: p.name, start: g.start, end: g.end, skill: g.skill },
        why: [`${p.name} 님의 ${rangeText(g.start, g.end)} 근무를 ${absent.name} 님이 대신합니다`, diff === 0 ? "두 사람 모두 일하는 시간이 그대로입니다" : `두 근무 길이가 ${hoursText(diff)} 다릅니다`],
        notes: [...a.notes, ...b.notes.map((n) => `${absent.name}: ${n}`)],
      };
    }
    if (best) plans.push(best);
  }

  plans.sort((a, b) => a.score - b.score || a.parts[0].name.localeCompare(b.parts[0].name, "ko"));
  // 점수가 좋은 둘을 먼저 담고, 빠진 갈래가 있으면 그 갈래에서 가장 나은 것을 넣어 고를 폭을 남긴다.
  const picked = plans.slice(0, 2);
  for (const kind of ["통째로", "나눠서", "맞바꿔서"]) {
    if (picked.length < limit && !picked.some((p) => p.kind === kind)) {
      const x = plans.find((p) => p.kind === kind);
      if (x) picked.push(x);
    }
  }
  for (const p of plans) {
    if (picked.length >= limit) break;
    if (!picked.includes(p)) picked.push(p);
  }
  picked.sort((a, b) => plans.indexOf(a) - plans.indexOf(b));
  const { deadline, rush } = askTimes(absent, picked.length, clockNow);
  picked.forEach((p, i) => {
    p.no = i + 1;
    p.messages = messagesFor(p, absent, dates, deadline?.[i] ?? null);
  });
  return { absent, plans: picked, totalPlans: plans.length, cannot, deadline, rush, late };
}

/** 「수 14:30」을 주 단위 분으로 읽는다. 비우면 null */
export function readNow(now, absent) {
  if (!now) return null;
  const m = tidy(now).trim().match(/^([월화수목금토일])(?:요일)?\s*(.+)$/);
  const c = m ? parseClock(m[2]) : null;
  if (!m || c === null || c >= DAY) throw new InputError("지금 시각(now)은 「수 14:30」처럼 요일과 함께 적어 주세요.");
  const t = parseDays(m[1])[0] * DAY + c;
  if (t >= absent.end) throw new InputError(`${rangeText(absent.start, absent.end)} 근무는 지금(${String(now).trim()})보다 앞에 있습니다. 요일을 확인하고, 다음 주 근무라면 지금 시각을 비워 주세요.`);
  return t;
}

/** 시작까지 남은 시간을 물어볼 사람 수로 나눠 「몇 시까지 답이 없으면 다음 사람」을 정한다. 기다릴 틈이 없으면 rush */
export function askTimes(absent, count, t) {
  const none = { deadline: null, rush: false };
  if (t === null || !count) return none;
  const left = absent.start - t;
  if (left > DAY) return none; // 하루 넘게 남았으면 재촉 시각을 정하지 않는다
  if (left < count * 10 + 20) return { deadline: null, rush: true };
  const each = Math.min(60, Math.max(10, Math.floor((left * 0.6) / count / 5) * 5));
  return { deadline: Array.from({ length: count }, (_, i) => t + each * (i + 1)), rush: false };
}

function messagesFor(plan, absent, dates, until) {
  const by = until ? ` ${clock(until)}까지 답이 없으면 다른 분께 여쭤볼게요.` : "";
  return plan.parts.map((x, i) => {
    const when = `${dateText(x.start, dates)} ${clock(x.start)}부터 ${clock(x.end)}까지`;
    if (plan.kind === "맞바꿔서") {
      const s = plan.swap;
      return {
        to: x.name,
        text: `${x.name} 님, 갑자기 연락드려요. ${absent.name} 님이 ${when} 근무를 못 하게 됐어요. 이 근무를 맡아 주시면 ${x.name} 님의 ${dateText(s.start, dates)} ${clock(s.start)}부터 ${clock(s.end)}까지 근무는 ${absent.name} 님이 대신할게요. 바꿔 주실 수 있을까요? 어려우면 편하게 말씀해 주세요.${by}`,
      };
    }
    const pay = x.cost.work < x.end - x.start ? `쉬는 시간을 빼면 ${hoursText(x.cost.work)} 근무` : `${hoursText(x.cost.work)} 근무`;
    const half = plan.kind === "나눠서" ? ` 나머지 시간은 ${plan.parts[1 - i].name} 님께 여쭤보고 있어요.` : "";
    return {
      to: x.name,
      text: `${x.name} 님, 갑자기 연락드려요. ${absent.name} 님이 못 나오게 돼서 ${when} 자리가 비었어요. 혹시 나와 주실 수 있을까요? ${pay}이고, 급여는 ${won(x.cost.won)}쯤이에요.${half} 어려우면 편하게 말씀해 주세요.${by}`,
    };
  });
}

/** 답을 받은 대로 근무표를 고친다. 규칙에 걸리면 고치지 않고 까닭을 돌려준다. */
export function applyCover({ shifts, staff, absent, by, swap, shop, dates = null }) {
  const parts = by.map((x) => {
    const p = staff.find((q) => q.name === sameName(x.name, staff.map((y) => y.name)));
    if (!p) throw new InputError(`「${x.name}」 님이 직원 목록과 근무표에 없습니다. 아는 이름: ${staff.map((y) => y.name).join(", ")}`);
    if (p.name === absent.name) throw new InputError(`${p.name} 님은 못 나오는 분입니다. 대신 나올 분의 이름을 적어 주세요.`);
    let s = absent.start;
    let e = absent.end;
    if (x.from) {
      const c = parseClock(x.from);
      if (c === null) throw new InputError(`「${x.from}」 시각을 읽지 못했습니다.`);
      s = Math.floor(absent.start / DAY) * DAY + c;
      if (s < absent.start) s += DAY;
    }
    if (x.to) {
      const c = parseClock(x.to);
      if (c === null) throw new InputError(`「${x.to}」 시각을 읽지 못했습니다.`);
      e = Math.floor(absent.start / DAY) * DAY + c;
      if (e <= absent.start) e += DAY;
    }
    if (s < absent.start || e > absent.end || e <= s) throw new InputError(`${x.name} 님이 맡을 시간이 빠진 근무(${rangeText(absent.start, absent.end)}) 안에 있지 않습니다.`);
    return { person: p, start: s, end: e };
  });
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (overlap(parts[i].start, parts[i].end, parts[j].start, parts[j].end)) throw new InputError(`${parts[i].person.name} 님과 ${parts[j].person.name} 님이 맡을 시간이 겹칩니다.`);
    }
  }
  let next = shifts.filter((s) => s !== absent);
  const problems = [];
  if (swap) {
    const g = findAbsent(next, swap.name, swap.when);
    if (g.name === absent.name || !parts.some((x) => x.person.name === g.name)) throw new InputError(`맞바꿀 때는 대신 나오는 분의 다른 근무를 적어 주세요. ${g.name} 님은 이번에 대신 나오는 분이 아닙니다.`);
    next = next.filter((s) => s !== g);
    const me = staff.find((q) => q.name === absent.name);
    const r = canTake(me, g.start, g.end, next, shop, { skill: g.skill });
    if (!r.ok) problems.push(`${me.name} 님은 ${rangeText(g.start, g.end)} 근무를 대신할 수 없습니다: ${r.blocks.join(", ")}`);
    next.push({ name: me.name, start: g.start, end: g.end, skill: g.skill });
    swap = { name: me.name, from: g.name, start: g.start, end: g.end };
  }
  for (const x of parts) {
    const r = canTake(x.person, x.start, x.end, next, shop, { skill: absent.skill });
    if (!r.ok) problems.push(`${x.person.name} 님은 ${rangeText(x.start, x.end)} 근무를 맡을 수 없습니다: ${r.blocks.join(", ")}`);
    next.push({ name: x.person.name, start: x.start, end: x.end, skill: absent.skill });
  }
  const left = [];
  let t = absent.start;
  for (const x of [...parts].sort((a, b) => a.start - b.start)) {
    if (x.start > t) left.push({ start: t, end: x.start });
    t = x.end;
  }
  if (t < absent.end) left.push({ start: t, end: absent.end });
  for (const l of left) next.push({ name: null, start: l.start, end: l.end, skill: absent.skill });
  next.sort((a, b) => a.start - b.start || a.end - b.end);
  if (problems.length) return { ok: false, problems };
  const lines = parts.map((x) => `${dateText(x.start, dates)} ${clock(x.start)}~${clock(x.end)}: ${absent.name} → ${x.person.name}`);
  if (swap) lines.push(`${dateText(swap.start, dates)} ${clock(swap.start)}~${clock(swap.end)}: ${swap.from} → ${swap.name}`);
  for (const l of left) lines.push(`${dateText(l.start, dates)} ${clock(l.start)}~${clock(l.end)}: 아직 빈자리`);
  const notice = `근무가 바뀌었어요.\n${lines.join("\n")}\n바뀐 분은 확인했다고 답해 주세요. 나머지 근무는 그대로입니다.`;
  return { ok: true, shifts: next, notice, changes: lines, open: left };
}
