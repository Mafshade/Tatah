import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const $ = (s) => document.querySelector(s);
const app = $("#app");
const demo = !SUPABASE_URL || !SUPABASE_KEY;
let db, me = null, sort = "Hot", term = "", replyTo = null, turn = 0;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const say = (text) => { $("#notice").textContent = text; $("#notice").hidden = !text; };
const ok = ({ data, error }) => { if (error) throw error; return data; };
const ago = (t) => {
  const m = Math.floor((Date.now() - new Date(t)) / 60000);
  return m < 1 ? "now" : m < 60 ? m + "m" : m < 1440 ? Math.floor(m / 60) + "h" : Math.floor(m / 1440) + "d";
};
const sample = (id, community, title, score, comment_count, talking) =>
  ({ id, community, title, score, comment_count, talking, body: "Sample post for demo mode.", username: "demo", created_at: new Date(Date.now() - id * 3600000) });
const samples = [
  sample(1, "Politics", "How much is fuel in your area today?", 128, 46, 23),
  sample(2, "Music", "Which song are you replaying this week?", 87, 31, 12),
  sample(3, "Entertainment", "What Nollywood film should everyone watch?", 54, 19, 7),
];

function card(p, full, mine = {}, saved = new Set()) {
  const v = mine[p.id];
  return `<article>
    <div class="mute"><a href="#/c/${esc(p.community)}"><b>t/${esc(p.community)}</b></a> · u/${esc(p.username)} · ${ago(p.created_at)}${p.hidden ? " · hidden after reports" : ""}</div>
    <a href="#/post/${p.id}"><h2>${esc(p.title)}</h2>
    ${full ? `<p>${esc(p.body)}</p>` : ""}
    ${p.image_url ? `<img src="${esc(p.image_url)}" alt="${esc(p.title)}" loading="lazy">` : ""}</a>
    <div class="live">● ${p.talking} ${p.talking == 1 ? "person" : "people"} talking now</div>
    <div class="actions">
      <span class="pill"><button data-act="vote" data-id="${p.id}" data-v="1" class="${v === 1 ? "on" : ""}" aria-label="Upvote">▲</button>${p.score}<button data-act="vote" data-id="${p.id}" data-v="-1" class="${v === -1 ? "on" : ""}" aria-label="Downvote">▼</button></span>
      <a class="pill" href="#/post/${p.id}">${p.comment_count} comments</a>
      <button data-act="share" data-id="${p.id}">Share</button>
      <button data-act="save" data-id="${p.id}">${saved.has(p.id) ? "Saved" : "Save"}</button>
      ${full && me ? `<button data-act="report" data-id="${p.id}">Report</button>` : ""}
      ${full && me && (p.author === me.id || me.is_mod) ? `<button data-act="delete" data-id="${p.id}">Delete</button>` : ""}
    </div></article>`;
}

async function myMarks(posts) {
  if (!me || !posts.length) return [{}, new Set()];
  const ids = posts.map((p) => p.id);
  const [v, s] = await Promise.all([
    db.from("votes").select("post_id,value").eq("user_id", me.id).in("post_id", ids),
    db.from("saves").select("post_id").eq("user_id", me.id).in("post_id", ids),
  ]);
  return [Object.fromEntries(ok(v).map((x) => [x.post_id, x.value])), new Set(ok(s).map((x) => x.post_id))];
}

async function communities() {
  return demo ? ["Entertainment", "Music", "Politics"] : ok(await db.from("communities").select("name").order("name")).map((c) => c.name);
}

async function feed(community) {
  let posts;
  if (demo) posts = samples.filter((p) => (!community || p.community === community) && p.title.toLowerCase().includes(term.toLowerCase()));
  else {
    let q = db.from("feed").select("*");
    if (community) q = q.eq("community", community);
    if (term) q = q.ilike("title", `%${term.replace(/[%_\\]/g, "\\$&")}%`);
    if (sort === "Hot") q = q.order("talking", { ascending: false }).order("score", { ascending: false });
    if (sort === "Top") q = q.order("score", { ascending: false });
    posts = ok(await q.order("created_at", { ascending: false }).limit(50));
  }
  const [mine, saved] = await myMarks(posts);
  return `<div class="tabs">${community ? `<b>t/${esc(community)}</b>` : ""}${["Hot", "New", "Top"].map((s) => `<button data-act="sort" data-v="${s}" class="${s === sort ? "on" : ""}">${s}</button>`).join("")}</div>
    ${posts.map((p) => card(p, false, mine, saved)).join("") || '<div class="pad">No posts yet. Tap Create to start one.</div>'}`;
}

async function post(id) {
  const p = demo ? samples.find((x) => x.id === id) : ok(await db.from("feed").select("*").eq("id", id).maybeSingle());
  if (!p) return '<div class="pad">This post is not available.</div>';
  const list = demo ? [] : ok(await db.from("comments").select("*, profiles(username)").eq("post_id", id).order("created_at").limit(500));
  const [mine, saved] = await myMarks([p]);
  const thread = (parent) => list.filter((c) => c.parent_id === parent).map((c) => `<div class="thread">
    <div class="mute">u/${esc(c.profiles.username)} · ${ago(c.created_at)}</div><p>${esc(c.body)}</p>
    <button data-act="reply" data-id="${c.id}">Reply</button>
    ${me && (c.author === me.id || me.is_mod) ? `<button data-act="uncomment" data-id="${c.id}">Delete</button>` : ""}
    ${thread(c.id)}</div>`).join("");
  return `${card(p, true, mine, saved)}<div class="pad">
    <form id="comment" class="stack" data-id="${p.id}"><div class="mute" id="replying"></div>
    <textarea name="body" rows="2" maxlength="2000" required placeholder="Add a comment"></textarea><button class="solid">Comment</button></form>
    ${thread(null)}</div>`;
}

async function submit() {
  return `<form id="new" class="pad stack"><h1>Create a post</h1>
    <select name="community" aria-label="Community">${(await communities()).map((c) => `<option>${esc(c)}</option>`).join("")}</select>
    <input name="title" maxlength="200" required placeholder="Title">
    <textarea name="body" rows="5" maxlength="5000" placeholder="Body text (optional)"></textarea>
    <label class="mute">Photo (optional)<input type="file" name="photo" accept="image/*"></label>
    <button class="solid">Post</button></form>`;
}

const login = () => `<form id="auth" class="pad stack"><h1>Log in or sign up</h1>
  <input name="email" type="email" required placeholder="Email" autocomplete="email">
  <input name="password" type="password" required minlength="8" placeholder="Password (8 or more characters)">
  <input name="username" pattern="[A-Za-z0-9_]{3,20}" placeholder="Username (only for sign up)">
  <button class="solid" value="in">Log in</button> <button value="up">Sign up</button></form>`;

async function profile() {
  if (!me) return login();
  const posts = ok(await db.from("feed").select("*").eq("author", me.id).order("created_at", { ascending: false }));
  const ids = ok(await db.from("saves").select("post_id").eq("user_id", me.id)).map((x) => x.post_id);
  const kept = ids.length ? ok(await db.from("feed").select("*").in("id", ids)) : [];
  const [mine, saved] = await myMarks([...posts, ...kept]);
  const list = (items) => items.map((p) => card(p, false, mine, saved)).join("") || '<div class="pad mute">Nothing here yet.</div>';
  return `<div class="pad"><h1>u/${esc(me.username)}</h1><div class="mute">${posts.reduce((n, p) => n + p.score, 0)} karma</div><button data-act="logout">Log out</button></div>
    <h2 class="pad">Your posts</h2>${list(posts)}<h2 class="pad">Saved</h2>${list(kept)}`;
}

async function communityList() {
  return `<form id="community" class="pad stack"><h1>Communities</h1>
    <input name="name" required pattern="[A-Za-z0-9_]{3,20}" placeholder="New community name, no spaces"><button class="solid">Create community</button></form>
    ${(await communities()).map((c) => `<a href="#/c/${esc(c)}"><div class="pad"><b>t/${esc(c)}</b></div></a>`).join("")}`;
}

async function render() {
  const mine = ++turn;
  const [, page = "", arg = ""] = location.hash.split("/");
  try {
    const html = await (page === "post" ? post(Number(arg)) : page === "c" ? feed(decodeURIComponent(arg)) : page === "submit" ? (me || demo ? submit() : login())
      : page === "login" ? login() : page === "profile" ? profile() : page === "communities" ? communityList() : feed());
    if (mine !== turn) return;
    app.innerHTML = html;
    replyTo = null;
  } catch (e) {
    say("Couldn't load that. " + e.message);
  }
  $("#account").textContent = me ? me.username : "Log in";
  $("#account").href = me ? "#/profile" : "#/login";
}

// Shrinks photos before upload
async function shrink(file) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1200 / Math.max(img.width, img.height));
  const cv = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise((done) => cv.toBlob(done, "image/jpeg", 0.8));
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const { act, v } = b.dataset, id = Number(b.dataset.id);
  try {
    say("");
    if (act === "sort") { sort = v; return render(); }
    if (act === "share") {
      const url = `${location.origin}${location.pathname}#/post/${id}`;
      if (navigator.share) return await navigator.share({ url }).catch(() => {});
      await navigator.clipboard.writeText(url);
      return say("Link copied.");
    }
    if (demo) return say("Demo mode: connect Supabase to use this.");
    if (act === "logout") { ok(await db.auth.signOut()); me = null; location.hash = "#/"; return render(); }
    if (!me) { location.hash = "#/login"; return; }
    if (act === "reply") {
      replyTo = id;
      $("#replying").textContent = "Replying to " + b.parentElement.querySelector(".mute").textContent.split(" · ")[0];
      return $("#comment textarea").focus();
    }
    const key = { post_id: id, user_id: me.id };
    if (act === "vote") {
      if (b.classList.contains("on")) ok(await db.from("votes").delete().match(key));
      else ok(await db.from("votes").upsert({ ...key, value: Number(v) }));
    }
    if (act === "save") {
      if (b.textContent === "Saved") ok(await db.from("saves").delete().match(key));
      else ok(await db.from("saves").insert(key));
    }
    if (act === "report") {
      const { error } = await db.from("reports").insert(key);
      if (error && error.code !== "23505") throw error;
      return say("Reported. Thank you.");
    }
    if (act === "delete") {
      if (!confirm("Delete this post?")) return;
      const p = ok(await db.from("posts").select("image_url").eq("id", id).single());
      ok(await db.from("posts").delete().eq("id", id));
      if (p.image_url) await db.storage.from("images").remove([p.image_url.split("/images/")[1]]);
      location.hash = "#/";
    }
    if (act === "uncomment") {
      if (!confirm("Delete this comment and its replies?")) return;
      ok(await db.from("comments").delete().eq("id", id));
    }
    render();
  } catch (err) {
    say("That didn't work. " + err.message);
  }
});

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, f = new FormData(form), button = e.submitter;
  if (form.id === "search") { term = f.get("q").trim(); if (location.hash === "#/") render(); else location.hash = "#/"; return; }
  if (demo) return say("Demo mode: connect Supabase to use this.");
  if (!me && form.id !== "auth") { location.hash = "#/login"; return; }
  if (button) button.disabled = true;
  try {
    say("");
    if (form.id === "auth") {
      const email = f.get("email"), password = f.get("password");
      if (button?.value === "up") {
        const username = f.get("username").trim();
        if (!username) return say("Choose a username to sign up.");
        const data = ok(await db.auth.signUp({ email, password, options: { data: { username }, emailRedirectTo: location.origin + location.pathname } }));
        if (!data.session) return say("Check your email and tap the link to confirm your account.");
      } else ok(await db.auth.signInWithPassword({ email, password }));
      await who();
      location.hash = "#/";
    }
    if (form.id === "new") {
      let image_url = null;
      const file = f.get("photo");
      if (file?.size) {
        const path = `${me.id}/${crypto.randomUUID()}.jpg`;
        ok(await db.storage.from("images").upload(path, await shrink(file), { contentType: "image/jpeg" }));
        image_url = db.storage.from("images").getPublicUrl(path).data.publicUrl;
      }
      const row = ok(await db.from("posts").insert({ community: f.get("community"), author: me.id, title: f.get("title").trim(), body: f.get("body").trim(), image_url }).select("id").single());
      location.hash = "#/post/" + row.id;
    }
    if (form.id === "comment") {
      ok(await db.from("comments").insert({ post_id: Number(form.dataset.id), parent_id: replyTo, author: me.id, body: f.get("body").trim() }));
      render();
    }
    if (form.id === "community") {
      const name = f.get("name").trim();
      ok(await db.from("communities").insert({ name, created_by: me.id }));
      location.hash = "#/c/" + name;
    }
  } catch (err) {
    say("That didn't work. " + err.message);
  } finally {
    if (button) button.disabled = false;
  }
});

async function who() {
  const { data } = await db.auth.getSession();
  me = data.session ? ok(await db.from("profiles").select("*").eq("id", data.session.user.id).single()) : null;
}

addEventListener("hashchange", () => { say(""); render(); scrollTo(0, 0); });

try {
  if (demo) say("Demo mode: these are sample posts. Nothing is saved yet.");
  else {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
    db = createClient(SUPABASE_URL, SUPABASE_KEY);
    await who();
    // Refresh headcounts on the home and community feeds
    setInterval(() => { if (!document.hidden && /^(#\/?|#\/c\/.*)?$/.test(location.hash)) render(); }, 60000);
  }
} catch (e) {
  say("Couldn't connect. " + e.message);
}
render();
