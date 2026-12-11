// 요일·시간 글을 「월요일 0시부터 몇 분」 숫자로 바꾸고 되돌린다. 브라우저와 서버가 같은 파일을 쓴다.
export const DAYS = ["월", "화", "수", "목", "금", "토", "일"];
export const DAY = 1440;
export const WEEK = DAY * 7;

export class InputError extends Error {}

export function parseDays(text) {
  const t = text.replace(/요일/g, "").replace(/\s/g, "");
  if (t === "평일") return [0, 1, 2, 3, 4];
  if (t === "주말") return [5, 6];
  if (t === "매일") return [0, 1, 2, 3, 4, 5, 6];
  const range = t.match(/^([월화수목금토일])[-~–]([월화수목금토일])$/);
  if (range) {
    const a = DAYS.indexOf(range[1]);
    const b = DAYS.indexOf(range[2]);
    const out = [];
    for (let d = a; ; d = (d + 1) % 7) {
      out.push(d);
      if (d === b) break;
    }
    return out;
  }
  const chars = [...t.replace(/[,·/]/g, "")];
  if (!chars.length || chars.some((c) => !DAYS.includes(c))) return null;
  return [...new Set(chars.map((c) => DAYS.indexOf(c)))];
}

/** 카톡·엑셀에서 붙여 넣은 글의 전각 글자, 여러 가지 줄표, AM·PM, 초 단위를 한 모양으로 맞춘다. */
export function tidy(text) {
  return String(text ?? "")
    .replace(/[ㅡ―—–−‒‐‑－]/g, "-")
    .normalize("NFKC")
    .replace(/[∼〜～]/g, "~")
    .replace(/[​-‍⁠﻿]/g, "")
    .replace(/[^\S\n\t]/g, " ")
    .replace(/(\d{1,2}:\d{2}):00(?!\d)/g, "$1")
    .replace(/(^|[^\d:.])(\d{1,2}(?::\d{2})?)\s*([ap])\.?m\b\.?/gi, (_, x, t, h) => `${x}${h.toLowerCase() === "a" ? "오전" : "오후"} ${t}`)
    .replace(/(\d{1,2}:\d{2})\t+(?=\d{1,2}:\d{2}(?!\d))/g, "$1-"); // 엑셀에서 시작과 끝을 다른 칸에 적은 것
}

const HALF = "오전|오후|새벽|아침|점심|낮|저녁|밤";
const CLOCK = String.raw`(?:(?:${HALF})\s*)?(?:\d{1,2}[:.]\d{2}(?!\d)|\d{1,2}시(?:\s*(?:\d{1,2}분|반))?|\d{3,4}(?!\d)|\d{1,2}(?!\d))|정오|자정`;
const ONE = new RegExp(String.raw`^(?:(${HALF})\s*)?(\d{1,2})(?:[:.]?(\d{2})|시(?:\s*(\d{1,2})분|\s*(반))?)?$`);
const TIME_RANGE = new RegExp(String.raw`(${CLOCK})\s*(?:-|~|부터)\s*(${CLOCK})(?:까지)?`, "g");

/** 시각 글을 {분, 오전·오후를 적었는지, 앞에 0을 붙였는지}로 읽는다. 「밤 1시」는 다음 날 새벽이라 25시로 본다. */
function readClock(text) {
  const t = tidy(text).trim();
  if (t === "정오") return { min: 720, half: true };
  if (t === "자정") return { min: DAY, half: true };
  const m = t.match(ONE);
  if (!m) return null;
  let h = Number(m[2]);
  const min = m[5] ? 30 : Number(m[3] ?? m[4] ?? 0);
  if (min > 59 || h > 30) return null;
  const half = m[1];
  if (half) {
    if (h > 24) return null;
    if (/오전|새벽|아침/.test(half)) {
      if (h > 12) return null;
      h %= 12;
    } else if (half === "밤") h = h === 12 ? 24 : h <= 5 ? h + 24 : h < 12 ? h + 12 : h;
    else if (h < 12 && !(/낮|점심/.test(half) && h >= 10)) h += 12;
  }
  return { min: h * 60 + min, half: !!half, zero: m[2].length === 2 && m[2][0] === "0" };
}
export function parseClock(text) {
  return readClock(text)?.min ?? null;
}

/** 「18:00-23:00」「오후 6시-11시」 → {start, end}. 끝이 시작보다 이르면 다음 날 새벽으로 본다. guess는 짐작해서 읽은 것. */
function toRange(from, to) {
  const a = readClock(from);
  const b = readClock(to);
  if (!a || !b || a.min >= DAY) return null;
  const start = a.min;
  let end = b.min;
  let guess = false;
  const short = !b.half && !b.zero && b.min < 780; // 「3시」처럼 오전·오후를 안 적은 끝 시각
  if (!a.half && !a.zero && start < 360 && start > 0 && short) return null; // 「2-6」은 새벽인지 오후인지 알 수 없다
  if (a.half && short) {
    while (end <= start) end += 720;
  } else {
    if (end === start) return null;
    if (end < start) end += DAY;
    if (short && end - start > 720 && b.min + 720 > start) {
      end = b.min + 720;
      guess = true;
    } else if (!a.half && !a.zero && start < 540 && short) guess = true;
  }
  if (end <= start || end - start > DAY) return null;
  return { start, end, guess };
}

/** 글에 있는 시간을 모두 찾는다. 「9.5-14」 「9-14-18」처럼 앞뒤에 숫자가 더 붙어 하나라도 확실하지 않으면 null */
export function findRanges(text) {
  const out = [];
  for (const m of tidy(text).matchAll(TIME_RANGE)) {
    const at = m.index;
    const to = at + m[0].length;
    const r = /[\d:.]$|[-~]\s*$/.test(m.input.slice(0, at)) || /^(?:[\d:]|\.\d|\s*[-~]\s*\d|h(?![a-z])|[분반시](?![가-힣]))/i.test(m.input.slice(to)) ? null : toRange(m[1], m[2]);
    if (!r) return null;
    out.push({ ...r, matched: m[0], at, to });
  }
  return out;
}

/** 시간이 딱 하나 있는 글을 읽는다. */
export function parseRange(text) {
  if (/종일|하루/.test(text)) return { start: 0, end: DAY, all: true };
  const r = findRanges(text);
  return r?.length === 1 ? r[0] : null;
}

const DAYWORD = "[월화수목금토일](?:요일)?";
export const DAYLIST = String.raw`(?:평일|주말|매일|${DAYWORD}(?:\s*[-~,·/]?\s*${DAYWORD})*)`;

/** 「월-금 17-23, 토일 종일」 → [{start,end}] (주 단위 분). 빈 글이면 null(모름). */
export function parseWindows(text, who = "") {
  if (text === undefined || text === null) return null;
  const s = String(text).trim();
  if (!s || /^(모름|미정|-)$/.test(s)) return null;
  if (/^(항상|언제나|다\s*가능|전부|상관\s*없음)$/.test(s)) return [{ start: 0, end: WEEK + DAY }];
  const out = [];
  const allDay = [];
  const stop = (part, why) => {
    throw new InputError(`${who} 가능 시간 「${part}」${why} 「월-금 17:00-23:00, 토일 종일」처럼 적어 주세요.`);
  };
  let days = null;
  let alone = null; // 시간 없이 요일만 적은 앞 칸
  // 「월, 수, 금 9-14」는 세 요일에 같은 시간이다
  const t = tidy(s).replace(new RegExp(String.raw`(^|[,;\n]\s*)(${DAYWORD}(?:\s*,\s*${DAYWORD})+)(?=\s|\d|$)`, "g"), (_, x, d) => x + d.replace(/\s*,\s*/g, ""));
  for (const raw of t.split(/[,;\n/|]+|(?<=\S)\s+(?=(?:[월화수목금토일](?:요일)?|평일|주말|매일)(?:\s*[-~]?\s*[월화수목금토일])*(?:요일)?\s*(?:\d|종일|오전|오후|저녁|밤|낮|아침))/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(new RegExp(`^(${DAYLIST})(?=[\\s\\d:]|종일|오|저|밤|낮|아|$)[\\s:]*(.*)$`));
    const d = m && parseDays(m[1]);
    const rest = d ? m[2].trim() : part;
    if (d) days = d;
    if (!days) stop(part, "에서 요일을 찾지 못했습니다.");
    const found = findRanges(rest);
    const left = (found ?? []).reduceRight((x, r) => x.slice(0, r.at) + " " + x.slice(r.to), rest).replace(/종일|하루\s*다|가능(?:해요|합니다)?|다\s*돼요|[\s:]/g, "");
    const all = !rest || (!found?.length && /종일|하루/.test(rest));
    if (!found || (!found.length && !all)) stop(part, "에서 시간을 읽지 못했습니다.");
    if (left) stop(part, `에 「${left}」라는 말이 있어 읽지 않았습니다. 되는 시간만 남겨 주세요.`);
    if (alone && d && found.length) stop(`${alone}, ${part}`, `에서 「${alone}」 쪽이 하루 종일인지 뒤 시간과 같은지 알 수 없습니다.`);
    alone = rest ? null : part;
    for (const r of all ? [{ start: 0, end: DAY }] : found) for (const x of days) out.push({ start: x * DAY + r.start, end: x * DAY + r.end });
    if (all) allDay.push(...days);
  }
  return Object.assign(merge(out), { allDay });
}

export function merge(list) {
  const s = [...list].sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const x of s) {
    const last = out[out.length - 1];
    if (last && x.start <= last.end) last.end = Math.max(last.end, x.end);
    else out.push({ start: x.start, end: x.end });
  }
  return out;
}


/** 이 시간이 가능한 시간 안에 드는가. 「금 종일」은 금요일에 시작해 다음 날 아침 6시 전에 끝나는 근무까지 된다고 본다. */
export function within(can, s, e) {
  if (can.some((w) => w.start <= s && w.end >= e)) return true;
  const d = Math.floor(s / DAY);
  if (can.allDay?.includes(d % 7) && e <= (d + 1) * DAY + 360) return true;
  // 일요일 밤에서 월요일 새벽으로 넘어가면 그 주 월요일 새벽이 되는지 본다
  return e > WEEK && can.some((w) => w.start <= s && w.end >= WEEK) && can.some((w) => w.start <= 0 && w.end >= e - WEEK);
}
export const overlap = (aS, aE, bS, bE) => Math.max(0, Math.min(aE, bE) - Math.max(aS, bS));

export function clock(min) {
  const m = ((min % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
export const dayOf = (min) => DAYS[Math.floor(min / DAY) % 7];
export const rangeText = (s, e) => `${dayOf(s)} ${clock(s)}-${clock(e)}`;

export function hoursText(min) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

/** week_of(그 주 월요일, YYYY-MM-DD)를 받아 요일별 날짜를 만든다. 월요일이 아니면 그 주 월요일로 옮긴다. */
export function weekDates(weekOf) {
  if (!weekOf) return null;
  const m = String(weekOf).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new InputError("week_of는 2026-12-07처럼 적어 주세요.");
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== +m[3] || d.getUTCMonth() !== +m[2] - 1) throw new InputError(`week_of 「${weekOf}」는 없는 날짜입니다.`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(d.getTime() + i * 86400000);
    return { iso: x.toISOString().slice(0, 10), month: x.getUTCMonth() + 1, day: x.getUTCDate() };
  });
}

export function dateText(min, dates) {
  const i = Math.floor(min / DAY) % 7;
  return dates ? `${dates[i].month}월 ${dates[i].day}일(${DAYS[i]})` : `${DAYS[i]}요일`;
}
