// 100の質問
// 質問データは sets/*.txt（ネタ合わせの md と同じ書式）をそのまま読み込んで解釈する。
"use strict";
(() => {
  // ===== 設定 =====
  const TIME_LIMIT_SEC = 5; // 1問ごとの目安時間（秒）
  // 途中保存の sessionStorage のキー。タブ（ブラウザ）を閉じると消え、リロードでは残る
  const STORAGE_KEY = "9th-city-site/100q/v3"; // 同じ github.io オリジンの他サイトと衝突しないようプレフィックスを付ける
  const OLD_LOCAL_KEYS = ["9th-city-site/100q/v1", "9th-city-site/100q/v2", "9th-city-site/100q/v3"]; // 以前 localStorage に保存していたキー（読み込み時に消す）
  // 表示順。先頭（誤りのないもの）がはじめから選ばれる
  const SET_FILES = [
    { id: "practice", file: "sets/practice.txt" },
    { id: "general", file: "sets/general.txt" },
    { id: "asahikawa", file: "sets/asahikawa.txt" },
  ];
  // 選択肢の読み・言い換え（音声の照合用）。セットの中で「表示名/読み/言い換え」と書いても追加できる。
  // 短い言葉は前後の文脈がないので、同じ読みの別の漢字で返ってきやすい。よく出る同音異義語も入れておく
  const ALIASES = {
    "A型": ["えー", "a", "えーがた", "映画", "栄華"],
    "B型": ["びー", "b", "びーがた"],
    "O型": ["おー", "o", "おーがた", "大型", "おおがた"],
    "AB型": ["えーびー", "ab", "えーびーがた"],
    "ひみつ": ["秘密", "内緒", "ないしょ"],
    "右": ["みぎ", "右手", "みぎて", "右利き", "みぎきき"],
    "左": ["ひだり", "左手", "ひだりて", "左利き", "ひだりきき"],
    "両方": ["りょうほう", "両利き", "りょうきき", "両手", "りょうて"],
    "朝": ["あさ", "麻", "浅", "朝方", "あさがた"],
    "昼": ["ひる", "お昼", "おひる", "蛭", "昼間", "ひるま", "日中"],
    "夕方": ["ゆうがた", "夕", "ゆう"],
    "夜": ["よる", "寄る", "因る", "依る", "拠る", "夜間", "晩", "ばん"],
  };
  // はい/いいえの質問の言い換え。「はい、次」をコマンドとして扱うのはフリー回答のときだけなので、
  // はい/いいえの質問で「はい」と言っても確定コマンドとは混ざらない
  const YES = ["うん", "ええ", "イエス", "yes", "灰", "肺", "杯", "配", "背", "hi", "high", "はーい"];
  const NO = ["いえ", "いや", "ううん", "ノー", "no", "家", "言え", "いーえ"];
  // 選択肢の番号を話して選ぶときの言い方（「1番」「いちばん」など）
  const NUM_WORDS = [
    ["1", "一", "いち"], ["2", "二", "に"], ["3", "三", "さん"], ["4", "四", "よん"], ["5", "五", "ご"],
    ["6", "六", "ろく"], ["7", "七", "なな"], ["8", "八", "はち"], ["9", "九", "きゅう"],
  ];
  // 途中の認識結果で1つに決まったら、この時間（ミリ秒）だけ待って変わらなければ選ぶ
  const INTERIM_PICK_MS = 450;
  // 音声認識は無音が続くとブラウザ側で区切られ、その切り替わりの最中に話すと聞き落とす。
  // そこで、この時間（ミリ秒）音がなければこちらから認識をやり直し、次に話すときに備えておく
  const SILENCE_REFRESH_MS = 5000;
  // 認識をやり直すとき、前の認識を止めてから新しく開始するまでの間（ミリ秒）
  const RESTART_GAP_MS = 300;
  // 音声の取り込みが始まってから「話してOK」を出すまでの時間（ミリ秒）。それまでは「準備中」
  const READY_DELAY_MS = 700;
  // 画面が変わったあとの「準備中」の間は目安時間のカウントダウンを止める。ただし、この時間を過ぎたら始める
  const PREP_MAX_MS = 6000;
  // フリー回答：前の発話（またはキーボード入力）からこの時間（ミリ秒）以上あいて話し始めたら、追記ではなく上書きする
  // （「はい、次」だけの発話は除く）。普通に話しているときの短い区切りでは追記のまま
  const OVERWRITE_GAP_MS = 3000;
  const YN_LABEL = { "yes": "はい", "no": "いいえ" };
  // フリー回答の確定コマンド（発話の末尾が「はい、次」で終わるとき）
  const NEXT_CMD = /[\s、。，．,.!！]*(?:はい|ハイ)[\s、。，．,.!！っ]*(?:次|つぎ|ツギ)へ?[\s、。，．,.!！]*$/;
  // 入力のリセット（発話が「リセット」で終わるとき。norm した文字列に使う）
  const RESET_CMD = /りせっと$/;
  // 音声の追記の再開（追記を止めているときに、発話が「音声再開」「再開」で終わるとき。norm した文字列に使う）
  const RESUME_CMD = /(?:音声|おんせい)?(?:入力|にゅうりょく)?(?:再開|さいかい)$/;
  // 「戻る」「スキップ」（発話全体がこの言葉のときだけ。回答の文中の「戻る」などを拾わないように。norm した文字列に使う）
  const BACK_CMD = /^(?:前に|まえに)?(?:戻る|もどる|戻って|もどって)$/;
  const SKIP_CMD = /^すきっぷ(?:する|して)?$/;
  // 番号だけを話したとき（「1」「一」「いち」「2番」「3つ目」など）。発話全体がこの形のときだけ使う。
  // 「に」「し」「ご」「く」のような1音の読みは、ほかの言葉の聞き始めと紛れるので「番」などが付いたときだけ
  const NUM_ONLY = /^第?(?:([1-9])|([一二三四五六七八九])|(いち|さん|よん|ろく|なな|しち|はち|きゅう)|(に|し|ご|く)(?=番|ばん|つめ|つ目|こめ|個目))(?:番目?|ばんめ?|つめ|つ目|こめ|個目)?(?:です|で)?$/;
  const NUM_KANJI = "一二三四五六七八九";
  const NUM_KANA = { いち: 1, に: 2, さん: 3, よん: 4, し: 4, ご: 5, ろく: 6, なな: 7, しち: 7, はち: 8, きゅう: 9, く: 9 };

  const $ = (id) => document.getElementById(id);
  const sets = {}; // id -> 解釈済みのセット
  let state = null; // 進行中の状態（sessionStorage に保存する）

  // ===== 質問データの解釈 =====
  function norm(s) {
    return s.normalize("NFKC").toLowerCase()
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
      .replace(/[\s、。，．,.!！?？・「」『』"'〜~]/g, "");
  }

  function parseSet(id, text) {
    const errors = [];
    const lines = text.replace(/\r/g, "").split("\n");
    let title = id;
    let chapter = "";
    const root = [];
    const byId = {};
    const stack = [{ indent: -1, kind: "list", list: root }];
    let closeQ = null;
    lines.forEach((raw, n) => {
      const indent = raw.replace(/\t/g, "    ").match(/^ */)[0].length;
      const line = raw.trim();
      let m;
      if (!stack.some((s) => s.kind === "q") && (m = line.match(/^# (.+)$/))) {
        title = m[1].replace(/^100の質問[：:]\s*/, "");
        return;
      }
      if (line === "---") {
        chapter = "";
        stack.length = 1;
        return;
      }
      if ((m = line.match(/^## (.+)$/))) {
        chapter = m[1];
        stack.length = 1;
        return;
      }
      if ((m = line.match(/^-\s+\*\*(Q[\d-]+)\*\*\s+((?:\[[^\]]+\]\s*)+)(.+)$/))) {
        const qid = m[1];
        const tags = [...m[2].matchAll(/\[([^\]]+)\]/g)].map((t) => t[1]);
        let body = m[3].trim();
        const type = tags.includes("YN") ? "yn" : tags.includes("選択") ? "pick" : "free";
        let choices = [];
        if (type === "pick") {
          const parts = body.split(/[｜|]/).map((s) => s.trim()).filter(Boolean);
          body = parts.shift();
          choices = parts;
          if (choices.length < 3) errors.push(`${qid}: 選択式の選択肢は3つ以上にしてください`);
        } else if (type === "yn") {
          choices = ["はい", "いいえ"];
        }
        const q = { id: qid, type, q: body, chapter, close: tags.includes("締め"), opts: choices.map(parseChoice), branch: {} };
        q.opts.forEach((o, i) => {
          for (const w of NUM_WORDS[i] || []) o.keys.push(norm(`${w}番`), norm(`${w}ばん`));
        });
        if (q.type === "yn") {
          q.opts[0].keys.push(...YES.map(norm));
          q.opts[1].keys.push(...NO.map(norm));
        }
        while (stack[stack.length - 1].indent >= indent) stack.pop();
        const top = stack[stack.length - 1];
        if (top.kind !== "list") {
          errors.push(`${n + 1}行目 ${qid}: 分岐（「- はい →」など）の下に書いてください`);
          return;
        }
        if (byId[qid]) errors.push(`${qid}: 質問IDが重複しています`);
        byId[qid] = q;
        if (q.close) {
          if (top.list !== root) errors.push(`${qid}: 締めの質問は本線に置いてください`);
          if (closeQ) errors.push(`${qid}: 締めの質問は1つだけにしてください`);
          closeQ = q;
        }
        top.list.push(q);
        stack.push({ indent, kind: "q", q });
        return;
      }
      if ((m = line.match(/^-\s+(.+?)\s*(?:→|->)\s*$/))) {
        while (stack[stack.length - 1].indent >= indent) stack.pop();
        const top = stack[stack.length - 1];
        if (top.kind !== "q") return; // 記法の説明など、質問の下にない行は無視する
        const q = top.q;
        let label = m[1].replace(/^「|」$/g, "");
        if (q.type === "yn") label = YN_LABEL[label.toLowerCase()] ?? label;
        if (!q.opts.some((o) => o.label === label)) {
          errors.push(`${q.id}: 分岐「${label}」が選択肢にありません`);
          return;
        }
        const list = [];
        q.branch[label] = list;
        stack.push({ indent, kind: "list", list });
      }
    });
    for (const q of Object.values(byId)) {
      for (const [label, list] of Object.entries(q.branch)) {
        if (!list.length) errors.push(`${q.id}: 分岐「${label}」の先に質問がありません`);
      }
    }
    if (!root.length) errors.push("質問がありません");
    return { id, title, root, byId, closeQ, total: root.length, errors };
  }

  function parseChoice(s) {
    const [label, ...more] = s.split("/").map((x) => x.trim()).filter(Boolean);
    const keys = [label, ...more, ...(ALIASES[label] || [])].map(norm).filter(Boolean);
    return { label, keys };
  }

  // ===== 出題の順番 =====
  // cursor は [[分岐の親ID または "", 位置], ...] のスタック。"" は本線。
  function listOf(set, key) {
    if (key === "") return set.root;
    const i = key.lastIndexOf(">");
    return set.byId[key.slice(0, i)].branch[key.slice(i + 1)];
  }

  function normalize(set, cur) {
    const st = cur.map((f) => [...f]);
    for (;;) {
      if (!st.length) return null;
      const top = st[st.length - 1];
      const list = listOf(set, top[0]);
      if (top[1] >= list.length) {
        st.pop();
        if (st.length) st[st.length - 1][1]++;
        continue;
      }
      if (list[top[1]].close) { top[1]++; continue; } // 締めは最後に出すので、通常の流れでは飛ばす
      return st;
    }
  }

  function currentQuestion(set) {
    if (state.atClose) return set.closeQ;
    const top = state.cursor[state.cursor.length - 1];
    return listOf(set, top[0])[top[1]];
  }

  // 回答後に次の位置へ進める（state を書き換える）
  function advance(set, q, label) {
    let cur = null;
    if (!state.atClose) {
      cur = state.cursor.map((f) => [...f]);
      if (label && q.branch[label]) cur.push([`${q.id}>${label}`, 0]);
      else cur[cur.length - 1][1]++;
      cur = normalize(set, cur);
    }
    state.cursor = cur;
    settle(set);
  }

  function settle(set) {
    const n = state.history.length;
    state.atClose = false;
    if (n >= set.total) state.done = true;
    else if (set.closeQ && (n === set.total - 1 || !state.cursor)) state.atClose = true;
    else if (!state.cursor) state.done = true;
  }

  // ===== 保存 =====
  function save() {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* 保存できない環境では何もしない */ }
  }

  function loadSaved() {
    let s;
    try { s = JSON.parse(sessionStorage.getItem(STORAGE_KEY)); } catch { return null; }
    if (!s || s.v !== 3) return null;
    const set = sets[s.set];
    if (!set || set.errors.length) return null;
    try {
      if (!s.done) {
        if (!s.atClose && !s.cursor) return null;
        state = s;
        if (!currentQuestion(set)) throw new Error();
      }
      if (s.history.some((h) => !set.byId[h.id])) throw new Error();
      return s;
    } catch {
      state = null;
      return null;
    }
  }

  // ===== 音声認識 =====
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const speech = {
    rec: null, wanted: false, running: false, base: 0, seen: 0, error: "",
    pickTimer: 0, watchdog: 0, restartTimer: 0,
    hasInterim: false, lastResult: 0, lastSoundStart: 0, downSince: 0, readyAt: Infinity, uttStart: null,
    start() {
      if (!SR) return;
      this.wanted = true;
      this.error = "";
      if (!this.rec && !this.restartTimer) this.scheduleOpen();
      clearInterval(this.watchdog);
      this.watchdog = setInterval(() => this.check(), 250);
      updateMic();
    },
    stop() {
      this.wanted = false;
      clearInterval(this.watchdog);
      this.close();
      updateMic();
    },
    // 認識を新しく作って開始する（止めたものを使い回さず、毎回作り直す）
    open() {
      clearTimeout(this.restartTimer);
      this.restartTimer = 0;
      if (!this.wanted) return;
      const r = this.create();
      this.rec = r;
      try {
        r.start();
      } catch {
        this.rec = null;
        this.scheduleOpen(); // 開始に失敗したら少し待ってやり直す
      }
    },
    // 今の認識を止めて捨てる。止めた認識から遅れて届くイベントは無視する
    close() {
      clearTimeout(this.restartTimer);
      this.restartTimer = 0;
      const r = this.rec;
      this.rec = null;
      this.running = false;
      this.hasInterim = false;
      this.readyAt = Infinity;
      this.downSince = performance.now();
      if (r) { try { r.abort(); } catch { /* 停止済み */ } }
    },
    // 前の認識が終わりきるまで少し間をあけてから、新しく開始する
    scheduleOpen() {
      clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(() => this.open(), RESTART_GAP_MS);
    },
    // 認識をやり直す
    refresh() {
      if (!this.wanted) return;
      this.close();
      this.scheduleOpen();
      updateMic();
    },
    // 定期的に呼ぶ：止まっていたら開始し、言葉が聞き取れない状態が続いていたらやり直す
    check() {
      if (this.wanted && !this.rec && !this.restartTimer) this.open();
      const now = performance.now();
      const quiet = now - this.lastResult;
      // 途中結果がある間や、音が出始めた直後（言葉として聞き取られる前）はやり直さない。
      // ただし雑音でも音は検出されるので、待つのは一定時間まで
      const busy = (this.hasInterim || now - this.lastSoundStart < 1500) && quiet < SILENCE_REFRESH_MS * 3;
      if (this.running && now >= this.readyAt && quiet > SILENCE_REFRESH_MS && !busy) this.refresh();
      updateMic();
    },
    // 質問が変わったら、それまでの発話は使わず、認識もやり直して新しい状態から聞き取る
    reset() {
      clearTimeout(this.pickTimer);
      showHeard("");
      this.refresh();
      updateMic();
    },
    create() {
      const r = new SR();
      r.lang = "ja-JP";
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 5; // 1つ目が同音異義語でも、ほかの候補で合うことがある
      const mine = () => r === this.rec;
      r.onstart = () => {
        if (!mine()) return;
        this.running = true;
        this.base = 0;
        this.seen = 0;
        this.hasInterim = false;
        this.uttStart = null;
        this.lastResult = performance.now();
        // 音声の取り込みが始まってから、少し置いて「話してOK」にする（onaudiostart が来なければここから数える）
        this.readyAt = performance.now() + READY_DELAY_MS;
        updateMic();
      };
      r.onaudiostart = () => {
        if (!mine()) return;
        this.readyAt = performance.now() + READY_DELAY_MS;
        this.lastResult = performance.now();
        updateMic();
      };
      r.onend = () => {
        if (!mine()) return;
        // 無音などでブラウザ側が止めたら、作り直して再開する（キーボードで入力している間にもよく止まる）
        this.close();
        this.scheduleOpen();
        updateMic();
      };
      r.onsoundstart = () => { if (mine()) this.lastSoundStart = performance.now(); };
      r.onerror = (e) => {
        if (!mine()) return;
        const msg = { "no-speech": "音声が検出されませんでした", network: "通信エラー", "audio-capture": "マイクを使えません", "not-allowed": "マイクが許可されていません" }[e.error];
        if (e.error !== "aborted") vlog(`認識エラー：${msg || e.error}`, "ng");
        if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "audio-capture") {
          this.error = "マイクが使えません。ブラウザのマイクの許可を確認してください。キーボードとクリックで続けられます。";
          this.stop();
        }
      };
      r.onresult = (e) => {
        if (!mine()) return;
        const now = performance.now();
        this.seen = e.results.length;
        this.lastResult = now;
        if (this.uttStart === null) this.uttStart = now; // この発話の聞き取りが始まった時刻
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (i < this.base || !mine()) continue;
          const res = e.results[i];
          if (res.isFinal) {
            this.base = i + 1;
            // 中身が空の確定結果（再開時や雑音で届くことがある）は無視する
            const alts = [...res].map((a) => a.transcript).filter((t) => t.trim());
            const started = this.uttStart;
            this.uttStart = null;
            if (!alts.length) { vlog("（中身が空の結果。無視）", "ng"); continue; }
            clearTimeout(this.pickTimer);
            onSpeech(alts, started ?? now);
          } else {
            interim += res[0].transcript;
          }
        }
        if (!mine()) return; // 確定結果で質問が変わり、認識をやり直した
        this.hasInterim = !!interim.trim();
        if (this.hasInterim && this.uttStart === null) this.uttStart = now;
        updateMic();
        if (this.hasInterim) onInterim(interim);
      };
      return r;
    },
  };

  // 画面を開いた時点でマイクの許可を求めておく（問題の途中で許可のダイアログが出ないように）
  async function askMicPermission() {
    if (!SR || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      $("mic-denied").hidden = true;
    } catch {
      $("use-mic").checked = false;
      $("mic-denied").hidden = false;
    }
  }

  // ===== 画面 =====
  // paused: フリー回答でキーボード入力を始めたら、音声をテキストボックスに追記するのを止める
  // shownAt: 質問を表示した時刻（回答時間・総経過時間用）。countFrom: 目安時間のカウントダウンを始めた時刻
  const view = {
    set: null, q: null, shownAt: 0, renderedAt: 0, countFrom: null, timer: 0, over: false, cand: [], paused: false, composing: false,
  };

  const fmtTime = (ms) => {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
    const ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  const curElapsed = () => performance.now() - view.shownAt;
  const totalMs = (withCurrent) =>
    state.history.reduce((a, h) => a + (h.ms || 0), 0) + (state.extraMs || 0) + (withCurrent ? curElapsed() : 0);

  // 回答画面を離れるとき（リロード・タブを閉じる・スタート画面へ）に、今の質問の経過時間を残す
  function keepCurrentTime() {
    if (!state || state.done || $("play").hidden || !view.q) return;
    state.curMs = curElapsed();
    save();
  }

  function show(screen) {
    for (const id of ["start", "play", "result"]) $(id).hidden = id !== screen;
    window.scrollTo(0, 0);
  }

  function renderStart() {
    clearInterval(view.timer);
    speech.stop();
    const list = $("setlist");
    list.textContent = "";
    let firstOk = true;
    for (const { id } of SET_FILES) {
      const set = sets[id];
      if (!set) continue;
      const label = document.createElement("label");
      label.className = "set";
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "set";
      input.value = id;
      input.disabled = set.errors.length > 0;
      if (!input.disabled && firstOk) { input.checked = true; firstOk = false; }
      const text = document.createElement("span");
      text.innerHTML = `<b></b> <small></small>`;
      text.querySelector("b").textContent = set.title;
      text.querySelector("small").textContent = `全${set.total}問`;
      label.append(input, text);
      if (set.errors.length) {
        const err = document.createElement("span");
        err.className = "err";
        err.textContent = "質問データに誤りがあります：" + set.errors.join(" / ");
        label.append(err);
      }
      list.append(label);
    }
    const saved = state;
    $("resume").hidden = !saved;
    if (saved) {
      const set = sets[saved.set];
      $("resume-title").textContent = set.title;
      $("resume-progress").textContent = saved.done ? "回答済み" : `${saved.history.length + 1} / ${set.total} 問目から`;
      $("resume-btn").textContent = saved.done ? "結果を見る" : "続きから再開";
    }
    $("use-mic").disabled = !SR;
    if (!SR) $("use-mic").checked = false;
    $("no-sr").hidden = !!SR;
    show("start");
  }

  function startNew() {
    const id = document.querySelector("input[name=set]:checked")?.value;
    if (!id) return;
    if (state && !state.done && !confirm("途中の回答は消えます。最初から始めますか？")) return;
    const set = sets[id];
    state = {
      v: 3, set: id, history: [], cursor: normalize(set, [["", 0]]), atClose: false, cameBack: false, done: false,
      draft: "", extraMs: 0, curMs: 0,
    };
    settle(set);
    save();
    begin();
  }

  function begin() {
    if ($("use-mic").checked && SR) speech.start();
    if (state.done) renderResult();
    else renderQuestion();
  }

  function renderQuestion() {
    const set = sets[state.set];
    const q = currentQuestion(set);
    view.set = set;
    view.q = q;
    view.cand = [];
    const n = state.history.length + 1;
    $("progress").textContent = `${n} / ${set.total}`;
    $("pfill").style.width = `${((n - 1) / set.total) * 100}%`;
    $("chapter").textContent = q.chapter;
    $("qtext").textContent = q.q;
    $("say").textContent = "";

    const last = state.history[state.history.length - 1];
    $("last").textContent = last ? `直前の回答：${last.q} → ${last.skip ? "スキップ" : last.a}` : "";
    // 分岐の質問の直後でだけ、1つ前（分岐の質問）に戻れる
    const lastQ = last && set.byId[last.id];
    const canBack = !state.cameBack && lastQ && Object.keys(lastQ.branch).length > 0;
    $("back").hidden = !canBack;
    if (canBack) $("back").textContent = `← 「${lastQ.q}」に戻って答え直す`;

    const isFree = q.type === "free";
    $("free").hidden = !isFree;
    $("choices").hidden = isFree;
    $("next").hidden = !isFree;
    $("reset").hidden = !isFree;
    setPaused(false);
    if (isFree) {
      $("ans").value = state.draft || "";
      autoSize();
    } else {
      const box = $("choices");
      box.textContent = "";
      q.opts.forEach((o, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "choice";
        b.dataset.label = o.label;
        b.innerHTML = `<span class="key"></span><span></span>`;
        b.firstChild.textContent = i + 1;
        b.lastChild.textContent = o.label;
        if (state.prevAnswer === o.label) b.classList.add("prev");
        b.addEventListener("click", () => answer(o.label));
        box.append(b);
      });
      box.style.setProperty("--cols", Math.min(q.opts.length, q.opts.length === 4 ? 2 : 3));
    }
    renderHint();
    state.prevAnswer = undefined;

    const card = $("qcard");
    card.classList.remove("over", "enter");
    void card.offsetWidth;
    card.classList.add("enter");
    view.over = false;
    $("skip").hidden = true;
    view.shownAt = performance.now() - (state.curMs || 0);
    view.renderedAt = performance.now();
    view.countFrom = null;
    view.lastActivity = performance.now();
    state.curMs = 0;
    clearInterval(view.timer);
    view.timer = setInterval(tick, 100);
    tick();
    speech.reset();
    show("play");
    if (isFree) $("ans").focus();
    else document.activeElement?.blur();
  }

  function tick() {
    const now = performance.now();
    $("total").textContent = fmtTime(totalMs(true));
    updateMic(); // 聞き取りの状態の表示もカウントダウンと同じタイミングで切り替える
    // 目安時間のカウントダウンは、音声で答えるときは画面が変わったあとの「準備中」が終わってから始める。
    // （この質問のために作り直した認識が「話してOK」になったら。いつまでも準備が終わらなければ PREP_MAX_MS で始める）
    if (view.countFrom === null) {
      const ready = speech.running && speech.readyAt > view.renderedAt && now >= speech.readyAt;
      if (!speech.wanted || ready || now - view.renderedAt > PREP_MAX_MS) view.countFrom = now;
    }
    if (view.countFrom === null) {
      $("timer-label").textContent = "準備中";
      $("timer").textContent = `${TIME_LIMIT_SEC}秒`;
      $("timerbox").classList.remove("over");
      return;
    }
    const remain = TIME_LIMIT_SEC - (now - view.countFrom) / 1000;
    if (remain > 0) {
      $("timer-label").textContent = "目安 あと";
      $("timer").textContent = `${Math.ceil(remain)}秒`;
    } else {
      $("timer-label").textContent = "超過";
      $("timer").textContent = `+${Math.floor(-remain)}秒`;
      if (!view.over) {
        view.over = true;
        $("qcard").classList.add("over");
        $("skip").hidden = false;
      }
    }
    $("timerbox").classList.toggle("over", remain <= 0);
  }

  function answer(label, skip = false) {
    const set = view.set;
    const q = view.q;
    state.history.push({
      id: q.id, q: q.q, a: skip ? "" : label, skip,
      ms: Math.round(curElapsed()), // 表示してからの時間（総経過時間に使う）
      answerMs: view.countFrom === null ? 0 : Math.round(performance.now() - view.countFrom), // 回答時間（準備中を除く）
      cur: state.cursor, atClose: state.atClose,
    });
    state.cameBack = false;
    state.draft = "";
    state.curMs = 0;
    advance(set, q, skip ? null : label);
    save();
    if (state.done) renderResult();
    else renderQuestion();
  }

  function goBack() {
    const last = state.history.pop();
    state.cursor = last.cur;
    state.atClose = last.atClose;
    state.cameBack = true;
    state.done = false;
    // 戻る前に使った時間も総経過時間には含める
    state.extraMs = (state.extraMs || 0) + (last.ms || 0) + curElapsed();
    state.curMs = 0;
    state.draft = "";
    state.prevAnswer = last.skip ? undefined : last.a;
    save();
    renderQuestion();
  }

  function confirmFree() {
    const v = $("ans").value.trim();
    if (!v) {
      $("say").textContent = "回答が空です。話すか入力してから次へ進んでください。";
      $("ans").focus();
      return;
    }
    answer(v);
  }

  // ===== 音声の結果 =====
  // 聞き取りの記録。質問が変わっても残し、新しいものを上に数件だけ出す
  const VOICE_LOG_MAX = 1; // 直前の1件だけ
  function vlog(text, kind = "") {
    const ol = $("vl");
    const li = document.createElement("li");
    if (kind) li.className = kind;
    const n = state ? state.history.length + 1 : "";
    li.textContent = `${n ? `[${n}問目] ` : ""}${text}`;
    ol.prepend(li);
    while (ol.children.length > VOICE_LOG_MAX) ol.lastChild.remove();
  }
  const altsText = (alts) => alts.map((a) => `「${a}」`).join(" / ");

  function showHeard(text, interim) {
    $("heard").textContent = text ? (interim ? `認識中：${text}` : text) : "";
  }

  // 途中の認識結果：表示し、選択式で1つに決まったら少し待って選ぶ（確定結果を待つと短い言葉で遅くなるため）
  function onInterim(text) {
    showHeard(text, true);
    const q = view.q;
    clearTimeout(speech.pickTimer);
    if ($("play").hidden || !q || q.type === "free") return;
    const hit = matchChoices(q, text);
    if (hit.length !== 1) return;
    speech.pickTimer = setTimeout(() => {
      if (view.q !== q || $("play").hidden) return;
      vlog(`「${text}」（途中）→ ${q.opts[hit[0]].label} を選択`, "ok");
      answer(q.opts[hit[0]].label);
    }, INTERIM_PICK_MS);
  }

  function onSpeech(alts, started = performance.now()) {
    if ($("play").hidden || !view.q) return;
    const q = view.q;
    const text = alts[0];
    if (RESET_CMD.test(norm(text))) { vlog(`「${text}」→ リセット`, "ok"); resetInput(); return; }
    // 「戻る」「スキップ」：ボタンが出ているとき（戻れる・スキップできるとき）だけ実行する
    if (BACK_CMD.test(norm(text))) {
      if (!$("back").hidden) { vlog(`「${text}」→ 前の質問に戻る`, "ok"); goBack(); }
      else { vlog(`「${text}」→ 今は戻れません（戻れるのは分岐の質問のすぐ次だけ）`, "ng"); $("say").textContent = "この質問からは戻れません"; }
      return;
    }
    if (SKIP_CMD.test(norm(text))) {
      if (!$("skip").hidden) { vlog(`「${text}」→ スキップ`, "ok"); answer("", true); }
      else { vlog(`「${text}」→ まだスキップできません（目安時間を過ぎたらできます）`, "ng"); $("say").textContent = "目安時間を過ぎるとスキップできます"; }
      return;
    }
    if (q.type === "free") {
      const ta = $("ans");
      if (view.paused) {
        // 追記を止めている間も「はい、次」と「音声再開」は受け付ける
        if (RESUME_CMD.test(norm(text))) {
          vlog(`「${text}」→ 音声入力を再開`, "ok");
          setPaused(false);
          view.lastActivity = performance.now();
          showHeard("音声入力を再開しました");
        }
        else if (NEXT_CMD.test(text)) { vlog(`「${text}」→ 次へ`, "ok"); confirmFree(); }
        else { vlog(`「${text}」→ キーボード入力中のため追記せず`, "ng"); showHeard(`（キーボード入力中のため追記していません）${text}`); }
        return;
      }
      if (view.composing) {
        // 日本語入力の変換中に書き込むと、変換中の文字が消えてしまうので書き込まない
        setPaused(true);
        vlog(`「${text}」→ 変換中のため追記せず`, "ng");
        showHeard(`（キーボード入力中のため追記していません）${text}`);
        return;
      }
      const said = text.trim();
      // しばらく間があいてから話し始めたら、言い直しとみなして上書きする（「はい、次」だけのときは除く）
      const cmdOnly = NEXT_CMD.test(said) && !said.replace(NEXT_CMD, "").trim();
      const overwrite = !cmdOnly && ta.value.trim() !== "" && started - view.lastActivity >= OVERWRITE_GAP_MS;
      const base = overwrite ? "" : ta.value;
      vlog(`「${text}」→ 回答に${overwrite ? "上書き" : "追記"}${NEXT_CMD.test(base + said) ? "して次へ" : ""}`, "ok");
      if (overwrite) {
        ta.value = said;
      } else {
        // 末尾に追記する（カーソルが途中にあれば、その位置はそのまま）
        const atEnd = ta.selectionStart === ta.value.length;
        ta.setRangeText(said, ta.value.length, ta.value.length, atEnd ? "end" : "preserve");
      }
      view.lastActivity = performance.now();
      showHeard("");
      if (NEXT_CMD.test(ta.value)) {
        ta.value = ta.value.replace(NEXT_CMD, "");
        state.draft = ta.value;
        if (ta.value.trim()) { confirmFree(); return; }
      }
      state.draft = ta.value;
      save();
      autoSize();
      return;
    }
    // 選択式：候補のどれかで1つに決まればそれを選ぶ
    showHeard(`聞き取り：${text}`);
    let best = null;
    for (const alt of alts) {
      const hit = matchChoices(q, alt);
      if (hit.length === 1) {
        vlog(`${altsText(alts)} → ${q.opts[hit[0]].label} を選択${alt !== text ? `（「${alt}」で一致）` : ""}`, "ok");
        answer(q.opts[hit[0]].label);
        return;
      }
      if (hit.length > 1 && !best) best = hit;
    }
    vlog(`${altsText(alts)} → ${best ? `候補：${best.map((i) => q.opts[i].label).join(" / ")}` : "一致なし"}`, "ng");
    if (best) {
      view.cand = best;
      const buttons = [...$("choices").children];
      buttons.forEach((b, i) => b.classList.toggle("cand", best.includes(i)));
      buttons[best[0]].focus();
      $("say").textContent = `「${text}」… どれか1つをクリックするか、Enter で確定してください`;
    } else {
      $("say").textContent = `「${text}」は選択肢と一致しませんでした`;
    }
  }

  // 今の入力を消す（ボタンか、音声で「リセット」）
  function resetInput() {
    $("say").textContent = "";
    showHeard("");
    if (view.q.type === "free") {
      $("ans").value = "";
      state.draft = "";
      save();
      autoSize();
      setPaused(false);
      $("ans").focus();
    } else {
      view.cand = [];
      for (const b of $("choices").children) b.classList.remove("cand");
      document.activeElement?.blur();
    }
  }

  function setPaused(on) {
    view.paused = on;
    $("resume-voice").hidden = !(on && speech.wanted);
    if (!on) showHeard("");
    else if (speech.wanted) showHeard("キーボード入力中のため、音声の追記を止めています（「音声再開」で再開）");
  }

  function matchChoices(q, text) {
    const t = norm(text);
    const num = t.match(NUM_ONLY);
    if (num) {
      const n = num[1] ? Number(num[1]) : num[2] ? NUM_KANJI.indexOf(num[2]) + 1 : NUM_KANA[num[3] || num[4]];
      return n >= 1 && n <= q.opts.length ? [n - 1] : [];
    }
    const found = [];
    q.opts.forEach((o, idx) => {
      for (const k of o.keys) {
        for (let p = t.indexOf(k); p >= 0; p = t.indexOf(k, p + 1)) found.push({ idx, s: p, e: p + k.length });
      }
    });
    // 長い言葉を優先（「AB型」の中の「A」、「ううん」の中の「うん」などを除く）
    found.sort((a, b) => (b.e - b.s) - (a.e - a.s) || a.s - b.s);
    const used = new Array(t.length).fill(false);
    const hit = new Set();
    for (const f of found) {
      let ok = true;
      for (let i = f.s; i < f.e; i++) if (used[i]) { ok = false; break; }
      if (!ok) continue;
      for (let i = f.s; i < f.e; i++) used[i] = true;
      hit.add(f.idx);
    }
    return [...hit].sort();
  }

  function updateMic() {
    const b = $("mic");
    b.hidden = !SR;
    b.classList.toggle("on", speech.wanted);
    b.classList.toggle("live", speech.running);
    // 無音でのやり直しは一瞬なので、しばらく止まったままのときだけ「接続中」と出す
    const down = speech.wanted && !speech.running && performance.now() - speech.downSince > 1500;
    b.textContent = speech.wanted ? (down ? "🎤 接続中…" : "🎤 音声オン") : "🎤 音声オフ";
    // 聞き取りの状態：話し始めてよいか（ready）、音を拾っている（hearing）、切り替え中（wait）
    const listen = $("listen");
    listen.hidden = !speech.wanted;
    // 「聞き取り中」は、実際に言葉が聞き取れている（途中結果が出ている）ときだけ
    const st = speech.hasInterim ? "hearing" : !speech.running || performance.now() < speech.readyAt ? "wait" : "ready";
    if (listen.dataset.state !== st) {
      listen.dataset.state = st;
      listen.textContent = { ready: "● 話してOK", hearing: "● 聞き取り中", wait: "○ 準備中…" }[st];
    }
    $("voicelog").hidden = !speech.wanted;
    $("mic-error").textContent = speech.error;
    $("mic-error").hidden = !speech.error;
  }

  function autoSize() {
    const ta = $("ans");
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight + 2}px`;
  }

  // ===== 結果 =====
  function renderResult() {
    clearInterval(view.timer);
    speech.stop();
    const set = sets[state.set];
    $("result-title").textContent = set.title;
    $("result-total").textContent = fmtTime(totalMs(false));
    const ol = $("rlist");
    ol.textContent = "";
    for (const h of state.history) {
      const li = document.createElement("li");
      li.innerHTML = `<div class="rq"></div><div class="ra"><span></span> <small></small></div>`;
      li.firstChild.textContent = h.q;
      li.querySelector(".ra span").textContent = h.skip ? "スキップ" : h.a;
      li.querySelector(".ra small").textContent = `${sec(h.answerMs ?? h.ms)}秒`;
      if (h.skip) li.lastChild.classList.add("skipped");
      ol.append(li);
    }
    $("copy-msg").textContent = "";
    show("result");
  }

  const sec = (ms) => ((ms || 0) / 1000).toFixed(1);

  // CSV（列：No, 質問, 回答, 回答時間〔秒。画面が変わったあとの準備中を除く〕）
  function resultCsv() {
    const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = [["No", "質問", "回答", "回答時間"]];
    state.history.forEach((h, i) => rows.push([String(i + 1), h.q, h.skip ? "スキップ" : h.a, sec(h.answerMs ?? h.ms)]));
    return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  async function copyResult() {
    const text = resultCsv();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    $("copy-msg").textContent = "コピーしました";
  }

  function downloadResult() {
    // Excel で文字化けしないよう BOM を付ける
    const blob = new Blob(["﻿" + resultCsv()], { type: "text/csv;charset=utf-8" });
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    // セット名の末尾に「（〜向け）」のような括弧書きがあれば、ファイル名では省く
    const name = sets[state.set].title.replace(/（[^（）]*）$/, "");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `100の質問（${name}）-${ymd}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ===== 操作 =====
  function bind() {
    $("start-btn").addEventListener("click", startNew);
    $("resume-btn").addEventListener("click", begin);
    $("to-start").addEventListener("click", () => { keepCurrentTime(); renderStart(); });
    $("to-start-2").addEventListener("click", renderStart);
    $("mic").addEventListener("click", () => {
      if (speech.wanted) speech.stop(); else speech.start();
      if (view.q) { setPaused(view.paused); renderHint(); }
    });
    $("next").addEventListener("click", confirmFree);
    $("reset").addEventListener("click", resetInput);
    $("resume-voice").addEventListener("click", () => { setPaused(false); view.lastActivity = performance.now(); $("ans").focus(); });
    window.addEventListener("pagehide", keepCurrentTime);
    document.addEventListener("visibilitychange", () => { if (document.hidden) keepCurrentTime(); });
    $("skip").addEventListener("click", () => answer("", true));
    $("back").addEventListener("click", goBack);
    $("copy").addEventListener("click", copyResult);
    $("download").addEventListener("click", downloadResult);
    const ta = $("ans");
    ta.addEventListener("input", () => { state.draft = ta.value; view.lastActivity = performance.now(); save(); autoSize(); });
    // キーボードで直し始めたら、音声の追記を止める（プログラムからの書き換えでは beforeinput は起きない）
    ta.addEventListener("beforeinput", () => { if (speech.wanted && !view.paused) setPaused(true); });
    ta.addEventListener("compositionstart", () => { view.composing = true; if (speech.wanted && !view.paused) setPaused(true); });
    ta.addEventListener("compositionend", () => { view.composing = false; });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        confirmFree();
      }
    });
    document.addEventListener("keydown", (e) => {
      if ($("play").hidden || !view.q || view.q.type === "free") return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= view.q.opts.length) {
        e.preventDefault();
        answer(view.q.opts[n - 1].label);
      }
    });
  }

  function renderHint() {
    const q = view.q;
    const voice = SR && speech.wanted;
    if (q.type === "free") {
      $("hint").textContent = voice
        ? "話し終えたら「はい、次」・Enter・「次へ」ボタンで次へ。少し間をあけて話し直すと上書きされます。「リセット」で入力を消せます。キーボードで直し始めると音声の追記は止まり、「音声再開」と言うかボタンで再開します（止まっている間も「はい、次」は使えます）"
        : "入力したら Enter か「次へ」ボタンで次へ（Shift+Enter で改行）";
    } else {
      $("hint").textContent = voice ? "選択肢（または「1番」などの番号）を話すか、クリック・数字キーで選んでください。1語だけだと聞き取りにくいときは「朝です」「1番」のように言うと拾いやすくなります" : "クリックか数字キーで選んでください";
    }
  }

  async function init() {
    $("limit").textContent = TIME_LIMIT_SEC;
    $("silence-sec").textContent = SILENCE_REFRESH_MS / 1000; // 設定を変えたら説明の秒数も合わせて変わる
    bind();
    updateMic();
    askMicPermission();
    // 以前の版が localStorage に残した途中保存を消す
    try { for (const k of OLD_LOCAL_KEYS) localStorage.removeItem(k); } catch { /* 使えない環境では何もしない */ }
    await Promise.all(SET_FILES.map(async ({ id, file }) => {
      try {
        const res = await fetch(file, { cache: "no-cache" });
        if (!res.ok) throw new Error(res.status);
        sets[id] = parseSet(id, await res.text());
      } catch (e) {
        sets[id] = { id, title: file, total: 0, errors: [`読み込めませんでした（${e.message}）`] };
      }
      if (sets[id].errors.length) console.error(`[100q] ${id}:`, sets[id].errors);
    }));
    state = loadSaved();
    $("loading").hidden = true;
    $("start-form").hidden = false;
    renderStart();
  }

  init();
})();
