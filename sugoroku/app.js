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
  }

  // ===== 盤面 =====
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

  let cols = 0;
  function layoutBoard(force) {
    const w = $("board").clientWidth || 900;
    const c = Math.max(3, Math.min(8, Math.floor((w + 6) / (MIN_CELL_PX + 6))));
    if (c === cols && !force) return;
    cols = c;
    const board = $("board");
    board.textContent = "";
    board.style.setProperty("--cols", cols);
    const rows = Math.ceil(cells.length / cols);
    for (let r = 0; r < rows; r++) {
      const row = document.createElement("div");
      row.className = "row";
      const items = [];
      for (let k = 0; k < cols; k++) items.push(r * cols + k);
      if (r % 2) items.reverse(); // 蛇行させる（奇数行は右から左）
      for (const idx of items) {
        const el = document.createElement("div");
        if (idx >= cells.length) { el.className = "sq empty"; row.append(el); continue; }
        const c = cells[idx];
        el.id = `sq${idx}`;
        el.className = "sq";
        if (c.start) { el.classList.add("start"); el.append("スタート"); }
        else if (c.goal) { el.classList.add("goal"); el.append("ゴール"); }
        else {
          el.classList.add(c.kind);
          const no = document.createElement("span"); no.className = "no"; no.textContent = idx;
          el.append(no);
          if (c.month) { const mo = document.createElement("span"); mo.className = "mo"; mo.textContent = `${c.month}月`; el.append(mo); }
          const tt = document.createElement("span"); tt.className = "tt"; tt.textContent = c.title;
          el.append(tt);
          if (c.effect) {
            el.classList.add(c.effect.rest ? "rest" : c.effect.move > 0 ? "fwd" : "back");
            const ef = document.createElement("span"); ef.className = "ef"; ef.textContent = effectLabel(c.effect);
            el.append(ef);
          }
        }
        if (idx < goal) {
          const last = (idx + 1) % cols === 0;
          const ar = document.createElement("span"); ar.className = "arrow"; ar.setAttribute("aria-hidden", "true");
          ar.textContent = last ? "↓" : r % 2 ? "←" : "→";
          el.append(ar);
        }
        const toks = document.createElement("span"); toks.className = "toks";
        el.append(toks);
        row.append(el);
      }
      board.append(row);
    }
    renderTokens();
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
    b.textContent = p.rest ? `${p.name}は1回休み（次へ）` : `${who}サイコロを振る`;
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
  function showEvent(idx, extra) {
    const c = cells[idx];
    $("event-empty").hidden = true;
    $("event").hidden = false;
    $("ev-month").textContent = c.month ? `${c.month}月` : "";
    $("ev-date").textContent = c.date || "";
    $("ev-no").textContent = `${idx}マス目` + (c.kind === "holiday" ? "・祝日/季節" : c.kind === "free" ? "・空白マス" : "");
    $("ev-title").textContent = c.title;
    $("ev-text").textContent = c.text;
    const ef = $("ev-effect");
    ef.hidden = !c.effect && !extra;
    ef.textContent = [c.effect ? `【${effectLabel(c.effect)}】${c.effect.note}` : "", extra || ""].filter(Boolean).join(" ");
    const refs = $("ev-refs");
    refs.textContent = "";
    for (const r of c.refs || []) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = r.u; a.textContent = r.t; a.target = "_blank"; a.rel = "noopener";
      li.append("出典：", a);
      refs.append(li);
    }
    document.querySelectorAll(".sq.landed").forEach((t) => t.classList.remove("landed"));
    $(`sq${idx}`)?.classList.add("landed");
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
      turn: 0, busy: false, over: false, rolling: null,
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
    if (p.rest) {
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
    advance(n);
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
  // ボタン以外にフォーカスがあるときも、Space・Enter でサイコロを振れるようにする
  document.addEventListener("keydown", (e) => {
    if ($("play").hidden || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== " " && e.key !== "Enter") return;
    if (e.target.closest?.("button, a, input, textarea, select")) return;
    e.preventDefault();
    onRoll();
  });
  window.addEventListener("resize", () => { if (st) layoutBoard(false); });

  load();
})();
