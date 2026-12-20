// 旭川フラッシュPR
// お題（名所・名物）のデータは spots.js、写真は photos/ に分けている。
"use strict";
(() => {
  // ===== 設定 =====
  const PHOTOS = 6; // 1回に出す写真の枚数
  const FLASH_SEC = 1.8; // 最初に全部の写真を見せる時間（秒）。1枚あたりは これ÷枚数
  const THINK_SEC = 30; // 考える時間（秒）
  const TALK_SEC = 180; // PRの時間（全部の画像を合わせた秒）
  const WARN_SEC = 5; // 残りがこの秒数になったら、音と色で知らせる
  const STORAGE_KEY = "9th-city-site/presentation/v5"; // 途中保存（sessionStorage）のキー
  const SOUND_KEY = "9th-city-site/presentation/sound"; // 効果音のオンオフ（localStorage）のキー

  const SPOTS = window.SPOTS;
  const TITLE = document.title;
  const $ = (id) => document.getElementById(id);
  const byId = (id) => SPOTS.find((s) => s.id === id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const photoPage = (spot) => `https://www.city.asahikawa.hokkaido.jp/1400/photo/${spot.photo}.html`;

  function el(tag, text, cls) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  function link(text, url) {
    const a = el("a", text);
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  // お題の写真。answer のとき（答え合わせ）だけ、代わりの文に名前を入れる
  function photo(spot, answer) {
    const img = new Image();
    img.alt = answer ? spot.name : "お題の画像";
    img.addEventListener("load", () => {
      img.style.setProperty("--ratio", img.naturalWidth / img.naturalHeight);
    });
    img.src = `photos/${spot.id}.jpg`;
    return img;
  }

  // ===== 状態 =====
  // phase: start（最初の画面） / flash（写真を一気に見せる） / think（考える） / talk（PR） / answer（答え合わせ）
  // ids: いまの回のお題の id（出す順） / at: PR中の画像の番号（0から） / seen: 最初の画面を出てから使ったお題の id
  let state = { phase: "start", ids: [], at: 0, seen: [] };
  let shots = []; // ids と同じ順の写真（読み込み済み）
  let run = 0; // 画面が替わるたびに増やす。待っている間に別の画面へ移ったら続きをやめる

  function load() {
    try {
      const s = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
      if (!s || !Array.isArray(s.ids) || s.phase === "start" || s.ids.length !== PHOTOS || !s.ids.every(byId)) return;
      state.ids = s.ids;
      // 途中で読み込み直したら、同じ写真のまま、最初の画面の「続きから」で考える時間へ戻れる
      if (s.phase === "answer") {
        state.phase = "answer";
        state.seen = Array.isArray(s.seen) ? s.seen.filter(byId) : [...s.ids];
      }
    } catch { /* 保存が使えない・壊れているときは最初から */ }
  }
  function save() {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* 保存できなくても遊べる */ }
  }

  // ===== 音（Web Audio API でその場で作る） =====
  let audio = null;
  let soundOn = true;
  try { soundOn = localStorage.getItem(SOUND_KEY) !== "off"; } catch { /* 読めないときはオン */ }

  function showSound() {
    $("sound").textContent = `効果音：${soundOn ? "オン" : "オフ"}`;
    $("sound").setAttribute("aria-pressed", soundOn);
  }
  function toggleSound() {
    soundOn = !soundOn;
    try { localStorage.setItem(SOUND_KEY, soundOn ? "on" : "off"); } catch { /* 保存できなくても切り替わる */ }
    showSound();
    readyAudio();
    play([880]); // オンにしたときは、鳴るかどうかを確かめられるように1回鳴らす
  }

  // ボタンを押したときに用意しておかないと、ブラウザに止められる
  function readyAudio() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audio = audio || new Ctx();
    audio.resume().catch(() => {});
  }
  function play(freqs) {
    if (!audio || !soundOn) return;
    freqs.forEach((freq, i) => {
      const t = audio.currentTime + i * 0.18;
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.25, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  }

  // ===== 残り時間 =====
  let tick = 0;

  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

  function stopTimer() {
    clearInterval(tick);
    document.title = TITLE;
  }
  // sec 秒を数え、終わったら done を呼ぶ
  function startTimer(sec, label, done) {
    stopTimer();
    const endAt = Date.now() + sec * 1000;
    let warned = false;
    const onTick = () => {
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      if (!left) {
        done();
        return;
      }
      const warn = left <= WARN_SEC;
      $("time").textContent = mmss(left);
      $("time-label").textContent = label;
      $("timer").classList.toggle("warn", warn);
      document.title = `${mmss(left)} ${TITLE}`;
      if (warn && !warned) {
        warned = true;
        play([660]);
      }
    };
    tick = setInterval(onTick, 100);
    onTick();
  }

  // ===== 進行 =====
  function go(phase, change) {
    stopTimer();
    run++;
    Object.assign(state, { phase }, change);
    save();
    render();
    window.scrollTo(0, 0);
  }

  // 使っていないお題から選ぶ。足りなくなったら、直前の回だけを除いて選び直す
  function pick() {
    let rest = SPOTS.filter((s) => !state.seen.includes(s.id));
    if (rest.length < PHOTOS) {
      state.seen = [...state.ids];
      rest = SPOTS.filter((s) => !state.seen.includes(s.id));
    }
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    return rest.slice(0, PHOTOS).map((s) => s.id);
  }

  // 全部の写真を読み込む。読み込めたら true
  async function loadShots() {
    shots = state.ids.map((id) => photo(byId(id)));
    try {
      await Promise.all(shots.map((img) => img.decode()));
      return true;
    } catch {
      return false;
    }
  }

  async function flash() {
    readyAudio();
    const ids = pick();
    go("flash", { ids, at: 0, seen: [...state.seen, ...ids] });
    const now = run;
    $("flash-note").textContent = "画像を読み込み中…";
    const ok = await loadShots();
    if (now !== run) return;
    if (!ok) {
      $("flash-note").textContent = "画像を読み込めませんでした。最初の画面からやり直してください。";
      $("quit").hidden = false;
      return;
    }
    $("flash-note").textContent = "";
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // 動きを減らす設定のときは、切り替えずに全部を並べて見せる
      $("view").classList.add("all");
      $("view").replaceChildren(...shots);
      await sleep(FLASH_SEC * 1000);
    } else {
      const start = performance.now();
      for (let i = 0; i < shots.length; i++) {
        $("view").replaceChildren(shots[i]);
        await sleep(start + ((i + 1) * FLASH_SEC * 1000) / shots.length - performance.now());
        if (now !== run) return;
      }
    }
    if (now === run) think();
  }

  function think() {
    go("think", { at: 0 });
    startTimer(THINK_SEC, "シンキングタイム", talk);
  }

  // 残り時間は全部の画像で共通。次の画像へ移っても止めず、なくなったら途中でも答え合わせへ
  function talk() {
    play([880, 1175]);
    go("talk", { at: 0 });
    startTimer(TALK_SEC, "残り時間", finish);
  }
  function nextTalk() {
    if (state.at + 1 >= state.ids.length) {
      finish();
      return;
    }
    state.at++;
    save();
    render();
  }
  function finish() {
    play([880, 1175, 1568]);
    go("answer");
  }

  // 読み込み直したあとの「続きから」
  async function resume() {
    readyAudio();
    state.seen = [...state.ids];
    const now = ++run;
    if (await loadShots() && now === run) think();
  }

  // ===== 画面 =====
  function answerCard(id, i) {
    const s = byId(id);
    const li = el("li", "", "card");
    const body = el("div");
    const name = el("h3");
    name.append(el("span", `${i + 1}`, "no"), s.name);
    body.append(name, el("p", "PRの模範回答例", "pr-label"), el("p", s.pr, "pr"));
    if (s.refs.length) {
      const ref = el("p", "出典：", "ref");
      s.refs.forEach((r, n) => ref.append(n ? "、" : "", link(r.t, r.u)));
      body.append(ref);
    }
    li.append(photo(s, true), body);
    return li;
  }

  function render() {
    const { phase, ids, at } = state;
    $("start").hidden = phase !== "start";
    $("resume").hidden = !ids.length;
    $("play").hidden = !["flash", "think", "talk"].includes(phase);
    $("answer").hidden = phase !== "answer";
    document.body.classList.toggle("talk", phase === "talk");
    $("timer").hidden = phase === "flash";
    $("sound-row").hidden = phase === "flash";
    $("quit").hidden = phase === "flash"; // 画像を読み込めなかったときだけ、flash() で出す
    $("think").hidden = phase !== "think";
    $("count").hidden = $("next").hidden = phase !== "talk";
    $("flash-note").textContent = "";
    $("view").classList.remove("all");
    $("view").replaceChildren(...(phase === "talk" ? [shots[at]] : []));
    if (phase === "talk") {
      $("count").style.setProperty("--ratio", shots[at].naturalWidth / shots[at].naturalHeight);
      $("no").textContent = `${at + 1} / ${ids.length}枚目`;
      $("next").textContent = at + 1 < ids.length ? "次の画像へ" : "答え合わせへ";
    }
    $("answer-list").replaceChildren(...(phase === "answer" ? ids.map(answerCard) : []));
  }

  // ===== 確認用の一覧（?check を付けて開いたとき） =====
  function renderCheck() {
    $("start").hidden = true;
    $("check").hidden = false;
    $("check-list").replaceChildren(...SPOTS.map((s) => {
      const li = el("li");
      li.append(link(s.name, photoPage(s)), photo(s), el("p", `模範回答例（${s.pr.length}字）：${s.pr}`));
      return li;
    }));
  }

  const duration = (sec) => [sec >= 60 && `${Math.floor(sec / 60)}分`, sec % 60 && `${sec % 60}秒`].filter(Boolean).join("");
  for (const e of document.querySelectorAll("[data-photos]")) e.textContent = PHOTOS;
  $("flash-sec").textContent = duration(FLASH_SEC);
  $("think-sec").textContent = duration(THINK_SEC);
  for (const e of document.querySelectorAll("[data-talk]")) e.textContent = duration(TALK_SEC);

  for (const b of document.querySelectorAll(".begin")) b.addEventListener("click", flash);
  $("sound").addEventListener("click", toggleSound);
  showSound();
  $("resume").addEventListener("click", resume);
  $("skip").addEventListener("click", talk);
  $("next").addEventListener("click", nextTalk);
  for (const b of document.querySelectorAll(".reset")) b.addEventListener("click", () => go("start", { ids: [], at: 0, seen: [] }));

  if (new URLSearchParams(location.search).has("check")) {
    renderCheck();
  } else {
    load();
    render();
  }
})();
