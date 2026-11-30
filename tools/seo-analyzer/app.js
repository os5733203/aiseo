const form = document.querySelector("#analyzer");
const statusLine = document.querySelector("#status");
const report = document.querySelector("#report");
const endpoint = document.querySelector('meta[name="analyzer-endpoint"]').content;

function element(tag, value, parent) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (parent) parent.append(node);
  return node;
}

function section(title) {
  const block = element("section", undefined, report);
  element("h2", title, block);
  return block;
}

function link(parent, label, url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") throw new Error();
    const anchor = element("a", label, parent);
    anchor.href = parsed.href;
  } catch {
    element("span", label, parent);
  }
}

function showList(parent, entries, fallback, tag = "ul") {
  if (!entries.length) {
    element("p", fallback, parent);
    return;
  }
  const list = element(tag, undefined, parent);
  for (const entry of entries) element("li", entry, list);
}

function render(data) {
  report.replaceChildren();
  const summary = section(data.query);
  element("p", [data.city, data.market, data.device, new Date(data.checkedAt).toLocaleString()].filter(Boolean).join(" · "), summary);
  element("p", `Estimated search intent: ${data.intent}`, summary);

  const competitors = section("Organic competitors");
  if (data.competitors.length) {
    const wrap = element("div", undefined, competitors);
    wrap.className = "table-wrap";
    const table = element("table", undefined, wrap);
    element("caption", `Positions from the first 10 organic results per check. — means the page was not observed.`, table);
    const header = element("tr", undefined, element("thead", undefined, table));
    for (const label of ["Page", ...Array.from({length: data.checks}, (_, i) => `Check ${i + 1}`), "Page type", "Page evidence"]) {
      element("th", label, header).scope = "col";
    }
    const body = element("tbody", undefined, table);
    for (const [index, row] of data.competitors.entries()) {
      const tr = element("tr", undefined, body);
      link(element("td", undefined, tr), row.title, row.url);
      for (const rank of row.ranks) element("td", rank ?? "—", tr);
      element("td", row.kind === "article" ? "Article" : row.kind === "service" ? "Service page" : "Unclassified", tr);
      const page = data.pages[index];
      element("td", page.error || page.h1[0] || page.title || "No title or heading captured.", tr);
    }
  } else {
    element("p", "No eligible organic competitors appeared within the searched results.", competitors);
  }

  const questions = section("People Also Ask");
  showList(questions, data.questions, "No question box was returned for these checks.");

  const topics = section("Topics and supporting terms");
  element("p", "Phrases found in competitor headings. Review them in context before adding them to your page.", topics);
  if (data.supporting.length) {
    const list = element("ul", undefined, topics);
    for (const topic of data.supporting) {
      const item = element("li", `${topic.term}${topic.gap ? " · not found in your headings" : ""} — `, list);
      topic.sources.forEach((url, i) => {
        if (i) item.append(", ");
        link(item, new URL(url).hostname, url);
      });
    }
  } else {
    element("p", "No supporting phrases were extracted from readable pages.", topics);
  }

  const entities = section("Entities from competitor pages");
  if (data.entities?.length) {
    const list = element("ul", undefined, entities);
    for (const entity of data.entities) {
      const item = element("li", `${entity.name} · ${entity.type} — `, list);
      entity.sources.forEach((url, i) => {
        if (i) item.append(", ");
        link(item, new URL(url).hostname, url);
      });
    }
  } else {
    element("p", "No named entities were found in the structured data of the pages we could read.", entities);
  }

  const gaps = section("Content opportunities by competitor");
  element("p", data.own && !data.own.error
    ? "These phrases were found in competitor headings and did not appear in the headings we read on your page."
    : "Use these heading phrases to plan a new page. Add an existing page URL for a direct comparison.", gaps);
  for (const item of data.gaps || []) {
    const block = element("div", undefined, gaps);
    link(element("p", undefined, block), new URL(item.url).hostname, item.url);
    showList(block, item.opportunities.map(x => `${x.term} · ${x.pagesCovering} analyzed page(s)`),
      "No distinct heading phrases were found.");
  }
  if (data.draft) {
    const draft = section("Editable first draft");
    if (data.draft.error) element("p", data.draft.error, draft);
    else {
      element("p", `${data.draft.format === "article" ? "Article" : "Service page"} · ${data.draft.locale}. Review the draft and add your verified experience before publishing.`, draft);
      const editor = element("textarea", undefined, draft);
      editor.value = data.draft.text;
      editor.rows = 16;
      editor.dir = "auto";
      editor.setAttribute("aria-label", "Editable content draft");
      const copy = element("button", "Copy draft", draft);
      copy.type = "button";
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(editor.value);
          copy.textContent = "Copied";
        } catch {
          editor.focus();
          editor.select();
        }
      });
    }
  }

  if (data.own) {
    const own = section("Your page audit");
    link(own, data.own.url, data.own.url);
    element("p", "Site positions: " + data.ownRanks.map(rank => rank ?? "not observed").join(" · "), own);
    if (data.own.error) element("p", data.own.error, own);
    else showList(own, [
      `Title: ${data.own.title || "Missing"}`,
      `H1: ${data.own.h1.join(" / ") || "Missing"}`,
      `Meta description: ${data.own.description || "Missing"}`,
      `Canonical: ${data.own.canonical || "Not declared"}`,
      `Robots directives: ${data.own.robots.trim() || "None detected"}`
    ], "");
  }
  if (data.actions.length) showList(section("Action plan"), data.actions, "", "ol");
  report.hidden = false;
}

if (!endpoint) {
  statusLine.textContent = "Live analysis is not connected yet.";
  form.querySelector("button").disabled = true;
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!endpoint) return;
  const button = form.querySelector("button");
  const values = Object.fromEntries(new FormData(form));
  values.checks = Number(values.checks);
  button.disabled = true;
  statusLine.removeAttribute("data-error");
  statusLine.textContent = values.draft ? "Checking results, comparing pages and writing your draft…" : "Checking Google results and reading competitor pages…";
  report.hidden = true;
  try {
    const response = await fetch(endpoint, {
      method: "POST", headers: {"content-type": "application/json"},
      body: JSON.stringify(values), signal: AbortSignal.timeout(values.draft ? 90000 : 45000)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "The report could not be generated.");
    render(data);
    statusLine.textContent = "Analysis complete.";
  } catch (error) {
    statusLine.setAttribute("data-error", "");
    statusLine.textContent = error.name === "TimeoutError" ? "The analysis timed out. Try again." : error.message;
  } finally {
    button.disabled = false;
  }
});
