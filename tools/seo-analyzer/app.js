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
  if (data.draftSource) renderDraftForm(data.draftSource, data.intent);
  report.hidden = false;
}

function labeledControl(parent, label, tag, name) {
  const wrapper = element("label", label, parent);
  const control = element(tag, undefined, wrapper);
  control.name = name;
  return control;
}

function choices(select, entries) {
  for (const [value, label] of entries) element("option", label, select).value = value;
}

function renderDraftForm(source, intent) {
  const block = section("Generate content from this report");
  const writer = element("form", undefined, block);
  writer.className = "draft-form";
  const format = labeledControl(writer, "Content type", "select", "draft");
  choices(format, [["article", "Article"], ["service", "Service page"]]);
  if (intent === "Commercial / service") format.value = "service";
  const words = labeledControl(writer, "Target words (200–2,000)", "input", "words");
  Object.assign(words, {type: "number", min: 200, max: 2000, step: 1, value: 1000, required: true});
  const locale = labeledControl(writer, "Language", "select", "locale");
  choices(locale, [["", "Match market"], ["en-AU", "Australian English"], ["en-CA", "Canadian English"],
    ["en-GB", "British English"], ["en-US", "American English"], ["ar", "Arabic"]]);
  const facts = labeledControl(writer, "Verified business facts (optional)", "input", "facts");
  facts.maxLength = 600;
  facts.placeholder = "Services, locations and details you can verify";
  const button = element("button", "Generate content", writer);
  button.type = "submit";
  const progress = element("p", "", block);
  progress.setAttribute("role", "status");
  const output = element("div", undefined, block);
  writer.addEventListener("submit", async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(writer));
    button.disabled = true;
    progress.textContent = "Writing your draft, metadata and image titles…";
    output.replaceChildren();
    try {
      const response = await fetch(new URL("./draft", endpoint), {
        method: "POST", headers: {"content-type": "application/json"},
        body: JSON.stringify({...values, words: Number(values.words), source}),
        signal: AbortSignal.timeout(150000)
      });
      const draft = await response.json();
      if (!response.ok) throw new Error(draft.error || "Could not generate content.");
      showDraft(output, draft);
      progress.textContent = "Content generated.";
    } catch (error) {
      progress.textContent = error.name === "TimeoutError" ? "Writing took too long. Try fewer words or run it again." : error.message;
    } finally {
      button.disabled = false;
    }
  });
}

function showDraft(output, draft) {
  element("h3", "Editable draft", output);
  element("p", `${draft.locale} · ${draft.wordCount.toLocaleString()} words · target ${draft.requestedWords.toLocaleString()}`, output);
  const title = labeledControl(output, "SEO title", "input", "seo-title");
  title.value = draft.title;
  title.dir = "auto";
  const meta = labeledControl(output, "Meta description", "textarea", "meta-description");
  meta.value = draft.metaDescription;
  meta.rows = 2;
  meta.dir = "auto";
  const images = labeledControl(output, "Suggested image titles", "textarea", "image-titles");
  images.value = draft.imageTitles.join("\n");
  images.rows = draft.imageTitles.length;
  images.dir = "auto";
  const article = labeledControl(output, "Page content", "textarea", "page-content");
  article.value = draft.text;
  article.rows = 22;
  article.dir = "auto";
  const copy = element("button", "Copy content and metadata", output);
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText([title.value, meta.value, images.value, article.value].join("\n\n"));
      copy.textContent = "Copied";
    } catch {
      article.focus();
      article.select();
    }
  });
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
  statusLine.textContent = "Checking Google results and reading competitor pages…";
  report.hidden = true;
  try {
    const response = await fetch(endpoint, {
      method: "POST", headers: {"content-type": "application/json"},
      body: JSON.stringify(values), signal: AbortSignal.timeout(45000)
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
