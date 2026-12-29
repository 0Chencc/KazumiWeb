"use strict";

// ============================================================
// 路由表
// ============================================================
const TAB_RENDERERS = { popular: renderPopular, timeline: renderTimeline, collect: renderCollect, my: renderMy };
const ROUTES = {
  "/search": renderSearch,
  "/bangumi": renderDetail,
  "/history": renderHistory,
  "/play": renderPlayer,
};
// 旧版本地址（书签 / 已添加到主屏幕的快捷方式）
const LEGACY_ROUTES = { "/my/history": "/history", "/my/rules": "/settings/rules" };

function matchRoute(path, params) {
  const target = LEGACY_ROUTES[path] || path;
  if (target === "/home") {
    const tab = TAB_RENDERERS[params.tab] ? params.tab : pref("startPage", "popular");
    return { tab, render: TAB_RENDERERS[tab] };
  }
  if (SETTINGS_PAGES[target]) return { render: (page) => SETTINGS_PAGES[target](page, params) };
  return ROUTES[target] && { render: ROUTES[target], volatile: target === "/play" };
}

// ============================================================
// 推荐
// ============================================================
const ANIME_TAGS = ["日常", "原创", "校园", "搞笑", "奇幻", "百合", "恋爱", "悬疑", "热血", "后宫", "机战", "轻改", "偶像", "治愈", "异世界"];

function coverCard(bangumi) {
  return el("button", { class: "cover-card sl", type: "button", onclick: () => openDetail(bangumi) },
    image(coverOf(bangumi), "cover"),
    el("span", { class: "cover-title clamp-2" }, titleOf(bangumi)));
}

function renderPopular(page) {
  let tag = "";
  let items = [];
  let loading = false;
  let exhausted = false;
  let generation = 0;

  const title = el("button", { class: "popular-title sl w700", type: "button", onclick: openTags },
    el("span", { class: "label" }, "热门番组"), iconNode("expand_more"));
  const loadBar = el("div", { class: "load-bar" });
  const bar = el("header", { class: "app-bar is-tab popular-bar" }, title,
    el("div", { class: "app-bar-actions" },
      iconBtn("search", { label: "搜索", cls: "portrait-only", onclick: () => go("/search") }),
      iconBtn("history", { label: "历史记录", onclick: () => go("/history") })),
    loadBar);
  const grid = el("div", { class: "cover-grid" });
  const status = el("div", {});
  page.append(bar, grid, status,
    el("button", { class: "fab sl", type: "button", "aria-label": "回到顶部", title: "回到顶部", onclick: () => window.scrollTo({ top: 0, behavior: "smooth" }) }, iconNode("arrow_upward")));
  page.on(window, "scroll", () => bar.style.setProperty("--t", Math.min(1, window.scrollY / 48)), { passive: true });
  page.onScrollEnd(200, () => load(false));

  function openTags() {
    openMenu(title, ["", ...ANIME_TAGS].map((name) => ({
      label: name || "热门番组", selected: name === tag,
      onclick: () => {
        if (name === tag) return;
        tag = name;
        setLabel(title, name || "热门番组");
        window.scrollTo({ top: 0, behavior: "smooth" });
        load(true);
      },
    })), { tall: true });
  }
  async function load(reset) {
    if (reset) {
      generation++;
      items = [];
      exhausted = loading = false;
      grid.replaceChildren();
      status.replaceChildren();
    }
    if (loading || exhausted) return;
    const current = generation;
    loading = true;
    loadBar.classList.add("is-active");
    let fresh = [];
    try {
      const data = await fetchJson("/api/popular?limit=24&offset=" + items.length + "&tag=" + encodeURIComponent(tag));
      if (current !== generation) return;
      const seen = new Set(items.map((it) => it.id));
      fresh = data.items.filter((it) => !seen.has(it.id));
      // 官方接口的标签模式每次随机取一段，空页不代表到底
      exhausted = !tag && !data.items.length;
      items.push(...fresh);
      grid.append(...fresh.map(coverCard));
    } catch (_) { /* 已有内容时保留，滚动到底会再次尝试 */ }
    if (current !== generation) return;
    loading = false;
    loadBar.classList.remove("is-active");
    if (!items.length) status.replaceChildren(mirrorErrorState(() => load(true)));
    // 首屏没填满就不会触发滚动，主动续拉
    if (fresh.length && page.attached && document.documentElement.scrollHeight <= window.innerHeight + 200) load(false);
  }
  load(true);
}

// ============================================================
// 时间表
// ============================================================
const SEASONS = ["冬季", "春季", "夏季", "秋季"];
const WEEKDAYS = "一二三四五六日";
const TIMELINE_SORTS = [
  { value: 3, label: "热度优先", compare: (a, b) => (b.votes || 0) - (a.votes || 0) },
  { value: 2, label: "评分优先", compare: (a, b) => (b.ratingScore || 0) - (a.ratingScore || 0) },
  { value: 1, label: "默认顺序", compare: (a, b) => a.id - b.id },
];
const TIMELINE_FILTERS = [
  { key: "timelineFilterWatched", label: "隐藏看过的番剧", hides: (type) => type === 4 },
  { key: "timelineFilterAbandoned", label: "隐藏抛弃的番剧", hides: (type) => type === 5 },
  { key: "timelineFilterWatching", label: "只看正在追的番剧", hides: (type) => type !== 1 },
];
const weekdayIndex = (date) => (date.getDay() + 6) % 7;
const seasonOf = (date) => ({ year: date.getFullYear(), quarter: Math.floor(date.getMonth() / 3) });
const sameSeason = (a, b) => a.year === b.year && a.quarter === b.quarter;

function renderTimeline(page) {
  const today = new Date();
  let season = seasonOf(today);
  let days = null;   // null 表示加载中
  let failed = false;
  let day = weekdayIndex(today);
  let types = new Map();
  let generation = 0;

  const seasonText = () => season.year + "年" + SEASONS[season.quarter];
  const sort = () => TIMELINE_SORTS.find((s) => s.value === pref("timelineSortType", 3)) || TIMELINE_SORTS[0];
  const activeFilters = () => TIMELINE_FILTERS.filter((f) => pref(f.key, 0));

  const narrowTitle = el("button", { class: "season-title sl t-headline-small w700", type: "button", title: "切换放送季度", onclick: openSeasons },
    el("span", { class: "label clamp-1" }), iconNode("expand_more"));
  const wideTitle = el("button", { class: "season-title sl t-title-large w500", type: "button", title: "切换放送季度", onclick: openSeasons },
    el("span", { class: "label" }), el("span", { class: "season-arrow" }, iconNode("expand_more")));
  const months = el("div", { class: "season-months c-variant" });
  const badge = el("span", { class: "badge t-label-small" });
  const options = button(" ", { icon: "tune", cls: "timeline-options", title: "排序与筛选", onclick: openOptions });
  options.querySelector(".icon").append(badge);
  const bar = appBar({ tab: true, title: [narrowTitle, el("span", { class: "wide-title" }, "时间表")], actions: options, cls: "timeline-bar" });
  const head = el("div", { class: "timeline-head timeline-inset" }, wideTitle, months);
  const week = slidingTabs([...WEEKDAYS].map(() => [el("span", {}), el("span", { class: "week-count t-label-small" })]), showDay, "week-tabs t-label-large");
  const weekBar = el("div", { class: "week-bar timeline-inset" }, week);
  const body = el("div", { class: "timeline-body timeline-inset" });
  page.append(bar, head, weekBar, body);

  const scroll = tabScroll(() => head.offsetHeight);
  page.on(window, "scroll", () => weekBar.classList.toggle("is-docked", window.scrollY > 0 && window.scrollY >= head.offsetHeight), { passive: true });
  onSwipe(body, (step) => { if (days && days[day + step]) showDay(day + step); });

  const visible = (list) => {
    const filters = activeFilters();
    return list.filter((it) => !filters.some((f) => f.hides(types.get(it.id) || 0)));
  };
  function showDay(next) {
    const forward = next > day;
    scroll.change(day, next, () => { day = next; renderBody(); });
    slideIn(body, forward);
    week.select(day);
  }
  function renderHead() {
    const start = season.quarter * 3 + 1;
    const current = sameSeason(season, seasonOf(new Date()));
    setLabel(narrowTitle, seasonText());
    setLabel(wideTitle, seasonText());
    months.textContent = days || failed ? start + " — " + (start + 2) + " 月 · 每周放送" : "正在加载放送时间表…";
    setLabel(options, sort().label);
    badge.textContent = activeFilters().length || "";
    week.tabs.forEach((tab, i) => {
      const [label, count] = tab.children;
      label.textContent = current && i === weekdayIndex(new Date()) ? "今天" : "周" + WEEKDAYS[i];
      count.textContent = days ? visible(days[i]).length : "—";
    });
    week.select(day);
  }
  function renderBody() {
    if (failed) { body.replaceChildren(mirrorErrorState(load)); return; }
    if (!days) { body.replaceChildren(el("div", { class: "fill" }, loader(48))); return; }
    const list = visible(days[day]).sort(sort().compare);
    if (list.length) { body.replaceChildren(el("div", { class: "timeline-grid" }, list.map((it) => timelineCard(it, types.get(it.id) === 1)))); return; }
    const filtered = days[day].length > 0;
    body.replaceChildren(emptyState({
      icon: filtered ? "filter_alt_off" : "event_available",
      title: filtered ? "没有符合筛选的番剧" : "这一天暂无放送",
      actions: filtered && [button("清除筛选", { onclick: () => { TIMELINE_FILTERS.forEach((f) => setPref(f.key, false)); render(); } })],
    }));
  }
  function render() { renderHead(); renderBody(); }

  async function load() {
    const current = ++generation;
    days = null;
    failed = false;
    render();
    const query = sameSeason(season, seasonOf(new Date())) ? "" : "?season=" + season.year + "-" + (season.quarter + 1);
    const [timeline, collected] = await Promise.all([
      fetchJson("/api/timeline" + query).catch(() => null),
      fetchCollectTypes().catch(() => types),
    ]);
    if (current !== generation) return;
    types = collected;
    failed = !timeline || timeline.days.every((d) => !d.length);
    days = failed ? null : timeline.days;
    render();
  }

  function openSeasons() {
    const now = seasonOf(new Date());
    openSheet({ title: "放送季度", desc: "正在查看 " + seasonText(), height: "86%" }, (sheet, close) => {
      sheet.append(...Array.from({ length: 20 }, (_, i) => now.year - i).map((year) => section({
        title: String(year),
        body: el("div", { class: "season-grid" }, SEASONS.map((name, quarter) => el("button", {
          class: classes("season-btn sl t-label-large", sameSeason(season, { year, quarter }) && "is-selected"), type: "button",
          disabled: year === now.year && quarter > now.quarter,
          onclick: () => {
            close();
            season = { year, quarter };
            scroll.reset();
            window.scrollTo(0, 0);
            load();
          },
        }, name))),
      })));
    });
  }
  function openOptions() {
    openSheet({ title: "排序与筛选", height: "80%" }, (sheet) => {
      const chips = el("div", { class: "chips" });
      const renderChips = () => chips.replaceChildren(...TIMELINE_SORTS.map((s) => chip(s.label, {
        selected: s === sort(), onclick: () => { setPref("timelineSortType", s.value); renderChips(); render(); },
      })));
      renderChips();
      sheet.append(
        section({ title: "排序", body: chips }),
        section({ title: "显示范围", rows: TIMELINE_FILTERS.map((f) => switchTile({
          title: f.label, checked: !!pref(f.key, 0), onChange: (on) => { setPref(f.key, on); render(); },
        })) }));
    });
  }

  page.onShow = async () => {
    try { types = await fetchCollectTypes(); } catch (_) { return; }
    if (days) render();
  };
  load();
}

function timelineCard(bangumi, watching) {
  const title = titleOf(bangumi);
  const episodes = /^\s*([1-9]\d*)\s*[话話集](?=\s*(?:[/／]|$))/.exec(bangumi.info || "");
  const tags = (bangumi.metaTags || []).length ? bangumi.metaTags : (bangumi.tags || []).map((t) => t.name);
  const meta = [...(episodes ? [episodes[1] + " 话"] : []), ...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, 3).join(" · ");
  const showRating = pref("showRating", true);
  return el("button", { class: "timeline-card sl", type: "button", onclick: () => openDetail(bangumi) },
    image(coverOf(bangumi), "timeline-cover"),
    el("span", { class: "timeline-info" },
      el("span", { class: "t-title-medium w700 clamp-2" }, title),
      el("span", { class: "timeline-meta t-body-small c-variant clamp-1" }, meta || (bangumi.name !== title ? bangumi.name : "")),
      el("span", { class: "timeline-foot" },
        showRating && ratingBadge(bangumi.ratingScore),
        watching && el("span", { class: "timeline-mark c-primary", title: "正在追" }, iconNode("bookmark", 20)))));
}
function ratingBadge(score) {
  if (!score) return el("span", { class: "t-label-medium c-variant" }, "暂无评分");
  return el("span", { class: "rating-badge bg-secondary t-label-medium" }, iconNode("star", 16), score.toFixed(1));
}

// ============================================================
// 追番
// ============================================================
// value 为收藏类型，0 表示全部
const COLLECT_TABS = [
  { value: 0, label: "全部", empty: "还没有收藏的番剧" },
  { value: 1, label: "在看", empty: "还没有在追的番剧" },
  { value: 2, label: "想看", empty: "还没有想看的番剧" },
  { value: 4, label: "看过", empty: "还没有看过的番剧" },
  { value: 3, label: "搁置", empty: "没有搁置的番剧" },
  { value: 5, label: "抛弃", empty: "没有弃追的番剧" },
];
const COLLECT_SORTS = [
  { label: "最近变更", compare: () => 0 },
  { label: "番剧名称", compare: (a, b) => titleOf(a.bangumi).localeCompare(titleOf(b.bangumi), "zh") },
  { label: "平均分最高", compare: (a, b) => (b.bangumi.ratingScore || 0) - (a.bangumi.ratingScore || 0) },
  { label: "开播时间", compare: (a, b) => (b.bangumi.airDate || "").localeCompare(a.bangumi.airDate || "") },
];

function renderCollect(page) {
  let entries = null;
  let tab = 1;
  let sort = COLLECT_SORTS[0];
  let layout = pref("collectLayout", "list");
  let query = "";

  const tabs = slidingTabs(COLLECT_TABS.map((t) => t.label), showTab, "pill-tabs t-title-small");
  const counts = [0, 1].map(() => el("span", { class: "collect-count t-label-large c-variant" }));
  const search = searchField({ label: "搜索收藏", cls: "collect-search", onInput: (value) => { query = value; scroll.reset(); render(); } });
  const sortBtn = button(sort.label, { variant: "text", icon: "sort", cls: "collect-sort", title: "排序", onclick: () => openMenu(sortBtn, COLLECT_SORTS.map((s) => ({
    label: s.label, selected: s === sort, onclick: () => { sort = s; setLabel(sortBtn, s.label); scroll.reset(); window.scrollTo(0, 0); render(); },
  }))) });
  const searchBtn = iconBtn("search", { label: "搜索收藏", cls: "collect-search-toggle", onclick: () => toggleSearch(!head.classList.contains("is-searching")) });
  const layoutSwitch = connectedGroup(
    [{ value: "grid", icon: "grid_view", tooltip: "卡片布局" }, { value: "list", icon: "view_list", tooltip: "列表布局" }],
    layout, (value) => { layout = value; scroll.reset(); window.scrollTo(0, 0); render(); }, { shrink: true });
  const head = el("div", { class: "collect-head" },
    el("div", { class: "collect-row" }, tabs, counts[0]),
    el("div", { class: "collect-row collect-tools" }, counts[1], search, sortBtn, searchBtn, layoutSwitch));
  const body = el("div", { class: "collect-body" });
  page.append(appBar({ tab: true, title: "追番" }), el("div", { class: "collect-page" }, head, body));

  const scroll = tabScroll(() => head.offsetHeight);
  tabs.select(tab);
  onSwipe(body, (step) => { if (COLLECT_TABS[tab + step]) showTab(tab + step); });
  page.on(document, "keydown", (ev) => {
    if (document.querySelector(".scrim, .menu")) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "f") { ev.preventDefault(); toggleSearch(true); }
    if (ev.key === "Escape") toggleSearch(false);
  });

  function showTab(next) {
    const forward = next > tab;
    scroll.change(tab, next, () => { tab = next; render(); });
    slideIn(body, forward);
    tabs.select(tab);
  }
  function toggleSearch(open) {
    head.classList.toggle("is-searching", open);
    setIcon(searchBtn, open ? "search_off" : "search");
    setHint(searchBtn, open ? "收起搜索" : "搜索收藏");
    if (open) { window.scrollTo(0, 0); search.input.focus(); return; }
    search.input.blur();
    search.clear();
  }
  const matches = () => {
    const terms = query.toLowerCase().split(/\s+/);
    return entries.filter(({ bangumi }) => {
      const names = [bangumi.nameCn, bangumi.name, ...(bangumi.alias || [])].join("\n").toLowerCase();
      return terms.every((term) => names.includes(term));
    });
  };
  async function setType(entry, type) {
    try { await putCollect(entry.bangumiId, type); } catch (_) { toast("修改收藏状态失败，请稍后重试"); return; }
    entries = entries.filter((e) => e !== entry);
    if (type) entries.unshift({ ...entry, type, time: Date.now() });
    render();
  }
  function render() {
    if (!entries) return;
    const { value, empty } = COLLECT_TABS[tab];
    const matched = matches();
    const list = matched.filter((e) => !value || e.type === value).sort(sort.compare);
    counts.forEach((node) => { node.textContent = list.length + " 部"; });
    if (!list.length) {
      const title = query ? (matched.length ? "当前分类没有匹配的番剧" : "没有找到匹配的番剧") : matched.length ? empty : COLLECT_TABS[0].empty;
      body.replaceChildren(emptyState({ icon: query ? "search_off" : "video_library", title }));
      return;
    }
    const build = layout === "grid" ? collectPoster : collectRow;
    body.replaceChildren(el("div", { class: layout === "grid" ? "collect-grid" : "collect-list" }, list.map((entry) => build(entry, setType, !value))));
  }
  async function load() {
    try {
      entries = (await fetchJson("/api/collect/list")).items || [];
    } catch (e) {
      if (!entries) body.replaceChildren(errorState({ message: e.message, onRetry: load }));
      return;
    }
    render();
  }
  page.onShow = load;
  body.append(loadingNode());
  load();
}

function collectRating(bangumi) {
  return pref("showRating", true) && bangumi.ratingScore > 0 ? "平均分 " + bangumi.ratingScore.toFixed(1) + "\u00a0分" : "";
}
function openCollectEntryMenu(anchor, entry, setType, radius) {
  openMenu(anchor, [
    ...COLLECT_TYPES.slice(1).map((t, i) => ({ label: t.label, selected: entry.type === i + 1, disabled: entry.type === i + 1, onclick: () => setType(entry, i + 1) })),
    "divider",
    { label: "取消收藏", danger: true, onclick: () => setType(entry, 0) },
  ], { radius, align: "end" });
}
function collectRow(entry, setType) {
  const { bangumi } = entry;
  const year = yearOf(bangumi.airDate);
  const status = button(COLLECT_TYPES[entry.type].label, {
    plain: true, trailingIcon: "expand_more", cls: "collect-status", title: "调整观看状态", onclick: () => openCollectEntryMenu(status, entry, setType, 16),
  });
  return el("div", { class: "collect-item has-hit tonal-card" },
    hitArea(titleOf(bangumi), () => openDetail(bangumi)),
    image(coverOf(bangumi), "collect-cover"),
    el("div", { class: "collect-info" },
      el("div", { class: "collect-text" },
        el("div", { class: "collect-title t-title-medium w700 clamp-2" }, titleOf(bangumi)),
        el("div", { class: "t-body-small c-variant" }, [year && year + " 年", collectRating(bangumi)].filter(Boolean).join("  ·  "))),
      status));
}
function collectPoster(entry, setType, showStatus) {
  const { bangumi } = entry;
  const more = iconBtn("more_horiz", { label: "管理《" + titleOf(bangumi) + "》", size: 48, onclick: () => openCollectEntryMenu(more, entry, setType, 20) });
  return el("div", { class: "collect-poster has-hit" },
    hitArea(titleOf(bangumi), () => openDetail(bangumi)),
    image(coverOf(bangumi), "cover"),
    el("div", { class: "poster-foot" },
      el("div", { class: "poster-title clamp-2" }, titleOf(bangumi)),
      el("div", { class: "poster-detail c-variant" },
        el("span", {}, collectRating(bangumi)),
        showStatus && el("span", { class: "poster-status" }, COLLECT_TYPES[entry.type].label)),
      more));
}

// ============================================================
// 我的
// ============================================================
// 同一集在多个来源看过只算一次，日期取最近一次；week 最后一项为今天
function watchStats(histories) {
  const shows = new Set();
  const episodes = new Map();
  for (const h of histories) {
    for (const p of Object.values(h.progresses || {})) {
      // 旧数据没有逐集时间，按条目时间算在最后看的那一集上
      const at = p.updatedAtMs || (p.episode === h.lastWatchEpisode ? h.lastWatchTime : 0);
      const key = h.bangumiId + ":" + p.episode;
      shows.add(h.bangumiId);
      episodes.set(key, Math.max(episodes.get(key) || 0, at));
    }
  }
  const week = new Array(7).fill(0);
  for (const at of episodes.values()) {
    const ago = daysAgo(new Date(at));
    if (ago >= 0 && ago < 7) week[6 - ago]++;
  }
  return { shows: shows.size, episodes: episodes.size, week };
}

function renderMy(page) {
  const portrait = matchMedia("(orientation: portrait)");
  const title = el("span", {});
  const body = el("div", {});
  let stats = watchStats([]);
  let ruleCount = 0;
  let mirror = false;
  page.append(appBar({ tab: true, title, cls: "my-bar", actions: button("设置", { variant: "surface", icon: "tune", cls: "my-settings", title: "全部设置", onclick: () => go("/settings") }) }), body);

  function render() {
    title.textContent = portrait.matches ? "近 7 天观看" : "我的";
    body.replaceChildren(portrait.matches ? myCompactView(stats, ruleCount, mirror) : mySpaceView(stats));
  }
  async function refresh() {
    const [history, plugins, settings] = await Promise.all([
      fetchJson("/api/history/list?device=" + getDeviceId()).catch(() => null),
      fetchJson("/api/plugins").catch(() => null),
      fetchJson("/api/settings").catch(() => null),
    ]);
    if (history) stats = watchStats(history.items || []);
    if (plugins) ruleCount = plugins.length;
    if (settings) mirror = settings.enableBangumiProxy;
    render();
  }
  page.on(portrait, "change", render);
  page.onShow = refresh;
  render();
  refresh();
}

function myCompactView(stats, ruleCount, mirror) {
  const most = Math.max(1, ...stats.week);
  const today = weekdayIndex(new Date());
  const tile = (title, caption, icon, tone, path) => el("button", { class: "my-tile sl bg-" + tone, type: "button", onclick: () => go(path) },
    iconNode(icon, 28),
    el("span", { class: "tile-body" }, el("span", { class: "my-tile-title t-title-medium w700 clamp-1" }, title), caption && el("span", { class: "my-tile-title t-body-medium clamp-1" }, caption)));
  return el("div", { class: "my-compact" },
    el("div", { class: "week-chart" },
      el("div", { class: "week-total" }, el("b", {}, String(stats.week.reduce((a, b) => a + b))), el("span", { class: "t-title-large" }, "集")),
      el("div", { class: "week-bars" }, stats.week.map((count, i) => el("div", { class: classes("week-day", i === 6 && "is-today") },
        el("div", { class: "week-track" }, count > 0 && el("div", { class: "week-fill t-title-medium w700", style: "--ratio:" + count / most }, el("span", {}, String(count)))),
        el("span", { class: "t-label-large" }, i === 6 ? "今天" : "周" + WEEKDAYS[(today + 1 + i) % 7]))))),
    el("div", { class: "my-tiles" },
      tile("历史记录", stats.shows + " 部番剧 · " + stats.episodes + " 集", "history", "filled", "/history"),
      tile("规则", ruleCount + " 条", "extension", "secondary", "/settings/rules"),
      tile("网络", mirror ? "镜像" : "直连", "language", "secondary", "/settings/network"),
      tile("外观", null, "palette", "high", "/settings/appearance"),
      tile("播放", null, "play_circle", "high", "/settings/playback")));
}

function mySpaceView(stats) {
  const count = (value, label) => el("div", { class: "stat" },
    el("div", { class: "stat-value t-display-small" }, String(value)), el("div", { class: "t-label-medium c-variant" }, label));
  const tool = (title, caption, icon, tone, path) => el("button", { class: "bento-tile tool-tile sl bg-" + tone, type: "button", onclick: () => go(path) },
    el("span", { class: "tool-head" }, iconNode(icon, 32), iconNode("arrow_forward", 20)),
    el("span", { class: "tool-title t-title-medium w700" }, title),
    el("span", { class: "tool-caption t-body-small" }, caption));
  const preference = (label, icon, path) => el("button", { class: "bento-tile pref-btn sl bg-secondary t-label-large w700", type: "button", onclick: () => go(path) }, iconNode(icon, 32), label);
  return el("div", { class: "my-space" },
    el("div", { class: "bento-pair my-intro" },
      el("div", { class: "my-heading" },
        el("div", { class: "t-display-small" }, "个人中心"),
        shapeBadge("sunny", 64, iconNode("sentiment", 28), "bg-tertiary")),
      el("div", { class: "stats-panel bg-high" },
        el("div", { class: "t-label-medium c-variant" }, "观看统计"),
        el("div", { class: "stats-row" }, count(stats.shows, "看过番剧"), el("span", { class: "c-primary" }, iconNode("auto_awesome", 20)), count(stats.episodes, "观看集数")))),
    el("div", { class: "bento-pair" },
      el("button", { class: "bento-tile rules-tile sl bg-filled", type: "button", onclick: () => go("/settings/rules") },
        el("span", { class: "tile-body" },
          el("span", { class: "tile-title t-headline-small w700" }, "规则设置"),
          el("span", { class: "tile-title t-body-medium" }, "管理番剧来源"),
          el("span", { class: "arrow-cue" }, iconNode("arrow_forward"))),
        shapeBadge("clover4", 80, iconNode("extension", 36), "bg-primary")),
      el("div", { class: "bento-pair" },
        tool("历史记录", stats.shows ? "查看观看记录" : "暂无观看记录", "history", "secondary", "/history"),
        tool("规则仓库", "安装与更新规则", "storefront", "tertiary", "/settings/rules/shop"))),
    el("div", { class: "bento-pair" },
      el("div", { class: "pref-panel" },
        el("div", { class: "t-title-medium w700" }, "偏好设置"),
        el("div", { class: "pref-row" },
          preference("外观", "palette", "/settings/appearance"),
          preference("播放", "play_circle", "/settings/playback"),
          preference("弹幕", "subtitles", "/settings/danmaku"))),
      el("div", { class: "bento-pair" },
        tool("网络设置", "访问加速与代理", "language", "container", "/settings/network"),
        tool("界面设置", "启动页面与展示信息", "pages", "container", "/settings/interface"))),
    el("button", { class: "bento-tile about-btn sl t-label-large", type: "button", onclick: () => go("/settings/about") }, iconNode("info_outline", 20), "关于 Kazumi"));
}

// ============================================================
// 搜索
// ============================================================
// year / quarter：0 表示不限 / 全年；range 为自定义日期（含首尾）；score、rank：0 表示不限
const EMPTY_FILTER = { keyword: "", tags: [], sort: "heat", year: 0, quarter: 0, range: null, weekdays: [], score: 0, rank: 0 };
const SEARCH_SORTS = { heat: "热度", rank: "排名", score: "评分", match: "匹配" };
const SEARCH_PAGE_SIZE = 20;
const SEARCH_HISTORY_LIMIT = 10;
const FACETS = [
  {
    label: "题材", controls: genreControls, labels: (f) => f.tags,
    cleared: { tags: [] },
  },
  {
    label: "放送时间", controls: airingControls,
    labels: (f) => [periodLabel(f), f.weekdays.length && "周" + f.weekdays.map((d) => WEEKDAYS[d - 1]).join("、")].filter(Boolean),
    cleared: { year: 0, quarter: 0, range: null, weekdays: [] },
  },
  {
    label: "评分", controls: ratingControls,
    labels: (f) => [f.score && f.score + " 分以上", f.rank && "前 " + f.rank + " 名"].filter(Boolean),
    cleared: { score: 0, rank: 0 },
  },
  {
    label: "收藏", controls: libraryControls,
    labels: () => [pref("searchHideWatched", 0) && "隐藏看过的", pref("searchHideAbandoned", 0) && "隐藏抛弃的"].filter(Boolean),
    cleared: {}, clear() { setPref("searchHideWatched", false); setPref("searchHideAbandoned", false); },
  },
];
const LIBRARY_FACET = FACETS[3];

function periodLabel(f) {
  if (f.range) return f.range[0] + " 至 " + f.range[1];
  if (!f.year) return "";
  return f.quarter ? f.year + " " + SEASONS[f.quarter - 1] : f.year + " 年";
}
// 接口的结束日期不含当天；季度向前多取一个月，覆盖提前开播的番剧
function periodRange(f) {
  const dates = (y, m, d) => isoDate(new Date(y, m, d));
  if (f.range) {
    const [y, m, d] = f.range[1].split("-").map(Number);
    return f.range[0] + ".." + dates(y, m - 1, d + 1);
  }
  const start = (f.quarter - 1) * 3;
  return f.quarter ? dates(f.year, start - 1, 1) + ".." + dates(f.year, start + 2, 1) : f.year + "-01-01.." + (f.year + 1) + "-01-01";
}
function searchUrl(f, offset) {
  const q = new URLSearchParams({ keyword: f.keyword, sort: f.sort, offset });
  f.tags.forEach((tag) => q.append("tag", tag));
  if (f.year || f.range) q.set("airDate", periodRange(f));
  if (f.rank) q.set("rank", "1.." + f.rank);
  if (f.score) q.set("score", f.score + "..");
  if (f.weekdays.length) q.set("weekday", f.weekdays.join(","));
  return "/api/bangumi/search?" + q;
}
const filterLabels = (f) => FACETS.slice(0, 3).flatMap((facet) => facet.labels(f));
const isBlankFilter = (f) => !f.keyword && !filterLabels(f).length;

function loadSearchHistory() {
  // 旧版本只保存关键词字符串
  return pref("searchHistory", []).map((it) => ({ ...EMPTY_FILTER, ...(typeof it === "string" ? { keyword: it } : it) }));
}
const sameFilter = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function renderSearch(page, params) {
  let filter = { ...EMPTY_FILTER, keyword: params.keyword || "", tags: params.tag ? [params.tag] : [] };
  let submitted = null;    // 已提交的条件；null 表示尚未搜索，展示历史
  let recorded = null;     // 本次搜索写入历史的条目，继续调整条件时原位替换
  let items = [];
  let offset = 0;
  let hasMore = false;
  let loading = false;
  let failed = false;
  let generation = 0;
  let refineTimer = null;
  let types = new Map();

  const input = el("input", { type: "search", placeholder: "搜索番剧", enterkeyhint: "search", autocomplete: "off", autocorrect: "off", spellcheck: "false" });
  const clearBtn = iconBtn("close", { label: "清空搜索", onclick: () => { reset(); input.focus(); } });
  const field = el("div", { class: "search-box search-lead" }, iconBtn("arrow_back", { label: "返回", onclick: goBack }), input, clearBtn);
  const chips = el("div", { class: "facet-chips" });
  const paneHead = el("div", { class: "filter-pane-head" });
  const paneBody = el("div", { class: "filter-pane-body" });
  const body = el("div", { class: "search-body" });
  page.append(el("div", { class: "search-page" },
    el("div", { class: "search-main" }, el("header", { class: "search-header app-bar" }, field, chips), body),
    el("aside", { class: "filter-pane" }, paneHead, paneBody)));

  input.value = filter.keyword;
  input.addEventListener("input", syncClear);
  input.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || ev.isComposing) return;
    input.blur();
    search({ ...filter, keyword: input.value.trim() });
  });
  page.onScrollEnd(360, () => load(false));

  function syncClear() { clearBtn.hidden = !input.value && !submitted; }
  function reset() {
    clearTimeout(refineTimer);
    generation++;
    filter = { ...EMPTY_FILTER };
    submitted = recorded = null;
    items = [];
    loading = false;
    input.value = "";
    window.scrollTo(0, 0);
    render();
  }
  // 面板内连续调整条件：稍等再检索，并替换本次搜索的历史条目
  function edit(patch) {
    const next = { ...filter, ...patch };
    const changed = !sameFilter(next, filter);
    filter = next;
    if (!changed) { render(); return; }   // 仅调整了收藏显示范围
    renderFacets();
    clearTimeout(refineTimer);
    refineTimer = setTimeout(applyFilter, 300);
  }
  function applyFilter() { search({ ...filter, keyword: input.value.trim() }, true); }
  function clearFacets(facets) {
    facets.forEach((facet) => facet.clear && facet.clear());
    edit(Object.assign({}, ...facets.map((facet) => facet.cleared)));
  }
  function search(next, refine) {
    clearTimeout(refineTimer);
    if (isBlankFilter(next)) { reset(); return; }
    filter = submitted = next;
    input.value = next.keyword;
    remember(refine);
    window.scrollTo(0, 0);
    load(true);
  }
  function remember(refine) {
    const list = loadSearchHistory().filter((it) => !sameFilter(it, submitted) && !(refine && recorded && sameFilter(it, recorded)));
    recorded = submitted;
    setPref("searchHistory", [submitted, ...list].slice(0, SEARCH_HISTORY_LIMIT));
  }
  async function load(fresh) {
    if (fresh) {
      generation++;
      items = [];
      offset = 0;
      hasMore = true;
      failed = false;
    } else if (loading || !hasMore) return;
    const current = generation;
    loading = true;
    render();
    try {
      // 去重后没有新条目时继续向后翻，最多连翻 3 页
      for (let round = 0, added = 0; round < 3 && hasMore && !added; round++) {
        const data = await fetchJson(searchUrl(submitted, offset));
        if (current !== generation) return;
        const seen = new Set(items.map((it) => it.id));
        const next = data.items.filter((it) => !seen.has(it.id) && seen.add(it.id));
        offset += data.rawCount;
        hasMore = data.rawCount === SEARCH_PAGE_SIZE;
        added = next.length;
        items.push(...next);
      }
    } catch (_) {
      if (current !== generation) return;
      failed = !items.length;
    }
    loading = false;
    render();
  }

  function renderFacets() {
    const active = FACETS.filter((facet) => facet.labels(filter).length);
    const clear = (facets) => button("清除", { variant: "text", onclick: () => clearFacets(facets) });
    chips.replaceChildren(...FACETS.map((facet) => {
      const labels = facet.labels(filter);
      const text = labels.length > 1 ? labels[0] + " +" + (labels.length - 1) : labels[0] || facet.label;
      return chip(text, { selected: labels.length > 0, noCheck: true, trailingIcon: "arrow_drop_down", onclick: () => openFacet(facet) });
    }));
    if (active.length) chips.append(clear(FACETS));
    paneHead.replaceChildren(el("div", { class: "t-title-large" }, "筛选"));
    if (active.length) paneHead.append(clear(FACETS));
    // 重建控件时保留「其他标签」输入框的焦点
    const typing = paneBody.contains(document.activeElement) && document.activeElement.type === "text";
    paneBody.replaceChildren(...FACETS.map((facet) => el("section", {}, sectionHeader(facet.label), facet.controls(filter, edit))));
    if (typing) paneBody.querySelector("input[type=text]").focus();
  }
  function openFacet(facet) {
    const before = filter;
    openSheet({
      title: facet.label,
      onClose: () => { if (sameFilter(filter, before)) render(); else applyFilter(); },
    }, (sheet, close, ctl) => {
      const update = (patch) => {
        filter = { ...filter, ...patch };
        const typing = document.activeElement && sheet.contains(document.activeElement) && document.activeElement.type === "text";
        sheet.replaceChildren(facet.controls(filter, update));
        if (typing) sheet.querySelector("input[type=text]").focus();
        ctl.trailing.replaceChildren(...(facet.labels(filter).length ? [button("清除", { variant: "text", onclick: () => { if (facet.clear) facet.clear(); update(facet.cleared); } })] : []));
      };
      update({});
    });
  }

  function render() {
    syncClear();
    renderFacets();
    body.replaceChildren(...(submitted ? resultNodes() : historyNodes()));
  }
  function historyNodes() {
    const list = loadSearchHistory();
    if (!list.length) return [emptyState({ icon: "history", title: "还没有搜索记录" })];
    const clearAll = async () => {
      if (!await confirmDialog({ icon: "delete_sweep", title: "清空搜索记录？", confirmLabel: "清空" })) return;
      setPref("searchHistory", []);
      render();
    };
    return [el("div", { class: "search-lead" },
      el("div", { class: "list-head" }, el("div", { class: "section-title t-title-small" }, "最近搜索"), button("清空", { variant: "text", onclick: clearAll })),
      splitList(list.map((it) => {
        const labels = [...filterLabels(it), it.sort !== "heat" && "按" + SEARCH_SORTS[it.sort] + "排序"].filter(Boolean).join(" · ");
        return splitRow([
          hitArea("搜索 " + (it.keyword || labels), () => search(it)),
          iconNode("history"),
          el("span", { class: "tile-body" },
            el("span", { class: "tile-title t-body-large clamp-1" }, it.keyword || labels),
            it.keyword && labels && el("span", { class: "tile-desc t-body-medium c-variant clamp-1" }, labels)),
          iconBtn("close", { label: "删除这条搜索记录", onclick: () => { setPref("searchHistory", loadSearchHistory().filter((x) => !sameFilter(x, it))); render(); } }),
        ], { cls: "tile has-hit history-row" });
      })))];
  }
  function resultNodes() {
    const hides = (it) => (types.get(it.id) === 4 && pref("searchHideWatched", 0)) || (types.get(it.id) === 5 && pref("searchHideAbandoned", 0));
    const shown = items.filter((it) => !hides(it));
    const hidden = items.length - shown.length;
    const sortBtn = button(SEARCH_SORTS[filter.sort], { variant: "text", trailingIcon: "arrow_drop_down", title: "排序方式", onclick: () => openMenu(sortBtn,
      Object.entries(SEARCH_SORTS).map(([sort, label]) => ({ label: "按" + label + "排序", selected: sort === filter.sort, onclick: () => edit({ sort }) })), { align: "end" }) });
    const head = el("div", { class: "list-head" },
      el("div", { class: "section-title t-title-small" }, "搜索结果"),
      el("div", { class: "list-note t-body-small c-variant" }, hidden ? "已隐藏 " + hidden + " 部" : ""), sortBtn);
    if (shown.length) {
      return [head,
        el("div", { class: "search-grid split-list" }, shown.map(searchResult)),
        el("div", { class: "search-more" }, loading ? loader(48) : hasMore && button("加载更多", { variant: "text", onclick: () => load(false) }))];
    }
    if (loading) return [head, el("div", { class: "fill" }, loader(64))];
    if (failed) return [head, mirrorErrorState(() => load(true))];
    if (hidden) return [head, emptyState({ icon: "visibility_off", title: "结果都被隐藏了", actions: [button("显示全部", { onclick: () => { LIBRARY_FACET.clear(); render(); } })] })];
    const narrowed = filter.keyword && filterLabels(filter).length > 0;
    return [head, emptyState({ icon: "search_off", title: "没有找到番剧", actions: narrowed && [button("清除筛选", { onclick: () => edit({ ...EMPTY_FILTER, keyword: filter.keyword, sort: filter.sort }) })] })];
  }

  page.onShow = async () => {
    try { types = await fetchCollectTypes(); } catch (_) { return; }
    render();
  };
  fetchCollectTypes().then((map) => { types = map; if (submitted) render(); }).catch(() => {});
  if (isBlankFilter(filter)) { render(); input.focus(); } else search(filter);
}

function searchResult(bangumi) {
  const title = titleOf(bangumi);
  const [, year, month] = /^(\d{4})-(\d{2})/.exec(bangumi.airDate) || [];
  return splitRow([
    image(coverOf(bangumi), "search-cover"),
    el("span", { class: "search-info" },
      el("span", { class: "search-title t-title-medium w600 clamp-2" }, title),
      bangumi.name && bangumi.name !== title && el("span", { class: "search-name t-body-small c-variant clamp-1" }, bangumi.name),
      el("span", { class: "search-meta" },
        pref("showRating", true) && bangumi.ratingScore > 0 && el("span", { class: "search-score t-label-large" }, iconNode("star", 18), bangumi.ratingScore.toFixed(1)),
        year && el("span", { class: "t-body-medium c-variant" }, year + " 年 " + Number(month) + " 月"))),
  ], { cls: "search-item", onclick: () => openDetail(bangumi) });
}

const toggled = (list, value) => list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
function genreControls(f, onChange) {
  // 检索语法以空格分隔标签
  const add = () => {
    const tag = custom.input.value.replace(/\s+/g, "");
    if (tag && !f.tags.includes(tag)) onChange({ tags: [...f.tags, tag] });
  };
  const custom = textField({ placeholder: "其他标签", onSubmit: add, cls: "is-dense", trailing: iconBtn("add", { label: "添加标签", onclick: add }) });
  return el("div", { class: "facet-controls" },
    el("div", { class: "chips" }, [...new Set([...ANIME_TAGS, ...f.tags])].map((tag) => chip(tag, { selected: f.tags.includes(tag), noCheck: true, onclick: () => onChange({ tags: toggled(f.tags, tag) }) }))),
    custom);
}
function airingControls(f, onChange) {
  const now = new Date().getFullYear();
  const setPeriod = (year, quarter) => onChange({ year, quarter, range: null });
  const yearBtn = el("button", { class: "year-btn sl t-label-large", type: "button", onclick: () => openMenu(yearBtn, [
    { label: "不限年份", selected: !f.year && !f.range, onclick: () => setPeriod(0, 0) },
    ...Array.from({ length: now + 1 - 1979 }, (_, i) => now + 1 - i).map((year) => ({ label: year + " 年", selected: year === f.year, onclick: () => setPeriod(year, f.quarter) })),
  ], { tall: true }) }, el("span", { class: "clamp-1" }, f.year ? f.year + " 年" : periodLabel(f) || "不限年份"), iconNode("arrow_drop_down", 18));
  return el("div", { class: "facet-controls" },
    el("div", { class: "year-row" }, yearBtn, iconBtn("date_range", { label: "自定义日期", cls: "is-highest", onclick: () => pickDateRange(f, onChange) })),
    connectedGroup(["全年", ...SEASONS].map((label, value) => ({ label, value })), f.year ? f.quarter : null, (quarter) => setPeriod(f.year || now, quarter), { cls: "is-highest" }),
    el("div", { class: "chips" }, [...WEEKDAYS].map((name, i) => chip("周" + name, { selected: f.weekdays.includes(i + 1), noCheck: true, onclick: () => onChange({ weekdays: toggled(f.weekdays, i + 1).sort() }) }))));
}
function pickDateRange(f, onChange) {
  openDialog({ icon: "date_range", title: "自定义日期" }, (body, close) => {
    const [from, to] = ["开始日期", "结束日期"].map((label, i) => textField({ label, type: "date", outlined: true, value: f.range ? f.range[i] : "" }));
    const submit = () => {
      const range = [from.input.value, to.input.value];
      const valid = range[0] && range[1] && range[0] <= range[1];
      to.setError(valid ? "" : "请选择有效的日期范围");
      if (!valid) return;
      close();
      onChange({ year: 0, quarter: 0, range });
    };
    body.append(el("div", { class: "dialog-fields" }, from, to));
    return [button("取消", { variant: "text", onclick: close }), button("确定", { variant: "text", onclick: submit })];
  });
}
function ratingControls(f, onChange) {
  return el("div", { class: "facet-controls" },
    connectedGroup([{ value: 0, label: "不限" }, ...[6, 7, 8, 9].map((value) => ({ value, label: value + "+" }))], f.score, (score) => onChange({ score }), { cls: "is-highest" }),
    el("div", {}, sectionHeader("排名"),
      connectedGroup([{ value: 0, label: "不限" }, ...[100, 500, 1000].map((value) => ({ value, label: "前 " + value }))], f.rank, (rank) => onChange({ rank }), { cls: "is-highest" })));
}
function libraryControls(f, onChange) {
  return el("div", {}, [["searchHideWatched", "隐藏看过的"], ["searchHideAbandoned", "隐藏抛弃的"]].map(([key, title]) => switchTile({
    title, checked: !!pref(key, 0), onChange: (on) => { setPref(key, on); onChange({}); },
  })));
}

// ============================================================
// 历史记录
// ============================================================
function historyEpisode(h) { return h.lastWatchEpisodeName || "第 " + h.lastWatchEpisode + " 话"; }
function lastProgress(h) { return (h.progresses || {})[h.lastWatchEpisode] || {}; }

// 直达上次看到的集；导入的旧记录可能没有播放地址，改去详情页重新选择来源
function resumeHistory(h) {
  if (!h.lastSrc) { openDetail(h.bangumi); return; }
  go("/play", {
    plugin: h.pluginName, src: h.src, bid: h.bangumiId, title: titleOf(h.bangumi),
    road: lastProgress(h).road || 0, episode: h.lastWatchEpisode, episodeUrl: h.lastSrc, name: historyEpisode(h),
  });
}

function renderHistory(page) {
  let items = null;
  let editing = false;
  let query = "";
  let types = new Map();

  const actions = el("div", { class: "app-bar-actions" });
  const search = searchField({ placeholder: "搜索番剧、别名或来源", cls: "history-search", onInput: (value) => { query = value; render(); } });
  const count = el("div", { class: "history-count t-body-medium c-variant" });
  const body = el("div", {});
  const content = el("div", { class: "history-page" }, search, count, body);
  page.append(el("header", { class: "app-bar has-leading" }, iconBtn("arrow_back", { label: "返回", onclick: goBack }),
    el("div", { class: "app-bar-title t-headline-small w700" }, "历史记录"), actions), content);

  async function load() {
    try {
      const [list, collected] = await Promise.all([
        fetchJson("/api/history/list?device=" + encodeURIComponent(getDeviceId())),
        fetchCollectTypes().catch(() => types),
      ]);
      items = list.items || [];
      types = collected;
    } catch (e) {
      if (!items) body.replaceChildren(errorState({ message: e.message, onRetry: load }));
      return;
    }
    render();
  }
  async function remove(h) {
    try {
      await fetchJsonOnce("/api/history?bangumiId=" + h.bangumiId + "&pluginName=" + encodeURIComponent(h.pluginName), { method: "DELETE" });
    } catch (_) { toast("删除失败，请稍后重试"); return; }
    items = items.filter((it) => it !== h);
    render();
  }
  async function clearAll() {
    const confirmed = await confirmDialog({
      icon: "delete_sweep", title: "清空历史记录？", confirmLabel: "清空全部",
      message: "将删除全部 " + items.length + " 条观看记录。此操作无法撤销。",
    });
    if (!confirmed) return;
    try { await fetchJsonOnce("/api/history/all", { method: "DELETE" }); } catch (_) { toast("清空失败，请稍后重试"); return; }
    items = [];
    editing = false;
    render();
  }
  async function setType(h, type) {
    try { types.set(h.bangumiId, await putCollect(h.bangumiId, type)); } catch (_) { toast("修改收藏状态失败，请稍后重试"); }
  }
  function openEntryMenu(anchor, h) {
    const type = types.get(h.bangumiId) || 0;
    openMenu(anchor, [
      { label: "番剧详情", icon: "info_outline", onclick: () => openDetail(h.bangumi) },
      { label: COLLECT_TYPES[type].label, icon: COLLECT_TYPES[type].icon, submenu: collectMenuItems(type, (next) => setType(h, next)) },
      "divider",
      { label: "删除记录", icon: "delete_outline", danger: true, onclick: () => remove(h) },
    ], { align: "end" });
  }

  function renderActions() {
    const toggle = () => { editing = !editing; render(); };
    if (!items.length) { actions.replaceChildren(); return; }
    actions.replaceChildren(...(editing
      ? [iconBtn("delete_sweep", { label: "清空历史记录", onclick: clearAll }), button("完成", { plain: true, onclick: toggle })]
      : [iconBtn("edit_outline", { label: "管理历史记录", tone: "tonal", onclick: toggle })]));
  }
  function render() {
    renderActions();
    const term = query.toLowerCase();
    const list = items.filter((h) => [h.bangumi.nameCn, h.bangumi.name, ...(h.bangumi.alias || []), h.pluginName].join("\n").toLowerCase().includes(term));
    search.hidden = !items.length;
    count.textContent = list.length ? (query ? "找到 " : "共 ") + list.length + " 条记录" : "";
    if (!items.length) { body.replaceChildren(emptyState({ icon: "history", title: "还没有观看记录" })); return; }
    if (!list.length) { body.replaceChildren(emptyState({ icon: "search_off", title: "没有找到相关记录", actions: [button("查看全部记录", { onclick: search.clear })] })); return; }
    const days = new Map();
    for (const h of list) {
      const label = dateLabel(new Date(h.lastWatchTime || 0));
      days.set(label, [...(days.get(label) || []), h]);
    }
    body.replaceChildren(...[...days].map(([label, group]) => el("section", {},
      el("div", { class: "history-day" }, el("span", { class: "t-title-large w700" }, label), el("span", { class: "t-label-large c-variant" }, group.length + " 条")),
      splitList(group.map(historyRow)))));
  }
  function historyRow(h) {
    const title = titleOf(h.bangumi);
    const position = lastProgress(h).progressMs;
    const more = iconBtn("more_horiz", { label: "更多操作", size: 48, onclick: () => openEntryMenu(more, h) });
    return splitRow([
      hitArea("继续观看 " + title, () => resumeHistory(h)),
      image(coverOf(h.bangumi), "history-cover"),
      el("div", { class: "history-info" },
        el("div", { class: "t-title-medium w700 clamp-2" }, title),
        el("div", { class: "history-episode t-body-medium c-variant clamp-1" }, historyEpisode(h)),
        position > 0 && el("div", { class: "history-position t-label-medium c-primary" }, "看到 " + formatPosition(position)),
        el("div", { class: "history-source t-body-small c-variant clamp-1" }, h.pluginName + " · " + timeOfDay(new Date(h.lastWatchTime || 0)))),
      el("div", { class: "history-actions" }, editing
        ? iconBtn("delete_outline", { label: "删除记录", tone: "error", size: 48, onclick: () => remove(h) })
        : [iconBtn("play_arrow", { label: "继续观看", tone: "primary", size: 48, onclick: () => resumeHistory(h) }), more]),
    ], { cls: "has-hit history-item" });
  }

  page.onShow = load;
  body.append(loadingNode());
  load();
}

// ============================================================
// 启动
// ============================================================
window.addEventListener("hashchange", dispatch);
initTheme().then(dispatch);
