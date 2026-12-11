import { SAMPLE } from "/engine/sample.js";
import { checkRoster, clock, confirmCover, coverPlans, dateText, hoursText, parseRoster, rangeText, weekDates, DAY, DAYS } from "/engine/index.js";

const $ = (id) => document.getElementById(id);
const KEY = "shift-cover-shop";
const won = (n) => `${n.toLocaleString("ko-KR")}원`;

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k in n && typeof v !== "string") n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}

function staffToText(staff) {
  return staff
    .map((p) => [`${p.name}: ${p.can ?? "모름"}`, p.contract_hours !== undefined ? `${p.contract_hours}시간` : null, p.wage ? `${p.wage}원` : null, p.skills?.length ? p.skills.join(" ") : null, p.minor ? "미성년" : null].filter(Boolean).join(" / "))
    .join("\n");
}
function textToStaff(text) {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [head, ...rest] = l.split("/").map((x) => x.trim());
    const i = head.search(/[:：]/);
    const p = { name: (i < 0 ? head : head.slice(0, i)).trim(), can: i < 0 ? undefined : head.slice(i + 1).trim(), skills: [] };
    for (const x of rest) {
      if (/^\d+(\.\d+)?\s*시간$/.test(x)) p.contract_hours = parseFloat(x);
      else if (/^[\d,]+\s*원$/.test(x)) p.wage = Number(x.replace(/[^\d]/g, ""));
      else if (x === "미성년") p.minor = true;
      else p.skills.push(...x.split(/\s+/).filter(Boolean));
    }
    return p;
  });
}

const START = { shop: SAMPLE, absent: { name: "서준", when: "수 18:00" }, now: "수 14:30" };
let state;

function begin(shop, absent = null, now = null) {
  state = { shop, absent, now, declined: [], open: 0, done: null, before: null };
  $("roster").value = shop.roster;
  $("staff").value = staffToText(shop.staff);
  $("week").value = shop.week_of ?? "";
  $("daily").value = shop.daily_average ?? "";
  render();
}
const input = () => ({ ...state.shop, absent_name: state.absent.name, absent_when: state.absent.when, declined: state.declined, now: state.now ?? undefined });

const names = () => state.shop.staff.map((p) => p.name);
const askList = (q) => !q.length ? "" : el("div", { class: "asks" }, el("h3", {}, "확인해 주세요"), el("ul", { class: "warn" }, ...q.map((x) => el("li", {}, x))));

/* 근무표 그림 */
function drawGrid(plans) {
  const { shifts } = parseRoster(state.shop.roster, names());
  const dates = weekDates(state.shop.week_of || null);
  const from = Math.floor(Math.min(...shifts.map((s) => s.start % DAY)) / 60);
  const to = Math.ceil(Math.max(...shifts.map((s) => s.end - Math.floor(s.start / DAY) * DAY)) / 60);
  const grid = $("grid");
  grid.replaceChildren();
  grid.style.setProperty("--n", to - from);
  const out = state.absent && !state.done ? state.absent : null;
  const plan = out && plans ? plans[state.open] : null;
  const outDay = out ? DAYS.indexOf(out.when[0]) : -1;
  grid.append(el("div"));
  DAYS.forEach((d, i) => grid.append(el("div", { class: "dayname" }, d, dates ? el("span", {}, `${dates[i].month}/${dates[i].day}`) : "")));
  const hours = el("div", { class: "hours", "aria-hidden": "true" });
  for (let h = from + 1; h < to; h += 2) {
    const i = el("i", {}, String(h % 24));
    i.style.top = `calc(${h - from} * var(--hour))`;
    hours.append(i);
  }
  grid.append(hours);
  DAYS.forEach((_, d) => {
    const col = el("div", { class: `col${d === outDay ? " today" : ""}` });
    const list = shifts.filter((s) => Math.floor(s.start / DAY) === d).map((s) => ({ ...s, cls: "" }));
    for (const s of list) if (out && s.name === out.name && clock(s.start) === out.when.split(" ")[1] && d === outDay) s.cls = "out";
    // 방금 바꾼 칸은 초록으로 남긴다
    if (state.done) for (const s of list) if (!parseRoster(state.before.roster, names()).shifts.some((b) => b.name === s.name && b.start <= s.start && b.end >= s.end)) s.cls = "new";
    if (plan) {
      const add = plan.parts.map((x) => ({ name: x.name, at: out.when[0], from: x.from, to: x.to, was: out.name }));
      if (plan.swap) {
        const [day, r] = plan.swap.when.split(" ");
        add.push({ name: out.name, at: day, from: r.split("-")[0], to: r.split("-")[1], was: plan.swap.name });
        for (const s of list) if (rangeText(s.start, s.end) === plan.swap.when && s.name === plan.swap.name) s.cls = "hide";
      }
      for (const a of add) {
        if (DAYS.indexOf(a.at) !== d) continue;
        const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
        const s = d * DAY + m(a.from);
        let e = d * DAY + m(a.to);
        if (e <= s) e += DAY;
        list.push({ name: a.name, start: s, end: e, cls: "new", was: a.was });
      }
      if (d === outDay) for (const s of list) if (s.cls === "out") s.cls = "hide";
    }
    const shown = list.filter((s) => s.cls !== "hide").sort((a, b) => a.start - b.start || a.end - b.end);
    // 시간이 겹치는 근무는 나란히 놓는다
    const lanes = [];
    for (const s of shown) {
      let k = lanes.findIndex((end) => end <= s.start);
      if (k < 0) k = lanes.push(0) - 1;
      lanes[k] = s.end;
      s.lane = k;
    }
    for (const s of shown) {
      const peers = shown.filter((x) => x.start < s.end && x.end > s.start);
      const wide = Math.max(...peers.map((x) => x.lane)) + 1;
      const label = `${dateText(s.start, dates)} ${clock(s.start)}부터 ${clock(s.end)}까지 ${s.name ?? "빈자리"}`;
      const body = [s.was && el("s", {}, s.was), el("b", {}, s.name ?? "빈자리"), el("small", {}, clock(s.start)), el("small", {}, `~${clock(s.end)}`), s.skill && el("small", {}, s.skill)];
      const node = s.cls === "new" || !s.name
        ? el("div", { class: `shift ${s.name ? s.cls : "gap"}`, role: "img", "aria-label": s.cls === "new" ? `${label}, 바뀔 근무` : label }, ...body)
        : el("button", { type: "button", class: `shift ${s.cls}`, "aria-label": `${label}. 못 나온다고 하기`, onclick: () => choose(s) }, ...body);
      if (wide > 1) node.classList.add("half");
      node.style.top = `calc(${(s.start - d * DAY) / 60 - from} * var(--hour) + 1px)`;
      node.style.height = `calc(${(s.end - s.start) / 60} * var(--hour) - 2px)`;
      node.style.left = `${(s.lane / wide) * 100}%`;
      node.style.width = `${100 / wide}%`;
      col.append(node);
    }
    grid.append(col);
  });
}

function choose(s) {
  state.absent = { name: s.name, when: `${DAYS[Math.floor(s.start / DAY)]} ${clock(s.start)}` };
  state.declined = [];
  state.open = 0;
  state.done = null;
  state.now = null;
  render();
  if (matchMedia("(max-width: 860px)").matches) $("side").scrollIntoView({ behavior: "smooth" });
}

function copyButton(text, label = "글 복사") {
  const b = el("button", { type: "button", class: "copy" }, label);
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = "복사했습니다";
    } catch {
      b.textContent = "글을 길게 눌러 복사해 주세요";
    }
    setTimeout(() => (b.textContent = label), 2000);
  });
  return b;
}

/* 오른쪽: 할 일 */
function render() {
  const side = $("side");
  if (state.done) return renderDone(side);
  if (!state.absent) {
    drawGrid(null);
    $("board-hint").textContent = "못 나오는 사람의 근무를 누르세요.";
    return renderCheck(side);
  }
  const r = coverPlans(input());
  const { plans, cannot } = r.data;
  state.open = Math.min(state.open, Math.max(0, plans.length - 1));
  drawGrid(plans.length ? plans : null);
  $("board-hint").textContent = plans.length ? "초록 칸은 고른 방법대로 바뀔 근무입니다." : "이 자리는 아직 비어 있습니다.";
  const a = r.absentShift;
  const dates = weekDates(state.shop.week_of || null);
  side.replaceChildren(
    el("div", { class: "msg" }, el("p", {}, `${a.name}${state.now ? `, ${state.now}` : ""}`), el("p", { class: "bubble" }, state.now ? "사장님, 저 오늘 못 가요. 열이 많이 나요." : `사장님, 저 ${DAYS[Math.floor(a.start / DAY)]}요일에 못 가요.`)),
    el("h2", {}, `${dateText(a.start, dates)} ${clock(a.start)}-${clock(a.end)}${a.skill ? ` ${a.skill}` : ""} 자리를 ${plans.length ? "이렇게 메울 수 있습니다" : "지금 직원으로는 메울 수 없습니다"}`),
    el("p", { class: "lede" }, plans.length ? "위에서부터 물어보세요. 좋다는 답을 받은 뒤에 근무표를 바꿉니다." : "영업시간을 줄이거나 사장님이 직접 나오셔야 합니다."),
    plans.length > 0 && planList(plans),
    cannot.length > 0 && el("details", { class: "no", open: !plans.length }, el("summary", {}, `혼자 다 맡을 수 없는 ${cannot.length}명과 까닭`), el("ul", {}, ...cannot.map((c) => el("li", {}, `${c.name}: ${c.why.join(", ")}`)))),
    askList(r.data.ask_user),
    el("h3", {}, "급여 계산"),
    el("p", { class: "small" }, `${r.data.shop.text} 급여는 시급과 근무 시간으로 어림한 값이고 주휴수당은 넣지 않았습니다.`),
    el("button", { type: "button", class: "plain", onclick: () => { state.absent = null; render(); } }, "근무표로 돌아가기"),
  );
}

function planList(plans) {
  return el(
    "ol",
    { class: "plans" },
    ...plans.map((p, i) => {
      const pay = p.pay_change;
      const open = i === state.open;
      const who = p.parts.map((x) => x.name).join(" + ");
      const kind = p.kind === "통째로" ? `${p.parts[0].from}-${p.parts[0].to} 통째로 대신` : p.kind === "나눠서" ? p.parts.map((x) => `${x.name} ${x.from}-${x.to}`).join(", ") : `${p.swap.name} 님 ${p.swap.when} 근무와 맞바꾸기`;
      const li = el("li", {}, el("button", { type: "button", class: "pick", "aria-expanded": String(open), onclick: () => { state.open = i; render(); document.querySelectorAll(".pick")[i].focus(); } }, el("b", {}, who), el("span", { class: "pay" }, pay ? `급여 ${pay > 0 ? "+" : "-"}${won(Math.abs(pay))}` : "급여 그대로"), el("span", { class: "kind" }, kind)));
      if (open) {
        li.append(
          el(
            "div",
            { class: "detail" },
            el("ul", {}, ...p.why.map((w) => el("li", {}, w)), ...p.notes.map((w) => el("li", { class: "note" }, w))),
            ...p.messages.map((m) => el("div", {}, el("div", { class: "send-head" }, el("h3", {}, `${m.to} 님께 보낼 카톡`), copyButton(m.text)), el("p", { class: "send" }, m.text))),
            el(
              "div",
              { class: "row" },
              el("button", { type: "button", class: "main", onclick: () => agree(p) }, p.parts.length > 1 ? "두 분 다 좋대요" : "좋대요, 근무표 바꾸기"),
              ...p.parts.map((x) => el("button", { type: "button", class: "plain", onclick: () => { state.declined.push(x.name); state.open = 0; render(); $("side").querySelector("h2").scrollIntoView({ block: "nearest" }); } }, p.parts.length > 1 ? `${x.name} 님은 어렵대요` : "어렵대요")),
            ),
          ),
        );
      }
      return li;
    }),
  );
}

function agree(p) {
  const r = confirmCover({ ...input(), by: p.parts.map(({ name, from, to }) => ({ name, from, to })), swap: p.swap ? { name: p.swap.name, when: p.swap.when } : undefined });
  if (!r.data.ok) return;
  state.before = state.shop;
  state.shop = { ...state.shop, roster: r.data.roster };
  state.done = r.data;
  $("roster").value = r.data.roster;
  save();
  render();
  $("side").querySelector("h2").focus();
}

function renderDone(side) {
  drawGrid(null);
  $("board-hint").textContent = "근무표를 바꿨습니다.";
  side.replaceChildren(
    el("h2", { tabindex: "-1" }, `${state.absent.name} 님 자리를 메웠습니다`),
    el("div", { class: "send-head" }, el("h3", {}, "단톡방에 올릴 글"), copyButton(state.done.notice)),
    el("p", { class: "send" }, state.done.notice),
    el("div", { class: "row small" }, el("button", { type: "button", class: "main", onclick: () => { state.absent = null; state.done = null; render(); } }, "끝내기"), el("button", { type: "button", class: "plain", onclick: () => { state.shop = state.before; state.done = null; $("roster").value = state.shop.roster; save(); render(); } }, "되돌리기")),
  );
}

function renderCheck(side) {
  const r = checkRoster(state.shop);
  const line = (x) => el("li", {}, `${[x.who ? `${x.who} 님` : "", x.when].filter(Boolean).join(" ")}: ${x.text}${x.law ? ` (${x.law})` : ""}`);
  side.replaceChildren(
    el("h2", {}, r.data.fix.length ? `고쳐야 할 것 ${r.data.fix.length}가지` : r.data.ask_user.length ? "읽은 근무에서는 고칠 것이 없습니다" : "이번 주 근무표에 고쳐야 할 것은 없습니다"),
    askList(r.data.ask_user),
    !r.data.fix.length ? "" : el("ul", { class: "warn" }, ...r.data.fix.map(line)),
    el("ul", { class: "hourlist" }, ...r.data.hours.map((h) => el("li", {}, el("span", {}, h.name), el("span", {}, `${hoursText(h.hours * 60)}${h.contract !== null ? ` / 계약 ${h.contract}시간` : ""}`)))),
    !r.data.know.length ? "" : el("h3", {}, "알아둘 것"),
    !r.data.know.length ? "" : el("ul", { class: "warn" }, ...r.data.know.map(line)),
    el("p", { class: "small" }, r.data.shop.text),
  );
}

/* 우리 가게 근무표 */
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state.shop));
  } catch {
    /* 저장이 막힌 브라우저에서도 화면은 그대로 쓴다 */
  }
}
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  const shop = { roster: $("roster").value, staff: textToStaff($("staff").value), week_of: $("week").value || undefined, daily_average: $("daily").value ? Number($("daily").value) : undefined };
  try {
    checkRoster(shop);
  } catch (err) {
    $("error").textContent = err.message;
    return;
  }
  $("error").textContent = "";
  begin(shop);
  save();
  $("edit").open = false;
  scrollTo({ top: 0, behavior: "smooth" });
});
$("reset").addEventListener("click", () => {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* 위와 같음 */
  }
  $("error").textContent = "";
  begin(START.shop, START.absent, START.now);
});

let saved = null;
try {
  saved = JSON.parse(localStorage.getItem(KEY));
  if (saved) checkRoster(saved);
} catch {
  saved = null;
}
saved ? begin(saved) : begin(START.shop, START.absent, START.now);
