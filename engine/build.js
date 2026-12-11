// 자리와 직원을 받아 한 주 근무표를 짠다. 같은 것을 넣으면 늘 같은 표가 나온다(무작위 없음).
import { DAY, rangeText } from "./time.js";
import { canTake, weekOfPerson } from "./rules.js";

const UNFILLED = 100000;

export function buildRoster({ slots, staff, shop }) {
  const total = slots.reduce((a, s) => a + (s.end - s.start), 0) / 60;
  const known = staff.reduce((a, p) => a + (p.contract ?? 0), 0);
  const unknown = staff.filter((p) => p.contract === null).length;
  const target = new Map(staff.map((p) => [p.name, (p.contract ?? Math.max(0, total - known) / (unknown || 1)) * 60]));
  const idle = (asg, i) => asg.map((n, j) => (n && j !== i ? { ...slots[j], name: n } : null)).filter(Boolean);

  const cost = (asg) => {
    const shifts = idle(asg, -1);
    let c = 0;
    for (let i = 0; i < asg.length; i++) if (!asg[i]) c += UNFILLED + (slots[i].end - slots[i].start);
    for (const p of staff) {
      const w = weekOfPerson(shifts, p.name);
      const t = target.get(p.name);
      const d = (w.work - t) / 60;
      c += d > 0 ? d * d * 6 : d * d * 2; // 계약보다 더 시키는 쪽을 더 크게 친다
      for (let k = 1; k < w.blocks.length; k++) {
        const gap = w.blocks[k].start - w.blocks[k - 1].end;
        const same = Math.floor(w.blocks[k].start / DAY) === Math.floor(w.blocks[k - 1].start / DAY);
        if (same) c += 30;
        else if (gap < 480) c += 60;
        else if (gap < 660) c += 15;
      }
      const daysWorked = w.byDay.size;
      if (daysWorked > 6) c += 80;
      else if (daysWorked > 5) c += 15;
    }
    return c;
  };

  const solveFrom = (order) => {
    const asg = Array(slots.length).fill(null);
    for (const i of order) {
      let best = null;
      for (const p of staff) {
        if (!canTake(p, slots[i].start, slots[i].end, idle(asg, i), shop, { skill: slots[i].skill }).ok) continue;
        asg[i] = p.name;
        const c = cost(asg);
        if (!best || c < best.c - 1e-9) best = { c, n: p.name };
      }
      asg[i] = best ? best.n : null;
    }
    let cur = cost(asg);
    for (let round = 0; round < 12; round++) {
      let improved = false;
      for (let i = 0; i < slots.length; i++) {
        const was = asg[i];
        for (const p of staff) {
          if (p.name === was) continue;
          if (!canTake(p, slots[i].start, slots[i].end, idle(asg, i), shop, { skill: slots[i].skill }).ok) continue;
          const keep = asg[i];
          asg[i] = p.name;
          const c = cost(asg);
          if (c < cur - 1e-9) {
            cur = c;
            improved = true;
          } else asg[i] = keep;
        }
      }
      for (let i = 0; i < slots.length; i++) {
        for (let j = i + 1; j < slots.length; j++) {
          if (asg[i] === asg[j]) continue;
          const [a, b] = [asg[i], asg[j]];
          asg[i] = null;
          asg[j] = null;
          const pa = staff.find((p) => p.name === a);
          const pb = staff.find((p) => p.name === b);
          let ok = true;
          if (pb) ok = canTake(pb, slots[i].start, slots[i].end, idle(asg, i), shop, { skill: slots[i].skill }).ok;
          if (ok) {
            asg[i] = b;
            if (pa) ok = canTake(pa, slots[j].start, slots[j].end, idle(asg, j), shop, { skill: slots[j].skill }).ok;
          }
          if (ok) {
            asg[j] = a;
            const c = cost(asg);
            if (c < cur - 1e-9) {
              cur = c;
              improved = true;
              continue;
            }
          }
          asg[i] = a;
          asg[j] = b;
        }
      }
      if (!improved) break;
    }
    return { asg, c: cur };
  };

  const options = slots.map((s) => staff.filter((p) => canTake(p, s.start, s.end, [], shop, { skill: s.skill }).ok).length);
  const idx = slots.map((_, i) => i);
  const orders = [
    [...idx].sort((a, b) => options[a] - options[b] || a - b),
    idx,
    [...idx].reverse(),
    [...idx].sort((a, b) => options[a] - options[b] || slots[b].end - slots[b].start - (slots[a].end - slots[a].start) || b - a),
  ];
  let best = null;
  for (const o of orders) {
    const r = solveFrom(o);
    if (!best || r.c < best.c - 1e-9) best = r;
  }
  const shifts = slots.map((s, i) => ({ ...s, name: best.asg[i] }));
  const filled = shifts.filter((s) => s.name);
  const empty = shifts
    .filter((s) => !s.name)
    .map((s) => ({
      when: rangeText(s.start, s.end),
      skill: s.skill,
      why: staff.map((p) => ({ name: p.name, why: canTake(p, s.start, s.end, filled, shop, { skill: s.skill }).blocks })).filter((x) => x.why.length),
    }));
  const people = staff.map((p) => {
    const w = weekOfPerson(filled, p.name);
    return { name: p.name, work: w.work, contract: p.contract, days: w.byDay.size };
  });
  return { shifts, empty, people };
}
