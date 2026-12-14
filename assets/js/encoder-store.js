/* ============================================================================
 *  ENCODER KIT: helpers shared by the compound, infinitive, and verse encoders.
 *  Encoder pages and their shared store are temporarily paused.
 * ========================================================================== */
window.EncoderKit = (function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const plural = (n, one, many) => n + " " + (n === 1 ? one : (many || one + "s"));

  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }
  function toGreek(v) {
    const s = String(v == null ? "" : v);
    if (!s || /[Ͱ-Ͽἀ-῿]/.test(s) || !/[a-z*]/i.test(s) || !window.BetaCode) return s;
    try { return window.BetaCode.betaCodeToGreek(s).normalize("NFC"); } catch (e) { return s; }
  }

  let toastTimer = null;
  function toast(msg, undo) {
    const el = $("toast");
    el.innerHTML = "<span>" + esc(msg) + "</span>" + (undo ? '<button type="button" id="undoBtn">Undo</button>' : "");
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 7000 : 3200);
    if (undo) $("undoBtn").onclick = () => { el.hidden = true; undo(); };
  }
  function saveFile(filename, data) {
    const url = URL.createObjectURL(new Blob([data], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast("Saved " + filename);
  }
  async function copy(text, el) {
    try { await navigator.clipboard.writeText(text); toast("Copied"); }
    catch (e) {
      if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      toast("Press Ctrl+C to copy the selected rows.");
    }
  }
  /* Translation rows for the reader. A passage covers the Greek lines from its own
   * start up to the next passage's start. Some editions print lines out of numerical
   * order, so each row goes by where the passage's last line sits on the page rather
   * than by its number. Open rows stay open when the reader is rebuilt. */
  function createTranslations(box) {
    const open = new Set();
    let texts = {}, plan = null;
    const at = (list, n) => {
      let hit = -1;
      for (let i = 0; i < list.length && list[i][0] <= n; i++) hit = i;
      return hit;
    };
    function planFor(textId, lines) {
      if (plan && plan.lines === lines) return plan;
      const list = texts[textId] || [], of = [], span = new Map();
      lines.forEach((l, i) => {
        const n = parseInt(l.n, 10), p = at(list, n);
        of[i] = p;
        if (p < 0) return;
        const e = span.get(p) || { last: i, lo: n, hi: n };
        e.last = i; e.lo = Math.min(e.lo, n); e.hi = Math.max(e.hi, n);
        span.set(p, e);
      });
      plan = { lines, list, of, span, seen: new Set() };
      return plan;
    }
    box.addEventListener("click", (ev) => {
      const b = ev.target.closest(".enc-tr-btn");
      if (!b) return;
      const row = b.parentNode, p = row.querySelector(".enc-tr-text"), opening = p.hidden;
      p.hidden = !opening;
      b.setAttribute("aria-expanded", String(opening));
      b.firstChild.textContent = opening ? "Hide translation" : "Show translation";
      if (opening) open.add(row.dataset.tr); else open.delete(row.dataset.tr);
    });
    return {
      set(o) { texts = (o && o.texts) || {}; plan = null; },
      // The row to place after line li, if that line ends a passage. onScreen says
      // whether the line is showing, so a filtered-out passage gets no row.
      after(textId, lines, li, onScreen) {
        const p = planFor(textId, lines);
        if (li === 0) p.seen.clear();
        const here = p.of[li];
        if (here === undefined || here < 0) return "";
        if (onScreen) p.seen.add(here);
        const s = p.span.get(here);
        if (s.last !== li || !p.seen.has(here)) return "";
        const key = textId + "|" + here, isOpen = open.has(key);
        const range = s.hi > s.lo ? "lines " + s.lo + "–" + s.hi : "line " + s.lo;
        return '<div class="enc-tr" data-tr="' + esc(key) + '"><button type="button" class="enc-tr-btn" aria-expanded="' + isOpen + '">' +
          (isOpen ? "Hide translation" : "Show translation") + '<span class="enc-tr-range"> · ' + range + "</span></button>" +
          '<p class="enc-tr-text"' + (isOpen ? "" : " hidden") + ">" + esc(p.list[here][1]) + "</p></div>";
      },
    };
  }
  const loadTranslations = () => fetch("assets/data/encoder/translations.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);

  /* Corrections to the reading text. Each corrected line is its own record in the
   * "txt" kind, marked by `fix`, so two people correcting different lines never
   * overwrite each other and the sheet needs no new tab. A line whose third item
   * is set was read with doubt and is flagged until someone saves it; a record
   * that repeats the original text says the reading was checked and is right.
   * cfg: rows (the txt records), put(id, value), box (the reader), text(),
   * lines() (what the reader shows), redraw(), changed(index of the line) -> a
   * note for the toast. */
  function createLineFixes(cfg) {
    const txt = cfg.rows, box = cfg.box;
    let open = null;
    // A line of a text made of fragments is known by its fragment and its number.
    const keyOf = (line) => (line[3] ? line[3] + "|" : "") + line[0];
    const idOf = (textId, line) => "fix" + hash(textId + "|" + keyOf(line));
    const textOf = (f) => (f && f.lines && f.lines[0] ? f.lines[0][1] : null);
    const pasted = () => [...txt.values()].filter((v) => !v.fix);
    function lines(t) {
      return t.lines.map((line, i) => {
        const [n, s, doubt, book] = line, f = txt.get(idOf(t.id, line)), now = textOf(f);
        return { n, s: now == null ? s : now, orig: s, fixed: now != null && now !== s, flag: !!doubt && now == null,
          book: book || null, head: !!book && (i === 0 || t.lines[i - 1][3] !== book) };
      });
    }
    const no = (l) => '<span class="enc-no"' + (l.fixed ? ' title="Corrected on this page. Original: ' + esc(l.orig) + '"' : "") + ">" + esc(l.n) + "</span>";
    // The line buttons stay out of the tab order, or a text would put a thousand
    // stops before the form; the E key opens the line of the word in hand.
    function row(l, li, words) {
      return (l.head ? '<div class="enc-frag">Fragment ' + esc(l.book) + "</div>" : "") + '<div class="enc-ln has-tools' + (l.fixed ? " fixed" : "") + (l.flag ? " flagged" : "") + '" data-li="' + li + '">' + no(l) + '<span class="enc-tx">' + words + "</span>" +
        '<span class="enc-tools">' + (l.flag ? '<button type="button" class="enc-flag" tabindex="-1" data-fix="open" data-li="' + li + '" title="The page was unsure of this reading. Open the line to correct or confirm it.">Check reading</button>' : "") +
        '<button type="button" class="enc-edit-btn" tabindex="-1" data-fix="open" data-li="' + li + '" aria-label="Correct the text of line ' + esc(l.n) + '">Edit</button></span></div>';
    }
    function show(li, value) {
      const l = cfg.lines()[li], el = box.querySelector('.enc-ln[data-li="' + li + '"]');
      if (!l || !el) { open = null; return; }
      open = { li, n: l.n, value: value == null ? l.s : value };
      el.classList.add("editing");
      el.innerHTML = no(l) + '<span class="enc-edit"><input type="text" class="enc-greek" value="' + esc(open.value) + '" aria-label="Text of line ' + esc(l.n) + '" autocomplete="off" spellcheck="false">' +
        '<span class="enc-edit-row"><button type="button" class="fig-dl" data-fix="save">Save</button><button type="button" class="fig-dl" data-fix="cancel">Cancel</button>' +
        (l.fixed ? '<button type="button" class="fig-dl" data-fix="restore">Restore original</button>' : "") +
        '<span class="help">' + (l.flag ? "The page was unsure of this reading. Correct it, or save it as it stands to confirm it." : "Greek or Beta Code. Enter saves, Esc cancels.") + "</span></span></span>";
      const input = el.querySelector("input");
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    function close() { if (!open) return; open = null; cfg.redraw(); }
    function save(restore) {
      const t = cfg.text(), l = open && cfg.lines()[open.li], input = box.querySelector(".enc-edit input");
      if (!l || l.n !== open.n || !input) return close();
      const value = restore ? l.orig : toGreek(input.value).normalize("NFC").replace(/\s+/g, " ").trim();
      if (!value) { input.focus(); return; }
      if (!restore && value === l.s && !l.flag) return close();
      const li = open.li, id = idOf(t.id, t.lines[li]), before = txt.get(id) || null, doubt = !!t.lines[li][2];
      const where = (l.book ? "fr. " + l.book + ", " : "") + "line " + l.n;
      const name = (t.group === "Homeric Hymns" ? "Hymn " : "") + t.title + ", " + where;
      const after = restore || (value === l.orig && !doubt) ? null
        : { id, fix: t.id, n: l.n, title: name + ": " + value, work: t.work, book: l.book || t.book, lines: [[l.n, value]], was: l.orig, at: Date.now() };
      const said = restore ? "restored" : value === l.s ? "confirmed" : "corrected";
      open = null;
      cfg.put(id, after);
      const note = cfg.changed(li) || "";
      toast(where[0].toUpperCase() + where.slice(1) + " " + said + "." + (note ? " " + note : ""), () => { cfg.put(id, before); cfg.changed(li); });
    }
    box.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-fix]");
      if (!b) return;
      const act = b.dataset.fix;
      if (act === "open") { const li = +b.dataset.li; close(); show(li); }
      else if (act === "cancel") close();
      else save(act === "restore");
    });
    // Keys typed in the editor are its own: the page's shortcuts stay out of it.
    box.addEventListener("keydown", (ev) => {
      if (!ev.target.closest(".enc-edit")) return;
      ev.stopPropagation();
      if (ev.target.tagName !== "INPUT") return;
      if (ev.key === "Enter") { ev.preventDefault(); save(false); }
      else if (ev.key === "Escape") close();
    });
    box.addEventListener("input", (ev) => { if (open && ev.target.closest(".enc-edit")) open.value = ev.target.value; });
    return {
      pasted, lines, row,
      // After the reader is rebuilt, put back an editor that was open.
      reopen() { if (open) show(open.li, open.value); },
      edit(li) { close(); show(li); },
      forget() { open = null; },
    };
  }

  /* A pasted text: one verse per line. A number at the start of a line is its
   * line number, and a ? after it ("12?") marks a reading to check. A line such
   * as "fr. 33a" starts a new fragment, which its lines are then cited by. */
  function parsePasted(text, start) {
    let n = parseInt(start, 10), book = null;
    if (!isFinite(n)) n = 1;
    const lines = [];
    String(text).split(/\r?\n/).forEach((raw) => {
      const s = raw.trim();
      if (!s) return;
      const h = s.match(/^fr(?:ag)?(?:\.|ment)?\s*([0-9][0-9a-z*.-]*)$/i);
      if (h) { book = h[1]; n = 1; return; }
      const m = s.match(/^(\d+[a-z]?)(\?)?[.:)\s]+(.*)$/);
      const row = m ? [m[1], m[3]] : [String(n), s];
      n = (m ? parseInt(m[1], 10) : n) + 1;
      if ((m && m[2]) || book != null) row.push(m && m[2] ? 1 : 0);
      if (book != null) row.push(book);
      lines.push(row);
    });
    return lines;
  }

  const csvCell = (v) => { const s = String(v == null ? "" : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\n");

  // Fail closed if a cached encoder page loads this newer asset. Do not read
  // its saved records, register any sync handlers, or contact a spreadsheet.
  function createStore() {
    throw new Error("The MoPSoS encoders are temporarily paused.");
  }

  return { $, esc, plural, hash, toGreek, toast, saveFile, copy, csv, createStore, createTranslations, createLineFixes, parsePasted, loadTranslations };
})();
