/* ============================================================================
 *  INFINITIVE ENCODER: the unlisted page for encoding infinitives in texts outside
 *  the corpus. One record per token, in morphology.csv's own columns. Saving is in
 *  encoder-store.js, the logic in infinitive-engine.js.
 * ========================================================================== */
(function () {
  "use strict";
  const I = window.InfinitiveEngine, C = window.CompoundEngine;
  const { $, esc, plural, brace, marked, hash, toGreek, toast, saveFile, copy, csv, createStore, createTranslations, createLineFixes, parsePasted, loadTranslations } = window.EncoderKit;
  const translations = createTranslations($("lines"));
  const strip = I.strip;
  const TENSES = [["p", "present"], ["a", "aorist"], ["f", "future"], ["r", "perfect"], ["t", "future perfect"]];
  const VOICES = [["a", "active"], ["p", "passive"], ["m", "middle"], ["e", "mediopassive"]];
  const CONJ = [["t", "thematic"], ["a", "athematic"], ["s", "sigmatic"], ["c", "contract"]];
  const label = (list, v) => (list.find(([k]) => k === v) || ["", v])[1];
  // Overlength: a rime of more than two morae (see overlength in infinitive-engine.js).
  const OVL = [["none", "none"], ["overlong", "overlong"], ["extrametrical", "extrametrical: verse end"], ["avoided", "avoided: consonant to the next word"]];
  const OVL_CAUSE = [["nasal", "a nasal"], ["liquid", "a liquid"], ["sibilant", "σ"], ["stop", "a stop"], ["cluster", "two consonants"]];
  // A variant reading in the manuscripts or the editions, and what it would make of the word.
  const VAR = [["none", "no other reading"], ["yes", "another reading"]];
  const VAR_SRC = [["mss", "the manuscripts"], ["papyrus", "a papyrus"], ["quotation", "an ancient quotation"], ["conjecture", "an editor's conjecture"]];
  const VAR_KIND = [["other", "a different infinitive"], ["not", "not an infinitive"], ["spelling", "the same infinitive, spelled differently"]];
  const SINGLE_MS = { hh2: "The Hymn to Demeter survives in a single manuscript (M), so another reading here is nearly always an editor's conjecture." };
  const singleMs = (doc) => (Object.prototype.hasOwnProperty.call(SINGLE_MS, doc) ? SINGLE_MS[doc] : "");
  // What a word set aside as not an infinitive is instead.
  const NOT_WHY = [["participle", "a participle"], ["imperative", "an imperative"], ["finite", "another finite form"], ["noun", "a noun or adjective"], ["other", "something else"]];
  const COLUMNS = ["work", "book", "verse", "form", "lemma", "tense", "voice", "conjugation", "morpheme", "metrical_shape", "metrical_stem_shape", "uncertain", "note",
    "overlength", "overlength_closed_by", "overlength_syllable", "variant", "variant_source", "variant_readings", "variant_kinds"];
  // A record's variant readings: [{ form, kind }]. Records saved before there could
  // be more than two kept them as v1, v1k, v2, v2k.
  const varsOf = (r) => (Array.isArray(r.vars) ? r.vars.filter((v) => v && typeof v === "object") : [[r.v1, r.v1k], [r.v2, r.v2k]].filter(([f]) => f).map(([form, kind]) => ({ form, kind: kind || "" })));

  /* ---- store ---------------------------------------------------------- */
  const S = { text: null, lines: [], flat: [], pos: -1, onlyTodo: false, rendered: null };
  let F = null, ix = null, TEXTS = [], D = null;
  let LOCAL = new Map();
  const kit = createStore({
    key: "mopsos-infinitives-v1", kinds: ["inf", "nin", "txt"], url: document.body.dataset.sheetUrl || "",
    ui: () => ({ textId: S.text && S.text.id, onlyTodo: S.onlyTodo, pos: S.pos }),
    onRemote: (kinds) => {
      learn(); classifyAll(); populateTexts();
      if (kinds.has("txt")) refreshText(); else renderReader();
      renderCounts();
      if (panelOpen("panelEntries")) renderEntries();
      if (panelOpen("panelExport")) renderExport();
    },
  });
  const store = kit.rows, put = kit.put, SHEET_URL = kit.url;

  // A form encoded here is recognized wherever it occurs again.
  function learn() {
    LOCAL = new Map();
    store.inf.forEach((r) => LOCAL.set(strip(r.form), { lemma: r.lemma, tense: r.tense, voice: r.voice, conj: r.conj, morph: r.morph, stem: r.stem, shape: r.shape, tag: r.tag, n: 1 }));
  }

  /* ---- texts ---------------------------------------------------------- */
  // A line of the text can be corrected in the reader; see createLineFixes.
  const fixes = createLineFixes({
    rows: store.txt, put: (id, v) => put("txt", id, v), box: $("lines"),
    text: () => S.text, lines: () => S.lines, redraw: () => { renderReader(true); markCurrent(false); },
    changed: lineChanged,
  });
  const pasted = () => fixes.pasted();
  // A text pasted as fragments cites each line by its fragment.
  const bookOf = (l) => l.book || S.text.book;
  // A logged infinitive is keyed by its place in the line, so when a correction
  // moves a word along, its record moves with it. One whose spelling was itself
  // corrected stays as it was logged.
  function lineChanged(li) {
    const old = S.lines[li];
    const was = old ? old.toks.map((t, ti) => ({ form: t.form, ti, id: tokenId(old, t, ti) })).filter((x) => store.inf.has(x.id)) : [];
    let lost = 0;
    refreshText(() => {
      const now = S.lines[li], taken = new Set(), moves = [];
      const same = (x, ti) => now && now.toks[ti] && now.toks[ti].form === x.form && !taken.has(ti);
      was.forEach((x) => { if (same(x, x.ti)) { taken.add(x.ti); x.kept = true; } });
      was.filter((x) => !x.kept).forEach((x) => {
        let best = -1;
        (now ? now.toks : []).forEach((t, ti) => { if (same(x, ti) && (best < 0 || Math.abs(ti - x.ti) < Math.abs(best - x.ti))) best = ti; });
        if (best < 0) { lost++; return; }
        taken.add(best);
        moves.push({ from: x.id, to: tokenId(now, now.toks[best], best), rec: { ...store.inf.get(x.id), ti: best } });
      });
      moves.forEach((m) => put("inf", m.from, null));
      moves.forEach((m) => put("inf", m.to, m.rec));
    });
    return lost ? plural(lost, "infinitive") + " logged on it " + (lost === 1 ? "keeps" : "keep") + " the old spelling; see Encoded Infinitives." : "";
  }
  const allTexts = () => [...TEXTS, ...pasted()];
  // Texts kept in the team sheet, under the group they name ("Pasted" for one pasted in here).
  function pastedGroups() {
    const by = new Map();
    pasted().slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)).forEach((t) => {
      const label = !t.group || t.group === "Pasted" ? "Pasted texts" : String(t.group);
      by.set(label, (by.get(label) || []).concat([t]));
    });
    return [...by.entries()];
  }
  function populateTexts() {
    const sel = $("textSel"), cur = S.text ? S.text.id : "";
    const group = (name, list) => '<optgroup label="' + esc(name) + '">' + list.map((t) => '<option value="' + esc(t.id) + '">' + esc(t.title) + "</option>").join("") + "</optgroup>";
    sel.innerHTML = group("Homeric Hymns", TEXTS.filter((t) => t.group === "Homeric Hymns")) +
      group("Hesiod", TEXTS.filter((t) => t.group === "Hesiod")) +
      pastedGroups().map(([label, list]) => group(label, list)).join("") +
      '<option value="__paste">Paste another text…</option>';
    sel.value = cur;
    const works = [...new Set(allTexts().map((t) => t.work).concat(["Cypria", "Aethiopis", "Little Iliad", "Iliou Persis", "Nostoi", "Telegony", "Thebaid", "Epigoni", "Catalogue of Women"]))];
    $("workList").innerHTML = works.map((w) => '<option value="' + esc(w) + '">').join("");
  }
  // The corpus already encodes the active and passive forms of these two.
  const MEDIAL_ONLY = new Set(["theog", "wd"]);
  function classifyAll() {
    S.lines.forEach((l) => l.toks.forEach((t, ti) => {
      const nx = l.toks[ti + 1];
      t.next = nx ? nx.form : undefined;
      t.elided = /^[ʼ’'᾽]/.test(l.s.slice(t.end));
      t.c = I.classify(ix, t.form, { elided: t.elided, next: t.next, local: LOCAL });
      if (MEDIAL_ONLY.has(S.text.id) && !t.c.fromCorpus && !/(?:σθ|σθαι|[χφρ]θαι)$/.test(t.c.k)) t.c = { kind: "plain", k: t.c.k };
    }));
  }
  // The text as it now reads, corrections included.
  function setLines() {
    S.lines = fixes.lines(S.text).map((l) => ({ ...l, toks: C.tokenize(l.s) }));
    S.flat = [];
    S.lines.forEach((l, li) => l.toks.forEach((tk, ti) => S.flat.push({ li, ti })));
    classifyAll();
  }
  // A line was corrected, here or by someone else. The open word stays open if
  // it is still where it was. settle runs once the new lines are in place.
  function refreshText(settle) {
    const f = S.flat[S.pos], at = tokenAt(S.pos);
    setLines();
    if (settle) settle();
    S.pos = at ? S.flat.findIndex((x) => x.li === f.li && x.ti === f.ti && S.lines[x.li].toks[x.ti].form === at.t.form) : -1;
    if (at && S.pos < 0) { F = null; renderDesk(); }
    renderReader(true);
    markCurrent(false);
    renderCounts();
  }
  function loadText(id, pos) {
    const t = allTexts().find((x) => x.id === id) || TEXTS[1];
    S.text = t;
    S.rendered = null;
    fixes.forget();
    setLines();
    S.pos = -1;
    $("textSel").value = t.id;
    renderReader();
    kit.save();
    const at = typeof pos === "number" && pos >= 0 && pos < S.flat.length ? pos : -1;
    if (at >= 0) S.pos = at;
    const next = at >= 0 && isTodo(at) ? at : findNext(1);
    if (next >= 0) openPos(next, { scroll: true }); else { S.pos = -1; F = null; renderDesk(); }
  }
  const tokenAt = (p) => { const f = S.flat[p]; return f ? { l: S.lines[f.li], t: S.lines[f.li].toks[f.ti], ti: f.ti } : null; };
  const tokenId = (l, t, ti) => hash([S.text.id, l.book ? l.book + "." + l.n : l.n, ti, t.form].join("|"));
  function stateOf(l, t, ti) {
    if (store.inf.has(tokenId(l, t, ti))) return "done";
    if (store.nin.has(hash(t.c.k))) return "skip";
    return t.c.kind === "plain" ? "" : t.c.kind;
  }
  function isTodo(p) { const x = tokenAt(p); if (!x) return false; const st = stateOf(x.l, x.t, x.ti); return st === "new" || st === "known" || st === "check"; }
  function findNext(dir) {
    const n = S.flat.length;
    if (!n) return -1;
    let p = S.pos;
    for (let i = 0; i < n; i++) {
      p = (p + dir + n) % n;
      if (isTodo(p)) return p;
    }
    return -1;
  }

  /* ---- reader --------------------------------------------------------- */
  function counts() {
    const c = { new: 0, known: 0, check: 0, done: 0, skip: 0 };
    S.lines.forEach((l) => l.toks.forEach((t, ti) => { const st = stateOf(l, t, ti); if (st) c[st]++; }));
    return c;
  }
  function wordClass(l, t, li, ti) {
    const st = stateOf(l, t, ti);
    const cur = S.flat[S.pos] && S.flat[S.pos].li === li && S.flat[S.pos].ti === ti;
    return "w" + (st ? " " + st : "") + (cur ? " cur" : "");
  }
  let bulkArmed = false, bulkTimer = null;
  function renderTally() {
    const c = counts();
    const bits = [c.new + " new", c.known + " known from the corpus"];
    if (c.check) bits.push(c.check + " to check");
    bits.push(c.done + " logged");
    if (c.skip) bits.push(c.skip + " set aside");
    const doubts = S.lines.filter((l) => l.flag).length;
    if (doubts) bits.push(plural(doubts, "reading") + " to check");
    $("tally").textContent = bits.join(" · ");
    $("bulk").hidden = !c.known;
    if (!bulkArmed) $("bulk").textContent = "Log all " + plural(c.known, "known infinitive");
  }
  function buildLines() {
    const box = $("lines");
    let html = "";
    S.lines.forEach((l, li) => {
      let any = false;
      const words = l.toks.map((t, ti) => {
        const cls = wordClass(l, t, li, ti);
        if (/ (new|known|check)/.test(cls)) any = true;
        return { s: t.start, e: t.end, open: '<span class="' + cls + '" data-l="' + li + '" data-t="' + ti + '">', close: "</span>" };
      });
      const near = (k) => (S.lines[k] && S.lines[k].book === l.book ? S.lines[k].s : null);
      const out = marked(l.s, words, brace(near(li - 1), l.s, near(li + 1)));
      const onScreen = !(S.onlyTodo && !any && !l.flag);
      if (onScreen) html += fixes.row(l, li, out);
      html += translations.after(S.text.id, S.lines, li, onScreen);
    });
    box.innerHTML = html || '<p class="help">Every flagged word in this text is dealt with. Clear the filter to read the whole text and click anything that was missed.</p>';
    S.lines.forEach((l) => l.toks.forEach((t) => { t.el = null; }));
    box.querySelectorAll(".w").forEach((el) => { S.lines[+el.dataset.l].toks[+el.dataset.t].el = el; });
    S.rendered = S.text.id + "|" + S.onlyTodo;
    fixes.reopen();
  }
  function renderReader(force) {
    renderTally();
    const box = $("lines"), top = box.scrollTop;
    if (force || S.onlyTodo || S.rendered !== S.text.id + "|" + S.onlyTodo) { buildLines(); box.scrollTop = top; return; }
    S.lines.forEach((l, li) => l.toks.forEach((t, ti) => {
      if (!t.el) return;
      const cls = wordClass(l, t, li, ti);
      if (t.el.className !== cls) t.el.className = cls;
    }));
  }
  function markCurrent(scroll) {
    const box = $("lines");
    box.querySelectorAll(".w.cur").forEach((e) => e.classList.remove("cur"));
    const f = S.flat[S.pos];
    if (!f) return;
    const el = S.lines[f.li].toks[f.ti].el;
    if (!el) return;
    el.classList.add("cur");
    if (scroll) {
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.top < b.top + 40 || r.bottom > b.bottom - 40) box.scrollTop += r.top - b.top - b.height / 3;
    }
  }
  function openPos(p, opts) {
    S.pos = p;
    const x = tokenAt(p);
    if (!x) return;
    F = formForToken(x.l, x.t, x.ti);
    markCurrent(opts && opts.scroll);
    renderDesk({ focusPrimary: !(opts && opts.noFocus) });
    kit.save();
  }

  /* ---- forms ---------------------------------------------------------- */
  function fill(f, a) {
    Object.assign(f, { lemma: a.lemma || "", tense: a.tense || "", voice: a.voice || "", conj: a.conj || "", morph: a.morph || "", shape: a.shape || f.shape || "", stem: a.stem || "", auto: true, autoStem: true });
    f.used = a;
    autoOverlength(f);
  }
  /* Overlength is worked out from the word, what follows it and whether it ends
   * the verse; only the ending and the syllable before it are looked at. A form
   * typed by hand has no context, so its final syllable is left to the encoder. */
  function overlengthOf(form, at, a) {
    const within = I.endingSyllables(a.conj, a.tense, a.morph, a.voice) + 1;
    return at ? I.overlength(form, at.next, at.end, within) : I.overlength(form, undefined, false, within);
  }
  function autoOverlength(f) {
    if (f.autoOvl === false) return;
    const o = overlengthOf(f.form, f.at, f);
    Object.assign(f, { ovl: o.status, ovlCause: o.status && o.status !== "none" ? o.cause : "", ovlSyl: o.status && o.status !== "none" ? o.syl : "", ovlSure: o.sure, autoOvl: true });
  }
  const placeOf = (l, t, ti) => ({ next: t.next, end: ti === l.toks.length - 1 });
  function fromRecord(r, ctx, id, at) {
    const f = { id, editing: true, form: r.form, lemma: r.lemma, tense: r.tense, voice: r.voice, conj: r.conj, morph: r.morph, shape: r.shape, stem: r.stem, unc: !!r.unc, note: r.note || "",
      work: r.work, book: r.book, line: r.line, doc: r.doc, ti: r.ti, props: [], ctx, at: at || null, auto: false, autoStem: false,
      ovl: r.ovl || "", ovlCause: r.ovlCause || "", ovlSyl: r.ovlSyl || "", autoOvl: false };
    Object.assign(f, { vr: r.vr || "", vrSrc: r.vrSrc || "", vars: varsOf(r).map((v) => ({ ...v })) });
    // Logged before overlength was asked: work it out now, as a suggestion.
    if (r.ovl === undefined && at) { f.autoOvl = true; autoOverlength(f); }
    return f;
  }
  const blankVariant = (f) => Object.assign(f, { vr: "", vrSrc: "", vars: [] });
  function formForToken(l, t, ti) {
    const id = tokenId(l, t, ti), rec = store.inf.get(id), c = t.c, at = placeOf(l, t, ti);
    if (rec) return fromRecord(rec, c, id, at);
    const props = c.analyses || I.guess(ix, t.form, { next: t.next });
    const f = blankVariant({ id, form: t.form, props, shape: I.scan(t.form, t.next), unc: false, note: "", work: S.text.work, book: bookOf(l), line: l.n, doc: S.text.id, ti, ctx: c, at, used: null });
    if (props[0]) fill(f, props[0]);
    else {
      const hit = (ix.cix.formTo.get(c.k) || [])[0];
      Object.assign(f, { lemma: hit ? hit.lemma : "", tense: "", voice: "", conj: "", morph: "", stem: "", auto: false, autoStem: true });
      autoOverlength(f);
    }
    return f;
  }
  function typedForm(value) {
    const form = toGreek(value).trim(), c = I.classify(ix, form, { local: LOCAL });
    const props = c.analyses || I.guess(ix, form, {});
    const f = blankVariant({ id: null, typed: true, form, props, shape: I.scan(form), unc: false, note: "", work: S.text ? S.text.work : "", book: S.text ? S.text.book : "", line: "", doc: S.text ? S.text.id : "misc", ti: -1, ctx: c, at: null, used: null });
    if (props[0]) fill(f, props[0]);
    else { Object.assign(f, { lemma: "", tense: "", voice: "", conj: "", morph: "", stem: "", auto: false, autoStem: true }); autoOverlength(f); }
    return f;
  }

  /* ---- variant readings ------------------------------------------------ */
  /* Any number of readings, and a reading need not be an infinitive. Each box
   * filters every form in the database as it is typed: the corpus forms with
   * their lemmas, spelled with accents where the texts on this page have them.
   * A reading that is in no list can still be typed. */
  let FORMS = null;
  function formIndex() {
    if (FORMS) return FORMS;
    // How the texts here spell each unaccented form, and how often.
    const seen = new Map();
    allTexts().forEach((t) => (t.lines || []).forEach((line) => C.tokenize(String(line[1] || "")).forEach((tk) => {
      const k = strip(tk.form);
      if (!k) return;
      if (!seen.has(k)) seen.set(k, new Map());
      const m = seen.get(k);
      m.set(tk.form, (m.get(tk.form) || 0) + 1);
    })));
    const spell = (k, fallback) => { const m = seen.get(k); return m ? [...m.entries()].sort((x, y) => y[1] - x[1])[0][0] : fallback || k; };
    const count = (k) => { const m = seen.get(k); return m ? [...m.values()].reduce((x, y) => x + y, 0) : 0; };
    const out = new Map();
    const add = (k, lemmas, form) => {
      const e = out.get(k) || { k, form: spell(k, form), lemmas: [], inf: ix.known.has(k) || ix.middle.has(k), n: count(k) };
      lemmas.forEach((l) => { if (l && !e.lemmas.includes(l)) e.lemmas.push(l); });
      out.set(k, e);
    };
    ix.cix.formTo.forEach((es, k) => add(k, es.map((e) => e.lemma)));
    ix.known.forEach((rows, k) => add(k, rows.map((a) => a.lemma)));
    ix.middle.forEach((rows, k) => add(k, rows.map((a) => a.lemma), rows[0] && rows[0].form));
    FORMS = [...out.values()];
    return FORMS;
  }
  /* Offered first: the readings the team has given most often for this verb,
   * then its other infinitives in the corpus, nearest in tense and voice. */
  function favourites(f) {
    const k = strip(f.form), out = new Map();
    if (!f.lemma) return out;
    const picked = new Map();
    store.inf.forEach((r) => { if (r.lemma === f.lemma) varsOf(r).forEach((v) => { if (v.form) picked.set(v.form, (picked.get(v.form) || 0) + 1); }); });
    // the word's own elided spelling (ὄψεσθ’ beside ὄψεσθαι) is not another reading
    const self = (key) => key === k || key + "αι" === k || k + "αι" === key;
    const add = (form, about) => { const key = strip(form); if (key && !self(key) && !out.has(key)) out.set(key, { k: key, form, about }); };
    [...picked.entries()].sort((x, y) => y[1] - x[1]).forEach(([v, n]) => add(v, "chosen " + plural(n, "time") + " by the team"));
    I.otherInfinitives(ix, f.lemma, k, f.tense, f.voice).forEach((a) =>
      add(a.form, [I.endingTag(a.conj, a.tense, a.morph, a.voice), label(TENSES, a.tense) + " " + label(VOICES, a.voice)].join(" · ")));
    return out;
  }
  function formMenu(input) {
    const k = strip(toGreek(input.value)), fav = favourites(F), items = [], taken = new Set();
    const push = (form, about, key) => { if (taken.has(key)) return; taken.add(key); items.push({ value: form, html: '<span class="combo-form">' + esc(form) + '</span> <span class="help">' + esc(about) + "</span>" }); };
    fav.forEach((x) => { if (x.k.startsWith(k)) push(x.form, x.about, x.k); });
    if (k) {
      formIndex().filter((x) => x.k.startsWith(k))
        .sort((x, y) => (y.k === k) - (x.k === k) || y.n - x.n || x.k.length - y.k.length || x.k.localeCompare(y.k, "el"))
        .slice(0, 40)
        .forEach((x) => push(x.form, x.lemmas.slice(0, 2).join(", ") + (x.lemmas.length > 2 ? "…" : "") + (x.inf ? " · infinitive" : ""), x.k));
    }
    showMenu(input, items.slice(0, 12), (it) => { input.value = it.value; input.dispatchEvent(new Event("change", { bubbles: true })); });
  }
  // What a reading would make of the word: the same infinitive, another one, or no infinitive.
  function kindOf(reading) {
    const form = toGreek(reading).trim();
    if (!form) return "";
    const c = I.classify(ix, form, { local: LOCAL });
    const a = (c.analyses || [])[0] || (c.kind === "plain" ? null : I.guess(ix, form, {})[0]);
    if (!a) return "not";
    const same = a.lemma === F.lemma && a.tense === F.tense && I.isMiddle(a.voice) === I.isMiddle(F.voice) && String(a.morph) === String(F.morph);
    return same ? "spelling" : "other";
  }
  function readingRowsHtml() {
    const rows = F.vars.length ? F.vars : [{ form: "", kind: "" }];
    return rows.map((r, i) => '<div class="enc-var-row" data-i="' + i + '">' +
      '<input type="text" class="enc-greek vr-form" value="' + esc(r.form) + '" placeholder="type to search every form" aria-label="Reading ' + (i + 1) + '" autocomplete="off" spellcheck="false">' +
      '<select class="vr-kind' + (r.auto && r.kind ? " auto" : "") + '" aria-label="What reading ' + (i + 1) + ' is">' + options(VAR_KIND, r.kind).replace('<option value=""></option>', '<option value="">what it is</option>') + "</select>" +
      '<button type="button" class="fig-dl" data-act="vr-del" data-i="' + i + '" aria-label="Remove reading ' + (i + 1) + '">Remove</button></div>').join("") +
      '<button type="button" class="fig-dl enc-var-add" data-act="vr-add">Add a reading</button>';
  }
  function variantHtml() {
    const yes = F.vr === "yes", note = singleMs(F.doc);
    return '<div class="word-inline"><div class="enc-sub" style="margin-top:0">Variant reading</div>' +
      '<div class="enc-mem"><div class="field"><label for="fVar"><strong>Manuscripts and editions</strong></label><select id="fVar">' +
      options(VAR, F.vr).replace('<option value=""></option>', '<option value="">not checked</option>') + "</select></div>" +
      '<div class="field" style="grid-column: span 2" data-var' + (yes ? "" : " hidden") + '><label for="fVarSrc"><strong>The other readings come from</strong></label><select id="fVarSrc">' + options(VAR_SRC, F.vrSrc) + "</select></div></div>" +
      '<div data-var' + (yes ? "" : " hidden") + '><div class="enc-var-head"><strong>Readings</strong> <span class="help">any form, infinitive or not; and what each would make of the word</span></div>' +
      '<div id="varRows">' + readingRowsHtml() + "</div></div>" +
      (note ? '<p class="help" style="margin:.3rem 0 0">' + esc(note) + "</p>" : "") + "</div>";
  }
  // Read the reading rows back into F.
  function syncVars() {
    const rows = body.querySelectorAll(".enc-var-row");
    if (!rows.length) return;
    F.vars = [...rows].map((row) => {
      const sel = row.querySelector(".vr-kind");
      return { form: toGreek(row.querySelector(".vr-form").value).trim(), kind: sel.value, auto: sel.classList.contains("auto") };
    });
  }
  function redrawReadings(focus) {
    $("varRows").innerHTML = readingRowsHtml();
    if (focus != null) { const el = body.querySelectorAll(".vr-form")[focus]; if (el) el.focus(); }
  }
  function overlengthHelp() {
    if (!F.ovl) return F.typed ? "Typed by hand, so the next word is not known: set it yourself." : "";
    if (F.ovl === "none") return "";
    const where = F.ovlSyl ? "In " + (F.ovlSyl === 1 ? "the last syllable" : F.ovlSyl === 2 ? "the second syllable from the end" : "syllable " + F.ovlSyl + " from the end") : "";
    const bits = [where];
    if (F.autoOvl && F.ovlSure === false) bits.push("only if the vowel is long, or stop and liquid are split");
    if (F.autoOvl && F.ovl === "avoided") bits.push("unless the next word began with digamma");
    return bits.filter(Boolean).join("; ");
  }
  function stemFromShape() {
    if (!F.autoStem) return;
    F.stem = I.stemShape(F.form, F.shape, F.conj, F.tense, F.morph, F.voice);
    const el = $("fStem"); if (el) el.value = F.stem;
  }
  const options = (list, v) => '<option value=""></option>' + list.map(([k, t]) => '<option value="' + esc(k) + '"' + (k === v ? " selected" : "") + ">" + esc(t) + "</option>").join("");
  const endingList = (f) => I.endingOptions(f.conj, f.tense, f.voice).map((o) => [o.m, o.tag]);
  // -σθαι is the one ending of the medial and mediopassive forms.
  const endingHtml = (f) => (I.isMiddle(f.voice) ? '<option value="' + I.MIDDLE_NUM + '">' + esc(I.MIDDLE_TAG) + "</option>" : options(endingList(f), f.morph));
  function fillEnding() {
    const el = $("fEnd"), list = endingList(F);
    if (!list.some(([k]) => k === F.morph)) F.morph = list.length === 1 ? list[0][0] : "";
    el.innerHTML = endingHtml(F);
    el.disabled = I.isMiddle(F.voice);
  }
  function statusHtml() {
    const c = F.ctx || {};
    let note;
    if (F.typed) note = "Typed by hand. Add the line number below to record where it occurs.";
    else if (F.editing) note = "Already logged. Change anything and save.";
    else if (c.local) note = "Encoded earlier on this page.";
    else if (c.fromCorpus) note = (c.kind === "check" ? '<span class="cmp-warn">Check the reading.</span> ' : "") + "Lemma, tense and voice are from the corpus. The conjugation is worked out by rule, so check it." + (t0(F) ? " The ending is elided, so this could be an imperative." : "");
    else if (c.kind === "known") note = "Known from the corpus, so this is filled in from there.";
    else if (c.kind === "check") {
      const why = c.also ? "This spelling is also another word in the corpus." : F.props.length > 1 ? "The corpus has more than one reading of this form." : "";
      note = '<span class="cmp-warn">Check the reading.</span> ' + (t0(F) ? "The ending is elided, so -μεν could be -μεναι. " : "") + why;
    } else if (c.kind === "new") note = c.sure ? "In the corpus but not yet encoded. Check the suggestion." : "Not in the corpus. Suggested from the ending and related forms.";
    else note = "Not flagged. Encode it if it is an infinitive.";
    return '<p class="help enc-note">' + note + "</p>";
  }
  const t0 = (f) => { const x = tokenAt(S.pos); return !f.typed && x && x.t.elided; };
  function contextHtml() {
    if (F.typed || !S.flat[S.pos]) return "";
    const f = S.flat[S.pos], l = S.lines[f.li], t = l.toks[f.ti];
    return '<p class="enc-ctx">' + marked(l.s, [{ s: t.start, e: t.end, open: "<mark>", close: "</mark>", html: esc(t.form) }]) + "</p>";
  }
  function propsHtml() {
    if (!F.props.length) return "";
    const rows = F.props.map((p, i) => {
      const end = p.tag || I.endingTag(p.conj, p.tense, p.morph, p.voice);
      return '<tr class="' + (F.used === p ? "on" : "") + '" data-act="use" data-p="' + i + '"><td><kbd>' + (i + 1) + "</kbd></td>" +
        "<td>" + esc(label(TENSES, p.tense)) + " " + esc(label(VOICES, p.voice)) + '<br><span class="pdg-c" style="margin-left:0">' + esc(label(CONJ, p.conj)) + "</span></td>" +
        '<td><span class="pdg-form">' + esc(end) + "</span></td>" +
        '<td><span class="pdg-form">' + esc(p.lemma || "?") + "</span>" + (p.kin ? '<br><span class="pdg-c" style="margin-left:0">as ' + esc(p.kin) + "</span>" : "") + "</td></tr>";
    }).join("");
    return '<div class="enc-sub">Suggestions</div><table class="paradigm-table enc-props enc-props-wide"><thead><tr><th></th><th>Tense and voice</th><th>Ending</th><th>Lemma</th></tr></thead><tbody>' + rows + "</tbody></table>";
  }
  function formField(v) {
    return '<div class="field"><label for="hw"><strong>Form</strong> <span class="help">Greek or Beta Code</span></label><input type="text" id="hw" value="' + esc(v) + '" autocomplete="off" spellcheck="false"></div>';
  }
  function renderDesk(opts) {
    opts = opts || {};
    const body = $("deskBody"), foot = $("deskFoot");
    if (!F) {
      const done = S.flat.length && findNext(1) < 0;
      foot.innerHTML = "";
      body.innerHTML = formField("") + '<p class="help">' + (done ? "Everything flagged in this text is dealt with. Read through and click anything that was missed, or type a form above." : "Click a word in the text, or type a form above.") + "</p>";
      return;
    }
    const a = F.auto ? " auto" : "";
    const cls = (v) => (F.auto && v ? "auto" : "");
    body.innerHTML = formField(F.form) + statusHtml() + contextHtml() + propsHtml() +
      '<div class="word-inline"><div class="enc-sub" style="margin-top:0">Encoding</div>' +
      '<div class="field"><label for="fLemma"><strong>Lemma</strong></label><div class="combo"><input type="text" id="fLemma" class="enc-greek' + (F.auto && F.lemma ? " auto" : "") + '" value="' + esc(F.lemma) + '" autocomplete="off" spellcheck="false"></div></div>' +
      '<div class="enc-mem">' +
      '<div class="field"><label for="fTense"><strong>Tense</strong></label><select id="fTense" class="' + cls(F.tense) + '">' + options(TENSES, F.tense) + "</select></div>" +
      '<div class="field"><label for="fVoice"><strong>Voice</strong></label><select id="fVoice" class="' + cls(F.voice) + '">' + options(VOICES, F.voice) + "</select></div>" +
      '<div class="field"><label for="fConj"><strong>Conjugation</strong></label><select id="fConj" class="' + cls(F.conj) + '">' + options(CONJ, F.conj) + "</select></div></div>" +
      '<div class="enc-mem">' +
      '<div class="field"><label for="fEnd"><strong>Ending</strong></label><select id="fEnd" class="' + cls(F.morph) + '"' + (I.isMiddle(F.voice) ? " disabled" : "") + ">" + endingHtml(F) + "</select></div>" +
      '<div class="field"><label for="fShape"><strong>Metrical shape</strong></label><input type="text" id="fShape" class="' + (F.shape && (F.auto || F.typed) ? "auto" : "") + '" value="' + esc(F.shape) + '" autocomplete="off" spellcheck="false"></div>' +
      '<div class="field"><label for="fStem"><strong>Stem shape</strong></label><input type="text" id="fStem" class="' + (F.stem && F.auto ? "auto" : "") + '" value="' + esc(F.stem) + '" autocomplete="off" spellcheck="false"></div></div>' +
      '<div class="enc-mem">' +
      '<div class="field" style="grid-column: span 2"><label for="fOvl"><strong>Overlength</strong> <span class="help">more than two morae</span></label><select id="fOvl" class="' + (F.autoOvl && F.ovl ? "auto" : "") + '">' + options(OVL, F.ovl) + "</select></div>" +
      '<div class="field"' + (F.ovl && F.ovl !== "none" ? "" : " hidden") + ' data-ovl><label for="fOvlCause"><strong>Closed by</strong></label><select id="fOvlCause" class="' + (F.autoOvl && F.ovlCause ? "auto" : "") + '">' + options(OVL_CAUSE, F.ovlCause) + "</select></div></div>" +
      '<p class="help" id="ovlHelp" style="margin:.2rem 0 0">' + esc(overlengthHelp()) + "</p>" +
      '<div class="enc-end"><label class="regex-toggle"><input type="checkbox" id="fUnc"' + (F.unc ? " checked" : "") + '> Uncertain</label></div></div>' +
      variantHtml() +
      '<div class="word-inline"><div class="enc-sub" style="margin-top:0">Attestation</div><div class="enc-mem">' +
      '<div class="field"><label for="attWork"><strong>Work</strong></label><input type="text" id="attWork" list="workList" value="' + esc(F.work) + '"></div>' +
      '<div class="field"><label for="attBook"><strong>Book or hymn</strong></label><input type="text" id="attBook" value="' + esc(F.book) + '"></div>' +
      '<div class="field"><label for="attLine"><strong>Line</strong></label><input type="text" id="attLine" value="' + esc(F.line) + '"></div></div>' +
      '<div class="field"><label for="fNote"><strong>Note for the team</strong> <span class="help">not exported to the site</span></label><input type="text" id="fNote" value="' + esc(F.note) + '"></div></div>' +
      '<p class="cmp-warn" id="formErr" hidden></p>';
    const main = F.editing ? "Save changes" : "Save infinitive";
    foot.innerHTML = '<div class="btn-row"><button type="button" class="btn" id="primary">' + main + "</button>" +
      (F.typed || F.editing ? "" : '<button type="button" class="btn btn-warn" id="notBtn">Not an infinitive</button>') +
      '<button type="button" class="btn btn-warn" id="skipBtn">Skip</button></div>' +
      (F.typed || F.editing ? "" : '<label class="enc-not help" for="notWhy">If not an infinitive, it is <select id="notWhy">' +
        options(NOT_WHY, I.notKind(ix, F.form)).replace('<option value=""></option>', '<option value="">(optional)</option>') + "</select></label>") +
      '<p class="help enc-keys"><kbd>Enter</kbd> ' + esc(main.toLowerCase()) + (F.props.length ? " · <kbd>1</kbd>–<kbd>" + F.props.length + "</kbd> suggestion" : "") + " · <kbd>X</kbd> not an infinitive · <kbd>N</kbd> skip · <kbd>B</kbd> back · <kbd>E</kbd> edit the line</p>";
    if (opts.focusPrimary && matchMedia("(min-width: 901px)").matches) $("primary").focus({ preventScroll: true });
    body.scrollTop = 0;
  }
  function showErr(msg) { const el = $("formErr"); if (el) { el.textContent = msg; el.hidden = !msg; if (msg) el.scrollIntoView({ block: "nearest" }); } }
  const cleanShape = (v) => String(v || "").replace(/Η/g, "H").toUpperCase().trim();

  /* ---- saving --------------------------------------------------------- */
  function record(f, at) {
    const r = { work: f.work.trim(), book: String(f.book).trim(), line: String(f.line).trim(), form: f.form, lemma: f.lemma.trim(), tense: f.tense, voice: f.voice, conj: f.conj, morph: f.morph,
      tag: I.endingTag(f.conj, f.tense, f.morph, f.voice), shape: f.shape, stem: f.stem, unc: f.unc ? 1 : 0, note: f.note.trim(), doc: f.doc, ti: f.ti, at,
      ovl: f.ovl || "", ovlCause: f.ovl && f.ovl !== "none" ? f.ovlCause || "" : "", ovlSyl: f.ovl && f.ovl !== "none" ? f.ovlSyl || "" : "" };
    // The variant fields are kept only once someone has looked.
    if (f.vr) {
      r.vr = f.vr;
      if (f.vr === "yes") {
        if (f.vrSrc) r.vrSrc = f.vrSrc;
        r.vars = (f.vars || []).filter((v) => v.form).map((v) => ({ form: v.form, kind: v.kind || "" }));
      }
    }
    return r;
  }
  function after(undo, msg) {
    learn(); classifyAll(); renderCounts();
    toast(msg, () => { undo(); learn(); classifyAll(); renderReader(); renderCounts(); if (S.pos >= 0) openPos(S.pos, { noFocus: true }); });
    goNext(1);
  }
  function commit() {
    if (!F) return;
    readFields();
    if (!F.form || !/[Ͱ-Ͽἀ-῿]/.test(F.form)) return showErr("Enter the form in Greek or Beta Code.");
    if (!F.lemma.trim()) return showErr("Give the lemma.");
    if (!F.tense || !F.voice) return showErr("Give the tense and voice.");
    if (!F.conj) return showErr("Give the conjugation.");
    if (!F.morph) return showErr("Give the ending.");
    if (F.shape && !/^[HL]+$/.test(F.shape)) return showErr("Metrical shapes use H and L only.");
    if (F.stem && !/^(?:[HL]+|0)$/.test(F.stem)) return showErr("Stem shapes use H and L, or 0 for a stem with no vowel.");
    if (!F.work.trim() || !String(F.line).trim()) return showErr("Give the work and line.");
    if (F.vr === "yes" && !F.vars.some((v) => v.form)) return showErr("Give the other reading, or set Manuscripts and editions back to not checked.");
    if (F.vr === "yes") {
      const i = F.vars.findIndex((v) => v.form && !v.kind);
      if (i >= 0) {
        // Enter was pressed before the reading box was left: offer a guess to confirm.
        F.vars[i].kind = kindOf(F.vars[i].form); F.vars[i].auto = true;
        const sel = body.querySelectorAll(".vr-kind")[i];
        if (sel) { sel.value = F.vars[i].kind; sel.classList.add("auto"); }
        return showErr("Check what reading " + (i + 1) + " is, then save again.");
      }
    }
    const id = F.id || hash([F.work, F.book, F.line, F.form].join("|")), prev = store.inf.get(id) || null;
    put("inf", id, record(F, Date.now()));
    after(() => put("inf", id, prev), "Saved " + F.form);
  }
  function readFields() {
    const v = (id) => { const e = $(id); return e ? e.value : ""; };
    F.lemma = toGreek(v("fLemma")); F.shape = cleanShape(v("fShape")); F.stem = cleanShape(v("fStem"));
    F.work = v("attWork"); F.book = v("attBook"); F.line = v("attLine"); F.note = v("fNote");
    const u = $("fUnc"); F.unc = !!(u && u.checked);
    if ($("fOvl")) { F.ovl = v("fOvl"); F.ovlCause = v("fOvlCause"); }
    if ($("fVar")) {
      F.vr = v("fVar"); F.vrSrc = v("fVarSrc");
      syncVars();
    }
  }
  function markNot() {
    const x = tokenAt(S.pos);
    if (!x || !F || F.typed) return;
    const id = hash(x.t.c.k), why = $("notWhy") ? $("notWhy").value : "";
    put("nin", id, why ? { k: x.t.c.k, form: x.t.form, why, at: Date.now() } : { k: x.t.c.k, form: x.t.form, at: Date.now() });
    after(() => put("nin", id, null), x.t.form + (why ? ", " + label(NOT_WHY, why) + "," : "") + " will not be flagged again");
  }
  function goNext(dir) {
    renderReader();
    const n = findNext(dir);
    if (n < 0) { F = null; S.pos = -1; markCurrent(false); renderDesk(); return; }
    openPos(n, { scroll: true });
  }

  /* ---- events --------------------------------------------------------- */
  $("lines").addEventListener("click", (ev) => {
    const w = ev.target.closest(".w"); if (!w) return;
    const li = +w.dataset.l, ti = +w.dataset.t;
    const p = S.flat.findIndex((f) => f.li === li && f.ti === ti);
    if (p >= 0) openPos(p);
  });
  $("textSel").addEventListener("change", (ev) => {
    if (ev.target.value === "__paste") { $("pastePanel").hidden = false; ev.target.value = S.text.id; $("pTitle").focus(); return; }
    F = null;
    loadText(ev.target.value);
  });
  $("onlyTodo").addEventListener("change", (ev) => { S.onlyTodo = ev.target.checked; renderReader(); markCurrent(true); kit.save(); });
  $("pCancel").addEventListener("click", () => { $("pastePanel").hidden = true; });
  $("pGo").addEventListener("click", () => {
    const title = $("pTitle").value.trim(), work = $("pWork").value.trim(), book = $("pBook").value.trim() || "1";
    const err = (m) => { $("pErr").textContent = m; $("pErr").hidden = !m; };
    if (!work) return err("Give the work name, as it should appear in the citations.");
    const lines = parsePasted($("pText").value, $("pStart").value);
    if (!lines.some(([, s]) => /[Ͱ-Ͽἀ-῿]/.test(s))) return err("Paste some Greek text first.");
    const id = "p" + hash(title + work + book + Date.now()).slice(0, 10);
    put("txt", id, { id, group: "Pasted", title: title || work + " " + book, work, book, lines });
    err(""); $("pastePanel").hidden = true; $("pText").value = "";
    populateTexts(); F = null; loadText(id);
  });
  $("bulk").addEventListener("click", () => {
    const list = [];
    S.lines.forEach((l) => l.toks.forEach((t, ti) => { if (stateOf(l, t, ti) === "known") list.push({ l, t, ti }); }));
    if (!list.length) return;
    if (!bulkArmed) {
      bulkArmed = true;
      $("bulk").textContent = "Click again to log " + list.length;
      clearTimeout(bulkTimer);
      bulkTimer = setTimeout(() => { bulkArmed = false; renderReader(); }, 4000);
      return;
    }
    bulkArmed = false; clearTimeout(bulkTimer);
    const ids = list.map(({ l, t, ti }) => {
      const a = t.c.analyses[0], id = tokenId(l, t, ti);
      const o = overlengthOf(t.form, placeOf(l, t, ti), a);
      const f = { work: S.text.work, book: bookOf(l), line: l.n, form: t.form, lemma: a.lemma, tense: a.tense, voice: a.voice, conj: a.conj, morph: a.morph, shape: a.shape, stem: a.stem, unc: false, note: "", doc: S.text.id, ti,
        ovl: o.status, ovlCause: o.cause, ovlSyl: o.syl };
      put("inf", id, record(f, Date.now()));
      return id;
    });
    learn(); classifyAll(); renderCounts();
    toast("Logged " + plural(ids.length, "infinitive"), () => { ids.forEach((id) => put("inf", id, null)); learn(); classifyAll(); renderReader(); renderCounts(); });
    goNext(1);
  });

  const body = $("deskBody");
  body.addEventListener("input", (ev) => {
    const el = ev.target;
    if (el.id === "fLemma") { lemmaMenu(el); el.classList.remove("auto"); }
    else if (el.classList.contains("vr-form")) formMenu(el);
    else if (el.id === "fShape") { F.shape = cleanShape(el.value); el.classList.remove("auto"); stemFromShape(); }
    else if (el.id === "fStem") { F.autoStem = false; el.classList.remove("auto"); }
  });
  // Put the overlength fields back in step with F, after F changed underneath them.
  function showOverlength() {
    const s = $("fOvl"), c = $("fOvlCause"), box = body.querySelector("[data-ovl]");
    if (!s) return;
    s.value = F.ovl || ""; c.value = F.ovlCause || "";
    s.classList.toggle("auto", !!(F.autoOvl && F.ovl)); c.classList.toggle("auto", !!(F.autoOvl && F.ovlCause));
    box.hidden = !F.ovl || F.ovl === "none";
    $("ovlHelp").textContent = overlengthHelp();
  }
  // The analysis changed: the ending may now take up more syllables.
  const reOverlength = () => { if (F.autoOvl) { autoOverlength(F); showOverlength(); } };
  body.addEventListener("change", (ev) => {
    const el = ev.target;
    if (el.id === "fTense" || el.id === "fConj") {
      F[el.id === "fTense" ? "tense" : "conj"] = el.value;
      el.classList.remove("auto");
      fillEnding(); stemFromShape(); reOverlength();
    } else if (el.id === "fVoice") { F.voice = el.value; el.classList.remove("auto"); fillEnding(); stemFromShape(); reOverlength(); }
    else if (el.id === "fEnd") { F.morph = el.value; el.classList.remove("auto"); stemFromShape(); reOverlength(); }
    else if (el.id === "fOvl") {
      F.ovl = el.value; F.autoOvl = false;
      if (!F.ovl || F.ovl === "none") { F.ovlCause = ""; F.ovlSyl = ""; }
      showOverlength();
    } else if (el.id === "fOvlCause") { F.ovlCause = el.value; F.autoOvl = false; el.classList.remove("auto"); }
    else if (el.id === "fVar") {
      F.vr = el.value;
      body.querySelectorAll("[data-var]").forEach((x) => { x.hidden = F.vr !== "yes"; });
      // One manuscript: another reading is an editor's.
      if (F.vr === "yes" && !F.vrSrc && singleMs(F.doc)) { F.vrSrc = "conjecture"; $("fVarSrc").value = "conjecture"; }
    } else if (el.id === "fVarSrc") F.vrSrc = el.value;
    else if (el.classList.contains("vr-form")) {
      const row = el.closest(".enc-var-row"), kind = row.querySelector(".vr-kind"), v = toGreek(el.value).trim();
      el.value = v;
      // Say what the reading would make of the word, unless someone already has.
      if (!kind.value || kind.classList.contains("auto")) { kind.value = kindOf(v); kind.classList.toggle("auto", !!v); }
      syncVars();
    } else if (el.classList.contains("vr-kind")) { el.classList.remove("auto"); syncVars(); }
  });
  body.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act]"); if (!b || !F) return;
    if (b.dataset.act === "use") { readFields(); fill(F, F.props[+b.dataset.p]); renderDesk(); }
    else if (b.dataset.act === "vr-add") { syncVars(); if (!F.vars.length) F.vars.push({ form: "", kind: "" }); F.vars.push({ form: "", kind: "" }); redrawReadings(F.vars.length - 1); }
    else if (b.dataset.act === "vr-del") { syncVars(); F.vars.splice(+b.dataset.i, 1); redrawReadings(); }
  });
  body.addEventListener("keydown", (ev) => {
    const el = ev.target;
    if (el.tagName !== "INPUT") return;
    const open = !$("menu").hidden;
    if (ev.key === "ArrowDown" && open) { ev.preventDefault(); menuMove(1); return; }
    if (ev.key === "ArrowUp" && open) { ev.preventDefault(); menuMove(-1); return; }
    if (ev.key === "Escape" && open) { closeMenu(); return; }
    if (ev.key === "Enter") {
      ev.preventDefault();
      if (open && Menu.idx >= 0) { pickMenu(Menu.idx); return; }
      closeMenu();
      if (el.id === "hw") { commitTyped(el); return; }
      commit();
    }
  });
  function commitTyped(el) {
    const v = toGreek(el.value).trim();
    if (v && (!F || v !== F.form)) { F = typedForm(v); renderDesk({ focusPrimary: true }); }
  }
  // A reading box offers its drop-down as soon as it is entered.
  body.addEventListener("focusin", (ev) => { if (ev.target.classList && ev.target.classList.contains("vr-form")) formMenu(ev.target); });
  body.addEventListener("focusout", (ev) => {
    if (ev.target.id === "fLemma") { setTimeout(closeMenu, 120); ev.target.value = toGreek(ev.target.value); }
    if (ev.target.classList.contains("vr-form")) setTimeout(closeMenu, 120);
    if (ev.target.id === "hw") commitTyped(ev.target);
  });
  // One drop-down for the lemma box and the reading boxes. items: [{ value, html }];
  // pick(item) puts the choice in the box.
  const Menu = { input: null, items: [], idx: -1, pick: null };
  function showMenu(input, items, pick) {
    Menu.input = input; Menu.idx = -1; Menu.items = items; Menu.pick = pick;
    const el = $("menu");
    if (!items.length) { el.hidden = true; return; }
    el.innerHTML = items.map((it, i) => '<div class="combo-item" data-i="' + i + '">' + it.html + "</div>").join("");
    const r = input.getBoundingClientRect();
    el.hidden = false;
    el.style.left = r.left + "px"; el.style.width = Math.max(r.width, 280) + "px"; el.style.top = r.bottom + 2 + "px";
  }
  function lemmaMenu(input) {
    const k = strip(toGreek(input.value));
    const items = (k ? ix.verbs.filter((v) => v.key.startsWith(k)).slice(0, 9) : []).map((v) => ({ value: v.lemma, html: '<span class="combo-form">' + esc(v.lemma) + "</span>" }));
    showMenu(input, items, (it) => { input.value = it.value; });
  }
  function closeMenu() { $("menu").hidden = true; Menu.items = []; Menu.idx = -1; Menu.pick = null; }
  function menuMove(d) {
    const n = Menu.items.length; if (!n) return;
    Menu.idx = (Menu.idx + d + n) % n;
    [...$("menu").children].forEach((c, i) => { c.classList.toggle("on", i === Menu.idx); });
  }
  function pickMenu(i) { const it = Menu.items[i], pick = Menu.pick; closeMenu(); if (it && pick) pick(it); }
  $("menu").addEventListener("mousedown", (ev) => { ev.preventDefault(); const d = ev.target.closest("[data-i]"); if (d) pickMenu(+d.dataset.i); });
  $("deskFoot").addEventListener("click", (ev) => {
    if (ev.target.id === "primary") commit();
    else if (ev.target.id === "notBtn") markNot();
    else if (ev.target.id === "skipBtn") goNext(1);
  });
  document.addEventListener("keydown", (ev) => {
    if (!panelOpen("panelEncode") || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const tag = ev.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (ev.key === "Enter" && ev.target.id !== "primary" && tag !== "BUTTON" && tag !== "A") { ev.preventDefault(); commit(); return; }
    const k = ev.key.toLowerCase();
    if (k === "x") { ev.preventDefault(); markNot(); }
    else if (k === "n") { ev.preventDefault(); goNext(1); }
    else if (k === "b") { ev.preventDefault(); goNext(-1); }
    else if (k === "e" && S.flat[S.pos]) { ev.preventDefault(); fixes.edit(S.flat[S.pos].li); }
    else if (/^[1-6]$/.test(ev.key) && F && F.props[+ev.key - 1]) { ev.preventDefault(); readFields(); fill(F, F.props[+ev.key - 1]); renderDesk({ focusPrimary: true }); }
  });
  function panelOpen(id) { return !$(id).querySelector(".panel-body").hidden; }
  function refreshPanel(id) {
    if (!D || !panelOpen(id)) return;
    if (id === "panelEncode") { renderReader(); markCurrent(true); }
    if (id === "panelEntries") renderEntries();
    if (id === "panelExport") renderExport();
  }
  document.querySelectorAll(".panel").forEach((panel) => {
    panel.querySelector(".panel-head").addEventListener("click", () => setTimeout(() => refreshPanel(panel.id), 0));
  });
  function renderCounts() { $("nEntries").textContent = store.inf.size ? " (" + store.inf.size + ")" : ""; }

  /* ---- encoded infinitives panel --------------------------------------- */
  let filterDoc = "", confirmDel = null;
  // Overlength and variant readings, in words, for the table.
  function extrasOf(r) {
    const out = [];
    if (r.ovl && r.ovl !== "none") out.push(String(label(OVL, r.ovl)).split(":")[0] + (r.ovlCause ? " (" + label(OVL_CAUSE, r.ovlCause) + ")" : ""));
    if (r.vr === "none") out.push("no other reading");
    else if (r.vr === "yes") {
      const rd = varsOf(r).map((v) => v.form + (v.kind ? ", " + label(VAR_KIND, v.kind) : "")).join("; ");
      out.push("other reading" + (r.vrSrc ? " in " + label(VAR_SRC, r.vrSrc) : "") + (rd ? ": " + rd : ""));
    }
    return out;
  }
  function sorted() {
    return [...store.inf.entries()].filter(([, r]) => !filterDoc || r.doc === filterDoc)
      .sort((a, b) => (String(a[1].work || "") + String(a[1].book || "")).localeCompare(String(b[1].work || "") + String(b[1].book || "")) || (parseInt(a[1].line, 10) - parseInt(b[1].line, 10)));
  }
  function renderEntries() {
    const list = sorted(), docs = [...new Set([...store.inf.values()].map((r) => r.doc))];
    const titleOf = (d) => { const t = allTexts().find((x) => x.id === d); return t ? (t.group === "Homeric Hymns" ? "Hymn " : "") + t.title : "Typed by hand"; };
    const rows = list.slice(0, 400).map(([id, r]) => '<tr><td class="enc-greek">' + esc(r.form) + '</td><td class="enc-greek">' + esc(r.lemma) + "</td><td>" + esc(label(TENSES, r.tense)) + " " + esc(label(VOICES, r.voice)) +
      '</td><td>' + esc(label(CONJ, r.conj)) + '</td><td><span class="pdg-form">' + esc(r.tag) + "</span></td><td>" + esc(r.shape) + "</td><td>" + esc(r.stem) + "</td><td>" + esc(r.work) + " " + esc(r.book) + "." + esc(r.line) + "</td><td>" +
      (r.unc ? '<span class="cmp-warn">Uncertain</span> ' : "") + esc([r.note || ""].concat(extrasOf(r)).filter(Boolean).join(" · ")) + '</td><td style="white-space:nowrap"><button class="fig-dl" data-edit="' + esc(id) + '">Edit</button> <button class="fig-dl" data-del="' + esc(id) + '">' + (confirmDel === id ? "Remove it?" : "Remove") + "</button></td></tr>").join("");
    const nots = [...store.nin.entries()].sort((a, b) => String(a[1].k || "").localeCompare(String(b[1].k || ""), "el"));
    $("entriesIn").innerHTML =
      '<div class="card"><h2>1. Encoded infinitives</h2><div class="field" style="max-width:340px"><label for="infFilter"><strong>Text</strong></label><select id="infFilter"><option value="">All texts (' + store.inf.size + ")</option>" +
      docs.map((d) => '<option value="' + esc(d) + '"' + (d === filterDoc ? " selected" : "") + ">" + esc(titleOf(d)) + "</option>").join("") + "</select></div>" +
      (rows ? '<div class="table-wrap enc-table"><table class="paradigm-table"><thead><tr><th>Form</th><th>Lemma</th><th>Tense and voice</th><th>Conjugation</th><th>Ending</th><th>Shape</th><th>Stem</th><th>Citation</th><th>Notes</th><th></th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
        (list.length > 400 ? '<p class="help">Showing the first 400 of ' + list.length + ". Choose a text to see the rest.</p>" : "")
        : '<p class="help">Saved infinitives will appear here.</p>') + "</div>" +
      '<div class="card"><h2>2. Marked as not infinitives</h2>' +
      (nots.length ? '<p class="help">Click a word to start flagging it again.</p><div class="enc-chips">' + nots.map(([id, n]) => '<button type="button" class="fig-dl enc-greek" data-unnot="' + esc(id) + '"' + (n.why ? ' title="' + esc(label(NOT_WHY, n.why)) + '"' : "") + ">" + esc(n.form) + (n.why ? ' <span class="help">' + esc(label(NOT_WHY, n.why)) + "</span>" : "") + "</button>").join("") + "</div>" : '<p class="help">None yet.</p>') + "</div>";
    $("infFilter").onchange = (ev) => { filterDoc = ev.target.value; renderEntries(); };
  }
  $("entriesIn").addEventListener("click", (ev) => {
    const t = ev.target;
    if (t.dataset.edit) {
      S.pos = -1;
      F = fromRecord(store.inf.get(t.dataset.edit), null, t.dataset.edit);
      F.typed = false;
      if (!panelOpen("panelEncode")) document.querySelector("#panelEncode .panel-head").click();
      markCurrent(false); renderDesk();
      $("deskBody").scrollIntoView({ block: "nearest" });
    } else if (t.dataset.del) {
      if (confirmDel !== t.dataset.del) { confirmDel = t.dataset.del; renderEntries(); return; }
      confirmDel = null;
      const id = t.dataset.del, r = store.inf.get(id);
      put("inf", id, null);
      learn(); classifyAll(); renderCounts(); renderEntries();
      toast("Removed " + r.form, () => { put("inf", id, r); learn(); classifyAll(); renderCounts(); renderEntries(); });
    } else if (t.dataset.unnot) { put("nin", t.dataset.unnot, null); renderEntries(); }
  });

  /* ---- export panel ---------------------------------------------------- */
  function rowsForExport() {
    return [...store.inf.values()].sort((a, b) => String(a.work || "").localeCompare(String(b.work || "")) || (parseInt(a.book, 10) - parseInt(b.book, 10)) || (parseInt(a.line, 10) - parseInt(b.line, 10)))
      .map((r) => [r.work, r.book, r.line, r.form, r.lemma, r.tense, r.voice, r.conj, r.morph, r.shape, r.stem, r.unc ? "1" : "0", r.note || "",
        r.ovl || "", r.ovlCause || "", r.ovlSyl || "", r.vr || "", r.vrSrc || "", varsOf(r).map((v) => v.form).join("|"), varsOf(r).map((v) => v.kind).join("|")]);
  }
  function renderExport() {
    const rows = rowsForExport();
    $("exportIn").innerHTML =
      '<div class="panel-info"><p class="help" style="margin:0">' + (SHEET_URL ? "Every decision goes to the team sheet as you make it, so nothing here needs sending." : "Your work is kept in this browser only. Save a backup at the end of each session and send it to the MoPSoS team.") + " The columns use the same names and codes as <code>morphology.csv</code>; the overlength and variant columns at the end are this page's own.</p></div>" +
      '<div class="card"><h2>1. Backup</h2><p class="help" style="margin-top:-.35rem;">A backup file holds every infinitive, note, pasted text and correction to a text. Restoring one adds it to what is here.</p>' +
      '<div class="btn-row"><button class="btn" id="backupBtn">Save backup</button><button class="btn btn-warn" id="restoreBtn">Restore a backup</button></div></div>' +
      '<div class="card"><h2>2. infinitives_encoded.csv</h2><p class="help" style="margin-top:-.35rem;">One row per occurrence. ' + plural(rows.length, "row") + ".</p>" +
      (rows.length ? '<pre class="status enc-pre" id="preRows" tabindex="0">' + esc(csv(rows)) + "</pre>" : "") +
      '<div class="btn-row"><button class="btn" id="copyRows"' + (rows.length ? "" : " disabled") + '>Copy rows</button><button class="btn" id="saveRows"' + (rows.length ? "" : " disabled") + ">Save file with header</button></div></div>" +
      '<p class="fig-caption">Corpus infinitives from ' + esc(D.built) + ". Hymns and Hesiod: Evelyn-White's 1914 Loeb text and translation via the Perseus Digital Library (CC BY-SA).</p>";
  }
  function backupData() {
    const o = { format: "mopsos-infinitives-backup", version: 1 };
    ["inf", "nin", "txt"].forEach((k) => { o[k] = [...store[k].entries()]; });
    return JSON.stringify(o);
  }
  $("exportIn").addEventListener("click", (ev) => {
    const id = ev.target.id;
    if (id === "copyRows") copy(csv(rowsForExport()), $("preRows"));
    else if (id === "saveRows") saveFile("infinitives_encoded.csv", csv([COLUMNS].concat(rowsForExport())) + "\n");
    else if (id === "backupBtn") { saveFile("mopsos-infinitives-backup-" + new Date().toISOString().slice(0, 10) + ".json", backupData()); kit.markBackedUp(); }
    else if (id === "restoreBtn") $("restoreFile").click();
  });
  $("restoreFile").addEventListener("change", async (ev) => {
    const file = ev.target.files[0]; ev.target.value = "";
    if (!file) return;
    try {
      const o = JSON.parse(await file.text());
      if (o.format !== "mopsos-infinitives-backup") throw new Error("format");
      let n = 0;
      ["inf", "nin", "txt"].forEach((k) => (o[k] || []).forEach(([id, v]) => { put(k, id, v); n++; }));
      learn(); populateTexts(); refreshText(); renderExport();
      toast("Restored " + plural(n, "item"));
    } catch (e) { toast("That file is not a backup from this page."); }
  });

  /* ---- boot ----------------------------------------------------------- */
  function boot() {
    const saved = kit.load();
    S.onlyTodo = !!saved.onlyTodo;
    $("onlyTodo").checked = S.onlyTodo;
    learn();
    populateTexts();
    renderCounts();
    loadText(saved.textId || "hh2", saved.pos);
    kit.start();
    $("encLoad").hidden = true;
  }
  const load = (name) => fetch("assets/data/encoder/" + name + ".json").then((r) => {
    if (!r.ok) throw new Error(name);
    return r.json();
  });
  Promise.all([load("lexicon"), load("infinitives"), load("texts"), loadTranslations()]).then(([lex, inf, txt, eng]) => {
    translations.set(eng);
    D = inf;
    TEXTS = txt.texts;
    ix = I.buildIndex(lex, inf);
    boot();
  }).catch(() => {
    $("encLoad").outerHTML = '<p class="cmp-warn">The texts and corpus data did not load. Check your connection and reload the page.</p>';
  });
})();
