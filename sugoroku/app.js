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
  // 1人で遊ぶときにサイコロを振れる回数。0 になってもゴールしていなければゲームオーバー
  // （振り出しに戻るマスがあるため。止まる回数の中央値は24回ほど）
  const SOLO_ROLLS = 20;
  // CPU の番になってから、自動でサイコロを振り始めるまで（ミリ秒）
  const CPU_START_MS = 600;
  // 盤面の1行のマス数を決めるときの、1マスの最小の幅（px）
  const MIN_CELL_PX = 104;
  // マスの種類。event: 出来事（出典が必須） / holiday: 祝日・季節の話題 / free: 空白マス（ひと休み）
  const KINDS = ["event", "holiday", "free"];
  const FREE_TITLE = "ひと休み";
  const FREE_TEXT = "フリートークのマス。ここまでで気になった出来事や、自分の一年を振り返ろう。";

  const $ = (id) => document.getElementById(id);

  // ===== 効果音（Web Audio API でその場で作る音。音声ファイルは使わない） =====
  // オン・オフは localStorage に残す（github.io のオリジンを他リポジトリと共有するのでプレフィックスを付ける）
  const SOUND_KEY = "9th-city-site/sugoroku/sound";
  let soundOn = true;
  try { soundOn = localStorage.getItem(SOUND_KEY) !== "off"; } catch { /* 使えなければオンのまま */ }
  let audio = null;
  function ctx() {
    if (!soundOn) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audio ||= new AC();
    if (audio.state === "suspended") audio.resume();
    return audio;
  }
  // 短い音を1つ鳴らす。type: 波形、f0→f1: 高さの変化、dur: 長さ（秒）、vol: 大きさ、delay: 鳴らし始めるまで（秒）
  function tone({ type = "sine", f0, f1 = f0, dur = 0.1, vol = 0.2, delay = 0 }) {
    const a = ctx();
    if (!a) return;
    const t = a.currentTime + delay;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  // サイコロが転がる音：ごく短い雑音（木の箱に当たる「カラ」）
  function noise(dur, vol, freq) {
    const a = ctx();
    if (!a) return;
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    src.buffer = buf;
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = 3;
    g.gain.value = vol;
    src.connect(f).connect(g).connect(a.destination);
    src.start();
  }
  const sfx = {
    roll: () => noise(0.04, 0.5, 1800 + Math.random() * 1600),
    land: () => { noise(0.08, 0.7, 900); tone({ type: "triangle", f0: 220, f1: 140, dur: 0.12, vol: 0.25 }); },
    step: (dir) => tone({ type: "sine", f0: dir > 0 ? 880 : 520, f1: dir > 0 ? 660 : 390, dur: 0.09, vol: 0.18 }),
    back: () => [784, 659, 523, 392].forEach((f, k) => tone({ type: "triangle", f0: f, dur: 0.18, vol: 0.18, delay: k * 0.12 })),
    goal: () => [523, 659, 784, 1047].forEach((f, k) => tone({ type: "triangle", f0: f, dur: 0.35, vol: 0.18, delay: k * 0.11 })),
  };
  function renderSound() {
    const b = $("sound");
    b.textContent = soundOn ? "効果音：オン" : "効果音：オフ";
    b.setAttribute("aria-pressed", String(soundOn));
  }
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
    const squares = data.squares.map((s) => {
      const kind = s.kind ?? "event";
      return kind === "free" ? { ...s, kind, title: s.title || FREE_TITLE, text: s.text || FREE_TEXT } : { ...s, kind };
    });
    // 駅のマスを入れた道順（市の形がなければ、出来事のマスだけを並べる）
    if (window.SUGOROKU_SHAPE) {
      track = trackLayout(window.SUGOROKU_SHAPE, squares);
      cells = track.cells;
    } else {
      cells = [{ start: true }, ...squares, { goal: true }];
    }
    goal = cells.length - 1;
    document.title = data.title;
    $("title").textContent = data.title;
    $("year-a").textContent = data.year ?? entry.year;
    $("count").textContent = cells.length - 2;
    $("loading").hidden = true;
    $("start-form").hidden = false;
  }

  // ===== 盤面 =====
  // 広い画面では、旭川市の輪郭（asahikawa-shape.js）の上にマスを右回りに並べる。狭い画面（スマホ）では四角に並べる。
  // マスの順（駅のマスを入れる場所）はどちらも同じ
  const SHAPE_MIN_PX = 640; // 盤面の入れ物の幅がこれ以上なら市の形にする
  const MINI_CELL_PX = 60; // マスがこれより小さいときは、見出しと月を出さず、番号と指示（+2 / -1 / 休）だけにする
  let track = null; // trackLayout() の結果

  // 道順を決める。スタートは旭川駅。石北本線で市の東の端（1マス目）へ行き、市の境界に沿って右回りに一周して、
  // 宗谷本線の駅（ゴール）に着く。途中の富良野線・函館本線の駅は「振り出しに戻る」マス。
  // 出来事のマスは、駅のマスのあいだに月の順に並べる。
  // 戻り値：cells（[スタート, 1マス目, ...マス, ゴール]）と、市の形の盤面での位置 pos（横幅を 1 とした座標）・マスの大きさ size
  function trackLayout(shape, squares) {
    const slots = shape.track;
    const L = slots.length;
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const seg = slots.map((p, i) => dist(p, slots[(i + 1) % L]));
    const total = seg.reduce((x, y) => x + y, 0);
    const cum = [0];
    for (let i = 0; i < L; i++) cum.push(cum[i] + seg[i]);
    // 点に最も近い、線の上の位置（始めからの長さ）
    const along = (q) => {
      let best = 0, bd = Infinity;
      for (let i = 0; i < L; i++) {
        const a = slots[i], b = slots[(i + 1) % L];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const f = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const d = dist(q, [a[0] + dx * f, a[1] + dy * f]);
        if (d < bd) { bd = d; best = cum[i] + seg[i] * f; }
      }
      return best;
    };
    const at = (t) => {
      t = ((t % total) + total) % total;
      let i = 0;
      while (i < L - 1 && cum[i + 1] < t) i++;
      const a = slots[i], b = slots[(i + 1) % L], f = (t - cum[i]) / seg[i];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    };
    const role = (r) => shape.rails.filter((x) => x.role === r);
    const first = role("first")[0], last = role("goal")[0];
    const t0 = along([first.x, first.y]);
    const span = (((along([last.x, last.y]) - t0) % total) + total) % total; // 右回り（線の向き）に測る
    const backs = role("back");
    const m = squares.length + backs.length; // 1マス目とゴールのあいだのマス
    // 振り出しに戻るマスの番号（1マス目を 0 として数えた位置）
    const used = new Set();
    const backAt = new Map();
    for (const r of backs) {
      let k = Math.round(((((along([r.x, r.y]) - t0) % total) + total) % total / span) * (m + 1));
      k = Math.max(1, Math.min(m, k));
      while (used.has(k)) k = k < m ? k + 1 : 1;
      used.add(k);
      backAt.set(k, r);
    }
    const stationCell = (r) => ({ kind: "station", role: r.role, line: r.line, faces: r.faces, ask: r.ask, safe: r.safe, out: r.out, title: `${r.line} ${r.station}`, text: r.text, refs: r.refs });
    const cells = [{ start: true }, stationCell(first)];
    let q = 0;
    for (let k = 1; k <= m; k++) cells.push(backAt.has(k) ? stationCell(backAt.get(k)) : squares[q++]);
    cells.push({ ...stationCell(last), goal: true });

    // 位置：1マス目からゴールまで等間隔。境界どうしが近い所で重なるマスは、少しずつ押し離す
    const pick = Array.from({ length: m + 2 }, (_, k) => at(t0 + (span * k) / (m + 1)));
    const size = (span / (m + 1)) * 0.82;
    const start = [shape.station.x, shape.station.y];
    const home = pick.map((p) => p.slice());
    const need = size * 1.1; // マスは正方形なので、縦か横のどちらかで、中心どうしをこれ以上離す
    const n = pick.length;
    const all = [...pick, start]; // スタートは動かさない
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
    return { cells, pos: [start, ...pick], size };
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
  // 振り出しに戻る目（例：「1か2」「奇数（1・3・5）」）
  function facesText(faces) {
    if (String(faces) === "1,3,5") return "奇数";
    if (String(faces) === "2,4,6") return "偶数";
    return faces.join("か");
  }
  // 小さいマス用の短い表示
  function effectShort(e) {
    if (!e) return "";
    if (e.rest) return "休";
    return e.move > 0 ? `+${e.move}` : `−${-e.move}`; // 引く記号は幅が「+」とそろう「−」（U+2212）
  }

  function makeTile(idx) {
    const c = cells[idx];
    const el = document.createElement("div");
    el.id = `sq${idx}`;
    el.className = "sq";
    if (c.start) { el.classList.add("start"); el.innerHTML = '<span class="big">スタート</span><span class="small">S</span>'; }
    else if (c.goal) {
      el.classList.add("goal");
      el.innerHTML = '<span class="big">ゴール</span><span class="small">G</span>';
      if (c.title) {
        const tt = document.createElement("span"); tt.className = "tt"; tt.textContent = c.title;
        el.append(tt);
        el.tabIndex = 0;
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", `ゴール ${c.title}（詳しく見る）`);
      }
    } else {
      el.classList.add(c.kind);
      el.tabIndex = 0;
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", `${idx}マス目 ${c.month ? `${c.month}月 ` : ""}${c.title}${c.role === "back" ? "（振り出しに戻る）" : ""}（詳しく見る）`);
      const no = document.createElement("span"); no.className = "no"; no.textContent = idx;
      el.append(no);
      if (c.month) { const mo = document.createElement("span"); mo.className = "mo"; mo.textContent = `${c.month}月`; el.append(mo); }
      if (c.effect) {
        el.classList.add(c.effect.rest ? "rest" : c.effect.move > 0 ? "fwd" : "back");
        const es = document.createElement("span"); es.className = "es"; es.textContent = effectShort(c.effect);
        el.append(es);
      }
      if (c.kind === "station") {
        // 駅のマス。小さいマスでは「駅」（1マス目）か「戻」（振り出しに戻る）だけを出す
        el.classList.add(c.role === "back" ? "tostart" : "first");
        const es = document.createElement("span"); es.className = "es"; es.textContent = c.role === "back" ? "戻" : "駅";
        el.append(es);
      }
      const tt = document.createElement("span"); tt.className = "tt"; tt.textContent = c.title;
      el.append(tt);
      const label = c.effect ? effectLabel(c.effect) : c.role === "back" ? `${facesText(c.faces)}で振り出しに戻る` : "";
      if (label) {
        const ef = document.createElement("span"); ef.className = "ef"; ef.textContent = label;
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
      const legendH = document.querySelector(".legend")?.offsetHeight || 0; // 盤面の上の凡例の分
      const scale = Math.floor(Math.min(w / (1 + k), (window.innerHeight - 100 - legendH) / (shape.h + k)));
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
    markLanded();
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
    // 鉄道（旭川駅から、市の境界の駅のマスへ。線路の向きの目安）
    const st0 = [shape.station.x, shape.station.y];
    for (let idx = 1; idx < cells.length; idx++) {
      const r = cells[idx];
      if (r.kind !== "station") continue;
      const p = track.pos[idx];
      svg.append(mk("line", { class: "rail-bed", x1: X(st0[0]), y1: Y(st0[1]), x2: X(p[0]), y2: Y(p[1]) }));
      svg.append(mk("line", { class: "rail-tie", x1: X(st0[0]), y1: Y(st0[1]), x2: X(p[0]), y2: Y(p[1]) }));
      const tx = st0[0] + (p[0] - st0[0]) * 0.55, ty = st0[1] + (p[1] - st0[1]) * 0.55;
      svg.append(mk("text", { class: "rail-name", x: X(tx), y: Y(ty) - 6, "text-anchor": "middle" }, r.line));
    }
    // 道順（1マス目 → 輪郭を右回りに → ゴール。スタートから1マス目へは石北本線）
    svg.append(mk("polyline", { class: "route", points: pts(track.pos.slice(1)) }));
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

  const whereText = (p) => (p.pos === 0 ? "スタート" : p.pos >= goal ? "ゴール" : `${p.pos}マス目`) + (p.rest ? "・1回休み" : "");

  // 自分の今のマス目はサイコロの枠の上部に、CPU の分は CPU の枠の見出しに出す
  function renderPlayers() {
    const ul = $("players");
    ul.textContent = "";
    st.players.forEach((p, i) => {
      if (p.cpu) {
        $("cpu-where").textContent = whereText(p);
        $("cpu-head").classList.toggle("now", i === st.turn && !st.over);
        return;
      }
      const li = document.createElement("li");
      if (i === st.turn && !st.over) li.className = "now";
      const small = document.createElement("small");
      small.textContent = whereText(p) + (st.rollsLeft != null ? `・残り${st.rollsLeft}回` : "");
      li.append(token(i), p.name, small);
      ul.append(li);
    });
  }

  function renderButton() {
    const b = $("roll");
    if (st.over) { b.textContent = "おしまい"; b.disabled = true; return; }
    const p = st.players[st.turn];
    b.classList.toggle("stop", !!st.rolling && !p.cpu);
    if (p.cpu) {
      // CPU の番は、自分のボタンは押せない
      b.textContent = `${p.name}の番`;
      b.disabled = true;
      return;
    }
    if (st.rolling) { b.textContent = "ストップ！"; b.disabled = false; return; }
    if (st.players.length > 1) {
      // CPU と対戦するときは「あなたの番」だけ（長いと折り返すため。振り出しに戻る判定の説明はメッセージに出す）
      b.textContent = `${p.name}の番`;
    } else {
      const left = st.rollsLeft != null ? `（残り${st.rollsLeft}回）` : "";
      if (st.judge) b.textContent = `${cells[st.judge].line}のサイコロを振る（${facesText(cells[st.judge].faces)}で振り出しに戻る）`;
      else if (p.rest) b.textContent = `${p.name}は1回休み（次へ）`;
      else b.textContent = `サイコロを振る${left}`;
    }
    b.disabled = st.busy;
  }

  function render() {
    renderPlayers();
    renderTokens();
    renderButton();
  }

  // ===== サイコロ =====
  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  // CPU の番は CPU の枠のサイコロに出す
  const dieOf = (who = st?.turn ?? 0) => $(st?.players[who]?.cpu ? "die-cpu" : "die");
  function showDie(n, die = dieOf()) {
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
    box.append(head, el("h3", null, c.title), el("p", null, c.text));
    const note = c.effect ? `【${effectLabel(c.effect)}】${c.effect.note}` : c.role === "back" ? `【振り出しに戻る？】止まったらもう一度サイコロを振り、${facesText(c.faces)}が出たら${c.line}で旭川駅（スタート）へ戻る` : "";
    const ef = [note, extra || ""].filter(Boolean).join(" ");
    if (ef) box.append(el("p", "ev-effect", ef));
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

  // 止まったマスを表示する。CPU の分は、自分の表示を上書きしないよう別の枠に出す
  function showEvent(idx, extra, who = st?.turn ?? 0) {
    const cpu = st?.players[who]?.cpu;
    $(cpu ? "event-cpu-empty" : "event-empty").hidden = true;
    const ev = $(cpu ? "event-cpu" : "event");
    ev.hidden = false;
    ev.replaceChildren(buildDetail(idx, extra));
    if (st) st[cpu ? "landedCpu" : "landed"] = idx;
    markLanded();
  }

  // 盤面で、止まったマスに印を付ける（自分と CPU で別の印）
  function markLanded() {
    document.querySelectorAll(".sq.landed, .sq.landed-cpu").forEach((t) => t.classList.remove("landed", "landed-cpu"));
    if (st?.landed != null) $(`sq${st.landed}`)?.classList.add("landed");
    if (st?.landedCpu != null) $(`sq${st.landedCpu}`)?.classList.add("landed-cpu");
  }

  // メッセージ。CPU の分は CPU の枠に出す
  function say(text, who = st?.turn ?? 0) {
    $(st?.players[who]?.cpu ? "msg-cpu" : "msg").textContent = text;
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
    h.textContent = `${c.goal ? "ゴール" : idx}. ${c.date ? `${c.date} ` : c.month ? `${c.month}月 ` : ""}${c.title}`;
    const p = document.createElement("span");
    p.textContent = text;
    tip.append(h, p);
    const label = c.effect ? effectLabel(c.effect) : c.role === "back" ? `${facesText(c.faces)}が出たら振り出しに戻る` : "";
    if (label) { const e = document.createElement("em"); e.textContent = label; tip.append(e); }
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

  // idx を渡すと、そのマスの説明を開くボタンを付ける
  function addLog(i, text, idx) {
    const li = document.createElement("li");
    const who = document.createElement("small");
    who.textContent = `${st.players[i].name}　`;
    li.append(token(i), " ", who, text);
    if (idx != null && cells[idx]?.title) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "loglink";
      b.textContent = "説明";
      b.setAttribute("aria-label", `${idx}マス目の説明を見る`);
      b.addEventListener("click", () => openDetail(idx));
      li.append(" ", b);
    }
    $("log").append(li);
  }

  // ===== ゲームの進行 =====
  function stopTimers() {
    if (st?.rolling) clearInterval(st.rolling);
    if (st?.cpuTimer) clearTimeout(st.cpuTimer);
  }

  function newGame(cpu) {
    stopTimers();
    st = {
      players: Array.from({ length: 1 + cpu }, (_, i) => ({ name: PLAYER_NAMES[i], cpu: i > 0, pos: 0, rest: 0 })),
      turn: 0, busy: false, over: false, rolling: null,
      rollsLeft: cpu ? null : SOLO_ROLLS, // 1人のときだけ回数の制限がある
      cpuTimer: null,
      judge: null, // 振り出しに戻るか決めるサイコロを待っているマスの番号
    };
    $("log").textContent = "";
    $("msg").textContent = "";
    $("msg-cpu").textContent = "";
    $("event-cpu").hidden = true;
    $("event-cpu-empty").hidden = false;
    $("cpu-card").hidden = !cpu;
    $("event").hidden = true;
    $("event-empty").hidden = false;
    $("result").hidden = true;
    showDie(1, $("die"));
    showDie(1, $("die-cpu"));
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
      sfx.step(dir);
      render();
      follow(p.pos);
      if (p.pos === goal) break;
      await sleep(STEP_MS);
    }
  }

  // 次の人の番へ。CPU の番になったら、少し置いて自動で振る
  // CPU と対戦していて自分が1回休みのときは、押さなくても休みを済ませて、そのまま CPU が続けて振る
  function nextTurn() {
    st.turn = (st.turn + 1) % st.players.length;
    const p = st.players[st.turn];
    if (st.players.length > 1 && !p.cpu && p.rest) {
      p.rest--;
      say(`${p.name}は1回休み。`, st.turn);
      addLog(st.turn, "1回休み");
      st.turn = (st.turn + 1) % st.players.length;
    }
    scheduleCpu();
  }

  function scheduleCpu() {
    if (!st.players[st.turn].cpu || st.over) return;
    const g = st;
    st.cpuTimer = setTimeout(() => {
      if (st !== g) return;
      g.cpuTimer = null;
      onRoll(true);
    }, CPU_START_MS);
  }

  // 1人で遊んで、振れる回数を使い切ったら
  function gameOver() {
    st.over = true;
    st.busy = false;
    const p = st.players[0];
    addLog(0, `${SOLO_ROLLS}回振り終わってゲームオーバー`);
    $("msg").textContent = "ゲームオーバー";
    render();
    $("result-title").textContent = `ゲームオーバー（${p.pos === 0 ? "スタート" : `${p.pos}マス目`}まで。ゴールまであと${goal - p.pos}マス）`;
    $("ranking").hidden = true;
    $("result").hidden = false;
    $("again").focus();
  }

  // 1回目の押下：サイコロを転がし始める。2回目の押下（CPU は自動）：止めて、出た目だけ進む
  // auto: CPU の番を自動で進めるときだけ true。CPU の番は、ボタンやキーでは何もしない
  async function onRoll(auto) {
    if (!st || st.over) return;
    if (st.rolling) {
      if (!st.players[st.turn].cpu) stopRoll();
      return;
    }
    if (st.busy) return;
    if (st.players[st.turn].cpu && auto !== true) return;
    if (st.cpuTimer) { clearTimeout(st.cpuTimer); st.cpuTimer = null; }
    const i = st.turn;
    const p = st.players[i];
    if (p.rest) {
      // 1回休み。1人で遊ぶときは、休んだ番もサイコロ1回分として数える
      p.rest--;
      if (st.rollsLeft != null) st.rollsLeft--;
      say(`${p.name}は1回休み。`);
      addLog(i, "1回休み");
      endTurn();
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
    dieOf().classList.add("rolling");
    say(st.players[st.turn].cpu ? "サイコロが転がっています…" : "好きなタイミングでストップ！");
    let tick = 0;
    st.rolling = setInterval(() => {
      showDie(rand6());
      if (tick++ % 2 === 0) sfx.roll();
    }, FACE_MS);
    renderButton();
  }

  function stopRoll() {
    clearInterval(st.rolling);
    st.rolling = null;
    st.busy = true;
    dieOf().classList.remove("rolling");
    sfx.land();
    let n = rand6();
    if (st.judge != null) {
      // 振り出しに戻るか決めるサイコロ。CPU はイカサマで、必ず戻らない目を出す（回数には数えない）
      const safe = [1, 2, 3, 4, 5, 6].filter((f) => !cells[st.judge].faces.includes(f));
      if (st.players[st.turn].cpu && safe.length) n = safe[Math.floor(Math.random() * safe.length)];
      showDie(n);
      return judgeBack(n);
    }
    showDie(n);
    if (st.rollsLeft != null) st.rollsLeft--;
    advance(n);
  }

  async function advance(n) {
    const g = st;
    const i = g.turn;
    const p = g.players[i];
    renderButton();
    say(`${p.name}のサイコロの目は${n}！`);
    await sleep(STEP_MS);
    await moveBy(g, p, n);
    if (st !== g) return;

    if (p.pos >= goal) return finish(i, `${n} → ゴール！${goalRide()}`, goal);
    const c = cells[p.pos];
    showEvent(p.pos);
    addLog(i, `${n} → ${sqLabel(p.pos)}`, p.pos);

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
        return finish(i, `${effectLabel(c.effect)} → ゴール！${goalRide()}`, goal);
      }
      const to = sqLabel(p.pos);
      showEvent(from, `→ ${to}へ`);
      addLog(i, `${effectLabel(c.effect)} → ${to}`, p.pos);
    } else if (c.role === "back") {
      // 振り出しに戻るか、同じ人がもう一度サイコロを振って決める
      st.judge = p.pos;
      st.busy = false;
      say(`「${c.ask}」 もう一度サイコロを振って、${facesText(c.faces)}が出たら振り出しに戻る`);
      showEvent(p.pos, `「${c.ask}」`);
      scheduleCpu();
      render();
      return;
    }
    endTurn();
  }

  function endTurn() {
    st.busy = false;
    if (st.rollsLeft === 0) return gameOver();
    nextTurn();
    render();
  }

  // 振り出しに戻るかを決めるサイコロの結果
  async function judgeBack(n) {
    const g = st;
    const i = g.turn;
    const p = g.players[i];
    const idx = g.judge;
    const c = cells[idx];
    g.judge = null;
    renderButton();
    if (c.faces.includes(n)) {
      say(`サイコロの目は${n}…「${c.out}」`);
      await sleep(EFFECT_WAIT_MS);
      if (st !== g) return;
      sfx.back();
      p.pos = 0;
      render();
      follow(0);
      showEvent(idx, `→ サイコロの目は${n}。「${c.out}」 旭川駅（スタート）へ戻った`);
      addLog(i, `${n} → 振り出しに戻る（${c.line}で旭川駅へ）`, idx);
    } else {
      say(`サイコロの目は${n}！「${c.safe}」`);
      showEvent(idx, `→ サイコロの目は${n}。「${c.safe}」`);
      addLog(i, `${n} → セーフ（戻らない）`, idx);
    }
    endTurn();
  }

  // ゴールの駅から旭川駅へ帰る一言
  const goalRide = () => (cells[goal].line ? `（${cells[goal].line}で旭川駅へ）` : "");

  function finish(winner, logText, idx) {
    st.over = true;
    st.busy = false;
    const w = st.players[winner];
    w.pos = goal;
    addLog(winner, logText, idx);
    sfx.goal();
    say(`${w.name}がゴール！${goalRide()}`, winner);
    if (cells[goal].title) showEvent(goal, "", winner);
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
    stopTimers();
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
  $("sound").addEventListener("click", () => {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? "on" : "off"); } catch { /* 保存できなくてもよい */ }
    renderSound();
    if (soundOn) sfx.step(1); // オンにしたことが分かるように1回鳴らす
  });
  renderSound();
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
