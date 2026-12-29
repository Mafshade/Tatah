import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const $ = (s, root = document) => root.querySelector(s);
const app = $("#app");
let db, me = null, sort = "Hot", term = "", replyTo = null, turn = 0, toastTimer;
let picked = null; // photo waiting to be sent: { blob, url }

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
  t.innerHTML = `<span>${esc(text)}</span><button data-act="closetoast" aria-label="Close">✕</button>`;
  t.hidden = false;
  toastTimer = setTimeout(() => (t.hidden = true), bad ? 7000 : 3000);
}
const fail = (e) => { console.error(e); toast(friendly(e), true); };

const avatar = (name) => name ? `<span class="avatar">${esc(name[0].toUpperCase())}</span>` : '<span class="avatar anon">?</span>';
const who = (name) => (name ? "u/" + esc(name) : "Anonymous");

/* ---------- Data helpers ---------- */
async function marks(posts) {
  const empty = { votes: {}, saved: new Set(), own: new Set() };
  if (!me || !posts.length) return empty;
  const ids = posts.map((p) => p.id);
  const [v, s, a] = await Promise.all([
    db.from("votes").select("post_id,value").eq("user_id", me.id).in("post_id", ids),
    db.from("saves").select("post_id").eq("user_id", me.id).in("post_id", ids),
    db.from("anon_posts").select("post_id").in("post_id", ids),
  ]);
  return { votes: Object.fromEntries(ok(v).map((x) => [x.post_id, x.value])), saved: new Set(ok(s).map((x) => x.post_id)), own: new Set(ok(a).map((x) => x.post_id)) };
}
const communities = async () => ok(await db.from("community_list").select("*").order("members", { ascending: false }).order("name"));
const joined = async () => (me ? ok(await db.from("memberships").select("community").eq("user_id", me.id)).map((x) => x.community) : []);

/* ---------- Views ---------- */
function card(p, m, full = false) {
  const v = m.votes[p.id];
  const mine = me && (p.author === me.id || m.own.has(p.id));
  const body = p.body ? `<p class="${full ? "" : "clamp mute"}">${esc(p.body)}</p>` : "";
  const inner = `<h2>${esc(p.title)}</h2>${body}${p.image_url ? `<img class="media" src="${esc(p.image_url)}" alt="" loading="lazy">` : ""}`;
  return `<article>
    <div class="row">${avatar(p.username)}<div><a href="#/c/${esc(p.community)}"><b>t/${esc(p.community)}</b></a>
      <div class="mute">${who(p.username)}${mine && !p.username ? " (you)" : ""} · ${ago(p.created_at)}${p.hidden ? " · hidden after reports" : ""}</div></div></div>
    ${full ? inner : `<a href="#/post/${p.id}">${inner}</a>`}
    <div class="live">● ${p.talking} ${p.talking == 1 ? "person" : "people"} talking now</div>
    <div class="actions">
      <span class="pill vote"><button data-act="vote" data-id="${p.id}" data-v="1" class="${v === 1 ? "on" : ""}" aria-label="Upvote">▲</button>${p.score}<button data-act="vote" data-id="${p.id}" data-v="-1" class="${v === -1 ? "on" : ""}" aria-label="Downvote">▼</button></span>
      <a class="pill" href="#/post/${p.id}">💬 ${p.comment_count}</a>
      <button data-act="share" data-id="${p.id}">Share</button>
      <button data-act="save" data-id="${p.id}" class="${m.saved.has(p.id) ? "on" : ""}">${m.saved.has(p.id) ? "Saved" : "Save"}</button>
      ${full && me && !mine ? `<button data-act="report" data-id="${p.id}">Report</button>` : ""}
      ${full && (mine || me?.is_mod) ? `<button data-act="delete" data-id="${p.id}">Delete</button>` : ""}
    </div></article>`;
}
const cards = (posts, m, none) => posts.map((p) => card(p, m)).join("") || `<div class="empty">${none}</div>`;

async function feed(name) {
  let info = null, mineList = [];
  if (name) {
    info = ok(await db.from("community_list").select("*").eq("name", name).maybeSingle());
    if (!info) return '<div class="empty">That community does not exist.</div>';
    mineList = await joined();
  }
  let q = db.from("feed").select("*");
  if (name) q = q.eq("community", name);
  if (term) q = q.ilike("title", `%${like(term)}%`);
  if (sort === "Hot") q = q.order("talking", { ascending: false }).order("score", { ascending: false });
  if (sort === "Top") q = q.order("score", { ascending: false });
  if (sort === "Joined") { const list = await joined(); q = q.in("community", list.length ? list : ["-"]); }
  const posts = ok(await q.order("created_at", { ascending: false }).limit(50));
  const m = await marks(posts);
  const isIn = mineList.includes(name);
  const head = info ? `<div class="banner"></div><div class="pad">
      <div class="row"><div class="grow"><h1>t/${esc(info.name)}</h1><div class="mute">${info.members} ${info.members == 1 ? "member" : "members"}</div></div>
      <button data-act="join" data-name="${esc(info.name)}" class="${isIn ? "on" : "solid"}">${isIn ? "Joined" : "Join"}</button></div>
      ${info.description ? `<p>${esc(info.description)}</p>` : ""}
      ${info.rules ? `<details><summary>Community rules</summary><p>${esc(info.rules)}</p></details>` : ""}</div>` : "";
  const tabs = ["Hot", "New", "Top", ...(me && !name ? ["Joined"] : [])];
  return `${head}<div class="tabs">${tabs.map((s) => `<button data-act="sort" data-v="${s}" class="${s === sort ? "on" : ""}">${s}</button>`).join("")}
    ${term ? `<button data-act="clearsearch">✕ ${esc(term)}</button>` : ""}</div>
    ${cards(posts, m, sort === "Joined" ? "Join a community to fill this feed." : "No posts yet. Be the first to say something.")}`;
}

async function postPage(id) {
  const p = ok(await db.from("feed").select("*").eq("id", id).maybeSingle());
  if (!p) return '<div class="empty">This post is not available.</div>';
  const list = ok(await db.from("comments").select("*, profiles(username)").eq("post_id", id).order("created_at").limit(500));
  const own = new Set(me && list.length ? ok(await db.from("anon_comments").select("comment_id").in("comment_id", list.map((c) => c.id))).map((x) => x.comment_id) : []);
  const m = await marks([p]);
  const thread = (parent) => list.filter((c) => c.parent_id === parent).map((c) => {
    const name = c.profiles?.username, mine = me && (c.author === me.id || own.has(c.id));
    return `<div class="thread"><div class="row">${avatar(name)}<div class="mute"><b>${who(name)}</b>${mine && !name ? " (you)" : ""} · ${ago(c.created_at)}</div></div>
      <p>${esc(c.body)}</p>${c.image_url ? `<img class="media" src="${esc(c.image_url)}" alt="" loading="lazy">` : ""}
      <button data-act="reply" data-id="${c.id}" data-name="${esc(name || "Anonymous")}">Reply</button>
      ${mine || me?.is_mod ? `<button data-act="uncomment" data-id="${c.id}">Delete</button>` : ""}
      ${thread(c.id)}</div>`;
  }).join("");
  const bar = me ? `<form id="comment" data-id="${p.id}">
      <div class="row mute" id="replying" hidden><span class="grow"></span><button type="button" data-act="cancelreply">✕</button></div>
      <div id="preview"></div>
      <textarea name="body" rows="1" maxlength="2000" placeholder="Add a comment" aria-label="Add a comment"></textarea>
      <div class="row">
        <label class="pill tool" aria-label="Add image">🖼️<input type="file" accept="image/*" hidden></label>
        <button type="button" class="tool ${m.votes[p.id] === 1 ? "on" : ""}" data-act="vote" data-id="${p.id}" data-v="1" aria-label="Like this post">👍</button>
        ${p.allow_anon ? '<button type="button" class="tool" data-act="toggle" aria-pressed="false">🕶️ Anonymous</button>' : ""}
        <span class="grow"></span><button class="solid">Send ➤</button>
      </div></form>`
    : `<form id="comment"><a class="pill solid wide" href="#/login">Log in to comment</a></form>`;
  return `<div class="tabs"><a class="pill" href="#/">← Back</a></div>${card(p, m, true)}
    <div class="pad">${thread(null) || '<div class="empty">No comments yet. Start the conversation.</div>'}</div>${bar}`;
}

async function composer() {
  const [all, mineList] = await Promise.all([communities(), joined()]);
  const from = sessionStorage.getItem("from");
  all.sort((a, b) => mineList.includes(b.name) - mineList.includes(a.name));
  return `<form id="new" class="compose">
    <div class="row bar"><button type="button" data-act="back">Cancel</button><button class="solid" id="postbtn" disabled>Post</button></div>
    <div class="write">${avatar(me.username)}<div class="grow">
      <select name="community" aria-label="Community">${all.map((c) => `<option ${c.name === from ? "selected" : ""} value="${esc(c.name)}">t/${esc(c.name)}</option>`).join("")}</select>
      <textarea name="text" maxlength="5000" placeholder="What's happening?" aria-label="Post text"></textarea>
      <div id="preview"></div></div></div>
    <div class="row tools">
      <label class="pill tool">🖼️ Photo<input type="file" accept="image/*" hidden></label>
      <button type="button" class="tool" data-act="toggle" data-name="anon" aria-pressed="false">🕶️ Post anonymously</button>
      <button type="button" class="tool" data-act="toggle" data-name="allow" aria-pressed="false">💬 Allow anonymous comments</button>
      <span class="grow"></span><span class="mute" id="count">0/5000</span>
    </div></form>`;
}

function authPage(mode) {
  const title = { login: "Welcome back", signup: "Join Tatah", forgot: "Reset your password", newpassword: "Choose a new password" }[mode];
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
  const m = await marks([...named, ...hidden, ...kept]);
  return `<div class="banner"></div><div class="pad row">${avatar(me.username)}<div class="grow"><h1>u/${esc(me.username)}</h1>
      <div class="mute">${named.reduce((n, p) => n + p.score, 0)} karma</div></div><button data-act="logout">Log out</button></div>
    <h2 class="pad">Your posts</h2>${cards(named, m, "You haven't posted yet.")}
    ${hidden.length ? `<h2 class="pad">Your anonymous posts (only you see this list)</h2>${cards(hidden, m, "")}` : ""}
    <h2 class="pad">Saved</h2>${cards(kept, m, "Nothing saved yet.")}`;
}

async function communityList() {
  const [all, mineList] = await Promise.all([communities(), joined()]);
  return `<div class="pad row"><h1 class="grow">Communities</h1><a class="pill solid" href="#/newcommunity">＋ Create</a></div>
    ${all.map((c) => `<div class="pad row">${avatar(c.name)}<a class="grow" href="#/c/${esc(c.name)}"><b>t/${esc(c.name)}</b>
      <div class="mute">${c.members} ${c.members == 1 ? "member" : "members"}${c.description ? " · " + esc(c.description) : ""}</div></a>
      <button data-act="join" data-name="${esc(c.name)}" class="${mineList.includes(c.name) ? "on" : "solid"}">${mineList.includes(c.name) ? "Joined" : "Join"}</button></div>`).join("")}`;
}

const newCommunity = () => `<form id="community" class="pad stack" novalidate><h1>Create a community</h1>
  <input name="name" maxlength="20" placeholder="Name, no spaces (e.g. NaijaFootball)" aria-label="Name">
  <textarea name="description" rows="3" maxlength="300" placeholder="What is it about?" aria-label="Description"></textarea>
  <textarea name="rules" rows="4" maxlength="1000" placeholder="Rules (optional)" aria-label="Rules"></textarea>
  <p class="formerror" role="alert"></p><button class="solid wide">Create community</button></form>`;

/* ---------- Router ---------- */
async function render(keepScroll = false) {
  const mine = ++turn;
  const [, page = "", arg = ""] = location.hash.startsWith("#/") ? location.hash.split("/") : [];
  const y = scrollY;
  const needsLogin = ["submit", "profile", "newcommunity"].includes(page) && !me;
  try {
    const html = await (needsLogin ? authPage("login")
      : page === "post" ? postPage(Number(arg)) : page === "c" ? feed(decodeURIComponent(arg))
      : page === "submit" ? composer() : page === "profile" ? profile()
      : page === "communities" ? communityList() : page === "newcommunity" ? newCommunity()
      : ["login", "signup", "forgot", "newpassword"].includes(page) ? authPage(page) : feed());
    if (mine !== turn) return;
    clearPhoto();
    replyTo = null;
    app.innerHTML = html;
    document.body.classList.toggle("composing", page === "submit" && !!me);
    document.body.classList.toggle("reading", page === "post" && !!$("#comment"));
    scrollTo(0, keepScroll ? y : 0);
  } catch (e) {
    if (mine !== turn) return;
    fail(e);
    app.innerHTML = `<div class="empty">${esc(friendly(e))}<br><br><button data-act="retry">Try again</button></div>`;
  }
  $("#account").textContent = me ? me.username : "Log in";
  $("#account").href = me ? "#/profile" : "#/login";
}

/* ---------- Photos ---------- */
async function shrink(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1200 / Math.max(img.width, img.height));
  const cv = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise((done, no) => cv.toBlob((b) => (b ? done(b) : no(new Error("Couldn't read that photo."))), "image/jpeg", 0.8));
}
function clearPhoto() {
  if (picked) URL.revokeObjectURL(picked.url);
  picked = null;
  if ($("#preview")) $("#preview").innerHTML = "";
}
async function upload() {
  if (!picked) return null;
  const path = `p/${crypto.randomUUID()}.jpg`;
  ok(await db.storage.from("images").upload(path, picked.blob, { contentType: "image/jpeg" }));
  return db.storage.from("images").getPublicUrl(path).data.publicUrl;
}
const removeImages = async (urls) => {
  const paths = urls.filter(Boolean).map((u) => u.split("/images/")[1]);
  if (paths.length) await db.storage.from("images").remove(paths);
};

/* ---------- Events ---------- */
document.addEventListener("change", async (e) => {
  if (e.target.type !== "file" || !e.target.files[0]) return;
  try {
    const blob = await shrink(e.target.files[0]);
    clearPhoto();
    picked = { blob, url: URL.createObjectURL(blob) };
    $("#preview").innerHTML = `<div class="preview"><img class="media" src="${picked.url}" alt="Your photo"><button type="button" data-act="nophoto" aria-label="Remove photo">✕</button></div>`;
  } catch { toast("Couldn't read that photo. Try a JPG or PNG.", true); }
  e.target.value = "";
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.tagName === "TEXTAREA" && t.closest("#comment, #new")) {
    t.style.height = "auto";
    t.style.height = t.scrollHeight + "px";
  }
  if (t.name === "text") {
    $("#count").textContent = `${t.value.length}/5000`;
    $("#postbtn").disabled = !t.value.trim();
  }
  if (t.getAttribute("aria-invalid")) t.removeAttribute("aria-invalid");
});

// Keep the comment bar just above the phone keyboard
const vv = window.visualViewport;
const fit = () => document.documentElement.style.setProperty("--kb", Math.max(0, innerHeight - vv.height - vv.offsetTop) + "px");
vv?.addEventListener("resize", fit);
vv?.addEventListener("scroll", fit);

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const { act, v, name } = b.dataset, id = Number(b.dataset.id);
  try {
    if (act === "closetoast") return ($("#toast").hidden = true);
    if (act === "retry") return render();
    if (act === "back") return history.length > 1 ? history.back() : (location.hash = "#/");
    if (act === "sort") { sort = v; return render(true); }
    if (act === "clearsearch") { term = ""; $("#search input").value = ""; return render(); }
    if (act === "nophoto") return clearPhoto();
    if (act === "toggle") {
      const on = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", on);
      return b.classList.toggle("on", on);
    }
    if (act === "showpass") {
      const p = $("#auth [name=password]"), show = p.type === "password";
      p.type = show ? "text" : "password";
      return (b.textContent = show ? "Hide password" : "Show password");
    }
    if (act === "share") {
      const url = `${location.origin}${location.pathname}#/post/${id}`;
      if (navigator.share) return await navigator.share({ url }).catch(() => {});
      await navigator.clipboard.writeText(url);
      return toast("Link copied.");
    }
    if (act === "logout") { ok(await db.auth.signOut()); me = null; location.hash = "#/"; return render(); }
    if (!me) { location.hash = "#/login"; return; }
    if (act === "reply") {
      replyTo = id;
      $("#replying").hidden = false;
      $("#replying span").textContent = "Replying to " + name;
      return $("#comment textarea").focus();
    }
    if (act === "cancelreply") { replyTo = null; return ($("#replying").hidden = true); }
    const key = { post_id: id, user_id: me.id };
    if (act === "join") {
      if (b.classList.contains("on")) ok(await db.from("memberships").delete().match({ community: name, user_id: me.id }));
      else ok(await db.from("memberships").insert({ community: name, user_id: me.id }));
      return render(true);
    }
    if (act === "vote") {
      const on = b.classList.contains("on");
      if (on) ok(await db.from("votes").delete().match(key));
      else ok(await db.from("votes").upsert({ ...key, value: Number(v) }));
      // Update in place so a half-written comment is not lost
      const p = ok(await db.from("feed").select("score").eq("id", id).single());
      document.querySelectorAll(`[data-act=vote][data-id="${id}"]`).forEach((x) => x.classList.toggle("on", !on && x.dataset.v === v));
      document.querySelectorAll(".vote").forEach((s) => { if (s.firstElementChild.dataset.id == id) s.childNodes[1].textContent = p.score; });
      return;
    }
    if (act === "save") {
      const on = b.classList.contains("on");
      if (on) ok(await db.from("saves").delete().match(key));
      else ok(await db.from("saves").insert(key));
      b.classList.toggle("on", !on);
      return (b.textContent = on ? "Save" : "Saved");
    }
    if (act === "report") {
      const { error } = await db.from("reports").insert(key);
      if (error && error.code !== "23505") throw error;
      return toast("Reported. Thank you.");
    }
    if (act === "delete") {
      if (!confirm("Delete this post?")) return;
      const p = ok(await db.from("posts").select("image_url").eq("id", id).single());
      const c = ok(await db.from("comments").select("image_url").eq("post_id", id));
      await removeImages([p.image_url, ...c.map((x) => x.image_url)]).catch(console.error);
      ok(await db.from("posts").delete().eq("id", id));
      toast("Post deleted.");
      location.hash = "#/";
      return;
    }
    if (act === "uncomment") {
      if (!confirm("Delete this comment and its replies?")) return;
      ok(await db.from("comments").delete().eq("id", id));
      return render(true);
    }
  } catch (err) { fail(err); }
});

async function authSubmit(form, f) {
  const mode = form.dataset.mode;
  const email = (f.get("email") || "").trim(), password = f.get("password") || "", username = (f.get("username") || "").trim();
  const bad = (field, message) => { const el = form.elements[field]; el.setAttribute("aria-invalid", "true"); el.focus(); throw new Error(message); };
  const back = location.origin + location.pathname;
  if (mode === "signup" && !/^[A-Za-z0-9_]{3,20}$/.test(username)) bad("username", "Username needs 3-20 letters, numbers or _ (no spaces).");
  if (mode !== "newpassword" && !/^\S+@\S+\.\S+$/.test(email)) bad("email", "Enter a valid email address.");
  if (mode !== "forgot" && !password) bad("password", "Enter your password.");
  if ((mode === "signup" || mode === "newpassword") && password.length < 8) bad("password", "Password needs at least 8 characters.");
  if (mode === "forgot") {
    ok(await db.auth.resetPasswordForEmail(email, { redirectTo: back }));
    return toast("If that email has an account, a reset link is on its way.");
  }
  if (mode === "newpassword") {
    ok(await db.auth.updateUser({ password }));
    toast("Password saved.");
  }
  if (mode === "signup") {
    if (ok(await db.from("profiles").select("id").ilike("username", like(username))).length) bad("username", "That username is taken. Try another.");
    const data = ok(await db.auth.signUp({ email, password, options: { data: { username }, emailRedirectTo: back } }));
    if (data.user && data.user.identities?.length === 0) bad("email", "That email already has an account. Log in instead.");
    if (!data.session) {
      form.innerHTML = `<h1>Check your email</h1><p>We sent a confirmation link to <b>${esc(email)}</b>. Tap it, then log in.</p><a class="pill solid wide" href="#/login">Go to log in</a>`;
      return;
    }
  }
  if (mode === "login") ok(await db.auth.signInWithPassword({ email, password }));
  await loadMe();
  location.hash = "#/";
}

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, f = new FormData(form);
  if (form.id === "search") {
    term = f.get("q").trim();
    document.activeElement.blur();
    if (location.hash === "#/") render(); else location.hash = "#/";
    return;
  }
  if (form.dataset.busy) return; // stops double posting
  form.dataset.busy = "1";
  const button = $("button.solid", form), label = button?.textContent;
  if (button) { button.disabled = true; button.textContent = "Please wait…"; }
  const errorLine = $(".formerror", form);
  if (errorLine) errorLine.textContent = "";
  const pressed = (name) => $(`[data-name=${name}]`, form)?.getAttribute("aria-pressed") === "true";
  try {
    if (form.id === "auth") await authSubmit(form, f);
    if (form.id === "new") {
      const text = f.get("text").trim();
      if (!text) throw new Error("Write something first.");
      // The first line becomes the headline
      let title = text.split("\n")[0];
      if (title.length > 200) title = title.slice(0, 200).replace(/\s+\S*$/, "");
      const image = await upload();
      let id;
      try {
        id = ok(await db.rpc("create_post", { p_community: f.get("community"), p_title: title, p_body: text.slice(title.length).trim(), p_image: image, p_anon: pressed("anon"), p_allow_anon: pressed("allow") }));
      } catch (err) { await removeImages([image]); throw err; }
      location.replace("#/post/" + id);
    }
    if (form.id === "comment") {
      const body = f.get("body").trim();
      if (!body && !picked) throw new Error("Write a comment or add a photo.");
      const image = await upload();
      try {
        ok(await db.rpc("create_comment", { p_post: Number(form.dataset.id), p_parent: replyTo, p_body: body, p_image: image, p_anon: $("[data-act=toggle]", form)?.getAttribute("aria-pressed") === "true" }));
      } catch (err) { await removeImages([image]); throw err; }
      document.activeElement.blur();
      await render(true);
    }
    if (form.id === "community") {
      const name = f.get("name").trim();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) throw new Error("Name needs 3-20 letters, numbers or _ (no spaces).");
      ok(await db.from("communities").insert({ name, created_by: me.id, description: f.get("description").trim(), rules: f.get("rules").trim() }));
      ok(await db.from("memberships").insert({ community: name, user_id: me.id }));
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
  me = data.session ? ok(await db.from("profiles").select("*").eq("id", data.session.user.id).maybeSingle()) : null;
}

addEventListener("hashchange", (e) => {
  const c = e.oldURL.split("#/c/")[1];
  if (location.hash === "#/submit") sessionStorage.setItem("from", c ? decodeURIComponent(c) : "");
  render();
});

try {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  const linkError = new URLSearchParams(location.hash.slice(1)).get("error_description");
  db = createClient(SUPABASE_URL, SUPABASE_KEY);
  // Fires when someone opens a password reset link
  db.auth.onAuthStateChange((event) => { if (event === "PASSWORD_RECOVERY") setTimeout(() => (location.hash = "#/newpassword")); });
  await loadMe();
  if (linkError) toast("That email link has expired. Request a new one.", true);
  await render();
} catch (e) {
  fail(e);
  app.innerHTML = `<div class="empty">${esc(friendly(e))}<br><br><button onclick="location.reload()">Reload</button></div>`;
}
