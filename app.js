(() => {
  "use strict";

  const STORAGE_KEY = "tj_museum_hunt_state_v1";
  const FLOORS = window.MUSEUM_FLOORS || [];
  const SPOTS = window.TREASURE_SPOTS || [];

  const defaultState = () => ({
    currentFloor: "1F",
    completedIds: [],
    clueLevels: {}, // spotId -> 1 | 2 | 3
    nickname: "小小自然探险家",
    completedAt: null
  });

  let state = loadState();
  let activeSpotId = null;
  let deferredPrompt = null;
  let audioCtx = null;
  let toastTimer = null;
  let isSpeaking = false;
  let activeAudio = null;
  let audioQueue = [];
  let playSessionId = 0;
  let currentSpeakMode = "hint";

  const $ = (id) => document.getElementById(id);

  const els = {
    floorTabs: $("floorTabs"),
    floorTitle: $("floorTitle"),
    floorSubtitle: $("floorSubtitle"),
    floorProgressTag: $("floorProgressTag"),
    floorMapSvg: $("floorMapSvg"),
    spotList: $("spotList"),
    collectedCount: $("collectedCount"),
    totalCount: $("totalCount"),
    progressTrack: $("progressTrack"),
    progressFill: $("progressFill"),
    nextTipBar: $("nextTipBar"),
    nextSpotName: $("nextSpotName"),
    offlineBadge: $("offlineBadge"),
    offlineText: $("offlineText"),
    installBtn: $("installBtn"),
    installBtnText: $("installBtnText"),
    certOpenBtn: $("certOpenBtn"),
    confettiLayer: $("confettiLayer"),
    toast: $("toast"),

    // 关卡弹窗
    spotModal: $("spotModal"),
    spotModalClose: $("spotModalClose"),
    modalSpotBadge: $("modalSpotBadge"),
    modalSpotTitle: $("modalSpotTitle"),
    modalSpotZone: $("modalSpotZone"),
    speakBtn: $("speakBtn"),
    speakIcon: $("speakIcon"),
    speakText: $("speakText"),
    modalStatusPill: $("modalStatusPill"),
    cluesContainer: $("cluesContainer"),
    clueActions: $("clueActions"),
    quizPanel: $("quizPanel"),
    quizQuestion: $("quizQuestion"),
    quizForm: $("quizForm"),
    quizInput: $("quizInput"),
    quizSubmitBtn: $("quizSubmitBtn"),
    quizFeedback: $("quizFeedback"),
    successPanel: $("successPanel"),
    bigStampEmoji: $("bigStampEmoji"),
    celebrationSub: $("celebrationSub"),
    factText: $("factText"),
    readFactBtn: $("readFactBtn"),
    nextSpotBtn: $("nextSpotBtn"),

    // 证书弹窗
    certModal: $("certModal"),
    certModalClose: $("certModalClose"),
    nicknameInput: $("nicknameInput"),
    certCanvas: $("certCanvas"),
    downloadCertBtn: $("downloadCertBtn"),
    resetProgressBtn: $("resetProgressBtn"),

    // 安装弹窗
    installModal: $("installModal"),
    installModalClose: $("installModalClose"),
    installModalDoneBtn: $("installModalDoneBtn"),
    installGuideBody: $("installGuideBody")
  };

  /* ===== 状态存储 ===== */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return {
        currentFloor: FLOORS.some((f) => f.id === parsed.currentFloor) ? parsed.currentFloor : "1F",
        completedIds: Array.isArray(parsed.completedIds)
          ? parsed.completedIds.filter((id) => SPOTS.some((s) => s.id === id))
          : [],
        clueLevels: parsed.clueLevels && typeof parsed.clueLevels === "object" ? parsed.clueLevels : {},
        nickname: typeof parsed.nickname === "string" && parsed.nickname.trim()
          ? parsed.nickname.trim().slice(0, 12)
          : "小小自然探险家",
        completedAt: typeof parsed.completedAt === "string" ? parsed.completedAt : null
      };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // 忽略无痕模式写入异常
    }
  }

  function getNextRecommendedSpot() {
    return SPOTS.find((s) => !state.completedIds.includes(s.id)) || null;
  }

  function getClueLevel(spotId) {
    const val = Number(state.clueLevels[spotId]);
    if (val >= 3) return 3;
    if (val === 2) return 2;
    return 1;
  }

  function isCompleted(spotId) {
    return state.completedIds.includes(spotId);
  }

  /* ===== 轻量音效（Web Audio 合成，零外部音频） ===== */
  function ensureAudio() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, duration, delay = 0, type = "sine", volume = 0.09) {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(volume, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // 静默兜底
    }
  }

  function playSound(kind) {
    if (kind === "hint") {
      playTone(587.33, 0.14, 0, "triangle", 0.07);
      playTone(783.99, 0.16, 0.08, "triangle", 0.06);
    } else if (kind === "wrong") {
      playTone(300, 0.16, 0, "sine", 0.07);
      playTone(250, 0.22, 0.12, "sine", 0.07);
    } else if (kind === "correct") {
      playTone(523.25, 0.16, 0, "triangle", 0.09);
      playTone(659.25, 0.16, 0.1, "triangle", 0.09);
      playTone(783.99, 0.26, 0.2, "triangle", 0.1);
    } else if (kind === "victory") {
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
      const times = [0, 0.1, 0.2, 0.32, 0.5, 0.62];
      notes.forEach((n, i) => playTone(n, i === notes.length - 1 ? 0.5 : 0.16, times[i], "triangle", 0.1));
    }
  }

  /* ===== 语音播报（MiMo-TTS 离线音频队列优先，Web Speech API 兜底） ===== */
  function updateSpeakButtons(playing, mode = "hint") {
    if (els.speakBtn) {
      els.speakBtn.classList.toggle("is-speaking", playing);
      els.speakIcon.textContent = playing ? "⏹" : "🔊";
      els.speakText.textContent = playing
        ? (mode === "fact" ? "停止科普朗读" : "停止朗读")
        : "听语音提示";
    }
    if (els.readFactBtn) {
      els.readFactBtn.classList.toggle("is-speaking", playing && mode === "fact");
      els.readFactBtn.textContent = playing && mode === "fact" ? "⏹ 停止朗读" : "🔊 听科普彩蛋";
    }
  }

  function stopSpeaking() {
    playSessionId += 1;
    audioQueue = [];
    if (activeAudio) {
      try {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch {
        // ignore
      }
      activeAudio = null;
    }
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    isSpeaking = false;
    currentSpeakMode = "hint";
    updateSpeakButtons(false, "hint");
  }

  function speakWithWebSpeech(text, btnMode = "hint", sessionId = playSessionId) {
    if (sessionId !== playSessionId) return;
    if (!("speechSynthesis" in window)) {
      stopSpeaking();
      showToast("当前浏览器不支持语音朗读，请试试用 Chrome 打开");
      return;
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.rate = 0.95;
    utter.pitch = 1.05;

    const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
    const zhVoice = voices.find((v) => /zh[-_]?CN|cmn/i.test(v.lang)) || voices.find((v) => /zh/i.test(v.lang));
    if (zhVoice) utter.voice = zhVoice;

    utter.onstart = () => {
      if (sessionId !== playSessionId) return;
      isSpeaking = true;
      currentSpeakMode = btnMode;
      updateSpeakButtons(true, btnMode);
    };
    utter.onend = () => {
      if (sessionId === playSessionId) stopSpeaking();
    };
    utter.onerror = () => {
      if (sessionId === playSessionId) stopSpeaking();
    };

    try {
      window.speechSynthesis.speak(utter);
    } catch {
      if (sessionId === playSessionId) {
        stopSpeaking();
        showToast("语音播报暂时不可用，请再点一次试试");
      }
    }
  }

  function playAudioQueue(urls, fallbackText, btnMode = "hint") {
    if (isSpeaking && currentSpeakMode === btnMode) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    const sessionId = playSessionId;
    if (!Array.isArray(urls) || urls.length === 0) {
      speakWithWebSpeech(fallbackText, btnMode, sessionId);
      return;
    }

    audioQueue = urls.slice();
    isSpeaking = true;
    currentSpeakMode = btnMode;
    updateSpeakButtons(true, btnMode);

    const playNext = () => {
      if (sessionId !== playSessionId) return;
      if (audioQueue.length === 0) {
        stopSpeaking();
        return;
      }
      const nextUrl = audioQueue.shift();
      const audio = new Audio(nextUrl);
      activeAudio = audio;
      audio.preload = "auto";

      audio.onended = () => {
        if (sessionId !== playSessionId) return;
        activeAudio = null;
        playNext();
      };
      audio.onerror = () => {
        if (sessionId !== playSessionId) return;
        activeAudio = null;
        audioQueue = [];
        speakWithWebSpeech(fallbackText, btnMode, sessionId);
      };

      const p = audio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          if (sessionId !== playSessionId) return;
          activeAudio = null;
          audioQueue = [];
          speakWithWebSpeech(fallbackText, btnMode, sessionId);
        });
      }
    };

    playNext();
  }

  /* ===== 纸屑庆祝动画 ===== */
  function launchConfetti(count = 36) {
    const colors = ["#2D5A3D", "#D97736", "#C84B31", "#E5B43B", "#4F9B68", "#F4A261"];
    els.confettiLayer.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const piece = document.createElement("span");
      piece.className = "confetti-piece";
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.width = `${7 + Math.random() * 7}px`;
      piece.style.height = `${7 + Math.random() * 9}px`;
      piece.style.animationDelay = `${Math.random() * 0.45}s`;
      piece.style.animationDuration = `${1.4 + Math.random() * 1.1}s`;
      els.confettiLayer.appendChild(piece);
    }
    setTimeout(() => {
      els.confettiLayer.innerHTML = "";
    }, 3000);
  }

  /* ===== Toast ===== */
  function showToast(msg, duration = 2400) {
    if (toastTimer) clearTimeout(toastTimer);
    els.toast.textContent = msg;
    els.toast.hidden = false;
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, duration);
  }

  /* ===== SVG 辅助 ===== */
  const SVG_NS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    return node;
  }

  /* ===== 渲染主界面 ===== */
  function renderHeaderProgress() {
    const done = state.completedIds.length;
    const total = SPOTS.length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    els.collectedCount.textContent = String(done);
    els.totalCount.textContent = String(total);
    els.progressTrack.setAttribute("aria-valuemax", String(total));
    els.progressTrack.setAttribute("aria-valuenow", String(done));
    els.progressFill.style.width = `${pct}%`;

    const next = getNextRecommendedSpot();
    if (next) {
      els.nextTipBar.innerHTML = `👉 下一站推荐：<strong>${next.floor} · ${escapeHtml(next.shortLabel)}</strong>`;
    } else {
      els.nextTipBar.innerHTML = `🎉 <strong>恭喜通关！</strong> ${SPOTS.length} 枚印章全部集齐，快去领证书吧！`;
    }
  }

  function renderFloorTabs() {
    els.floorTabs.innerHTML = "";
    FLOORS.forEach((floor) => {
      const floorSpots = SPOTS.filter((s) => s.floor === floor.id);
      const floorDone = floorSpots.filter((s) => isCompleted(s.id)).length;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `floor-tab${state.currentFloor === floor.id ? " is-active" : ""}`;
      btn.setAttribute("aria-pressed", state.currentFloor === floor.id ? "true" : "false");
      btn.innerHTML = `
        <span class="floor-tab-top">${floor.tabLabel}</span>
        <span class="floor-tab-sub">${floor.tabSub} <span class="floor-tab-count">${floorDone}/${floorSpots.length}</span></span>
      `;
      btn.addEventListener("click", () => {
        state.currentFloor = floor.id;
        saveState();
        renderAll();
      });
      els.floorTabs.appendChild(btn);
    });
  }

  function renderFloorMap() {
    const floor = FLOORS.find((f) => f.id === state.currentFloor) || FLOORS[0];
    if (!floor) return;

    const floorSpots = SPOTS.filter((s) => s.floor === floor.id);
    const floorDone = floorSpots.filter((s) => isCompleted(s.id)).length;
    const nextSpot = getNextRecommendedSpot();

    els.floorTitle.textContent = floor.title;
    els.floorSubtitle.textContent = floor.subtitle;
    els.floorProgressTag.textContent = `${floorDone} / ${floorSpots.length}`;

    const svg = els.floorMapSvg;
    svg.innerHTML = "";

    // 淡纸格背景 defs
    const defs = svgEl("defs");
    const grid = svgEl("pattern", { id: "paperGrid", width: 24, height: 24, patternUnits: "userSpaceOnUse" });
    grid.appendChild(svgEl("path", { d: "M 24 0 L 0 0 0 24", fill: "none", stroke: "#E6D9C2", "stroke-width": 0.7 }));
    defs.appendChild(grid);

    const drop = svgEl("filter", { id: "softShadow", x: "-20%", y: "-20%", width: "140%", height: "140%" });
    drop.appendChild(svgEl("feDropShadow", { dx: 0, dy: 2, stdDeviation: 2.2, "flood-color": "#3B2F2F", "flood-opacity": 0.16 }));
    defs.appendChild(drop);
    svg.appendChild(defs);

    svg.appendChild(svgEl("rect", { x: 0, y: 0, width: 360, height: 440, fill: "url(#paperGrid)" }));

    // 手绘指南针装饰（右上角）
    const compass = svgEl("g", { transform: "translate(322, 42)", opacity: 0.78 });
    compass.appendChild(svgEl("circle", { r: 16, fill: "#FFFDF8", stroke: "#C9B38D", "stroke-width": 1.4 }));
    compass.appendChild(svgEl("polygon", { points: "0,-12 4,0 0,-2 -4,0", fill: "#C84B31" }));
    compass.appendChild(svgEl("polygon", { points: "0,12 4,0 0,2 -4,0", fill: "#2D5A3D" }));
    const nTxt = svgEl("text", { x: 0, y: -18, "text-anchor": "middle", "font-size": 8, "font-weight": 800, fill: "#6F5E55" });
    nTxt.textContent = "N";
    compass.appendChild(nTxt);
    svg.appendChild(compass);

    // 展区手绘区块
    (floor.zones || []).forEach((z) => {
      svg.appendChild(svgEl("rect", {
        x: z.x, y: z.y, width: z.w, height: z.h, rx: z.rx || 18,
        fill: z.fill, stroke: z.stroke, "stroke-width": 2,
        "stroke-dasharray": z.label ? "none" : "6 4"
      }));
      if (z.label) {
        const t = svgEl("text", {
          x: z.lx, y: z.ly, "text-anchor": "middle",
          "font-size": 12, "font-weight": 800, fill: "#5F4F44"
        });
        t.textContent = z.label;
        svg.appendChild(t);
      }
    });

    // 小装饰图案
    (floor.doodles || []).forEach((d) => {
      const t = svgEl("text", {
        x: d.x, y: d.y, "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": d.size || 18, fill: d.fill || "#3B2F2F", opacity: 0.86
      });
      t.textContent = d.text;
      svg.appendChild(t);
    });

    // 虚线探险路线
    if (floor.routePath) {
      svg.appendChild(svgEl("path", {
        d: floor.routePath, fill: "none",
        stroke: "#C7A16B", "stroke-width": 6, "stroke-linecap": "round", opacity: 0.35
      }));
      svg.appendChild(svgEl("path", {
        d: floor.routePath, fill: "none",
        stroke: "#B97236", "stroke-width": 3, "stroke-linecap": "round", "stroke-dasharray": "7 7"
      }));
    }

    // 地标提示气泡
    (floor.landmarks || []).forEach((lm) => {
      const g = svgEl("g", { transform: `translate(${lm.x}, ${lm.y})` });
      const w = lm.w || 110;
      g.appendChild(svgEl("rect", {
        x: -w / 2, y: -12, width: w, height: 24, rx: 12,
        fill: lm.bg || "#2D5A3D", filter: "url(#softShadow)"
      }));
      const t = svgEl("text", {
        x: 0, y: 1, "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": 11, "font-weight": 800, fill: lm.fg || "#FFFFFF"
      });
      t.textContent = lm.text;
      g.appendChild(t);
      svg.appendChild(g);
    });

    // 寻宝印章节点
    floorSpots.forEach((spot) => {
      const done = isCompleted(spot.id);
      const isCurrent = Boolean(nextSpot && nextSpot.id === spot.id);
      const g = svgEl("g", {
        class: "map-node",
        transform: `translate(${spot.x}, ${spot.y})`,
        role: "button",
        tabindex: "0",
        "aria-label": `${spot.floor}第${spot.floorSeq}关 ${spot.shortLabel} ${done ? "已完成" : "待寻宝"}`
      });

      if (isCurrent) {
        g.appendChild(svgEl("circle", {
          r: 30, fill: "rgba(217, 119, 54, 0.32)", class: "map-node-pulse"
        }));
      }

      const ringColor = done ? "#C84B31" : isCurrent ? "#D97736" : "#2D5A3D";
      const fillColor = done ? "#FBEAE6" : isCurrent ? "#FFF4E5" : "#FFFDF8";

      g.appendChild(svgEl("circle", {
        r: 26, fill: fillColor, stroke: ringColor,
        "stroke-width": done ? 3.5 : 3, filter: "url(#softShadow)"
      }));

      // 中心图案：完成显示专属印章 emoji，未完成显示关卡序号 + 小放大镜提示感
      const center = svgEl("text", {
        x: 0, y: done ? -1 : 1, "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": done ? 23 : 19, "font-weight": 900,
        fill: done ? "#C84B31" : isCurrent ? "#B85315" : "#2D5A3D"
      });
      center.textContent = done ? spot.emoji : String(spot.floorSeq);
      g.appendChild(center);

      // 右上角状态小角标
      if (done) {
        g.appendChild(svgEl("circle", { cx: 19, cy: -18, r: 9, fill: "#C84B31", stroke: "#FFFDF8", "stroke-width": 1.6 }));
        const ck = svgEl("text", {
          x: 19, y: -18, "text-anchor": "middle", "dominant-baseline": "central",
          "font-size": 10, "font-weight": 900, fill: "#FFFFFF"
        });
        ck.textContent = "✓";
        g.appendChild(ck);
      } else if (isCurrent) {
        g.appendChild(svgEl("rect", { x: -20, y: -39, width: 40, height: 16, rx: 8, fill: "#D97736" }));
        const go = svgEl("text", {
          x: 0, y: -31, "text-anchor": "middle", "dominant-baseline": "central",
          "font-size": 9.5, "font-weight": 900, fill: "#FFFFFF"
        });
        go.textContent = "下一站";
        g.appendChild(go);
      }

      // 下方圆角标签
      const labelText = done ? `${spot.shortLabel}` : `第${spot.floorSeq}关 · 找宝藏`;
      const pillW = Math.max(76, labelText.length * 11 + 14);
      g.appendChild(svgEl("rect", {
        x: -pillW / 2, y: 29, width: pillW, height: 19, rx: 9.5,
        fill: "rgba(255, 253, 248, 0.96)", stroke: ringColor, "stroke-width": 1.2
      }));
      const lbl = svgEl("text", {
        x: 0, y: 38.5, "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": 10.5, "font-weight": 800, fill: "#3B2F2F"
      });
      lbl.textContent = labelText;
      g.appendChild(lbl);

      const openHandler = () => openSpotModal(spot.id);
      g.addEventListener("click", openHandler);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openHandler();
        }
      });

      svg.appendChild(g);
    });
  }

  function renderSpotList() {
    const floorSpots = SPOTS.filter((s) => s.floor === state.currentFloor);
    const nextSpot = getNextRecommendedSpot();
    els.spotList.innerHTML = "";

    floorSpots.forEach((spot) => {
      const done = isCompleted(spot.id);
      const isCurrent = Boolean(nextSpot && nextSpot.id === spot.id);
      const card = document.createElement("button");
      card.type = "button";
      card.className = `spot-card${done ? " is-done" : ""}${isCurrent ? " is-current" : ""}`;
      card.innerHTML = `
        <div class="spot-avatar" aria-hidden="true">${done ? spot.emoji : "❓"}</div>
        <div class="spot-card-body">
          <div class="spot-card-top">
            <span class="spot-seq">${spot.floor} · 第${spot.floorSeq}关</span>
            <span class="spot-card-title">${escapeHtml(done ? spot.shortLabel : `神秘宝藏 #${spot.order}`)}</span>
          </div>
          <div class="spot-card-zone">${escapeHtml(done ? spot.zone : "点击看线索，现场找到后答题盖章")}</div>
        </div>
        <span class="spot-card-arrow">${done ? "已盖章" : isCurrent ? "出发" : "查看"}</span>
      `;
      card.addEventListener("click", () => openSpotModal(spot.id));
      els.spotList.appendChild(card);
    });
  }

  function renderAll() {
    renderHeaderProgress();
    renderFloorTabs();
    renderFloorMap();
    renderSpotList();
  }

  /* ===== 寻宝关卡弹窗 ===== */
  function openSpotModal(spotId) {
    const spot = SPOTS.find((s) => s.id === spotId);
    if (!spot) return;
    stopSpeaking();
    activeSpotId = spotId;
    renderSpotModalContent(spot);
    els.spotModal.hidden = false;
  }

  function closeSpotModal() {
    stopSpeaking();
    activeSpotId = null;
    els.spotModal.hidden = true;
  }

  function renderSpotModalContent(spot) {
    const done = isCompleted(spot.id);
    const clueLevel = done ? 3 : getClueLevel(spot.id);

    els.modalSpotBadge.textContent = `${spot.floor} · 第 ${spot.floorSeq} 关（总第 ${spot.order}/${SPOTS.length} 关）`;
    els.modalSpotTitle.textContent = done ? spot.title : `神秘宝藏 #${spot.order} · 等你发现！`;
    els.modalSpotZone.textContent = done || clueLevel >= 2 ? `位置：${spot.zone}` : "提示：先读第 1 条线索，实在找不到再解锁方位提示";

    els.modalStatusPill.textContent = done ? `✓ ${spot.stampName}` : "寻宝中";
    els.modalStatusPill.classList.toggle("is-done", done);

    // 渲染已解锁线索
    const clueLabels = ["🧩 线索 1（趣味谜语）", "🧭 线索 2（展区方位）", "🔎 线索 3（外观特征兜底）"];
    els.cluesContainer.innerHTML = "";
    for (let i = 0; i < clueLevel; i++) {
      const div = document.createElement("div");
      div.className = `clue-item level-${i + 1}`;
      div.innerHTML = `<div class="clue-item-tag">${clueLabels[i]}</div><div>${escapeHtml(spot.hints[i])}</div>`;
      els.cluesContainer.appendChild(div);
    }

    // 渲染解锁按钮
    els.clueActions.innerHTML = "";
    if (!done && clueLevel < 3) {
      if (clueLevel === 1) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "clue-unlock-btn";
        b.textContent = "🧭 再给一个方位提示";
        b.addEventListener("click", () => {
          state.clueLevels[spot.id] = 2;
          saveState();
          playSound("hint");
          renderSpotModalContent(spot);
        });
        els.clueActions.appendChild(b);
      } else if (clueLevel === 2) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "clue-unlock-btn is-last";
        b.textContent = "🔎 看外观特征兜底";
        b.addEventListener("click", () => {
          state.clueLevels[spot.id] = 3;
          saveState();
          playSound("hint");
          renderSpotModalContent(spot);
        });
        els.clueActions.appendChild(b);
      }
    }

    // 答题区 / 通关区
    els.quizFeedback.hidden = true;
    els.quizFeedback.textContent = "";

    if (done) {
      els.quizPanel.hidden = true;
      els.successPanel.hidden = false;
      els.bigStampEmoji.textContent = spot.emoji;
      els.celebrationSub.textContent = `答案：${spot.answerDisplay || spot.shortLabel} · 已收集「${spot.stampName}」（${state.completedIds.length}/${SPOTS.length}）`;
      els.factText.textContent = spot.funFact;
      const nextSpot = getNextRecommendedSpot();
      els.nextSpotBtn.textContent = nextSpot ? `前往下一关（${nextSpot.floor}）→` : "🏆 查看我的通关证书";
    } else {
      els.quizPanel.hidden = false;
      els.successPanel.hidden = true;
      els.quizQuestion.textContent = spot.question;
      els.quizInput.value = "";
      els.quizInput.placeholder = spot.placeholder || "在这里填写你的发现（支持汉字或拼音）";
      els.quizInput.classList.remove("is-wrong");
    }
  }

  function normalizeAnswer(str) {
    return String(str || "")
      .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .toLowerCase()
      .replace(/[\s，。！？、·"“”'‘’（）().,!?;:：；\-_]/g, "");
  }

  function isAnswerCorrect(spot, rawInput) {
    const cleaned = normalizeAnswer(rawInput);
    if (!cleaned) return false;
    const accepted = Array.isArray(spot.acceptedAnswers) ? spot.acceptedAnswers : [];
    const normalizedList = accepted.map(normalizeAnswer).filter(Boolean);
    if (normalizedList.includes(cleaned)) return true;

    // 语音输入容错：允许包含完整标准答案（仅当标准答案长度 ≥ 2 时启用，避免单字/单数字被长句蒙混过关）
    const primary = normalizeAnswer(spot.answerDisplay || "");
    if (primary.length >= 2 && cleaned.includes(primary)) {
      return true;
    }
    return false;
  }

  function handleAnswerSubmit(event) {
    if (event) event.preventDefault();
    const spot = SPOTS.find((s) => s.id === activeSpotId);
    if (!spot || isCompleted(spot.id)) return;

    const raw = els.quizInput.value;
    if (!normalizeAnswer(raw)) {
      els.quizInput.classList.remove("is-wrong");
      void els.quizInput.offsetWidth;
      els.quizInput.classList.add("is-wrong");
      els.quizFeedback.hidden = false;
      els.quizFeedback.textContent = "先在框里写下你的发现哦！";
      els.quizInput.focus();
      return;
    }

    if (isAnswerCorrect(spot, raw)) {
      els.quizInput.classList.remove("is-wrong");
      els.quizInput.blur();
      state.completedIds.push(spot.id);
      const finishedAll = state.completedIds.length === SPOTS.length;
      if (finishedAll && !state.completedAt) {
        state.completedAt = formatDate(new Date());
      }
      saveState();
      stopSpeaking();
      playSound(finishedAll ? "victory" : "correct");
      launchConfetti(finishedAll ? 64 : 32);
      renderAll();
      renderSpotModalContent(spot);

      if (finishedAll) {
        showToast(`🎉 恭喜集齐全部 ${SPOTS.length} 枚印章！点「查看我的通关证书」吧`, 3600);
      }
    } else {
      els.quizInput.classList.remove("is-wrong");
      void els.quizInput.offsetWidth;
      els.quizInput.classList.add("is-wrong");
      playSound("wrong");
      els.quizFeedback.hidden = false;
      els.quizFeedback.textContent = `还差一点点！${spot.wrongHint || "再去仔细看看展品和介绍牌，再填一次吧！"}`;
    }
  }

  /* ===== 证书 Canvas 生成 ===== */
  function formatDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}年${m}月${day}日`;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawCertificate() {
    const canvas = els.certCanvas;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const doneCount = state.completedIds.length;
    const isAllDone = doneCount === SPOTS.length;
    const name = (els.nicknameInput.value || state.nickname || "小小自然探险家").trim().slice(0, 12);

    // 羊皮纸底色
    ctx.fillStyle = "#FAF5E8";
    ctx.fillRect(0, 0, W, H);

    // 轻微斜纹纸感
    ctx.fillStyle = "rgba(184, 135, 37, 0.045)";
    for (let x = 20; x < W; x += 28) {
      for (let y = 20; y < H; y += 28) {
        ctx.beginPath();
        ctx.arc(x, y, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 双层古典边框
    ctx.strokeStyle = "#2D5A3D";
    ctx.lineWidth = 10;
    roundRect(ctx, 26, 26, W - 52, H - 52, 26);
    ctx.stroke();

    ctx.strokeStyle = "#C9A14A";
    ctx.lineWidth = 3;
    roundRect(ctx, 44, 44, W - 88, H - 88, 18);
    ctx.stroke();

    // 顶部缎带徽章
    ctx.fillStyle = "#2D5A3D";
    roundRect(ctx, 130, 82, W - 260, 56, 28);
    ctx.fill();

    ctx.fillStyle = "#FFFDF8";
    ctx.font = "bold 24px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("天津自然博物馆 · 1F–3F 家园", W / 2, 111);

    // 主标题
    ctx.fillStyle = "#21442D";
    ctx.font = "900 44px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText(isAllDone ? "自然小侦探通关证书" : "自然小侦探探险纪念", W / 2, 198);

    // 奖杯圆章
    ctx.fillStyle = isAllDone ? "#FBF3DF" : "#E6EFE8";
    ctx.beginPath();
    ctx.arc(W / 2, 278, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isAllDone ? "#C99A2E" : "#2D5A3D";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.font = "46px sans-serif";
    ctx.fillText(isAllDone ? "🏆" : "🧭", W / 2, 282);

    // 授予文案
    ctx.fillStyle = "#6F5E55";
    ctx.font = "600 22px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText("兹表彰小小探险家", W / 2, 362);

    ctx.fillStyle = "#C84B31";
    ctx.font = "900 40px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText(name, W / 2, 418);

    // 下划线
    ctx.strokeStyle = "#D4C2A3";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(180, 444);
    ctx.lineTo(W - 180, 444);
    ctx.stroke();

    ctx.fillStyle = "#3B2F2F";
    ctx.font = "600 21px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    const summaryLine = isAllDone
      ? `成功走遍 1F–3F「家园」基本陈列，集齐全部 ${SPOTS.length} 枚宝藏印章！`
      : `已完成 ${doneCount} / ${SPOTS.length} 个寻宝点位，继续加油集齐全部印章！`;
    ctx.fillText(summaryLine, W / 2, 486);

    // 10 枚印章展示墙（2 行 × 5 列居中）
    const boxX = 72;
    const boxY = 526;
    const boxW = W - 144;
    const boxH = 310;
    ctx.fillStyle = "#FFFDF8";
    roundRect(ctx, boxX, boxY, boxW, boxH, 20);
    ctx.fill();
    ctx.strokeStyle = "#E2D7C5";
    ctx.lineWidth = 2;
    ctx.stroke();

    const rows = [
      SPOTS.slice(0, 5),
      SPOTS.slice(5, 10)
    ];
    rows.forEach((rowSpots, rIdx) => {
      const gapX = 110;
      const startX = W / 2 - ((rowSpots.length - 1) * gapX) / 2;
      const cy = boxY + 86 + rIdx * 124;
      rowSpots.forEach((sp, cIdx) => {
        const cx = startX + cIdx * gapX;
        const got = isCompleted(sp.id);

        ctx.fillStyle = got ? "#FBEAE6" : "#F3ECE0";
        ctx.beginPath();
        ctx.arc(cx, cy, 30, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = got ? "#C84B31" : "#D4C6B0";
        ctx.lineWidth = got ? 3 : 2;
        if (!got) ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = got ? "28px sans-serif" : "bold 16px sans-serif";
        ctx.fillStyle = got ? "#3B2F2F" : "#9A8B7D";
        ctx.fillText(got ? sp.emoji : `${sp.floor}`, cx, cy + 1);

        ctx.font = "bold 12px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = got ? "#3B2F2F" : "#9A8B7D";
        ctx.fillText(sp.shortLabel, cx, cy + 46);
      });
    });

    // 底部日期与落款
    const dateStr = state.completedAt || formatDate(new Date());
    ctx.fillStyle = "#6F5E55";
    ctx.font = "600 19px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText(`探险日期：${dateStr}　|　收集进度：${doneCount}/${SPOTS.length}`, W / 2, 886);

    ctx.fillStyle = "#2D5A3D";
    ctx.font = "800 20px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.fillText("🌟 好奇观察 · 爱护自然 · 守护共同的家园 🌟", W / 2, 926);

    // 右下角红色印章装饰
    ctx.save();
    ctx.translate(W - 118, 902);
    ctx.rotate(-0.18);
    ctx.strokeStyle = "rgba(200, 75, 49, 0.72)";
    ctx.lineWidth = 3;
    roundRect(ctx, -40, -24, 80, 48, 8);
    ctx.stroke();
    ctx.fillStyle = "rgba(200, 75, 49, 0.78)";
    ctx.font = "900 14px -apple-system, 'PingFang SC', sans-serif";
    ctx.fillText(isAllDone ? "完美通关" : "探险认证", 0, 1);
    ctx.restore();
  }

  function openCertModal() {
    stopSpeaking();
    els.nicknameInput.value = state.nickname;
    drawCertificate();
    els.certModal.hidden = false;
  }

  function closeCertModal() {
    els.certModal.hidden = true;
  }

  function downloadCertificate() {
    drawCertificate();
    const safeName = (state.nickname || "小小自然探险家").replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]/g, "");
    const link = document.createElement("a");
    link.download = `天津自然博物馆寻宝证书_${safeName || "探险家"}.png`;
    link.href = els.certCanvas.toDataURL("image/png");
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast("证书图片已生成并开始下载！");
  }

  /* ===== Chrome PWA 安装与离线缓存 ===== */
  function isStandaloneMode() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }

  function updateInstallButton() {
    if (isStandaloneMode()) {
      els.installBtn.classList.add("is-installed");
      els.installBtnText.textContent = "已独立运行";
    } else if (deferredPrompt) {
      els.installBtn.classList.remove("is-installed");
      els.installBtnText.textContent = "安装到桌面";
    } else {
      els.installBtn.classList.remove("is-installed");
      els.installBtnText.textContent = "装到桌面";
    }
  }

  function openInstallGuide() {
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent);
    if (isStandaloneMode()) {
      els.installGuideBody.innerHTML = `
        <div class="install-step">✅ 当前已经是<strong>独立应用窗口</strong>！断网也能直接从桌面图标打开使用。</div>
      `;
    } else if (isIOS) {
      els.installGuideBody.innerHTML = `
        <div class="install-step"><strong>第 1 步：</strong>点底部浏览器工具栏的<strong>「分享」图标</strong>（方框向上箭头）。</div>
        <div class="install-step"><strong>第 2 步：</strong>往下滑动选择<strong>「添加到主屏幕」</strong>，再点右上角「添加」即可变成独立桌面入口。</div>
      `;
    } else {
      els.installGuideBody.innerHTML = `
        <div class="install-step"><strong>Chrome 安卓手机：</strong>点右上角 <strong>⋮ 菜单</strong> → 选择<strong>「添加到主屏幕」/「安装应用」</strong>，桌面就会出现单独的寻宝地图图标，馆内断网也能玩。</div>
        <div class="install-step"><strong>Chrome 电脑版：</strong>点地址栏右侧的<strong>「安装」小图标</strong>（或 ⋮ 菜单 → 投放、保存和分享 → 安装此网站为应用）。</div>
        <div class="install-step"><strong>提示：</strong>请通过 <code>https://</code> 或本地 <code>localhost</code> 打开一次，以便 Chrome 自动完成离线缓存。</div>
      `;
    }
    els.installModal.hidden = false;
  }

  function registerServiceWorker() {
    const setOfflineStatus = (cls, text) => {
      els.offlineBadge.classList.remove("is-ready", "is-offline");
      if (cls) els.offlineBadge.classList.add(cls);
      els.offlineText.textContent = text;
    };

    if (!navigator.onLine) {
      setOfflineStatus("is-offline", "当前离线 · 使用本地缓存");
    }

    if (!("serviceWorker" in navigator)) {
      setOfflineStatus("", "当前环境不支持离线缓存");
      return;
    }

    if (location.protocol === "file:") {
      setOfflineStatus("", "请用 HTTP/HTTPS 打开以启用离线安装");
      return;
    }

    navigator.serviceWorker.register("./sw.js").then((reg) => {
      if (reg.active) {
        setOfflineStatus("is-ready", "已缓存 · 馆内断网也能玩");
      }
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          if (nw.state === "installed") {
            setOfflineStatus("is-ready", "已缓存 · 馆内断网也能玩");
          }
        });
      });
    }).catch(() => {
      setOfflineStatus("", "离线缓存未就绪（请检查 HTTPS/本地服务）");
    });

    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data && event.data.type === "SW_CACHED") {
        setOfflineStatus("is-ready", "已缓存 · 馆内断网也能玩");
      }
    });

    window.addEventListener("online", () => setOfflineStatus("is-ready", "网络已连接 · 离线缓存就绪"));
    window.addEventListener("offline", () => setOfflineStatus("is-offline", "当前离线 · 仍可继续寻宝"));
  }

  /* ===== 工具 ===== */
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* ===== 事件绑定 ===== */
  function bindEvents() {
    els.spotModalClose.addEventListener("click", closeSpotModal);
    els.spotModal.addEventListener("click", (e) => {
      if (e.target === els.spotModal) closeSpotModal();
    });

    els.speakBtn.addEventListener("click", () => {
      const spot = SPOTS.find((s) => s.id === activeSpotId);
      if (!spot) return;
      if (isCompleted(spot.id)) {
        playAudioQueue([`./audio/${spot.id}-fact.mp3`], `科普彩蛋：${spot.funFact}`, "fact");
        return;
      }
      const level = getClueLevel(spot.id);
      const urls = [];
      for (let i = 1; i <= level; i++) {
        urls.push(`./audio/${spot.id}-h${i}.mp3`);
      }
      urls.push(`./audio/${spot.id}-q.mp3`);
      const cluesPart = spot.hints.slice(0, level).map((h, i) => `第${i + 1}条线索：${h}`).join("。");
      playAudioQueue(urls, `${cluesPart}。问题：${spot.question}`, "hint");
    });

    els.quizForm.addEventListener("submit", handleAnswerSubmit);
    els.quizInput.addEventListener("input", () => {
      els.quizInput.classList.remove("is-wrong");
    });

    els.readFactBtn.addEventListener("click", () => {
      const spot = SPOTS.find((s) => s.id === activeSpotId);
      if (!spot) return;
      playAudioQueue([`./audio/${spot.id}-fact.mp3`], `科普彩蛋：${spot.funFact}`, "fact");
    });

    els.nextSpotBtn.addEventListener("click", () => {
      const nextSpot = getNextRecommendedSpot();
      if (nextSpot) {
        state.currentFloor = nextSpot.floor;
        saveState();
        renderAll();
        openSpotModal(nextSpot.id);
      } else {
        closeSpotModal();
        openCertModal();
      }
    });

    els.certOpenBtn.addEventListener("click", openCertModal);
    els.certModalClose.addEventListener("click", closeCertModal);
    els.certModal.addEventListener("click", (e) => {
      if (e.target === els.certModal) closeCertModal();
    });

    els.nicknameInput.addEventListener("input", () => {
      state.nickname = els.nicknameInput.value.trim().slice(0, 12) || "小小自然探险家";
      saveState();
      drawCertificate();
    });

    els.downloadCertBtn.addEventListener("click", downloadCertificate);

    els.resetProgressBtn.addEventListener("click", () => {
      const ok = window.confirm(`确定要清空全部 ${SPOTS.length} 枚印章，重新开始新一轮寻宝吗？`);
      if (!ok) return;
      const keepName = state.nickname;
      state = defaultState();
      state.nickname = keepName;
      saveState();
      renderAll();
      drawCertificate();
      showToast("已重置进度，开启新一场探险吧！");
    });

    els.installBtn.addEventListener("click", async () => {
      if (deferredPrompt) {
        try {
          deferredPrompt.prompt();
          const res = await deferredPrompt.userChoice;
          if (res && res.outcome === "accepted") {
            showToast("正在添加到桌面，稍后就能独立离线打开啦！");
          }
          deferredPrompt = null;
          updateInstallButton();
        } catch {
          openInstallGuide();
        }
      } else {
        openInstallGuide();
      }
    });

    els.installModalClose.addEventListener("click", () => { els.installModal.hidden = true; });
    els.installModalDoneBtn.addEventListener("click", () => { els.installModal.hidden = true; });
    els.installModal.addEventListener("click", (e) => {
      if (e.target === els.installModal) els.installModal.hidden = true;
    });

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredPrompt = e;
      updateInstallButton();
    });

    window.addEventListener("appinstalled", () => {
      deferredPrompt = null;
      updateInstallButton();
      showToast("🎉 已成功安装到桌面！下次可直接从独立图标打开");
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!els.spotModal.hidden) closeSpotModal();
        if (!els.certModal.hidden) closeCertModal();
        if (!els.installModal.hidden) els.installModal.hidden = true;
      }
    });
  }

  /* ===== 启动 ===== */
  function init() {
    renderAll();
    bindEvents();
    updateInstallButton();
    registerServiceWorker();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
