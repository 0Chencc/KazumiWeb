"use strict";

// ============================================================
// 设置外壳：宽屏为「分类栏 + 内容」两栏，窄屏为单栏大标题；由样式切换
// ============================================================
const SETTINGS_GROUPS = [
  { categories: [
    { path: "/settings/playback", label: "播放", desc: "播放行为与操控", icon: "display_settings" },
    { path: "/settings/danmaku", label: "弹幕", desc: "显示效果", icon: "subtitles" },
    { path: "/settings/keyboard", label: "操作", desc: "播放器按键映射", icon: "keyboard" },
  ] },
  { title: "资源", categories: [
    { path: "/settings/rules", label: "规则", desc: "番剧资源规则", icon: "extension" },
  ] },
  { title: "应用", categories: [
    { path: "/settings/appearance", label: "外观", desc: "主题、配色与字体", icon: "palette" },
    { path: "/settings/interface", label: "界面", desc: "启动页面与展示信息", icon: "pages" },
    { path: "/settings/network", label: "网络", desc: "访问加速与代理", icon: "language" },
  ] },
  { title: "其他", categories: [
    { path: "/settings/about", label: "关于", desc: "版本与开源信息", icon: "info_outline" },
  ] },
];
const SETTINGS_PAGES = {
  "/settings": (page) => {
    page.on(SETTINGS_WIDE, "change", reloadPage);
    (SETTINGS_WIDE.matches ? renderPlaybackSettings : renderSettingsIndex)(page);
  },
  "/settings/playback": renderPlaybackSettings,
  "/settings/danmaku": renderDanmakuSettings,
  "/settings/keyboard": renderKeyboardSettings,
  "/settings/rules": renderRules,
  "/settings/rules/detail": renderRuleDetail,
  "/settings/rules/shop": renderRuleShop,
  "/settings/appearance": renderAppearanceSettings,
  "/settings/appearance/color": renderColorSettings,
  "/settings/interface": renderInterfaceSettings,
  "/settings/network": renderNetworkSettings,
  "/settings/about": renderAbout,
};
const SETTINGS_WIDE = matchMedia("(min-width: 601px)");

function settingsRail(active) {
  const item = (c) => el("button", {
    class: classes("rail-item sl t-label-large", c.path === active && "is-active"), type: "button", "aria-current": c.path === active ? "page" : null,
    onclick: () => { if (parseRoute().path !== c.path) redirect(c.path); },
  }, iconNode(c.icon), el("span", { class: "clamp-1" }, c.label));
  return el("nav", { class: "settings-rail" }, SETTINGS_GROUPS.map((group) => [
    group.title && el("div", { class: "rail-title section-title t-title-small" }, group.title),
    group.categories.map(item),
  ]).flat(2));
}
// category 为所属分类路径；secondary 表示分类下的子页（宽屏也显示返回）；plain 不带大标题
function settingsPage(page, { category, title, actions, secondary, plain }) {
  const large = largeAppBar(page, { title, actions });
  const body = el("div", { class: "settings-body" });
  const pane = el("section", { class: classes("settings-pane", secondary && "is-secondary", plain && "is-plain") }, large.bar, large.block, body);
  const root = el("div", { class: "settings" }, settingsRail(category), pane);
  page.append(appBar({ title: "设置", back: true, cls: "settings-top" }), root);
  return { ...large, root, pane, body };
}
function settingsList(page, opts, sections) {
  const reset = opts.onReset && iconBtn("restore", { label: "恢复默认", onclick: opts.onReset });
  const shell = settingsPage(page, { ...opts, actions: reset });
  if (opts.subtitle) shell.setSubtitle(opts.subtitle);
  shell.body.append(...sections);
  return shell;
}
function renderSettingsIndex(page) {
  settingsList(page, { title: "设置" }, SETTINGS_GROUPS.map((group) => section({
    title: group.title,
    rows: group.categories.map((c) => categoryTile({ icon: c.icon, title: c.label, desc: c.desc, onclick: () => go(c.path) })),
  })));
}
async function confirmReset(message, apply) {
  if (!await confirmDialog({ title: "恢复默认设置", message, confirmLabel: "恢复默认", danger: false })) return;
  apply();
  reloadPage();
  toast("已恢复默认设置");
}
// 单选对话框；options: [[value, label, desc]]
function chooseOption(title, options, current, onPick) {
  openDialog({ title, cls: "is-options" }, (body, close) => {
    body.append(...options.map(([value, label, desc]) => el("button", {
      class: "dialog-list-row sl", type: "button", role: "radio", "aria-checked": String(value === current),
      onclick: () => { close(); if (value !== current) onPick(value); },
    }, el("span", { class: "radio" }), tileBody(label, desc))));
    return [];
  });
}

// ============================================================
// 播放 / 弹幕 / 操作
// ============================================================
function renderPlaybackSettings(page) {
  const config = playerConfig();
  const save = (patch) => setPref("playerPrefs", Object.assign(config, patch));
  const toggle = (key, title, desc) => switchTile({ title, desc, checked: config[key], onChange: (v) => save({ [key]: v }) });
  const slide = (key, title, range, format) => sliderTile({ title, ...range, value: config[key], format, onInput: (v) => save({ [key]: v }) });
  const seconds = (v) => v + " 秒";
  const times = (v) => v + "x";
  const skip = settingTile({ title: "跳过按钮时长", value: seconds(config.skip), trailingIcon: "arrow_drop_down", onclick: () => editSkipSeconds(config.skip, (value) => {
    save({ skip: value });
    skip.querySelector(".tile-value").textContent = seconds(value);
  }) });
  settingsList(page, {
    category: "/settings/playback", title: "播放",
    onReset: () => confirmReset("播放设置将恢复为默认值。", () => setPref("playerPrefs", {})),
  }, [
    section({ rows: [
      toggle("resume", "继续上次播放"),
      toggle("autoNext", "自动连播"),
      dropdownTile({ title: "视频比例", options: VIDEO_FITS.map((f) => [f.key, f.label]), value: config.fit, onChange: (v) => save({ fit: v }) }),
      slide("speed", "默认倍速", { min: 0.25, max: 3, step: 0.25 }, times),
    ] }),
    section({ title: "操控", rows: [
      skip,
      slide("holdSpeed", "长按倍速", { min: 1.25, max: 3, step: 0.25 }, times),
      slide("arrow", "方向键跳转", { min: 0, max: 15 }, seconds),
      slide("linger", "控制栏停留时间", { min: 1, max: 10, step: 0.5 }, seconds),
    ] }),
  ]);
}
function editSkipSeconds(current, onSave) {
  openDialog({ title: "跳过按钮时长" }, (body, close) => {
    const submit = () => {
      const value = parseInt(field.input.value, 10);
      if (!(value > 0)) { field.setError("请输入大于 0 的数字"); return; }
      close();
      onSave(value);
    };
    const field = textField({ label: "秒数", type: "number", min: 1, value: current, outlined: true, onSubmit: submit });
    body.append(field);
    focusSoon(field.input, true);
    return [button("取消", { variant: "text", onclick: close }), button("确定", { variant: "text", onclick: submit })];
  });
}

function renderDanmakuSettings(page) {
  const config = danmakuConfig();
  const save = (patch) => setPref("danmakuConfig", Object.assign(config, patch));
  const toggle = (key, title, desc) => switchTile({ title, desc, checked: config[key], onChange: (v) => save({ [key]: v }) });
  const slide = (key) => sliderTile({ ...DANMAKU_SLIDERS[key], value: config[key], onInput: (v) => save({ [key]: v }) });
  settingsList(page, {
    category: "/settings/danmaku", title: "弹幕",
    onReset: () => confirmReset("弹幕显示和样式设置将恢复为默认值。", () => setPref("danmakuConfig", { enabled: config.enabled })),
  }, [
    section({ rows: [toggle("scroll", "滚动弹幕"), toggle("top", "顶部弹幕"), toggle("bottom", "底部弹幕"), toggle("color", "彩色弹幕")] }),
    section({ title: "过滤", rows: [toggle("dedupe", "去重", "相同内容合并为一条")] }),
    section({ title: "播放", rows: [toggle("followSpeed", "跟随视频倍速")] }),
    section({ title: "位置", rows: [slide("area"), slide("duration"), slide("lineHeight")] }),
    section({ title: "文字", rows: [toggle("border", "描边"), slide("borderSize"), slide("fontSize"), slide("fontWeight"), slide("opacity")] }),
  ]);
}

const SHORTCUT_GROUPS = [
  { actions: ["playorpause", "forward", "rewind", "skip", "next", "prev"] },
  { title: "音量", actions: ["volumeup", "volumedown", "togglemute"] },
  { title: "画面与弹幕", actions: ["fullscreen", "exitfullscreen", "toggledanmaku"] },
  { title: "倍速", actions: ["speed1", "speed2", "speed3", "speedup", "speeddown"] },
];
const KEY_LABELS = { " ": "空格", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Enter: "回车", Escape: "Esc", Backspace: "退格" };

function renderKeyboardSettings(page) {
  const shortcuts = playerShortcuts();
  let listening = null;   // { action, index }，index 等于按键数时表示新增
  const shell = settingsList(page, {
    category: "/settings/keyboard", title: "操作", subtitle: "点按标签，再按新按键即可修改",
    onReset: () => confirmReset("按键映射将恢复为默认值。", () => setPref("playerShortcuts", {})),
  }, []);
  const listen = (action, index) => {
    const same = listening && listening.action === action && listening.index === index;
    listening = same ? null : { action, index };
    render();
  };
  const remove = (action, index) => {
    listening = null;
    shortcuts[action].splice(index, 1);
    setPref("playerShortcuts", shortcuts);
    render();
  };
  page.on(document, "keydown", (ev) => {
    if (!listening) return;
    ev.preventDefault();
    ev.stopPropagation();
    const key = normalizeKey(ev.key);
    const owner = Object.keys(shortcuts).find((action) => shortcuts[action].includes(key));
    if (owner) { toast("按键已被【" + SHORTCUT_ACTIONS[owner].label + "】占用，请重新输入"); return; }
    shortcuts[listening.action][listening.index] = key;
    setPref("playerShortcuts", shortcuts);
    listening = null;
    render();
  }, true);
  function keyCap(action, key, index) {
    const active = listening && listening.action === action && listening.index === index;
    return el("span", { class: classes("key-cap t-label-large", active && "is-listening") },
      el("button", { class: "sl", type: "button", onclick: () => listen(action, index) }, active ? "按任意键" : KEY_LABELS[key] || key),
      !active && shortcuts[action].length > 1 && el("button", { class: "key-remove", type: "button", "aria-label": "移除按键", onclick: () => remove(action, index) }, iconNode("close", 16)));
  }
  function render() {
    shell.body.replaceChildren(...SHORTCUT_GROUPS.map((group) => section({
      title: group.title,
      rows: group.actions.map((action) => {
        const keys = shortcuts[action];
        const adding = listening && listening.action === action && listening.index === keys.length;
        return splitRow([
          el("span", { class: "t-body-large" }, SHORTCUT_ACTIONS[action].label),
          el("span", { class: "key-caps" }, keys.map((key, i) => keyCap(action, key, i)), adding
            ? keyCap(action, "", keys.length)
            : el("button", { class: "key-add sl", type: "button", title: "添加按键", "aria-label": "添加按键", onclick: () => listen(action, keys.length) }, iconNode("add", 18))),
        ], { cls: "tile" });
      }),
    })));
  }
  render();
}

// ============================================================
// 外观 / 界面 / 网络
// ============================================================
const isDark = () => getComputedStyle(document.documentElement).colorScheme === "dark";

function renderAppearanceSettings(page) {
  const color = settingTile({ title: "配色方案", value: "", onclick: () => go("/settings/appearance/color") });
  const showColor = () => fetchJson("/api/theme/colors").then(({ items }) => {
    const key = pref("webThemeColor", items[0].key);
    color.querySelector(".tile-value").textContent = (items.find((c) => c.key === key) || items[0]).label;
  }).catch(() => {});
  settingsList(page, { category: "/settings/appearance", title: "外观" }, [
    section({ rows: [
      dropdownTile({ title: "深色模式", options: Object.entries(THEME_MODES), value: pref("webThemeMode", "system"), onChange: (v) => { setPref("webThemeMode", v); syncThemeRoot(); } }),
      switchTile({ title: "OLED 优化", desc: "深色模式下使用纯黑背景", checked: pref("webOled", false), onChange: (v) => { setPref("webOled", v); loadTheme().catch(() => {}); } }),
      color,
    ] }),
    section({ title: "显示", rows: [
      switchTile({ title: "使用系统字体", desc: "关闭后使用 MI Sans", checked: pref("webSystemFont", false), onChange: (v) => { setPref("webSystemFont", v); syncThemeRoot(); } }),
    ] }),
  ]);
  page.onShow = showColor;
  showColor();
}

function schemeCard(option, selected, onclick) {
  const scheme = isDark() ? option.dark : option.light;
  return el("button", {
    class: "scheme sl", type: "button", role: "radio", "aria-checked": String(selected), onclick,
    style: "color:" + scheme.onPrimary + ";--scheme:" + scheme.primary + ";--on-scheme:" + scheme.onPrimary,
  },
  el("span", { class: "scheme-primary" },
    el("span", { class: "scheme-check" }, shapeBadge("cookie9", 32, iconNode("check", 20))),
    el("span", { class: "t-title-small" }, option.label)),
  el("span", { class: "scheme-accents" },
    el("span", { style: "background:" + scheme.primaryContainer }),
    el("span", { style: "background:" + scheme.tertiaryContainer })));
}
function renderColorSettings(page) {
  const { body } = settingsPage(page, { category: "/settings/appearance", title: "配色方案", secondary: true });
  let options = [];
  const render = () => {
    const current = pref("webThemeColor", options[0].key);
    body.replaceChildren(el("div", { class: "schemes", role: "radiogroup", "aria-label": "配色方案" }, options.map((option) => schemeCard(option, option.key === current, () => {
      setPref("webThemeColor", option.key);
      body.querySelectorAll(".scheme").forEach((node, i) => node.setAttribute("aria-checked", String(options[i] === option)));
      loadTheme().catch(() => toast("主题加载失败，请稍后重试"));
    }))));
  };
  const load = async () => {
    body.replaceChildren(loadingNode());
    try {
      options = (await fetchJson("/api/theme/colors")).items;
      render();
    } catch (_) {
      body.replaceChildren(errorState({ title: "配色方案加载失败", message: "请检查网络连接后重试。", onRetry: load }));
    }
  };
  page.on(matchMedia("(prefers-color-scheme: dark)"), "change", () => { if (options.length) render(); });
  load();
}

function renderInterfaceSettings(page) {
  settingsList(page, { category: "/settings/interface", title: "界面" }, [section({ rows: [
    dropdownTile({ title: "启动页面", options: NAV_TABS.map((t) => [t.key, t.label]), value: pref("startPage", "popular"), onChange: (v) => setPref("startPage", v) }),
    dropdownTile({ title: "追番默认布局", desc: "页面内切换不影响此设置", options: [["list", "列表"], ["grid", "卡片"]], value: pref("collectLayout", "list"), onChange: (v) => { setPref("collectLayout", v); resetTabs(); } }),
    switchTile({ title: "显示评分", desc: "概览与番剧列表", checked: pref("showRating", true), onChange: (v) => { setPref("showRating", v); resetTabs(); } }),
  ] })]);
}

const BANGUMI_MODES = [[false, "直连", "访问官方接口"], [true, "镜像", "使用镜像接口"]];
const RULE_MODES = [[true, "GitCode", "国内镜像"], [false, "直连", "访问 GitHub"]];
const IMAGE_MODES = [[false, "直连", "加载原始图片"], [true, "镜像", "使用图片镜像"]];
const modeLabel = (modes, value) => modes.find((m) => m[0] === !!value)[1];

function accelerationTile(title, desc, modes, value, onChange) {
  const tile = settingTile({ title, desc, value: modeLabel(modes, value), trailingIcon: "arrow_drop_down", onclick: () => chooseOption(title, modes, !!value, async (next) => {
    try { await onChange(next); } catch (_) { toast("保存失败，请稍后重试"); return; }
    value = next;
    tile.querySelector(".tile-value").textContent = modeLabel(modes, next);
  }) });
  return tile;
}
function renderNetworkSettings(page) {
  const { body } = settingsPage(page, { category: "/settings/network", title: "网络" });
  const save = (key) => (value) => sendJson("PUT", "/api/settings", { [key]: value });
  const load = async () => {
    body.replaceChildren(loadingNode());
    let settings;
    try {
      settings = await fetchJson("/api/settings");
    } catch (_) {
      body.replaceChildren(errorState({ title: "网络设置加载失败", message: "请检查网络连接后重试。", onRetry: load }));
      return;
    }
    body.replaceChildren(
      section({ rows: [
        accelerationTile("番剧条目加速", "番剧信息与评论", BANGUMI_MODES, settings.enableBangumiProxy, save("enableBangumiProxy")),
        accelerationTile("规则仓库加速", "规则下载与更新", RULE_MODES, settings.enableGitProxy, save("enableGitProxy")),
        accelerationTile("图片加速", "封面与头像", IMAGE_MODES, pref("webImageMirror", true), async (value) => { setPref("webImageMirror", value); resetTabs(); }),
      ] }),
      section({ title: "代理", rows: [switchTile({ title: "启用代理", desc: "代理地址跟随桌面版设置", checked: settings.proxyEnable, onChange: async (checked, set) => {
        try { await save("proxyEnable")(checked); } catch (_) { set(!checked); toast("保存失败，请稍后重试"); }
      } })] }));
  };
  load();
}

// ============================================================
// 关于
// ============================================================
const UPSTREAM_URL = "https://github.com/Predidit/Kazumi";

function renderAbout(page) {
  const { body } = settingsPage(page, { category: "/settings/about", title: "关于", plain: true });
  const version = el("div", { class: "t-body-medium c-variant" });
  const checkLabel = "检查更新";
  const check = button(checkLabel, { variant: "filled", icon: "update", onclick: checkUpdate });
  const link = (icon, title, url, desc) => categoryTile({ icon, title, desc, external: true, onclick: () => window.open(url(), "_blank", "noopener") });
  let repository = "";
  const own = (path) => () => repository + path;
  fetchJson("/api/about").then((about) => { version.textContent = about.version; repository = about.repository; }).catch(() => {});

  async function checkUpdate() {
    check.disabled = true;
    setLabel(check, "正在检查…");
    try {
      const update = await fetchJson("/api/update");
      if (update.hasUpdate) openUpdateDialog(update);
      else toast("当前已经是最新版本");
    } catch (_) {
      toast("检查更新失败，请稍后重试");
    }
    check.disabled = false;
    setLabel(check, checkLabel);
  }
  body.append(
    el("div", { class: "about-head" },
      el("h1", { class: "about-name c-primary w600" }, "Kazumi"), version,
      el("div", { class: "about-slogan t-body-large" }, "基于自定义规则的开源番剧应用"),
      el("div", { class: "about-actions" }, check, button("更新日志", { variant: "text", onclick: () => window.open(repository + "/releases", "_blank", "noopener") }))),
    el("div", { class: "about-links" },
      section({ title: "项目", rows: [
        link("code", "源代码", own("")),
        link("bug_report", "问题反馈", own("/issues")),
      ] }),
      section({ title: "开源", rows: [
        link("favorite_outline", "上游项目", () => UPSTREAM_URL, "Predidit/Kazumi"),
        link("balance", "GPL-3.0 许可证", own("/blob/main/LICENSE")),
      ] })));
}
function openUpdateDialog(update) {
  openDialog({ title: "发现新版本 " + update.latest }, (body, close) => {
    body.append("当前版本 " + update.current);
    return [
      button("取消", { variant: "text", onclick: close }),
      button("查看发布页", { variant: "text", onclick: () => { close(); window.open(update.url, "_blank", "noopener"); } }),
    ];
  });
}

// ============================================================
// 规则：公共部分
// ============================================================
const RULE_SHAPES = ["cookie9", "clover8", "sunny", "cookie6", "pentagon", "cookie4"];
const CAPTCHA_LABELS = ["关", "图片验证码", "自动点击", "自定义脚本"];
const ruleShape = (name) => RULE_SHAPES[[...name.toLowerCase()].reduce((sum, c) => sum + c.charCodeAt(0), 0) % RULE_SHAPES.length];
const modeName = (mode) => mode === "api" ? "API" : "XPath";
const hostOf = (url) => { try { return new URL(url).host; } catch (_) { return url; } };

function ruleAvatar(name, size) {
  return shapeBadge(ruleShape(name), size, el("span", { class: "rule-initial", style: "font-size:" + size * 0.42 + "px" }, [...name][0].toUpperCase()), "rule-avatar bg-tertiary");
}
function ruleTitle(name, subtitle) {
  return el("span", { class: "tile-body" },
    el("span", { class: "tile-title t-title-medium w600 clamp-1" }, name),
    subtitle && el("span", { class: "tile-desc rule-sub t-body-medium clamp-1" }, subtitle));
}
// 逐段比较版本号
function isNewerVersion(remote, local) {
  const [a, b] = [remote, local].map((v) => String(v).split(".").map(Number));
  const at = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] || 0) - (b[i] || 0)).find((diff) => diff);
  return at > 0;
}

// 规则仓库目录整个会话共用一份，刷新时重新拉取
let ruleCatalog = null;
function loadCatalog(refresh) {
  if (refresh || !ruleCatalog) {
    ruleCatalog = fetchJson("/api/rules/catalog").then((d) => d.items);
    ruleCatalog.catch(() => { ruleCatalog = null; });
  }
  return ruleCatalog;
}
// 已安装规则中仓库版本更高的条目：规则名 → 新版本号
function updatesOf(rules, catalog) {
  const latest = new Map(catalog.map((it) => [it.name, it.version]));
  return new Map(rules.filter((r) => latest.has(r.name) && isNewerVersion(latest.get(r.name), r.version)).map((r) => [r.name, latest.get(r.name)]));
}
async function installRule(name, installing) {
  toast(installing ? "导入中" : "更新中");
  try {
    await sendJson("POST", "/api/rules/install", { name });
    toast(installing ? "导入成功" : "更新成功");
    return true;
  } catch (_) {
    toast(installing ? "导入规则失败" : "更新规则失败");
    return false;
  }
}
async function updateAllRules(names) {
  toast("更新中");
  const results = await Promise.all(names.map((name) => sendJson("POST", "/api/rules/install", { name }).then(() => true, () => false)));
  const failed = results.filter((ok) => !ok).length;
  toast(failed ? "更新完成：成功 " + (names.length - failed) + " 条，失败 " + failed + " 条" : "更新成功 " + names.length + " 条");
}
async function deleteRules(names) {
  const confirmed = await confirmDialog({
    icon: "delete_outline", title: names.length === 1 ? "删除这条规则？" : "删除 " + names.length + " 条规则？",
    message: names.slice(0, 5).join("、") + (names.length > 5 ? " 等" : ""), cancelLabel: "保留", confirmLabel: "删除",
  });
  if (!confirmed) return false;
  try {
    for (const name of names) await sendJson("DELETE", "/api/rules/" + encodeURIComponent(name));
  } catch (_) {
    toast("删除规则失败，请重试");
    return false;
  }
  toast("已删除 " + (names.length === 1 ? names[0] : names.length + " 条规则"));
  return true;
}
const saveRuleOrder = (names) => sendJson("PUT", "/api/rules/order", { names }).catch(() => toast("保存规则顺序失败"));

// ---- 分享 / 导入 ----
const RULE_LINK = "kazumi://";
const encodeRuleLink = (rule) => RULE_LINK + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(rule))));
const decodeRuleLink = (link) => new TextDecoder().decode(Uint8Array.from(atob(link.slice(RULE_LINK.length)), (c) => c.charCodeAt(0)));

async function shareRule(name) {
  let link;
  try {
    link = encodeRuleLink(await fetchJson("/api/rules/" + encodeURIComponent(name)));
  } catch (_) {
    toast("获取规则内容失败，请重试");
    return;
  }
  openDialog({ icon: "ios_share", title: "分享规则", cls: "is-wide" }, (body, close) => {
    body.append(
      el("div", { class: "share-name t-title-large" }, name),
      "复制规则链接，对方可在「添加规则」中从剪贴板导入。",
      el("div", { class: "share-link t-body-small" }, link));
    return [
      button("关闭", { variant: "text", onclick: close }),
      button("复制链接", { variant: "filled", plain: true, icon: "content_copy", onclick: () => { close(); copyText(link, "规则链接已复制"); } }),
    ];
  });
}
// 识别 kazumi:// 链接（可多条）、规则地址、单条 JSON 或 JSON 数组
function parseRules(text) {
  const payloads = new Map();
  let duplicates = 0;
  let failures = 0;
  const add = (key, payload) => {
    if (payloads.has(key)) duplicates++;
    payloads.set(key, payload);
  };
  const addJson = (read) => {
    try {
      for (const rule of [].concat(JSON.parse(read()))) rule && rule.name ? add(rule.name, { json: rule }) : failures++;
    } catch (_) { failures++; }
  };
  const links = text.match(/kazumi:\/\/[\w+/=-]+/g);
  if (links) links.forEach((link) => addJson(() => decodeRuleLink(link)));
  else if (/^https?:\/\/\S+$/i.test(text)) add(text, { url: text });
  else addJson(() => text);
  return { payloads: [...payloads.values()], duplicates, failures };
}
// 返回是否识别到规则
async function importRules(text) {
  const { payloads, duplicates, failures } = parseRules(text.trim());
  if (!payloads.length) return false;
  let failed = failures;
  for (const payload of payloads) await sendJson("POST", "/api/rules/import", payload).catch(() => { failed++; });
  toast("已导入 " + (payloads.length + failures - failed) + " 条规则，跳过重复 " + duplicates + " 条，失败 " + failed + " 条");
  return true;
}
async function importFromClipboard(onDone) {
  // 局域网 http 下没有剪贴板读取权限，留空由用户手动粘贴
  const initial = navigator.clipboard && navigator.clipboard.readText ? await navigator.clipboard.readText().catch(() => "") : "";
  openDialog({ icon: "content_paste", title: "导入规则", cls: "is-wide" }, (body, close) => {
    const field = textField({ placeholder: "在这里粘贴规则链接或 JSON", value: initial, rows: 6 });
    const submit = button("导入规则", { variant: "filled", plain: true, icon: "download", disabled: !initial.trim(), onclick: async () => {
      submit.disabled = field.input.disabled = true;
      setLabel(submit, "正在导入");
      if (await importRules(field.input.value)) { close(); onDone(); return; }
      submit.disabled = field.input.disabled = false;
      setLabel(submit, "导入规则");
      field.setError("没有识别到规则，请粘贴规则链接或 JSON。");
    } });
    field.input.addEventListener("input", () => { field.setError(""); submit.disabled = !field.input.value.trim(); });
    body.append(el("p", { class: "dialog-text" }, "支持多条 kazumi:// 链接、单条 JSON 或 JSON 数组。同名规则会被替换。"), field);
    focusSoon(field.input);
    return [button("取消", { variant: "text", onclick: close }), submit];
  });
}
function importFromFile(onDone) {
  const input = el("input", { type: "file", accept: ".json,application/json" });
  input.addEventListener("change", async () => {
    if (await importRules(await input.files[0].text())) onDone();
    else toast("文件中没有可导入的规则");
  });
  input.click();
}

// ============================================================
// 规则列表。宽屏时右侧并排显示详情
// ============================================================
const RULES_TWO_PANE = matchMedia("(min-width: 1000px)");

// 拖动手柄排序：移动的是相邻行，被拖动的行不离开 DOM，指针捕获得以保持
function dragToReorder(row, handle, onDrop) {
  handle.addEventListener("pointerdown", (down) => {
    if (down.button) return;
    down.preventDefault();
    handle.setPointerCapture(down.pointerId);
    row.classList.add("is-dragging");
    let origin = down.clientY + window.scrollY;
    const move = (ev) => {
      if (ev.clientY < 96) window.scrollBy(0, -12);
      else if (ev.clientY > window.innerHeight - 64) window.scrollBy(0, 12);
      const y = ev.clientY + window.scrollY;
      const sibling = y > origin ? row.nextElementSibling : row.previousElementSibling;
      if (sibling && Math.abs(y - origin) > sibling.offsetHeight / 2) {
        const before = row.offsetTop;
        y > origin ? row.before(sibling) : row.after(sibling);
        origin += row.offsetTop - before;
      }
      row.style.transform = "translateY(" + (y - origin) + "px)";
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => {
      handle.removeEventListener("pointermove", move);
      row.classList.remove("is-dragging");
      row.style.transform = "";
      onDrop();
    }, { once: true });
  });
}

function renderRules(page) {
  let rules = null;
  let updates = new Map();
  let catalogFailed = false;
  let searching = false;
  let query = "";
  let selecting = false;
  let updating = false;
  const selected = new Set();
  let detailName = "";

  const searchBtn = iconBtn("search", { label: "搜索规则", onclick: () => setSearching(true) });
  const selectBtn = iconBtn("checklist", { label: "批量选择", onclick: () => { selecting = true; render(); } });
  const shell = settingsPage(page, { category: "/settings/rules", title: "规则", actions: [searchBtn, selectBtn] });
  const banner = el("div", { class: "rules-banner" });
  const list = el("div", { class: "rules-list" });
  const toolbar = el("div", { class: "toolbar" });
  const detail = el("aside", { class: "rules-detail" });
  const fab = fabMenu([
    { icon: "file_open", label: "从文件导入", onclick: () => importFromFile(load) },
    { icon: "content_paste", label: "从剪贴板导入", onclick: () => importFromClipboard(load) },
    { icon: "storefront", label: "规则仓库", onclick: () => go("/settings/rules/shop") },
  ]);
  shell.body.classList.add("rules-body");
  shell.body.append(banner, list);
  shell.pane.append(toolbar, fab);
  shell.root.append(detail);

  const field = searchField({ placeholder: "搜索规则", onInput: (value) => { query = value.toLowerCase(); render(); }, onClose: () => setSearching(false) });
  function setSearching(on) {
    searching = on;
    query = "";
    field.input.value = "";
    shell.setSearch(on ? field : null);
    if (on) focusSoon(field.input);
    render();
  }
  function leaveSelection() {
    selecting = false;
    selected.clear();
    render();
  }

  const visibleRules = () => rules.filter((r) => r.name.toLowerCase().includes(query) || r.baseUrl.toLowerCase().includes(query));
  async function updateAll() {
    updating = true;
    renderBanner();
    await updateAllRules([...updates.keys()]);
    updating = false;
    load();
  }
  function renderBanner() {
    const failed = !updates.size;
    banner.hidden = searching || (failed && !catalogFailed);
    if (banner.hidden) return;
    banner.replaceChildren(
      shapeBadge("sunny", 56, iconNode(failed ? "cloud_off" : "sync"), failed ? "bg-highest" : "bg-primary"),
      el("div", { class: "tile-body" },
        el("div", { class: "t-title-medium w600" }, failed ? "无法检查更新" : updates.size + " 条规则可更新"),
        el("div", { class: "t-body-medium c-variant clamp-1" }, failed ? "已安装的规则仍可使用" : [...updates.keys()].join("、"))),
      failed
        ? button("重试", { onclick: checkUpdates })
        : button(updating ? "" : "更新", { variant: RULES_TWO_PANE.matches ? "tonal" : "filled", disabled: updating, onclick: updateAll }));
    if (updating) banner.lastChild.append(loader(24));
  }
  function ruleRow(rule, current) {
    const checked = selected.has(rule.name);
    const highlighted = selecting ? checked : rule.name === current;
    const reorderable = !query && !selecting;
    const handle = reorderable && el("span", { class: "drag-handle", title: "拖动排序" }, iconNode("drag_handle"));
    const open = () => {
      if (selecting) { checked ? selected.delete(rule.name) : selected.add(rule.name); render(); }
      else if (current) { detailName = rule.name; render(); }
      else go("/settings/rules/detail", { name: rule.name });
    };
    const badge = checked ? shapeBadge(ruleShape(rule.name), 48, iconNode("check"), "bg-filled") : ruleAvatar(rule.name, 48);
    const row = splitRow([
      hitArea(rule.name, open), badge, ruleTitle(rule.name, hostOf(rule.baseUrl)),
      verifiedSources.has(rule.name) && el("span", { class: "rule-verified", title: "搜索通过" }, iconNode("verified", 20)),
      handle,
    ], { cls: classes("rule-row has-hit", reorderable && "is-reorderable"), selected: highlighted });
    row.dataset.name = rule.name;
    if (handle) dragToReorder(row, handle, saveOrder);
    if (!selecting) onLongPress(row.querySelector(".hit"), () => { selecting = true; selected.add(rule.name); render(); });
    return row;
  }
  function saveOrder() {
    const names = [...list.querySelectorAll(".rule-row")].map((row) => row.dataset.name);
    if (names.every((name, i) => name === rules[i].name)) return;
    rules = names.map((name) => rules.find((r) => r.name === name));
    saveRuleOrder(names);
    render();
  }
  function renderToolbar(visible) {
    toolbar.hidden = !selecting;
    fab.hidden = selecting;
    if (!selecting) return;
    const names = [...selected];
    const all = visible.every((r) => selected.has(r.name));
    toolbar.replaceChildren(
      iconBtn("close", { label: "退出多选", size: 48, onclick: leaveSelection }),
      el("span", { class: "toolbar-label" }, "已选 " + names.length + " 条"),
      iconBtn("select_all", { label: all ? "取消全选" : "全选", size: 48, disabled: !visible.length, onclick: () => { visible.forEach((r) => all ? selected.delete(r.name) : selected.add(r.name)); render(); } }),
      iconBtn("delete", { label: "删除所选", size: 48, disabled: !names.length, onclick: async () => { if (await deleteRules(names)) { leaveSelection(); load(); } } }));
  }
  function render() {
    const visible = visibleRules();
    const twoPane = RULES_TWO_PANE.matches && rules.length > 0;
    const current = twoPane ? (rules.find((r) => r.name === detailName) || rules[0]).name : "";
    shell.setSubtitle(rules.length ? rules.length + " 个播放来源" + (updates.size ? " · " + updates.size + " 个可更新" : "") : "");
    searchBtn.hidden = selectBtn.hidden = !rules.length;
    selectBtn.disabled = selecting;
    shell.root.classList.toggle("has-detail", twoPane);
    renderBanner();
    renderToolbar(visible);
    if (visible.length) list.replaceChildren(splitList(visible.map((rule) => ruleRow(rule, current))));
    else if (rules.length) list.replaceChildren(emptyState({ icon: "search_off", title: "没有匹配的规则" }));
    else list.replaceChildren(emptyState({ icon: "extension", title: "还没有安装规则", actions: [button("浏览规则仓库", { variant: "filled", icon: "storefront", onclick: () => go("/settings/rules/shop") })] }));
    if (twoPane) detail.replaceChildren(ruleDetailView(rules, current, updates, load));
  }
  async function checkUpdates() {
    try {
      updates = updatesOf(rules, await loadCatalog());
      catalogFailed = false;
    } catch (_) {
      catalogFailed = rules.length > 0;
    }
    render();
  }
  async function load() {
    try {
      rules = await fetchJson("/api/plugins");
    } catch (_) {
      list.replaceChildren(errorState({ title: "规则加载失败", message: "请检查网络连接后重试。", onRetry: load }));
      return;
    }
    render();
    checkUpdates();
  }
  page.on(RULES_TWO_PANE, "change", () => { if (rules) render(); });
  page.onShow = load;
  toolbar.hidden = true;
  searchBtn.hidden = selectBtn.hidden = true;
  list.append(loadingNode());
  load();
}

// ============================================================
// 规则详情
// ============================================================
function ruleDetailView(rules, name, updates, onChanged) {
  const index = rules.findIndex((r) => r.name === name);
  const rule = rules[index];
  const latest = updates.get(name);
  const fact = (label, value, cls) => el("div", { class: classes("fact", cls) }, el("div", { class: "fact-label t-label-medium" }, label), el("div", { class: "fact-value w700" }, value));
  const row = (label, value, actions) => splitRow([
    el("span", { class: "t-body-large" }, label),
    el("span", { class: "rule-value t-body-medium c-variant clamp-1" }, value), actions,
  ], { cls: classes("tile", actions && "has-actions") });
  const move = (step) => async () => {
    const names = rules.map((r) => r.name);
    names.splice(index + step, 0, ...names.splice(index, 1));
    await saveRuleOrder(names);
    onChanged();
  };
  const update = latest && button("更新", { variant: "filled", medium: true, icon: "sync", cls: "is-block", onclick: async () => {
    update.disabled = true;
    setLabel(update, "更新中");
    await installRule(name, false);
    onChanged();
  } });
  return el("div", { class: "rule-detail" },
    ruleAvatar(name, 128),
    el("div", { class: "rule-name w700" }, name),
    rule.baseUrl && el("div", { class: "t-body-large c-variant" }, hostOf(rule.baseUrl)),
    el("div", { class: "rule-actions" }, update,
      button("分享规则", { variant: latest ? "tonal" : "filled", medium: true, icon: "ios_share", onclick: () => shareRule(name) }),
      iconBtn("delete", { label: "删除规则", size: "medium", cls: "c-error", onclick: async () => { if (await deleteRules([name])) onChanged(true); } })),
    el("div", { class: "facts" },
      fact(latest ? "可更新到 " + latest : "版本", rule.version || "未知", latest && "bg-primary"),
      fact("搜索", modeName(rule.searchMode)),
      fact("选集", modeName(rule.chapterMode))),
    section({ title: "播放", rows: [
      row("展示顺序", index + 1 + " / " + rules.length, el("span", { class: "rule-move" },
        iconBtn("arrow_upward", { label: "上移", disabled: index === 0, onclick: move(-1) }),
        iconBtn("arrow_downward", { label: "下移", disabled: index === rules.length - 1, onclick: move(1) }))),
      row("广告过滤", rule.adBlocker ? "开" : "关"),
      row("反反爬虫", CAPTCHA_LABELS[rule.captchaType]),
      row("解析器", rule.useLegacyParser ? "简易" : "现代"),
      row("User-Agent", rule.userAgent || "默认"),
      row("Referer", rule.referer || "默认"),
    ] }));
}
function renderRuleDetail(page, params) {
  const { body } = settingsPage(page, { category: "/settings/rules", title: "", secondary: true, plain: true });
  let updates = new Map();
  const load = async (removed) => {
    if (removed) { goBack(); return; }
    try {
      const rules = await fetchJson("/api/plugins");
      if (!rules.some((r) => r.name === params.name)) { redirect("/settings/rules"); return; }
      const render = () => body.replaceChildren(ruleDetailView(rules, params.name, updates, load));
      if (!updates.size) render();
      updates = updatesOf(rules, await loadCatalog().catch(() => []));
      render();
    } catch (_) {
      body.replaceChildren(errorState({ title: "规则加载失败", message: "请检查网络连接后重试。", onRetry: () => load() }));
    }
  };
  body.append(loadingNode());
  load();
}

// ============================================================
// 规则仓库
// ============================================================
const CATALOG_SORTS = {
  lastUpdate: { label: "最近更新", menu: "按更新时间排序", compare: (a, b) => (b.lastUpdate || 0) - (a.lastUpdate || 0) },
  name: { label: "名称", menu: "按名称排序", compare: (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) },
};

function renderRuleShop(page) {
  let items = [];
  let installed = new Map();   // 规则名 → 已安装版本
  let loading = true;
  let failed = false;
  let mirror = true;
  let query = "";
  let sort = "lastUpdate";
  const busy = new Set();

  const searchBtn = iconBtn("search", { label: "搜索规则", onclick: () => { shell.setSearch(field); focusSoon(field.input); } });
  const options = iconBtn("tune", { label: "仓库选项", onclick: () => openMenu(options, [
    { icon: "refresh", label: "刷新列表", onclick: () => load(true) },
    { icon: "speed", label: "加速方式：" + modeLabel(RULE_MODES, mirror), onclick: switchMirror },
  ], { align: "end" }) });
  const spinner = el("span", { class: "bar-loader" }, loader(24));
  const shell = settingsPage(page, { category: "/settings/rules", title: "规则仓库", secondary: true, actions: [searchBtn, options, spinner] });
  const field = searchField({
    placeholder: "搜索规则或作者", onInput: (value) => { query = value.toLowerCase(); render(); },
    onClose: () => shell.setSearch(null),
  });

  function switchMirror() {
    chooseOption("规则仓库加速", RULE_MODES, mirror, async (value) => {
      try {
        await sendJson("PUT", "/api/settings", { enableGitProxy: value });
        mirror = value;
        load(true);
      } catch (_) { toast("切换规则仓库加速失败，请重试"); }
    });
  }
  const statusOf = (item) => !installed.has(item.name) ? "install" : isNewerVersion(item.version, installed.get(item.name)) ? "update" : "installed";
  const metaOf = (item) => [item.author, item.lastUpdate > 0 && isoDate(new Date(item.lastUpdate)), item.antiCrawlerEnabled && "含验证支持"].filter(Boolean);
  async function install(item, installing) {
    busy.add(item.name);
    render();
    if (await installRule(item.name, installing)) installed.set(item.name, item.version);
    busy.delete(item.name);
    render();
  }
  function actionOf(item, status) {
    if (busy.has(item.name)) return el("span", { class: "shop-state" }, loader(32));
    if (status === "installed") return el("span", { class: "shop-state c-variant", title: "已安装" }, iconNode("check"));
    const installing = status === "install";
    return iconBtn(installing ? "add" : "sync", { label: (installing ? "安装 " : "更新 ") + item.name, tone: installing ? "tonal" : "filled", size: 48, onclick: () => install(item, installing) });
  }
  function shopCard(item) {
    return el("div", { class: "shop-card" },
      el("div", { class: "shop-card-head" }, ruleAvatar(item.name, 56), actionOf(item, "install")),
      el("div", { class: "shop-card-title" }, el("span", { class: "t-title-medium w600 clamp-1" }, item.name), el("span", { class: "t-label-large c-variant" }, item.version)),
      el("div", { class: "t-body-medium c-variant clamp-1" }, metaOf(item).join(" · ")));
  }
  function shopRow(item, status) {
    return splitRow([ruleAvatar(item.name, 48), ruleTitle(item.name, [item.version, ...metaOf(item)].join(" · ")), actionOf(item, status)],
      { cls: classes("shop-row", status === "installed" && "is-installed") });
  }
  function shopSection([status, title, group], index) {
    const sorter = index === 0 && button(CATALOG_SORTS[sort].label, { variant: "text", trailingIcon: "arrow_drop_down", onclick: () => openMenu(sorter, Object.entries(CATALOG_SORTS).map(([key, s]) => ({
      label: s.menu, selected: key === sort, onclick: () => { sort = key; render(); },
    })), { align: "end" }) });
    return el("section", { class: "shop-section" },
      el("div", { class: "shop-head" }, el("div", { class: "section-title t-title-small" }, title + " · " + group.length), sorter),
      // 未安装的规则宽屏为卡片、窄屏为列表，两种都渲染由样式取舍
      status === "install" && el("div", { class: "shop-cards" }, group.map(shopCard)),
      el("div", { class: classes("split-list shop-rows", status === "install" && "is-narrow-only") }, group.map((item) => shopRow(item, status))));
  }
  function emptyBody() {
    if (loading) return loadingNode();
    if (failed) {
      return errorState({
        icon: "cloud_off", title: "无法访问规则仓库", retryLabel: "重新加载", onRetry: () => load(true),
        message: "请检查网络连接，或调整加速设置后重试。规则仓库加速：" + modeLabel(RULE_MODES, mirror),
        actions: [button("切换加速", { icon: "tune", onclick: switchMirror })],
      });
    }
    return emptyState(items.length ? { icon: "search_off", title: "没有符合条件的规则" } : { icon: "extension", title: "仓库暂无规则" });
  }
  function render() {
    const visible = items.filter((it) => it.name.toLowerCase().includes(query) || (it.author || "").toLowerCase().includes(query)).sort(CATALOG_SORTS[sort].compare);
    const sections = [["update", "可更新"], ["install", "未安装"], ["installed", "已安装"]]
      .map(([status, title]) => [status, title, visible.filter((it) => statusOf(it) === status)])
      .filter(([, , group]) => group.length);
    shell.setSubtitle([items.length && items.length + " 条规则", "默认仓库"].filter(Boolean).join(" · "));
    options.hidden = loading && items.length > 0;
    spinner.hidden = !options.hidden;
    const notice = failed && items.length > 0 && el("div", { class: "shop-notice t-body-small" }, "刷新失败，正在显示上次获取的规则");
    shell.body.replaceChildren(...[notice, ...(sections.length ? sections.map(shopSection) : [emptyBody()])].filter(Boolean));
  }
  async function load(refresh) {
    loading = true;
    failed = false;
    render();
    const [catalog, rules] = await Promise.all([loadCatalog(refresh).catch(() => null), fetchJson("/api/plugins").catch(() => [])]);
    installed = new Map(rules.map((r) => [r.name, r.version]));
    items = catalog || items;
    failed = !catalog;
    loading = false;
    render();
  }
  fetchJson("/api/settings").then((s) => { mirror = !!s.enableGitProxy; }).catch(() => {});
  load(false);
}
