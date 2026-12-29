"use strict";

const $app = document.getElementById("app");
const $layout = document.querySelector(".layout");
const $navRail = document.getElementById("nav-rail");

// ============================================================
// 本地偏好：按浏览器各自保存
// ============================================================
function pref(name, fallback) {
  const raw = localStorage.getItem(name);
  if (raw == null) return fallback;
  try { return JSON.parse(raw); } catch (_) { return raw; }
}
function setPref(name, value) {
  const raw = typeof value === "boolean" ? (value ? "1" : "0") : typeof value === "string" ? value : JSON.stringify(value);
  try { localStorage.setItem(name, raw); } catch (_) {}
}
// 设备标识：区分同一服务下的不同浏览器/设备，历史列表按设备过滤
// （观看进度本身全局共享，跨设备续播不受影响）。
function getDeviceId() {
  let id = localStorage.getItem("deviceId");
  if (!id) {
    id = "d-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localStorage.setItem("deviceId", id);
  }
  return id;
}

// ============================================================
// DOM / 请求
// ============================================================
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "html") node.innerHTML = v;
    else if (typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}
function classes(...names) { return names.filter(Boolean).join(" "); }

async function fetchJsonOnce(url, init) {
  const res = await fetch(url, init);
  if (res.ok) return res.json();
  let detail = res.statusText;
  try { detail = (await res.json()).message || detail; } catch (_) {}
  const err = new Error(detail);
  err.status = res.status;
  throw err;
}
// 网络瞬断或后端偶发 5xx 时静默重试一次（只对 GET）；4xx 是确定性错误，直接抛出。
async function fetchJson(url, init) {
  const isGet = !init || !init.method || init.method === "GET";
  try {
    return await fetchJsonOnce(url, init);
  } catch (e) {
    if (!isGet || (e.status && e.status < 500)) throw e;
    await new Promise((r) => setTimeout(r, 600));
    return fetchJsonOnce(url, init);
  }
}
function sendJson(method, url, body) {
  return fetchJsonOnce(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
}

// ============================================================
// 主题：/api/theme 下发的 ColorScheme 与字号写成 CSS 变量，并缓存到本地供下次首屏直接使用
// ============================================================
const THEME_MODES = { system: "跟随系统", light: "浅色", dark: "深色" };
let activeTheme = null;

const kebab = (s) => s.replace(/([A-Z])/g, "-$1").toLowerCase();
function schemeCss(selector, scheme) {
  return selector + "{" + Object.entries(scheme).map(([k, v]) => "--" + kebab(k) + ":" + v).join(";") + "}";
}
function themeCss(theme) {
  const type = Object.entries(theme.typography).map(([role, t]) => {
    const name = "--" + kebab(role);
    return name + "-size:" + t.size + "px;" + name + "-weight:" + t.weight + ";" +
      name + "-letter-spacing:" + t.letterSpacing + "px;" + name + "-height:" + t.height;
  });
  return [
    schemeCss(":root", theme.schemes.light),
    schemeCss(':root[data-theme="dark"]', theme.schemes.dark),
    "@media (prefers-color-scheme: dark){" + schemeCss(':root[data-theme="auto"]', theme.schemes.dark) + "}",
    ":root{" + type.join(";") + "}",
  ].join("\n");
}
function applyThemeCss(css) {
  let style = document.getElementById("theme-tokens");
  if (!style) document.head.append(style = el("style", { id: "theme-tokens" }));
  style.textContent = css;
  syncThemeRoot();
}
function syncThemeRoot() {
  const root = document.documentElement;
  const mode = pref("webThemeMode", "system");
  root.dataset.theme = mode === "system" ? "auto" : mode;
  root.classList.toggle("use-system-font", !!pref("webSystemFont", false));
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue("--surface-container").trim();
}
async function loadTheme() {
  const query = "?color=" + encodeURIComponent(pref("webThemeColor", "green")) + "&oled=" + (pref("webOled", false) ? 1 : 0);
  activeTheme = await fetchJson("/api/theme" + query);
  const css = themeCss(activeTheme);
  setPref("themeCss", css);
  applyThemeCss(css);
}
function initTheme() {
  const cached = localStorage.getItem("themeCss");
  if (cached) applyThemeCss(cached);
  const fresh = loadTheme().catch(() => {});
  return cached ? Promise.resolve() : fresh;
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncThemeRoot);

// ============================================================
// 路由与页面栈
// 对应客户端的路由栈：压入新页时保留旧页 DOM 与滚动位置，后退时原样还原；
// 四个 Tab 页各保留一份实例，切换时不重新加载。
// ============================================================
class Page {
  constructor(tab) {
    this.tab = tab || null;
    this.keep = true;
    this.attached = false;
    this.scrollY = 0;
    this.bindings = [];
    this.onShow = null;
    this.onDispose = null;
    this.node = el("div", { class: classes("page-root", tab && "is-tab") });
  }
  append(...nodes) { this.node.append(...nodes); }
  // 只在页面处于前台时生效的事件监听
  on(target, type, handler, options) {
    this.bindings.push([target, type, handler, options]);
    if (this.attached) target.addEventListener(type, handler, options);
  }
  onScrollEnd(distance, handler) {
    this.on(window, "scroll", () => {
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - distance) handler();
    }, { passive: true });
  }
  attach() {
    this.attached = true;
    $app.replaceChildren(this.node);
    for (const [target, type, handler, options] of this.bindings) target.addEventListener(type, handler, options);
    renderNav(this.tab);
    window.scrollTo(0, this.scrollY);
  }
  detach() {
    if (!this.attached) return;
    this.scrollY = window.scrollY;
    this.attached = false;
    for (const [target, type, handler, options] of this.bindings) target.removeEventListener(type, handler, options);
    this.node.remove();
  }
  dispose() {
    this.detach();
    if (this.onDispose) this.onDispose();
  }
}

const PAGE_STACK_LIMIT = 12;
const tabPages = new Map();     // Tab 名 → Page
const coveredPages = new Map(); // 历史条目序号 → 被后续页面盖住的 Page
let currentPage = null;
let currentId = 0;              // 当前条目在本站历史中的序号，从 1 开始

function parseRoute() {
  const [path, query] = (location.hash.slice(1) || "/home").split("?");
  return { path, params: Object.fromEntries(new URLSearchParams(query || "")) };
}
function routeUrl(path, params) {
  const query = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v != null && v !== "")).toString();
  return "#" + path + (query ? "?" + query : "");
}
function go(path, params) { location.hash = routeUrl(path, params); }
// 替换当前条目（不新增后退记录）
function redirect(path, params) {
  history.replaceState(history.state, "", routeUrl(path, params));
  dispatch();
}
function goBack() {
  if (currentId > 1) history.back();
  else redirect("/home");
}
function dropCovered(id) {
  coveredPages.get(id).dispose();
  coveredPages.delete(id);
}
function leavePage(nextId) {
  const page = currentPage;
  currentPage = null;
  if (!page) return;
  if (page.tab) { page.detach(); return; }
  if (!page.keep || nextId <= currentId) { page.dispose(); return; }
  page.detach();
  coveredPages.set(currentId, page);
  if (coveredPages.size > PAGE_STACK_LIMIT) dropCovered(coveredPages.keys().next().value);
}
function takePage(id, tab) {
  if (tab) return tabPages.get(tab);
  const page = coveredPages.get(id);
  coveredPages.delete(id);
  return page;
}
function dispatch() {
  const { path, params } = parseRoute();
  const route = matchRoute(path, params);   // app.js
  if (!route) { redirect("/home"); return; }
  const known = history.state && history.state.id;
  const id = known || currentId + 1;
  history.replaceState({ id }, "");
  closeOverlays(id < currentId);
  leavePage(id);
  for (const covered of [...coveredPages.keys()]) {
    if (covered > id || (covered === id && !known)) dropCovered(covered);
  }
  currentId = id;

  const cached = takePage(id, route.tab);
  const page = currentPage = cached || new Page(route.tab);
  if (route.tab) tabPages.set(route.tab, page);
  if (route.volatile) page.keep = false;
  page.attach();
  if (cached) { if (page.onShow) page.onShow(); } else route.render(page, params, path);
}
// 影响列表展示的偏好变更后，丢弃已缓存的 Tab 页
function resetTabs() {
  for (const [tab, page] of tabPages) {
    if (page === currentPage) continue;
    page.dispose();
    tabPages.delete(tab);
  }
}
// 丢弃当前页并按同一路由重新渲染
function reloadPage() {
  const page = currentPage;
  if (!page) return;
  if (page.tab) tabPages.delete(page.tab);
  page.dispose();
  currentPage = null;
  dispatch();
}
history.scrollRestoration = "manual";
window.addEventListener("scroll", () => {
  document.documentElement.classList.toggle("is-scrolled", window.scrollY > 0);
}, { passive: true });

// ---- NavigationRail（横屏）/ NavigationBar（竖屏） ----
const NAV_TABS = [
  { key: "popular", label: "推荐", icon: "home", idle: "home_outline" },
  { key: "timeline", label: "时间表", icon: "timeline", idle: "timeline" },
  { key: "collect", label: "追番", icon: "favorite", idle: "favorite_border" },
  { key: "my", label: "我的", icon: "settings", idle: "settings_outline" },
];
function renderNav(activeTab) {
  $layout.classList.toggle("is-covered", !activeTab);
  if (!$navRail.childElementCount) buildNav();
  $navRail.querySelectorAll(".nav-item").forEach((node, i) => {
    const active = NAV_TABS[i].key === activeTab;
    node.classList.toggle("is-active", active);
    node.setAttribute("aria-current", active ? "page" : "false");
    node.querySelector(".icon").replaceWith(iconNode(active ? NAV_TABS[i].icon : NAV_TABS[i].idle));
  });
}
function buildNav() {
  $navRail.append(
    el("button", { class: "nav-search sl", type: "button", "aria-label": "搜索", title: "搜索", onclick: () => go("/search") }, iconNode("search")),
    el("div", { class: "nav-main" }, NAV_TABS.map((t) => el("button", { class: "nav-item", type: "button", onclick: () => go("/home", { tab: t.key }) },
      el("span", { class: "nav-indicator sl" }, iconNode(t.idle)),
      el("span", { class: "nav-label t-label-medium" }, t.label)))));
}

// ============================================================
// 图标 / 形状 / 加载
// ============================================================
function iconSvg(name) {
  const icon = ICONS[name] || "";
  if (typeof icon === "string") return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icon + '"/></svg>';
  const accent = icon.accent ? '<path class="accent" fill-rule="evenodd" d="' + icon.accent + '"/>' : "";
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="' + icon.evenodd + '"/>' + accent + "</svg>";
}
function iconNode(name, size) {
  return el("span", { class: "icon", style: size ? "--icon:" + size + "px" : null, html: iconSvg(name) });
}
// 形状徽章：shape 对应 shapes.css 里的 --shape-*
function shapeBadge(shape, size, content, cls) {
  return el("span", { class: classes("shape", cls), style: "--size:" + size + "px;clip-path:var(--shape-" + shape + ")" }, content);
}
function loader(size) {
  return el("span", { class: "loader", role: "progressbar", "aria-label": "加载中", style: "--size:" + (size || 48) + "px" });
}
function loadingNode(size) { return el("div", { class: "loading" }, loader(size)); }
// 骨架块；宽高为数字时按 px 处理
function bone(width, height, radius) {
  const px = (v) => typeof v === "number" ? v + "px" : v;
  return el("span", { class: "bone", style: "width:" + px(width) + ";height:" + px(height) + ";border-radius:" + px(radius == null ? 4 : radius) });
}
function textBones(lines) {
  return el("div", { class: "text-bones" }, Array.from({ length: lines }, (_, i) => bone(i === lines - 1 ? "60%" : "100%", 14)));
}
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// AnimatedSize：内容变化时高度平滑过渡
function animateSize(node, update) {
  const from = node.offsetHeight;
  update();
  const to = node.offsetHeight;
  if (from === to || reducedMotion()) return;
  node.animate([{ height: from + "px", overflow: "hidden" }, { height: to + "px", overflow: "hidden" }], { duration: 250, easing: "cubic-bezier(.65, 0, .35, 1)" });
}
// 切换标签后，新内容从切换方向滑入
function slideIn(node, forward) {
  if (reducedMotion()) return;
  node.animate([{ opacity: 0, transform: "translateX(" + (forward ? 32 : -32) + "px)" }, {}], { duration: 250, easing: "cubic-bezier(.2, 0, 0, 1)" });
}

// ============================================================
// 按钮
// ============================================================
// variant: filled | tonal | text | danger | surface；plain 为默认 40 高按钮，medium 为 56 高
function button(label, opts) {
  opts = opts || {};
  const variant = opts.variant || "tonal";
  return el("button", {
    class: classes("btn sl", "btn-" + variant, opts.plain && "is-plain", opts.medium && "is-medium", opts.cls),
    type: "button", disabled: opts.disabled, title: opts.title, onclick: opts.onclick,
  },
  opts.icon && iconNode(opts.icon),
  label && el("span", { class: "label" }, label),
  opts.trailingIcon && iconNode(opts.trailingIcon));
}
function setLabel(node, text) { node.querySelector(".label").textContent = text; }
// tone: 省略 = 标准；tonal | primary | error | surface
function iconBtn(name, opts) {
  opts = opts || {};
  return el("button", {
    class: classes("icon-btn sl", opts.tone && "is-" + opts.tone, opts.size && "is-" + opts.size, opts.cls),
    type: "button", "aria-label": opts.label, title: opts.label, disabled: opts.disabled, onclick: opts.onclick,
  }, iconNode(name));
}
function setIcon(node, name) { node.querySelector(".icon").innerHTML = iconSvg(name); }
function setHint(node, text) {
  node.title = text;
  node.setAttribute("aria-label", text);
}

// 单选连接按钮组。segments: [{ value, label, icon, tooltip }]
function connectedGroup(segments, selected, onSelect, opts) {
  opts = opts || {};
  const node = el("div", { class: classes("cgroup", !opts.shrink && "is-expanded", opts.cls), role: "group" });
  const sync = (value) => segments.forEach((s, i) => {
    node.children[i].classList.toggle("is-active", s.value === value);
    node.children[i].setAttribute("aria-pressed", String(s.value === value));
  });
  for (const s of segments) {
    node.append(el("button", {
      class: classes("cbtn sl t-label-large", !s.label && "is-icon"), type: "button", title: s.tooltip, "aria-label": s.tooltip,
      onclick: () => { sync(s.value); onSelect(s.value); },
    }, s.icon && iconNode(s.icon, 20), s.label && el("span", { class: "clamp-1" }, s.label)));
  }
  sync(selected);
  node.select = sync;
  return node;
}
function chip(label, opts) {
  opts = opts || {};
  return el("button", { class: classes("chip sl t-label-large", opts.selected && "is-selected", opts.cls), type: "button", "aria-pressed": opts.selected == null ? null : String(!!opts.selected), onclick: opts.onclick },
    opts.selected && !opts.noCheck && iconNode("check", 18),
    opts.icon && iconNode(opts.icon, 18),
    el("span", { class: "clamp-1" }, label),
    opts.count != null && el("span", { class: "c-primary" }, String(opts.count)),
    opts.trailingIcon && iconNode(opts.trailingIcon, 18));
}

// 带滑动指示块的标签栏；items 为各标签内容，node.tabs 为按钮数组
function slidingTabs(items, onSelect, cls) {
  const indicator = el("span", { class: "tabs-indicator" });
  const tabs = items.map((content, i) => el("button", { class: "tab", type: "button", role: "tab", onclick: () => { if (i !== index) onSelect(i); } }, content));
  const node = el("div", { class: classes("tabs", cls), role: "tablist" }, indicator, tabs);
  let index = -1;
  const place = () => {
    const tab = tabs[index];
    if (!tab || !tab.offsetWidth) return;
    indicator.style.left = tab.offsetLeft + "px";
    indicator.style.right = node.clientWidth - tab.offsetLeft - tab.offsetWidth + "px";
  };
  node.tabs = tabs;
  node.select = (next) => {
    node.dataset.dir = next > index ? "next" : "prev";
    index = next;
    tabs.forEach((tab, i) => {
      tab.classList.toggle("is-active", i === index);
      tab.setAttribute("aria-selected", String(i === index));
    });
    place();
    node.scrollTo({ left: tabs[index].offsetLeft - (node.clientWidth - tabs[index].offsetWidth) / 2, behavior: "smooth" });
  };
  new ResizeObserver(place).observe(node);
  return node;
}
// 多个标签共用页面滚动：头部滚走之后，各标签分别记住自己的滚动位置
function tabScroll(headHeight) {
  let offsets = {};
  return {
    reset() { offsets = {}; },
    change(from, to, render) {
      const head = headHeight();
      const docked = window.scrollY >= head;
      offsets[from] = Math.max(0, window.scrollY - head);
      render();
      if (docked) window.scrollTo(0, head + (offsets[to] || 0));
    },
  };
}
// 触屏横向轻扫：onSwipe(1) 向后，onSwipe(-1) 向前；自身可横向滚动的内容不参与
function onSwipe(node, handler) {
  let start = null;
  node.addEventListener("touchstart", (ev) => { start = ev.touches.length === 1 && !ev.target.closest(".range-strip") ? ev.touches[0] : null; }, { passive: true });
  node.addEventListener("touchend", (ev) => {
    if (!start) return;
    const dx = ev.changedTouches[0].clientX - start.clientX;
    const dy = ev.changedTouches[0].clientY - start.clientY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) handler(dx < 0 ? 1 : -1);
  }, { passive: true });
}
// 长按 500ms 触发 onStart，抬起时触发 onEnd，并吞掉随后的 click
function onLongPress(node, onStart, onEnd) {
  let timer = null;
  let origin = null;
  let fired = false;
  node.addEventListener("pointerdown", (ev) => {
    if (ev.button) return;
    origin = ev;
    fired = false;
    timer = setTimeout(() => { fired = true; onStart(ev); }, 500);
  });
  node.addEventListener("pointermove", (ev) => {
    if (origin && Math.hypot(ev.clientX - origin.clientX, ev.clientY - origin.clientY) > 10) clearTimeout(timer);
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
    node.addEventListener(type, () => {
      clearTimeout(timer);
      if (origin && fired && onEnd) onEnd();
      origin = null;
    });
  }
  node.addEventListener("click", (ev) => {
    if (!fired) return;
    fired = false;
    ev.stopImmediatePropagation();
  }, true);
  node.addEventListener("contextmenu", (ev) => { if (origin || fired) ev.preventDefault(); });
}
// 列表刷新按钮：busy 时换成加载动画
function refreshButton(label, onclick) {
  const node = iconBtn("refresh", { label, tone: "surface", onclick });
  const icon = node.firstChild;
  node.setBusy = (busy) => {
    node.disabled = busy;
    node.replaceChildren(busy ? loader(18) : icon);
  };
  return node;
}

// ============================================================
// 顶栏
// ============================================================
function appBar(opts) {
  return el("header", { class: classes("app-bar", opts.tab && "is-tab", opts.back && "has-leading", opts.cls) },
    opts.leading || (opts.back && iconBtn("arrow_back", { label: "返回", onclick: goBack })),
    el("div", { class: classes("app-bar-title", opts.tab ? "t-headline-small w700" : "t-title-large") }, opts.title),
    el("div", { class: "app-bar-actions" }, opts.actions));
}
// 设置类页面的大标题顶栏：标题块随内容滚走，小标题随之淡入。
// setSearch(field) 用搜索框替换标题与操作，传 null 还原
function largeAppBar(page, opts) {
  const subtitles = [el("span", { class: "large-bar-sub t-label-medium c-variant clamp-1" }), el("div", { class: "t-title-medium c-variant clamp-1" })];
  const small = el("span", { class: "large-bar-small" }, el("span", { class: "clamp-1" }, opts.title), subtitles[0]);
  const bar = appBar({ title: small, back: true, actions: opts.actions, cls: "is-large" });
  const block = el("div", { class: "large-title" }, el("div", { class: "t-display-small w700 clamp-1" }, opts.title), subtitles[1]);
  const sync = () => {
    const t = Math.min(1, Math.max(0, window.scrollY / Math.max(1, block.offsetHeight)));
    small.style.opacity = Math.max(0, (t - 0.6) / 0.4);
    block.style.opacity = Math.max(0, 1 - t / 0.6);
  };
  page.on(window, "scroll", sync, { passive: true });
  sync();
  return {
    bar, block,
    setSubtitle(text) { subtitles.forEach((n) => { n.textContent = text; }); },
    setSearch(field) {
      bar.querySelector(".app-bar-title").replaceChildren(field || small);
      bar.classList.toggle("is-searching", !!field);
      block.hidden = !!field;
    },
  };
}

// ============================================================
// 列表 / 分组 / 设置项
// ============================================================
function splitList(rows, cls) { return el("div", { class: classes("split-list", cls) }, rows); }
function splitRow(content, opts) {
  opts = opts || {};
  return el(opts.onclick ? "button" : "div", {
    class: classes("split-row", opts.onclick && "is-clickable sl", opts.selected && "is-selected", opts.cls),
    type: opts.onclick ? "button" : null, onclick: opts.onclick,
  }, content);
}
// 整行可点、行内又有其他按钮时使用：铺满的按钮垫在内容下面
function hitArea(label, onclick) {
  return el("button", { class: "hit sl", type: "button", "aria-label": label, onclick });
}
function sectionHeader(title, desc) {
  return el("div", { class: "section-header" },
    el("div", { class: "section-title t-title-small" }, title),
    desc && el("div", { class: "section-desc t-body-medium c-variant" }, desc));
}
// ContentSection：标题 + SplitList（rows）或 TonalCard（body）
function section(opts) {
  return el("section", { class: "section" },
    opts.title && sectionHeader(opts.title, opts.desc),
    opts.rows ? splitList(opts.rows) : opts.body && el("div", { class: "tonal-card" }, opts.body),
    opts.foot && el("div", { class: "section-foot t-body-small c-variant" }, opts.foot));
}
function tileBody(title, desc) {
  return el("span", { class: "tile-body" },
    el("span", { class: "tile-title t-body-large" }, title),
    desc && el("span", { class: "tile-desc t-body-medium c-variant" }, desc));
}
function settingTile(opts) {
  return splitRow([
    tileBody(opts.title, opts.desc),
    opts.value != null && el("span", { class: "tile-value t-body-medium c-variant" }, opts.value),
    opts.trailing || (opts.onclick && iconNode(opts.trailingIcon || "chevron_right")),
  ], { onclick: opts.onclick, cls: classes("tile", opts.desc && "has-desc") });
}
function switchTile(opts) {
  const row = splitRow([tileBody(opts.title, opts.desc), el("span", { class: "switch" })],
    { cls: classes("tile", opts.desc && "has-desc"), onclick: () => { set(!checked); opts.onChange(checked, set); } });
  let checked = false;
  function set(value) {
    checked = !!value;
    row.setAttribute("aria-checked", String(checked));
  }
  row.setAttribute("role", "switch");
  set(opts.checked);
  row.set = set;
  return row;
}
function sliderTile(opts) {
  const value = el("span", { class: "tile-value t-body-medium c-variant" });
  const input = el("input", { class: "slider", type: "range", min: opts.min, max: opts.max, step: opts.step || 1, "aria-label": opts.title });
  input.value = opts.value;
  const sync = () => {
    input.style.setProperty("--pct", (input.value - opts.min) / (opts.max - opts.min));
    value.textContent = opts.format(Number(input.value));
  };
  sync();
  input.addEventListener("input", () => { sync(); opts.onInput(Number(input.value)); });
  return splitRow([el("div", { class: "slider-head" }, el("span", { class: "t-body-large" }, opts.title), value), input], { cls: "slider-tile" });
}
// options: [[value, label, desc?]]
function dropdownTile(opts) {
  const labelOf = (v) => (opts.options.find((o) => o[0] === v) || opts.options[0])[1];
  let value = opts.value;
  const text = el("span", { class: "tile-value t-body-medium c-variant" }, labelOf(value));
  const row = splitRow([tileBody(opts.title, opts.desc), text, iconNode("arrow_drop_down")], {
    cls: classes("tile", opts.desc && "has-desc"),
    onclick: () => openMenu(row, opts.options.map(([v, label]) => ({
      label, selected: v === value,
      onclick: () => { value = v; text.textContent = label; opts.onChange(v); },
    })), { align: "end" }),
  });
  row.set = (v) => { value = v; text.textContent = labelOf(v); };
  return row;
}
// 分类入口：36 圆形图标 + 标题 / 描述
function categoryTile(opts) {
  return splitRow([
    el("span", { class: "tile-badge" }, iconNode(opts.icon, 18)),
    el("span", { class: "tile-body" },
      el("span", { class: "tile-title t-body-large" }, opts.title),
      opts.desc && el("span", { class: "tile-desc t-body-medium c-variant clamp-1" }, opts.desc)),
    iconNode(opts.external ? "open_in_new" : "chevron_right", opts.external ? 20 : 24),
  ], { onclick: opts.onclick, cls: "tile is-category" });
}
// 播放线路 / 评论分集共用的选择卡
function selectorCard(opts) {
  return el("button", { class: "selector-card tonal-card sl", type: "button", onclick: opts.onclick },
    el("span", { class: "selector-badge t-label-large" }, opts.icon ? iconNode(opts.icon, 18) : opts.badge),
    el("span", { class: "tile-body" },
      el("span", { class: "selector-title t-title-medium clamp-2" }, opts.title),
      opts.subtitle && el("span", { class: "t-body-small c-variant clamp-1" }, opts.subtitle)),
    opts.onclick && iconNode("unfold_more", 20));
}
// 带徽章的单选行（选集 / 线路 / 分集）
function optionRow(opts) {
  return splitRow([
    el("span", { class: "option-badge t-label-medium" }, opts.badge),
    el("span", { class: "tile-body" },
      el("span", { class: "option-title t-body-large clamp-2" }, opts.title),
      opts.subtitle && el("span", { class: "option-sub t-body-small clamp-1" }, opts.subtitle)),
    opts.selected && opts.check && iconNode("check", 20),
  ], { onclick: opts.onclick, selected: opts.selected, cls: "option-row" });
}

// ============================================================
// 空态 / 错误态
// ============================================================
function emptyState(opts) {
  const compact = !!opts.compact;
  return el("div", { class: classes("state", compact && "is-compact") },
    shapeBadge("cookie4", compact ? 56 : 88, iconNode(opts.icon, compact ? 28 : 36), "bg-secondary"),
    el("div", { class: classes("w700", compact ? "t-title-medium" : "t-title-large") }, opts.title),
    opts.actions && el("div", { class: "state-actions" }, opts.actions));
}
function errorState(opts) {
  const compact = !!opts.compact;
  const retry = opts.onRetry && button(opts.retryLabel || "重试", { variant: "filled", icon: "refresh", onclick: opts.onRetry });
  return el("div", { class: classes("state is-error", compact && "is-compact") },
    shapeBadge("cookie4", compact ? 48 : 80, iconNode(opts.icon || "error_outline", compact ? 24 : 36), "bg-error"),
    el("div", {},
      el("div", { class: classes("w700", compact ? "t-title-medium" : "t-headline-small") }, opts.title || "出了点问题"),
      opts.message && el("div", { class: "state-message t-body-medium c-variant" }, opts.message)),
    (retry || opts.actions) && el("div", { class: "state-actions" }, retry, opts.actions));
}
// 番剧数据拉取失败：提示当前加速方式并给出设置入口
function mirrorErrorState(onRetry, compact) {
  const node = errorState({
    icon: "cloud_off", title: "暂时无法加载番剧", compact, onRetry,
    message: "请检查网络连接，或调整加速设置后重试。",
    actions: [button("加速设置", { icon: "tune", onclick: () => go("/settings/network") })],
  });
  fetchJson("/api/settings").then((s) => {
    node.querySelector(".state-message").append(el("br"), "番剧条目加速：" + (s.enableBangumiProxy ? "镜像" : "直连"));
  }).catch(() => {});
  return node;
}

// ============================================================
// 输入
// ============================================================
// SearchBar：leading 搜索图标，有内容时显示清除；传 onClose 时空内容显示退出搜索
function searchField(opts) {
  const input = el("input", { type: "search", placeholder: opts.placeholder, "aria-label": opts.label || opts.placeholder || "搜索", autocomplete: "off", autocorrect: "off", spellcheck: "false" });
  const clear = iconBtn("close", { label: "清除搜索", onclick: () => {
    if (!input.value) { opts.onClose(); return; }
    input.value = "";
    update();
    input.focus();
  } });
  const update = () => { clear.hidden = !input.value && !opts.onClose; opts.onInput(input.value.trim()); };
  input.addEventListener("input", update);
  clear.hidden = !opts.onClose;
  const node = el("label", { class: classes("search-field", opts.cls) }, iconNode("search"), input, clear);
  node.input = input;
  node.clear = () => { if (input.value) { input.value = ""; update(); } };
  return node;
}
function textField(opts) {
  const input = el(opts.rows ? "textarea" : "input", {
    class: "t-body-large", type: opts.rows ? null : opts.type || "text", rows: opts.rows, placeholder: opts.placeholder || " ",
    autocomplete: "off", autocorrect: "off", spellcheck: "false", min: opts.min, max: opts.max,
  });
  input.value = opts.value || "";
  if (opts.onSubmit) input.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); opts.onSubmit(input.value.trim()); } });
  const helper = el("div", { class: "field-helper t-body-small c-variant" }, opts.helper);
  const node = el("label", { class: classes("field", opts.outlined ? "is-outlined" : "is-filled", opts.cls) },
    el("span", { class: "field-box" }, opts.icon && iconNode(opts.icon), input, opts.label && el("span", { class: "field-label" }, opts.label), opts.trailing), helper);
  node.input = input;
  node.setError = (text) => { node.classList.toggle("is-error", !!text); helper.textContent = text || opts.helper || ""; };
  return node;
}
// 面板 / 对话框入场动画期间聚焦会触发滚动跳动，延后一帧
function focusSoon(input, select) {
  setTimeout(() => { input.focus({ preventScroll: true }); if (select) input.select(); }, 60);
}

// ============================================================
// 浮层：面板 / 对话框 / 菜单 / 提示条
// ============================================================
let closeActiveMenu = null;
// 全屏播放时浮层必须挂在全屏元素内才可见
function overlayHost() { return document.fullscreenElement || document.body; }
function closeOverlays(withToast) {
  if (closeActiveMenu) closeActiveMenu();
  for (const scrim of document.querySelectorAll(".scrim")) {
    scrim.close();
    scrim.remove();
  }
  if (withToast) document.querySelectorAll(".toast").forEach((n) => n.remove());
}
// 遮罩层：点外部 / Esc 关闭；onClose 在任何方式关闭后调用一次
function openScrim(cls, surface, onClose) {
  const scrim = el("div", { class: classes("scrim", cls) }, surface);
  const previousFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    scrim.classList.add("is-closing");
    setTimeout(() => scrim.remove(), 200);
    if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    if (onClose) onClose();
  };
  const onKey = (ev) => {
    if (!scrim.isConnected) { document.removeEventListener("keydown", onKey, true); return; }
    if (ev.key !== "Escape" || scrim !== [...document.querySelectorAll(".scrim:not(.is-closing)")].pop()) return;
    if (document.querySelector(".menu")) return;
    ev.stopPropagation();
    close();
  };
  scrim.close = close;
  scrim.addEventListener("click", (ev) => { if (ev.target === scrim) close(); });
  scrim.addEventListener("wheel", (ev) => { if (ev.target === scrim) ev.preventDefault(); }, { passive: false });
  document.addEventListener("keydown", onKey, true);
  overlayHost().append(scrim);
  surface.tabIndex = -1;
  surface.focus({ preventScroll: true });
  return close;
}

// 底部面板。builder(body, close, ctl)，ctl 可改标题 / 描述，并在标题下插入固定内容
function openSheet(opts, builder) {
  const title = el("h2", { class: "sheet-title t-title-large w700" }, opts.title);
  const desc = el("div", { class: "sheet-desc t-body-medium c-variant" }, opts.desc);
  const leading = el("span", { class: "sheet-leading" }, opts.leading);
  const trailing = el("span", { class: "sheet-trailing" }, opts.trailing);
  const pinned = el("div", { class: "sheet-pinned" });
  const body = el("div", { class: "sheet-body" });
  const handle = el("div", { class: "sheet-handle" });
  const surface = el("div", { class: classes("sheet", opts.cls), role: "dialog", "aria-modal": "true", "aria-label": opts.title, style: opts.height ? "--sheet-height:" + opts.height : null },
    handle,
    el("div", { class: classes("sheet-header", opts.compact && "is-compact") },
      el("div", { class: "sheet-heading" }, leading, title, trailing, iconBtn("close", { label: "关闭", onclick: () => close() })), desc),
    pinned, body);
  const close = openScrim(classes("is-sheet", opts.side && "is-side"), surface, opts.onClose);
  dragToDismiss(surface, handle, close);
  builder(body, close, {
    surface, pinned, leading, trailing,
    setTitle(text) { title.textContent = text; },
    setDesc(text) { desc.textContent = text || ""; },
  });
  return close;
}
function dragToDismiss(surface, handle, close) {
  let startY = 0;
  handle.addEventListener("pointerdown", (ev) => {
    startY = ev.clientY;
    handle.setPointerCapture(ev.pointerId);
    surface.style.transition = "none";
  });
  handle.addEventListener("pointermove", (ev) => {
    if (handle.hasPointerCapture(ev.pointerId)) surface.style.transform = "translateY(" + Math.max(0, ev.clientY - startY) + "px)";
  });
  handle.addEventListener("pointerup", (ev) => {
    surface.style.transition = surface.style.transform = "";
    if (ev.clientY - startY > 100) close();
  });
}

// 居中对话框。builder(body, close) 返回 actions 按钮数组
function openDialog(opts, builder) {
  const body = el("div", { class: "dialog-body t-body-medium c-variant" });
  const actions = el("div", { class: "dialog-actions" });
  const surface = el("div", { class: classes("dialog", opts.cls), role: opts.alert ? "alertdialog" : "dialog", "aria-modal": "true", "aria-label": opts.label || opts.title },
    opts.icon && el("div", { class: "dialog-icon" }, iconNode(opts.icon)),
    opts.title && el("h2", { class: "dialog-title t-headline-small" }, opts.title), body, actions);
  const close = openScrim("is-dialog", surface, opts.onClose);
  actions.append(...builder(body, close));
  return close;
}
function confirmDialog(opts) {
  return new Promise((resolve) => {
    openDialog({ icon: opts.icon, title: opts.title, alert: true, onClose: () => resolve(false) }, (body, close) => {
      if (opts.message) body.append(opts.message);
      return [
        button(opts.cancelLabel || "取消", { variant: "text", onclick: close }),
        button(opts.confirmLabel, { variant: opts.danger === false ? "filled" : "danger", plain: true, onclick: () => { resolve(true); close(); } }),
      ];
    });
  });
}

// 菜单。items: [{ label, icon, selected, danger, disabled, submenu, onclick } | "divider"]
function openMenu(anchor, items, opts) {
  opts = opts || {};
  const reopened = closeActiveMenu && closeActiveMenu(anchor);
  if (reopened) return;
  const menu = el("div", { class: classes("menu", opts.tall && "is-tall"), role: "menu", style: opts.radius ? "border-radius:" + opts.radius + "px" : null });
  const listeners = new AbortController();
  const close = (nextAnchor) => {
    listeners.abort();
    menu.remove();
    closeActiveMenu = null;
    if (opts.onClose) opts.onClose();
    return nextAnchor === anchor;
  };
  const pick = (item) => {
    close();
    if (item.submenu) openMenu(anchor, item.submenu, opts);
    else item.onclick();
  };
  menu.append(...items.map((item) => item === "divider"
    ? el("div", { class: "menu-divider" })
    : el("button", {
        class: classes("menu-item sl t-label-large", item.selected && "is-selected", item.danger && "is-danger"),
        type: "button", role: "menuitem", disabled: item.disabled, onclick: () => pick(item),
      }, item.icon && iconNode(item.icon), el("span", { class: "menu-label" }, item.label), item.submenu && iconNode("chevron_right"))));
  overlayHost().append(menu);
  placeMenu(menu, anchor.getBoundingClientRect(), opts);
  closeActiveMenu = close;
  if (opts.onOpen) opts.onOpen();

  const signal = listeners.signal;
  document.addEventListener("pointerdown", (ev) => { if (!menu.contains(ev.target) && !anchor.contains(ev.target)) close(); }, { capture: true, signal });
  document.addEventListener("keydown", (ev) => handleMenuKey(ev, menu, close), { capture: true, signal });
  window.addEventListener("scroll", (ev) => { if (!menu.contains(ev.target)) close(); }, { capture: true, signal });
  window.addEventListener("resize", () => close(), { signal });
}
function placeMenu(menu, r, opts) {
  const gap = 8;
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const below = window.innerHeight - r.bottom - gap;
  const left = opts.align === "end" ? r.right - width : r.left;
  const top = height <= below || below >= r.top ? r.bottom : r.top - height;
  menu.style.left = Math.max(gap, Math.min(left, window.innerWidth - width - gap)) + "px";
  menu.style.top = Math.max(gap, Math.min(top, window.innerHeight - height - gap)) + "px";
}
function handleMenuKey(ev, menu, close) {
  const items = [...menu.querySelectorAll(".menu-item:not(:disabled)")];
  const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
  if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); }
  if (!step) return;
  ev.preventDefault();
  ev.stopPropagation();
  const index = items.indexOf(document.activeElement);
  items[(index + step + items.length) % items.length].focus();
}

let toastTimer = null;
// action: { label, onclick }
function toast(message, opts) {
  opts = opts || {};
  document.querySelectorAll(".toast").forEach((n) => n.remove());
  const node = el("div", { class: "toast t-body-medium", role: "status" }, el("span", { class: "toast-text" }, message),
    opts.action && button(opts.action.label, { variant: "text", onclick: () => { node.remove(); opts.action.onclick(); } }));
  (document.fullscreenElement || $layout).append(node);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.remove(), opts.duration || 2000);
}
async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    // 非安全上下文（局域网 http）没有 clipboard API
    const area = el("textarea", { style: "position:fixed;opacity:0" });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) { toast("复制失败，请重试"); return; }
  }
  toast(message);
}

// 扩展 FAB 菜单：items [{ icon, label, onclick }]，自下而上展开
function fabMenu(items) {
  const node = el("div", { class: "fab-menu" });
  const toggle = (open) => {
    node.classList.toggle("is-open", open);
    setHint(trigger, open ? "收起" : "添加规则");
    trigger.setAttribute("aria-expanded", String(open));
  };
  const trigger = el("button", { class: "fab-trigger sl", type: "button", title: "添加规则", "aria-label": "添加规则", onclick: () => toggle(!node.classList.contains("is-open")) }, iconNode("add"));
  node.append(
    el("div", { class: "fab-menu-scrim", onclick: () => toggle(false) }),
    el("div", { class: "fab-menu-items" }, items.map((item, i) => el("button", {
      class: "fab-menu-item sl t-title-medium", type: "button", style: "--order:" + (items.length - 1 - i),
      onclick: () => { toggle(false); item.onclick(); },
    }, iconNode(item.icon), item.label))),
    trigger);
  return node;
}

// ============================================================
// 图片：对齐客户端的「镜像」加速。lain.bgm.tv 与 api.bgm.tv/v0/*/image 在国内
// 常被 DNS 污染，浏览器做不了 ECH，统一走 wsrv.nl。
// ============================================================
function bangumiImageUrl(src) {
  if (!src || !pref("webImageMirror", true)) return src || "";
  let u;
  try { u = new URL(src); } catch (_) { return src; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return src;
  const seg = u.pathname.split("/").filter(Boolean);
  const isApiImage = u.host === "api.bgm.tv" && seg.length === 4 && seg[0] === "v0" && seg[3] === "image"
    && ["subjects", "characters", "persons"].includes(seg[1]) && /^\d+$/.test(seg[2]);
  if (u.host !== "lain.bgm.tv" && !isApiImage) return src;
  const q = new URLSearchParams({ url: u.host + u.pathname + u.search });
  if (/\.gif$/i.test(u.pathname)) q.set("n", "-1");
  return "https://wsrv.nl/?" + q.toString();
}
// 占位图始终垫在下层，图片载入后盖住它；加载失败或没有图片时自然停在占位图
function image(src, cls, eager) {
  const img = el("img", { loading: eager ? "eager" : "lazy", decoding: "async", referrerpolicy: "no-referrer", alt: "", src: src ? bangumiImageUrl(src) : null });
  const node = el("span", { class: classes("img", cls) }, img);
  const show = () => node.classList.add("is-loaded");
  img.addEventListener("load", show);
  // 已在内存缓存中的图片直接显示，重绘列表时不闪烁
  if (src && img.complete) show();
  return node;
}
function coverOf(bangumi) {
  const images = (bangumi && bangumi.images) || {};
  return images.large || images.common || images.medium || images.small || images.grid || "";
}
function avatar(src, size) {
  const node = image(src, "avatar");
  node.style.setProperty("--size", (size || 40) + "px");
  return node;
}
// 全屏看图：滚轮缩放 1–6 倍，点按关闭
function openImageViewer(src) {
  const img = el("img", { class: "viewer-image", src: bangumiImageUrl(src), referrerpolicy: "no-referrer", alt: "", onclick: () => close() });
  const surface = el("div", { class: "viewer" }, img, iconBtn("close", { label: "关闭", cls: "viewer-close", onclick: () => close() }));
  const close = openScrim("is-viewer", surface);
  let scale = 1;
  img.addEventListener("error", () => img.replaceWith(el("div", { class: "t-body-medium" }, "图片加载失败")));
  surface.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    scale = Math.min(6, Math.max(1, scale * (ev.deltaY < 0 ? 1.1 : 1 / 1.1)));
    img.style.transform = "scale(" + scale + ")";
  }, { passive: false });
}

// ============================================================
// 番剧通用
// ============================================================
function titleOf(bangumi) { return (bangumi && (bangumi.nameCn || bangumi.name)) || ""; }
function yearOf(airDate) { return (/^(\d{4})/.exec(airDate || "") || [])[1] || ""; }
// 详情页先用列表里已有的条目信息展示，完整资料随后补全
let bangumiPreview = null;
function openDetail(bangumi) {
  bangumiPreview = bangumi;
  go("/bangumi", { id: bangumi.id });
}

// index 即收藏类型；PUT type=0 表示删除收藏
const COLLECT_TYPES = [
  { label: "未追", icon: "favorite_border" },
  { label: "在看", icon: "favorite" },
  { label: "想看", icon: "star" },
  { label: "搁置", icon: "pending_actions" },
  { label: "看过", icon: "done" },
  { label: "抛弃", icon: "heart_broken" },
];
async function putCollect(bangumiId, type) {
  return (await sendJson("PUT", "/api/collect", { bangumiId, type })).type || 0;
}
async function fetchCollectTypes() {
  const data = await fetchJson("/api/collect/list");
  return new Map((data.items || []).map((c) => [c.bangumiId, c.type]));
}
function collectMenuItems(current, onPick) {
  return COLLECT_TYPES.map((t, type) => ({ label: t.label, selected: type === current, onclick: () => { if (type !== current) onPick(type); } }));
}
// 收藏按钮：iconOnly 用于顶栏与播放器。节点自带 refresh() 与 show(type)
function collectButton(bangumiId, opts) {
  opts = opts || {};
  let current = 0;
  const show = (type) => {
    current = type;
    setIcon(node, COLLECT_TYPES[type].icon);
    if (opts.iconOnly) setHint(node, COLLECT_TYPES[type].label);
    else setLabel(node, COLLECT_TYPES[type].label);
  };
  const pick = async (type) => {
    try { show(await putCollect(bangumiId, type)); } catch (_) { toast("修改收藏状态失败，请稍后重试"); return; }
    if (opts.onChange) opts.onChange(current);
  };
  const onclick = () => openMenu(node, collectMenuItems(current, pick), opts.menu);
  const node = opts.iconOnly
    ? iconBtn(COLLECT_TYPES[0].icon, { label: "收藏", onclick })
    : button(COLLECT_TYPES[0].label, { variant: "filled", plain: true, icon: COLLECT_TYPES[0].icon, cls: "collect-btn", onclick });
  node.show = show;
  node.refresh = () => fetchJson("/api/collect?bangumiId=" + bangumiId).then((d) => show(d.type || 0)).catch(() => {});
  node.refresh();
  return node;
}

// ============================================================
// 时间
// ============================================================
const pad2 = (n) => String(n).padStart(2, "0");
function isoDate(date) { return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate()); }
function formatPosition(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h ? h + ":" + pad2(m) + ":" + pad2(s) : m + ":" + pad2(s);
}
function startOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function daysAgo(date) { return Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000); }
function dateLabel(date) {
  const diff = daysAgo(date);
  if (diff === 0) return "今天";
  if (diff === 1) return "昨天";
  const day = (date.getMonth() + 1) + "月" + date.getDate() + "日";
  return date.getFullYear() === new Date().getFullYear() ? day : date.getFullYear() + "年" + day;
}
function timeOfDay(date) { return pad2(date.getHours()) + ":" + pad2(date.getMinutes()); }
// 评论时间（秒级时间戳）
function commentTime(seconds) {
  const date = new Date(seconds * 1000);
  const minutes = Math.floor((Date.now() - date) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + "分钟前";
  if (minutes <= 720) return Math.floor(minutes / 60) + "小时前";
  if (daysAgo(date) === 0) return "今天";
  const text = pad2(date.getMonth() + 1) + "月" + pad2(date.getDate()) + "日 " + timeOfDay(date);
  return date.getFullYear() === new Date().getFullYear() ? text : date.getFullYear() + "年" + text;
}
