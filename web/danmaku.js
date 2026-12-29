"use strict";

// ============================================================
// 弹幕偏好
// ============================================================
const DANMAKU_DEFAULTS = {
  enabled: true, scroll: true, top: true, bottom: false, color: true, dedupe: false, followSpeed: true,
  area: 1, duration: 8, lineHeight: 1.6, offset: 0,
  border: true, borderSize: 1.5, fontSize: Math.min(screen.width, screen.height) < 600 ? 16 : 25, fontWeight: 4, opacity: 1,
};
const danmakuConfig = () => ({ ...DANMAKU_DEFAULTS, ...pref("danmakuConfig", {}) });

const percent = (value) => Math.round(value * 100) + "%";
const DANMAKU_SLIDERS = {
  area: { title: "显示区域", min: 0, max: 1, step: 0.125, format: percent },
  duration: { title: "持续时间", min: 2, max: 16, format: (v) => v + " 秒" },
  lineHeight: { title: "行高", min: 0, max: 3, step: 0.1, format: (v) => v.toFixed(1) },
  borderSize: { title: "描边粗细", min: 0.1, max: 3, step: 0.1, format: (v) => v.toFixed(1) },
  fontSize: { title: "字号", min: 10, max: 48, format: String },
  fontWeight: { title: "字重", min: 1, max: 9, format: String },
  opacity: { title: "不透明度", min: 0.1, max: 1, step: 0.01, format: percent },
  offset: {
    title: "时间校准", min: -180, max: 180,
    format: (v) => v ? (v > 0 ? "延后 " : "提前 ") + pad2(Math.floor(Math.abs(v) / 60)) + ":" + pad2(Math.abs(v) % 60) : "无偏移",
  },
};

// ============================================================
// 弹幕图层
// ============================================================
const SCROLL = 1, BOTTOM = 4, TOP = 5;
const DANMAKU_SWITCHES = { [SCROLL]: "scroll", [BOTTOM]: "bottom", [TOP]: "top" };
const FIXED_SECONDS = 4;
const SCROLL_GAP = 16;
const MERGE_SECONDS = 5;

// 5 秒内内容相同的弹幕合并为一条顶部弹幕「内容 xN」
function mergeDuplicates(items) {
  const groups = new Map();
  const merged = [];
  for (const item of items) {
    const key = item.message.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").replace(/(.)\1{2,}/gu, "$1$1$1") || item.message;
    const group = groups.get(key);
    if (group && item.time - group.last <= MERGE_SECONDS) {
      group.count++;
      group.last = item.time;
      continue;
    }
    const fresh = { item, count: 1, last: item.time };
    groups.set(key, fresh);
    merged.push(fresh);
  }
  return merged.map(({ item, count }) => count > 1 ? { ...item, type: TOP, color: 0xffffff, message: item.message + " x" + count } : item);
}

class DanmakuLayer {
  constructor(video) {
    this.video = video;
    this.config = danmakuConfig();
    this.canvas = el("canvas", { class: "danmaku-canvas" });
    this.ctx = this.canvas.getContext("2d");
    this.width = this.height = 0;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    this.load([]);
    const tick = (now) => { this.frame = requestAnimationFrame(tick); this.step(now); };
    this.frame = requestAnimationFrame(tick);
  }
  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
  }
  load(source) {
    this.source = [...source].sort((a, b) => a.time - b.time);
    this.arrange();
  }
  arrange() {
    this.items = this.config.dedupe ? mergeDuplicates(this.source) : this.source;
    this.jump(NaN);
  }
  update(patch) {
    Object.assign(this.config, patch);
    setPref("danmakuConfig", this.config);
    if ("dedupe" in patch) this.arrange();
    this.active = this.active.filter((d) => this.config[DANMAKU_SWITCHES[d.item.type]]);
    this.active.forEach((d) => Object.assign(d, this.sprite(d.item)));
  }
  resize() {
    const ratio = window.devicePixelRatio || 1;
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  // 跳转后清屏，从新位置重新发射
  jump(time) {
    this.time = time;
    this.active = [];
    this.lanes = { [SCROLL]: [], [BOTTOM]: [], [TOP]: [] };
    const next = this.items.findIndex((it) => it.time >= time);
    this.cursor = next < 0 ? this.items.length : next;
  }
  step(now) {
    const { video, config } = this;
    const elapsed = Math.min(0.1, (now - (this.stamp || now)) / 1000);
    this.stamp = now;
    const time = video.currentTime - config.offset;
    if (!(Math.abs(time - this.time) <= 1)) this.jump(time);
    this.time = time;
    if (!video.paused && video.readyState > 2) this.advance(elapsed * (config.followSpeed ? video.playbackRate : 1));
    this.draw();
  }
  lifetime(danmaku) { return danmaku.item.type === SCROLL ? this.config.duration : FIXED_SECONDS; }
  laneHeight() { return Math.max(4, this.config.fontSize * this.config.lineHeight); }
  advance(elapsed) {
    for (const d of this.active) d.age += elapsed;
    this.active = this.active.filter((d) => d.age < this.lifetime(d));
    while (this.cursor < this.items.length && this.items[this.cursor].time <= this.time) this.emit(this.items[this.cursor++]);
  }
  emit(item) {
    if (!this.config.enabled || !this.config[DANMAKU_SWITCHES[item.type]]) return;
    const danmaku = { item, age: 0, ...this.sprite(item) };
    const lanes = this.lanes[item.type];
    const count = Math.floor(this.height * this.config.area / this.laneHeight());
    danmaku.lane = Array.from({ length: count }).findIndex((_, i) => this.isFree(lanes[i], danmaku));
    if (danmaku.lane < 0) return;
    lanes[danmaku.lane] = danmaku;
    this.active.push(danmaku);
  }
  // 滚动弹幕：前一条已完全进入画面，且离场前不会被更快的后一条追上
  isFree(last, next) {
    if (!last || last.age >= this.lifetime(last)) return true;
    if (next.item.type !== SCROLL) return false;
    const { duration } = this.config;
    const entered = last.age / duration * (this.width + last.width) > last.width + SCROLL_GAP;
    return entered && duration - last.age <= duration * this.width / (this.width + next.width);
  }
  // 每条弹幕只描一次字，之后逐帧贴图
  sprite(item) {
    const { fontSize, fontWeight, border, borderSize, color } = this.config;
    const ratio = window.devicePixelRatio || 1;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const font = fontWeight * 100 + " " + fontSize + "px " + getComputedStyle(document.body).fontFamily;
    ctx.font = font;
    const width = Math.ceil(ctx.measureText(item.message).width + borderSize * 2);
    const height = Math.ceil(fontSize * 1.4);
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(height * ratio);
    ctx.scale(ratio, ratio);
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = borderSize;
    if (border) ctx.strokeText(item.message, borderSize, height / 2);
    ctx.fillStyle = color ? "#" + (item.color & 0xffffff).toString(16).padStart(6, "0") : "#fff";
    ctx.fillText(item.message, borderSize, height / 2);
    return { image: canvas, width, height };
  }
  draw() {
    const { ctx, width, height, config } = this;
    ctx.clearRect(0, 0, width, height);
    if (!config.enabled) return;
    ctx.globalAlpha = config.opacity;
    const laneHeight = this.laneHeight();
    for (const d of this.active) {
      const x = d.item.type === SCROLL ? width - d.age / config.duration * (width + d.width) : (width - d.width) / 2;
      const y = d.item.type === BOTTOM ? height - (d.lane + 1) * laneHeight : d.lane * laneHeight;
      ctx.drawImage(d.image, x, y + (laneHeight - d.height) / 2, d.width, d.height);
    }
  }
}

// ============================================================
// 弹幕设置面板
// ============================================================
function openDanmakuSettingsSheet(layer) {
  const { config } = layer;
  const slide = (key) => sliderTile({ ...DANMAKU_SLIDERS[key], value: config[key], onInput: (v) => layer.update({ [key]: v }) });
  const toggle = (key, title, desc) => switchTile({ title, desc, checked: config[key], onChange: (v) => layer.update({ [key]: v }) });
  const types = el("div", { class: "chips" });
  const renderTypes = () => types.replaceChildren(...[["scroll", "滚动"], ["top", "顶部"], ["bottom", "底部"]].map(([key, label]) => chip(label, {
    selected: config[key], onclick: () => { layer.update({ [key]: !config[key] }); renderTypes(); },
  })));
  const panes = {
    look: () => [
      section({ title: "显示效果", rows: ["fontSize", "opacity", "area", "lineHeight"].map(slide) }),
      section({ title: "弹幕类型", body: types }),
    ],
    playback: () => [
      section({ title: "速度", rows: [slide("duration"), toggle("followSpeed", "跟随视频倍速")] }),
      section({ title: "校准与过滤", rows: [slide("offset"), toggle("dedupe", "去重", "相同内容合并为一条")] }),
    ],
  };
  openSheet({ title: "弹幕设置", height: "75%", cls: "is-fixed" }, (body, close, ctl) => {
    const show = (key) => { body.replaceChildren(...panes[key]()); body.scrollTop = 0; };
    ctl.pinned.append(connectedGroup([{ value: "look", label: "外观" }, { value: "playback", label: "播放" }], "look", show));
    renderTypes();
    show("look");
  });
}

// ============================================================
// 弹幕源面板：搜索 → 选择番剧 → 选择分集
// ============================================================
const DANMAKU_STEPS = ["选择弹幕源", "选择番剧", "选择分集"];
const DANMAKU_HISTORY_LIMIT = 5;
const DANMAKU_RANGE = 100;

function danmakuEpisodeList(episodes, onPick) {
  let query = "";
  let range = 0;   // 100 集一段，0 表示全部
  const count = el("div", { class: "danmaku-count t-label-large c-variant" });
  const list = el("div", {});
  const ranges = el("div", { class: "chips" });
  const many = episodes.length > DANMAKU_RANGE;

  function render() {
    const shown = episodes.map((episode, i) => ({ episode, number: i + 1 })).filter(({ episode, number }) =>
      (!range || Math.ceil(number / DANMAKU_RANGE) === range) &&
      (!query || String(number) === query || episode.episodeTitle.toLowerCase().includes(query)));
    count.textContent = shown.length === episodes.length ? "共 " + episodes.length + " 集" : "显示 " + shown.length + " 集，共 " + episodes.length + " 集";
    list.replaceChildren(shown.length
      ? splitList(shown.map(({ episode, number }) => splitRow(
          [el("span", { class: "tile-body t-body-large clamp-2" }, episode.episodeTitle || "第 " + number + " 话"), iconNode("chevron_right")],
          { cls: "tile danmaku-episode", onclick: () => onPick(episode) })))
      : emptyState({ icon: "search_off", title: "没有匹配的分集", compact: true }));
  }
  function renderRanges() {
    const total = Math.ceil(episodes.length / DANMAKU_RANGE);
    ranges.replaceChildren(...Array.from({ length: total + 1 }, (_, i) => chip(
      i ? (i - 1) * DANMAKU_RANGE + 1 + "–" + Math.min(i * DANMAKU_RANGE, episodes.length) : "全部",
      { selected: i === range, noCheck: true, onclick: () => { range = i; renderRanges(); render(); } })));
  }
  const search = searchField({ placeholder: "标题或集号", onInput: (value) => { query = value.toLowerCase(); render(); } });
  const jump = textField({ placeholder: "集号", type: "number", min: 1, max: episodes.length, cls: "is-dense danmaku-jump", onSubmit: (value) => {
    if (episodes[value - 1]) onPick(episodes[value - 1]);
    else toast("集号范围：1–" + episodes.length);
  } });
  if (many) renderRanges();
  render();
  return [episodes.length > 25 && el("div", { class: "danmaku-tools" }, search, many && jump), many && ranges, count, list].filter(Boolean);
}

// onPick({ episodeId, episodeTitle })
function openDanmakuSourceSheet(initialKeyword, onPick) {
  let step = 0;
  let turn = 0;
  let keyword = initialKeyword;
  let animes = [];

  openSheet({ title: DANMAKU_STEPS[0], height: "88%", side: window.innerWidth > window.innerHeight, compact: true, cls: "is-fixed" }, (body, close, ctl) => {
    const previous = () => { turn++; if (step === 2) showAnimes(); else showSearch(); };
    const back = iconBtn("arrow_back", { label: "返回", onclick: previous });
    const bars = DANMAKU_STEPS.map(() => el("span", {}));
    const foot = el("div", { class: "sheet-foot" });
    ctl.pinned.append(el("div", { class: "step-bar" }, bars));
    ctl.surface.append(foot);

    function show(next, desc, content, actions) {
      step = next;
      ctl.leading.replaceChildren(...(step ? [back] : []));
      ctl.setTitle(DANMAKU_STEPS[step]);
      ctl.setDesc(desc);
      bars.forEach((bar, i) => { bar.className = classes(i < step && "is-done", i === step && "is-current"); });
      body.replaceChildren(...[].concat(content));
      body.scrollTop = 0;
      foot.replaceChildren(...(actions || []));
      foot.hidden = !actions;
    }
    async function request(next, desc, url, error, onItems) {
      const current = ++turn;
      const backLabel = next === 1 ? "返回搜索" : "返回番剧";
      show(next, desc, loadingNode(40));
      try {
        const { items } = await fetchJson(url);
        if (current === turn) onItems(items);
      } catch (e) {
        if (current !== turn) return;
        const unauthorized = e.status === 403;
        show(next, desc, errorState({
          title: error, message: unauthorized ? e.message : "请检查网络连接后重试。", compact: true,
          onRetry: unauthorized ? null : () => request(next, desc, url, error, onItems), actions: [button(backLabel, { onclick: previous })],
        }));
      }
    }
    function showSearch() {
      const recent = pref("danmakuSearchHistory", []);
      const submit = () => { const value = field.input.value.trim(); if (value) search(value); };
      const field = textField({ placeholder: "番剧名称", icon: "search", value: keyword, onSubmit: submit });
      show(0, "", [
        field,
        recent.length > 0 && el("div", { class: "danmaku-recent" },
          el("div", { class: "t-label-large c-variant" }, "最近搜索"),
          el("div", { class: "chips" }, recent.map((it) => chip(it, { icon: "history", onclick: () => search(it) })))),
      ].filter(Boolean), [
        button("取消", { variant: "text", onclick: close }),
        button("搜索", { variant: "filled", plain: true, icon: "search", onclick: submit }),
      ]);
      focusSoon(field.input, true);
    }
    function search(value) {
      keyword = value;
      setPref("danmakuSearchHistory", [value, ...pref("danmakuSearchHistory", []).filter((it) => it !== value)].slice(0, DANMAKU_HISTORY_LIMIT));
      request(1, keyword, "/api/danmaku/search?keyword=" + encodeURIComponent(value), "弹幕源检索失败", (items) => { animes = items; showAnimes(); });
    }
    function showAnimes() {
      show(1, keyword, animes.length
        ? splitList(animes.map((anime) => settingTile({
            title: anime.animeTitle, desc: anime.typeDescription || (anime.episodeCount ? anime.episodeCount + " 集" : ""), onclick: () => pickAnime(anime),
          })))
        : emptyState({ icon: "search_off", title: "没有找到匹配的番剧", compact: true, actions: [button("返回搜索", { onclick: previous })] }));
    }
    function pickAnime(anime) {
      const pick = (episode) => { close(); onPick(episode); };
      request(2, anime.animeTitle, "/api/danmaku/episodes?animeId=" + anime.animeId, "获取分集失败", (episodes) => show(2, anime.animeTitle, episodes.length
        ? danmakuEpisodeList(episodes, pick)
        : emptyState({ icon: "subtitles", title: "这部番剧没有分集弹幕", compact: true, actions: [button("返回番剧", { onclick: previous })] })));
    }
    showSearch();
  });
}
