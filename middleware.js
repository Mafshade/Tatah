// Gives shared links a preview (title, text, photo) in WhatsApp and other apps.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

export const config = { matcher: ["/", "/p/:path*", "/c/:name", "/i/:code", "/sitemap.xml", "/robots.txt"] };

const ABOUT = "Tatah.Site is where Nigerians discuss politics, music and entertainment: live rooms, polls and conversations happening now.";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
// Must match the app's version so both produce the same address
const slug = (t) => String(t ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
const postPath = (p) => `/p/${p.id}${slug(p.title) ? "/" + slug(p.title) : ""}`;
const api = async (path, body) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: { apikey: SUPABASE_KEY, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Database said ${res.status}`);
  return res.json();
};
const send = (body, type, status = 200) => new Response(body, { status, headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=0, must-revalidate" } });

// The app's own page, with this address's title, description and words already in it
async function page(url, { title, text = ABOUT, path, image, content, data, type = "website", hide = false, status = 200 }) {
  const shell = await (await fetch(new URL("/index.html", url))).text();
  const link = url.origin + path;
  const head = `<title>${esc(title)}</title>
<meta name="description" content="${esc(text)}">
<meta name="robots" content="${hide ? "noindex" : "index,follow,max-image-preview:large"}">
${hide ? "" : `<link rel="canonical" href="${esc(link)}">`}
<meta property="og:type" content="${type}"><meta property="og:site_name" content="Tatah.Site"><meta property="og:locale" content="en_NG">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(text)}"><meta property="og:url" content="${esc(link)}">
<meta property="og:image" content="${esc(image || url.origin + "/icon-512.png")}">
<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">
${data ? `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>` : ""}`;
  let html = shell.replace(/<meta (property="og:|name="description")[^>]*>\s*/g, "").replace(/<title>.*?<\/title>/, () => head);
  if (content) html = html.replace(/(<main id="app">)[\s\S]*?(<\/main>)/, (_, a, b) => a + content + b);
  return send(html, "text/html", status);
}
const list = (posts) => posts.map((p) => `<article><p class="mute"><a href="/c/${esc(p.community)}">t/${esc(p.community)}</a> · ${esc(p.username ? "u/" + p.username : "Anonymous")}</p>
<h2><a href="${postPath(p)}">${esc(p.title)}</a></h2><p>${esc(clip(p.body || "", 200))}</p></article>`).join("");
const missing = (url) => page(url, { title: "Not found · Tatah.Site", path: url.pathname, hide: true, status: 404 });

async function handle(url) {
  const [, kind, value = ""] = url.pathname.split("/");

  if (kind === "robots.txt") return send(`User-agent: *\nAllow: /\nDisallow: /i/\nSitemap: ${url.origin}/sitemap.xml\n`, "text/plain");
  if (kind === "sitemap.xml") {
    // Read without logging in, so only public content is ever listed
    const [posts, rooms] = await Promise.all([api("feed?select=id,title,created_at,edited_at&order=id.desc&limit=5000"), api("community_list?select=name")]);
    const row = (path, date) => `<url><loc>${url.origin}${path}</loc>${date ? `<lastmod>${date.slice(0, 10)}</lastmod>` : ""}</url>`;
    return send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${row("/")}${rooms.map((c) => row("/c/" + c.name)).join("")}${posts.map((p) => row(postPath(p), p.edited_at || p.created_at)).join("")}</urlset>`, "application/xml");
  }

  if (!kind) {
    const [posts, rooms] = await Promise.all([api("feed?select=*&order=created_at.desc&limit=30"), api("community_list?select=name&order=members.desc&limit=50")]);
    return page(url, {
      title: "Tatah.Site · Nigerian politics, music and entertainment discussions", path: "/",
      content: `<div class="pad"><h1>Tatah.Site</h1><p>${esc(ABOUT)}</p><p>${rooms.map((c) => `<a href="/c/${esc(c.name)}">t/${esc(c.name)}</a>`).join(" · ")}</p></div>${list(posts)}`,
      data: { "@context": "https://schema.org", "@type": "WebSite", name: "Tatah.Site", url: url.origin + "/" },
    });
  }

  if (kind === "c") {
    if (!/^[A-Za-z0-9_]{3,20}$/.test(value)) return missing(url);
    const [c] = await api(`community_list?select=*&name=eq.${value}`);
    if (!c) return missing(url);
    const posts = await api(`feed?select=*&or=(community.eq.${value},tags.cs.%7B${value}%7D)&order=created_at.desc&limit=30`);
    return page(url, {
      title: `t/${c.name} discussions · Tatah.Site`, path: `/c/${c.name}`, hide: !posts.length,
      text: clip(c.description || `Latest ${c.name} conversations and polls on Tatah.Site.`, 160),
      content: `<div class="pad"><h1>t/${esc(c.name)}</h1><p>${esc(c.description)}</p></div>${list(posts)}`,
    });
  }

  if (kind === "i") {
    if (!/^[a-f0-9]{32}$/.test(value)) return missing(url);
    const [c] = await api("rpc/invite_info", { p_code: value });
    const title = c ? `Join t/${c.name} on Tatah.Site` : "Tatah.Site";
    const html = await page(url, { title, text: clip(c?.description || "You have been invited to a community.", 160), path: url.pathname, hide: true });
    return send((await html.text()).replace("</body>", `<script>location.replace("/#/invite/${value}")</script></body>`), "text/html");
  }

  if (!/^\d+$/.test(value)) return missing(url);
  const [p] = await api(`feed?id=eq.${value}&select=*`);
  if (!p) return missing(url);
  // One address per post: old or mistyped ones are sent to the readable one
  if (url.pathname !== postPath(p)) return new Response(null, { status: 301, headers: { location: url.origin + postPath(p) + url.search } });
  const comments = await api(`comments?post_id=eq.${value}&select=body,created_at,profiles!comments_author_fkey(username)&order=created_at&limit=100`);
  const votes = p.poll_voters || (p.poll_counts?.reduce((x, y) => x + y, 0) ?? 0);
  let title = clip(p.title, 90);
  let text = clip(p.body || `Join the conversation in t/${p.community}: ${p.comment_count} comments.`, 160);
  if (p.poll_options) {
    title = clip("Poll: " + p.title, 90);
    text = clip(`Tap to vote: ${p.poll_options.join(" or ")} · ${votes} ${votes === 1 ? "vote" : "votes"} so far. No account needed.`, 200);
  }
  if (p.starts_at) {
    const at = new Date(p.starts_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    title = clip("Live room: " + p.title, 90);
    text = clip(`${at} (Nigeria time). ${text}`, 200);
  }
  const person = (name) => ({ "@type": "Person", name: name || "Anonymous", ...(name && { url: `${url.origin}/#/u/${name}` }) });
  return page(url, {
    title: `${title} · Tatah.Site`, text, path: postPath(p), image: p.image_url, type: "article",
    content: `<article><p class="mute"><a href="/">Tatah.Site</a> · <a href="/c/${esc(p.community)}">t/${esc(p.community)}</a> · ${esc(p.username ? "u/" + p.username : "Anonymous")} · <time datetime="${p.created_at}">${p.created_at.slice(0, 10)}</time></p>
<h1>${esc(p.title)}</h1><p>${esc(p.body)}</p>${p.image_url ? `<img class="media" src="${esc(p.image_url)}" alt="${esc(p.title)}">` : ""}
${p.poll_options ? `<ul>${p.poll_options.map((o) => `<li>${esc(o)}</li>`).join("")}</ul>` : ""}
${comments.map((c) => `<div class="thread"><b>${esc(c.profiles ? "u/" + c.profiles.username : "Anonymous")}</b><p>${esc(c.body)}</p></div>`).join("")}</article>`,
    data: {
      "@context": "https://schema.org", "@type": "DiscussionForumPosting", headline: clip(p.title, 110), text: p.body || p.title,
      url: url.origin + postPath(p), datePublished: p.created_at, ...(p.edited_at && { dateModified: p.edited_at }),
      author: person(p.username), ...(p.image_url && { image: p.image_url }),
      interactionStatistic: [{ "@type": "InteractionCounter", interactionType: "https://schema.org/CommentAction", userInteractionCount: p.comment_count },
        { "@type": "InteractionCounter", interactionType: "https://schema.org/LikeAction", userInteractionCount: p.like_count }],
      comment: comments.filter((c) => c.body).map((c) => ({ "@type": "Comment", text: c.body, datePublished: c.created_at, author: person(c.profiles?.username) })),
    },
  });
}

export default async function middleware(request) {
  try {
    return await handle(new URL(request.url));
  } catch (e) {
    console.error(e); // if anything fails, serve the normal app
  }
}
