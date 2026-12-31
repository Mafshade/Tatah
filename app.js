import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const $ = (s, root = document) => root.querySelector(s);
const app = $("#app");
let db, me = null, sort = "Hot", term = "", replyTo = null, turn = 0, toastTimer;
let picked = null; // photo waiting to be sent: { blob, url }
const cache = new Map();   // pages already seen, so they open instantly
const known = new Map();   // posts already loaded
let outbox = [];           // posts and comments still being sent
const positions = new Map();
let blocked = new Set();
let painted = "", utab = "Posts", navigated = false, commList = null, shownRoute = null, voteChain = Promise.resolve(), ready;
const dbReady = new Promise((done) => (ready = done));
const store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const paths = {
  up: '<path d="M12 4l9 15H3z"/>', down: '<path d="M12 20L3 5h18z"/>',
  comment: '<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  like: '<path d="M7 11v9H4v-9zM7 11l4-8c2 0 3 1 3 3l-1 4h6c1.300 0 2.200 1.200 1.900 2.400l-1.700 6c-.3 1-1.200 1.600-2.200 1.600H7"/>',
  mask: '<path d="M3 8c3-2 6-1 9 0 3-1 6-2 9 0 0 6-2 9-5 9-2 0-2.500-2-4-2s-2 2-4 2c-3 0-5-3-5-9z"/><path d="M7 11h2M15 11h2"/>',
  send: '<path d="M4 4l17 8-17 8 3-8zM7 12h14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  heart: '<path d="M12 20s-8-4.6-8-10.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8 2.500C20 15.400 12 20 12 20z"/>',
  share: '<path d="M14 5l6 6-6 6v-4c-6 0-9 2-10 6 0-7 3-10 10-10z"/>',
  bookmark: '<path d="M6 4h12v16l-6-4-6 4z"/>', flag: '<path d="M5 21V4h13l-2 4 2 4H5"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  shield: '<path d="M12 3l8 3v6c0 4.500-3.500 8-8 9-4.500-1-8-4.500-8-9V6z"/>',
  chart: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  eye: '<path d="M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  poll: '<path d="M4 6h10M4 12h16M4 18h7"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
  edit: '<path d="M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', plus: '<path d="M12 5v14M5 12h14"/>',
};
const icon = (n) => `<svg class="i ${n}" viewBox="0 0 24 24" aria-hidden="true">${paths[n]}</svg>`;
const shapes = new Map(); // remembered photo shapes, so the page doesn't jump while they load
document.addEventListener("load", (e) => { const i = e.target; if (i.tagName === "IMG" && i.naturalWidth) shapes.set(i.getAttribute("src"), `${i.naturalWidth}/${i.naturalHeight}`); }, true);
const mentions = (text) => esc(text).replace(/(^|\s)@([A-Za-z0-9_]{3,20})/g, '$1<a class="at" href="#/u/$2">@$2</a>');
// Readable post addresses, e.g. /p/12/who-wins-tonight (the number keeps each one unique)
const slug = (t) => String(t ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
const postUrl = (p) => `/p/${p.id}${slug(p.title) ? "/" + slug(p.title) : ""}`;
const here = () => location.pathname + location.hash;
const frame = (url, alt = "Attached photo") => url ? `<div class="photo"><img src="${esc(url)}" alt="${esc(alt)}" ${shapes.has(url) ? `style="aspect-ratio:${shapes.get(url)}"` : ""} decoding="async"></div>` : "";
// Swap in new content but reuse photos already on screen (no flashing)
function swap(box, content) {
  const old = new Map([...box.querySelectorAll(".photo img")].map((i) => [i.getAttribute("src"), i]));
  content.querySelectorAll(".photo img").forEach((i) => { const kept = old.get(i.getAttribute("src")); if (kept) { old.delete(i.getAttribute("src")); i.replaceWith(kept); } });
  box.replaceChildren(...content.childNodes);
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ok = ({ data, error }) => { if (error) throw error; return data; };
const like = (s) => s.replace(/[%_\\]/g, "\\$&");
const ago = (t) => {
  const m = Math.floor((Date.now() - new Date(t)) / 60000);
  return m < 1 ? "now" : m < 60 ? m + "m" : m < 1440 ? Math.floor(m / 60) + "h" : Math.floor(m / 1440) + "d";
};

// Turn technical errors into plain sentences
function friendly(e) {
  const m = String(e?.message || e);
  const table = [
    [/rate limit|too many|security purposes/i, "Too many emails or attempts just now. Please wait a while and try again."],
    [/invalid login/i, "Wrong email or password."],
    [/email not confirmed/i, "Please confirm your email first. Check your inbox and spam."],
    [/already registered/i, "That email already has an account. Log in instead."],
    [/database error saving/i, "That username is taken. Try another."],
    [/failed to fetch|network|load failed/i, "No connection. Check your internet and try again."],
    [/duplicate key/i, "That name is already taken."],
    [/row-level security|permission denied/i, "You're not allowed to do that."],
    [/jwt|session/i, "Your session ended. Please log in again."],
  ];
  return table.find(([r]) => r.test(m))?.[1] || m;
}
function toast(text, bad = false) {
  const t = $("#toast");
  clearTimeout(toastTimer);
  t.className = bad ? "bad" : "";
  t.innerHTML = `<span>${esc(text)}</span><button data-act="closetoast" aria-label="Close">${icon("close")}</button>`;
  t.hidden = false;
  toastTimer = setTimeout(() => (t.hidden = true), bad ? 7000 : 3000);
}
const fail = (e) => { console.error(e); toast(friendly(e), true); };

const avatar = (name) => name ? `<span class="avatar">${esc(name[0].toUpperCase())}</span>` : '<span class="avatar anon">?</span>';
const who = (name) => (name ? `<a href="#/u/${esc(name)}">u/${esc(name)}</a>` : "Anonymous");

/* ---------- Data helpers ---------- */
async function marks(posts) {
  const empty = { votes: {}, saved: new Set(), own: new Set(), liked: new Set() };
  if (!me || !posts.length) return empty;
  const ids = posts.map((p) => p.id);
  const [v, s, a, l] = await Promise.all([
    db.from("votes").select("post_id,value").eq("user_id", me.id).in("post_id", ids),
    db.from("saves").select("post_id").eq("user_id", me.id).in("post_id", ids),
    db.from("anon_posts").select("post_id").in("post_id", ids),
    db.from("likes").select("post_id").eq("user_id", me.id).in("post_id", ids),
  ]);
  return { votes: Object.fromEntries(ok(v).map((x) => [x.post_id, x.value])), saved: new Set(ok(s).map((x) => x.post_id)), own: new Set(ok(a).map((x) => x.post_id)), liked: new Set(ok(l).map((x) => x.post_id)) };
}
const communities = async () => [...(commList ??= ok(await db.from("community_list").select("*").order("members", { ascending: false }).order("name")))];
const joined = async () => (me ? ok(await db.from("memberships").select("community").eq("user_id", me.id)).map((x) => x.community) : []);

/* ---------- Views ---------- */
// Poll results show only after you've voted, so they don't sway the choice
let myPolls = store.get("tatah_polls") || {};
function pollInner(p, choice = myPolls[p.id]) {
  const counts = p.poll_counts, sum = counts.reduce((a, b) => a + b, 0), voters = p.poll_voters || sum;
  const votes = `${voters} ${voters === 1 ? "vote" : "votes"}`;
  if (choice == null) {
    const act = p.poll_multi ? "pollpick" : "pollvote";
    return (p.poll_multi ? '<div class="mute">Pick all that apply, then tap Vote</div>' : "")
      + p.poll_options.map((o, i) => `<button class="choice" data-act="${act}" data-id="${p.id}" data-v="${i}"${p.poll_multi ? ' aria-pressed="false"' : ""}>${esc(o)}</button>`).join("")
      + (p.poll_multi ? `<button class="solid" data-act="pollsubmit" data-id="${p.id}">Vote</button>` : "")
      + `<div class="mute">${votes} · No account needed</div>`;
  }
  const mine = [].concat(choice);
  return p.poll_options.map((o, i) => {
    const pct = voters ? Math.round((counts[i] / voters) * 100) : 0;
    return `<div class="result ${mine.includes(i) ? "mine" : ""}"><i style="width:${pct}%"></i><span>${esc(o)}${mine.includes(i) ? " ✓" : ""}</span><b>${pct}%</b></div>`;
  }).join("") + `<div class="mute">${votes}${p.poll_multi ? " · People could pick several" : ""} · Opinion poll, not a scientific survey</div><div class="row"><button data-act="pollcard" data-id="${p.id}">${icon("download")}Result card</button><button data-act="share" data-id="${p.id}">${icon("share")}Share poll</button></div>`;
}
const pollBox = (p) => p.poll_options?.length ? `<div class="pollbox" data-poll="${p.id}">${pollInner(p)}</div>` : "";

// Live rooms: upcoming, then live, then ended
const when = (t) => new Date(t).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
function roomState(start, end) {
  const now = Date.now(), wait = new Date(start) - now;
  if (now > new Date(end)) return ["ended", "Event ended"];
  if (wait <= 0) return ["on", "LIVE NOW"];
  const s = Math.ceil(wait / 1000), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
  return ["soon", "Starts in " + (d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`)];
}
const badge = (p) => {
  if (!p.starts_at) return "";
  const [state, label] = roomState(p.starts_at, p.ends_at);
  return `<div class="event ${state}" data-start="${p.starts_at}" data-end="${p.ends_at}">${icon("clock")}<b>${label}</b><span>${when(p.starts_at)}</span></div>`;
};
function tick() {
  document.querySelectorAll(".event").forEach((x) => {
    const [state, label] = roomState(x.dataset.start, x.dataset.end);
    x.className = "event " + state;
    x.querySelector("b").textContent = label;
  });
  const form = $("#comment[data-id]"), room = $("#content .event");
  if (!form || !room) return;
  const closed = !room.classList.contains("on"), box = $("textarea", form);
  box.disabled = closed;
  box.placeholder = !closed ? "Add a comment" : room.classList.contains("soon") ? "Comments open when the event starts" : "This room has ended";
  $("button.solid", form).disabled = closed || !!form.dataset.busy;
}
setInterval(tick, 1000);
// While a room is live, new comments arrive on their own
setInterval(() => { if (db && !document.hidden && $("#content .event.on") && !$("dialog, #sheet")) render(true); }, 8000);

function card(p, m, full = false) {
  const v = m.votes[p.id];
  const mine = me && (p.author === me.id || m.own.has(p.id));
  const body = p.body ? `<p class="${full ? "" : "clamp mute"}">${full ? mentions(p.body) : esc(p.body)}</p>` : "";
  const inner = `<h2>${esc(p.title)}</h2>${body}${frame(p.image_url, p.title)}`;
  known.set(p.id, { p, m });
  return `<article data-post="${p.id}">
    <div class="row">${avatar(p.username)}<div>${[p.community, ...(p.tags || [])].map((c) => `<a href="/c/${esc(c)}"><b>t/${esc(c)}</b></a>`).join(" · ")}
      <div class="mute">${who(p.username)}${mine && !p.username ? " (you)" : ""} · ${ago(p.created_at)}${p.edited_at ? " · edited" : ""}${p.hidden ? " · hidden after reports" : ""}</div></div></div>
    ${badge(p)}
    ${full ? inner : `<a href="${postUrl(p)}">${inner}</a>`}
    ${pollBox(p)}
    <div class="row meta"><span class="live">● ${p.talking} ${p.talking == 1 ? "person" : "people"} talking now</span><span class="views" data-views="${p.id}">${icon("eye")}<span class="n">${p.view_count || 0}</span> ${p.view_count == 1 ? "view" : "views"}</span></div>
    <div class="actions">
      <button class="act like ${m.liked.has(p.id) ? "on" : ""}" data-act="like" data-id="${p.id}" aria-label="Like">${icon("heart")}<span class="n">${p.like_count || 0}</span></button>
      <span class="vote"><button class="act ${v === 1 ? "on" : ""}" data-act="vote" data-id="${p.id}" data-v="1" aria-label="Upvote">${icon("up")}</button><b class="score">${p.score}</b><button class="act ${v === -1 ? "on" : ""}" data-act="vote" data-id="${p.id}" data-v="-1" aria-label="Downvote">${icon("down")}</button></span>
      ${full ? `<button class="act" data-act="close" aria-label="Close comments">${icon("comment")}${p.comment_count}</button>` : `<a class="act" href="${postUrl(p)}" aria-label="Open comments">${icon("comment")}${p.comment_count}</a>`}
      <button class="act" data-act="share" data-id="${p.id}">${icon("share")}Share <span class="n">${p.share_count || 0}</span></button>
      <button class="act save ${m.saved.has(p.id) ? "on" : ""}" data-act="save" data-id="${p.id}">${icon("bookmark")}<span class="label">${m.saved.has(p.id) ? "Saved" : "Save"}</span></button>
      ${full && me && !mine ? `<button class="act" data-act="report" data-id="${p.id}">${icon("flag")}Report</button>` : ""}
      ${full && mine && !p.hidden ? `<a class="act" href="#/edit/${p.id}">${icon("edit")}Edit</a>` : ""}
      ${full && (mine || me?.is_mod) ? `<button class="act" data-act="delete" data-id="${p.id}">${icon("trash")}Delete</button>` : ""}
    </div></article>`;
}
const cards = (posts, m, none) => posts.filter((p) => !blocked.has(p.author)).map((p) => card(p, m)).join("") || `<div class="empty">${none}</div>`;

async function feed(name) {
  let info = null, mineList = [];
  if (name) {
    info = ok(await db.from("community_list").select("*").eq("name", name).maybeSingle());
    if (!info) return '<div class="empty">That community does not exist, or it is invite only.</div>';
    mineList = await joined();
  }
  let q = db.from("feed").select("*");
  if (name) q = q.or(`community.eq.${info.name},tags.cs.{${info.name}}`);
  if (term) q = q.ilike("title", `%${like(term)}%`);
  if (sort === "Hot") q = q.order("talking", { ascending: false }).order("score", { ascending: false });
  if (sort === "Top") q = q.order("score", { ascending: false });
  if (sort === "Joined") { const list = await joined(); q = list.length ? q.or(`community.in.(${list}),tags.ov.{${list}}`) : q.eq("community", "-"); }
  const posts = ok(await q.order("created_at", { ascending: false }).limit(50));
  const rooms = !name && !term ? ok(await db.from("feed").select("id,title,community,starts_at,ends_at").gt("ends_at", new Date().toISOString()).order("starts_at").limit(5)) : [];
  const m = await marks(posts);
  const isIn = mineList.includes(name);
  const head = info ? `<div class="banner"></div><div class="pad">
      <div class="row"><div class="grow"><h1>t/${esc(info.name)}</h1><div class="mute">${info.members} ${info.members == 1 ? "member" : "members"}${info.private ? " · Invite only" : ""}</div></div>
      <button data-act="join" data-name="${esc(info.name)}" class="${isIn ? "on" : "solid"}" data-private="${info.private ? 1 : ""}">${isIn ? "Joined" : "Join"}</button></div>
      ${info.private && me && info.created_by === me.id ? `<p class="row"><button class="solid" data-act="invite" data-name="${esc(info.name)}">Invite people</button><button data-act="resetinvite" data-name="${esc(info.name)}">Reset link</button></p>` : ""}
      ${info.description ? `<p>${esc(info.description)}</p>` : ""}
      ${info.rules ? `<details><summary>Community rules</summary><p>${esc(info.rules)}</p></details>` : ""}</div>` : "";
  const tabs = ["Hot", "New", "Top", ...(me && !name ? ["Joined"] : [])];
  return `${head}<div class="tabs">${tabs.map((s) => `<button data-act="sort" data-v="${s}" class="${s === sort ? "on" : ""}">${s}</button>`).join("")}
    ${term ? `<button data-act="clearsearch">✕ ${esc(term)}</button>` : ""}</div>
    ${rooms.length ? `<div class="rooms">${rooms.map((x) => `<a href="${postUrl(x)}">${badge(x)}<b class="clamp">${esc(x.title)}</b><span class="mute">t/${esc(x.community)}</span></a>`).join("")}</div>` : ""}
    <div id="outbox"></div>
    ${cards(posts, m, sort === "Joined" ? "Join a community to fill this feed." : "No posts yet. Be the first to say something.")}`;
}

const warning = (name, allowed, anon) => anon
  ? "You are commenting anonymously. Other users won't see your name."
  : allowed ? `The poster is anonymous, but you are not. This comment will show u/${name}. Tap Anonymous to hide it.`
  : `The poster is anonymous, but you are not. Anonymous comments are off, so this comment will show u/${name}.`;

async function postPage(id) {
  const [one, coms, ownRows, m] = await Promise.all([
    db.from("feed").select("*").eq("id", id).maybeSingle(),
    db.from("comments").select("*, profiles!comments_author_fkey(username)").eq("post_id", id).order("created_at").limit(500),
    me ? db.from("anon_comments").select("comment_id") : { data: [] },
    marks([{ id }]),
  ]);
  const p = ok(one);
  if (!p) return '<div class="empty">This post is not available.</div>';
  const list = ok(coms), own = new Set(ok(ownRows).map((x) => x.comment_id));
  const thread = (parent) => list.filter((c) => c.parent_id === parent && !blocked.has(c.author)).map((c) => {
    const name = c.profiles?.username, mine = me && (c.author === me.id || own.has(c.id));
    return `<div class="thread"><div class="row">${avatar(name)}<div class="mute"><b>${who(name)}</b>${mine && !name ? " (you)" : ""} · ${ago(c.created_at)}</div></div>
      <p>${mentions(c.body)}</p>${frame(c.image_url)}
      <button data-act="reply" data-id="${c.id}" data-name="${esc(name || "Anonymous")}">Reply</button>
      ${me && !mine ? `<button data-act="reportcomment" data-id="${c.id}">Report</button>` : ""}
      ${mine || me?.is_mod ? `<button data-act="uncomment" data-id="${c.id}">Delete</button>` : ""}
      ${thread(c.id)}</div>`;
  }).join("");
  const bar = me ? `<form id="comment" data-id="${p.id}">
      <div class="row mute" id="replying" hidden><span class="grow"></span><button type="button" data-act="cancelreply" aria-label="Cancel reply">${icon("close")}</button></div>
      ${!p.author ? `<div class="warn" id="warn" role="status" data-allowed="${p.allow_anon ? 1 : ""}">${esc(warning(me.username, p.allow_anon, false))}</div>` : ""}
      <div id="preview"></div>
      <textarea name="body" rows="1" maxlength="2000" placeholder="Add a comment" aria-label="Add a comment"></textarea>
      <div class="row">
        <label class="pill tool" aria-label="Add image">${icon("image")}<input type="file" accept="image/*" hidden></label>
        <button type="button" class="tool like ${m.liked.has(p.id) ? "on" : ""}" data-act="like" data-id="${p.id}" aria-label="Like this post">${icon("heart")}</button>
        ${p.allow_anon ? `<button type="button" class="tool" data-act="toggle" aria-pressed="false">${icon("mask")}Anonymous</button>` : ""}
        <span class="grow"></span><button class="solid">${icon("send")}Send</button>
      </div></form>`
    : `<form id="comment"><a class="pill solid wide" href="#/login">Log in to comment</a></form>`;
  return `<div class="tabs"><button data-act="close">${icon("back")}Back</button></div><div id="content">${card(p, m, true)}
    <div class="pad">${thread(null) || (outbox.some((o) => o.post === id) ? "" : '<div class="empty">No comments yet. Start the conversation.</div>')}<div id="outbox"></div></div></div>${bar}`;
}

async function composer() {
  const [all, mineList] = await Promise.all([communities(), joined()]);
    all.sort((a, b) => a.private - b.private || mineList.includes(b.name) - mineList.includes(a.name));
  return `<form id="new" class="compose">
    <div class="row bar"><button type="button" data-act="back">Cancel</button><button class="solid" id="postbtn" disabled>Post</button></div>
    <div class="write">${avatar(me.username)}<div class="grow">
      <select name="community" id="community-pick" aria-label="Community"><option value="" disabled selected>Choose community</option>${all.map((c) => `<option data-private="${c.private ? 1 : ""}" value="${esc(c.name)}">t/${esc(c.name)}${c.private ? " (invite only)" : ""}</option>`).join("")}</select>
      <div class="warn" id="privatenote" role="status" hidden></div>
      <div class="tags" aria-label="Also tag up to 2 communities"><span class="mute">Also in:</span>${all.filter((c) => !c.private).map((c) => `<button type="button" class="tag" data-act="tag" data-name="${esc(c.name)}" aria-pressed="false">t/${esc(c.name)}</button>`).join("")}</div>
      <textarea name="text" maxlength="5000" placeholder="What's happening?" aria-label="Post text"></textarea>
      <div id="pollfields" class="stack" hidden>
        <input name="option" maxlength="60" placeholder="Option 1" aria-label="Option 1">
        <input name="option" maxlength="60" placeholder="Option 2" aria-label="Option 2">
        <button type="button" data-act="addoption">${icon("plus")}Add option</button>
        <label class="row"><input type="checkbox" name="multi" class="check"><span>Let people pick more than one</span></label></div>
      <div id="eventfields" class="stack" hidden>
        <label class="mute">Starts<input type="datetime-local" name="starts"></label>
        <label class="mute">Runs for<select name="minutes"><option value="60">1 hour</option><option value="30">30 minutes</option><option value="120">2 hours</option><option value="240">4 hours</option></select></label></div>
      <div id="preview"></div></div></div>
    <div class="row tools">
      <label class="pill tool">${icon("image")}Photo<input type="file" accept="image/*" hidden></label>
      <button type="button" class="tool" data-act="toggle" data-name="poll" aria-pressed="false">${icon("poll")}Poll</button>
      <button type="button" class="tool" data-act="toggle" data-name="event" aria-pressed="false">${icon("clock")}Live room</button>
      <button type="button" class="tool" data-act="toggle" data-name="anon" aria-pressed="false">${icon("mask")}Anonymous</button>
      <button type="button" class="tool" data-act="toggle" data-name="allow" aria-pressed="false">${icon("comment")}Anon replies</button>
      <span class="grow"></span><span class="mute" id="count"></span>
    </div></form>`;
}

let editing = null;
async function editPage(id) {
  const p = ok(await db.from("feed").select("*").eq("id", id).maybeSingle());
  const mine = p && (p.author === me.id || ok(await db.from("anon_posts").select("post_id").eq("post_id", id)).length);
  if (!mine) return '<div class="empty">You can only edit your own posts.</div>';
  const locked = p.poll_options && p.poll_counts.some(Boolean);
  editing = p;
  return `<form id="edit" class="compose" data-id="${p.id}">
    <div class="row bar"><button type="button" data-act="close">Cancel</button><b>Edit post</b><button class="solid" id="postbtn">Save</button></div>
    <div class="write">${avatar(p.username)}<div class="grow">
      ${locked ? '<div class="warn" role="status">People have voted, so the question is locked. You can still change the photo.</div>' : ""}
      <textarea name="text" maxlength="5000" aria-label="Post text" ${locked ? "readonly" : ""}>${esc([p.title, p.body].filter(Boolean).join("\n"))}</textarea>
      ${p.image_url ? `<div id="current">${frame(p.image_url)}<button type="button" data-act="dropphoto">${icon("trash")}Remove photo</button></div>` : ""}
      <div id="preview"></div></div></div>
    <div class="row tools"><label class="pill tool">${icon("image")}${p.image_url ? "Change photo" : "Add photo"}<input type="file" accept="image/*" hidden></label>
      <span class="grow"></span><span class="mute" id="count"></span></div></form>`;
}

function authPage(mode) {
  const title = { login: "Welcome back", signup: "Join Tatah.Site", forgot: "Reset your password", newpassword: "Choose a new password" }[mode];
  const button = { login: "Log in", signup: "Create account", forgot: "Send reset link", newpassword: "Save password" }[mode];
  return `<form id="auth" class="pad stack" data-mode="${mode}" novalidate>
    ${mode === "login" || mode === "signup" ? `<div class="segment"><a href="#/login" class="${mode === "login" ? "on" : ""}">Log in</a><a href="#/signup" class="${mode === "signup" ? "on" : ""}">Sign up</a></div>` : ""}
    <h1>${title}</h1>
    ${mode === "signup" ? '<input name="username" placeholder="Username (3-20 letters, numbers, _)" autocomplete="username" autocapitalize="none" maxlength="20" aria-label="Username">' : ""}
    ${mode !== "newpassword" ? '<input name="email" type="email" placeholder="Email" autocomplete="email" autocapitalize="none" aria-label="Email">' : ""}
    ${mode !== "forgot" ? `<input name="password" type="password" placeholder="${mode === "login" ? "Password" : "Password (8 or more characters)"}" autocomplete="${mode === "login" ? "current-password" : "new-password"}" aria-label="Password">
      <button type="button" data-act="showpass">Show password</button>` : ""}
    <p class="formerror" role="alert"></p>
    <button class="solid wide">${button}</button>
    ${mode === "login" ? '<a class="mute" href="#/forgot">Forgot password?</a>' : mode === "forgot" ? '<a class="mute" href="#/login">← Back to log in</a>' : ""}
  </form>`;
}

async function profile() {
  const anonIds = ok(await db.from("anon_posts").select("post_id")).map((x) => x.post_id);
  const named = ok(await db.from("feed").select("*").eq("author", me.id).order("created_at", { ascending: false }));
  const hidden = anonIds.length ? ok(await db.from("feed").select("*").in("id", anonIds)) : [];
  const savedIds = ok(await db.from("saves").select("post_id").eq("user_id", me.id)).map((x) => x.post_id);
  const kept = savedIds.length ? ok(await db.from("feed").select("*").in("id", savedIds)) : [];
  const mine = ok(await db.from("profiles").select("bio").eq("id", me.id).single());
  const m = await marks([...named, ...hidden, ...kept]);
  const invites = ok(await db.rpc("invite_count", { p_user: me.id })) || 0;
  return `<div class="banner"></div><div class="pad row">${avatar(me.username)}<div class="grow"><h1>u/${esc(me.username)}</h1>
      <div class="mute">${named.reduce((n, p) => n + p.score, 0)} Tally</div></div><button data-act="logout">Log out</button></div>
    <div class="pad" id="bioview"><p id="biotext">${esc(mine.bio)}</p>
      <div class="row"><button data-act="openform" data-name="bio">${mine.bio ? "Edit bio" : "Add bio"}</button><a class="pill" href="#/u/${esc(me.username)}">View public profile</a></div></div>
    <form id="bio" class="pad stack" hidden><textarea name="bio" rows="3" maxlength="200" placeholder="Tell people about yourself" aria-label="Bio">${esc(mine.bio)}</textarea>
      <div class="row"><button class="solid">Save</button><button type="button" data-act="closeform" data-name="bio">Cancel</button></div></form>
    <div class="pad"><div class="row"><b class="grow">Invite rewards</b>${rankTag(invites)}</div>
      <p class="mute">${invites} ${invites === 1 ? "friend has" : "friends have"} joined and posted. 1 earns Connector, 5 Builder, 20 Champion.</p>
      <div class="row"><button class="solid" data-act="invitefriends">${icon("share")}Invite friends</button>${installed() ? "" : `<button data-act="install">${icon("download")}Install app</button>`}</div></div>
    ${me.is_mod ? `<div class="pad"><a class="pill wide" href="#/stats">${icon("chart")}Visitor analytics</a></div>` : ""}
    ${me.is_mod ? `<div class="pad"><a class="pill solid wide" href="#/mod">${icon("shield")}Moderator tools</a></div>` : ""}
    <h2 class="pad">Your posts</h2>${cards(named, m, "You haven't posted yet.")}
    ${hidden.length ? `<h2 class="pad">Your anonymous posts (only you see this list)</h2>${cards(hidden, m, "")}` : ""}
    <h2 class="pad">Saved</h2>${cards(kept, m, "Nothing saved yet.")}`;
}

// What everyone else sees. Anonymous posts and comments never appear here.
async function userPage(name) {
  const u = ok(await db.from("profiles").select("id,username,bio,created_at").ilike("username", like(name)).maybeSingle());
  if (!u) return '<div class="empty">That user does not exist.</div>';
  const [p, c] = await Promise.all([
    db.from("feed").select("*").eq("author", u.id).order("created_at", { ascending: false }).limit(50),
    db.from("comments").select("id,post_id,body,image_url,created_at,posts(title)").eq("author", u.id).order("created_at", { ascending: false }).limit(50),
  ]);
  const posts = ok(p), comments = ok(c), m = await marks(posts);
  const invites = ok(await db.rpc("invite_count", { p_user: u.id })) || 0;
  const list = utab === "Posts" ? cards(posts, m, "No posts yet.")
    : comments.map((x) => `<a href="#/post/${x.post_id}"><div class="pad"><div class="mute">On: ${esc(x.posts?.title)} · ${ago(x.created_at)}</div><p>${esc(x.body)}</p>${frame(x.image_url)}</div></a>`).join("") || '<div class="empty">No comments yet.</div>';
  return `<div class="tabs"><button data-act="close">${icon("back")}Back</button></div><div class="banner"></div>
    <div class="pad"><div class="row">${avatar(u.username)}<div><h1>u/${esc(u.username)} ${rankTag(invites)}</h1>
      <div class="mute">${posts.reduce((n, x) => n + x.score, 0)} Tally · joined ${new Date(u.created_at).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</div></div></div>
      ${u.bio ? `<p>${esc(u.bio)}</p>` : ""}
      ${me && me.id !== u.id ? `<button data-act="block" data-name="${u.id}" class="${blocked.has(u.id) ? "on" : ""}">${blocked.has(u.id) ? "Unblock" : "Block"}</button>` : ""}</div>
    <div class="tabs">${["Posts", "Comments"].map((t) => `<button data-act="utab" data-v="${t}" class="${t === utab ? "on" : ""}">${t}</button>`).join("")}</div>${list}`;
}

async function modPage() {
  if (!me?.is_mod) return '<div class="empty">Moderators only.</div>';
  const [q, b, l] = await Promise.all([db.rpc("mod_queue"), db.rpc("mod_bans"), db.rpc("mod_list")]);
  const items = ok(q), bans = ok(b), mods = ok(l);
  const owner = mods.some((x) => x.is_owner && x.username === me.username);
  return `<div class="tabs"><button data-act="close">${icon("back")}Back</button><b>Moderator tools</b></div>
    ${items.map((x) => `<div class="pad"><div class="mute">${x.kind === "post" ? "Post" : "Comment"} by ${x.username ? "u/" + esc(x.username) : "Anonymous"} · ${x.total} ${x.total == 1 ? "report" : "reports"}: ${esc(x.reasons)}${x.hidden ? " · hidden" : ""}</div>
      <p>${esc(x.content)}</p>${frame(x.image_url)}
      <div class="row"><a class="pill" href="#/post/${x.post_id}">View</a>${[["keep", "Keep"], ["remove", "Remove"], ["ban", "Remove + ban"]].map(([a, t]) => `<button data-act="mod" data-name="${x.kind}" data-id="${x.id}" data-v="${a}">${t}</button>`).join("")}</div></div>`).join("") || '<div class="empty">Nothing is waiting for review.</div>'}
    <h2 class="pad">Moderators</h2>${mods.map((x) => `<div class="pad row">${avatar(x.username)}<span class="grow">u/${esc(x.username)}${x.is_owner ? " · Owner" : ""}</span>${owner && !x.is_owner ? `<button data-act="unmod" data-name="${esc(x.username)}">Remove</button>` : ""}</div>`).join("")}
    ${owner ? '<div class="pad" id="addmodview"><button data-act="openform" data-name="addmod">Add moderator</button></div><form id="addmod" class="pad row" hidden><input name="username" placeholder="Username to add" autocapitalize="none" maxlength="20" aria-label="Username"><button class="solid">Add</button><button type="button" data-act="closeform" data-name="addmod">Cancel</button></form>' : ""}
    <h2 class="pad">Banned accounts</h2>${bans.map((x) => `<div class="pad row"><span class="grow">${esc(x.label)} · ${ago(x.created_at)}</span><button data-act="unban" data-id="${x.id}">Unban</button></div>`).join("") || '<div class="pad mute">No one is banned.</div>'}`;
}

const tiles = (list) => `<div class="tiles">${list.map(([label, value]) => `<div><b>${Number(value).toLocaleString()}</b><span>${label}</span></div>`).join("")}</div>`;
async function statsPage() {
  if (!me.is_mod) return '<div class="empty">Moderators only.</div>';
  const x = ok(await db.rpc("visitor_stats"));
  const top = Math.max(1, ...x.daily.map((d) => d.visitors));
  return `<div class="tabs"><button data-act="close">${icon("back")}Back</button><b>Visitor analytics</b></div>
    <h2 class="pad">Right now <span class="mute">active in the last 5 minutes</span></h2>
    ${tiles([["People online", x.online], ["Logged-in users online", x.online_users]])}
    ${x.periods.map((p) => `<h2 class="pad">${p.name}</h2>${tiles([["Visitors", p.visitors], ["Visits", p.visits], ["Active users", p.users]])}`).join("")}
    <div class="pad"><b>Daily visitors</b><div class="bars">${x.daily.map((d) => `<div><small>${d.visitors}</small><i style="height:${Math.round((d.visitors / top) * 90)}px"></i><small>${esc(d.day)}</small></div>`).join("")}</div></div>
    <h2 class="pad">All time</h2>${tiles([["Visitors", x.all_visitors], ["Visits", x.all_visits], ["Registered users", x.registered]])}
    <p class="pad mute">${x.since ? "Counting since " + new Date(x.since).toLocaleDateString() + "." : "Counting starts with the next visit."} A visitor is one device or browser. A visit starts again after 30 minutes away.</p>`;
}

const ALERTS = { reply: "replied to your comment", comment: "commented on your post", mention: "mentioned you" };
async function alertsPage() {
  const list = ok(await db.from("notifications").select("*, posts(title), comments(body)").order("created_at", { ascending: false }).limit(50));
  if (list.some((n) => !n.is_read)) db.from("notifications").update({ is_read: true }).eq("is_read", false).lte("id", Math.max(...list.map((n) => n.id))).then(unread);
  return `<div class="tabs"><button data-act="close">${icon("back")}Back</button><b>Notifications</b></div>
    ${list.filter((n) => n.posts).map((n) => `<a href="#/post/${n.post_id}"><div class="pad row ${n.is_read ? "" : "new"}">${avatar(n.actor)}<div class="grow">
      <div><b>${n.actor ? "u/" + esc(n.actor) : "Someone anonymous"}</b> ${ALERTS[n.kind]}</div>
      <div class="mute clamp">${esc(n.comments?.body || n.posts.title)}</div><div class="mute">${ago(n.created_at)}</div></div></div></a>`).join("")
    || '<div class="empty">Nothing yet. You\'ll see replies, comments on your posts and @mentions here.</div>'}`;
}
// The number on the bell
async function unread() {
  const badge = $("#badge");
  $("#bell").hidden = !me;
  if (!me || !db) return (badge.hidden = true);
  const { count, error } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("is_read", false);
  if (error) return console.error(error);
  badge.textContent = count > 9 ? "9+" : count;
  badge.hidden = !count;
}

async function invitePage(code) {
  const room = ok(await db.rpc("invite_info", { p_code: code }))?.[0];
  if (!room) return '<div class="empty">This invite link is no longer valid.</div>';
  if (!me) store.set("tatah_invite", code);
  return `<div class="banner"></div><div class="pad stack"><div class="mute">You're invited to join</div><h1>t/${esc(room.name)}</h1>
    <p>${esc(room.description)}</p><div class="mute">${room.members} ${room.members == 1 ? "member" : "members"} · Invite only</div>
    ${me ? `<button class="solid wide" data-act="accept" data-name="${esc(code)}">Join community</button>` : '<a class="pill solid wide" href="#/login">Log in or sign up to join</a>'}</div>`;
}

async function communityList() {
  const [all, mineList] = await Promise.all([communities(), joined()]);
  return `<div class="pad row"><h1 class="grow">Communities</h1><a class="pill solid" href="#/newcommunity">${icon("plus")}Create</a></div>
    ${all.map((c) => `<div class="pad row">${avatar(c.name)}<a class="grow" href="/c/${esc(c.name)}"><b>t/${esc(c.name)}</b>
      <div class="mute">${c.members} ${c.members == 1 ? "member" : "members"}${c.private ? " · Invite only" : ""}${c.description ? " · " + esc(c.description) : ""}</div></a>
      <button data-act="join" data-name="${esc(c.name)}" class="${mineList.includes(c.name) ? "on" : "solid"}" data-private="${c.private ? 1 : ""}">${mineList.includes(c.name) ? "Joined" : "Join"}</button></div>`).join("")}`;
}

const newCommunity = () => `<form id="community" class="pad stack" novalidate><h1>Create a community</h1>
  <input name="name" maxlength="20" placeholder="Name, no spaces (e.g. NaijaFootball)" aria-label="Name">
  <textarea name="description" rows="3" maxlength="300" placeholder="What is it about?" aria-label="Description"></textarea>
  <textarea name="rules" rows="4" maxlength="1000" placeholder="Rules (optional)" aria-label="Rules"></textarea>
  <label class="row"><input type="checkbox" name="private" class="check"><span><b>Invite only</b><br><span class="mute">Only people with your invite link can join or see posts.</span></span></label>
  <p class="formerror" role="alert"></p><button class="solid wide">Create community</button></form>`;

/* ---------- Router ---------- */
function route() {
  if (location.hash.startsWith("#/")) return location.hash.split("/");
  const [, kind, value] = location.pathname.split("/");
  return kind === "p" && /^\d+$/.test(value) ? ["#", "post", value] : kind === "c" && value ? ["#", "c", value] : [];
}
const skeleton = (page, id) => {
  const k = page === "post" && known.get(id);
  return (k ? `<div class="tabs"><button data-act="close">${icon("back")}Back</button></div>${card(k.p, k.m, true)}` : "")
    + '<div class="bone"></div>'.repeat(k ? 1 : 3);
};

// Put HTML on screen without wiping a comment that is being typed
function paint(html, page) {
  const form = $("#comment[data-id]"), next = document.createElement("template");
  next.innerHTML = html;
  const fresh = $("#content", next.content), freshForm = $("#comment[data-id]", next.content);
  if (form && fresh && freshForm?.dataset.id === form.dataset.id) { if (html !== painted) swap($("#content"), fresh); }
  else if (html !== painted || !app.firstElementChild || app.querySelector(".bone")) { clearPhoto(); replyTo = null; swap(app, next.content); }
  painted = html;
  document.body.classList.toggle("composing", (page === "submit" || page === "edit") && !!me && !!$(".compose", app));
  document.body.classList.toggle("reading", page === "post" && !!$("#comment"));
  syncTags();
  drawOutbox();
  tick();
  const heading = page === "post" ? $("#content h2", app)?.textContent : page === "c" ? $("h1", app)?.textContent : "";
  document.title = heading ? `${heading} · Tatah.Site` : "Tatah.Site";
  place();
  const tab = { "": "/", c: "#/communities", communities: "#/communities", newcommunity: "#/communities", submit: "#/submit", profile: "#/profile" }[route()[1] ?? ""];
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("here", a.getAttribute("href") === tab));
  $("#bell").hidden = !me;
  $("#account").textContent = me ? me.username : "Log in";
  $("#account").href = me ? "#/profile" : "#/login";
}

async function render(refresh = false) {
  const mine = ++turn;
  const [, page = "", arg = ""] = route();
  const needsLogin = ["submit", "edit", "profile", "newcommunity", "stats", "alerts"].includes(page) && !me;
  const isForm = needsLogin || ["edit", "submit", "newcommunity", "login", "signup", "forgot", "newpassword"].includes(page);
  const moved = shownRoute !== here();
  if (isForm && !moved && refresh) return;
  const key = `${here()}|${sort}|${term}|${utab}`;
  if (!isForm && (moved || !refresh)) {
    if (moved) painted = "";
    const goingBack = moved && history.state?.seen; // only pages already visited carry this mark
    history.replaceState({ seen: true }, "");
    paint(cache.get(key) ?? skeleton(page, Number(arg)), page);
    if (moved) app.scrollTop = goingBack ? positions.get(here()) ?? 0 : 0;
  }
  shownRoute = here();
  if (moved && db) unread();
  try {
    if (!needsLogin && !["login", "signup", "forgot", "newpassword"].includes(page)) await dbReady;
    const html = await (needsLogin ? authPage("login")
      : page === "post" ? postPage(Number(arg)) : page === "c" ? feed(decodeURIComponent(arg))
      : page === "u" ? userPage(decodeURIComponent(arg)) : page === "invite" ? invitePage(arg)
      : page === "mod" ? modPage()
      : page === "stats" ? statsPage()
      : page === "alerts" ? alertsPage()
      : page === "edit" ? editPage(Number(arg))
      : page === "submit" ? composer() : page === "profile" ? profile()
      : page === "communities" ? communityList() : page === "newcommunity" ? newCommunity()
      : ["login", "signup", "forgot", "newpassword"].includes(page) ? authPage(page) : feed());
    if (mine !== turn) return;
    if (!isForm) cache.set(key, html);
    if (!page && sort === "Hot" && !term) store.set("tatah_home", { user: me?.id ?? null, html });
    paint(html, page);
    if (isForm) app.scrollTop = 0;
  } catch (e) {
    if (mine !== turn) return;
    fail(e);
    if (!cache.has(key)) app.innerHTML = `<div class="empty">${esc(friendly(e))}<br><br><button data-act="retry">Try again</button></div>`;
  }
}
const forget = () => { cache.clear(); commList = null; store.set("tatah_home", null); };

// Change what is on screen and in saved pages at once
function patch(change) {
  change(app);
  for (const [k, html] of cache) {
    const t = document.createElement("template");
    t.innerHTML = html;
    change(t.content);
    cache.set(k, t.innerHTML);
  }
  store.set("tatah_home", null);
}

/* ---------- Sending in the background ---------- */
function drawOutbox() {
  const slot = $("#outbox");
  if (!slot) return;
  const [, page = "", arg = ""] = route();
  const items = outbox.filter((o) => page === "post" ? o.post === Number(arg) : o.kind === "post" && (!page || (page === "c" && [o.community, ...o.tags].includes(decodeURIComponent(arg)))));
  slot.innerHTML = items.map((o) => `<div class="${o.kind === "post" ? "pad" : "thread"} sending">
    <div class="row">${avatar(o.anon ? null : me?.username)}<div class="mute"><b>${who(o.anon ? null : me?.username)}</b> · ${o.error ? "Not sent" : "Sending…"}</div></div>
    <p>${esc(o.text)}</p>${frame(o.url)}
    ${o.error ? `<p class="formerror">${esc(o.error)}</p><button data-act="resend" data-id="${o.key}">Try again</button> <button data-act="discard" data-id="${o.key}">Discard</button>` : ""}</div>`).join("");
}
async function send(o) {
  o.error = null;
  drawOutbox();
  try {
    if (o.blob && !o.image) o.image = await upload(o.blob);
    ok(await db.rpc(o.rpc, { ...o.args, p_image: o.image ?? null }));
    outbox = outbox.filter((x) => x !== o);
    cache.clear();
    store.set("tatah_home", null);
    if (["", "c", "post"].includes(route()[1] ?? "")) await render(true);
    if (o.url) setTimeout(() => URL.revokeObjectURL(o.url), 30000);
  } catch (e) {
    o.error = friendly(e);
    drawOutbox();
    toast("Not sent. " + o.error, true);
  }
}
function queue(item) {
  const o = { ...item, key: Date.now(), blob: picked?.blob, url: picked?.url };
  picked = null; // the photo now belongs to the outbox
  if ($("#preview")) $("#preview").innerHTML = "";
  outbox.unshift(o);
  send(o);
}
addEventListener("beforeunload", (e) => { if (outbox.length) e.preventDefault(); });

/* ---------- Photos ---------- */
async function shrink(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1080 / Math.max(img.width, img.height));
  const cv = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise((done, no) => cv.toBlob((b) => (b ? done(b) : no(new Error("Couldn't read that photo."))), "image/jpeg", 0.75));
}
function clearPhoto() {
  if (picked) URL.revokeObjectURL(picked.url);
  picked = null;
  if ($("#preview")) $("#preview").innerHTML = "";
}
async function upload(blob) {
  const path = `p/${crypto.randomUUID()}.jpg`;
  ok(await db.storage.from("images").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" }));
  return db.storage.from("images").getPublicUrl(path).data.publicUrl;
}
const removeImages = async (urls) => {
  const paths = urls.filter(Boolean).map((u) => u.split("/images/")[1]);
  if (paths.length) await db.storage.from("images").remove(paths);
};

/* ---------- Sharing ---------- */
// Only the link is sent: the app receiving it loads the title, text and photo itself
async function shareLink(url) {
  if (navigator.share) {
    try { await navigator.share({ url }); return true; }
    catch (e) { if (e.name !== "AbortError") fail(e); return false; }
  }
  await navigator.clipboard.writeText(url);
  toast("Link copied.");
  return true;
}

/* ---------- Confirmation dialog ---------- */
function ask(title, message, yes) {
  return new Promise((done) => {
    const d = document.createElement("dialog");
    d.className = "confirm";
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p>${esc(message)}</p>
      <div class="row"><button value="no" autofocus>Cancel</button><button value="yes" class="solid">${esc(yes)}</button></div></form>`;
    d.addEventListener("submit", (e) => e.stopPropagation());
    d.addEventListener("click", (e) => { if (e.target === d) d.close("no"); });
    d.addEventListener("close", () => { d.remove(); done(d.returnValue === "yes"); });
    document.body.append(d);
    d.showModal();
  });
}

/* ---------- Reporting ---------- */
const REASONS = ["Spam", "Abuse or harassment", "Hate speech", "False information", "Something else"];
function askReason(kind, id) {
  closeSheet();
  document.body.insertAdjacentHTML("beforeend", `<div id="sheet" data-act="closesheet"><div role="dialog" aria-label="Report"><b>Why are you reporting this ${kind}?</b>
    ${REASONS.map((x) => `<button data-act="reason" data-name="${kind}" data-id="${id}" data-v="${x}">${x}</button>`).join("")}<button data-act="closesheet">Cancel</button></div></div>`);
}
const closeSheet = () => $("#sheet")?.remove();

/* ---------- Visitors and views ---------- */
let visitor = store.get("tatah_visitor");
if (!visitor) store.set("tatah_visitor", (visitor = crypto.randomUUID()));
async function beat() {
  if (document.hidden) return;
  await dbReady;
  unread();
  const { error } = await db.rpc("track", { p_visitor: visitor });
  if (error) console.error(error);
}
beat();
setInterval(beat, 60000);
document.addEventListener("visibilitychange", beat);

// A post counts as viewed once it has been on screen for a second
const counted = new Set(), waiting = new Map();
let batch = new Set(), batchTimer;
const watcher = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const id = Number(e.target.dataset.post);
    clearTimeout(waiting.get(e.target));
    if (!e.isIntersecting || counted.has(id) || document.hidden) continue;
    // tall posts never fit half on screen, so a good slice of the screen also counts
    if (e.intersectionRatio < 0.5 && e.intersectionRect.height < innerHeight * 0.5) continue;
    waiting.set(e.target, setTimeout(() => {
      if (!e.target.isConnected) return;
      counted.add(id);
      batch.add(id);
      clearTimeout(batchTimer);
      batchTimer = setTimeout(sendViews, 800);
    }, 1000));
  }
}, { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] });
async function sendViews() {
  const ids = [...batch];
  batch = new Set();
  await dbReady;
  const { data, error } = await db.rpc("view_posts", { p_visitor: visitor, p_ids: ids });
  if (error) return ids.forEach((id) => counted.delete(id));
  for (const id of data || []) patch((root) => root.querySelectorAll(`[data-views="${id}"] .n`).forEach((x) => (x.textContent = Number(x.textContent) + 1)));
}
new MutationObserver(() => app.querySelectorAll("article[data-post]").forEach((a) => watcher.observe(a))).observe(app, { childList: true, subtree: true });

/* ---------- Result card, install, invites ---------- */
function drawCard(p) {
  const cv = Object.assign(document.createElement("canvas"), { width: 1080, height: 1920 }), g = cv.getContext("2d");
  const wrap = (text, x, y, width, lineHeight, max) => {
    const words = text.split(/\s+/);
    let line = "", lines = [];
    for (const w of words) {
      if (line && g.measureText(line + " " + w).width > width) { lines.push(line); line = w; }
      else line = line ? line + " " + w : w;
    }
    lines.push(line);
    if (lines.length > max) { lines = lines.slice(0, max); lines[max - 1] += "…"; }
    lines.forEach((l, i) => g.fillText(l, x, y + i * lineHeight, width));
    return y + lines.length * lineHeight;
  };
  g.fillStyle = "#fff"; g.fillRect(0, 0, 1080, 1920);
  g.fillStyle = "#d93a00"; g.fillRect(0, 0, 1080, 200);
  g.fillStyle = "#fff"; g.font = "bold 72px system-ui,sans-serif"; g.fillText("Tatah.Site", 80, 128);
  g.fillStyle = "#0f1a1c"; g.font = "bold 64px system-ui,sans-serif";
  let y = wrap(p.title, 80, 340, 920, 80, 4) + 50;
  const total = p.poll_voters || p.poll_counts.reduce((a, b) => a + b, 0);
  const step = Math.min(180, Math.floor((1600 - y) / p.poll_options.length)), bar = step - 24;
  p.poll_options.forEach((o, i) => {
    const pct = total ? Math.round((p.poll_counts[i] / total) * 100) : 0;
    g.fillStyle = "#eef0f2"; g.fillRect(80, y, 920, bar);
    g.fillStyle = "#f6c3ae"; g.fillRect(80, y, 9.2 * pct, bar);
    g.fillStyle = "#0f1a1c"; g.font = "44px system-ui,sans-serif"; g.fillText(o, 115, y + bar / 2 + 16, 690);
    g.font = "bold 52px system-ui,sans-serif"; g.textAlign = "right"; g.fillText(pct + "%", 965, y + bar / 2 + 18); g.textAlign = "left";
    y += step;
  });
  g.fillStyle = "#5c6c74"; g.font = "36px system-ui,sans-serif";
  g.fillText(`${total} votes so far · Opinion poll, not a survey`, 80, y + 40);
  g.fillStyle = "#d93a00"; g.font = "bold 56px system-ui,sans-serif"; g.fillText("Vote now:", 80, 1760);
  g.fillStyle = "#0f1a1c"; g.font = "48px system-ui,sans-serif"; g.fillText(`${location.host}/p/${p.id}`, 80, 1840, 920);
  return cv;
}
async function shareCard(p) {
  const blob = await new Promise((done) => drawCard(p).toBlob(done, "image/png"));
  const file = new File([blob], "tatah-poll.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); }
    catch (e) { if (e.name === "AbortError") return; }
  }
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "tatah-poll.png" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast("Card saved. Post it to your status.");
}
let installer = null;
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installer = e; });
async function install() {
  if (installer) { installer.prompt(); await installer.userChoice; installer = null; return; }
  const apple = /iphone|ipad|ipod/i.test(navigator.userAgent);
  await ask("Add Tatah.Site to your phone", apple ? "Tap your browser's Share button, then choose Add to Home Screen." : "Open your browser menu, then choose Install app or Add to Home screen.", "Got it");
}
const invitedBy = new URLSearchParams(location.search).get("ref");
if (invitedBy && /^[A-Za-z0-9_]{3,20}$/.test(invitedBy)) store.set("tatah_ref", invitedBy);
const rank = (n) => (n >= 20 ? "Champion" : n >= 5 ? "Builder" : n >= 1 ? "Connector" : "");
const rankTag = (n) => (rank(n) ? `<span class="rank">${icon("shield")}${rank(n)}</span>` : "");

/* ---------- Events ---------- */
// Post needs both some text and a chosen community (editing only needs text)
function postReady() {
  const form = $("#new, #edit");
  if (form) $("#postbtn").disabled = !$("textarea", form).value.trim() || $("#community-pick", form)?.value === "";
}

// The main community can't also be a tag, and invite-only posts can't be tagged elsewhere
function syncTags() {
  const select = $("#community-pick");
  if (!select) return;
  const closed = !!select.selectedOptions[0]?.dataset.private;
  $("#new .tags").hidden = closed;
  $("#privatenote").hidden = !closed;
  $("#privatenote").textContent = closed ? `Invite only: only members of t/${select.value} will see this post.` : "";
  $("#new .tags").querySelectorAll(".tag").forEach((t) => {
    t.hidden = t.dataset.name === select.value;
    if (t.hidden || closed) { t.setAttribute("aria-pressed", "false"); t.classList.remove("on"); }
  });
}

document.addEventListener("change", async (e) => {
  if (e.target.name === "community") { syncTags(); return postReady(); }
  if (e.target.type !== "file" || !e.target.files[0]) return;
  try {
    const blob = await shrink(e.target.files[0]);
    clearPhoto();
    picked = { blob, url: URL.createObjectURL(blob) };
    $("#preview").innerHTML = `<div class="preview"><img class="media" src="${picked.url}" alt="Your photo"><button type="button" data-act="nophoto" aria-label="Remove photo">${icon("close")}</button></div>`;
    place();
  } catch { toast("Couldn't read that photo. Try a JPG or PNG.", true); }
  e.target.value = "";
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.tagName === "TEXTAREA" && t.closest("#comment, #new, #edit")) {
    t.style.height = "auto";
    t.style.height = t.scrollHeight + "px";
  }
  if (t.name === "text") {
    $("#count").textContent = t.value.length > 4500 ? `${5000 - t.value.length} left` : "";
    postReady();
  }
  if (t.getAttribute("aria-invalid")) t.removeAttribute("aria-invalid");
});

// Keep the comment bar and its buttons just above the phone keyboard
const vv = window.visualViewport;
function place() {
  if (!vv) return;
  const c = $(".compose");
  if (c) { // the whole composer fits the space the keyboard leaves
    c.style.top = Math.round(vv.offsetTop) + "px";
    c.style.height = Math.round(vv.height) + "px";
    document.body.classList.toggle("kb", !!document.activeElement?.matches("textarea"));
  }
  const f = $("#comment");
  if (!f) return;
  document.body.classList.toggle("kb", !!document.activeElement?.matches("textarea"));
  const typing = !!document.activeElement?.matches("#comment textarea");
  f.style.bottom = typing ? "auto" : "";
  f.style.top = typing ? Math.round(vv.offsetTop + vv.height - f.offsetHeight) + "px" : "";
}
vv?.addEventListener("resize", place);
vv?.addEventListener("scroll", place);
app.addEventListener("scroll", place, { passive: true });
// iPhones can leave the screen shifted after the keyboard closes, so settle it back
document.addEventListener("focusout", () => setTimeout(() => {
  if (!document.activeElement?.matches("input, textarea, select")) window.scrollTo(0, 0);
}, 100));
for (const type of ["focusin", "focusout", "input"]) document.addEventListener(type, () => { requestAnimationFrame(place); setTimeout(place, 350); });
// Tapping a button in the bar must not close the keyboard
for (const type of ["pointerdown", "mousedown"]) document.addEventListener(type, (e) => {
  if (e.target.closest("#comment button, .compose .tools button") && document.activeElement?.matches("textarea")) e.preventDefault();
});

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const { act, v, name } = b.dataset, id = Number(b.dataset.id);
  try {
    if (!["closetoast", "pollpick", "install", "pollcard", "dropphoto", "addoption", "openform", "closeform", "toggle", "tag", "showpass", "nophoto"].includes(act)) await dbReady;
    if (act === "closetoast") return ($("#toast").hidden = true);
    if (act === "closesheet") { if (e.target === b) closeSheet(); return; }
    if (act === "retry") return render();
    if (act === "back") return history.length > 1 ? history.back() : (location.hash = "#/");
    if (act === "sort") { sort = v; return render(); }
    if (act === "clearsearch") { term = ""; $("#search input").value = ""; return render(); }
    if (act === "install") return await install();
    if (act === "invitefriends") return await shareLink(`${location.origin}/?ref=${me.username}`);
    if (act === "nophoto") return clearPhoto();
    if (act === "dropphoto") return $("#current").remove();
    if (act === "addoption") {
      const n = $("#pollfields").querySelectorAll("[name=option]").length + 1;
      b.insertAdjacentHTML("beforebegin", `<input name="option" maxlength="60" placeholder="Option ${n}" aria-label="Option ${n}">`);
      if (n >= 8) b.hidden = true;
      return b.previousElementSibling.focus();
    }
    if (act === "openform" || act === "closeform") {
      const open = act === "openform", form = $("#" + name);
      if (!open) form.reset();
      form.hidden = !open;
      $("#" + name + "view").hidden = open;
      return open ? $("input, textarea", form).focus() : undefined;
    }
    if (act === "tag") {
      const on = b.getAttribute("aria-pressed") !== "true";
      if (on && $("#new").querySelectorAll(".tag[aria-pressed=true]").length >= 2) return toast("You can tag 2 extra communities.");
      b.setAttribute("aria-pressed", on);
      return b.classList.toggle("on", on);
    }
    if (act === "toggle") {
      const on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", on);
      b.classList.toggle("on", on);
      if (name === "poll") {
        $("#pollfields").hidden = !on;
        $("#new textarea").placeholder = on ? "Ask a question" : "What's happening?";
        if (on) $("#pollfields input").focus();
      }
      if (name === "event") $("#eventfields").hidden = !on;
      const w = $("#warn");
      if (w && b.closest("#comment")) w.textContent = warning(me.username, !!w.dataset.allowed, on);
      return place();
    }
    if (act === "showpass") {
      const p = $("#auth [name=password]"), show = p.type === "password";
      p.type = show ? "text" : "password";
      return (b.textContent = show ? "Hide password" : "Show password");
    }
    if (act === "share") {
      if (!(await shareLink(`${location.origin}${postUrl(known.get(id)?.p ?? { id })}`)) || !me) return;
      const { error } = await db.from("shares").insert({ post_id: id, user_id: me.id });
      if (error) { if (error.code === "23505") return; throw error; } // each person counts once
      return patch((root) => root.querySelectorAll(`[data-act=share][data-id="${id}"] .n`).forEach((x) => (x.textContent = Number(x.textContent) + 1)));
    }
    if (act === "close") return navigated ? history.back() : (location.hash = "#/");
    if (act === "utab") { utab = v; return render(); }
    if (act === "logout") { ok(await db.auth.signOut()); me = null; blocked = new Set(); outbox = []; forget(); store.set("tatah_me", null); location.hash = "#/"; return; }
    if (act === "resend") return send(outbox.find((o) => o.key === id));
    if (act === "discard") {
      const o = outbox.find((x) => x.key === id);
      outbox = outbox.filter((x) => x !== o);
      drawOutbox();
      return await removeImages([o.image]);
    }
    if (act === "pollcard") return await shareCard(known.get(id).p);
    if (act === "pollpick") {
      const on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", on);
      return b.classList.toggle("on", on);
    }
    if (act === "pollvote" || act === "pollsubmit") {
      const box = b.closest(".pollbox");
      const choices = act === "pollvote" ? [Number(v)] : [...box.querySelectorAll("[aria-pressed=true]")].map((x) => Number(x.dataset.v));
      if (!choices.length) return toast("Pick at least one option.", true);
      if (box.dataset.busy) return;
      box.dataset.busy = "1";
      try {
        const res = ok(await db.rpc("vote_poll_many", { p_visitor: visitor, p_post: id, p_choices: choices }));
        myPolls[id] = res.choices;
        store.set("tatah_polls", myPolls);
        const post = known.get(id)?.p;
        if (post) {
          Object.assign(post, { poll_counts: res.counts, poll_voters: res.voters });
          patch((root) => root.querySelectorAll(`[data-poll="${id}"]`).forEach((x) => (x.innerHTML = pollInner(post))));
        }
      } finally { delete box.dataset.busy; }
      return;
    }
    if (!me) { location.hash = "#/login"; return; }
    if (act === "reply") {
      replyTo = id;
      $("#replying").hidden = false;
      $("#replying span").textContent = "Replying to " + name;
      return $("#comment textarea").focus();
    }
    if (act === "cancelreply") { replyTo = null; return ($("#replying").hidden = true); }
    const key = { post_id: id, user_id: me.id };
    if (act === "accept") {
      const room = ok(await db.rpc("join_by_invite", { p_code: name }));
      store.set("tatah_invite", null);
      forget();
      return (location.hash = "#/c/" + room);
    }
    if (act === "invite") {
      const { code } = ok(await db.from("community_invites").select("code").eq("community", name).single());
      return await shareLink(`${location.origin}/i/${code}`);
    }
    if (act === "resetinvite") {
      if (!(await ask("Reset invite link?", "The old link will stop working.", "Reset link"))) return;
      ok(await db.rpc("reset_invite", { p_community: name }));
      return toast("New invite link ready. Tap Invite people to share it.");
    }
    if (act === "join") {
      if (b.classList.contains("on") && b.dataset.private && !(await ask("Leave community?", "It is invite only, so you will need a new invite to return.", "Leave"))) return;
      if (b.classList.contains("on")) ok(await db.from("memberships").delete().match({ community: name, user_id: me.id }));
      else ok(await db.from("memberships").insert({ community: name, user_id: me.id }));
      forget();
      return render(true);
    }
    if (act === "vote") {
      // Show the change at once, then save it
      const up = $(`[data-act=vote][data-id="${id}"][data-v="1"]`), down = $(`[data-act=vote][data-id="${id}"][data-v="-1"]`);
      const before = up?.classList.contains("on") ? 1 : down?.classList.contains("on") ? -1 : 0;
      const after = before === Number(v) ? 0 : Number(v);
      const show = (from, to) => patch((root) => {
        root.querySelectorAll(`[data-act=vote][data-id="${id}"]`).forEach((x) => x.classList.toggle("on", Number(x.dataset.v) === to));
        root.querySelectorAll(".vote").forEach((s) => { if (Number(s.firstElementChild.dataset.id) === id) { const n = s.querySelector(".score"); n.textContent = Number(n.textContent) + to - from; } });
      });
      show(before, after);
      voteChain = voteChain.then(async () => {
        try {
          if (!after) ok(await db.from("votes").delete().match(key));
          else ok(await db.from("votes").upsert({ ...key, value: after }));
        } catch (err) { show(after, before); fail(err); }
      });
      return;
    }
    if (act === "like") {
      const on = b.classList.contains("on");
      const show = (liked) => patch((root) => root.querySelectorAll(`[data-act=like][data-id="${id}"]`).forEach((x) => {
        const was = x.classList.contains("on");
        x.classList.toggle("on", liked);
        const n = x.querySelector(".n");
        if (n && was !== liked) n.textContent = Number(n.textContent) + (liked ? 1 : -1);
      }));
      show(!on);
      voteChain = voteChain.then(async () => {
        try {
          if (on) ok(await db.from("likes").delete().match(key));
          else ok(await db.from("likes").insert(key));
        } catch (err) { show(on); fail(err); }
      });
      return;
    }
    if (act === "save") {
      const on = b.classList.contains("on");
      const show = (saved) => patch((root) => root.querySelectorAll(`[data-act=save][data-id="${id}"]`).forEach((x) => { x.classList.toggle("on", saved); x.querySelector(".label").textContent = saved ? "Saved" : "Save"; }));
      show(!on);
      try {
        if (on) ok(await db.from("saves").delete().match(key));
        else ok(await db.from("saves").insert(key));
      } catch (err) { show(on); throw err; }
      return;
    }
    if (act === "report") return askReason("post", id);
    if (act === "reportcomment") return askReason("comment", id);
    if (act === "reason") {
      closeSheet();
      const table = name === "post" ? "reports" : "comment_reports";
      const { error } = await db.from(table).insert({ [name + "_id"]: id, user_id: me.id, reason: v });
      if (error && error.code !== "23505") throw error;
      return toast(error ? "You already reported this." : "Reported. A moderator will look at it.");
    }
    if (act === "block") {
      const on = blocked.has(name);
      if (!on && !(await ask("Block user?", "You won't see their named posts and comments.", "Block"))) return;
      if (on) ok(await db.from("blocks").delete().match({ user_id: me.id, blocked: name }));
      else ok(await db.from("blocks").insert({ user_id: me.id, blocked: name }));
      on ? blocked.delete(name) : blocked.add(name);
      forget();
      return render(true);
    }
    if (act === "mod") {
      if (v !== "keep" && !(await ask(v === "ban" ? "Remove and ban?" : "Remove?", v === "ban" ? "The content is removed and the account can no longer post." : "This content will be removed for everyone.", v === "ban" ? "Remove and ban" : "Remove"))) return;
      const images = ok(await db.rpc("mod_action", { p_kind: name, p_id: id, p_action: v }));
      await removeImages(images || []).catch(console.error);
      forget();
      toast(v === "keep" ? "Kept and restored." : "Removed.");
      return render(true);
    }
    if (act === "unmod") {
      if (!(await ask("Remove moderator?", `u/${name} will lose moderator tools.`, "Remove"))) return;
      ok(await db.rpc("mod_set", { p_username: name, p_on: false }));
      return render(true);
    }
    if (act === "unban") {
      ok(await db.rpc("mod_unban", { p_id: id }));
      return render(true);
    }
    if (act === "delete") {
      if (!(await ask("Delete post?", "The post and all its comments will be removed for everyone.", "Delete"))) return;
      const p = ok(await db.from("posts").select("image_url").eq("id", id).single());
      const c = ok(await db.from("comments").select("image_url").eq("post_id", id));
      await removeImages([p.image_url, ...c.map((x) => x.image_url)]).catch(console.error);
      ok(await db.from("posts").delete().eq("id", id));
      toast("Post deleted.");
      forget();
      known.delete(id);
      location.hash = "#/";
      return;
    }
    if (act === "uncomment") {
      if (!(await ask("Delete comment?", "This comment and its replies will be removed.", "Delete"))) return;
      const thread = b.closest(".thread");
      thread.hidden = true; // disappears at once
      try {
        const photos = ok(await db.from("comments").select("image_url").or(`id.eq.${id},parent_id.eq.${id}`));
        ok(await db.from("comments").delete().eq("id", id));
        await removeImages(photos.map((x) => x.image_url)).catch(console.error);
      } catch (err) { thread.hidden = false; throw err; }
      cache.clear();
      toast("Comment deleted.");
      return render(true);
    }
  } catch (err) { fail(err); }
});

async function authSubmit(form, f) {
  const mode = form.dataset.mode;
  const email = (f.get("email") || "").trim(), password = f.get("password") || "", username = (f.get("username") || "").trim();
  const bad = (field, message) => { const el = form.elements[field]; el.setAttribute("aria-invalid", "true"); el.focus(); throw new Error(message); };
  const back = location.origin + "/";
  if (mode === "signup" && !/^[A-Za-z0-9_]{3,20}$/.test(username)) bad("username", "Username needs 3-20 letters, numbers or _ (no spaces).");
  if (mode !== "newpassword" && !/^\S+@\S+\.\S+$/.test(email)) bad("email", "Enter a valid email address.");
  if (mode !== "forgot" && !password) bad("password", "Enter your password.");
  if ((mode === "signup" || mode === "newpassword") && password.length < 8) bad("password", "Password needs at least 8 characters.");
  if (mode === "forgot") {
    ok(await db.auth.resetPasswordForEmail(email, { redirectTo: back }));
    form.innerHTML = `<h1>Check your email</h1><p>If <b>${esc(email)}</b> has an account, a reset link is on its way.</p><a class="pill solid wide" href="#/login">Back to log in</a>`;
    return;
  }
  if (mode === "newpassword") {
    ok(await db.auth.updateUser({ password }));
    toast("Password saved.");
  }
  if (mode === "signup") {
    if (ok(await db.from("profiles").select("id").ilike("username", like(username))).length) bad("username", "That username is taken. Try another.");
    const data = ok(await db.auth.signUp({ email, password, options: { data: { username, ref: store.get("tatah_ref") }, emailRedirectTo: back } }));
    if (data.user && data.user.identities?.length === 0) bad("email", "That email already has an account. Log in instead.");
    if (!data.session) {
      form.innerHTML = `<h1>Check your email</h1><p>We sent a confirmation link to <b>${esc(email)}</b>. Tap it, then log in.</p><a class="pill solid wide" href="#/login">Go to log in</a>`;
      return;
    }
  }
  if (mode === "login") ok(await db.auth.signInWithPassword({ email, password }));
  forget();
  await loadMe();
  const invite = store.get("tatah_invite");
  location.hash = invite ? "#/invite/" + invite : "#/";
}

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, f = new FormData(form);
  if (form.id === "new" || form.id === "comment") {
    await dbReady;
    const pressed = (el) => el?.getAttribute("aria-pressed") === "true";
    if (form.id === "new") {
      const text = f.get("text").trim();
      if (!text) return toast("Write something first.", true);
      // The first line becomes the headline
      let title = text.split("\n")[0];
      if (title.length > 200) title = title.slice(0, 200).replace(/\s+\S*$/, "");
      const community = f.get("community");
      if (!community) return toast("Choose a community first.", true);
      const tags = [...form.querySelectorAll(".tag[aria-pressed=true]")].map((x) => x.dataset.name), anon = pressed($("[data-name=anon]", form));
      let poll = null;
      if (pressed($("[data-name=poll]", form))) {
        poll = f.getAll("option").map((o) => o.trim()).filter(Boolean);
        if (poll.length < 2) return toast("Add at least 2 options.", true);
        if (new Set(poll.map((o) => o.toLowerCase())).size < poll.length) return toast("Poll options must be different.", true);
      }
      let starts = null;
      if (pressed($("[data-name=event]", form))) {
        const t = new Date(f.get("starts"));
        if (isNaN(t)) return toast("Choose when the event starts.", true);
        if (t < Date.now() - 240000 || t > Date.now() + 59 * 86400000) return toast("Pick a time from now up to 59 days ahead.", true);
        starts = t.toISOString();
      }
      queue({ kind: "post", community, tags, anon, text, rpc: "create_post", args: { p_community: community, p_title: title, p_body: text.slice(title.length).trim(), p_anon: anon, p_allow_anon: pressed($("[data-name=allow]", form)), p_tags: tags, p_poll: poll, p_multi: !!poll && f.get("multi") === "on", p_starts: starts, p_minutes: starts ? Number(f.get("minutes")) : null } });
      sort = "New"; term = "";
      location.replace("#/");
    } else {
      const body = f.get("body").trim();
      if (!body && !picked) return toast("Write a comment or add a photo.", true);
      const post = Number(form.dataset.id), anon = pressed($("[data-act=toggle]", form));
      queue({ kind: "comment", post, anon, text: body, rpc: "create_comment", args: { p_post: post, p_parent: replyTo, p_body: body, p_anon: anon } });
      replyTo = null;
      $("#replying").hidden = true;
      $("textarea", form).value = "";
      $("textarea", form).style.height = "auto";
      place();
      $("#outbox")?.lastElementChild?.scrollIntoView({ block: "center" });
    }
    return;
  }
  if (form.id === "addmod") {
    const username = f.get("username").trim().replace(/^u\//, "");
    if (!username) return;
    try {
      if (!(await ask("Add moderator?", `u/${username} will be able to remove content and ban users.`, "Add"))) return;
      ok(await db.rpc("mod_set", { p_username: username, p_on: true }));
      toast("Moderator added.");
      document.activeElement.blur();
      form.reset();
      form.hidden = true;
      $("#addmodview").hidden = false;
      await render(true);
    } catch (err) { fail(err); }
    return;
  }
  if (form.id === "bio") {
    try {
      const bio = f.get("bio").trim();
      ok(await db.from("profiles").update({ bio }).eq("id", me.id));
      cache.clear();
      painted = "";
      $("textarea", form).defaultValue = bio;
      $("#biotext").textContent = bio;
      $("[data-act=openform]").textContent = bio ? "Edit bio" : "Add bio";
      document.activeElement.blur();
      form.hidden = true;
      $("#bioview").hidden = false;
      toast("Bio saved.");
    } catch (err) { fail(err); }
    return;
  }
  if (form.id === "search") {
    term = f.get("q").trim();
    document.activeElement.blur();
    if (!route()[1]) render(); else location.hash = "#/";
    return;
  }
  if (form.dataset.busy) return; // stops double posting
  form.dataset.busy = "1";
  const button = $("button.solid", form), label = button?.textContent;
  if (button) { button.disabled = true; button.textContent = "Please wait…"; }
  const errorLine = $(".formerror", form);
  if (errorLine) errorLine.textContent = "";
  try {
    if (form.id === "auth") await authSubmit(form, f);
    if (form.id === "edit") {
      const p = editing, locked = p.poll_options && p.poll_counts.some(Boolean);
      const text = f.get("text").trim();
      if (!text) throw new Error("A post can't be empty.");
      let title = p.title, body = p.body;
      // leave the words exactly as they were unless they were changed
      if (!locked && text !== [p.title, p.body].filter(Boolean).join("\n").trim()) {
        title = text.split("\n")[0];
        if (title.length > 200) title = title.slice(0, 200).replace(/\s+\S*$/, "");
        body = text.slice(title.length).trim();
      }
      const fresh = picked ? await upload(picked.blob) : null;
      const image = fresh ?? ($("#current") ? p.image_url : null);
      try {
        ok(await db.rpc("edit_post", { p_post: p.id, p_title: title, p_body: body, p_image: image }));
      } catch (err) { await removeImages([fresh]); throw err; }
      if (p.image_url && p.image_url !== image) await removeImages([p.image_url]).catch(console.error);
      forget();
      known.delete(p.id);
      document.activeElement.blur();
      toast("Post updated.");
      if (navigated) history.back(); else location.replace("#/post/" + p.id);
    }
    if (form.id === "community") {
      const name = f.get("name").trim();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) throw new Error("Name needs 3-20 letters, numbers or _ (no spaces).");
      ok(await db.from("communities").insert({ name, created_by: me.id, description: f.get("description").trim(), rules: f.get("rules").trim(), private: f.get("private") === "on" }));
      ok(await db.from("memberships").insert({ community: name, user_id: me.id }));
      forget();
      location.hash = "#/c/" + name;
    }
  } catch (err) {
    if (errorLine) errorLine.textContent = friendly(err); else fail(err);
  } finally {
    delete form.dataset.busy;
    if (button) { button.disabled = false; button.textContent = label; }
  }
});

async function loadMe() {
  const { data } = await db.auth.getSession();
  if (!data.session) { me = null; return store.set("tatah_me", null); }
  const id = data.session.user.id;
  const fetchMe = async () => { me = ok(await db.from("profiles").select("*").eq("id", id).maybeSingle()); store.set("tatah_me", me); };
  if (me?.id === id) { // use the saved name now, check it quietly
    const wasMod = me.is_mod;
    fetchMe().then(() => { if (me?.is_mod !== wasMod) { cache.clear(); render(true); } }).catch(console.error);
  }
  else await fetchMe();
  const { data: rows } = await db.from("blocks").select("blocked");
  blocked = new Set((rows || []).map((x) => x.blocked));
}

let lastUrl = location.href;
function arrived() {
  if (location.href === lastUrl) return;
  const from = new URL(lastUrl);
  if (/^\/[pc]\//.test(location.pathname) && location.hash.startsWith("#/")) history.replaceState(history.state, "", "/" + location.hash);
  lastUrl = location.href;
  navigated = true;
  positions.set(from.pathname + from.hash, app.scrollTop);
  const c = from.pathname.split("/c/")[1];
  if (location.hash === "#/submit") sessionStorage.setItem("from", c ? decodeURIComponent(c) : "");
  if (!location.hash.startsWith("#/u/")) utab = "Posts";
  closeSheet();
  render();
}
addEventListener("hashchange", arrived);
addEventListener("popstate", arrived);
// Post and community links move inside the app without reloading
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href]"), href = a?.getAttribute("href");
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target || !/^\/($|p\/|c\/)/.test(href) || e.target.closest("[data-act]")) return;
  e.preventDefault();
  if (href !== here()) history.pushState(null, "", href);
  arrived();
});

// Show the last home page at once while the connection starts
me = store.get("tatah_me");
const saved = store.get("tatah_home");
if (saved && saved.user === (me?.id ?? null)) cache.set("/|Hot||Posts", saved.html).set("/#/|Hot||Posts", saved.html);
if (!route()[1] && saved) paint(saved.html, "");

try {
  const linkError = new URLSearchParams(location.hash.slice(1)).get("error_description");
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  db = createClient(SUPABASE_URL, SUPABASE_KEY);
  // Fires when someone opens a password reset link
  db.auth.onAuthStateChange((event) => { if (event === "PASSWORD_RECOVERY") setTimeout(() => (location.hash = "#/newpassword")); });
  await loadMe();
  ready();
  if (linkError) toast("That email link has expired. Request a new one.", true);
  await render();
} catch (e) {
  fail(e);
  if (!$("article")) app.innerHTML = `<div class="empty">${esc(friendly(e))}<br><br><button onclick="location.reload()">Reload</button></div>`;
}
