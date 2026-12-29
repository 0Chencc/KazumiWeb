"use strict";

// ============================================================
// 播放与快捷键偏好
// ============================================================
const VIDEO_FITS = [
  { key: "contain", label: "自动" },
  { key: "cover", label: "裁切填充" },
  { key: "fill", label: "拉伸填充" },
  { key: "4:3", label: "4:3" },
];
const PLAY_SPEEDS = Array.from({ length: 12 }, (_, i) => (i + 1) / 4);
const PLAYER_DEFAULTS = { resume: true, autoNext: true, fit: "contain", speed: 1, skip: 80, holdSpeed: 2, arrow: 10, linger: 4 };
const playerConfig = () => ({ ...PLAYER_DEFAULTS, ...pref("playerPrefs", {}) });

const SHORTCUT_ACTIONS = {
  playorpause: { label: "播放 / 暂停", keys: [" "] },
  forward: { label: "快进 / 长按倍速", keys: ["ArrowRight"] },
  rewind: { label: "快退", keys: ["ArrowLeft"] },
  skip: { label: "跳过", keys: ["K"] },
  next: { label: "下一集", keys: ["N"] },
  prev: { label: "上一集", keys: ["P"] },
  volumeup: { label: "音量加", keys: ["ArrowUp"] },
  volumedown: { label: "音量减", keys: ["ArrowDown"] },
  togglemute: { label: "静音", keys: ["M"] },
  fullscreen: { label: "全屏", keys: ["F"] },
  exitfullscreen: { label: "退出全屏", keys: ["Escape"] },
  toggledanmaku: { label: "弹幕开关", keys: ["D"] },
  speed1: { label: "倍速：1x", keys: ["1"] },
  speed2: { label: "倍速：2x", keys: ["2"] },
  speed3: { label: "倍速：3x", keys: ["3"] },
  speedup: { label: "倍速加", keys: ["X"] },
  speeddown: { label: "倍速减", keys: ["Z"] },
};
const normalizeKey = (key) => key.length === 1 ? key.toUpperCase() : key;
// 动作 → 按键数组；返回的是副本，可直接修改后保存
function playerShortcuts() {
  const saved = pref("playerShortcuts", {});
  return Object.fromEntries(Object.entries(SHORTCUT_ACTIONS).map(([action, { keys }]) => [action, [...(saved[action] || keys)]]));
}

// ============================================================
// 播放列表与观看历史
// ============================================================
// 最近一次取得的播放列表：从来源面板进入播放页时不必再请求一次
let recentRoads = { key: "", roads: [] };

async function fetchRoads({ plugin, src }, signal) {
  const { roads } = await fetchJson("/api/episodes?" + new URLSearchParams({ plugin, src }), { signal });
  if (!roads.some((road) => road.episodes.length)) throw new Error("播放列表为空");
  recentRoads = { key: plugin + "\n" + src, roads };
  return roads;
}
async function fetchHistory({ plugin, bid }) {
  if (!bid) return null;
  try {
    return (await fetchJson("/api/history?" + new URLSearchParams({ bangumiId: bid, pluginName: plugin }))).history;
  } catch (_) { return null; }
}
const progressOf = (history, episode) => (history && history.progresses[episode]) || {};

// last 为上次看到的位置，没有记录时为 null
async function fetchPlaylist(base, signal) {
  const [roads, history] = await Promise.all([fetchRoads(base, signal), fetchHistory(base)]);
  const episode = history && history.lastWatchEpisode;
  return { roads, last: history && { episode, road: progressOf(history, episode).road || 0 } };
}
function episodeParams(base, road, index, episode) {
  return { ...base, road, episode: index + 1, episodeUrl: episode.src, name: episode.name };
}

// ============================================================
// 视频流：原生 HLS 优先，否则用 hls.js
// ============================================================
let hlsLibrary = null;
function loadHlsLibrary() {
  hlsLibrary = hlsLibrary || new Promise((resolve, reject) => {
    document.head.append(el("script", { src: "/assets/hls.min.js", onload: resolve, onerror: () => { hlsLibrary = null; reject(new Error("播放组件加载失败")); } }));
  });
  return hlsLibrary;
}
const isHlsSource = (source) => source.streamType === "hls" || /\.m3u8/i.test(source.originalUrl || "");
const nativeHls = (video) => ["application/vnd.apple.mpegurl", "application/x-mpegURL", "audio/mpegurl"].some((type) => video.canPlayType(type));

// 返回 hls.js 实例；由浏览器直接播放时返回 null
async function attachStream(video, source, signal, { onMediaError, onFatal }) {
  if (!isHlsSource(source) || nativeHls(video)) {
    video.src = source.playUrl;
    return null;
  }
  await loadHlsLibrary();
  if (signal.aborted) return null;
  const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
  hls.on(Hls.Events.ERROR, (_, info) => {
    if (!info.fatal) return;
    if (info.type === Hls.ErrorTypes.MEDIA_ERROR) onMediaError();
    else if (info.type === Hls.ErrorTypes.NETWORK_ERROR && hls.levels.length) hls.startLoad();
    else onFatal();
  });
  hls.loadSource(source.playUrl);
  hls.attachMedia(video);
  return hls;
}

// 标准画中画（Chrome / Edge）与 WebKit presentation mode（Safari）
function pipSupported(video) {
  return document.pictureInPictureEnabled || typeof video.webkitSetPresentationMode === "function";
}
async function togglePip(video) {
  try {
    if (!document.pictureInPictureEnabled) video.webkitSetPresentationMode(video.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture");
    else if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
    else await video.requestPictureInPicture();
  } catch (_) { toast("当前无法使用画中画"); }
}
// Safari 走 AirPlay，Chrome 走 Remote Playback
const castSupported = (video) => !!(video.webkitShowPlaybackTargetPicker || (video.remote && video.remote.prompt));
function openCast(video) {
  if (video.webkitShowPlaybackTargetPicker) { video.webkitShowPlaybackTargetPicker(); return; }
  video.remote.prompt().catch((e) => { if (e.name !== "NotAllowedError") toast("没有发现可用的投屏设备"); });
}

// ============================================================
// 播放器组件
// ============================================================
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(total / 3600);
  return [...(hours ? [hours] : []), Math.floor(total / 60) % 60, total % 60].map(pad2).join(":");
}
const speedText = (speed) => speed.toFixed(2).replace(/0$/, "") + "x";
const spinner = (size) => el("span", { class: "spinner", style: "--size:" + size + "px", html: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21"/></svg>' });
const isCoarse = () => matchMedia("(pointer: coarse)").matches;
const RECOVER_INTERVAL = 5000;

// 顶部居中的操作反馈：跳转 / 倍速 / 音量，同一时刻只显示一个
function createHud() {
  const seekIcon = iconNode("fast_forward", 22);
  const seekTitle = el("div", { class: "t-label-large w600 clamp-1 tnum" });
  const seekTime = el("div", { class: "t-body-small c-variant clamp-1 tnum" });
  const speedValue = el("span", {});
  const volumeIcon = iconNode("volume_up", 20);
  const seek = el("div", { class: "hud hud-seek" }, el("span", { class: "hud-badge" }, seekIcon), el("div", { class: "tile-body" }, seekTitle, seekTime));
  const speed = el("div", { class: "hud hud-speed t-label-medium w700" }, el("span", { class: "hud-badge" }, iconNode("speed", 15)), speedValue);
  const volume = el("div", { class: "hud hud-volume" }, el("span", { class: "hud-badge" }, volumeIcon), el("span", { class: "hud-track" }));
  let timer = null;
  const show = (active) => {
    clearTimeout(timer);
    [seek, speed, volume].forEach((hud) => hud.classList.toggle("is-visible", hud === active));
  };
  return {
    node: el("div", { class: "player-huds" }, seek, speed, volume),
    seek(target, position, duration, cancelled) {
      const forward = target >= position;
      seekIcon.innerHTML = iconSvg(cancelled ? "close" : forward ? "fast_forward" : "fast_rewind");
      seekTitle.textContent = cancelled ? "松开取消" : (forward ? "+" : "-") + clock(Math.abs(target - position));
      seekTime.textContent = cancelled ? "移回画面继续调整" : clock(target) + " / " + clock(duration);
      seek.style.setProperty("--ratio", target / duration);
      show(seek);
    },
    speed(value) {
      speedValue.textContent = speedText(value);
      show(speed);
    },
    volume(value) {
      volumeIcon.innerHTML = iconSvg(value <= 0 ? "volume_off" : value < 45 ? "volume_down" : "volume_up");
      volume.style.setProperty("--ratio", value / 100);
      show(volume);
    },
    hide(delay) {
      clearTimeout(timer);
      timer = setTimeout(show, delay || 0);
    },
  };
}

// 进度条：拖动时只移动目标位置，松手才真正跳转
function createProgress(player) {
  const preview = el("span", { class: "progress-preview tnum" });
  const node = el("div", { class: "progress", role: "slider", "aria-label": "播放进度", "aria-valuemin": 0, "aria-valuemax": 100 },
    el("span", { class: "progress-track" }), el("span", { class: "progress-thumb" }), preview);
  const fractionAt = (ev) => {
    const rect = node.getBoundingClientRect();
    return clamp((ev.clientX - rect.left) / rect.width, 0, 1);
  };
  const finish = (cancelled) => {
    if (!node.classList.contains("is-dragging")) return;
    node.classList.remove("is-dragging");
    player.endScrub(cancelled);
  };
  node.addEventListener("pointerdown", (ev) => {
    if (ev.button || !player.duration) return;
    node.setPointerCapture(ev.pointerId);
    node.classList.add("is-dragging");
    player.scrubTo(fractionAt(ev) * player.duration);
  });
  node.addEventListener("pointermove", (ev) => {
    const fraction = fractionAt(ev);
    if (node.classList.contains("is-dragging")) player.scrubTo(fraction * player.duration);
    node.classList.toggle("is-previewing", ev.pointerType === "mouse" && player.duration > 0);
    node.style.setProperty("--preview", fraction);
    preview.textContent = clock(fraction * player.duration);
  });
  node.addEventListener("pointerleave", () => node.classList.remove("is-previewing"));
  node.addEventListener("pointerup", () => finish(false));
  node.addEventListener("pointercancel", () => finish(true));
  return node;
}

// 画面手势。鼠标：单击播放、双击全屏；触屏：单击显隐控制层、双击播放、横拖跳转、右侧竖拖音量；长按倍速
const DOUBLE_TAP_MS = 250;
const DRAG_SLOP = 18;

function bindSurface(player, surface) {
  let touch = false;
  let tapTimer = null;
  let drag = null;

  const onTap = () => { if (!touch) player.togglePlay(); else if (player.awake) player.sleep(); else player.wake(); };
  const onDoubleTap = () => { if (touch) player.togglePlay(); else player.toggleFullscreen(); };
  surface.addEventListener("click", () => {
    if (player.locked) { onTap(); return; }
    if (tapTimer) {
      clearTimeout(tapTimer);
      tapTimer = null;
      onDoubleTap();
      return;
    }
    tapTimer = setTimeout(() => { tapTimer = null; onTap(); }, DOUBLE_TAP_MS);
  });
  onLongPress(surface, () => { if (!player.locked) player.boost(true); }, () => player.boost(false));

  const isAtEdge = (ev) => {
    const r = surface.getBoundingClientRect();
    return ev.clientX <= r.left + 16 || ev.clientX >= r.right - 15 || ev.clientY <= r.top + 25 || ev.clientY >= r.bottom - 15;
  };
  function dragSeek(ev, dx) {
    if (!player.duration) return;
    const cancelled = isAtEdge(ev);
    if (!cancelled && !drag.cancelled) player.scrubTo(player.position + dx * 180 / window.innerWidth);
    drag.cancelled = cancelled;
    player.hud.seek(player.position, player.video.currentTime, player.duration, cancelled);
  }
  function dragVolume(dy) {
    drag.volume = clamp(drag.volume - dy / (window.innerHeight * 0.03), 0, 100);
    player.setVolume(drag.volume, 650);
  }
  surface.addEventListener("pointerdown", (ev) => {
    touch = ev.pointerType !== "mouse";
    if (!touch || player.locked || !player.ready || isAtEdge(ev)) return;
    drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, right: ev.clientX > window.innerWidth / 2, axis: "", cancelled: false, volume: player.video.volume * 100 };
  });
  surface.addEventListener("pointermove", (ev) => {
    if (!drag || ev.pointerId !== drag.id || player.boosting) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (!drag.axis && Math.hypot(dx, dy) < DRAG_SLOP) return;
    drag.axis = drag.axis || (Math.abs(dx) > Math.abs(dy) ? "x" : "y");
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    if (drag.axis === "x") dragSeek(ev, dx);
    else if (drag.right) dragVolume(dy);
  });
  const finish = (cancelled) => {
    if (drag && drag.axis === "x") {
      player.endScrub(cancelled || drag.cancelled);
      player.hud.hide();
    }
    drag = null;
  };
  surface.addEventListener("pointerup", () => finish(false));
  surface.addEventListener("pointercancel", () => finish(true));
}

function bindShortcuts(page, player, onStep) {
  const shortcuts = playerShortcuts();
  const actions = {
    playorpause: () => player.togglePlay(),
    rewind: () => player.seekBy(-player.config.arrow),
    skip: () => player.seekBy(player.config.skip),
    next: () => onStep(1),
    prev: () => onStep(-1),
    volumeup: () => player.setVolume(player.volume + 10, 1000),
    volumedown: () => player.setVolume(player.volume - 10, 1000),
    togglemute: () => player.toggleMute(),
    fullscreen: () => player.toggleFullscreen(),
    exitfullscreen: () => { if (document.fullscreenElement) document.exitFullscreen(); },
    toggledanmaku: () => player.toggleDanmaku(),
    speed1: () => player.setSpeed(1),
    speed2: () => player.setSpeed(2),
    speed3: () => player.setSpeed(3),
    speedup: () => player.stepSpeed(1),
    speeddown: () => player.stepSpeed(-1),
  };
  let forwardKey = "";   // 按住中的快进键：短按跳转，按住倍速
  const actionOf = (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.closest("input, textarea")) return null;
    if (document.querySelector(".scrim:not(.is-closing), .menu")) return null;
    return Object.keys(shortcuts).find((action) => shortcuts[action].includes(normalizeKey(ev.key)));
  };
  page.on(document, "keydown", (ev) => {
    const action = actionOf(ev);
    if (!action) return;
    ev.preventDefault();
    if (action !== "forward") { if (!ev.repeat) actions[action](); return; }
    forwardKey = ev.key;
    if (ev.repeat) player.boost(true);
  }, true);
  page.on(document, "keyup", (ev) => {
    if (actionOf(ev)) ev.preventDefault();   // 避免空格同时触发聚焦中的按钮
    if (ev.key !== forwardKey) return;
    forwardKey = "";
    if (player.boosting) player.boost(false);
    else player.seekBy(player.config.arrow);
  }, true);
  // 失去焦点后收不到 keyup
  page.on(window, "blur", () => { forwardKey = ""; player.boost(false); });
}

// ============================================================
// 播放器：视频、弹幕与控制层
// ============================================================
class Player {
  // root 为全屏元素，包含播放器与侧面板
  constructor(page, root, hooks) {
    this.root = root;
    this.hooks = hooks;
    this.config = playerConfig();
    this.ready = false;       // 当前视频已可跳转
    this.locked = false;
    this.boosting = false;
    this.scrub = null;        // 拖动中的目标位置（秒）
    this.source = null;
    this.hls = null;
    this.recoveredAt = -Infinity;
    this.danmakuTask = new AbortController();

    this.video = el("video", { class: "player-video", playsinline: true, "webkit-playsinline": true, "x-webkit-airplay": "allow", preload: "auto" });
    this.danmaku = new DanmakuLayer(this.video);
    this.hud = createHud();
    this.stage = el("div", { class: "player-stage" });
    const surface = el("div", { class: "player-surface" });
    this.node = el("div", { class: "player" },
      this.video, this.danmaku.canvas, surface, el("div", { class: "player-buffering" }, spinner(40)),
      el("div", { class: "player-shade is-top" }), el("div", { class: "player-shade is-bottom" }), this.hud.node,
      this.buildLock(), this.buildTop(), this.buildBottom(), this.stage);

    this.bindVideo();
    bindSurface(this, surface);
    bindShortcuts(page, this, hooks.onStep);
    this.node.addEventListener("pointermove", (ev) => { if (ev.pointerType === "mouse") this.wake(); });
    this.node.addEventListener("pointerdown", () => { if (this.awake) this.scheduleSleep(); });
    this.node.addEventListener("wheel", (ev) => { ev.preventDefault(); this.setVolume(this.volume - ev.deltaY / 60, 2000); }, { passive: false });
    this.setSpeed(this.config.speed);
    this.setFit(this.config.fit);
    this.syncDanmaku();
    this.wake();
  }
  dispose() {
    clearTimeout(this.sleepTimer);
    this.danmakuTask.abort();
    this.release();
    this.danmaku.dispose();
  }

  // ---- 构建控制层 ----
  buildLock() {
    const lock = iconBtn("lock_open", { label: "锁定面板", cls: "player-lock", onclick: () => {
      this.locked = !this.locked;
      this.node.classList.toggle("is-locked", this.locked);
      setIcon(lock, this.locked ? "lock_outline" : "lock_open");
      setHint(lock, this.locked ? "解锁面板" : "锁定面板");
      this.wake();
    } });
    return lock;
  }
  buildTop() {
    const { bangumiId, onBack } = this.hooks;
    this.title = el("div", { class: "player-title t-title-medium clamp-1" });
    const seconds = el("span", {}, String(this.config.skip));
    const skip = iconBtn("replay", { label: "快进，长按修改时间", cls: "player-skip", onclick: () => this.seekBy(this.config.skip) });
    skip.append(seconds);
    onLongPress(skip, () => editSkipSeconds(this.config.skip, (value) => {
      seconds.textContent = this.config.skip = value;
      setPref("playerPrefs", { ...pref("playerPrefs", {}), skip: value });
    }));
    this.danmakuButtons = [0, 1].map(() => iconBtn("danmaku_on", { onclick: () => this.toggleDanmaku() }));
    this.danmakuButtons[0].classList.add("compact-only");
    const more = iconBtn("more_vert", { label: "更多选项", onclick: () => openMenu(more, this.moreItems(), { align: "end" }) });
    return el("div", { class: "player-bar is-top" },
      iconBtn("arrow_back", { label: "返回", onclick: onBack }), this.title, skip,
      pipSupported(this.video) && iconBtn("picture_in_picture", { label: "画中画", onclick: () => togglePip(this.video) }),
      this.danmakuButtons[0],
      bangumiId > 0 && collectButton(bangumiId, { iconOnly: true, menu: { align: "end" } }),
      more);
  }
  buildBottom() {
    const menuButton = (node, items) => { node.addEventListener("click", () => openMenu(node, items(), { align: "end", tall: true })); return node; };
    this.progress = createProgress(this);
    this.playBtn = iconBtn("play_arrow", { label: "播放", onclick: () => this.togglePlay() });
    this.now = el("span", { class: "time-now" });
    this.total = el("span", { class: "time-total" });
    this.speedBtn = menuButton(button("倍速", { variant: "text", title: "倍速" }), () => this.speedItems());
    this.fullscreenBtn = iconBtn("fullscreen", { label: "全屏", cls: "player-fullscreen", onclick: () => this.toggleFullscreen() });
    this.playBtn.classList.add("player-play");
    return el("div", { class: "player-bar is-bottom" },
      this.progress, this.playBtn,
      iconBtn("skip_next", { label: "下一集", cls: "player-next", onclick: () => this.hooks.onStep(1) }),
      el("div", { class: "player-time tnum" }, this.now, el("span", { class: "time-gap" }, " / "), this.total),
      el("div", { class: "player-tools" },
        el("div", { class: "player-danmaku" }, this.danmakuButtons[1], iconBtn("danmaku_setting", { label: "弹幕设置", onclick: () => openDanmakuSettingsSheet(this.danmaku) })),
        this.speedBtn,
        menuButton(iconBtn("aspect_ratio", { label: "视频比例" }), () => this.fitItems()),
        iconBtn("menu_open", { label: "选集面板", cls: "panel-toggle", onclick: this.hooks.onTogglePanel })),
      this.fullscreenBtn);
  }
  speedItems() { return PLAY_SPEEDS.map((v) => ({ label: speedText(v), selected: v === this.video.defaultPlaybackRate, onclick: () => this.setSpeed(v) })); }
  fitItems() { return VIDEO_FITS.map((f) => ({ label: f.label, selected: f.key === this.node.dataset.fit, onclick: () => this.setFit(f.key) })); }
  moreItems() {
    const compact = this.node.clientWidth < 600;
    return [
      compact && this.root.classList.contains("is-filled") && { label: "选集面板", onclick: this.hooks.onTogglePanel },
      compact && { label: "视频比例", submenu: this.fitItems() },
      compact && { label: "倍速", submenu: this.speedItems() },
      { label: "弹幕切换", onclick: this.hooks.onPickDanmaku },
      compact && { label: "弹幕设置", onclick: () => openDanmakuSettingsSheet(this.danmaku) },
      { label: "视频详情", onclick: () => openVideoDetails(this) },
      castSupported(this.video) && { label: "远程投屏", disabled: !this.ready, onclick: () => openCast(this.video) },
      { label: "外部播放", disabled: !this.source, onclick: () => copyText(streamUrl(this.source), "播放地址已复制，可在外部播放器中打开") },
    ].filter(Boolean);
  }

  // ---- 视频 ----
  bindVideo() {
    const { video } = this;
    const on = (types, handler) => types.split(" ").forEach((type) => video.addEventListener(type, handler));
    on("play pause", () => this.syncPlayBtn());
    on("timeupdate progress durationchange seeked", () => this.renderTime());
    on("waiting seeking", () => this.node.classList.add("is-buffering"));
    on("playing canplay seeked", () => this.node.classList.remove("is-buffering"));
    on("pause", this.hooks.report);
    on("ended", () => { if (this.config.autoNext) this.hooks.onEnded(); });
    on("error", () => { if (video.getAttribute("src")) this.recover(); });
  }
  // 换集：清空上一集的画面与弹幕，等待新的地址
  reset(title) {
    this.title.textContent = title;
    this.release();
    this.danmaku.load([]);
    this.renderTime();
    this.showLoading("视频资源解析中");
  }
  // iOS 的解码管线不随元素移除而释放，必须摘除 src 再 load()
  release() {
    this.ready = false;
    this.source = null;
    this.node.classList.remove("is-buffering");
    if (this.hls) this.hls.destroy();
    this.hls = null;
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.syncPlayBtn();   // load() 会取消尚未派发的 pause 事件
  }
  async start(source, startAt, signal) {
    const { video } = this;
    this.source = source;
    this.showLoading("视频资源解析成功, 播放器加载中");
    video.addEventListener("loadedmetadata", () => {
      this.ready = true;
      this.stage.hidden = true;
      this.wake();
      if (!startAt || startAt > video.duration - 5) return;
      video.currentTime = startAt;
      toast("已从 " + clock(startAt) + " 继续播放");
    }, { once: true, signal });
    const hls = await attachStream(video, source, signal, {
      onMediaError: () => this.recover(), onFatal: () => this.fail("视频流加载失败，请重试或切换播放线路。"),
    });
    if (signal.aborted) return;
    this.hls = hls;
    // 浏览器拦截自动播放时露出控制层，由用户点按开始
    video.play().catch((e) => { if (e.name === "NotAllowedError" && !signal.aborted) { this.stage.hidden = true; this.wake(); } });
  }
  // 播放途中解码出错先重建媒体管线；尚未起播或刚重建过又出错，说明这个来源无法播放
  recover() {
    const now = performance.now();
    if (!this.hls || !this.ready || now - this.recoveredAt < RECOVER_INTERVAL) {
      this.fail("视频无法播放，可能是来源失效或浏览器不支持该格式。");
      return;
    }
    this.recoveredAt = now;
    const { paused } = this.video;
    this.hls.recoverMediaError();
    if (!paused) this.togglePlay();
  }
  showStage(content) {
    const { onBack, onRetry, onTogglePanel } = this.hooks;
    this.stage.hidden = false;
    this.stage.replaceChildren(
      el("div", { class: "player-bar is-top" },
        iconBtn("arrow_back", { label: "返回", onclick: onBack }), el("div", { class: "player-title" }),
        iconBtn("refresh", { label: "重试", onclick: onRetry }), iconBtn("menu_open", { label: "选集面板", cls: "panel-toggle", onclick: onTogglePanel })),
      content);
  }
  showLoading(text) { this.showStage(el("div", { class: "player-loading" }, loader(48), text)); }
  fail(message) {
    this.hooks.report();   // 重试时从出错的位置继续
    this.release();
    this.showStage(errorState({ icon: "videocam_off", title: "暂时无法播放", message, compact: true, onRetry: this.hooks.onRetry }));
  }

  // ---- 播放控制 ----
  syncPlayBtn() {
    const { paused } = this.video;
    setIcon(this.playBtn, paused ? "play_arrow" : "pause");
    setHint(this.playBtn, paused ? "播放" : "暂停");
  }
  get duration() { return Number.isFinite(this.video.duration) ? this.video.duration : 0; }
  get position() { return this.scrub == null ? this.video.currentTime : this.scrub; }
  get volume() { return this.video.muted ? 0 : this.video.volume * 100; }
  togglePlay() {
    if (this.video.paused) this.video.play().catch(() => {});
    else this.video.pause();
  }
  seekBy(seconds) {
    if (this.ready) this.video.currentTime = clamp(this.video.currentTime + seconds, 0, this.duration || Infinity);
  }
  scrubTo(seconds) {
    this.scrub = clamp(seconds, 0, this.duration);
    this.renderTime();
  }
  endScrub(cancelled) {
    if (!cancelled && this.scrub != null) this.video.currentTime = this.scrub;
    this.scrub = null;
    this.renderTime();
    this.scheduleSleep();
  }
  setSpeed(speed) {
    this.video.defaultPlaybackRate = this.video.playbackRate = speed;
    setLabel(this.speedBtn, speed === 1 ? "倍速" : speedText(speed));
  }
  stepSpeed(step) {
    const next = PLAY_SPEEDS[PLAY_SPEEDS.indexOf(this.video.defaultPlaybackRate) + step];
    if (next) this.setSpeed(next);
    else toast(step > 0 ? "已达倍速上限" : "已达倍速下限");
  }
  boost(on) {
    if (on === this.boosting || (on && !this.ready)) return;
    this.boosting = on;
    this.video.playbackRate = on ? this.config.holdSpeed : this.video.defaultPlaybackRate;
    if (on) this.hud.speed(this.config.holdSpeed);
    else this.hud.hide();
  }
  // iOS 不允许网页调节音量，设置无效时不显示反馈
  setVolume(value, hideDelay) {
    const volume = clamp(value, 0, 100) / 100;
    this.video.muted = false;
    this.video.volume = volume;
    if (Math.abs(this.video.volume - volume) < 0.01) this.showVolume(hideDelay);
  }
  toggleMute() {
    this.video.muted = !this.video.muted;
    this.showVolume(1000);
  }
  showVolume(hideDelay) {
    this.hud.volume(this.volume);
    this.hud.hide(hideDelay);
  }
  setFit(key) { this.node.dataset.fit = key; }
  async toggleFullscreen() {
    const { video, root } = this;
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    // iPhone 只支持视频元素自身全屏
    if (!root.requestFullscreen) { if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); return; }
    try {
      await root.requestFullscreen();
      if (isCoarse() && video.videoWidth > video.videoHeight) await screen.orientation.lock("landscape");
    } catch (_) { /* 不支持锁定方向时保持当前方向 */ }
  }
  syncFullscreen() {
    const full = !!document.fullscreenElement;
    setIcon(this.fullscreenBtn, full ? "fullscreen_exit" : "fullscreen");
    setHint(this.fullscreenBtn, full ? "退出全屏" : "全屏");
  }

  // ---- 弹幕 ----
  // 返回弹幕条数；被后续加载取代时返回 null
  async loadDanmaku(url) {
    this.danmakuTask.abort();
    const { signal } = this.danmakuTask = new AbortController();
    this.syncDanmaku(true);
    try {
      const { items } = await fetchJson(url, { signal });
      if (signal.aborted) return null;
      this.danmaku.load(items);
      return items.length;
    } catch (e) {
      if (signal.aborted) return null;
      throw e;
    } finally {
      if (!signal.aborted) this.syncDanmaku(false);
    }
  }
  toggleDanmaku() {
    const enabled = !this.danmaku.config.enabled;
    if (enabled && !this.danmaku.source.length) { this.hooks.onPickDanmaku(); return; }
    this.danmaku.update({ enabled });
    this.syncDanmaku(false);
  }
  syncDanmaku(busy) {
    const { enabled } = this.danmaku.config;
    for (const node of this.danmakuButtons) {
      node.disabled = !!busy;
      setHint(node, busy ? "弹幕加载中..." : enabled ? "关闭弹幕" : "打开弹幕");
      node.replaceChildren(busy ? spinner(24) : iconNode(enabled ? "danmaku_on" : "danmaku_off"));
    }
  }

  // ---- 控制层显隐 ----
  get awake() { return this.node.classList.contains("is-awake"); }
  wake() {
    this.node.classList.add("is-awake");
    this.scheduleSleep();
  }
  scheduleSleep() {
    clearTimeout(this.sleepTimer);
    this.sleepTimer = setTimeout(() => { if (this.isHeld()) this.scheduleSleep(); else this.sleep(); }, this.config.linger * 1000);
  }
  sleep() {
    clearTimeout(this.sleepTimer);
    this.node.classList.remove("is-awake");
  }
  // 拖动进度、打开浮层或鼠标停在控制栏上时保持显示
  isHeld() {
    return this.scrub != null || !!document.querySelector(".menu, .scrim:not(.is-closing)")
      || (!isCoarse() && !!this.node.querySelector(".player-bar:hover"));
  }
  renderTime() {
    const { video, duration, position } = this;
    const { buffered } = video;
    let end = 0;
    for (let i = 0; i < buffered.length; i++) if (buffered.start(i) <= video.currentTime) end = buffered.end(i);
    this.now.textContent = clock(position);
    this.total.textContent = clock(duration);
    this.progress.style.setProperty("--pos", duration ? position / duration : 0);
    this.progress.style.setProperty("--buffer", duration ? end / duration : 0);
    this.progress.setAttribute("aria-valuenow", duration ? Math.round(position / duration * 100) : 0);
    this.progress.setAttribute("aria-valuetext", clock(position) + " / " + clock(duration));
  }
}

const streamUrl = (source) => new URL(source.playUrl, location.href).href;

function openVideoDetails(player) {
  const { video, source, hls } = player;
  const bitrate = hls && hls.levels[hls.currentLevel] && hls.levels[hls.currentLevel].bitrate;
  const metric = (label, value) => el("div", {}, el("div", { class: "t-label-medium c-variant" }, label), el("div", { class: "metric-value t-title-medium" }, value || "—"));
  const field = (label, value) => settingTile({
    title: label, desc: el("span", { class: "clamp-2" }, value || "尚未获取"), trailing: value && iconNode("content_copy", 18), onclick: value && (() => copyText(value, "已复制到剪贴板")),
  });
  openSheet({ title: "播放信息", height: "86%" }, (body) => body.append(
    section({ title: "画面与声音", body: el("div", {},
      el("div", { class: "t-headline-small" }, video.videoWidth ? video.videoWidth + " × " + video.videoHeight : "等待画面"),
      el("div", { class: "field-grid video-metrics" },
        metric("封装格式", source && (isHlsSource(source) ? "HLS" : source.streamType === "mp4" ? "MP4" : "直链")),
        metric("码率", bitrate && Math.round(bitrate / 1000) + " kbps"))) }),
    section({ title: "媒体", rows: [
      field("播放来源", source && source.pluginName),
      field("媒体地址", source && source.originalUrl),
      field("播放地址", source && streamUrl(source)),
    ] })));
}

// ============================================================
// 选集面板
// ============================================================
// 集名按显示宽度估算：中日韩字符约为西文的 1.6 倍；短集名用网格，长集名用列表
const labelUnits = (text) => [...text].reduce((sum, c) => sum + (c.codePointAt(0) >= 0x2e80 ? 1.6 : 1), 0);
const episodeName = (episode, index) => episode.name.trim() || "第" + (index + 1) + "集";

function episodePanel(title, onPick) {
  const head = el("div", { class: "episodes-head" }, el("h2", { class: "episodes-title t-title-large w700 clamp-2" }, title || "剧集列表"));
  const count = el("span", { class: "episodes-count t-label-large w600 c-variant tnum" });
  const locate = iconBtn("my_location", { label: "定位当前集", tone: "surface", onclick: reveal });
  const layoutBtn = iconBtn("view_list", { tone: "surface", onclick: () => { layout = isGrid() ? "list" : "grid"; render(); } });
  const strip = el("div", { class: "range-strip" });
  const tools = el("div", { class: "episodes-tools" }, el("div", { class: "episodes-toolbar" }, count, locate, layoutBtn), strip);
  const list = el("div", { class: "episodes-list" });
  const node = el("div", { class: "player-pane" }, head, tools, list);
  node.addEventListener("scroll", () => tools.classList.toggle("is-stuck", node.scrollTop > head.offsetHeight), { passive: true });

  let roads = [];
  let current = { road: 0, index: 0 };
  let road = 0;
  let range = 0;
  let layout = "";   // 手动选择的视图；为空时按集名长度决定

  const roadName = (i) => roads[i].name.trim() || "线路 " + (i + 1);
  const chunkSize = () => roads[road].episodes.length > 300 ? 100 : 50;
  const hasRanges = () => roads[road].episodes.length > 50;
  const rangeOf = (index) => hasRanges() ? Math.floor(index / chunkSize()) : 0;
  const typicalUnits = () => {
    const units = roads[road].episodes.slice(0, 60).map((episode, i) => labelUnits(episodeName(episode, i))).sort((a, b) => a - b);
    return units[Math.floor(units.length * 0.75)] || 0;
  };
  const isGrid = () => layout ? layout === "grid" : typicalUnits() <= 10.5;
  const show = (nextRoad, nextRange) => {
    road = nextRoad;
    range = nextRange;
    render();
    node.scrollTop = 0;
  };

  function openRoads() {
    openSheet({ title: "选择播放线路", desc: "共 " + roads.length + " 条线路", height: "72%" }, (body, close) => body.append(splitList(roads.map((it, i) => optionRow({
      badge: pad2(i + 1), title: roadName(i), subtitle: it.episodes.length + " 集", selected: i === road, check: true,
      onclick: () => { close(); if (i !== road) { road = i; show(i, i === current.road ? rangeOf(current.index) : 0); } },
    })))));
  }
  function rangePill(i) {
    const size = chunkSize();
    const active = i === range;
    return el("button", { class: classes("range-pill sl t-label-medium tnum", active && "is-selected"), type: "button", onclick: () => show(road, i) },
      road === current.road && !active && i === rangeOf(current.index) && el("span", { class: "range-dot" }),
      i * size + 1 + "–" + Math.min((i + 1) * size, roads[road].episodes.length));
  }
  function episodeNode(episode, index, grid) {
    const selected = road === current.road && index === current.index;
    const name = episodeName(episode, index);
    const onclick = () => onPick(road, index);
    return grid
      ? el("button", { class: classes("episode-tile sl", selected && "is-selected"), type: "button", "aria-current": selected ? "true" : null, onclick }, el("span", { class: "clamp-2" }, name))
      : optionRow({ badge: pad2(index + 1), title: name, selected, onclick });
  }
  function render() {
    const { episodes } = roads[road];
    const grid = isGrid();
    const start = hasRanges() ? range * chunkSize() : 0;
    const shown = episodes.slice(start, hasRanges() ? start + chunkSize() : undefined).map((episode, i) => episodeNode(episode, start + i, grid));
    head.replaceChildren(head.firstChild, ...(roads.length > 1
      ? [selectorCard({ icon: "alt_route", title: roadName(road), subtitle: "播放线路 · 共 " + roads.length + " 条", onclick: openRoads })] : []));
    count.textContent = "共 " + episodes.length + " 集";
    tools.hidden = false;
    layoutBtn.hidden = !episodes.length;
    setHint(layoutBtn, grid ? "切换为列表视图" : "切换为网格视图");
    setIcon(layoutBtn, grid ? "view_list" : "grid_view");
    strip.replaceChildren(...(hasRanges() ? Array.from({ length: Math.ceil(episodes.length / chunkSize()) }, (_, i) => rangePill(i)) : []));
    const pill = strip.children[range];
    if (pill) strip.scrollLeft = pill.offsetLeft - strip.clientWidth / 4;
    if (!shown.length) list.replaceChildren(emptyState({ icon: "video_library", title: "这条线路暂无剧集", compact: true }));
    else list.replaceChildren(grid ? el("div", { class: classes("episode-grid", typicalUnits() > 7.5 && "is-wide") }, shown) : splitList(shown));
  }
  // 切回当前线路与分段，并在被遮住时滚动到当前集
  function reveal() {
    if (!roads[current.road]) return;
    if (road !== current.road || range !== rangeOf(current.index)) {
      road = current.road;
      range = rangeOf(current.index);
      render();
    }
    const active = list.querySelector(".is-selected");
    if (!active) return;
    const box = active.getBoundingClientRect();
    const top = tools.getBoundingClientRect().bottom;
    if (box.top < top || box.bottom > node.getBoundingClientRect().bottom) node.scrollTop += box.top - top - 8;
  }
  const showState = (content) => { tools.hidden = true; list.replaceChildren(content); };

  showState(loadingNode(40));
  return {
    node, reveal, showState,
    setRoads(value) {
      roads = value;
      road = roads[current.road] ? current.road : 0;
      range = rangeOf(current.index);
      render();
      reveal();
    },
    select(nextRoad, index) {
      const following = road === current.road;
      current = { road: nextRoad, index };
      if (!roads.length) return;
      if (following) { road = nextRoad; range = rangeOf(index); }
      render();
    },
  };
}

// ============================================================
// 评论面板：默认跟随播放中的集，也可单独切换讨论分集
// ============================================================
const EPISODE_TYPES = ["正片", "SP", "OP", "ED"];
const episodeTypeName = (type) => EPISODE_TYPES[type] || "其他";
const episodeBadge = (episode) => (episode.type ? episodeTypeName(episode.type) : "EP") + " " + episode.episode;
const episodeTitle = (episode) => episode.nameCn || episode.name || "第 " + episode.episode + " 集";

function commentsPanel(bid) {
  const selector = el("div", {});
  const count = el("span", { class: "comments-count t-label-medium w700 c-variant tnum" });
  const orders = connectedGroup([{ value: false, label: "最新" }, { value: true, label: "最早" }], false, setOrder, { shrink: true, cls: "comments-orders" });
  const orderBtn = iconBtn("arrow_downward", { label: "最新优先，切换为最早优先", tone: "surface", cls: "comments-order", onclick: () => { orders.select(!ascending); setOrder(!ascending); } });
  const refresh = refreshButton("刷新评论", () => load(true));
  const list = el("div", { class: "comments-list" });
  const node = el("div", { class: "player-pane" },
    el("div", { class: "comments-head" }, selector,
      el("div", { class: "comments-bar" }, el("span", { class: "t-title-medium w700" }, "讨论"), count, el("span", { class: "tile-body" }), orders, orderBtn, refresh)),
    list);

  let number = 0;       // 讨论中的分集在条目分集列表里的序号，从 1 开始
  let loaded = 0;       // 已加载的序号
  let info = null;
  let threads = [];
  let ascending = false;
  let turn = 0;

  function setOrder(value) {
    ascending = value;
    setIcon(orderBtn, ascending ? "arrow_upward" : "arrow_downward");
    setHint(orderBtn, ascending ? "最早优先，切换为最新优先" : "最新优先，切换为最早优先");
    renderThreads();
  }
  function renderHead() {
    const episode = info || { type: 0, episode: number, name: "", nameCn: "" };
    const title = episodeTitle(episode);
    selector.replaceChildren(selectorCard({
      badge: episodeBadge(episode), title, subtitle: episode.name !== title ? episode.name : "", onclick: openEpisodes,
    }));
  }
  function renderThreads(failed) {
    count.textContent = failed && !threads.length ? "" : threads.length;
    if (!threads.length) {
      list.replaceChildren(failed
        ? errorState({ icon: "cloud_off", title: "评论暂时未能加载", message: "请检查网络连接后重试", compact: true, onRetry: () => load(true) })
        : emptyState({ icon: "forum_outline", title: "本集还没有讨论", compact: true, actions: [button("切换分集", { icon: "swap_horiz", onclick: openEpisodes })] }));
      return;
    }
    const sorted = [...threads].sort((a, b) => ascending ? a.createdAt - b.createdAt : b.createdAt - a.createdAt);
    list.replaceChildren(
      ...(failed ? [el("div", { class: "refresh-failed bg-error" }, iconNode("cloud_off", 18), el("span", { class: "tile-body t-body-small w500" }, "刷新失败，已保留当前讨论"), button("重试", { variant: "text", onclick: () => load(true) }))] : []),
      ...sorted.map(threadCard),
      el("div", { class: "comments-foot t-label-small c-variant tnum" }, "共 " + threads.length + " 条讨论 · 来自 Bangumi"));
  }
  async function load(refreshing) {
    const current = ++turn;
    loaded = number;
    if (!refreshing) { threads = []; info = null; }
    renderHead();
    refresh.setBusy(true);
    if (!threads.length) {
      count.textContent = "";
      list.replaceChildren(...Array.from({ length: 4 }, threadBone));
    }
    let failed = false;
    try {
      const data = await fetchJson("/api/bangumi/" + bid + "/episode-comments?episode=" + number);
      if (current !== turn) return;
      info = data.episode;
      threads = data.items;
      renderHead();
    } catch (_) {
      if (current !== turn) return;
      failed = true;
    }
    refresh.setBusy(false);
    renderThreads(failed);
  }
  const show = () => { if (loaded !== number) load(); };
  function follow(next) {
    number = next;
    loaded = 0;
    if (!node.hidden) show();
  }

  function openEpisodes() {
    openSheet({ title: "选择讨论分集", height: "78%", cls: "is-fixed" }, async (body, close, ctl) => {
      body.append(loadingNode(40));
      let items = [];
      try { items = (await fetchJson("/api/bangumi/" + bid + "/episodes")).items; } catch (_) { /* 按空列表提示 */ }
      if (!items.length) { body.replaceChildren(emptyState({ icon: "forum_outline", title: "未找到分集列表", compact: true })); return; }
      const entries = items.map((episode, i) => ({ episode, number: i + 1, type: episodeTypeName(episode.type) }));
      const types = [...new Set(entries.map((it) => it.type))];
      const render = (type) => body.replaceChildren(splitList(entries.filter((it) => !type || it.type === type).map((it) => optionRow({
        badge: episodeBadge(it.episode), title: episodeTitle(it.episode), subtitle: it.episode.nameCn && it.episode.name,
        selected: it.number === number, check: true, onclick: () => { close(); if (it.number !== number) follow(it.number); },
      }))));
      ctl.setDesc("共 " + items.length + " 集");
      if (types.length > 1) ctl.pinned.append(connectedGroup([{ value: "", label: "全部" }, ...types.map((type) => ({ value: type, label: type }))], "", render));
      render("");
      const active = body.querySelector(".is-selected");
      if (active) active.scrollIntoView({ block: "center" });
    });
  }
  return { node, follow, show };
}

// ============================================================
// 播放页：横屏或全屏时播放器铺满窗口，选集与评论在右侧浮层；竖屏时在播放器下方
// ============================================================
const PROGRESS_INTERVAL = 5000;

function renderPlayer(page, params) {
  const base = { plugin: params.plugin, src: params.src, bid: Number(params.bid) || 0, title: params.title || "" };
  let current = { road: Number(params.road) || 0, index: (Number(params.episode) || 1) - 1, url: params.episodeUrl, name: params.name || "" };
  let roads = [];
  let task = new AbortController();
  const lifetime = new AbortController();

  const root = el("div", { class: "player-page" });
  const player = new Player(page, root, {
    bangumiId: base.bid, onStep: step, onRetry: open, onTogglePanel: togglePanel, onPickDanmaku: pickDanmaku, report,
    onBack: () => { if (document.fullscreenElement) document.exitFullscreen(); else goBack(); },
    onEnded: () => { if (episodesOf(current.road)[current.index + 1]) step(1); },
  });
  const episodes = episodePanel(base.title, playEpisode);
  const comments = commentsPanel(base.bid);
  const panes = { episodes: episodes.node, comments: comments.node };
  const tabs = connectedGroup([{ value: "episodes", label: "选集" }, { value: "comments", label: "评论" }], "episodes", showPane);
  const closePanel = () => root.classList.remove("is-panel-open");
  const panel = el("div", { class: "player-panel" },
    el("div", { class: "player-tabs" }, tabs, iconBtn("close", { label: "关闭面板", tone: "surface", cls: "panel-close", onclick: closePanel })),
    episodes.node, comments.node);
  root.append(player.node, el("div", { class: "panel-scrim", onclick: closePanel }), panel);
  page.append(root);

  const episodesOf = (road) => roads[road] ? roads[road].episodes : [];
  function showPane(key) {
    if (!panes[key].hidden) { episodes.reveal(); return; }
    Object.entries(panes).forEach(([name, node]) => { node.hidden = name !== key; });
    slideIn(panes[key], key === "comments");
    tabs.select(key);
    if (key === "episodes") episodes.reveal();
    else comments.show();
  }
  function togglePanel() {
    if (root.classList.toggle("is-panel-open") && !episodes.node.hidden) episodes.reveal();
  }
  function step(direction) {
    const list = episodesOf(current.road);
    const index = current.index + direction;
    if (!list.length) { toast("还没有可用的播放列表"); return; }
    if (!list[index]) { toast(direction > 0 ? "已经是最新一集" : "已经是第一集"); return; }
    toast("正在加载" + episodeName(list[index], index));
    playEpisode(current.road, index);
  }
  // 页内换集：替换地址但不经过路由，避免退出全屏
  function playEpisode(road, index) {
    const episode = roads[road].episodes[index];
    report();
    current = { road, index, url: episode.src, name: episodeName(episode, index) };
    history.replaceState(history.state, "", routeUrl("/play", episodeParams(base, road, index, episode)));
    comments.follow(index + 1);
    open();
  }
  async function open() {
    task.abort();
    task = new AbortController();
    const { signal } = task;
    const episode = current.index + 1;
    player.reset([base.title, current.name && "[" + current.name + "]"].filter(Boolean).join(" "));
    episodes.select(current.road, current.index);
    if (base.bid) player.loadDanmaku("/api/danmaku?" + new URLSearchParams({ bangumiId: base.bid, episode })).catch(() => {});
    try {
      const [source, watched] = await Promise.all([
        fetchJson("/api/resolve?" + new URLSearchParams({ plugin: base.plugin, episodeUrl: current.url }), { signal }),
        fetchHistory(base),
      ]);
      if (signal.aborted) return;
      const seconds = (progressOf(watched, episode).progressMs || 0) / 1000;
      await player.start(source, player.config.resume && seconds > 5 ? seconds : 0, signal);
    } catch (e) {
      if (!signal.aborted) player.fail(e.status === 504 ? "视频解析超时，请重试。" : "视频解析失败，请重试或切换播放线路。");
    }
  }
  function report() {
    const position = player.video.currentTime;
    if (!base.bid || !player.ready || position < 5) return;
    fetch("/api/history/progress", {
      method: "POST", keepalive: true, headers: { "content-type": "application/json" },
      body: JSON.stringify({
        bangumiId: base.bid, pluginName: base.plugin, episode: current.index + 1, road: current.road, progressMs: Math.floor(position * 1000),
        lastSrc: current.url, episodeName: current.name, deviceId: getDeviceId(), src: base.src || "",
      }),
    }).catch(() => {});
  }
  async function loadRoads() {
    if (!base.src) {
      episodes.showState(emptyState({
        icon: "video_library", title: "没有保存播放列表", compact: true,
        actions: base.bid > 0 && [button("选择播放来源", { icon: "swap_horiz", onclick: () => go("/bangumi", { id: base.bid }) })],
      }));
      return;
    }
    episodes.showState(loadingNode(40));
    try {
      roads = recentRoads.key === base.plugin + "\n" + base.src ? recentRoads.roads : await fetchRoads(base, lifetime.signal);
      episodes.setRoads(roads);
    } catch (_) {
      if (!lifetime.signal.aborted) episodes.showState(errorState({ title: "播放列表加载失败", message: "请检查网络连接后重试。", compact: true, onRetry: loadRoads }));
    }
  }
  function pickDanmaku() {
    openDanmakuSourceSheet(base.title, async ({ episodeId }) => {
      try {
        const count = await player.loadDanmaku("/api/danmaku/episode?episodeId=" + episodeId);
        if (count == null) return;
        player.danmaku.update({ enabled: true });
        player.syncDanmaku();
        toast(count ? "已切换弹幕源" : "暂无弹幕");
      } catch (_) { toast("弹幕源切换失败"); }
    });
  }

  const landscape = matchMedia("(orientation: landscape)");
  const syncLayout = () => {
    closePanel();
    root.classList.toggle("is-filled", landscape.matches || !!document.fullscreenElement);
    player.syncFullscreen();
  };
  page.on(landscape, "change", syncLayout);
  page.on(document, "fullscreenchange", syncLayout);
  page.on(window, "pagehide", report);
  onSwipe(panel, (direction) => showPane(direction > 0 ? "comments" : "episodes"));
  const timer = setInterval(() => { if (!player.video.paused) report(); }, PROGRESS_INTERVAL);
  page.onDispose = () => {
    report();
    clearInterval(timer);
    task.abort();
    lifetime.abort();
    player.dispose();
  };

  syncLayout();
  comments.node.hidden = true;
  comments.follow(current.index + 1);
  open();
  loadRoads();
}
