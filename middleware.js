// Gives shared links a preview (title, text, photo) in WhatsApp and other apps.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

export const config = { matcher: ["/p/:id", "/i/:code", "/sitemap.xml", "/robots.txt"] };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const api = async (path, body) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: { apikey: SUPABASE_KEY, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return res.ok ? res.json() : [];
};
const send = (body, type, status = 200) => new Response(body, { status, headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" } });
const tags = (title, text, url, image) => `<meta property="og:type" content="article"><meta property="og:site_name" content="Tatah.Site">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(text)}">
<meta property="og:url" content="${esc(url)}"><meta name="description" content="${esc(text)}">
${image ? `<meta property="og:image" content="${esc(image)}"><meta name="twitter:card" content="summary_large_image">` : ""}`;

export default async function middleware(request) {
  const url = new URL(request.url);
  const [, kind, value] = url.pathname.split("/");

  if (kind === "robots.txt") return send(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`, "text/plain");
  if (kind === "sitemap.xml") {
    // Only public posts come back, because this is read without logging in
    const posts = await api("feed?select=id,created_at,edited_at&order=id.desc&limit=1000");
    const rows = posts.map((p) => `<url><loc>${url.origin}/p/${p.id}</loc><lastmod>${(p.edited_at || p.created_at).slice(0, 10)}</lastmod></url>`);
    return send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${url.origin}/</loc></url>${rows.join("")}</urlset>`, "application/xml");
  }

  if (kind === "i" && /^[a-f0-9]{32}$/.test(value)) {
    const [c] = await api("rpc/invite_info", { p_code: value });
    const title = c ? `Join t/${c.name} on Tatah.Site` : "Tatah.Site";
    const text = clip(c?.description || "You have been invited to a community.", 200);
    return send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="robots" content="noindex">
${tags(title, text, url.href)}</head><body><a href="/#/invite/${value}">Open in Tatah.Site</a><script>location.replace("/#/invite/${value}")</script></body></html>`, "text/html");
  }

  // A post page: the app itself, with the words already in it for search engines and previews
  const page = await (await fetch(new URL("/index.html", url))).text();
  if (kind !== "p" || !/^\d+$/.test(value)) return send(page, "text/html", 404);
  const [p] = await api(`feed?id=eq.${value}&select=*`);
  if (!p) return send(page.replace("<head>", '<head><meta name="robots" content="noindex">'), "text/html", 404);
  const comments = await api(`comments?post_id=eq.${value}&select=body,profiles!comments_author_fkey(username)&order=created_at&limit=50`);
  const votes = p.poll_counts?.reduce((x, y) => x + y, 0) ?? 0;
  let title = clip(p.title, 90);
  let text = clip([p.body, `t/${p.community} · ${p.comment_count} comments · ${p.talking} talking now`].filter(Boolean).join(" | "), 200);
  if (p.poll_options) {
    title = clip("Poll: " + p.title, 90);
    text = clip(`Tap to vote: ${p.poll_options.join(" or ")} · ${votes} ${votes === 1 ? "vote" : "votes"} so far. No account needed.`, 200);
  }
  if (p.starts_at) {
    const at = new Date(p.starts_at).toLocaleString("en-NG", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    title = clip("Live room: " + p.title, 90);
    text = clip(`${at} (Nigeria time). ${text}`, 200);
  }
  const content = `<article><p><a href="/">Tatah.Site</a> · t/${esc(p.community)} · ${esc(p.username ? "u/" + p.username : "Anonymous")}</p>
<h1>${esc(p.title)}</h1><p>${esc(p.body)}</p>${p.image_url ? `<img class="media" src="${esc(p.image_url)}" alt="">` : ""}
${comments.map((c) => `<div class="thread"><b>${esc(c.profiles ? "u/" + c.profiles.username : "Anonymous")}</b><p>${esc(c.body)}</p></div>`).join("")}</article>`;
  const link = `${url.origin}/p/${value}`;
  const html = page
    .replace(/<meta (property="og:|name="description")[^>]*>\s*/g, "")
    .replace(/<title>.*?<\/title>/, () => `<title>${esc(title)} · Tatah.Site</title><link rel="canonical" href="${esc(link)}">${tags(title, text, link, p.image_url)}`)
    .replace(/(<main id="app">)[\s\S]*?(<\/main>)/, (_, a, b) => a + content + b);
  return send(html, "text/html");
}
