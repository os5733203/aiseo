const origins = new Set(["https://seowithomar.com", "https://www.seowithomar.com"]);
const countries = { au: "Australia", ca: "Canada", gb: "United Kingdom", us: "United States" };
const excluded = /(^|\.)(facebook\.com|instagram\.com|linkedin\.com|youtube\.com|reddit\.com|tiktok\.com|x\.com|pinterest\.com|yelp\.[\w.]+|yellowpages\.[\w.]+|hipages\.com\.au|serviceseeking\.com\.au|oneflare\.com\.au|service\.com\.au|yellowpages\.com\.au|localsearch\.com\.au|startlocal\.com\.au|truelocal\.com\.au|wordofmouth\.com\.au|clutch\.co|designrush\.com)$/i;
const stop = new Set("about across after also and are best can company could does for from get has have how into more our services should than that the their them there these they this those through use was what when where which who will with would you your home contact".split(" "));

function publicUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname) ||
      /\.(?:internal|local|localhost|test|invalid|onion|home|arpa)$/i.test(url.hostname)) {
    throw new Error("Enter a public HTTPS page URL.");
  }
  url.hash = "";
  return url;
}

function inputOf(input) {
  const keyword = typeof input?.keyword === "string" ? input.keyword.trim().replace(/\s+/g, " ") : "";
  const city = typeof input?.city === "string" ? input.city.trim() : "";
  if (keyword.length < 2 || keyword.length > 120 || !Object.hasOwn(countries, input?.market) ||
      city.length > 60 || (city && !/^[\p{L}\p{M} .,‘’'-]+$/u.test(city)) ||
      !["mobile", "desktop"].includes(input.device)) {
    throw new Error("Check the keyword, market, city and device.");
  }
  return {
    keyword, city, market: input.market, device: input.device,
    checks: input.checks === 3 ? 3 : 1,
    site: input.site ? publicUrl(input.site).href : ""
  };
}

function hostKey(raw) {
  return publicUrl(raw).hostname.replace(/^www\./, "");
}

function terms(text) {
  return (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]{2,}/gu) || [])
    .filter(word => !stop.has(word) && !/^\d+$/.test(word));
}

function namedEntities(value) {
  const found = new Map();
  const types = new Set(["Organization", "LocalBusiness", "ProfessionalService", "RoofingContractor", "HomeAndConstructionBusiness", "Service", "Product", "Person", "Place", "City", "Brand"]);
  const pending = [value];
  let examined = 0;
  while (pending.length && examined++ < 120 && found.size < 20) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    for (const child of Object.values(node)) {
      if (child && typeof child === "object") pending.push(child);
    }
    const name = typeof node.name === "string" ? node.name.trim().slice(0, 150) : "";
    const type = [node["@type"]].flat().map(value => String(value).split("/").at(-1)).find(value => types.has(value));
    if (name && type) found.set(name.toLowerCase(), {name, type});
  }
  return [...found.values()];
}

function pageTopics(headings) {
  const result = new Set();
  for (const heading of headings) {
    const words = terms(heading);
    for (let i = 0; i + 1 < words.length; i++) result.add(words.slice(i, i + 2).join(" "));
  }
  return result;
}

function publicAddress(value) {
  const octets = value.split(".").map(Number);
  if (octets.length === 4 && octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b, c] = octets;
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
  }
  return /^[23][0-9a-f]{3}:/i.test(value) && !/^2001:(?:db8|0|10|20):/i.test(value);
}

async function resolvePublic(host) {
  const answers = await Promise.all(["A", "AAAA"].map(async type => {
    const dns = new URL("https://cloudflare-dns.com/dns-query");
    dns.search = new URLSearchParams({name: host, type});
    const response = await fetch(dns, {headers: {accept: "application/dns-json"}, signal: AbortSignal.timeout(3500)});
    if (!response.ok) throw new Error("DNS lookup failed.");
    const data = await response.json();
    if (data.Status !== 0) throw new Error("DNS lookup failed.");
    return (data.Answer || []).filter(record => [1, 28].includes(record.type)).map(record => record.data);
  }));
  const addresses = answers.flat();
  if (!addresses.length || addresses.some(address => !publicAddress(address))) throw new Error("This page is unavailable.");
}

async function pageAudit(raw) {
  try {
    const url = publicUrl(raw);
    await resolvePublic(url.hostname);
    const response = await fetch(url, {
      redirect: "manual",
      headers: {accept: "text/html", "user-agent": "OSSEO-Analyzer/1.0 (+https://seowithomar.com/)"},
      signal: AbortSignal.timeout(5500)
    });
    if (!response.ok || !/\btext\/html\b/i.test(response.headers.get("content-type") || "")) {
      await response.body?.cancel();
      return {url: raw, error: `Page did not return HTML (HTTP ${response.status}).`};
    }
    const page = {url: raw, title: "", h1: [], headings: [], entities: [], description: "", canonical: "", robots: response.headers.get("x-robots-tag") || ""};
    const rewriter = new HTMLRewriter();
    for (const [selector, field] of [["title", "title"], ["h1", "h1"], ["h2,h3", "headings"]]) {
      let buffer = "";
      let accept = false;
      rewriter.on(selector, {
        element(el) {
          buffer = "";
          accept = field === "title" ? !page.title : page[field].length < 24;
          el.onEndTag(() => {
            if (!accept) return;
            const value = buffer.replace(/\s+/g, " ").trim();
            if (!value) return;
            if (field === "title") page.title = value;
            else if (!page[field].includes(value)) page[field].push(value);
          });
        },
        text(chunk) {
          if (accept) buffer = (buffer + chunk.text).slice(0, 240);
        }
      });
    }
    let schema = "";
    rewriter.on('script[type="application/ld+json"]', {
      element(el) {
        schema = "";
        el.onEndTag(() => {
          if (schema.length >= 24000 || page.entities.length >= 24) return;
          try {
            const known = new Set(page.entities.map(entity => entity.name.toLowerCase()));
            for (const entity of namedEntities(JSON.parse(schema))) {
              if (!known.has(entity.name.toLowerCase()) && page.entities.length < 24) page.entities.push(entity);
              known.add(entity.name.toLowerCase());
            }
          } catch { /* Ignore invalid JSON-LD. */ }
        });
      },
      text(chunk) { schema = (schema + chunk.text).slice(0, 24000); }
    });
    rewriter.on("meta[name]", {element(el) {
      const name = el.getAttribute("name").toLowerCase();
      const content = (el.getAttribute("content") || "").slice(0, 500);
      if (name === "description") page.description ||= content;
      if (name === "robots" || name === "googlebot") page.robots += " " + content;
    }});
    rewriter.on("link[rel]", {element(el) {
      if (el.getAttribute("rel").toLowerCase().split(/\s+/).includes("canonical")) page.canonical ||= (el.getAttribute("href") || "").slice(0, 500);
    }});
    const reader = rewriter.transform(response).body.getReader();
    let bytes = 0;
    while (bytes < 750000) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.length;
    }
    if (bytes >= 750000) {
      await reader.cancel();
      page.partial = true;
    }
    return page;
  } catch {
    return {url: raw, error: "Could not read this public page."};
  }
}

async function google(input, key) {
  const url = new URL("https://serpapi.com/search.json");
  url.search = new URLSearchParams({
    engine: "google", q: input.keyword, gl: input.market, hl: "en", device: input.device,
    location: input.city ? `${input.city}, ${countries[input.market]}` : countries[input.market],
    api_key: key, no_cache: "true"
  });
  let response;
  try {
    response = await fetch(url.href, {signal: AbortSignal.timeout(15000), redirect: "manual", headers: {accept: "application/json"}});
  } catch (error) {
    throw new Error(`Search provider connection: ${error.name}`);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Search provider returned non-JSON: ${response.status}`);
  }
  if (!response.ok || data.error || !Array.isArray(data.organic_results)) {
    throw new Error(`Search provider status: ${response.status}`);
  }
  return data;
}

function compare(input, searches, pages, own, ranks, ownRanks) {
  const topics = new Map();
  for (const page of pages.filter(page => !page.error)) {
    for (const term of pageTopics([...page.h1, ...page.headings])) {
      const sources = topics.get(term) || [];
      sources.push(page.url);
      topics.set(term, sources);
    }
  }
  const ownTopics = pageTopics([own?.title || "", ...(own?.h1 || []), ...(own?.headings || [])]);
  const supporting = [...topics].sort((a, b) => b[1].length - a[1].length).slice(0, 14)
    .map(([term, sources]) => ({term, sources, gap: Boolean(own && !own.error && !ownTopics.has(term))}));
  const actions = [];
  if (own && !own.error) {
    if (/\bnoindex\b/i.test(own.robots)) actions.push("Check whether the page is intentionally marked noindex.");
    if (!own.title || !own.h1.length) actions.push("Add a descriptive title and a clear primary heading.");
    if (!own.description) actions.push("Add a meta description that explains what visitors will find.");
    for (const topic of supporting.filter(topic => topic.gap && topic.sources.length > 1)) {
      actions.push(`Review whether “${topic.term}” belongs on your page. It appears in headings on ${topic.sources.length} competitors.`);
    }
  }
  if (!actions.length) actions.push("Review the ranking pages and questions below before deciding what to cover.");
  const entities = new Map();
  for (const page of pages) {
    for (const entity of page.entities || []) {
      const key = entity.name.toLowerCase();
      const entry = entities.get(key) || {...entity, sources: []};
      entry.sources.push(page.url);
      entities.set(key, entry);
    }
  }
  const intentCorpus = input.keyword + " " + ranks.map(row => row.title).join(" ");
  const intent = /\b(price|buy|quote|book|hire|near me|cost|services?)\b/i.test(intentCorpus) ? "Commercial / service" :
    /\b(how|what|guide|tips|why|when)\b/i.test(intentCorpus) ? "Informational" : "Mixed / unclear";
  return {
    query: input.keyword, market: countries[input.market], city: input.city, device: input.device,
    checkedAt: new Date().toISOString(), checks: searches.length, intent, competitors: ranks, pages, own, ownRanks,
    questions: [...new Set(searches.flatMap(search => (search.related_questions || []).map(item => item.question)).filter(Boolean))].slice(0, 12),
    supporting, entities: [...entities.values()].sort((a, b) => b.sources.length - a.sources.length).slice(0, 15), actions: actions.slice(0, 3)
  };
}

function clientWindow() {
  return String(Math.floor(Date.now() / (30 * 60 * 1000)));
}

async function analyze(input, env) {
  const searches = await Promise.all(Array.from({length: input.checks}, () => google(input, env.SERPAPI_KEY)));
  const grouped = new Map();
  const ownHost = input.site ? hostKey(input.site) : "";
  const ownRanks = Array(input.checks).fill(null);
  for (const [index, search] of searches.entries()) {
    for (const result of search.organic_results.slice(0, 10)) {
      try {
        const url = publicUrl(result.link);
        const host = hostKey(url.href);
        if (!Number.isInteger(result.position) || result.position < 1 || result.position > 10) continue;
        if (host === ownHost) {
          ownRanks[index] ??= result.position;
          continue;
        }
        if (excluded.test(host)) continue;
        const entry = grouped.get(url.href) || {url: url.href, title: result.title || host, ranks: Array(input.checks).fill(null)};
        entry.ranks[index] ??= result.position;
        grouped.set(url.href, entry);
      } catch { /* Skip results outside the public HTTPS scope. */ }
    }
  }
  const ordered = [...grouped.values()].sort((a, b) => {
    const count = row => row.ranks.filter(Number.isFinite).length;
    const best = row => Math.min(...row.ranks.filter(Number.isFinite));
    return count(b) - count(a) || best(a) - best(b);
  });
  const distinct = new Set();
  const selected = ordered.filter(row => {
    const host = hostKey(row.url);
    if (distinct.has(host)) return false;
    distinct.add(host);
    return true;
  }).slice(0, 5);
  const [pages, own] = await Promise.all([
    Promise.all(selected.map(row => pageAudit(row.url))),
    input.site ? pageAudit(input.site) : null
  ]);
  return compare(input, searches, pages, own, selected, ownRanks);
}

export class SearchQuota {
  constructor(state) { this.state = state; }

  async fetch(request) {
    const {checks, client} = await request.json();
    const hour = clientWindow();
    const month = new Date().toISOString().slice(0, 7);
    const allowed = await this.state.storage.transaction(async tx => {
      const state = await tx.get("quota") || {};
      const usage = state.month === month ? state.usage : 0;
      const clients = state.hour === hour ? state.clients : {};
      if (usage + checks > 240 || (clients[client] || 0) + checks > 3) return false;
      clients[client] = (clients[client] || 0) + checks;
      await tx.put("quota", {month, hour, usage: usage + checks, clients});
      return true;
    });
    return new Response(null, {status: allowed ? 204 : 429});
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin");
    const headers = {"vary": "Origin", "cache-control": "no-store"};
    if (origins.has(origin)) headers["access-control-allow-origin"] = origin;
    const json = (body, status = 200) => Response.json(body, {status, headers});
    if (new URL(request.url).pathname !== "/analyze") return json({error: "Not found."}, 404);
    if (!origins.has(origin)) return json({error: "Open the analyzer on OS SEO."}, 403);
    if (request.method === "OPTIONS") return new Response(null, {status: 204, headers: {
      ...headers, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type"
    }});
    if (request.method !== "POST") return json({error: "Method not allowed."}, 405);
    if (!env.SERPAPI_KEY || !env.QUOTA) return json({error: "Live analysis is not connected yet."}, 503);

    let input;
    try {
      const reader = request.body?.getReader();
      if (!reader) return json({error: "A search request is required."}, 400);
      const decoder = new TextDecoder();
      let size = 0;
      let body = "";
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 4096) {
          await reader.cancel();
          return json({error: "Request is too large."}, 413);
        }
        body += decoder.decode(value, {stream: true});
      }
      input = inputOf(JSON.parse(body + decoder.decode()));
    } catch {
      return json({error: "Check the keyword, market, device and public HTTPS page URL."}, 400);
    }

    let stage = "quota";
    try {
      const client = request.headers.get("cf-connecting-ip") || "unknown";
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clientWindow() + client));
      const clientId = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
      const gate = await env.QUOTA.get(env.QUOTA.idFromName("analyzer")).fetch("https://quota.internal/reserve", {
        method: "POST", body: JSON.stringify({checks: input.checks, client: clientId})
      });
      if (!gate.ok) return json({error: "The free search allowance has been reached. Try again later."}, 429);
      stage = "analysis";
      return json(await analyze(input, env));
    } catch (error) {
      const providerStatus = /^Search provider (?:status: \d{3}|returned non-JSON: \d{3}|connection: [A-Za-z]+)$/.test(error.message) ? error.message : error.name;
      return json({error: stage === "quota" ? "Search quota service is unavailable." : "The search provider is unavailable for this request.", providerStatus}, 502);
    }
  }
};
