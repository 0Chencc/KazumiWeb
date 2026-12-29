"use strict";

// ============================================================
// BBCode：标签成对才生效，落单的按原文输出
// ============================================================
const TEXT_SMILES = ["(=A=)", "(=w=)", "(-w=)", "(S_S)", "(=v=)", "(@_@)", "(=W=)", "(TAT)", "(T_T)", "(='=)", "(=3=)", "(= =')", "(=///=)", "(=.,=)", "(:P)", "(LOL)"];
const BB_TOKEN = new RegExp("\\[(/?)([a-zA-Z]+)(?:=([^\\]]*))?\\]|\\((bgm|BGM|musume_)(\\d+)\\)|(" +
  TEXT_SMILES.map((s) => s.replace(/[.()]/g, "\\$&")).join("|") + ")", "g");
const ANIMATED_SMILES = new Set([11, 23, 500, 501, 505, 515, 516, 517, 518, 519, 521, 522, 523]);

function smilePath(id) {
  const ext = ANIMATED_SMILES.has(id) ? ".gif" : ".png";
  if (id < 24) return "bgm/" + pad2(id) + ext;
  if (id < 126) return "tv/" + pad2(id - 23) + ".gif";
  return (id < 500 ? "tv_vs" : "tv_500") + "/bgm_" + id + ext;
}
function inlineImage(src, cls, onclick) {
  const img = el("img", { class: cls, src: bangumiImageUrl(src), loading: "lazy", referrerpolicy: "no-referrer", alt: "", onclick });
  img.addEventListener("error", () => img.remove());
  return img;
}
function smileNode(kind, id, text) {
  const path = text ? TEXT_SMILES.indexOf(text) + 1 + ".gif" : kind === "musume_" ? "musume/musume_" + pad2(id) + ".gif" : smilePath(id);
  return inlineImage("https://lain.bgm.tv/img/smiles/" + path, classes("smile", kind === "musume_" && "is-large"));
}

const isWebUrl = (url) => /^https?:\/\//i.test(url);
const plainText = (children) => children.map((c) => typeof c === "string" ? c : c.textContent).join("");
const linkNode = (href, children) => el("a", { href, target: "_blank", rel: "noopener noreferrer" }, children);
function styledSpan(property, value, children) {
  const node = el("span", {}, children);
  node.style[property] = value;
  return node;
}
function photoNode(children) {
  const src = plainText(children).trim();
  return isWebUrl(src) ? inlineImage(src, "bb-image", () => openImageViewer(src)) : children;
}
const BB_TAGS = {
  b: (children) => el("strong", {}, children),
  i: (children) => el("em", {}, children),
  u: (children) => el("u", {}, children),
  s: (children) => el("s", {}, children),
  quote: (children) => el("span", { class: "bb-quote" }, children, iconNode("format_quote")),
  mask: (children) => el("span", { class: "bb-mask", onclick: (ev) => ev.currentTarget.classList.toggle("is-open") }, children),
  size: (children, attr) => styledSpan("fontSize", Math.min(32, parseInt(attr, 10) || 14) + "px", children),
  color: (children, attr) => styledSpan("color", attr, children),
  url: (children, attr) => isWebUrl(attr || plainText(children)) ? linkNode(attr || plainText(children), children) : children,
  user: (children, attr) => attr ? linkNode("https://bangumi.tv/user/" + encodeURIComponent(attr), ["@", ...children]) : children,
  img: photoNode,
  photo: photoNode,
};

function bbcode(text) {
  const stack = [{ children: [] }];
  const top = () => stack[stack.length - 1];
  const push = (...nodes) => top().children.push(...nodes);
  const unwrap = () => { const open = stack.pop(); push(open.raw, ...open.children); };
  const closeTag = (tag, raw) => {
    if (!stack.some((open) => open.tag === tag)) { push(raw); return; }
    while (top().tag !== tag) unwrap();
    const { children, attr } = stack.pop();
    push(...[].concat(BB_TAGS[tag] ? BB_TAGS[tag](children, attr) : children));
  };
  let last = 0;
  for (const match of text.matchAll(BB_TOKEN)) {
    const [raw, slash, name, attr, smile, id, textSmile] = match;
    push(text.slice(last, match.index));
    last = match.index + raw.length;
    if (!name) push(smileNode(smile, Number(id), textSmile));
    else if (slash) closeTag(name.toLowerCase(), raw);
    else stack.push({ tag: name.toLowerCase(), attr, raw, children: [] });
  }
  push(text.slice(last));
  while (stack.length > 1) unwrap();
  return stack[0].children;
}

// ============================================================
// 讨论卡：分集评论与角色吐槽共用
// ============================================================
const PREVIEW_REPLIES = 2;

function displayName(user) { return user.nickname.trim() || user.username; }
function commentBody(content) {
  return content
    ? el("div", { class: "comment-body" }, bbcode(content))
    : el("div", { class: "comment-body c-variant is-deleted" }, "该评论已被删除");
}
function replyTile(reply) {
  return el("div", { class: "reply" },
    el("div", { class: "reply-head" }, avatar(reply.user.avatar, 24),
      el("div", { class: "clamp-1" },
        el("span", { class: "t-label-large w700" }, displayName(reply.user)),
        el("span", { class: "t-label-small c-variant tnum" }, " · " + commentTime(reply.createdAt)))),
    commentBody(reply.content));
}
function replyList(replies) {
  const node = el("div", { class: "replies" }, replies.slice(0, PREVIEW_REPLIES).map(replyTile));
  const count = replies.length - PREVIEW_REPLIES;
  if (count <= 0) return node;
  let extra = [];
  const label = el("span", { class: "clamp-1" });
  const toggle = el("button", { class: "reply-toggle sl t-label-large w600", type: "button", onclick: () => animateSize(node, () => setOpen(!extra.length)) },
    label, iconNode("expand_more", 18));
  const setOpen = (open) => {
    extra.forEach((n) => n.remove());
    extra = open ? replies.slice(PREVIEW_REPLIES).map(replyTile) : [];
    toggle.before(...extra);
    toggle.setAttribute("aria-expanded", String(open));
    label.textContent = open ? "收起回复" : "展开其余 " + count + " 条回复";
  };
  node.append(toggle);
  setOpen(false);
  return node;
}
function threadCard(thread) {
  return el("article", { class: "tonal-card thread" },
    el("div", { class: "thread-head" }, avatar(thread.user.avatar, 36),
      el("div", { class: "tile-body" },
        el("div", { class: "t-title-small w700 clamp-1" }, displayName(thread.user)),
        el("div", { class: "t-label-small c-variant tnum" }, commentTime(thread.createdAt))),
      thread.replies.length > 0 && el("span", { class: "reply-count t-label-small w700 tnum" }, iconNode("chat_bubble", 12), String(thread.replies.length))),
    commentBody(thread.content),
    thread.replies.length > 0 && replyList(thread.replies));
}
function threadBone() {
  return el("div", { class: "tonal-card thread" },
    el("div", { class: "thread-head" }, bone(36, 36, "50%"), el("div", { class: "text-bones" }, bone(88, 14), bone(56, 10))),
    textBones(2));
}

// ============================================================
// 懒加载内容：骨架 → 内容 / 空态 / 错误重试
// ============================================================
function lazyPane({ load, bones, render, empty, error, cls }) {
  const node = el("div", { class: classes("pane", cls) });
  const run = async () => {
    node.replaceChildren(bones());
    try {
      const data = await load();
      const isEmpty = Array.isArray(data) && !data.length;
      node.replaceChildren(isEmpty ? emptyState(empty) : render(data));
    } catch (_) {
      node.replaceChildren(errorState({ title: error, message: "请检查网络连接后重试。", onRetry: run }));
    }
  };
  run();
  return node;
}

// ============================================================
// 详情页
// ============================================================
const DETAIL_TABS = [
  { label: "概览", create: overviewPane },
  { label: "吐槽", create: reviewsPane },
  { label: "角色", create: charactersPane },
  { label: "关联", create: relationsPane },
  { label: "制作人员", create: staffPane },
];

function renderDetail(page, params) {
  const id = Number(params.id);
  let bangumi = bangumiPreview && bangumiPreview.id === id ? bangumiPreview : null;
  let pending = null;

  const collects = [true, false].map((iconOnly) => collectButton(id, { iconOnly, onChange: (type) => collects.forEach((b) => b.show(type)) }));
  const [barCollect, headCollect] = collects;
  barCollect.classList.add("docked-only");
  const barTitle = el("span", { class: "clamp-1" });
  const more = iconBtn("more_horiz", { label: "更多操作", onclick: () => openDetailMenu(more, bangumi) });
  const bar = appBar({ title: barTitle, back: true, actions: [barCollect, more], cls: "detail-bar" });
  const head = el("div", { class: "detail-head" });
  const body = el("div", { class: "detail-body" });
  const tabs = slidingTabs(DETAIL_TABS.map((t) => t.label), select, "is-underline detail-tabs t-title-small");
  page.append(bar, head, tabs, body,
    el("button", { class: "fab is-extended sl t-label-large", type: "button", onclick: startWatching }, iconNode("play_arrow"), "开始观看"));

  // 头部随页面滚走，最后 56px 内淡出；完全折叠后顶栏显示番名
  const collapseRange = () => head.offsetHeight - bar.offsetHeight;
  const syncHead = () => {
    const rest = collapseRange() - window.scrollY;
    head.style.opacity = Math.min(1, Math.max(0, rest / 56));
    page.node.classList.toggle("is-docked", rest <= 0);
  };
  page.on(window, "scroll", syncHead, { passive: true });

  const loadDetail = () => pending = pending || fetchJson("/api/bangumi/" + id).then((data) => {
    bangumi = Object.assign(bangumi || {}, data);
    renderHead(true);
    return bangumi;
  }).catch((e) => { pending = null; throw e; });

  function renderHead(loaded) {
    barTitle.textContent = titleOf(bangumi);
    head.replaceChildren(
      el("div", { class: "detail-backdrop" }, bangumi && image(coverOf(bangumi), "", true)),
      infoCard(bangumi, loaded, headCollect));
  }

  const ctx = { id, page, loadDetail };
  const panes = [];
  const scroll = tabScroll(collapseRange);
  let active = 0;
  function show(next) {
    active = next;
    tabs.select(next);
    panes[next] = panes[next] || DETAIL_TABS[next].create(ctx);
    body.replaceChildren(panes[next]);
  }
  function select(next) {
    const forward = next > active;
    scroll.change(active, next, () => show(next));
    slideIn(body, forward);
  }
  onSwipe(body, (step) => { if (DETAIL_TABS[active + step]) select(active + step); });

  let playedFrom = null;   // 进入播放页时所在的来源面板状态
  const openSources = (state) => openSourceSheet(bangumi, state, () => { playedFrom = state; });
  async function startWatching() {
    try {
      const [plugins] = await Promise.all([fetchJson("/api/plugins"), bangumi || loadDetail()]);
      if (plugins.length) openSources(createSourceSearch(bangumi, plugins));
      else toast("还没有规则，无法开始观看", { duration: 4000, action: { label: "添加规则", onclick: () => go("/settings/rules") } });
    } catch (_) {
      toast("加载失败，请检查网络连接后重试");
    }
  }

  page.onShow = () => {
    collects.forEach((b) => b.refresh());
    if (playedFrom) openSources(playedFrom);
    playedFrom = null;
  };
  renderHead(false);
  show(0);
}

function openDetailMenu(anchor, bangumi) {
  openMenu(anchor, [
    { label: "保存封面", disabled: !coverOf(bangumi), onclick: () => saveCover(bangumi) },
    { label: "复制标题", disabled: !titleOf(bangumi), onclick: () => copyText(titleOf(bangumi), "标题已复制") },
    { label: "外部打开", disabled: !bangumi, onclick: () => window.open("https://bangumi.tv/subject/" + bangumi.id, "_blank", "noopener") },
  ], { align: "end" });
}
// 图片源不允许跨域读取时退回新标签页打开，由用户自行保存
async function saveCover(bangumi) {
  const src = bangumiImageUrl(coverOf(bangumi));
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const name = titleOf(bangumi).replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
    const ext = blob.type.split("/")[1].replace("jpeg", "jpg");
    const link = el("a", { href: URL.createObjectURL(blob), download: name + "-" + bangumi.id + "." + ext });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    toast("封面已保存");
  } catch (_) {
    window.open(src, "_blank", "noopener");
  }
}

// ---- 信息卡 ----
// 评分 0–10 → 5 星，按比例填充
function ratingStars(score) {
  const row = (cls) => el("span", { class: cls }, Array.from({ length: 5 }, () => iconNode("star", 20)));
  const fill = row("stars-fill");
  fill.style.clipPath = "inset(0 " + (100 - score * 10) + "% 0 0)";
  return el("span", { class: "stars", role: "img", "aria-label": score + " 分" }, row("stars-base"), fill);
}
function ratingChart(bangumi) {
  const counts = Array.from({ length: 10 }, (_, i) => (bangumi.votesCount || [])[i] || 0);
  const max = Math.max(1, ...counts);
  return el("div", { class: "rating-chart" },
    el("div", { class: "rating-chart-title" }, "评分透视:"),
    el("div", { class: "rating-bars" }, counts.map((count, i) => el("div", { class: "rating-col" },
      el("div", { class: "rating-track" },
        el("div", { class: "rating-bar", style: "height:" + count / max * 100 + "%" },
          el("span", { class: "rating-tip t-label-medium" }, (bangumi.votes ? count / bangumi.votes * 100 : 0).toFixed(2) + "% (" + count + "人)"))),
      el("div", { class: "rating-tick" }, String(i + 1))))));
}
function infoMeta(bangumi) {
  const visible = !!pref("showRating", true);
  const masked = (value) => visible ? String(value) : "***";
  return el("div", { class: "info-facts" },
    el("div", {}, "放送开始:"),
    el("div", { class: "info-value" }, bangumi.airDate || "未定"),
    el("div", { class: "info-label" }, masked(bangumi.votes) + " 人评分:"),
    el("div", { class: "info-score" }, el("span", { class: "c-primary w700" }, masked(bangumi.ratingScore)), ratingStars(visible ? bangumi.ratingScore : 0)),
    el("div", { class: "info-label" }, "Bangumi Ranked:"),
    el("div", { class: "info-value" }, masked("#" + bangumi.rank)));
}
function infoMetaBones() {
  return el("div", { class: "info-facts text-bones" }, [72, 110, 88, 130, 104, 64].map((width, i) => bone(width, i % 2 ? 20 : 14)));
}
function infoCard(bangumi, loaded, collect) {
  return el("div", { class: "info-card" },
    el("h1", { class: "info-title t-headline-small clamp-2" }, titleOf(bangumi) || bone(200, 24)),
    el("div", { class: "info-main" },
      bangumi ? image(coverOf(bangumi), "info-cover", true) : el("div", { class: "info-cover" }, bone("100%", "100%", 0)),
      el("div", { class: "info-meta" }, loaded ? infoMeta(bangumi) : infoMetaBones(), collect),
      loaded && pref("showRating", true) && ratingChart(bangumi)));
}

// ---- 概览 ----
const TAG_PREVIEW = 12;

function overviewPane(ctx) {
  const node = el("div", { class: "pane overview" });
  const run = async () => {
    node.replaceChildren(overviewBones());
    try {
      const bangumi = await ctx.loadDetail();
      node.replaceChildren(
        el("h2", {}, "简介"), summaryBlock(bangumi.summary),
        el("h2", {}, "标签"), tagList(bangumi.tags));
    } catch (_) {
      node.replaceChildren(mirrorErrorState(run));
    }
  };
  run();
  return node;
}
function overviewBones() {
  return el("div", {}, el("h2", {}, bone(50, 18)), textBones(7), el("h2", {}, bone(50, 18)),
    el("div", { class: "chips" }, Array.from({ length: 4 }, () => bone(72, 32, 8))));
}
// 超过 7 行时折叠
function summaryBlock(text) {
  const content = el("div", {}, text);
  const clip = el("div", { class: "summary" }, content);
  const toggle = button("加载更多", { variant: "text", onclick: () => animateSize(clip, () => setLabel(toggle, node.classList.toggle("is-open") ? "加载更少" : "加载更多")) });
  const node = el("div", { class: "summary-block" }, clip, toggle);
  new ResizeObserver(() => node.classList.toggle("is-long", content.offsetHeight > 141)).observe(content);
  return node;
}
function tagList(tags) {
  const node = el("div", { class: "chips" });
  const chipOf = (tag) => chip(tag.name, { count: tag.count, onclick: () => go("/search", { tag: tag.name }) });
  node.append(...tags.slice(0, TAG_PREVIEW).map(chipOf));
  if (tags.length > TAG_PREVIEW) {
    node.append(chip("更多 +", { cls: "c-primary", onclick: (ev) => ev.currentTarget.replaceWith(...tags.slice(TAG_PREVIEW).map(chipOf)) }));
  }
  return node;
}

// ---- 吐槽 ----
function reviewRow(review) {
  return el("div", { class: "review" },
    el("div", { class: "review-head" }, avatar(review.user.avatar, 40),
      el("div", { class: "tile-body" }, el("div", {}, displayName(review.user)), el("div", {}, commentTime(review.updatedAt))),
      ratingStars(review.rate)),
    el("div", { class: "review-text" }, review.comment));
}
function reviewBone() {
  return el("div", { class: "review is-bone" }, el("div", { class: "review-head" }, bone(36, 36, "50%"), el("div", { class: "text-bones" }, bone(80, 14), bone(60, 14))), textBones(2));
}
function reviewsPane(ctx) {
  const list = el("div", { class: "reviews" });
  const status = el("div", {});
  const node = el("div", { class: "pane" }, list, status);
  let count = 0;
  let busy = false;
  let exhausted = false;
  const load = async () => {
    if (busy || exhausted) return;
    busy = true;
    if (!count) status.replaceChildren(...Array.from({ length: 4 }, reviewBone));
    try {
      const { items, total } = await fetchJson("/api/bangumi/" + ctx.id + "/comments?offset=" + count);
      count += items.length;
      exhausted = !items.length || count >= total;
      list.append(...items.map(reviewRow));
      status.replaceChildren(...(count ? [] : [emptyState({ icon: "chat_bubble", title: "暂无吐槽" })]));
    } catch (_) {
      if (!count) status.replaceChildren(errorState({ title: "评论加载失败", message: "请检查网络连接后重试。", onRetry: load }));
    }
    busy = false;
  };
  ctx.page.onScrollEnd(200, () => { if (node.isConnected && count) load(); });
  load();
  return node;
}

// ---- 角色 / 制作人员 ----
function personRow({ image: src, name, subtitle, note, onclick }) {
  return el(onclick ? "button" : "div", { class: classes("person", subtitle && "is-two-line", onclick && "sl"), type: onclick ? "button" : null, onclick },
    avatar(src, 40),
    el("span", { class: "tile-body" },
      el("span", { class: "tile-title t-body-large clamp-1" }, name),
      subtitle && el("span", { class: "tile-desc t-body-medium c-variant" }, subtitle)),
    el("span", { class: "t-label-small c-variant" }, note));
}
function personBones(count) {
  return el("div", {}, Array.from({ length: count }, () => el("div", { class: "person is-two-line" }, bone(36, 36, "50%"), el("span", { class: "text-bones" }, bone(100, 16), bone(80, 14)))));
}
function charactersPane(ctx) {
  return lazyPane({
    load: async () => (await fetchJson("/api/bangumi/" + ctx.id + "/characters")).characters,
    bones: () => personBones(4),
    render: (characters) => el("div", {}, characters.map((character) => personRow({
      image: character.image, name: character.name, note: character.relation,
      subtitle: character.actors.length > 0 && character.actors[0].name, onclick: () => openCharacterSheet(character),
    }))),
    empty: { icon: "people", title: "暂无角色信息" },
    error: "角色列表加载失败",
  });
}
function staffPane(ctx) {
  return lazyPane({
    load: async () => (await fetchJson("/api/bangumi/" + ctx.id + "/staff")).items,
    bones: () => personBones(8),
    render: (staff) => el("div", {}, staff.map((person) => personRow({
      image: person.image, name: person.name, subtitle: person.nameCN, note: person.positions.length > 0 && person.positions[0].type,
    }))),
    empty: { icon: "groups", title: "暂无制作人员信息" },
    error: "制作人员加载失败",
  });
}

// ---- 关联 ----
function relationCard({ relation, bangumi }) {
  return el("button", { class: "relation sl", type: "button", onclick: () => openDetail(bangumi) },
    image(coverOf(bangumi), "relation-cover"),
    el("span", { class: "relation-text" },
      el("span", { class: "t-title-small w600 clamp-2" }, titleOf(bangumi)),
      el("span", { class: "t-title-small w600 c-primary clamp-1" }, relation)));
}
function relationsPane(ctx) {
  return lazyPane({
    load: async () => (await fetchJson("/api/bangumi/" + ctx.id + "/relations")).items,
    bones: () => el("div", { class: "relations" }, bone("100%", 108, 14)),
    render: (items) => el("div", { class: "relations" }, items.map(relationCard)),
    empty: { icon: "account_tree", title: "暂无关联条目" },
    error: "关联条目加载失败",
  });
}

// ============================================================
// 人物面板
// ============================================================
const QUICK_FIELDS = ["性别", "生日", "年龄", "身高", "体重", "血型"];

function infoField(label, value) {
  return el("div", {}, el("div", { class: "t-label-large c-variant" }, label), el("div", { class: "field-value t-body-large" }, value));
}
function characterPortrait(src) {
  if (!src) return el("div", { class: "tonal-card" }, emptyState({ icon: "person", title: "暂无人物图片", compact: true }));
  return el("button", { class: "portrait sl", type: "button", onclick: () => openImageViewer(src) },
    image(src, "", true),
    el("span", { class: "portrait-foot t-label-large c-primary" }, iconNode("zoom_in", 20), "查看原图"));
}
function characterInfo(character, entry) {
  const fields = character.infobox.filter((f) => f.key !== "引用来源");
  const quick = fields.filter((f) => QUICK_FIELDS.includes(f.key)).slice(0, 4);
  const more = fields.filter((f) => f.key !== "简体中文名" && !quick.includes(f));
  const original = character.name || entry.name;
  const name = (fields.find((f) => f.key === "简体中文名") || {}).value || entry.name || original;
  const actors = [...new Set(entry.actors.map((a) => a.name.trim()).filter(Boolean))];
  return el("div", { class: "character" },
    el("div", { class: "character-top" },
      characterPortrait(character.image),
      el("div", { class: "character-profile" },
        el("div", { class: "tonal-card" },
          entry.relation && el("div", { class: "character-relation t-label-large bg-secondary" }, entry.relation),
          el("div", { class: "t-headline-small w700" }, name),
          original !== name && el("div", { class: "character-original c-variant" }, original),
          actors.length > 0 && el("div", { class: "character-actors" }, infoField("配音", actors.join(" / ")))),
        quick.length > 0 && section({ title: "基本资料", body: el("div", { class: "field-grid" }, quick.map((f) => infoField(f.key, f.value))) }))),
    character.summary && section({ title: "人物简介", body: el("div", { class: "character-summary t-body-large" }, character.summary) }),
    more.length > 0 && section({ title: "更多资料", rows: more.map((f) => splitRow(infoField(f.key, f.value), { cls: "field-row" })) }),
    !fields.length && !character.summary && el("div", { class: "tonal-card" }, emptyState({ icon: "person", title: "暂无人物资料", compact: true })));
}
function openCharacterSheet(entry) {
  const panes = [
    { label: "资料", create: () => lazyPane({
      load: () => fetchJson("/api/bangumi/character/" + entry.id),
      bones: () => el("div", {}, bone("100%", 300, 28), textBones(5)),
      render: (character) => characterInfo(character, entry),
      error: "人物资料加载失败",
    }) },
    { label: "吐槽", create: () => lazyPane({
      load: async () => (await fetchJson("/api/bangumi/character/" + entry.id + "/comments")).items,
      bones: () => el("div", {}, threadBone(), threadBone(), threadBone()),
      render: (threads) => el("div", {}, threads.map(threadCard)),
      empty: { icon: "chat_bubble", title: "还没有评论" },
      error: "人物吐槽加载失败",
    }) },
  ];
  openSheet({ title: entry.name.trim() || "人物", height: "75%", cls: "is-fixed" }, (body, close, ctl) => {
    const show = (i) => {
      panes[i].node = panes[i].node || panes[i].create();
      body.replaceChildren(panes[i].node);
      body.scrollTop = 0;
    };
    ctl.pinned.append(connectedGroup(panes.map((p, i) => ({ value: i, label: p.label })), 0, show));
    show(0);
  });
}

// ============================================================
// 播放来源面板：分组折叠，第一个有结果的来源自动展开预览
// ============================================================
const SOURCE_STATUS = { pending: "检索中…", empty: "无结果", error: "检索失败", captcha: "需要验证" };
// 浏览器对同一主机最多 6 条连接，检索占满会卡住其他请求
const SEARCH_CONCURRENCY = 5;
// 本次会话中检索到过结果的规则
const verifiedSources = new Set();

async function searchSource(plugin, keyword, signal) {
  try {
    const { items } = await fetchJson("/api/search?" + new URLSearchParams({ plugin: plugin.name, keyword }), { signal });
    const unique = [...new Map(items.map((it) => [it.src, it])).values()];
    if (unique.length) verifiedSources.add(plugin.name);
    return { status: unique.length ? "success" : "empty", items: unique };
  } catch (e) {
    return { status: e.status === 423 ? "captcha" : "error", items: [] };
  }
}

// 检索状态独立于面板：进入播放页时面板随之关闭，返回后按原状态恢复，可直接换下一个来源
function createSourceSearch(bangumi, plugins) {
  const keyword = titleOf(bangumi);
  return {
    keyword, expandHandled: false, scrollTop: 0,
    groups: plugins.map((plugin) => ({ plugin, keyword, status: "pending", items: [], display: "collapsed", turn: 0 })),
  };
}

function openSourceSheet(bangumi, state, onPlay) {
  const { groups } = state;
  const lifetime = new AbortController();
  let sheet = null;

  function describe() {
    const pending = groups.filter((g) => g.status === "pending").length;
    const results = groups.reduce((sum, g) => sum + g.items.length, 0) + " 个结果";
    sheet.setDesc(pending
      ? "检索中 " + (groups.length - pending) + "/" + groups.length + " · " + results
      : groups.length + " 个来源 · " + results);
  }
  function paint(group) {
    const open = group.display !== "collapsed";
    group.toggle.setAttribute("aria-expanded", String(open));
    group.statusText.textContent = SOURCE_STATUS[group.status] || group.items.length + " 个结果";
    group.content.replaceChildren(...(open ? groupContent(group) : []));
    describe();
  }
  const update = (group) => animateSize(group.content, () => paint(group));
  function setDisplay(group, display) {
    state.expandHandled = true;
    group.display = display;
    update(group);
  }
  async function search(group, keyword) {
    if (lifetime.signal.aborted) return;
    const turn = ++group.turn;
    Object.assign(group, { keyword, status: "pending", items: [] });
    update(group);
    const result = await searchSource(group.plugin, keyword, lifetime.signal);
    if (lifetime.signal.aborted || turn !== group.turn) return;
    Object.assign(group, result);
    if (!state.expandHandled && result.items.length) setDisplay(group, "preview");
    else update(group);
  }
  const retry = (group) => search(group, group.keyword);
  const verify = (group) => verifySource(group.plugin, group.keyword, () => retry(group));
  const openSite = (group) => window.open(group.plugin.searchUrl.replaceAll("@keyword", encodeURIComponent(group.keyword)), "_blank", "noopener");
  const editKeyword = (group) => openKeywordDialog(group.plugin, group.keyword, (keyword) => {
    if (!bangumi.alias.includes(keyword)) bangumi.alias.push(keyword);
    search(group, keyword);
  });
  const pickAlias = (group) => openAliasDialog(group.plugin, bangumi.alias, (alias) => search(group, alias));

  function buildGroup(group) {
    group.statusText = el("span", { class: "t-label-medium" });
    group.toggle = el("button", { class: "source-toggle sl", type: "button", onclick: () => setDisplay(group, group.display === "collapsed" ? "preview" : "collapsed") },
      el("span", { class: "source-name t-label-large" }, group.plugin.name), group.statusText, iconNode("expand_more", 20));
    group.content = el("div", { class: "source-content" });
    const more = iconBtn("more_horiz", { label: group.plugin.name + " 的更多操作", onclick: () => openMenu(more, [
      { label: "修改此来源的检索词", onclick: () => editKeyword(group) },
      { label: "使用别名检索此来源", onclick: () => pickAlias(group) },
      { label: "重新检索此来源", onclick: () => retry(group) },
      { label: "在浏览器中打开", onclick: () => openSite(group) },
    ], { align: "end" }) });
    return group.node = el("section", { class: "source-group" }, el("div", { class: "source-head" }, group.toggle, more), group.content);
  }
  function groupContent(group) {
    const keyword = group.keyword !== state.keyword && el("div", { class: "source-keyword t-body-small c-variant" }, "检索词：" + group.keyword);
    const body = group.status === "success" ? resultList(group) : splitList([splitRow(statusContent(group), { cls: "source-status" })]);
    return [keyword, body].filter(Boolean);
  }
  function statusContent(group) {
    if (group.status === "pending") return el("div", { class: "source-searching" }, loader(20), "正在检索…");
    if (group.status === "empty") {
      return emptyState({
        icon: "search_off", title: "没有找到匹配结果", compact: true,
        actions: [button("修改检索词", { onclick: () => editKeyword(group) }), button("使用别名", { variant: "text", onclick: () => pickAlias(group) })],
      });
    }
    return group.status === "captcha"
      ? sourceIssue(group, { icon: "verified_user", title: "需要验证", hint: "完成网站验证后继续检索。", action: "进行验证", onclick: () => verify(group) })
      : sourceIssue(group, { icon: "error_outline", title: "检索失败", hint: "可以重试，或打开网站检查是否可用。", action: "重试", onclick: () => retry(group) });
  }
  function sourceIssue(group, issue) {
    return el("div", { class: classes("source-issue", group.status === "error" && "is-error") },
      iconNode(issue.icon, 20),
      el("div", {}, el("div", { class: "w500" }, issue.title), el("div", { class: "source-hint t-body-small c-variant" }, issue.hint)),
      el("div", { class: "source-actions" },
        button(issue.action, { plain: true, onclick: issue.onclick }),
        button("打开网站", { variant: "text", onclick: () => openSite(group) })));
  }
  function resultList(group) {
    const expanded = group.display === "expanded";
    const rows = (expanded ? group.items : group.items.slice(0, 1)).map((item) => splitRow(
      [el("span", { class: "tile-body t-body-large" }, item.name), iconNode("play_arrow")],
      { cls: "source-result", onclick: async () => { if (await playSource(group.plugin, item, bangumi)) onPlay(); } }));
    if (group.items.length > 1) {
      rows.push(splitRow([expanded ? "收起全部条目" : "展开全部 " + group.items.length + " 个结果", iconNode(expanded ? "unfold_less" : "expand_more", 20)], {
        cls: "source-more t-label-large",
        onclick: () => {
          if (expanded) group.node.scrollIntoView({ block: "start" });
          setDisplay(group, expanded ? "collapsed" : "expanded");
        },
      }));
    }
    return splitList(rows);
  }

  openSheet({ title: "播放来源", height: "88%", compact: true, cls: "is-fixed", onClose: () => lifetime.abort() }, (body, close, ctl) => {
    sheet = ctl;
    body.append(...groups.map(buildGroup));
    groups.forEach(paint);
    body.scrollTop = state.scrollTop;
    body.addEventListener("scroll", () => { state.scrollTop = body.scrollTop; }, { passive: true });
    const queue = groups.filter((group) => group.status === "pending");
    const work = async () => { while (queue.length) await retry(queue.shift()); };
    for (let i = 0; i < SEARCH_CONCURRENCY; i++) work();
  });
}

function openKeywordDialog(plugin, keyword, onSubmit) {
  openDialog({ title: "修改检索词" }, (body, close) => {
    const submit = () => {
      const value = field.input.value.trim();
      if (!value) return;
      close();
      onSubmit(value);
    };
    const field = textField({ label: "检索关键词", value: keyword, outlined: true, helper: "仅检索来源：" + plugin.name, onSubmit: submit });
    body.append(field);
    focusSoon(field.input, true);
    return [button("取消", { variant: "text", onclick: close }), button("检索", { variant: "text", onclick: submit })];
  });
}
function openAliasDialog(plugin, aliases, onPick) {
  if (!aliases.length) { toast("无可用别名，试试修改检索关键词"); return; }
  openDialog({ label: "别名检索", cls: "is-wide is-list" }, (body, close) => {
    body.append(
      el("div", { class: "dialog-list-head" }, el("div", { class: "t-title-large" }, "别名检索"), el("div", {}, "仅检索来源：" + plugin.name)),
      ...aliases.map((alias) => el("button", { class: "dialog-list-row sl t-body-large", type: "button", onclick: () => { close(); onPick(alias); } }, alias)));
    return [];
  });
}

// 居中的加载卡片；点遮罩或按 Esc 取消
function openLoading(message) {
  const controller = new AbortController();
  const card = el("div", { class: "loading-card" }, loader(), el("div", { class: "t-body-large" }, message));
  return { signal: controller.signal, close: openScrim("is-dialog", card, () => controller.abort()) };
}
// 上次看到的集优先，否则第一条线路第一集；返回是否已进入播放页
async function playSource(plugin, result, bangumi) {
  const loading = openLoading("正在获取播放列表");
  try {
    const { roads, last } = await fetchPlaylist({ plugin: plugin.name, src: result.src, bid: bangumi.id }, loading.signal);
    const road = last && roads[last.road] ? last.road : roads.findIndex((it) => it.episodes.length);
    const { episodes } = roads[road];
    const index = last && last.road === road && episodes[last.episode - 1] ? last.episode - 1 : 0;
    go("/play", episodeParams({ plugin: plugin.name, src: result.src, bid: bangumi.id, title: titleOf(bangumi) }, road, index, episodes[index]));
    return true;
  } catch (_) {
    if (!loading.signal.aborted) toast("未能获取播放列表，请重试或选择其他结果");
    return false;
  } finally {
    loading.close();
  }
}

// ============================================================
// 网站验证：图片验证码由用户输入，其余类型由服务端自动完成
// ============================================================
const IMAGE_CAPTCHA = 1;
// 刚通过验证就检索容易触发限频
const VERIFIED_DELAY = 3000;

function openVerifyDialog(plugin, title, onClose, builder) {
  return openDialog({ label: title, cls: "is-verify", onClose }, (body, close) => {
    body.append(
      el("div", { class: "verify-source t-label-large" }, iconNode("verified_user", 20), plugin.name),
      el("div", { class: "verify-title t-headline-small" }, title));
    return builder(body, close) || [];
  });
}
function verifySource(plugin, keyword, onDone) {
  let settled = false;
  // 中途取消也保存页面已发放的 Cookie 再重试：部分网站加载时即放行
  const cancel = async () => {
    if (settled) return;
    await sendJson("POST", "/api/captcha/cancel").catch(() => {});
    onDone();
  };
  const succeed = (close) => {
    settled = true;
    close();
    const closeSuccess = openVerifyDialog(plugin, "验证通过", null, (body) => {
      body.append("即将自动继续检索。", el("div", { class: "verify-passed bg-primary" }, iconNode("check", 32)));
    });
    setTimeout(() => { closeSuccess(); onDone(); }, VERIFIED_DELAY);
  };
  const start = () => sendJson("POST", "/api/captcha/start", { plugin: plugin.name, keyword });
  if (plugin.captchaType === IMAGE_CAPTCHA) openCaptchaDialog(plugin, start, succeed, cancel);
  else openAutoVerifyDialog(plugin, start, succeed, cancel);
}
function openAutoVerifyDialog(plugin, start, succeed, cancel) {
  let open = true;
  openVerifyDialog(plugin, "正在验证", () => { open = false; cancel(); }, (body, close) => {
    body.append("正在等待网站响应，通过后会自动继续检索。", el("div", { class: "verify-waiting" }, loader(72)));
    start().then(() => { if (open) succeed(close); }).catch(() => {
      if (!open) return;
      close();
      toast("验证失败，请稍后重试");
    });
    return [button("返回来源", { variant: "text", onclick: close })];
  });
}
function openCaptchaDialog(plugin, start, succeed, cancel) {
  openVerifyDialog(plugin, "输入验证码", cancel, (body, close) => {
    const stage = el("div", { class: "verify-stage" });
    const field = textField({ label: "验证码", outlined: true, onSubmit: submit });
    const form = el("div", { class: "verify-form" }, button("换一张", { variant: "text", icon: "refresh", onclick: () => load() }), field);
    const confirm = button("验证", { variant: "filled", onclick: submit });
    const show = (ready, ...content) => {
      stage.replaceChildren(...content);
      form.hidden = !ready;
      confirm.disabled = !ready;
      if (ready) focusSoon(field.input);
    };
    const reloadButton = () => button("重新加载", { variant: "text", icon: "refresh", onclick: () => load() });
    async function load(error) {
      show(false, loader(40), "正在加载验证码…");
      field.input.value = "";
      field.setError(error);
      try {
        const data = await start();
        if (data.status === "verified") { succeed(close); return; }
        const picture = el("img", { class: "verify-image", src: data.image, alt: "验证码图片", referrerpolicy: "no-referrer" });
        picture.addEventListener("error", () => show(false, iconNode("broken_image"), "验证码图片无法显示", reloadButton()));
        show(true, picture);
      } catch (e) {
        show(false, iconNode("broken_image"), e.status === 504 ? "暂时没有获取到验证码" : "验证码加载失败", reloadButton());
      }
    }
    async function submit() {
      const code = field.input.value.trim();
      if (!code) { field.setError("请输入图片中的字符"); field.input.focus(); return; }
      const picture = [...stage.childNodes];
      show(false, loader(40), "正在等待验证结果…");
      setLabel(confirm, "验证中…");
      try {
        const { ok } = await sendJson("POST", "/api/captcha/submit", { plugin: plugin.name, code });
        if (ok) succeed(close);
        else load("验证未通过，请重新输入");
      } catch (_) {
        show(true, ...picture);
        field.setError("未能提交，请重试");
      }
      setLabel(confirm, "验证");
    }
    body.append(stage, form);
    load();
    return [button("返回来源", { variant: "text", onclick: close }), confirm];
  });
}
