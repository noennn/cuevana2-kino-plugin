const BASE = "https://www.cuevana2.lat";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

async function fetchText(pathOrUrl, waitFor) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : BASE + pathOrUrl;
  try {
    const r = await kino.fetch(url, { maxBytes: 2000000, headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8" } });
    if (r.ok && !/just a moment|cf-chl|challenge-platform/i.test(r.text())) return r.text();
  } catch (e) {}
  if (kino.browser && typeof kino.browser.page === "function") {
    try {
      const page = await kino.browser.page(url, { waitFor: waitFor || "", timeoutMs: 15000 });
      if (page && page.html) return page.html;
    } catch (e) {}
  }
  throw kino.error("unavailable", "page read failed");
}

function decodeEntities(s) {
  return s.replace(/&#x([0-9a-fA-F]+);/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

function absPoster(raw) {
  if (!raw) return undefined;
  let u = raw;
  if (u.indexOf("url=") !== -1) {
    const m = u.match(/url=([^&\s]+)/);
    if (m) u = m[1];
  }
  try { u = decodeURIComponent(u); } catch (e) {}
  u = u.replace(/&amp;/g, "&");
  if (u.indexOf("//") === 0) u = "https:" + u;
  if (u.indexOf("/") === 0) u = BASE + u;
  return u;
}

function parseCards(html) {
  const out = [];
  const seen = new Set();
  const articles = html.match(/<article>[\s\S]*?<\/article>/g) || [];
  for (const a of articles) {
    const hrefM = a.match(/href="(\/(?:pelicula|serie)\/[^"]+)"/);
    if (!hrefM) continue;
    const path = hrefM[1];
    const slug = path.split("/").pop();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const kind = path.indexOf("/pelicula/") === 0 ? "movie" : "series";
    const titleM = a.match(/<h2[^>]*>([^<]+)<\/h2>/) || a.match(/alt="([^"]+)"/);
    const title = titleM ? decodeEntities(titleM[1].trim()) : slug;
    const imgM = a.match(/srcSet="([^"]+)"/) || a.match(/src="([^"]+)"/);
    const poster = imgM ? absPoster(imgM[1]) : undefined;
    const yearM = a.match(/<span>(\d{4})<\/span>/);
    const item = { id: slug, ref: path, title, kind };
    if (poster) item.poster = poster;
    if (yearM) item.year = yearM[1];
    item.open = { screen: { route: "title", args: { ref: path } } };
    out.push(item);
  }
  return out;
}

function nextData(html) {
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

function findKey(obj, key) {
  if (!obj || typeof obj !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  for (const k in obj) {
    const v = findKey(obj[k], key);
    if (v !== undefined) return v;
  }
  return undefined;
}

export async function search(query) {
  const q = (query && typeof query === "object") ? (query.q || "") : query;
  if (!q || !String(q).trim()) return [];
  const html = await fetchText("/search?q=" + encodeURIComponent(q), "article");
  return parseCards(html);
}

export async function home() {
  const rows = [];
  try {
    const html = await fetchText("/peliculas", "article");
    const items = parseCards(html).slice(0, 24);
    if (items.length) rows.push({ id: "peliculas", title: "Películas", ref: "/peliculas", items });
  } catch (e) {}
  try {
    const html = await fetchText("/series", "article");
    const items = parseCards(html).slice(0, 24);
    if (items.length) rows.push({ id: "series", title: "Series", ref: "/series", items });
  } catch (e) {}
  return rows;
}

export async function categories() {
  return [
    { id: "peliculas", title: "Películas", ref: "/peliculas" },
    { id: "series", title: "Series", ref: "/series" },
  ];
}

export async function browse(ref, cursor) {
  const base = (typeof ref === "string" && ref) ? ref : "/peliculas";
  const p = cursor ? Math.max(1, parseInt(cursor)) : 1;
  const url = base + (p > 1 ? "/page/" + p : "");
  const html = await fetchText(url, "article");
  const items = parseCards(html);
  let next = null;
  if (new RegExp('href="' + base + "/page/" + (p + 1) + '"').test(html)) next = String(p + 1);
  return { items, next };
}

export async function episodes(ref) {
  const html = await fetchText(ref, "article");
  const titleM = html.match(/<h1[^>]*>([^<]+)<\/h1>/) || html.match(/<meta property="og:title" content="([^"]+)"/);
  const posterM = html.match(/<meta property="og:image" content="([^"]+)"/);
  const series = {
    title: titleM ? decodeEntities(titleM[1].trim()) : ref,
    poster: posterM ? absPoster(posterM[1]) : undefined,
  };
  const nd = nextData(html);
  const castNames = castFromData(nd);
  if (castNames.length) {
    series.overview = "⭐ Actores: " + castNames.join(", ");
    series.title += " ⭐ " + castNames[0];
  }
  const seasons = nd ? findKey(nd, "seasons") : null;
  const slug = ref.split("/").pop();
  const out = [];
  if (Array.isArray(seasons)) {
    for (const season of seasons) {
      const sn = season.number || 1;
      const eps = season.episodes || [];
      for (const ep of eps) {
        const en = ep.number;
        if (!en) continue;
        out.push({
          season: sn,
          number: en,
          ref: "/episodio/" + slug + "-" + sn + "x" + en,
          title: ep.title ? decodeEntities(ep.title) : ("Capítulo " + en),
          still: ep.image ? absPoster(ep.image) : undefined,
        });
      }
    }
  }
  out.sort((a, b) => a.season - b.season || a.number - b.number);
  return { series, episodes: out };
}

function castFromData(nd) {
  if (!nd) return [];
  const cast = findKey(nd, "cast");
  const list = cast && Array.isArray(cast.acting) ? cast.acting : (Array.isArray(cast) ? cast : []);
  const out = [];
  for (const c of list) {
    const name = c && typeof c === "object" ? c.name : c;
    if (name) out.push(String(name).trim());
    if (out.length >= 5) break;
  }
  return out;
}

export async function details(ref) {
  const html = await fetchText(ref, "article");
  const titleM = html.match(/<h1[^>]*>([^<]+)<\/h1>/) || html.match(/<meta property="og:title" content="([^"]+)"/);
  const posterM = html.match(/<meta property="og:image" content="([^"]+)"/);
  const nd = nextData(html);
  const names = castFromData(nd);
  const out = {
    title: (titleM ? decodeEntities(titleM[1].trim()) : "") + (names.length ? " ⭐ " + names[0] : ""),
    poster: posterM ? absPoster(posterM[1]) : undefined,
  };
  if (names.length) out.overview = "⭐ Actores: " + names.join(", ");
  const genres = nd ? findKey(nd, "genres") : null;
  if (Array.isArray(genres) && genres.length) {
    const gs = genres.map((g) => (g && typeof g === "object" ? g.name : g)).filter(Boolean).slice(0, 3);
    if (gs.length) out.genres = gs;
  }
  return out;
}

export async function screen({ route, args } = {}) {
  const p = (route && route.params) || {};
  const ref =
    p.ref ||
    (p.args && p.args.ref) ||
    (args && args.ref) ||
    ((route && route.args && route.args.ref) || "");
  const html = await fetchText(ref, "article");
  const titleM = html.match(/<h1[^>]*>([^<]+)<\/h1>/) || html.match(/<meta property="og:title" content="([^"]+)"/);
  const posterM = html.match(/<meta property="og:image" content="([^"]+)"/);
  const nd = nextData(html);
  const names = castFromData(nd);
  const title = titleM ? decodeEntities(titleM[1].trim()) : ref;
  const kind = ref.indexOf("/pelicula/") !== -1 ? "movie" : "series";
  const slug = ref.split("/").filter(Boolean).pop();
  const children = [{ type: "Text", text: title, style: "h1" }];
  if (posterM) children.push({ type: "Image", url: absPoster(posterM[1]), width: 200, height: 320, borderRadius: "small" });
  children.push({
    type: "Button",
    label: "▶ Abrir",
    variant: "primary",
    onTap: { go: { title: { ref, kind, id: slug, title } } },
  });
  if (names.length) {
    children.push({ type: "Text", text: "⭐ Actores — toca uno para buscar sus títulos:", style: "h3" });
    for (const name of names) {
      children.push({
        type: "Button",
        label: "⭐ " + name,
        onTap: { go: { search: { q: name } } },
      });
    }
  }
  return { type: "SingleChildScrollView", children: [{ type: "Column", padding: 16, gap: 12, children }] };
}

export async function screenEvent() {
  return null;
}

// ---- Voe decryption ----
function rot13(s) {
  return s.replace(/[a-zA-Z]/g, (c) => {
    const o = c.charCodeAt(0);
    const b = o <= 90 ? 65 : 97;
    return String.fromCharCode(((o - b + 13) % 26) + b);
  });
}

function b64utf8(s) {
  const bin = atob(s);
  try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; }
}

function voeDecode(raw) {
  let obf = raw;
  try {
    const d = JSON.parse(raw);
    if (Array.isArray(d) && typeof d[0] === "string") obf = d[0];
    else return d;
  } catch (e) {}
  let s = rot13(obf);
  const pats = ["@$", "^^", "~@", "%?", "*~", "!!", "#&"];
  for (const p of pats) s = s.split(p).join("");
  s = b64utf8(s);
  s = Array.from(s).map((c) => String.fromCharCode(c.charCodeAt(0) - 3)).join("");
  s = s.split("").reverse().join("");
  s = b64utf8(s);
  try { return JSON.parse(s); } catch (e) { return s; }
}

async function fetchEmbed(url) {
  const r = await kino.fetch(url, { maxBytes: 2000000, headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8" } });
  if (!r.ok) throw kino.error("unavailable", "embed http " + r.status);
  return r.text();
}

async function voeExtract(embedUrl) {
  let html = null;
  if (kino.browser && typeof kino.browser.page === "function") {
    try {
      const page = await kino.browser.page(embedUrl, { waitFor: "", timeoutMs: 20000 });
      if (page && page.html) html = page.html;
    } catch (e) {}
  }
  if (!html) {
    try { html = await fetchEmbed(embedUrl); } catch (e) {}
  }
  if (!html) return null;
  if (/confirme que es humano|verify (?:that )?you are human|are you human/i.test(html)) {
    throw kino.error("blocked", "human check");
  }
  const redir = html.match(/window\.location(?:\.href)?\s*=\s*["']([^"']+)["']/i) || html.match(/window\.location\.replace\(\s*["']([^"']+)["']/i);
  if (redir && !/<script[^>]*type="application\/json"/i.test(html)) {
    let target = redir[1];
    if (target.indexOf("//") === 0) target = "https:" + target;
    if (target.indexOf("http") !== 0) target = "https://voe.sx/" + target.replace(/^\/+/, "");
    embedUrl = target;
    try { html = await fetchEmbed(target); } catch (e) {}
  }
  let raw = null;
  const m = html.match(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/i);
  if (m) raw = m[1].trim();
  else {
    const m2 = html.match(/\["([^"]{40,})"\]/);
    if (m2) raw = '["' + m2[1] + '"]';
  }
  if (!raw) return null;
  const data = voeDecode(raw);
  if (data && typeof data === "object") {
    const u = data.source || data.direct_access_url || (data.sources && data.sources[0] && data.sources[0].url);
    if (u) return { url: u, headers: { "Referer": embedUrl, "User-Agent": UA } };
  }
  return null;
}

async function vidaraExtract(embedUrl) {
  const originM = embedUrl.match(/^https?:\/\/[^/]+/i);
  const filecode = embedUrl.split("?")[0].split("/").filter(Boolean).pop();
  if (!originM || !filecode) return null;
  const origin = originM[0];
  const r = await kino.fetch(origin + "/api/stream", {
    method: "POST",
    maxBytes: 2000000,
    headers: {
      "User-Agent": UA,
      "Accept": "application/json",
      "Accept-Language": "es-MX,es;q=0.9,en-US;q=0.8,en;q=0.7",
      "Content-Type": "application/json",
      "Referer": embedUrl,
    },
    body: JSON.stringify({ filecode, device: "web", codecs: [] }),
  });
  if (!r.ok) throw kino.error("unavailable", "vidara http " + r.status);
  const data = JSON.parse(r.text());
  if (!data || !data.streaming_url) return null;
  return {
    url: data.streaming_url,
    headers: {
      "Referer": origin + "/",
      "Origin": origin,
      "User-Agent": UA,
      "Accept-Language": "es-MX,es;q=0.9,en-US;q=0.8,en;q=0.7",
    },
    mime: "application/x-mpegURL",
  };
}

async function directExtract(cyberlocker, embed) {
  const c = (cyberlocker || "").toLowerCase();
  if (c === "vidara" || /(^|\/\/)(www\.)?(vidara\.to|oafsuwb\.com|vabiou\.com)/i.test(embed)) return await vidaraExtract(embed);
  if (c === "voesx" || /(^|\/\/)(www\.)?voe\./i.test(embed)) return await voeExtract(embed);
  return null;
}

function mediaScore(item) {
  const u = ((item && item.url) || "").toLowerCase();
  if (u.indexOf("master.m3u8") !== -1) return 0;
  if (u.indexOf(".m3u8") !== -1) return 1;
  if (u.indexOf("master.txt") !== -1) return 2;
  if (u.indexOf(".mp4") !== -1) return 3;
  if (u.indexOf("/stream/") !== -1) return 4;
  return 5;
}

function mediaStream(page) {
  const media = (page && page.media) ? page.media : [];
  if (!media.length) throw kino.error("timeout", "no media");
  const first = media.slice().sort((a, b) => mediaScore(a) - mediaScore(b))[0];
  const stream = { url: first.url, headers: first.headers || {} };
  if (first.mime) stream.mime = first.mime;
  if (page.subtitles && page.subtitles.length) {
    stream.subtitles = page.subtitles.map((s) => ({ url: s.url, lang: "es" }));
  }
  return stream;
}

async function embedFromPlayer(playerUrl) {
  const html = await fetchText(playerUrl);
  const m = html.match(/var url = '([^']+)'/) || html.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/);
  if (m) return m[1];
  return null;
}

async function resolveServer(srv, deadline) {
  const embed = await embedFromPlayer(srv.result);
  if (!embed) throw kino.error("unavailable", "no embed");
  let directErr = null;
  try {
    const direct = await directExtract(srv.cyberlocker, embed);
    if (direct) return direct;
  } catch (e) { directErr = e; }
  if (directErr) throw kino.error("unavailable", "embed fetch failed");
  const left = Math.max(1000, Math.min(25000, deadline - Date.now()));
  return mediaStream(await kino.browser.capture(embed, { timeoutMs: left }));
}

function serverList(players) {
  const langs = ["latino", "spanish", "english"];
  const out = [];
  for (const lang of langs) {
    const arr = players[lang] || [];
    for (const p of arr) {
      out.push({ cyberlocker: p.cyberlocker, result: p.result, lang });
    }
  }
  return out;
}

function srvPriority(s) {
  const c = (s.cyberlocker || "").toLowerCase();
  let cp = 8;
  if (c === "vidara") cp = 0;
  else if (c === "streamwish") cp = 1;
  else if (c === "voesx") cp = 2;
  else if (c === "doodstream") cp = 3;
  else if (c === "filemoon") cp = 4;
  else if (c === "vidhide") cp = 5;
  else if (c === "streamtape") cp = 6;
  else if (c === "netu") cp = 7;
  const lp = s.lang === "latino" ? 0 : s.lang === "spanish" ? 1 : 2;
  return lp * 20 + cp;
}

function label(s) {
  return s.cyberlocker + " (" + s.lang + ")";
}

export async function resolve(ref) {
  const deadline = Date.now() + 70000;
  let baseRef = ref;
  let chosen = null;
  if (typeof ref === "string" && ref.indexOf("|") !== -1) {
    const idx = ref.indexOf("|");
    baseRef = ref.slice(0, idx);
    chosen = parseInt(ref.slice(idx + 1));
  }
  if (!baseRef.startsWith("http")) baseRef = BASE + (baseRef.startsWith("/") ? baseRef : "/" + baseRef);

  const html = await fetchText(baseRef, "article");
  const nd = nextData(html);
  const players = nd ? findKey(nd, "players") : null;
  if (!players) throw kino.error("unavailable", "no players");
  const servers = serverList(players);
  if (!servers.length) throw kino.error("unavailable", "no servers");

  if (chosen !== null && !isNaN(chosen)) {
    const srv = servers[chosen] || servers[0];
    return await resolveServer(srv, deadline);
  }

  const ordered = servers.slice().sort((a, b) => srvPriority(a) - srvPriority(b));
  for (let i = 0; i < ordered.length; i++) {
    if (Date.now() >= deadline) break;
    try {
      const stream = await resolveServer(ordered[i], deadline);
      const idx = servers.indexOf(ordered[i]);
      const alternatives = servers
        .filter((s, j) => j !== idx)
        .slice(0, 12)
        .map((s) => ({ label: label(s), ref: ref + "|" + servers.indexOf(s) }));
      const ret = {
        url: stream.url,
        headers: stream.headers,
        label: label(ordered[i]),
        alternatives,
      };
      if (stream.mime) ret.mime = stream.mime;
      if (stream.subtitles) ret.subtitles = stream.subtitles;
      return ret;
    } catch (e) {
      continue;
    }
  }
  throw kino.error("unavailable", "no server answered");
}
