// Gives shared links a preview (title, text, photo) in WhatsApp and other apps.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

export const config = { matcher: ["/p/:id", "/i/:code"] };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const api = async (path, body) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: { apikey: SUPABASE_KEY, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return res.ok ? (await res.json())[0] : null;
};

export default async function middleware(request) {
  const url = new URL(request.url);
  const [, kind, value] = url.pathname.split("/");
  let title = "Tatah", text = "See what people are talking about now.", image = "", target = "/";
  try {
    if (kind === "p" && /^\d+$/.test(value)) {
      target = `/#/post/${value}`;
      const p = await api(`feed?id=eq.${value}&select=title,body,image_url,community,username,comment_count,talking,poll_options,poll_counts`);
      if (p) {
        title = clip(p.title, 90);
        const facts = `t/${p.community} · ${p.username ? "u/" + p.username : "Anonymous"} · ${p.comment_count} comments · ${p.talking} talking now`;
        text = clip([p.body, facts].filter(Boolean).join(" | "), 200);
        image = p.image_url || "";
        if (p.poll_options) {
          const votes = p.poll_counts.reduce((x, y) => x + y, 0);
          title = clip("Poll: " + p.title, 90);
          text = clip(`Tap to vote: ${p.poll_options.join(" or ")} · ${votes} ${votes === 1 ? "vote" : "votes"} so far. No account needed.`, 200);
        }
      }
    } else if (kind === "i" && /^[a-f0-9]{32}$/.test(value)) {
      target = `/#/invite/${value}`;
      const c = await api("rpc/invite_info", { p_code: value });
      if (c) {
        title = `Join t/${c.name} on Tatah`;
        text = clip(c.description || "You have been invited to a community.", 200);
      }
    }
  } catch (e) {
    console.error(e);
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta property="og:type" content="article"><meta property="og:site_name" content="Tatah">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(text)}">
<meta property="og:url" content="${esc(url.href)}">
${image ? `<meta property="og:image" content="${esc(image)}"><meta name="twitter:card" content="summary_large_image">` : ""}
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body><p><a href="${target}">Open in Tatah</a></p><script>location.replace(${JSON.stringify(target)})</script></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
