/* ============================================================================
 *  ENCODER KIT: what the compound, infinitive and verse encoder pages share. The
 *  site is static, so a decision is first kept in this browser and then sent to the
 *  team's Google Sheet (scripts/encoder_sheet.gs), whose web app address is in the
 *  page's data-sheet-url. The sheet answers only to a request that carries a
 *  person's access key. The outbox holds what the sheet has not confirmed; it survives
 *  a reload, so a dropped connection loses nothing. Sending is safe to repeat,
 *  because the sheet replaces a record by its id.
 * ========================================================================== */
window.EncoderKit = (function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const plural = (n, one, many) => n + " " + (n === 1 ? one : (many || one + "s"));

  /* Two signs the team uses for what a keyboard cannot show: letters between two _
   * are underlined in the edition, and a line that starts with $ stands under an
   * open curly brace, one brace for a run of such lines. The engines skip both
   * signs; these two functions draw them. */
  const BRACED = /^\s*\$/;
  // The brace piece of a line, from the lines on either side (null for a line of
  // another fragment or none).
  function brace(prev, text, next) {
    if (!BRACED.test(text || "")) return "";
    const up = prev != null && BRACED.test(prev), down = next != null && BRACED.test(next);
    return up && down ? "⎪" : up ? "⎩" : down ? "⎧" : "{";
  }
  // The line as HTML. words: [{s, e, open, close, html}] by position in the text,
  // where open and close are the markup put around the word and html, if given,
  // is shown in place of the word.
  function marked(text, words, piece) {
    text = String(text == null ? "" : text);
    const lead = BRACED.exec(text), from = lead ? lead[0].length : 0;
    const pairs = (text.slice(from).match(/_/g) || []).length % 2 === 0;
    let u = false, at = from, html = lead ? '<span class="enc-brace" title="Under a curly brace in the edition">' + (piece || "{") + "</span>" : "";
    const part = (a, b) => {
      let out = "", run = "";
      const flush = () => { if (run) out += u ? "<u>" + esc(run) + "</u>" : esc(run); run = ""; };
      for (const ch of text.slice(a, b)) { if (ch === "_" && pairs) { flush(); u = !u; } else run += ch; }
      flush();
      return out;
    };
    (words || []).forEach((w) => {
      if (w.e <= at) return;
      const s = Math.max(at, w.s), before = part(at, s), inner = part(s, w.e);
      html += before + (w.open || "") + (w.html != null ? w.html : inner) + (w.close || "");
      at = w.e;
    });
    return html + part(at, text.length);
  }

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
      const list = (Object.prototype.hasOwnProperty.call(texts, textId) && texts[textId]) || [], of = [], span = new Map();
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

  /* What may enter the store, wherever it comes from (the sheet, this browser's
   * storage, a backup file): an id the pages could have made, and a plain object.
   * The sheet script applies the same test (scripts/encoder_sheet.gs). */
  const KEY_AT = "mopsos-sheet-key";
  const ID_OK = /^[A-Za-z0-9 _.:|,+*=-]{1,64}$/;
  const isRecord = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  // No field, at any depth, may be named after something every object already has:
  // such a record would break the page wherever the field is read as text.
  const RESERVED = ["__proto__", "constructor", "prototype", "toString", "valueOf"];
  const tame = (v, depth) => v == null || typeof v !== "object" || (depth < 12 && Object.keys(v).every((k) => !RESERVED.includes(k) && tame(v[k], depth + 1)));
  const goodValue = (v) => isRecord(v) && tame(v, 0);
  const idOk = (id) => typeof id === "string" && ID_OK.test(id);
  const goodEntry = (e) => Array.isArray(e) && idOk(e[0]) && goodValue(e[1]);
  const list = (v) => (Array.isArray(v) ? v : []);

  /* cfg: key (browser storage), kinds (record types this page keeps), url (sheet
   * web app, or ""), ui() (page state to remember), onRemote(kinds) (records
   * arrived from the sheet).
   * The sheet answers only to a request that carries an access key. Each person
   * types theirs once; it is kept in this browser, apart from the records, and is
   * never part of a backup file. Until the sheet has accepted a key the page stays
   * closed behind a panel that asks for one, so nobody codes without seeing what
   * is already in the sheet. A key is kept only once the sheet has accepted it, so
   * a browser that holds one opens at once, also when the connection is down. */
  function createStore(cfg) {
    const url = cfg.url || "", rows = {};
    cfg.kinds.forEach((k) => { rows[k] = new Map(); });
    let accessKey = "";
    try { accessKey = localStorage.getItem(KEY_AT) || ""; } catch (e) { /* no storage: ask on each visit */ }
    let outbox = {}, sheetState = !url ? "off" : accessKey ? "connecting" : "locked", keyRefused = false;
    // keyKept: the sheet has accepted this key, now or on an earlier visit.
    let keyKept = !!accessKey, changingKey = false, gate = null;
    let sendTimer = null, sending = false, retryDelay = 5000, lastPull = 0, sheetJoined = false;
    let unbacked = 0, storageOk = true, saveTimer = null;

    function saveNow() {
      clearTimeout(saveTimer);
      try {
        const o = { unbacked, outbox, sheetJoined, ...cfg.ui() };
        cfg.kinds.forEach((k) => { o[k] = [...rows[k].entries()]; });
        localStorage.setItem(cfg.key, JSON.stringify(o));
        storageOk = true;
      } catch (e) { storageOk = false; }
      refresh();
    }
    function save() {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveNow, 200);
    }
    function load() {
      try {
        const raw = localStorage.getItem(cfg.key);
        if (!raw) return {};
        const o = JSON.parse(raw);
        if (!isRecord(o)) return {};
        cfg.kinds.forEach((k) => { list(o[k]).filter(goodEntry).forEach(([id, v]) => rows[k].set(id, v)); });
        unbacked = Number(o.unbacked) || 0;
        outbox = {};
        if (isRecord(o.outbox)) Object.values(o.outbox).forEach((c) => {
          if (c && cfg.kinds.includes(c.kind) && idOk(c.id) && (c.value === null || goodValue(c.value))) outbox[c.kind + "|" + c.id] = { kind: c.kind, id: c.id, value: c.value };
        });
        sheetJoined = !!o.sheetJoined;
        return o;
      } catch (e) { return {}; }
    }
    function put(kind, id, value) {
      if (!cfg.kinds.includes(kind) || !idOk(id) || !(value == null || goodValue(value))) return;
      if (value == null) rows[kind].delete(id); else rows[kind].set(id, value);
      unbacked++;
      if (url) { outbox[kind + "|" + id] = { kind, id, value: value == null ? null : value }; queueSend(400); }
      save();
    }
    function refresh() {
      const el = $("sync"), waiting = Object.keys(outbox).length;
      el.className = !storageOk || sheetState === "waiting" || sheetState === "locked" ? "small-muted cmp-warn" : "small-muted";
      if (!storageOk && sheetState !== "saved") el.textContent = "This browser is not keeping your work. Save a backup under Export before you close this page.";
      else if (sheetState === "off") el.textContent = unbacked ? "Saved in this browser · " + plural(unbacked, "change") + " since your last backup" : "Saved in this browser";
      else if (sheetState === "locked") el.textContent = keyRefused ? "The team sheet did not accept that access key." : "Enter your access key to open the page.";
      else if (sheetState === "waiting") el.textContent = "Saved in this browser · " + plural(waiting, "change") + " waiting to reach the team sheet. Keep working; they will send on their own.";
      else if (sheetState === "sending") el.textContent = "Saving to the team sheet…";
      else if (sheetState === "connecting") el.textContent = "Connecting to the team sheet…";
      else el.textContent = "Saved to the team sheet";
      showGate();
    }
    function setSheet(state) { sheetState = state; refresh(); }
    const open = () => !!url && !!accessKey && sheetState !== "locked";

    // One request to the sheet. Always a POST, so the key travels in the body;
    // text/plain keeps it a simple request, which Apps Script can answer.
    async function call(payload) {
      const sent = accessKey;
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(Object.assign({ key: sent }, payload)) });
      const o = await r.json();
      if (isRecord(o) && o.error === "unauthorized") {
        // A key the sheet turns down is not kept, unless a newer one was typed meanwhile.
        if (accessKey === sent) {
          accessKey = "";
          try { localStorage.removeItem(KEY_AT); } catch (e) { /* nothing was kept */ }
          keyKept = false;
          keyRefused = true;
          setSheet("locked");
        }
        throw new Error("unauthorized");
      }
      return isRecord(o) ? o : {};
    }
    function useKey(value) {
      accessKey = value;
      keyKept = false;
      changingKey = false;
      keyRefused = false;
      retryDelay = 5000;
      setSheet("connecting");
      pull();
      queueSend(300);
    }
    // The sheet answered a request made with this key: keep it for later visits.
    function keyAccepted() {
      if (keyKept) return;
      keyKept = true;
      try { localStorage.setItem(KEY_AT, accessKey); } catch (e) { /* kept for this visit only */ }
    }
    const closed = () => !!url && (changingKey || !(accessKey && keyKept));

    /* The panel that asks for the key. It lies over the page, and the page under it
     * takes no clicks or keys until the sheet has accepted a key. This keeps people
     * from coding unconnected; what protects the sheet is the sheet's own check.
     * Built once, with no markup parsed. */
    function buildGate() {
      const make = (tag, props) => Object.assign(document.createElement(tag), props);
      const input = make("input", { type: "password", className: "enc-key-input", autocomplete: "off", spellcheck: false, placeholder: "Access key" });
      input.setAttribute("aria-label", "Access key for the team sheet");
      const go = make("button", { type: "button", className: "btn", textContent: "Open" });
      const cancel = make("button", { type: "button", className: "fig-dl enc-gate-cancel", textContent: "Cancel" });
      const row = make("div", { className: "enc-gate-row" });
      row.append(input, go, cancel);
      const note = make("p", { className: "cmp-warn enc-gate-note" });
      note.setAttribute("aria-live", "polite");
      const card = make("div", { className: "card enc-gate-card" });
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-label", "Access key");
      card.append(make("h2", { textContent: "Access key" }),
        make("p", { className: "help", textContent: "This page saves to the team sheet, so it opens with your access key. Enter it once; this browser will remember it." }),
        row, note);
      gate = make("div", { className: "enc-gate", hidden: true });
      gate.append(card);
      document.body.append(gate);
      const change = make("button", { type: "button", className: "fig-dl enc-key-btn", textContent: "Access key" });
      $("sync").after(change);
      const submit = () => {
        const value = input.value.trim();
        if (value.length < 16) { note.textContent = "An access key has at least 16 characters."; input.focus(); return; }
        input.value = "";
        useKey(value);
      };
      change.addEventListener("click", () => { changingKey = true; showGate(); });
      cancel.addEventListener("click", () => { changingKey = false; showGate(); });
      go.addEventListener("click", submit);
      input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); submit(); } });
      // While the panel is up, no key pressed outside it reaches the page.
      addEventListener("keydown", (ev) => { if (!gate.hidden && !gate.contains(ev.target)) ev.stopImmediatePropagation(); }, true);
      gate.addEventListener("keydown", (ev) => ev.stopPropagation());
    }
    function showGate() {
      if (!gate) return;
      const shut = closed(), main = document.querySelector("main");
      if (main) main.inert = shut;
      gate.querySelector(".enc-gate-cancel").hidden = !(changingKey && accessKey && keyKept);
      gate.querySelector(".enc-gate-note").textContent = !shut || changingKey ? ""
        : keyRefused ? "The team sheet did not accept that key. Check it and enter it again."
        : sheetState === "connecting" ? "Checking the key…"
        : accessKey ? "The team sheet could not be reached. Check your connection and try again." : "";
      if (gate.hidden === !shut) return;
      gate.hidden = !shut;
      if (shut) gate.querySelector("input").focus();
    }

    function queueSend(ms) {
      if (!open()) return;
      clearTimeout(sendTimer);
      sendTimer = setTimeout(send, ms);
    }
    async function send() {
      if (!open() || sending) return;
      const keys = Object.keys(outbox).slice(0, 250);
      // Nothing to send. While the first answer from the sheet is still awaited,
      // the status is not "saved" yet: the key may be turned down.
      if (!keys.length) { if (sheetState !== "connecting") setSheet("saved"); return; }
      const batch = keys.map((k) => outbox[k]);
      sending = true;
      setSheet("sending");
      try {
        const o = await call({ changes: batch });
        // The sheet drops what it does not accept and still says ok, so a save
        // only counts once every record is accepted.
        if (!o.ok || o.saved !== batch.length) throw new Error(o.error || "not accepted");
        keyAccepted();
        // A record changed again while this was in flight goes out in the next batch.
        keys.forEach((k, i) => { if (outbox[k] === batch[i]) delete outbox[k]; });
        retryDelay = 5000;
        sending = false;
        save();
        if (Object.keys(outbox).length) queueSend(50); else setSheet("saved");
      } catch (e) {
        sending = false;
        if (sheetState === "locked") return;
        setSheet("waiting");
        queueSend(retryDelay);
        retryDelay = Math.min(retryDelay * 2, 120000);
      }
    }
    // Bring in what others have saved. Records with unsent changes here are left alone.
    async function pull() {
      if (!open()) return;
      lastPull = Date.now();
      try {
        const o = await call({ action: "pull" });
        // A sheet script from before access keys answers without a version.
        if (!o.ok || !(o.v >= 2)) throw new Error(o.error || "refused");
        keyAccepted();
        const changed = new Set();
        cfg.kinds.forEach((kind) => list(o[kind]).filter(goodEntry).forEach(([id, v]) => {
          if (outbox[kind + "|" + id] || JSON.stringify(rows[kind].get(id)) === JSON.stringify(v)) return;
          rows[kind].set(id, v);
          changed.add(kind);
        }));
        list(o.deleted).forEach((d) => {
          const kind = list(d)[0], id = String(list(d)[1]);
          if (!cfg.kinds.includes(kind) || outbox[kind + "|" + id] || !rows[kind].delete(id)) return;
          changed.add(kind);
        });
        if (changed.size) { save(); cfg.onRemote(changed); }
        // The first time a browser connects, send anything saved here before the
        // sheet existed. Only once, so a row removed from the sheet stays removed.
        if (!sheetJoined) {
          sheetJoined = true;
          const there = new Set();
          cfg.kinds.forEach((kind) => list(o[kind]).filter(goodEntry).forEach(([id]) => there.add(kind + "|" + id)));
          cfg.kinds.forEach((kind) => rows[kind].forEach((value, id) => {
            const k = kind + "|" + id;
            if (!there.has(k) && !outbox[k]) outbox[k] = { kind, id, value };
          }));
          save();
          queueSend(100);
        }
        if (sheetState === "connecting") setSheet(Object.keys(outbox).length ? "sending" : "saved");
      } catch (e) {
        if (sheetState === "connecting") setSheet("waiting");
      }
    }
    function start() {
      refresh();
      addEventListener("pagehide", saveNow);
      if (!url) return;
      buildGate();
      showGate();
      addEventListener("online", () => queueSend(0));
      addEventListener("pagehide", () => {
        const waiting = Object.values(outbox).slice(0, 250);
        if (open() && waiting.length && navigator.sendBeacon) navigator.sendBeacon(url, new Blob([JSON.stringify({ key: accessKey, changes: waiting })], { type: "text/plain;charset=utf-8" }));
      });
      document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastPull > 60000) pull(); });
      pull();
      queueSend(300);
      setInterval(() => { if (!document.hidden) pull(); }, 120000);
    }
    function markBackedUp() { unbacked = 0; saveNow(); }
    return { rows, url, put, save, saveNow, load, start, refresh, markBackedUp };
  }
  return { $, esc, plural, brace, marked, hash, toGreek, toast, saveFile, copy, csv, createStore, createTranslations, createLineFixes, parsePasted, loadTranslations };
})();
