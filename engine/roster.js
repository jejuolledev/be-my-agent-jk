// 사장이 단톡방에 올리는 근무표 글을 그대로 읽고, 같은 모양으로 다시 쓴다.
import { DAY, DAYLIST, DAYS, InputError, clock, findRanges, parseDays, parseWindows, rangeText, tidy } from "./time.js";

const OPEN = /^(빈자리|미정|공석|\?)$/;
const DAY_HEAD = new RegExp(String.raw`^(${DAYLIST})(?=[\s\d:()]|$)`);
const DAY_IN = new RegExp(String.raw`(^|[\s,/|;·&+])(${DAYLIST})(?=[\s\d:(]|$)`, "g");
const DAY_PAREN = new RegExp(String.raw`[(\[]\s*(${DAYLIST})\s*[)\]]`, "g");
const DATE_DAY = new RegExp(String.raw`(^|[\s,/|;(])(?:(?:20)?\d{2}\s*[-./년]\s*)?(?:0?[1-9]|1[0-2])\s*[-./월]\s*(?:[12]\d|3[01]|0?[1-9])\s*[일.]?\s*(?=${DAYLIST}(?:[\s\d:]|$))`, "g");
const DATE_AFTER = /^\s*(?:\(\s*(?:\d{1,2}\s*[/.월]\s*)?\d{1,2}\s*일?\s*\)|\d{1,2}\s*[/월]\s*\d{1,2}\s*일?(?=\s+(?![-~])))/;

const PLACE = /^(마감|오픈|주방|홀|계산대|배달)$/;
const OFF = /휴무|휴가|연차|반차|월차|결근|쉼|쉬는|쉽니다|\boff\b/i;
const GONE = /(?:^|\s)[xX×✕✗✘](?=\s|$)|[가-힣][xX×✕✗✘](?=\s|,|$)|[(]\s*(?:[xX×✕✗✘]|못[^)]*|빠[^)]*)\s*[)]|->|=>|[→⇒➡]|~~|대신|말고|제외|빼고|취소|교대|이후|이전|까지|부터/; // 누가 나오는지 바뀐 줄은 물어본다
const MEMO = /^(교육|실습|수습|지각|조퇴|늦음|늦게|대타|확정|변경|예정|임시|가능|필요|확인)$/;

const bare = (t) => String(t ?? "").replace(/\s+/g, "").replace(/(님|씨)$/, "");
/** 「하린이」「도윤 님」「김하린」을 아는 이름으로 맞춘다. 맞는 이름이 없으면 null */
export function sameName(raw, names) {
  const t = bare(raw);
  if (names.includes(t)) return t;
  let c = t;
  for (let k = 0; k < 2; k++) {
    c = c.replace(/(에게서|에게|한테|께서|께|하고|이랑|이가|이는|이도|이를|랑|이|가|은|는|도|을|를)$/, "").replace(/(님|씨)$/, "");
    if (names.includes(c)) return c;
  }
  const near = names.filter((n) => c.length >= 2 && n.length >= 2 && (c.endsWith(n) || n.endsWith(c)));
  return near.length === 1 ? near[0] : null;
}

const SEP = /[,/|;·&+]/;
const trimSep = (t) => t.replace(/^[\s,/|;·&+:-]+|[\s,/|;·&+:-]+$/g, "");

/** 한 요일 몫의 글에서 시간마다 이름 글을 짝짓는다. 어느 시간의 이름인지 확실하지 않으면 null */
function pairUp(text) {
  const all = findRanges(text);
  if (!all?.length || all.some((r) => r.end - r.start > 960)) return null; // 16시간 넘는 근무는 잘못 읽은 것으로 본다
  if (all.length === 1) return [{ ...all[0], head: trimSep(text.slice(0, all[0].at)), tail: trimSep(text.slice(all[0].to)) }];
  // 「지민 9-14, 서준 18-23」처럼 칸마다 시간 하나와 이름이 다 있으면 칸마다 읽는다
  const cells = text.split(SEP).map((c) => c.trim()).filter(Boolean);
  const each = cells.map((c) => {
    const r = findRanges(c);
    if (r?.length !== 1) return null;
    const one = { ...r[0], head: trimSep(c.slice(0, r[0].at)), tail: trimSep(c.slice(r[0].to)) };
    return [one.head, one.tail].some((x) => x.replace(/\[[^\]]*\]/g, "").split(/\s+/).some((w) => w && !PLACE.test(w))) ? one : null;
  });
  if (each.every(Boolean)) return each;
  // 이름이 모두 시간 뒤에 있거나 모두 앞에 있을 때만 차례로 짝짓는다
  const gaps = [text.slice(0, all[0].at), ...all.map((r, i) => text.slice(r.to, all[i + 1]?.at))].map(trimSep);
  if (gaps.some((g) => g.includes("["))) return null;
  const names = !gaps[0] ? gaps.slice(1) : !gaps.at(-1) ? gaps.slice(0, -1) : [];
  return names.length && names.every(Boolean) ? all.map((r, i) => ({ ...r, head: "", tail: names[i] })) : null;
}

/** 한 줄 → 근무 여러 개. 요일만 적은 줄이면 {heading}, 확실하지 않으면 null. heading은 바로 위에 요일만 적은 줄. */
function readLine(line, { staffNames = [], heading = null } = {}) {
  let t = tidy(line)
    .replace(/^\s*\[[^\]]{1,20}\]\s*\[(?:오전|오후)\s*\d{1,2}:\d{2}\]\s*/, "") // 카카오톡 대화 내보내기 앞머리
    .replace(/^[\s\-•*·▪■□○●>]+/, "")
    .replace(/^\d{1,2}[.)]\s+(?=[월화수목금토일평주매(])/, "")
    .replace(/[(]([^()]*)[)]/g, (x, y) => (findRanges(y)?.[0]?.matched === y.trim() ? ` ${y} ` : x)) // 「지민(9-14)」
    .replace(DAY_PAREN, " $1 ")
    .trim()
    .replace(DATE_DAY, "$1")
    .trim();
  let owner = null;
  const own = t.match(/^([^\s:,]+)(?:\s*:\s*|\s+)(.*)$/);
  if (own && !DAY_HEAD.test(t) && DAY_HEAD.test(own[2])) {
    owner = sameName(own[1], staffNames); // 「지민: 월 9-14, 수 18-23」
    if (!owner) return null;
    t = own[2];
  }
  // 괄호 속 말에 든 요일과 쉼표는 나눌 때 보지 않는다
  const kept = [];
  const hide = (x) => x.replace(/[(][^)]*[)]?/g, (y) => ` \u0001${String.fromCharCode(0xe000 + kept.push(y) - 1)} `);
  const show = (x) => x.replace(/\u0001([-])/g, (_, c) => kept[c.charCodeAt(0) - 0xe000]);
  const chunks = [];
  if (DAY_HEAD.test(t)) {
    const marks = [...t.replace(/[(][^)]*[)]?/g, (y) => `(${"_".repeat(y.length - 1)}`).matchAll(DAY_IN)].map((m) => ({ days: m[2], at: m.index + m[1].length, to: m.index + m[0].length }));
    marks.forEach((m, i) => chunks.push({ days: parseDays(m.days), body: t.slice(m.to, marks[i + 1]?.at).replace(DATE_AFTER, " ") }));
  } else if (heading) chunks.push({ days: heading, body: t });
  if (!chunks.length || chunks.some((c) => !c.days)) return null;
  if (chunks.length === 1 && !owner && !trimSep(chunks[0].body)) return { heading: chunks[0].days };
  const out = [];
  for (const { days, body } of chunks) {
    if (GONE.test((findRanges(body) ?? []).reduceRight((x, r) => `${x.slice(0, r.at)} ${x.slice(r.to)}`, body).replace(/[(][^)]{3,}[)]/g, ""))) return null;
    const pairs = pairUp(hide(body));
    if (!pairs) return null;
    for (const r of pairs) {
      let skill = null;
      const cut = (x) => show(x).replace(/\[([^\]]+)\]/g, (_, k) => ((skill ??= k.trim()), " ")).trim();
      const [head, tail] = [cut(r.head), cut(r.tail)];
      out.push({ days, start: r.start, end: r.end, head, tail, owner, skill, guess: r.guess ? r.matched : null });
    }
  }
  return { out };
}

/** 이름 글을 낱말로 나눠 자리·메모를 빼 둔다. 이름일 수 없는 숫자나 기호가 남으면 null */
function readWords(r, staffNames) {
  const notes = [];
  const groups = [];
  for (const side of ["head", "tail"]) {
    const text = r[side].replace(/[(][^)]*[)]?/g, (x) => (notes.push(x), " "));
    for (const g of text.split(SEP)) {
      const words = [];
      for (const raw of g.split(/\s+/)) {
        const w = raw.replace(/^[-:=*_]+|[-:=*_.!]+$/g, "");
        if (!w || /^(님|씨)$/.test(w)) continue;
        if (staffNames.includes(w) || OPEN.test(w)) words.push(w);
        else if (PLACE.test(w)) r.skill ??= w;
        else if (MEMO.test(w) || /(요|니다)$/.test(w) || (staffNames.length && /^\d+(분|시간)/.test(w))) notes.push(w);
        else if (/^[가-힣A-Za-z][가-힣A-Za-z0-9]*$/.test(w)) words.push(w);
        else return null;
      }
      if (words.length) groups.push({ side, words });
    }
  }
  return { r, notes, groups };
}

/** 근무표 글 → 근무 목록. 직원 이름을 함께 주면 그 이름을 기준으로 읽고, 이름이 아닌 말은 메모로 빼 둔다. */
export function parseRoster(text, staffNames = []) {
  const unread = [];
  const memos = [];
  const guessed = [];
  const spaced = [];
  const lines = [];
  let heading = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const r = readLine(line, { staffNames, heading });
    if (r?.heading) heading = r.heading;
    else if (DAY_HEAD.test(tidy(line).trim()) || !r) heading = null; // 다음 줄이 어느 요일인지 모르게 되면 물어본다
    if (r?.heading) lines.push({ line: line.trim(), headingOnly: true });
    else {
      if (lines.at(-1)?.headingOnly) lines.at(-1).used = !!r;
      lines.push({ line: line.trim(), rows: r && !r.out.some((x) => OFF.test(`${x.head} ${x.tail}`)) ? r.out.map((x) => readWords(x, staffNames)) : null });
    }
  }
  for (const x of lines) if (!x.headingOnly && x.rows?.some((r) => !r)) x.rows = null;
  // 한 번이라도 혼자 적힌 말은 이름으로 믿고, 이름 옆에 붙은 다른 말은 메모로 본다
  const solo = new Set([...staffNames, ...lines.flatMap((x) => (x.rows ?? []).flatMap((r) => r.groups.filter((g) => g.words.length === 1).map((g) => bare(g.words[0]))))]);
  const shifts = [];
  for (const { line, rows, headingOnly, used } of lines) {
    if (headingOnly) {
      if (!used) unread.push(line);
      continue;
    }
    const notes = [];
    const pairs = [];
    const add = [];
    for (const { r, notes: n, groups } of rows ?? []) {
      notes.push(...n);
      const names = { head: [], tail: [] };
      if (r.owner) names.tail.push(r.owner);
      for (const { side, words } of groups) {
        const known = words.map((w) => (OPEN.test(w) ? w : sameName(w, staffNames) ?? (solo.has(bare(w)) ? bare(w) : null)));
        if (known.some(Boolean)) words.forEach((w, i) => (known[i] ? names[side].push(known[i]) : notes.push(w)));
        else if (staffNames.length || r.owner) notes.push(...words);
        else {
          names[side].push(...words.map(bare));
          if (words.length > 1) pairs.push(words.join(" "));
        }
      }
      // 시간 앞뒤에 다른 이름이 있거나 「지민: 월 9-14 서준」이면 누구 근무인지 알 수 없다
      const all = [...new Set([...names.head, ...names.tail])];
      if (!all.length || (names.head.length && names.tail.length) || (r.owner && all.length > 1)) {
        add.length = 0;
        add.push(null);
        break;
      }
      add.push({ r, names: all });
    }
    if (!add.length || add.includes(null)) {
      unread.push(line);
      continue;
    }
    if (notes.length) memos.push({ line, words: notes });
    if (pairs.length) spaced.push({ line, words: pairs });
    for (const { r, names } of add) {
      for (const d of r.days) {
        if (r.guess && d === r.days[0]) guessed.push({ text: r.guess, as: rangeText(d * DAY + r.start, d * DAY + r.end).slice(2) });
        for (const n of names) shifts.push({ name: OPEN.test(n) ? null : n, start: d * DAY + r.start, end: d * DAY + r.end, skill: r.skill });
      }
    }
  }
  // 같은 사람이 같은 때 두 번 적혀 있으면 한 번만 세고 물어본다
  const twice = [];
  for (let i = shifts.length - 1; i > 0; i--) {
    const s = shifts[i];
    const o = s.name && shifts.slice(0, i).find((x) => x.name === s.name && x.start < s.end && s.start < x.end);
    if (!o) continue;
    const same = o.start === s.start && o.end === s.end;
    twice.push(`${s.name} 님 ${rangeText(o.start, o.end)}${same ? "(두 번 적혀 있어 한 번만 셌습니다)" : `와 ${rangeText(s.start, s.end)}`}`);
    if (same) {
      o.skill ??= s.skill;
      shifts.splice(i, 1);
    }
  }
  if (!shifts.length) {
    throw new InputError("근무표에서 근무를 한 줄도 읽지 못했습니다. 「월 09:00-14:00 지민」처럼 한 줄에 한 근무씩 적어 주세요.");
  }
  shifts.sort((a, b) => a.start - b.start || a.end - b.end || String(a.name).localeCompare(String(b.name), "ko"));
  return { shifts, unread, memos, guessed, spaced, twice: twice.reverse() };
}

/** 필요한 자리 글 「월-금 18:00-23:00 1명 [마감]」 → 자리 목록 */
export function parseNeeds(text) {
  const slots = [];
  const unread = [];
  const guessed = [];
  let heading = null;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const r = readLine(line, { heading });
    if (r?.heading) {
      heading = r.heading;
      continue;
    }
    const rows = (r?.out ?? []).map((x) => {
      let text = ` ${x.head} ${x.tail} `;
      const n = [...text.matchAll(/(\d+)\s*(?:명|인)(?=\s)/g)];
      text = text.replace(/(\d+)\s*(?:명|인)(?=\s)/g, " ").replace(/직원|알바|필요|[\s,]/g, (w) => (w.trim() && w !== "," ? "" : " "));
      const words = text.split(/\s+/).filter(Boolean);
      const place = words.filter((w) => PLACE.test(w));
      return n.length > 1 || words.length > place.length || place.length > 1 ? null : { ...x, skill: x.skill ?? place[0] ?? null, n: Number(n[0]?.[1] ?? 1) };
    });
    if (!rows.length || rows.includes(null)) {
      unread.push(line.trim());
      heading = null;
      continue;
    }
    if (DAY_HEAD.test(tidy(line).trim())) heading = null;
    for (const x of rows) {
      if (x.n < 1 || x.n > 10) throw new InputError(`「${line.trim()}」의 사람 수는 1명에서 10명까지 됩니다.`);
      if (x.guess) guessed.push({ text: x.guess, as: `${clock(x.start)}-${clock(x.end)}` });
      for (const d of x.days) for (let i = 0; i < x.n; i++) slots.push({ start: d * DAY + x.start, end: d * DAY + x.end, skill: x.skill });
    }
  }
  if (!slots.length) throw new InputError("필요한 자리를 읽지 못했습니다. 「월-금 09:00-14:00 2명」처럼 적어 주세요.");
  if (slots.length > 120) throw new InputError(`자리가 ${slots.length}개입니다. 한 번에 120개까지 짤 수 있습니다.`);
  slots.sort((a, b) => a.start - b.start || a.end - b.end);
  return { slots, unread, guessed };
}

/** 같은 시간·같은 자리 사람을 한 줄로 묶어 쓴다. parseRoster로 다시 읽을 수 있다. */
export function formatRoster(shifts) {
  const rows = new Map();
  for (const s of shifts) {
    const k = `${s.start}|${s.end}|${s.skill ?? ""}`;
    if (!rows.has(k)) rows.set(k, { ...s, names: [] });
    rows.get(k).names.push(s.name ?? "빈자리");
  }
  return [...rows.values()]
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((r) => `${DAYS[Math.floor(r.start / DAY)]} ${clock(r.start)}-${clock(r.end)} ${r.names.sort((a, b) => a.localeCompare(b, "ko")).join(", ")}${r.skill ? ` [${r.skill}]` : ""}`)
    .join("\n");
}

/** 직원 정보와 근무표에 나온 이름을 합친다. 근무표에만 있는 사람은 「가능 시간 모름」으로 둔다. */
export function buildStaff(staffInput, shifts = []) {
  const map = new Map();
  for (const p of staffInput ?? []) {
    const name = bare(p.name);
    if (!name) throw new InputError("직원 이름이 빈 칸입니다.");
    if (map.has(name)) throw new InputError(`「${name}」 이름이 두 번 나옵니다. 「지민A」「지민B」처럼 나눠 적어 주세요.`);
    if (p.contract_hours !== undefined && p.contract_hours !== null && (p.contract_hours < 0 || p.contract_hours > 52)) {
      throw new InputError(`${name} 님의 계약 시간(주 ${p.contract_hours}시간)을 확인해 주세요. 한 주 시간으로 적습니다.`);
    }
    if (p.wage !== undefined && p.wage !== null && !(p.wage >= 0 && p.wage <= 1000000)) throw new InputError(`${name} 님의 시급 ${p.wage}원을 확인해 주세요.`);
    map.set(name, {
      name,
      can: parseWindows(p.can, `${name} 님의`),
      cannot: parseWindows(p.cannot, `${name} 님의`) ?? [],
      contract: p.contract_hours ?? null,
      wage: p.wage ?? null,
      minor: !!p.minor,
      skills: (p.skills ?? []).map((x) => String(x).trim()).filter(Boolean),
    });
  }
  for (const s of shifts) {
    if (s.name && !map.has(s.name)) {
      map.set(s.name, { name: s.name, can: null, cannot: [], contract: null, wage: null, minor: false, skills: [], implied: true, unlisted: !!staffInput?.length });
    }
  }
  const list = [...map.values()];
  // 근무표에서 그 자리를 이미 맡고 있는 사람은 그 일을 할 줄 아는 사람으로 본다.
  for (const s of shifts) if (s.name && s.skill && !map.get(s.name).skills.includes(s.skill)) map.get(s.name).skills.push(s.skill);
  if (list.length > 40) throw new InputError("직원은 40명까지 넣을 수 있습니다.");
  return list;
}
