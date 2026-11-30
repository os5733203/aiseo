const $ = selector => document.querySelector(selector);
const endpoint = $('meta[name="analyzer-endpoint"]').content;
const markets = {Australia: "au", Ireland: "ie", "United Kingdom": "gb", "United States": "us", Egypt: "eg", Canada: "ca"};
const cityLists = {au: ["Sydney", "Melbourne", "Brisbane", "Perth", "Adelaide"], ie: ["Dublin", "Cork", "Galway"], gb: ["London", "Manchester", "Birmingham"], us: ["New York", "Los Angeles", "Chicago"], eg: ["Cairo", "Alexandria", "Giza"], ca: ["Toronto", "Vancouver", "Calgary"]};
const suburbs = {sydney: ["Parramatta", "Blacktown", "Penrith", "Chatswood", "Bondi", "Liverpool", "Marrickville"], melbourne: ["Richmond", "Carlton", "Footscray", "Dandenong"], dublin: ["Tallaght", "Clontarf", "Ballsbridge"], cairo: ["Nasr City", "Maadi", "Heliopolis", "New Cairo"]};
const safe = value => String(value ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const urlOf = raw => {
  try { const url = new URL(raw); return url.protocol === "https:" ? url.href : ""; } catch { return ""; }
};
const domainOf = raw => {
  const url = urlOf(raw);
  return url ? new URL(url).hostname.replace(/^www\./, "") : "";
};
function anchor(raw, label) {
  const url = urlOf(raw);
  return url ? `<a href="${safe(url)}" target="_blank" rel="noopener noreferrer">${safe(label)}</a>` : safe(label);
}
function toast(message) {
  const item = $("#toast");
  item.textContent = message;
  item.classList.add("on");
  setTimeout(() => item.classList.remove("on"), 1800);
}
async function copy(text, message) {
  try { await navigator.clipboard.writeText(text); toast(message); }
  catch { toast("Copy is blocked here. Select the text instead."); }
}
function selectLocations() {
  $("#city-options").replaceChildren(...(cityLists[markets[$("#mk").value]] || []).map(value => new Option(value, value)));
  $("#suburb-options").replaceChildren(...(suburbs[$("#ct").value.trim().toLowerCase()] || []).map(value => new Option(value, value)));
}
$("#mk").addEventListener("change", () => {
  $("#ct").value = $("#region").value = $("#suburb").value = "";
  selectLocations();
});
$("#ct").addEventListener("input", selectLocations);
selectLocations();
document.querySelectorAll("[data-k]").forEach(button => {
  button.onclick = () => {
    const [keyword, city, market] = button.dataset.k.split("|");
    $("#kw").value = keyword;
    $("#ct").value = city;
    $("#mk").value = market;
    $("#region").value = $("#suburb").value = "";
    selectLocations();
  };
});

async function request(path, data, timeout) {
  const response = await fetch(new URL(path, endpoint), {
    method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(data),
    signal: AbortSignal.timeout(timeout)
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || "The request could not finish.");
    error.code = result.code;
    throw error;
  }
  return result;
}

function questionCategory(question) {
  if (/\b(price|cost|pay|quote|much)\b|تكلفة|السعر/i.test(question)) return "Cost";
  if (/\b(myself|diy|legal|licen[cs]e|electrician)\b|بنفسك|ترخيص/i.test(question)) return "DIY";
  return "Other";
}

async function runAnalysis() {
  const report = await request("./analyze", {
    keyword: $("#kw").value.trim(), site: $("#pg").value.trim(),
    market: markets[$("#mk").value], city: $("#ct").value.trim(), region: $("#region").value.trim(),
    suburb: $("#suburb").value.trim(), device: $("#dv").value.toLowerCase(),
    checks: Number($("#ck").value), keywordGap: $("#check-gaps").checked
  }, 100000);
  const questions = report.paa || (report.questions || []).map(question => ({question}));
  return {
    comp: (report.competitors || []).map(c => [c.title, domainOf(c.url), c.ranks, c.url]),
    paa: questions.map(q => [q.question, questionCategory(q.question), q.answer || "", q.source || "", q.sourceTitle || "Source", q.answerKind || ""]),
    terms: (report.supporting || []).map(t => [t.term, t.sources.map(domainOf), t.sources]),
    plan: (report.actions || []).map(action => {
      const split = action.indexOf(". ");
      return split < 0 ? [action, ""] : [action.slice(0, split), action.slice(split + 2)];
    }),
    report
  };
}

$("#go").onclick = async () => {
  const status = $("#status");
  if (!$("#kw").value.trim()) { status.textContent = "Enter a target keyword to start."; $("#kw").focus(); return; }
  if ($("#suburb").value.trim() && !$("#ct").value.trim()) { status.textContent = "Enter the parent city for your suburb."; $("#ct").focus(); return; }
  if (!$("#pg").reportValidity()) return;
  const button = $("#go");
  button.disabled = true;
  button.textContent = "Analyzing…";
  status.textContent = "Running searches and reading pages…";
  $("#bar").style.display = "block";
  $("#pb").style.width = "8%";
  const advance = setTimeout(() => $("#pb").style.width = "92%", 60);
  try {
    const data = await runAnalysis();
    $("#pb").style.width = "100%";
    status.textContent = "Analysis complete.";
    render(data);
  } catch (error) {
    if (error.code === "DAILY_ANALYSIS_LIMIT") {
      const dialog = $("#daily-limit");
      if (!dialog.open) dialog.showModal();
    }
    status.textContent = error.name === "TimeoutError" ? "Analysis timed out. Try one search or a broader location." : error.message;
  } finally {
    clearTimeout(advance);
    setTimeout(() => { $("#bar").style.display = "none"; $("#pb").style.width = "0"; }, 500);
    button.disabled = false;
    button.textContent = "Analyze";
  }
};

function render(data) {
  const r = data.report;
  $("#empty").style.display = "none";
  $("#res").style.display = "block";
  $("#rk").textContent = r.searchQuery || r.query;
  const locations = [r.suburb, r.city, r.region, r.market].filter(Boolean).join(", ");
  const provider = r.locationUsed?.length ? ` · Search location: ${r.locationUsed.join(" / ")}` : "";
  $("#rm").innerHTML = `${safe(locations)} on ${safe(r.device)}, ${new Date(r.checkedAt).toLocaleDateString()} ${safe(provider)} &nbsp;<span class="chip">Intent: ${safe(r.intent)}</span>`;
  $("#kpis").innerHTML = [[data.comp.length,"Competitor pages"],[data.paa.length,"Questions"],[data.terms.length,"Supporting terms"],[data.plan.length,"Actions"]]
    .map(([n, label]) => `<div class="kpi"><b>${n}</b><span>${label}</span></div>`).join("");
  $("#sc").innerHTML = Array.from({length: 10}, (_, i) => `<span>${i + 1}</span>`).join("");
  document.querySelectorAll(".legend span").forEach((item, i) => item.hidden = i >= r.checks);
  $("#rows").innerHTML = data.comp.map(([title, domain, positions, url]) => {
    const dots = positions.map((p, i) => Number.isInteger(p) && p >= 1 && p <= 10
      ? `<b class="o${i + 1}" style="grid-column:${p}" title="Check ${i + 1}: position ${p}"></b>` : "").join("");
    const label = positions.map((p, i) => p ? `check ${i + 1} at ${p}` : "").filter(Boolean).join(", ");
    return `<div class="r"><div>${anchor(url, title)}<small>${safe(domain)}</small></div><div class="track" role="img" aria-label="Positions: ${safe(label)}">${dots}</div></div>`;
  }).join("") || '<p class="sub">No readable competitor pages matched this search.</p>';
  renderQuestions(data.paa);
  renderTerms(data.terms);
  renderPlan(data.plan);
  renderExtras(r);
  $("#writer").replaceChildren();
  if (r.draftSource) renderDraftForm(r.draftSource, r.intent, r.suburb || r.city);
  $("#cp").onclick = () => copy(reportText(data, locations, provider), "Report copied");
  if (innerWidth <= 980) $("#res").scrollIntoView({behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
}

function questionText(q) {
  return [q[0], q[2] ? `${q[5] === "suggested" ? "Suggested answer" : "Google excerpt"}: ${q[2]}` : "", q[3]].filter(Boolean).join("\n");
}

function renderQuestions(questions) {
  const categories = ["All", ...new Set(questions.map(q => q[1]))];
  $("#qf").innerHTML = categories.map((category, i) => `<button class="${i ? "" : "on"}" data-c="${safe(category)}">${safe(category)}</button>`).join("") +
    '<button id="cq" style="margin-left:auto">Copy all</button>';
  const show = category => {
    $("#ql").innerHTML = questions.map((q, i) => category === "All" || q[1] === category
      ? `<div class="q"><details><summary>${safe(q[0])}<em>${safe(q[1])}</em></summary><p>${q[2] ? `<strong>${q[5] === "suggested" ? "Suggested answer" : "Google excerpt"}</strong> ` : ""}${safe(q[2] || "No supported answer was available for this question.")}</p>${q[3] ? anchor(q[3], q[4] || "Source") : ""}</details><button data-q="${i}">Copy</button></div>`
      : "").join("") || '<p class="sub">No questions were returned for this search.</p>';
    $("#ql").querySelectorAll("[data-q]").forEach(button => button.onclick = () => copy(questionText(questions[Number(button.dataset.q)]), "Question copied"));
  };
  show("All");
  $("#qf").querySelectorAll("[data-c]").forEach(button => button.onclick = () => {
    $("#qf").querySelectorAll("[data-c]").forEach(item => item.classList.toggle("on", item === button));
    show(button.dataset.c);
  });
  $("#cq").disabled = !questions.length;
  $("#cq").onclick = () => copy(questions.map(questionText).join("\n\n"), "Questions copied");
}

function renderTerms(terms) {
  const show = filter => {
    $("#tdet").style.display = "none";
    $("#tl").innerHTML = terms.map(([term, domains], i) => term.toLowerCase().includes(filter.toLowerCase())
      ? `<button class="term" data-t="${i}">${safe(term)}<b>${domains.length}</b></button>` : "").join("") ||
      '<span style="color:var(--mute)">No terms match.</span>';
    $("#tl").querySelectorAll(".term").forEach(button => button.onclick = () => {
      $("#tl").querySelectorAll(".term").forEach(item => item.classList.toggle("on", item === button));
      const [term, domains, urls] = terms[Number(button.dataset.t)];
      $("#tdet").style.display = "block";
      $("#tdet").innerHTML = `<strong>${safe(term)}</strong> appears in headings on ${domains.map((host, i) => anchor(urls[i], host)).join(", ")}.`;
    });
  };
  $("#ts").value = "";
  show("");
  $("#ts").oninput = event => show(event.target.value);
}

function renderPlan(plan) {
  $("#pl").innerHTML = plan.map(([title, detail], i) => `<li><input type="checkbox" id="a${i}"><label for="a${i}"><strong>${safe(title)}</strong><small>${safe(detail)}</small></label></li>`).join("");
  const update = () => {
    const items = [...$("#pl").querySelectorAll("input")];
    const done = items.filter(item => item.checked).length;
    items.forEach(item => item.closest("li").classList.toggle("ok", item.checked));
    $("#pt").textContent = items.length ? `${done} of ${items.length} done` : "No actions found";
    $("#pp").style.width = (items.length ? done / items.length * 100 : 0) + "%";
  };
  $("#pl").querySelectorAll("input").forEach(item => item.onchange = update);
  update();
}

function renderExtras(report) {
  const areas = $("#research-extras");
  const gaps = report.keywordGap || {checks: [], suggestions: []};
  const rank = value => Number.isInteger(value) ? String(value) : "Outside observed top 10";
  const keywords = gaps.checks.map(item => {
    if (item.error) return `<details><summary>${safe(item.query)}</summary><p>${safe(item.error)}</p></details>`;
    const matches = item.competitors.map(c => `<tr><td>${anchor(c.url, domainOf(c.url))}</td><td>${safe(rank(c.rank))}</td></tr>`).join("");
    return `<details><summary>${safe(item.query)}</summary><div class="scroll"><table><thead><tr><th>Domain</th><th>Organic position</th></tr></thead><tbody>${report.own ? `<tr><td>Your site</td><td>${safe(rank(item.ownRank))}</td></tr>` : ""}${matches}</tbody></table></div></details>`;
  }).join("");
  const headings = (report.gaps || []).map(g => `<details><summary>${safe(domainOf(g.url))}</summary><p>${(g.opportunities || []).map(x => `${safe(x.term)} (${safe(x.pagesCovering)} ranking ${x.pagesCovering === 1 ? "page" : "pages"})`).join(", ") || "No distinct heading phrases found."}</p></details>`).join("");
  const entities = (report.entities || []).map(e => `<li><strong>${safe(e.name)}</strong> · ${safe(e.type)} · ${e.sources.map(url => anchor(url, domainOf(url))).join(", ")}</li>`).join("");
  const suggestions = gaps.suggestions.map(safe).join(" · ");
  const own = report.own ? `<div class="card"><h3>Your page audit</h3><p class="sub">${anchor(report.own.url, report.own.url)}</p>${report.own.error ? `<p>${safe(report.own.error)}</p>` : `<ul>${[["Title",report.own.title],["H1",report.own.h1.join(" / ")],["Meta description",report.own.description],["Canonical",report.own.canonical],["Robots directives",report.own.robots.trim()]].map(([label,value]) => `<li>${label}: ${safe(value || "Not detected")}</li>`).join("")}</ul>`}</div>` : "";
  areas.innerHTML = `<div class="card"><h3>Keyword gaps</h3><p class="sub">Compare observed organic positions for related Google queries. The phrases below show competitor coverage and, if you supply a page, gaps in the text sampled.</p>${keywords || `<p class="detail-note">${gaps.requested ? "No related keywords were available to check." : "Enable keyword checks to compare observed top-10 rankings."}</p>`}${suggestions ? `<p>${suggestions}</p>` : ""}${headings}</div>
    <div class="card"><h3>Research entities</h3><p class="sub">Services and places found in structured data. See Keyword gaps for competitor coverage.</p>${entities ? `<ul>${entities}</ul>` : "<p>No usable service or place entities were found.</p>"}</div>${own}`;
}

function reportText(d, locations, provider) {
  const r = d.report;
  const ranks = (positions, label = "Check") => positions.map((p, i) => `${label} ${i + 1}: ${p ?? "not observed"}`).join(", ");
  const keywords = (r.keywordGap?.checks || []).map(k => [
    k.query,
    k.error || [r.own ? `Your site: ${k.ownRank ?? "outside observed top 10"}` : "",
      ...k.competitors.map(c => `${domainOf(c.url)}: ${c.rank ?? "outside observed top 10"}`)].filter(Boolean).join(" · ")
  ].join("\n")).join("\n\n");
  return [
    `${r.searchQuery || r.query} (${locations})${provider}\n${r.device} · ${r.intent}`,
    "Competitors\n" + d.comp.map(c => `${c[0]} · ${c[3]} · ${ranks(c[2])}`).join("\n"),
    "Questions\n" + d.paa.map(questionText).join("\n\n"),
    "Supporting terms\n" + d.terms.map(t => `${t[0]}: ${t[1].join(", ")}`).join("\n"),
    "Entities\n" + (r.entities || []).map(e => `${e.name} (${e.type}): ${e.sources.join(", ")}`).join("\n"),
    "Related keywords\n" + (r.keywordGap?.suggestions || []).join(", "),
    "Keyword gaps\n" + keywords,
    "Content gaps\n" + (r.gaps || []).map(g => `${g.url}: ${g.opportunities.map(p => p.term).join(", ")}`).join("\n"),
    "Action plan\n" + d.plan.map(p => p.filter(Boolean).join(". ")).join("\n")
  ].join("\n\n");
}

function element(tag, value, parent) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (parent) parent.append(node);
  return node;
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

function renderDraftForm(source, intent, location) {
  const block = element("section", undefined, $("#writer"));
  block.className = "card";
  element("h3", "Generate content from this report", block);
  if (location) element("p", "Target area: " + location, block).className = "sub";
  const writer = element("form", undefined, block);
  writer.className = "draft-form";
  const format = labeledControl(writer, "Content type", "select", "draft");
  choices(format, [["article", "Article"], ["service", "Service page"]]);
  if (intent === "Commercial / service") format.value = "service";
  const words = labeledControl(writer, "Target words (200–2,000)", "input", "words");
  Object.assign(words, {type: "number", min: 200, max: 2000, step: 1, value: 1000, required: true});
  const locale = labeledControl(writer, "Language", "select", "locale");
  choices(locale, [["", "Match market"], ["en-AU", "Australian English"], ["en-CA", "Canadian English"],
    ["en-GB", "British English"], ["en-US", "American English"], ["en-IE", "Irish English"], ["ar", "Arabic"]]);
  const facts = labeledControl(writer, "Verified business facts (optional)", "input", "facts");
  facts.maxLength = 600;
  facts.placeholder = "Services, locations and details you can verify";
  const button = element("button", "Generate content", writer);
  button.className = "btn";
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
  copy.className = "ghost";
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
