// 旭川市 振り返りすごろく
// マスのデータは data/<年>.json に分けている。年を足すときは DATA_FILES に追加する。
"use strict";
(() => {
  // ===== 設定 =====
  // 読み込めるデータ。URL の ?year=2026 で選べる。指定がなければ最後のもの
  const DATA_FILES = [
    { year: "2026", file: "data/2026.json" },
  ];
  // サイコロは「振る」と「止める」の2回押す。CPU の番は押して振り、この範囲（ミリ秒）のどこかで自動で止まる
  const CPU_STOP_MS = [800, 1500];
  const FACE_MS = 70; // 転がっている間に目が変わる間隔（ミリ秒）
  const STEP_MS = 200; // コマが1マス進む間隔（ミリ秒）
  const EFFECT_WAIT_MS = 900; // 止まったマスを見せてから、マスの指示で動き始めるまで（ミリ秒）
  const PLAYER_NAMES = ["あなた", "CPU"]; // 対戦相手の CPU は1人まで
  // 盤面の1行のマス数を決めるときの、1マスの最小の幅（px）
  const MIN_CELL_PX = 104;
  // マスの種類。event: 出来事（出典が必須） / holiday: 祝日・季節の話題 / free: 空白マス（ひと休み）
  const KINDS = ["event", "holiday", "free"];
  const FREE_TITLE = "ひと休み";
  const FREE_TEXT = "フリートークのマス。ここまでで気になった出来事や、自分の一年を振り返ろう。";

  const $ = (id) => document.getElementById(id);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, reduceMotion ? Math.min(ms, 60) : ms));

  let data = null; // { year, title, squares }
  let cells = []; // [スタート, ...マス, ゴール]
  let goal = 0; // ゴールのマス番号
  let st = null; // ゲームの状態

  // ===== データの読み込み =====
  function validate(d) {
    const errs = [];
    if (!d || typeof d !== "object") return ["JSON の中身がオブジェクトではありません"];
    if (typeof d.title !== "string" || !d.title) errs.push("title がありません");
    if (!Array.isArray(d.squares) || !d.squares.length) errs.push("squares（マスの配列）がありません");
    else {
      let lastMonth = 0;
      d.squares.forEach((s, i) => {
      const at = `${i + 1}マス目`;
      const kind = s.kind ?? "event";
      if (!KINDS.includes(kind)) errs.push(`${at}: kind は ${KINDS.join(" / ")} のどれかにしてください`);
      // 空白マス（free）は月・見出し・説明・出典を省ける。出来事（event）は出典が必須
      const needMonth = kind !== "free" || s.month != null;
      if (needMonth && (!Number.isInteger(s.month) || s.month < 1 || s.month > 12)) errs.push(`${at}: month は 1〜12 の整数にしてください`);
      if (kind !== "free" && (typeof s.title !== "string" || !s.title)) errs.push(`${at}: title がありません`);
      if (kind !== "free" && (typeof s.text !== "string" || !s.text)) errs.push(`${at}: text がありません`);
      const badRefs = (r) => !Array.isArray(r) || r.some((x) => !x || typeof x.t !== "string" || !/^https?:\/\//.test(x.u || ""));
      if (kind === "event" ? badRefs(s.refs) || !s.refs.length : s.refs != null && badRefs(s.refs))
        errs.push(`${at}: refs（出典）は { t: 表示名, u: URL } の配列にしてください`);
      if (Number.isInteger(s.month)) {
        if (s.month < lastMonth) errs.push(`${at}: 月の順に並べてください`);
        lastMonth = s.month;
      }
      if (s.effect != null) {
        const e = s.effect;
        const okMove = Number.isInteger(e.move) && e.move !== 0 && e.rest == null;
        const okRest = e.rest === 1 && e.move == null;
        if (!okMove && !okRest) errs.push(`${at}: effect は { move: 0以外の整数 } か { rest: 1 } にしてください`);
        if (typeof e.note !== "string" || !e.note) errs.push(`${at}: effect.note（指示の説明）がありません`);
      }
      });
    }
    return errs;
  }

  async function load() {
    const want = new URLSearchParams(location.search).get("year");
    const entry = DATA_FILES.find((f) => f.year === want) || DATA_FILES[DATA_FILES.length - 1];
    try {
      const res = await fetch(entry.file, { cache: "no-cache" });
      if (!res.ok) throw new Error(`${entry.file} を読み込めませんでした（${res.status}）`);
      const d = await res.json();
      const errs = validate(d);
      if (errs.length) {
        errs.forEach((e) => console.error(`[すごろく] ${entry.file}: ${e}`));
        throw new Error(`データの書式に誤りがあります：${errs.join(" / ")}`);
      }
      data = d;
    } catch (e) {
      $("loading").hidden = true;
      $("load-error").textContent = e.message;
      $("load-error").hidden = false;
      return;
    }
    cells = [{ start: true }, ...data.squares.map((s) => {
      const kind = s.kind ?? "event";
      return kind === "free" ? { ...s, kind, title: s.title || FREE_TITLE, text: s.text || FREE_TEXT } : { ...s, kind };
    }), { goal: true }];
    goal = cells.length - 1;
    document.title = data.title;
    $("title").textContent = data.title;
    $("year-a").textContent = data.year ?? entry.year;
    $("count").textContent = data.squares.length;
    $("loading").hidden = true;
    $("start-form").hidden = false;
    // マスの位置と鉄道の駅のマスを決める（四角に並べるときも、鉄道の駅のマスはこれで決める）
    if (window.SUGOROKU_SHAPE) track = trackLayout(window.SUGOROKU_SHAPE, data.squares);
  }

  // ===== 盤面 =====
  // 広い画面では、旭川市の輪郭（asahikawa-shape.js）の上にマスを右回りに並べ、旭川駅をスタートとゴールにする。
  // 狭い画面（スマホ）では四角に並べる。鉄道のショートカットは、どちらの並べ方でも同じマスで使える
  const SHAPE_MIN_PX = 640; // 盤面の入れ物の幅がこれ以上なら市の形にする
  const MINI_CELL_PX = 60; // マスがこれより小さいときは、見出しと月を出さず、番号と指示（+2 / -1 / 休）だけにする
  let track = null; // trackLayout() の結果
  // 鉄道：駅のマスにサイコロで止まったら、もう一度サイコロを振り、この目が出たら旭川駅を通って次の駅（なければゴール）まで乗る
  const RAIL_FACES = [5, 6];
  const RAIL_MIN_GAP = 5; // これより近い次の駅へは乗らず、その先の駅（またはゴール）まで乗る

  // 輪郭上の100か所をつないだ線から、マスの数だけ等間隔に位置を取る。スタートとゴールは旭川駅のそばに置く。
  // 市の境界どうしが近い所（くびれや入り江）ではマスが重なるので、重なるマスどうしを少しずつ押し離す。
  // 位置は横幅を 1 とした座標。size はマスの大きさ（同じ座標の単位）
  function trackLayout(shape, squares) {
    const n = squares.length;
    const slots = shape.track;
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const seg = slots.map((p, i) => dist(p, slots[(i + 1) % slots.length]));
    const total = seg.reduce((x, y) => x + y, 0);
    const pick = [];
    for (let k = 0, i = 0, acc = 0; k < n; k++) {
      const target = (k * total) / n;
      while (acc + seg[i] < target) acc += seg[i++];
      const a = slots[i], b = slots[(i + 1) % slots.length], f = (target - acc) / seg[i];
      pick.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    const size = (total / n) * 0.82;
    const sx = shape.station.x, sy = shape.station.y;
    const start = [sx - size * 0.62, sy], end = [sx + size * 0.62, sy];
    const home = pick.map((p) => p.slice());
    // マスは正方形なので、縦か横のどちらかで、中心どうしをこれ以上離す
    const need = size * 1.1;
    const all = [...pick, start, end]; // スタートとゴールは動かさない
    for (let it = 0; it < 500; it++) {
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < all.length; j++) {
          const dx = pick[i][0] - all[j][0], dy = pick[i][1] - all[j][1];
          const gap = Math.max(Math.abs(dx), Math.abs(dy));
          if (gap >= need) continue;
          const d = Math.hypot(dx, dy) || 1e-6;
          const f = ((need - gap) / d) * 0.3;
          const fixed = j >= n;
          pick[i][0] += dx * f * (fixed ? 2 : 1); pick[i][1] += dy * f * (fixed ? 2 : 1);
          if (!fixed) { all[j][0] -= dx * f; all[j][1] -= dy * f; }
        }
      }
      // もとの位置（輪郭の上）へ少しずつ戻す
      for (let i = 0; i < n; i++) {
        pick[i][0] += (home[i][0] - pick[i][0]) * 0.02;
        pick[i][1] += (home[i][1] - pick[i][1]) * 0.02;
      }
    }
    const pos = [start, ...pick, end];
    // 鉄道：境界の点にいちばん近い、指示のないマスを駅のマスにし、道順の順に並べる。乗った先（to）は次の駅か、ゴール（旭川駅）
    const rails = shape.rails.map((r) => {
      let best = 1, bd = Infinity;
      pick.forEach((p, k) => {
        const d = dist(p, [r.x, r.y]);
        if (d < bd && !squares[k].effect) { bd = d; best = k + 1; }
      });
      return { ...r, sq: best };
    }).sort((a, b) => a.sq - b.sq);
    for (const r of rails) {
      const next = rails.find((o) => o.sq >= r.sq + RAIL_MIN_GAP);
      r.to = next ? next.sq : n + 1;
      r.toName = next ? `${next.name}の駅` : `${shape.station.name}（ゴール）`;
    }
    return { pos, size, rails };
  }

  function railAt(idx) {
    return track?.rails.find((r) => r.sq === idx) || null;
  }

  function token(i) {
    const s = document.createElement("span");
    s.className = `tok s${i}`;
    s.style.setProperty("--c", `var(--p${i})`);
    s.title = PLAYER_NAMES[i];
    return s;
  }

  function effectLabel(e) {
    if (!e) return "";
    if (e.rest) return "1回休み";
    return e.move > 0 ? `${e.move}マス進む` : `${-e.move}マス戻る`;
  }
  // 小さいマス用の短い表示
  function effectShort(e) {
    if (!e) return "";
    if (e.rest) return "休";
    return e.move > 0 ? `+${e.move}` : `${e.move}`;
  }

  function makeTile(idx) {
    const c = cells[idx];
    const el = document.createElement("div");
    el.id = `sq${idx}`;
    el.className = "sq";
    if (c.start) { el.classList.add("start"); el.innerHTML = '<span class="big">スタート</span><span class="small">S</span>'; }
    else if (c.goal) { el.classList.add("goal"); el.innerHTML = '<span class="big">ゴール</span><span class="small">G</span>'; }
    else {
      el.classList.add(c.kind);
      el.tabIndex = 0;
      el.setAttribute("role", "button");
      const rail = railAt(idx);
      el.setAttribute("aria-label", `${idx}マス目 ${c.month ? `${c.month}月 ` : ""}${c.title}${rail ? `（${rail.name}の駅）` : ""}（詳しく見る）`);
      const no = document.createElement("span"); no.className = "no"; no.textContent = idx;
      el.append(no);
      if (c.month) { const mo = document.createElement("span"); mo.className = "mo"; mo.textContent = `${c.month}月`; el.append(mo); }
      if (c.effect) {
        el.classList.add(c.effect.rest ? "rest" : c.effect.move > 0 ? "fwd" : "back");
        const es = document.createElement("span"); es.className = "es"; es.textContent = effectShort(c.effect);
        el.append(es);
      }
      if (rail) {
        el.classList.add("rail");
        const rs = document.createElement("span"); rs.className = "rs"; rs.textContent = "駅"; rs.title = `${rail.name}の駅`;
        el.append(rs);
      }
      if (!c.effect && !rail) el.classList.add("plain");
      const tt = document.createElement("span"); tt.className = "tt"; tt.textContent = c.title;
      el.append(tt);
      if (c.effect) {
        const ef = document.createElement("span"); ef.className = "ef"; ef.textContent = effectLabel(c.effect);
        el.append(ef);
      }
    }
    const toks = document.createElement("span"); toks.className = "toks";
    el.append(toks);
    return el;
  }

  let boardKey = "";
  function layoutBoard(force) {
    // 市の形の盤面は幅を指定しているので、入れ物（親要素）の幅で決める
    const w = $("board").parentElement.clientWidth || 900;
    const shape = window.SUGOROKU_SHAPE;
    if (shape && track && w >= SHAPE_MIN_PX) {
      // 輪郭の外にはみ出すマスの半分も含めて、盤面全体が入れ物の幅と画面の高さに収まる大きさにする
      const k = track.size;
      const scale = Math.floor(Math.min(w / (1 + k), (window.innerHeight - 72) / (shape.h + k)));
      const key = `shape:${scale}`;
      if (key === boardKey && !force) return;
      boardKey = key;
      drawShapeBoard(scale);
    } else {
      const c = Math.max(3, Math.min(8, Math.floor((w + 6) / (MIN_CELL_PX + 6))));
      const key = `grid:${c}`;
      if (key === boardKey && !force) return;
      boardKey = key;
      drawGridBoard(c);
    }
    renderTokens();
    document.querySelectorAll(".sq.landed").forEach((t) => t.classList.remove("landed"));
    if (st?.landed != null) $(`sq${st.landed}`)?.classList.add("landed");
  }

  function drawShapeBoard(scale) {
    const shape = window.SUGOROKU_SHAPE;
    const board = $("board");
    const cell = Math.floor(track.size * scale);
    const pad = cell / 2 + 4; // 輪郭の端のマスがはみ出す分
    const X = (x) => pad + x * scale, Y = (y) => pad + y * scale;
    board.textContent = "";
    board.className = "shape";
    board.classList.toggle("mini", cell < MINI_CELL_PX);
    const W = Math.ceil(scale + pad * 2), H = Math.ceil(shape.h * scale + pad * 2);
    board.style.width = `${W}px`;
    board.style.height = `${H}px`;
    board.style.setProperty("--cell", `${cell}px`);
    const svgNS = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs, text) => {
      const e = document.createElementNS(svgNS, tag);
      for (const [a, v] of Object.entries(attrs)) e.setAttribute(a, v);
      if (text != null) e.textContent = text;
      return e;
    };
    const pts = (list) => list.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(" ");
    const svg = mk("svg", { viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" });
    svg.append(mk("polygon", { class: "outline", points: pts(shape.points) }));
    // 鉄道（旭川駅から各方面へ。向きの目安）
    const st0 = [shape.station.x, shape.station.y];
    for (const r of track.rails) {
      const p = track.pos[r.sq];
      svg.append(mk("line", { class: "rail-bed", x1: X(st0[0]), y1: Y(st0[1]), x2: X(p[0]), y2: Y(p[1]) }));
      svg.append(mk("line", { class: "rail-tie", x1: X(st0[0]), y1: Y(st0[1]), x2: X(p[0]), y2: Y(p[1]) }));
      const tx = st0[0] + (p[0] - st0[0]) * 0.55, ty = st0[1] + (p[1] - st0[1]) * 0.55;
      svg.append(mk("text", { class: "rail-name", x: X(tx), y: Y(ty) - 6, "text-anchor": "middle" }, r.name));
    }
    // 道順（スタート → 輪郭を右回りに一周 → ゴール）
    svg.append(mk("polyline", { class: "route", points: pts(track.pos) }));
    svg.append(mk("text", { class: "station-name", x: X(st0[0]), y: Y(st0[1]) + cell * 0.6 + 16, "text-anchor": "middle" }, shape.station.name));
    board.append(svg);
    track.pos.forEach(([x, y], idx) => {
      const el = makeTile(idx);
      el.style.left = `${X(x) - cell / 2}px`;
      el.style.top = `${Y(y) - cell / 2}px`;
      el.style.width = el.style.height = `${cell}px`;
      board.append(el);
    });
  }

  function drawGridBoard(cols) {
    const board = $("board");
    board.textContent = "";
    board.className = "grid";
    board.style.width = board.style.height = "";
    board.style.setProperty("--cols", cols);
    const rows = Math.ceil(cells.length / cols);
    for (let r = 0; r < rows; r++) {
      const row = document.createElement("div");
      row.className = "row";
      const items = [];
      for (let k = 0; k < cols; k++) items.push(r * cols + k);
      if (r % 2) items.reverse(); // 蛇行させる（奇数行は右から左）
      for (const idx of items) {
        if (idx >= cells.length) { const el = document.createElement("div"); el.className = "sq empty"; row.append(el); continue; }
        const el = makeTile(idx);
        if (idx < goal) {
          const last = (idx + 1) % cols === 0;
          const ar = document.createElement("span"); ar.className = "arrow"; ar.setAttribute("aria-hidden", "true");
          ar.textContent = last ? "↓" : r % 2 ? "←" : "→";
          el.append(ar);
        }
        row.append(el);
      }
      board.append(row);
    }
  }

  // 横に並べる画面（盤面の横にサイコロと出来事を固定）では、動いているコマが見えるように盤面をスクロールする
  const wide = window.matchMedia("(min-width: 1000px)");
  function follow(idx) {
    if (wide.matches) $(`sq${idx}`)?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  }

  function renderTokens() {
    if (!st) return;
    document.querySelectorAll(".sq .toks").forEach((t) => (t.textContent = ""));
    document.querySelectorAll(".sq.cur").forEach((t) => t.classList.remove("cur"));
    st.players.forEach((p, i) => {
      const sq = $(`sq${p.pos}`);
      if (!sq) return;
      sq.querySelector(".toks").append(token(i));
      if (i === st.turn && !st.over) sq.classList.add("cur");
    });
  }

  function renderPlayers() {
    const ul = $("players");
    ul.textContent = "";
    st.players.forEach((p, i) => {
      const li = document.createElement("li");
      if (i === st.turn && !st.over) li.className = "now";
      const where = p.pos === 0 ? "スタート" : p.pos >= goal ? "ゴール" : `${p.pos}マス目`;
      const small = document.createElement("small");
      small.textContent = where + (p.rest ? "・1回休み" : "");
      li.append(token(i), p.name, small);
      ul.append(li);
    });
  }

  function renderButton() {
    const b = $("roll");
    if (st.over) { b.textContent = "おしまい"; b.disabled = true; return; }
    const p = st.players[st.turn];
    const who = st.players.length > 1 ? `${p.name}が` : "";
    if (st.rolling) {
      b.textContent = p.cpu ? `${p.name}のサイコロが転がっています…` : "ストップ！";
      b.disabled = p.cpu;
      b.classList.toggle("stop", !p.cpu);
      return;
    }
    b.classList.remove("stop");
    b.textContent = st.rail ? `${who}${st.rail.name}のサイコロを振る` : p.rest ? `${p.name}は1回休み（次へ）` : `${who}サイコロを振る`;
    b.disabled = st.busy;
  }

  function render() {
    renderPlayers();
    renderTokens();
    renderButton();
  }

  // ===== サイコロ =====
  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function showDie(n) {
    const die = $("die");
    die.querySelectorAll("i").forEach((el, k) => el.classList.toggle("on", PIPS[n].includes(k)));
    die.classList.toggle("one", n === 1);
    die.setAttribute("aria-label", `サイコロの目は ${n}`);
  }
  const rand6 = () => {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return (a[0] % 6) + 1;
  };

  // ===== 出来事の表示 =====
  // マスの説明（止まったマスの表示と、マスを押したときのポップアップで共通）
  function buildDetail(idx, extra) {
    const c = cells[idx];
    const box = document.createDocumentFragment();
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const head = el("div", "ev-head");
    if (c.month) head.append(el("span", "ev-month", `${c.month}月`));
    if (c.date) head.append(el("span", "ev-date", c.date));
    head.append(el("span", "ev-date", `${idx}マス目` + (c.kind === "holiday" ? "・祝日/季節" : c.kind === "free" ? "・空白マス" : "")));
    box.append(head, el("h3", null, c.title), el("p", null, c.text));
    const ef = [c.effect ? `【${effectLabel(c.effect)}】${c.effect.note}` : "", extra || ""].filter(Boolean).join(" ");
    if (ef) box.append(el("p", "ev-effect", ef));
    const rail = railAt(idx);
    if (rail) box.append(el("p", "ev-rail", `【${rail.name}の駅】止まったらもう一度サイコロを振り、${RAIL_FACES.join("か")}が出たら旭川駅を通って${rail.toName}（${rail.to > cells.length - 2 ? "ゴール" : `${rail.to}マス目`}）へ。`));
    if (c.refs?.length) {
      const ul = el("ul", "ev-refs");
      for (const r of c.refs) {
        const li = el("li");
        const a = el("a", null, r.t);
        a.href = r.u; a.target = "_blank"; a.rel = "noopener";
        li.append("出典：", a);
        ul.append(li);
      }
      box.append(ul);
    }
    return box;
  }

  function showEvent(idx, extra) {
    $("event-empty").hidden = true;
    const ev = $("event");
    ev.hidden = false;
    ev.replaceChildren(buildDetail(idx, extra));
    if (st) st.landed = idx;
    document.querySelectorAll(".sq.landed").forEach((t) => t.classList.remove("landed"));
    $(`sq${idx}`)?.classList.add("landed");
  }

  // ===== マスの説明（マウスを乗せるとダイジェスト、押すとポップアップ） =====
  function squareIndex(target) {
    const sq = target.closest?.(".sq[role=button]");
    return sq ? Number(sq.id.slice(2)) : null;
  }

  function showTip(idx, anchor) {
    const c = cells[idx];
    const tip = $("tip");
    const text = c.text.length > 60 ? `${c.text.slice(0, 60)}…` : c.text;
    tip.replaceChildren();
    const h = document.createElement("b");
    h.textContent = `${idx}. ${c.date ? `${c.date} ` : c.month ? `${c.month}月 ` : ""}${c.title}`;
    const p = document.createElement("span");
    p.textContent = text;
    tip.append(h, p);
    if (c.effect) { const e = document.createElement("em"); e.textContent = effectLabel(c.effect); tip.append(e); }
    const more = document.createElement("small"); more.textContent = "押すと詳しく見られます"; tip.append(more);
    tip.hidden = false;
    // マスの上（入らなければ下）に出す
    const r = anchor.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), window.innerWidth - tw - 8);
    let y = r.top - th - 8;
    if (y < 8) y = r.bottom + 8;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  }
  const hideTip = () => { $("tip").hidden = true; };

  function openDetail(idx) {
    hideTip();
    const dlg = $("sqdlg");
    $("sqdlg-body").replaceChildren(buildDetail(idx));
    dlg.showModal();
  }

  function sqLabel(idx) {
    const c = cells[idx];
    if (c.start) return "スタート";
    return `${idx}マス目「${c.month ? `${c.month}月 ` : ""}${c.title}」`;
  }

  function addLog(i, text) {
    const li = document.createElement("li");
    const who = document.createElement("small");
    who.textContent = `${st.players[i].name}　`;
    li.append(token(i), " ", who, text);
    $("log").append(li);
  }

  // ===== ゲームの進行 =====
  function newGame(cpu) {
    if (st?.rolling) clearInterval(st.rolling);
    st = {
      players: Array.from({ length: 1 + cpu }, (_, i) => ({ name: PLAYER_NAMES[i], cpu: i > 0, pos: 0, rest: 0 })),
      turn: 0, busy: false, over: false, rolling: null, rail: null,
    };
    $("log").textContent = "";
    $("msg").textContent = "";
    $("event").hidden = true;
    $("event-empty").hidden = false;
    $("result").hidden = true;
    showDie(1);
    $("start").hidden = true;
    $("play").hidden = false;
    layoutBoard(true);
    render();
    $("roll").focus();
  }

  // 途中で「最初の画面へ」や「もう一度遊ぶ」をしたら、前のゲームの続きは動かさない
  async function moveBy(g, p, n) {
    const dir = Math.sign(n);
    for (let k = 0; k < Math.abs(n) && st === g; k++) {
      const next = p.pos + dir;
      if (next < 0 || next > goal) break;
      p.pos = next;
      render();
      follow(p.pos);
      if (p.pos === goal) break;
      await sleep(STEP_MS);
    }
  }

  function nextTurn() {
    st.turn = (st.turn + 1) % st.players.length;
  }

  // 1回目の押下：サイコロを転がし始める。2回目の押下（CPU は自動）：止めて、出た目だけ進む
  async function onRoll() {
    if (!st || st.over) return;
    if (st.rolling) {
      if (!st.players[st.turn].cpu) stopRoll();
      return;
    }
    if (st.busy) return;
    const i = st.turn;
    const p = st.players[i];
    if (p.rest && !st.rail) {
      p.rest--;
      $("msg").textContent = `${p.name}は1回休み。`;
      addLog(i, "1回休み");
      nextTurn();
      render();
      return;
    }
    const g = st;
    startRoll();
    if (p.cpu) {
      const [lo, hi] = CPU_STOP_MS;
      await new Promise((r) => setTimeout(r, lo + Math.random() * (hi - lo)));
      if (st === g && st.rolling) stopRoll();
    }
  }

  function startRoll() {
    $("die").classList.add("rolling");
    $("msg").textContent = st.players[st.turn].cpu ? "" : "好きなタイミングでストップ！";
    st.rolling = setInterval(() => showDie(rand6()), FACE_MS);
    renderButton();
  }

  function stopRoll() {
    clearInterval(st.rolling);
    st.rolling = null;
    st.busy = true;
    $("die").classList.remove("rolling");
    const n = rand6();
    showDie(n);
    if (st.rail) rideRail(n);
    else advance(n);
  }

  // 鉄道のサイコロ：決まった目なら、旭川駅を通って次の駅（なければゴール）まで乗る
  async function rideRail(n) {
    const g = st;
    const i = g.turn;
    const p = g.players[i];
    const rail = g.rail;
    g.rail = null;
    renderButton();
    if (!RAIL_FACES.includes(n)) {
      $("msg").textContent = `${n} が出た。${rail.name}には乗れなかった…`;
      addLog(i, `${rail.name}のサイコロ ${n} → 乗れず`);
    } else {
      $("msg").textContent = `${n} が出た！ ${rail.name}に乗って、旭川駅経由で${rail.toName}へ！`;
      const from = p.pos;
      await sleep(EFFECT_WAIT_MS);
      if (st !== g) return;
      p.pos = rail.to;
      render();
      follow(p.pos);
      if (p.pos >= goal) {
        showEvent(from, `→ ${rail.name}で旭川駅へ。そのままゴール！`);
        return finish(i, `${rail.name}のサイコロ ${n} → 旭川駅でゴール！`);
      }
      // 乗った先のマスの指示は使わない（マスの指示と同じ決まり）
      showEvent(p.pos, `（${rail.name}で${from}マス目から到着）`);
      addLog(i, `${rail.name}のサイコロ ${n} → ${sqLabel(p.pos)}`);
    }
    nextTurn();
    g.busy = false;
    render();
  }

  async function advance(n) {
    const g = st;
    const i = g.turn;
    const p = g.players[i];
    renderButton();
    $("msg").textContent = `${p.name}は ${n} が出た！`;
    await sleep(STEP_MS);
    await moveBy(g, p, n);
    if (st !== g) return;

    if (p.pos >= goal) return finish(i, `${n} → ゴール！`);
    const c = cells[p.pos];
    showEvent(p.pos);
    addLog(i, `${n} → ${sqLabel(p.pos)}`);

    if (c.effect?.rest) {
      p.rest = 1;
    } else if (c.effect?.move) {
      await sleep(EFFECT_WAIT_MS);
      if (st !== g) return;
      const from = p.pos;
      await moveBy(g, p, c.effect.move);
      if (st !== g) return;
      if (p.pos >= goal) {
        showEvent(from, "→ そのままゴール！");
        return finish(i, `${effectLabel(c.effect)} → ゴール！`);
      }
      const to = sqLabel(p.pos);
      showEvent(from, `→ ${to}へ`);
      addLog(i, `${effectLabel(c.effect)} → ${to}`);
    } else if (railAt(p.pos)) {
      // 駅のマス：同じ人がもう一度サイコロを振る
      st.rail = railAt(p.pos);
      st.busy = false;
      $("msg").textContent = `${st.rail.name}の駅！ もう一度サイコロを振って、${RAIL_FACES.join("か")}が出たら${st.rail.toName}へ`;
      render(); // CPU も、ふだんの番と同じく押すまで振らない
      return;
    }
    nextTurn();
    st.busy = false;
    render();
  }

  function finish(winner, logText) {
    st.over = true;
    st.busy = false;
    const w = st.players[winner];
    w.pos = goal;
    addLog(winner, logText);
    $("msg").textContent = `${w.name}がゴール！`;
    render();
    const ranking = st.players
      .map((p, i) => ({ p, i }))
      .sort((a, b) => (a.i === winner ? -1 : b.i === winner ? 1 : b.p.pos - a.p.pos || a.i - b.i));
    $("result-title").textContent = st.players.length > 1 ? `${w.name}の勝ち！` : `ゴール！ ${data.year}年の旭川を振り返りました`;
    const ol = $("ranking");
    ol.textContent = "";
    if (st.players.length > 1) {
      for (const { p, i } of ranking) {
        const li = document.createElement("li");
        li.append(token(i), ` ${p.name}（${p.pos >= goal ? "ゴール" : `${p.pos}マス目`}）`);
        ol.append(li);
      }
    }
    ol.hidden = st.players.length === 1;
    $("result").hidden = false;
    $("again").focus();
  }

  function toStart() {
    if (st?.rolling) clearInterval(st.rolling);
    st = null;
    $("play").hidden = true;
    $("start").hidden = false;
    $("start-btn").focus();
  }

  // ===== イベント =====
  $("start-btn").addEventListener("click", () => {
    newGame(Number(document.querySelector('input[name="cpu"]:checked').value));
  });
  $("roll").addEventListener("click", onRoll);
  $("again").addEventListener("click", () => newGame(st.players.length - 1));

  $("to-start").addEventListener("click", toStart);
  $("to-start-2").addEventListener("click", toStart);
  // マスの説明
  const board = $("board");
  board.addEventListener("mouseover", (e) => {
    const idx = squareIndex(e.target);
    if (idx != null) showTip(idx, $(`sq${idx}`));
  });
  board.addEventListener("mouseleave", hideTip);
  board.addEventListener("mouseout", (e) => { if (squareIndex(e.relatedTarget ?? document.body) == null) hideTip(); });
  board.addEventListener("focusin", (e) => {
    const idx = squareIndex(e.target);
    if (idx != null) showTip(idx, e.target);
  });
  board.addEventListener("focusout", hideTip);
  board.addEventListener("click", (e) => {
    const idx = squareIndex(e.target);
    if (idx != null) openDetail(idx);
  });
  board.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const idx = squareIndex(e.target);
    if (idx == null) return;
    e.preventDefault();
    openDetail(idx);
  });
  $("sqdlg-close").addEventListener("click", () => $("sqdlg").close());
  // ポップアップの外側（背景）を押したら閉じる
  $("sqdlg").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  window.addEventListener("scroll", hideTip, { passive: true });

  // ボタン以外にフォーカスがあるときも、Space・Enter でサイコロを振れるようにする
  document.addEventListener("keydown", (e) => {
    if ($("play").hidden || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== " " && e.key !== "Enter") return;
    if ($("sqdlg").open) return;
    if (e.target.closest?.("button, a, input, textarea, select, [role=button]")) return;
    e.preventDefault();
    onRoll();
  });
  window.addEventListener("resize", () => { if (st) layoutBoard(false); });

  load();
})();
