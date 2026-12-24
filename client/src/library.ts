// ---- The general-purpose library: the apps on the shelf ----
// The dock's second list. Each entry is a REAL working app,
// authored as overlay slots (HTML/CSS/JS) in exactly the shape
// the agent's own windows use — tapping its card puts those
// slots on the canvas and the app runs there, over the feed or
// the blank stage alike.
//
// AGENT-OPERABLE, not just tappable: every app's JS slot
// registers a small control surface on the overlay root —
// `root.__lib = { id, exec(action) }` — and the app answers
// actions through it: the calculator computes an expression,
// the timer sets and starts a countdown, notes takes text, the
// weather refreshes, Media loads a video link or opens a file. The agent
// inside the app works the apps through the library channel on
// its passes (libraryOpenId / libraryAction — see
// server/src/actions/dock.ts):
// the client opens the app if it isn't open, then hands the
// action to the app's exec, which does the work on screen and
// returns the line the user hears. The user tapping the same
// controls and the agent driving them land in the same code.

interface LibrarySlots {
  html: string;
  css: string;
  js: string;
}

export interface LibraryAppDef {
  id: string;
  glyph: string;
  color: string;
  anim: string;
  name: string;
  blurb: string;
  /** What the agent can do with this app, in the agent's own
   *  prompt words (mirrored in the server catalog). */
  agentOps: string;
  slots: LibrarySlots;
}

/** One step of a chain script (see ChainScript): which part of
 *  the foundation does it, and the metadata that step needs.
 *  The steps the foundation knows how to execute, in order:
 *  timer/start (seconds), camera/proof (camera: which lens
 *  snaps the evidence — 'selfie', 'rear', 'current' for
 *  whichever is live, 'off' for no photo), notes/append (text:
 *  the exact line to write down), notify/show (text: the line
 *  spoken when the job lands). */
interface ChainStep {
  app: "timer" | "camera" | "notes" | "notify";
  op: string;
  seconds?: number;
  text?: string;
  camera?: "selfie" | "rear" | "current" | "off";
}

/** The JSON controls layer for chains: a predetermined chain
 *  the agent scripts AHEAD of time — the steps and the metadata
 *  (the purpose, what to write, the proof photo and which
 *  camera takes it) written in JSON before anything runs. The
 *  deterministic foundation then executes exactly what was
 *  scripted: the chain is the same every time, only the
 *  metadata changes. The agent directs, the foundation
 *  delivers. */
export interface ChainScript {
  /** Script format version; a script written without one is
   *  version 1, and normalization stamps it in. */
  version?: 1;
  /** What the job is for, in the user's terms ("the eggs",
   *  "workout set 3") — shown on the timer while it runs and
   *  carried into the note and the proof's storage label. */
  purpose?: string;
  steps: ChainStep[];
}

/** An action the agent (or the client) hands to a library app's
 *  exec surface. Fields are per-app: the calculator reads
 *  `expression`, notes reads `text`, the timer reads `seconds`,
 *  Media reads `url`. */
export interface LibraryAction {
  appId: string;
  op: string;
  expression?: string;
  text?: string;
  seconds?: number;
  url?: string;
  /** Autonomous tab chain delegation: when this app's little
   *  task completes, it minimizes itself and hands its result
   *  to the named app's tab — nobody carries the message. The
   *  first chain is timer -> notes: the countdown finishes,
   *  the Timer tab shrinks into the strip, Notes comes forward
   *  and writes the result down (chainText, in the user's own
   *  words, when they gave words to write). */
  chainTo?: string;
  chainText?: string;
  /** The chain script (see ChainScript): the whole predetermined
   *  chain in JSON, written by the agent before anything runs.
   *  When present it is the direction the foundation executes —
   *  purpose, proof camera, the exact note line, the spoken
   *  done-line. chainTo/chainText remain as the legacy shorthand
   *  the foundation expands into a default script. */
  chain?: ChainScript;
  /** Proof pinning (the chain handoff's evidence step): the
   *  Notes app's appendProof / updateProof ops carry the proof
   *  photo taken the moment the chained timer finished —
   *  proofUrl is the image (a data URL at first, swapped for
   *  its stored-captures URL once the save lands), proofId
   *  ties the pin to that save, proofCaption names it
   *  ("here's the proof — rear camera, 11:58 PM"). */
  proofUrl?: string;
  proofId?: string;
  proofCaption?: string;
  proofStored?: boolean;
}

// Shared shell styling every app repeats in its own CSS slot
// (apps stay mounted and running in background tabs, but a
// background tab's stylesheet is disabled and its #ov-root
// selectors are scoped to its own root, so the shared class
// names never collide in practice): a centered card over the
// stage, sized to fit it, scrollable if it must be.
const LIB_CSS = [
  "#ov-root .lib-wrap{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:14px;box-sizing:border-box}",
  "#ov-root .lib-card{width:100%;max-width:380px;max-height:94%;overflow-y:auto;background:rgba(9,15,10,0.96);border:1px solid #1e2b20;border-radius:18px;padding:16px;box-sizing:border-box;color:#e8f5e9;box-shadow:0 12px 40px rgba(0,0,0,0.55)}",
  "#ov-root .lib-head{display:flex;align-items:center;gap:8px;margin-bottom:10px}",
  "#ov-root .lib-glyph{font-size:26px;line-height:1}",
  "#ov-root .lib-title{font-size:17px;font-weight:800;letter-spacing:0.01em}",
  "#ov-root .lib-sub{margin-left:auto;font-family:monospace;font-size:10px;text-transform:uppercase;letter-spacing:0.08em;color:#8fa896}",
  "#ov-root .lib-status{margin-top:10px;font-size:12px;line-height:1.45;color:#8fa896;min-height:16px}",
  "#ov-root .lib-btn{border:1px solid #1e2b20;background:#131c14;color:#e8f5e9;border-radius:12px;padding:10px 12px;font-size:15px;font-weight:700;cursor:pointer;min-height:44px}",
  "#ov-root .lib-btn:active{transform:scale(0.97)}",
  "#ov-root .lib-btn-acc{background:#3dff73;color:#04140a;border-color:#3dff73}",
].join("\n");

const CALC_HTML = `<div class="lib-wrap"><div class="lib-card" data-lib-app="calculator">
<div class="lib-head"><span class="lib-glyph">🧮</span><span class="lib-title">Calculator</span><span class="lib-sub">Library</span></div>
<div id="calc-expr">&nbsp;</div>
<div id="calc-disp">0</div>
<div class="calc-grid">
<button type="button" class="lib-btn calc-fn" data-k="C" aria-label="Clear">C</button>
<button type="button" class="lib-btn calc-fn" data-k="back" aria-label="Backspace">⌫</button>
<button type="button" class="lib-btn calc-fn" data-k="%" aria-label="Remainder">%</button>
<button type="button" class="lib-btn calc-op" data-k="/" aria-label="Divide">÷</button>
<button type="button" class="lib-btn" data-k="7" aria-label="7">7</button>
<button type="button" class="lib-btn" data-k="8" aria-label="8">8</button>
<button type="button" class="lib-btn" data-k="9" aria-label="9">9</button>
<button type="button" class="lib-btn calc-op" data-k="*" aria-label="Multiply">×</button>
<button type="button" class="lib-btn" data-k="4" aria-label="4">4</button>
<button type="button" class="lib-btn" data-k="5" aria-label="5">5</button>
<button type="button" class="lib-btn" data-k="6" aria-label="6">6</button>
<button type="button" class="lib-btn calc-op" data-k="-" aria-label="Subtract">−</button>
<button type="button" class="lib-btn" data-k="1" aria-label="1">1</button>
<button type="button" class="lib-btn" data-k="2" aria-label="2">2</button>
<button type="button" class="lib-btn" data-k="3" aria-label="3">3</button>
<button type="button" class="lib-btn calc-op" data-k="+" aria-label="Add">+</button>
<button type="button" class="lib-btn" data-k="neg" aria-label="Plus or minus">±</button>
<button type="button" class="lib-btn" data-k="0" aria-label="0">0</button>
<button type="button" class="lib-btn" data-k="." aria-label="Decimal point">.</button>
<button type="button" class="lib-btn calc-eq" data-k="=" aria-label="Equals">=</button>
</div>
<p class="lib-status">Tap the keys — or just ask me: “calculate 12 × 8”.</p>
</div></div>`;

const CALC_CSS =
  LIB_CSS +
  "\n" +
  [
    "#ov-root #calc-expr{text-align:right;font-family:monospace;font-size:13px;color:#8fa896;min-height:18px;padding:0 4px}",
    "#ov-root #calc-disp{text-align:right;font-size:42px;font-weight:800;line-height:1.15;padding:2px 4px 10px;word-break:break-all}",
    "#ov-root .calc-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}",
    "#ov-root .calc-grid .lib-btn{font-size:19px;padding:12px 0}",
    "#ov-root .calc-op{color:#3dff73}",
    "#ov-root .calc-fn{color:#ffb02e}",
    "#ov-root .calc-eq{background:#3dff73;color:#04140a;border-color:#3dff73}",
  ].join("\n");

const CALC_JS = `
var disp = root.querySelector('#calc-disp');
var exprEl = root.querySelector('#calc-expr');
var cur = '0';
var prev = null;
var op = null;
var fresh = true;
function show() {
  disp.textContent = cur;
  exprEl.textContent = prev !== null && op ? prev + ' ' + op : '\\u00a0';
}
function compute() {
  var a = parseFloat(prev);
  var b = parseFloat(cur);
  if (isNaN(a) || isNaN(b)) return cur;
  var r;
  if (op === '+') r = a + b;
  else if (op === '-') r = a - b;
  else if (op === '*') r = a * b;
  else if (op === '/') r = b === 0 ? NaN : a / b;
  else if (op === '%') r = a % b;
  else return cur;
  if (typeof r !== 'number' || isNaN(r) || !isFinite(r)) return 'Error';
  return String(Math.round(r * 1e10) / 1e10);
}
function press(k) {
  if (k === 'C') { cur = '0'; prev = null; op = null; fresh = true; show(); return; }
  if (k === 'back') { cur = cur.length > 1 ? cur.slice(0, -1) : '0'; show(); return; }
  if (k === 'neg') { if (cur !== '0' && cur !== 'Error') cur = cur.charAt(0) === '-' ? cur.slice(1) : '-' + cur; show(); return; }
  if (k === '=') {
    if (prev !== null && op) { var r = compute(); exprEl.textContent = prev + ' ' + op + ' ' + cur + ' ='; cur = r; prev = null; op = null; fresh = true; disp.textContent = cur; }
    return;
  }
  if (k === '+' || k === '-' || k === '*' || k === '/' || k === '%') {
    if (prev !== null && op && !fresh) { cur = compute(); }
    prev = cur; op = k; fresh = true; show(); return;
  }
  if (k === '.') { if (fresh) { cur = '0.'; fresh = false; } else if (cur.indexOf('.') < 0) cur += '.'; show(); return; }
  if (/^[0-9]$/.test(k)) { if (fresh || cur === '0' || cur === 'Error') { cur = k; fresh = false; } else if (cur.replace(/[^0-9]/g, '').length < 12) cur += k; show(); }
}
root.querySelectorAll('[data-k]').forEach(function (btn) {
  btn.addEventListener('click', function () { press(btn.getAttribute('data-k')); });
});
function calcExpr(expr) {
  var clean = String(expr)
    .replace(/[\\u00d7xX]/g, '*')
    .replace(/\\u00f7/g, '/')
    .replace(/\\u2212/g, '-')
    .replace(/[^0-9+\\-*/.()% ]/g, '')
    .trim();
  if (!clean || !/[0-9]/.test(clean)) return null;
  try {
    var v = Function('"use strict"; return (' + clean + ')')();
    if (typeof v !== 'number' || isNaN(v) || !isFinite(v)) return null;
    return String(Math.round(v * 1e10) / 1e10);
  } catch (e) { return null; }
}
root.__lib = {
  id: 'calculator',
  exec: function (a) {
    if (a.op === 'calculate' && a.expression) {
      var r = calcExpr(a.expression);
      if (r === null) return 'That expression did not compute — the calculator is open; try it on the keys.';
      cur = r; prev = null; op = null; fresh = true;
      exprEl.textContent = a.expression + ' =';
      disp.textContent = r;
      return a.expression + ' = ' + r;
    }
    if (a.op === 'clear') { cur = '0'; prev = null; op = null; fresh = true; show(); return 'Calculator cleared.'; }
    if (a.op === 'calculate') return 'The calculator needs an expression to work out — nothing was calculated.';
    return 'The calculator is open.';
  }
};
show();
`.trim();

const NOTES_HTML = `<div class="lib-wrap"><div class="lib-card" data-lib-app="notes">
<div class="lib-head"><span class="lib-glyph">📝</span><span class="lib-title">Notes</span><span class="lib-sub">Library</span></div>
<div id="notes-proof" hidden></div>
<textarea id="notes-ta" rows="9" placeholder="Type a note — it saves on this phone as you write. Or ask me: “take a note: …”"></textarea>
<div class="notes-row">
<button type="button" class="lib-btn" id="notes-new">New note</button>
<button type="button" class="lib-btn" id="notes-clear">Clear</button>
</div>
<p class="lib-status" id="notes-status">Saved on this phone</p>
</div></div>`;

const NOTES_CSS =
  LIB_CSS +
  "\n" +
  [
    "#ov-root #notes-ta{width:100%;box-sizing:border-box;background:#060a07;border:1px solid #1e2b20;border-radius:12px;color:#e8f5e9;font-size:15px;line-height:1.5;padding:10px;resize:vertical;min-height:150px}",
    "#ov-root .notes-row{display:flex;gap:8px;margin-top:10px}",
    "#ov-root .notes-row .lib-btn{flex:1}",
    // The pinned proof: the evidence photo the chain snapped
    // when the timer finished, pinned above the pad it belongs
    // to. The header row is the standing "here's the proof"
    // link — tap it and the photo minimizes into that row
    // (the photo itself lives in storage); tap again to bring
    // it back up beside the note.
    "#ov-root #notes-proof{margin-bottom:10px;border:1px solid rgba(255,176,46,0.55);border-radius:14px;background:rgba(255,176,46,0.07);padding:8px}",
    "#ov-root .notes-proof-head{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;background:none;border:none;color:#ffb02e;font-size:13px;font-weight:800;text-align:left;cursor:pointer;padding:4px 2px;min-height:36px}",
    "#ov-root .notes-proof-head .np-chev{margin-left:auto;font-size:15px}",
    "#ov-root .notes-proof-img{display:block;width:100%;max-height:240px;object-fit:cover;border-radius:10px;margin-top:4px}",
    "#ov-root .notes-proof-cap{font-size:12px;line-height:1.45;color:#e8f5e9;margin:7px 2px 0}",
    "#ov-root .notes-proof-note{font-size:12px;line-height:1.45;color:#8fa896;margin:3px 2px 0}",
    "#ov-root .notes-proof-thumbs{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;align-items:center}",
    "#ov-root .notes-proof-thumb{width:46px;height:46px;object-fit:cover;border-radius:8px;border:2px solid transparent;cursor:pointer;padding:0;background:none}",
    "#ov-root .notes-proof-thumb.np-on{border-color:#ffb02e}",
    "#ov-root .notes-proof-unpin{margin-left:auto;background:none;border:none;color:#8fa896;font-size:12px;font-weight:700;cursor:pointer;min-height:36px;padding:4px 2px}",
  ].join("\n");

const NOTES_JS = `
var ta = root.querySelector('#notes-ta');
var status = root.querySelector('#notes-status');
var proofBox = root.querySelector('#notes-proof');
var KEY = 'ir-library-notes-v1';
var PROOF_KEY = 'ir-library-notes-proofs-v1';
var PROOF_OPEN_KEY = 'ir-library-notes-proof-open-v1';
try { ta.value = localStorage.getItem(KEY) || ''; } catch (e) {}
function save() {
  try { localStorage.setItem(KEY, ta.value); status.textContent = 'Saved on this phone'; }
  catch (e) { status.textContent = 'Could not save on this phone'; }
}
var pending = null;
ta.addEventListener('input', function () {
  status.textContent = 'Writing…';
  if (pending) clearTimeout(pending);
  pending = setTimeout(save, 400);
});
// ---- Pinned proof photos ----
// The chain's evidence step: when the chained timer finishes,
// the host snaps one camera photo and pins it here, above the
// pad, beside the note it proves. The pin list persists on the
// phone (newest first, six kept); the photo itself is saved to
// storage by the host, and the pin's URL swaps from the instant
// data URL to the stored copy when that save lands. The header
// row is the standing "here's the proof" link: tapping it
// minimizes the photo into the row, tapping again brings it
// back up. Unpin removes the pin only — the stored photo stays
// in the Saved captures.
var proofs = [];
try {
  var rawProofs = JSON.parse(localStorage.getItem(PROOF_KEY) || '[]');
  if (Array.isArray(rawProofs)) {
    proofs = rawProofs.filter(function (x) { return x && typeof x.url === 'string' && x.url; }).slice(0, 6);
  }
} catch (e) { proofs = []; }
var proofOpen = true;
try { proofOpen = localStorage.getItem(PROOF_OPEN_KEY) !== '0'; } catch (e) {}
var selectedProofId = proofs.length ? proofs[0].id : null;
function saveProofs() {
  try { localStorage.setItem(PROOF_KEY, JSON.stringify(proofs)); return true; }
  catch (e) {
    // A data-URL pin can outgrow the phone's storage before its
    // stored copy lands: keep the newest pin and retry once.
    try {
      proofs = proofs.slice(0, 1);
      localStorage.setItem(PROOF_KEY, JSON.stringify(proofs));
      return true;
    } catch (e2) { return false; }
  }
}
function selectedProof() {
  for (var i = 0; i < proofs.length; i++) {
    if (proofs[i].id === selectedProofId) return proofs[i];
  }
  return proofs[0] || null;
}
function renderProofs() {
  proofBox.innerHTML = '';
  if (!proofs.length) { proofBox.hidden = true; return; }
  proofBox.hidden = false;
  var sel = selectedProof();
  if (!sel) { proofBox.hidden = true; return; }
  selectedProofId = sel.id;
  var head = document.createElement('button');
  head.type = 'button';
  head.className = 'notes-proof-head';
  head.setAttribute('aria-expanded', proofOpen ? 'true' : 'false');
  head.setAttribute('aria-label', proofOpen ? 'Minimize the pinned proof photo' : 'Show the pinned proof photo');
  var headText = document.createElement('span');
  headText.textContent = '📸 Here\\'s the proof — pinned to your note';
  var chev = document.createElement('span');
  chev.className = 'np-chev';
  chev.textContent = proofOpen ? '▾' : '▸';
  head.appendChild(headText);
  head.appendChild(chev);
  head.addEventListener('click', function () {
    proofOpen = !proofOpen;
    try { localStorage.setItem(PROOF_OPEN_KEY, proofOpen ? '1' : '0'); } catch (e) {}
    renderProofs();
  });
  proofBox.appendChild(head);
  if (proofOpen) {
    var img = document.createElement('img');
    img.className = 'notes-proof-img';
    img.src = sel.url;
    img.alt = sel.caption || 'Proof photo pinned to this note';
    proofBox.appendChild(img);
    if (sel.caption) {
      var cap = document.createElement('p');
      cap.className = 'notes-proof-cap';
      cap.textContent = sel.caption + (sel.stored ? ' · saved in storage' : '');
      proofBox.appendChild(cap);
    }
    if (sel.note) {
      var noteEl = document.createElement('p');
      noteEl.className = 'notes-proof-note';
      noteEl.textContent = sel.note;
      proofBox.appendChild(noteEl);
    }
  }
  var row = document.createElement('div');
  row.className = 'notes-proof-thumbs';
  proofs.forEach(function (pr) {
    var th = document.createElement('img');
    th.className = 'notes-proof-thumb' + (pr.id === sel.id ? ' np-on' : '');
    th.src = pr.url;
    th.alt = pr.caption || 'Pinned proof photo';
    th.title = pr.caption || 'Pinned proof photo';
    th.addEventListener('click', function () {
      selectedProofId = pr.id;
      proofOpen = true;
      try { localStorage.setItem(PROOF_OPEN_KEY, '1'); } catch (e) {}
      renderProofs();
    });
    row.appendChild(th);
  });
  var unpin = document.createElement('button');
  unpin.type = 'button';
  unpin.className = 'notes-proof-unpin';
  unpin.textContent = 'Unpin';
  unpin.setAttribute('aria-label', 'Unpin this proof photo from Notes');
  unpin.addEventListener('click', function () {
    proofs = proofs.filter(function (pr) { return pr.id !== sel.id; });
    selectedProofId = proofs.length ? proofs[0].id : null;
    saveProofs();
    renderProofs();
    status.textContent = 'Proof unpinned — the photo stays in Saved captures';
  });
  row.appendChild(unpin);
  proofBox.appendChild(row);
}
function appendText(text) {
  ta.value = (ta.value ? ta.value.replace(/\\s+$/, '') + '\\n' : '') + text + '\\n';
  save();
}
root.querySelector('#notes-new').addEventListener('click', function () {
  var stamp = new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  ta.value = (ta.value ? ta.value.replace(/\\s+$/, '') + '\\n\\n' : '') + '— ' + stamp + ' —\\n';
  save(); ta.focus();
});
root.querySelector('#notes-clear').addEventListener('click', function () {
  ta.value = ''; proofs = []; selectedProofId = null;
  save(); saveProofs(); renderProofs();
  status.textContent = 'Cleared — saved on this phone';
});
root.__lib = {
  id: 'notes',
  v: 3,
  exec: function (a) {
    if (a.op === 'appendProof' && a.text) {
      appendText(a.text);
      if (a.proofUrl) {
        var pin = {
          id: a.proofId || ('proof-' + Date.now()),
          url: a.proofUrl,
          caption: a.proofCaption || 'Proof photo',
          note: a.text,
          at: Date.now(),
          stored: !!a.proofStored
        };
        proofs = [pin].concat(proofs.filter(function (pr) { return pr.id !== pin.id; })).slice(0, 6);
        selectedProofId = pin.id;
        proofOpen = true;
        try { localStorage.setItem(PROOF_OPEN_KEY, '1'); } catch (e) {}
        saveProofs();
        renderProofs();
        status.textContent = 'Note written — proof photo pinned above it';
        return 'Added to your notes with the proof photo pinned: ' + a.text;
      }
      return 'Added to your notes: ' + a.text;
    }
    if (a.op === 'updateProof' && a.proofId && a.proofUrl) {
      var hit = false;
      proofs = proofs.map(function (pr) {
        if (pr.id !== a.proofId) return pr;
        hit = true;
        return { id: pr.id, url: a.proofUrl, caption: pr.caption, note: pr.note, at: pr.at, stored: true };
      });
      if (hit) { saveProofs(); renderProofs(); }
      return hit ? 'Proof photo saved in storage and pinned to your note.' : 'Notes is open.';
    }
    if ((a.op === 'append' || a.op === 'note') && a.text) {
      appendText(a.text);
      return 'Added to your notes: ' + a.text;
    }
    if (a.op === 'replace' && a.text != null) { ta.value = a.text; save(); return 'Your notes now say: ' + a.text; }
    if (a.op === 'clear') {
      ta.value = ''; proofs = []; selectedProofId = null;
      save(); saveProofs(); renderProofs();
      return 'Notes cleared.';
    }
    if (a.op === 'read') {
      var pinLine = proofs.length ? ' 📸 ' + proofs.length + ' proof photo' + (proofs.length === 1 ? '' : 's') + ' pinned above the pad.' : '';
      return ta.value.trim() ? 'Your notes say: ' + ta.value.trim().slice(0, 1200) + pinLine : 'Your notes are empty.' + pinLine;
    }
    if (a.op === 'append' || a.op === 'note') return 'The note needs text — nothing was added to your notes.';
    if (a.op === 'replace') return 'Replacing the notes needs the new text — your notes are unchanged.';
    return 'Notes is open.';
  }
};
renderProofs();
`.trim();

const TIMER_HTML = `<div class="lib-wrap"><div class="lib-card" data-lib-app="timer">
<div class="lib-head"><span class="lib-glyph">⏱️</span><span class="lib-title">Timer</span><span class="lib-sub">Library</span></div>
<div class="tm-tabs">
<button type="button" class="lib-btn tm-tab tm-on" data-mode="down">Countdown</button>
<button type="button" class="lib-btn tm-tab" data-mode="up">Stopwatch</button>
</div>
<div id="tm-disp">05:00</div>
<div class="tm-barwrap"><div id="tm-bar"></div></div>
<div class="tm-chips" id="tm-chips">
<button type="button" class="lib-btn tm-chip" data-sec="10">10s</button>
<button type="button" class="lib-btn tm-chip" data-min="1">1m</button>
<button type="button" class="lib-btn tm-chip" data-min="5">5m</button>
<button type="button" class="lib-btn tm-chip" data-min="10">10m</button>
<button type="button" class="lib-btn tm-chip" data-min="15">15m</button>
<button type="button" class="lib-btn tm-chip" data-min="20">20m</button>
<button type="button" class="lib-btn tm-chip" data-min="30">30m</button>
</div>
<div class="tm-row tm-custom">
<input id="tm-min" type="number" min="1" max="999" placeholder="Minutes" aria-label="Custom minutes" />
<button type="button" class="lib-btn" id="tm-set">Set</button>
</div>
<div class="tm-row tm-controls">
<button type="button" class="lib-btn lib-btn-acc" id="tm-start">Start</button>
<button type="button" class="lib-btn" id="tm-pause">Pause</button>
<button type="button" class="lib-btn" id="tm-reset">Reset</button>
</div>
<div class="tm-row tm-chain-row">
<button type="button" class="lib-btn tm-chain" id="tm-chain" aria-pressed="false">📝📸 When done → Notes + proof</button>
</div>
<div class="tm-row tm-widget-row">
<button type="button" class="lib-btn" id="tm-wpause">Pause</button>
<button type="button" class="lib-btn" id="tm-expand" aria-label="Expand the timer">⤢</button>
</div>
<p class="lib-status" id="tm-state">Ready — or ask me: “set a timer for 5 minutes”. Arm “When done → Notes + proof” and this tab hands its result to Notes by itself when the countdown finishes — with one camera photo snapped at that moment and pinned to the note as proof.</p>
</div></div>`;

const TIMER_CSS =
  LIB_CSS +
  "\n" +
  [
    "#ov-root .tm-tabs{display:flex;gap:8px}",
    "#ov-root .tm-tab{flex:1;font-size:13px;min-height:38px;padding:6px}",
    "#ov-root .tm-on{border-color:#3dff73;color:#3dff73}",
    "#ov-root #tm-disp{text-align:center;font-size:56px;font-weight:800;line-height:1.2;padding:8px 0 2px;font-variant-numeric:tabular-nums}",
    "#ov-root #tm-disp.lib-done{color:#ffb02e;animation:overlay-blink 0.8s steps(1,end) infinite}",
    "#ov-root .tm-barwrap{height:8px;border-radius:99px;background:#131c14;overflow:hidden;margin:4px 0 10px}",
    "#ov-root #tm-bar{height:100%;width:100%;background:#3dff73;border-radius:99px;transition:width 0.25s linear}",
    "#ov-root .tm-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}",
    "#ov-root .tm-chip{flex:1;font-size:13px;min-height:38px;padding:6px 4px}",
    "#ov-root .tm-row{display:flex;gap:8px;margin-top:8px}",
    "#ov-root .tm-row .lib-btn{flex:1}",
    "#ov-root #tm-min{flex:1;min-width:0;background:#060a07;border:1px solid #1e2b20;border-radius:12px;color:#e8f5e9;font-size:15px;padding:10px}",
    "#ov-root .tm-chain{font-size:13px;min-height:40px;color:#8fa896}",
    "#ov-root .tm-chain.tm-armed{border-color:#ffb02e;color:#ffb02e;background:rgba(255,176,46,0.08)}",
    // Widget mode: while it runs, the timer is a small
    // overlay in the corner, not a full-screen card — counting
    // down does not need the whole screen. The full card is
    // for setting it up; Start shrinks it, finishing (or the
    // expand button) brings the card back.
    "#ov-root .lib-wrap.tm-widget-wrap{align-items:flex-start;justify-content:flex-end;padding:12px}",
    "#ov-root .lib-card.tm-widget{width:198px;padding:10px 12px;border-radius:16px}",
    "#ov-root .tm-widget .lib-head{margin-bottom:2px}",
    "#ov-root .tm-widget .lib-glyph{font-size:18px}",
    "#ov-root .tm-widget .lib-title{font-size:13px}",
    "#ov-root .tm-widget .lib-sub{display:none}",
    "#ov-root .tm-widget #tm-disp{font-size:36px;padding:2px 0 0}",
    "#ov-root .tm-widget .tm-tabs,#ov-root .tm-widget .tm-chips,#ov-root .tm-widget .tm-custom,#ov-root .tm-widget .tm-controls,#ov-root .tm-widget .tm-chain-row{display:none}",
    "#ov-root .tm-widget-row{display:none}",
    "#ov-root .tm-widget .tm-widget-row{display:flex}",
    "#ov-root .tm-widget-row .lib-btn{min-height:36px;font-size:13px;padding:6px 8px}",
    "#ov-root #tm-expand{flex:0 0 44px}",
    "#ov-root .tm-widget .lib-status{font-size:11px;margin-top:6px;min-height:0}",
  ].join("\n");

const TIMER_JS = `
var disp = root.querySelector('#tm-disp');
var bar = root.querySelector('#tm-bar');
var stateEl = root.querySelector('#tm-state');
var mode = 'down';
var total = 300;
var remain = 300;
var elapsed = 0;
var running = false;
var endAt = 0;
var startStamp = 0;
// The autonomous-chain arm: while on, finishing hands the
// result to Notes (the host registered the delegation; this
// flag is the card's own showing of it). The host arms it
// through exec when the agent delegates; the toggle below
// arms it by hand. Either way the finish reports through
// api.taskDone and the host runs the minimize + handoff.
var chainArmed = false;
// The chain script's metadata, as the card shows it while the
// job runs: the purpose the agent scripted ahead of time, and
// whether the script calls for a proof photo. The host holds
// the script itself and executes it; this is only its showing.
var chainPurpose = '';
var chainProof = true;
var chainBtn = root.querySelector('#tm-chain');
function renderChain() {
  chainBtn.classList.toggle('tm-armed', chainArmed);
  chainBtn.setAttribute('aria-pressed', chainArmed ? 'true' : 'false');
  chainBtn.textContent = chainArmed
    ? (chainProof ? '📝📸 → Notes + proof when done · armed' : '📝 → Notes when done · armed')
    : '📝📸 When done → Notes + proof';
}
var wrapEl = root.querySelector('.lib-wrap');
var cardEl = root.querySelector('.lib-card');
var wpauseBtn = root.querySelector('#tm-wpause');
var widgetManualOff = false;
function setWidget(on) {
  wrapEl.classList.toggle('tm-widget-wrap', !!on);
  cardEl.classList.toggle('tm-widget', !!on);
}
function renderWidgetBtn() {
  wpauseBtn.textContent = running ? 'Pause' : (mode === 'down' && remain < total && remain > 0 ? 'Resume' : 'Start');
}
function armChain(on, quiet) {
  chainArmed = !!on;
  if (!chainArmed) { chainPurpose = ''; chainProof = true; }
  renderChain();
  // An armed chain is a delegated task: the tab gets out of
  // the way into its widget form while it works.
  if (chainArmed && !widgetManualOff) setWidget(true);
  if (!quiet) {
    stateEl.textContent = chainArmed
      ? 'Chain armed — when the countdown finishes, this tab minimizes itself, one camera photo is snapped as proof, and Notes writes it down with the photo pinned to the note.'
      : 'Chain off — the timer will just finish here.';
  }
}
function fmt(s) {
  s = Math.max(0, Math.ceil(s));
  var m = Math.floor(s / 60);
  var ss = s % 60;
  return (m < 10 ? '0' : '') + m + ':' + (ss < 10 ? '0' : '') + ss;
}
function render() {
  disp.textContent = fmt(mode === 'down' ? remain : elapsed);
  bar.style.width = mode === 'down' ? (total > 0 ? Math.max(0, (remain / total) * 100) : 0) + '%' : '100%';
}
function beep() {
  try {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    var ac = new AC();
    var o = ac.createOscillator();
    var g = ac.createGain();
    o.connect(g); g.connect(ac.destination);
    o.frequency.value = 880; g.gain.value = 0.07;
    o.start(); o.stop(ac.currentTime + 0.7);
  } catch (e) {}
}
function finish() {
  running = false;
  disp.classList.add('lib-done');
  beep();
  // Report the completed little task to the host, armed or
  // not: the host holds the delegation registry and runs the
  // chain (minimize this tab, hand the result to Notes) only
  // when a chain was actually delegated to this tab.
  var wasArmed = chainArmed;
  var hadProof = chainProof;
  if (wasArmed) { chainArmed = false; chainPurpose = ''; chainProof = true; renderChain(); }
  // No chain: finishing brings the full card back so TIME!
  // gets its moment. With a chain, the tab stays small — the
  // host is about to minimize it into the strip anyway.
  if (!wasArmed) { widgetManualOff = false; setWidget(false); }
  renderWidgetBtn();
  stateEl.textContent = wasArmed
    ? (hadProof ? 'TIME! Snapping the proof photo and handing off to Notes…' : 'TIME! Handing off to Notes…')
    : 'TIME! Tap Reset to go again.';
  if (api && api.taskDone) {
    api.taskDone({ appId: 'timer', kind: 'countdown', seconds: total });
  }
}
var tickRemain = 300;
var tickElapsed = 0;
function start() {
  disp.classList.remove('lib-done');
  if (mode === 'down') { if (remain <= 0) remain = total; endAt = Date.now() + remain * 1000; tickRemain = remain; }
  else { startStamp = Date.now() - elapsed * 1000; tickElapsed = elapsed; }
  running = true;
  stateEl.textContent = mode === 'down' ? 'Counting down…' : 'Stopwatch running…';
  // Running = widget: shrink into the corner and let the
  // canvas (or the next tab) have the screen.
  if (!widgetManualOff) setWidget(true);
  renderWidgetBtn();
  render();
}
function pause() { running = false; stateEl.textContent = 'Paused.'; renderWidgetBtn(); render(); }
function reset() {
  running = false;
  widgetManualOff = false;
  setWidget(false);
  renderWidgetBtn();
  disp.classList.remove('lib-done');
  if (mode === 'down') remain = total; else elapsed = 0;
  stateEl.textContent = 'Ready.';
  render();
}
function setSeconds(s) {
  mode = 'down';
  total = Math.max(1, Math.round(s));
  remain = total;
  running = false;
  disp.classList.remove('lib-done');
  root.querySelectorAll('.tm-tab').forEach(function (t) { t.classList.toggle('tm-on', t.getAttribute('data-mode') === 'down'); });
  root.querySelector('#tm-chips').style.display = '';
  render();
}
api.every(200, function () {
  if (!running) return;
  var now = Date.now();
  // Wall clock first (a throttled background interval still
  // finishes on time), with the tick count as a backup clock:
  // whichever says less time remains wins, so a frozen or
  // jumped clock can never strand the countdown.
  if (mode === 'down') {
    tickRemain -= 0.2;
    remain = Math.min((endAt - now) / 1000, tickRemain);
    if (remain <= 0) { remain = 0; render(); finish(); return; }
  } else {
    tickElapsed += 0.2;
    elapsed = Math.max((now - startStamp) / 1000, tickElapsed);
  }
  render();
});
root.querySelectorAll('.tm-tab').forEach(function (t) {
  t.addEventListener('click', function () {
    mode = t.getAttribute('data-mode');
    running = false;
    disp.classList.remove('lib-done');
    root.querySelectorAll('.tm-tab').forEach(function (x) { x.classList.toggle('tm-on', x === t); });
    root.querySelector('#tm-chips').style.display = mode === 'down' ? '' : 'none';
    stateEl.textContent = mode === 'down' ? 'Countdown ready.' : 'Stopwatch ready.';
    render();
  });
});
root.querySelectorAll('.tm-chip').forEach(function (c) {
  c.addEventListener('click', function () {
    if (c.getAttribute('data-sec')) { setSeconds(parseInt(c.getAttribute('data-sec'), 10)); stateEl.textContent = 'Set for ' + c.getAttribute('data-sec') + ' seconds.'; }
    else { setSeconds(parseInt(c.getAttribute('data-min'), 10) * 60); stateEl.textContent = 'Set for ' + c.getAttribute('data-min') + ' minutes.'; }
  });
});
wpauseBtn.addEventListener('click', function () { if (running) pause(); else start(); });
root.querySelector('#tm-expand').addEventListener('click', function () {
  widgetManualOff = true;
  setWidget(false);
});
chainBtn.addEventListener('click', function () {
  armChain(!chainArmed);
  // Register (or withdraw) the delegation with the host: the
  // host owns the chain registry, the minimize, and Notes.
  if (chainArmed && api && api.armChain) api.armChain({ sourceAppId: 'timer', targetAppId: 'notes' });
  if (!chainArmed && api && api.disarmChain) api.disarmChain({ sourceAppId: 'timer' });
});
root.querySelector('#tm-set').addEventListener('click', function () {
  var v = parseFloat(root.querySelector('#tm-min').value);
  if (v > 0) { setSeconds(v * 60); stateEl.textContent = 'Set for ' + v + ' minutes.'; }
});
root.querySelector('#tm-start').addEventListener('click', start);
root.querySelector('#tm-pause').addEventListener('click', pause);
root.querySelector('#tm-reset').addEventListener('click', reset);
root.__lib = {
  id: 'timer',
  v: 4,
  exec: function (a) {
    if (a.op === 'armChain') { widgetManualOff = false; armChain(true); return 'Chain armed — Notes writes it down with a proof photo pinned when the timer finishes.'; }
    if (a.op === 'disarmChain') { armChain(false); return 'Chain off.'; }
    if ((a.op === 'start' || a.op === 'set') && a.seconds && a.seconds > 0) {
      // A start the agent delegated always runs as the widget,
      // even if the card was expanded by hand earlier — the
      // manual-expand override is for that one look, not a
      // standing preference against the widget.
      if (a.op === 'start') widgetManualOff = false;
      setSeconds(a.seconds);
      // A delegated chain rides the start: the card shows the
      // arm the host registered, so the handoff is visible
      // before it happens, not a surprise after. When the start
      // carries the agent's chain script, the card also shows
      // what was scripted — the purpose, and whether a proof
      // photo is part of the job.
      if (a.chainTo === 'notes' || a.chain) {
        chainPurpose = (a.chain && a.chain.purpose) || '';
        var proofStep = a.chain && a.chain.steps
          ? a.chain.steps.filter(function (s) { return s.app === 'camera'; })[0]
          : null;
        chainProof = !a.chain || (!!proofStep && proofStep.camera !== 'off');
        armChain(true, true);
      }
      if (a.op === 'start') {
        start();
        if (chainArmed) {
          stateEl.textContent = 'Counting down' + (chainPurpose ? ' — ' + chainPurpose : '') + '… → Notes' + (chainProof ? ' + proof photo' : '') + ' when done.';
        }
        return 'Timer set for ' + fmt(total) + ' and running.' + (chainArmed ? ' When it finishes, this tab minimizes itself' + (chainProof ? ', a camera photo is snapped as proof, and Notes writes it down with the photo pinned.' : ' and Notes writes it down.') : '');
      }
      stateEl.textContent = 'Set for ' + fmt(total) + '.';
      return 'Timer set for ' + fmt(total) + '.';
    }
    if (a.op === 'start' || a.op === 'set') return 'The timer needs a length in seconds — it was not started.';
    if (a.op === 'stopwatch') {
      widgetManualOff = false;
      mode = 'up'; elapsed = 0;
      root.querySelectorAll('.tm-tab').forEach(function (t) { t.classList.toggle('tm-on', t.getAttribute('data-mode') === 'up'); });
      root.querySelector('#tm-chips').style.display = 'none';
      start();
      return 'Stopwatch started.';
    }
    if (a.op === 'pause') { pause(); return 'Timer paused at ' + fmt(mode === 'down' ? remain : elapsed) + '.'; }
    if (a.op === 'reset') { reset(); return 'Timer reset.'; }
    if (a.op === 'read') { return 'The timer shows ' + fmt(mode === 'down' ? remain : elapsed) + (running ? ' and is running.' : '.'); }
    return 'The timer is open.';
  }
};
renderChain();
renderWidgetBtn();
render();
`.trim();

const WEATHER_HTML = `<div class="lib-wrap"><div class="lib-card" data-lib-app="weather">
<div class="lib-head"><span class="lib-glyph">🌦️</span><span class="lib-title">Weather</span><span class="lib-sub">Library</span></div>
<p class="wx-place">your location</p>
<div class="wx-main"><span id="wx-glyph">🌡️</span><span id="wx-temp">…</span></div>
<p id="wx-cond">Loading the live weather…</p>
<div class="wx-grid">
<div><span class="wx-k">Feels like</span><span class="wx-v" id="wx-feels">—</span></div>
<div><span class="wx-k">Humidity</span><span class="wx-v" id="wx-hum">—</span></div>
<div><span class="wx-k">Wind</span><span class="wx-v" id="wx-wind">—</span></div>
</div>
<div id="wx-days"></div>
<div class="tm-row"><button type="button" class="lib-btn" id="wx-refresh">Refresh</button></div>
<p class="lib-status" id="wx-updated">Live data from Open-Meteo — or ask me: “what's the weather?”</p>
</div></div>`;

const WEATHER_CSS =
  LIB_CSS +
  "\n" +
  [
    "#ov-root .wx-place{font-size:13px;color:#8fa896;margin:0}",
    "#ov-root .wx-main{display:flex;align-items:center;gap:10px}",
    "#ov-root #wx-glyph{font-size:44px;line-height:1}",
    "#ov-root #wx-temp{font-size:52px;font-weight:800;line-height:1.1}",
    "#ov-root #wx-cond{font-size:15px;margin:2px 0 10px}",
    "#ov-root .wx-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}",
    "#ov-root .wx-grid>div{background:#131c14;border:1px solid #1e2b20;border-radius:12px;padding:8px}",
    "#ov-root .wx-k{display:block;font-family:monospace;font-size:9px;text-transform:uppercase;letter-spacing:0.08em;color:#8fa896}",
    "#ov-root .wx-v{display:block;font-size:16px;font-weight:700;margin-top:2px}",
    "#ov-root .wx-day{display:flex;align-items:center;gap:8px;padding:7px 2px;border-top:1px solid #1e2b20;font-size:14px}",
    "#ov-root .wx-day .wx-dname{width:44px;font-weight:700}",
    "#ov-root .wx-day .wx-dcond{flex:1;color:#8fa896;font-size:12px}",
    "#ov-root .wx-day .wx-dtemps{font-weight:700;font-variant-numeric:tabular-nums}",
  ].join("\n");

const WEATHER_JS = `
var glyphEl = root.querySelector('#wx-glyph');
var tempEl = root.querySelector('#wx-temp');
var condEl = root.querySelector('#wx-cond');
var feelsEl = root.querySelector('#wx-feels');
var humEl = root.querySelector('#wx-hum');
var windEl = root.querySelector('#wx-wind');
var daysEl = root.querySelector('#wx-days');
var updEl = root.querySelector('#wx-updated');
var CODES = { 0: ['Clear', '☀️'], 1: ['Mostly clear', '🌤️'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast', '☁️'], 45: ['Fog', '🌫️'], 48: ['Fog', '🌫️'], 51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Drizzle', '🌦️'], 61: ['Light rain', '🌧️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'], 66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'], 71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'], 80: ['Light showers', '🌦️'], 81: ['Showers', '🌧️'], 82: ['Heavy showers', '🌧️'], 85: ['Snow showers', '🌨️'], 86: ['Snow showers', '🌨️'], 95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm', '⛈️'], 99: ['Thunderstorm', '⛈️'] };
function codeInfo(c) { return CODES[c] || ['—', '🌡️']; }
function load() {
  condEl.textContent = 'Loading the live weather…';
  navigator.geolocation.getCurrentPosition(function(pos){ fetch('https://api.open-meteo.com/v1/forecast?latitude='+pos.coords.latitude+'&longitude='+pos.coords.longitude+'&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto&forecast_days=4')
    .then(function (r) { if (!r.ok) throw new Error('bad response'); return r.json(); })
    .then(function (d) {
      var c = d.current;
      var info = codeInfo(c.weather_code);
      glyphEl.textContent = info[1];
      tempEl.textContent = Math.round(c.temperature_2m) + '°F';
      condEl.textContent = info[0];
      feelsEl.textContent = Math.round(c.apparent_temperature) + '°F';
      humEl.textContent = Math.round(c.relative_humidity_2m) + '%';
      windEl.textContent = Math.round(c.wind_speed_10m) + ' mph';
      var html = '';
      var days = d.daily;
      for (var i = 0; i < days.time.length; i++) {
        var di = codeInfo(days.weather_code[i]);
        var name = new Date(days.time[i] + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' });
        html += '<div class="wx-day"><span class="wx-dname">' + (i === 0 ? 'Today' : name) + '</span><span>' + di[1] + '</span><span class="wx-dcond">' + di[0] + '</span><span class="wx-dtemps">' + Math.round(days.temperature_2m_max[i]) + '° / ' + Math.round(days.temperature_2m_min[i]) + '°</span></div>';
      }
      daysEl.innerHTML = html;
      updEl.textContent = 'Updated ' + new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) + ' · Live data from Open-Meteo';
    })
    .catch(function () {
      condEl.textContent = 'The live weather did not load — check the connection and tap Refresh.';
      updEl.textContent = 'Live data from Open-Meteo';
    }); }, function(){ condEl.textContent='Allow location access to load your weather.'; });
}
root.querySelector('#wx-refresh').addEventListener('click', load);
root.__lib = {
  id: 'weather',
  exec: function (a) {
    if (a.op === 'refresh' || a.op === 'check') { load(); return 'Refreshing the live weather for your location.'; }
    if (a.op === 'read') { return tempEl.textContent !== '…' ? 'your location right now: ' + tempEl.textContent + ', ' + condEl.textContent + ', feels like ' + feelsEl.textContent + ', humidity ' + humEl.textContent + '.' : 'The weather is still loading.'; }
    return 'The weather for your location is open.';
  }
};
load();
`.trim();

const VIDEO_HTML = `<div class="lib-wrap"><div class="lib-card" data-lib-app="media">
<div class="lib-head"><span class="lib-glyph">▶️</span><span class="lib-title">Media</span><span class="lib-sub">Library</span></div>
<div id="md-stage">
<div id="md-empty">Tap Open file to show a photo or video from this device, or to play an audio file. Or paste a YouTube or Vimeo link below and tap Load.</div>
<iframe id="md-frame" title="Media" style="display:none" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>
<img id="md-img" alt="Photo you opened in Media" style="display:none" />
<video id="md-video" style="display:none" controls playsinline></video>
<div id="md-audio-wrap" style="display:none">
<span class="md-audio-glyph">🎵</span>
<p id="md-audio-name">Audio file</p>
<audio id="md-audio" controls></audio>
</div>
</div>
<input id="md-file" type="file" accept="image/*,video/*,audio/*" style="display:none" aria-label="Choose an image, video, or audio file" />
<div class="tm-row">
<input id="md-url" type="url" placeholder="YouTube or Vimeo link" aria-label="Video link" />
</div>
<div class="tm-row">
<button type="button" class="lib-btn lib-btn-acc" id="md-open">Open file</button>
<button type="button" class="lib-btn" id="md-load">Load</button>
<button type="button" class="lib-btn" id="md-stop">Stop</button>
</div>
<div class="tm-row">
<button type="button" class="lib-btn" id="md-analyze" disabled>🔍 Analyze</button>
</div>
<div id="md-panel" style="display:none">
<p id="md-an-label"></p>
<p id="md-an-q" style="display:none"></p>
<p id="md-an-body"></p>
<div id="md-an-sources"></div>
<div class="tm-row">
<input id="md-ask" type="text" placeholder="Ask about this file…" aria-label="Ask about this file" />
<button type="button" class="lib-btn" id="md-ask-btn">Ask</button>
</div>
</div>
<p class="lib-status" id="md-status">Open file shows your own photos and videos and plays your audio files, right here. Once a file is open, tap Analyze — or just ask me — and I will tell you what is in it. Or ask me: “open Media” or “play this video: …” with a link.</p>
</div></div>`;

const VIDEO_CSS =
  LIB_CSS +
  "\n" +
  [
    "#ov-root #md-stage{position:relative;width:100%;aspect-ratio:16/9;background:#000;border:1px solid #1e2b20;border-radius:12px;overflow:hidden}",
    "#ov-root #md-frame{width:100%;height:100%;border:0;display:block}",
    "#ov-root #md-img{width:100%;height:100%;object-fit:contain;display:block;background:#000}",
    "#ov-root #md-video{width:100%;height:100%;object-fit:contain;display:block;background:#000}",
    "#ov-root #md-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:14px;font-size:13px;line-height:1.5;color:#8fa896;box-sizing:border-box}",
    "#ov-root #md-audio-wrap{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:14px;box-sizing:border-box;background:#0a120c;text-align:center}",
    "#ov-root .md-audio-glyph{font-size:40px;line-height:1}",
    "#ov-root #md-audio-name{margin:0;font-size:13px;line-height:1.4;color:#e8f5e9;word-break:break-word;max-width:100%}",
    "#ov-root #md-audio{width:100%;max-width:320px}",
    "#ov-root #md-url{flex:1;min-width:0;width:100%;background:#060a07;border:1px solid #1e2b20;border-radius:12px;color:#e8f5e9;font-size:14px;padding:10px;box-sizing:border-box}",
    "#ov-root #md-analyze[disabled]{opacity:0.45;cursor:default}",
    "#ov-root #md-panel{margin-top:10px;border:1px solid #1e2b20;border-radius:12px;padding:10px 12px;background:#0a120c}",
    "#ov-root #md-an-label{margin:0 0 4px;font-size:14px;font-weight:800;color:#3dff73}",
    "#ov-root #md-an-q{margin:0 0 4px;font-size:12px;font-style:italic;color:#8fa896}",
    "#ov-root #md-an-body{margin:0;font-size:13px;line-height:1.55;color:#e8f5e9;white-space:pre-wrap}",
    "#ov-root #md-an-sources{margin-top:6px;display:flex;flex-direction:column;gap:2px}",
    "#ov-root #md-an-sources a{font-size:12px;color:#7dd3fc;text-decoration:underline;word-break:break-word}",
    "#ov-root #md-ask{flex:1;min-width:0;width:100%;background:#060a07;border:1px solid #1e2b20;border-radius:12px;color:#e8f5e9;font-size:14px;padding:10px;box-sizing:border-box}",
  ].join("\n");

const VIDEO_JS = `
var frame = root.querySelector('#md-frame');
var emptyEl = root.querySelector('#md-empty');
var imgEl = root.querySelector('#md-img');
var videoEl = root.querySelector('#md-video');
var audioWrap = root.querySelector('#md-audio-wrap');
var audioEl = root.querySelector('#md-audio');
var audioName = root.querySelector('#md-audio-name');
var fileEl = root.querySelector('#md-file');
var urlEl = root.querySelector('#md-url');
var status = root.querySelector('#md-status');
var analyzeBtn = root.querySelector('#md-analyze');
var panel = root.querySelector('#md-panel');
var anLabel = root.querySelector('#md-an-label');
var anQ = root.querySelector('#md-an-q');
var anBody = root.querySelector('#md-an-body');
var anSources = root.querySelector('#md-an-sources');
var askEl = root.querySelector('#md-ask');
var askBtn = root.querySelector('#md-ask-btn');
var objectUrl = null;
// Media analysis state — analysis runs ONLY when the user asks
// (the Analyze button, the Ask box, or the agent's analyze/ask
// ops); opening a file never starts one. "current" is the file
// the user opened (never a link — an embed yields no stills);
// framesCache holds the stills grabbed from it, so follow-up
// questions reuse them instead of grabbing again.
var current = null;
var linkLoaded = false;
var framesCache = null;
var analysisHistory = [];
var lastAnalysis = null;
var analyzing = false;
function setAnalyzing(on) {
  analyzing = on;
  analyzeBtn.disabled = on || !current;
  analyzeBtn.textContent = on ? '🔍 Analyzing…' : '🔍 Analyze';
  askBtn.disabled = on;
}
function clearAnalysis() {
  framesCache = null;
  analysisHistory = [];
  lastAnalysis = null;
  panel.style.display = 'none';
  anSources.innerHTML = '';
  askEl.value = '';
  analyzeBtn.disabled = !current;
}
function revokeObjectUrl() {
  if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (e) {} objectUrl = null; }
}
function embedFor(raw) {
  if (!raw) return null;
  var u = String(raw).trim();
  var m = u.match(/youtube\\.com\\/watch\\?[^\\s]*v=([A-Za-z0-9_-]{6,20})/);
  if (m) return 'https://www.youtube.com/embed/' + m[1];
  m = u.match(/youtu\\.be\\/([A-Za-z0-9_-]{6,20})/);
  if (m) return 'https://www.youtube.com/embed/' + m[1];
  m = u.match(/youtube\\.com\\/(?:shorts|embed|live)\\/([A-Za-z0-9_-]{6,20})/);
  if (m) return 'https://www.youtube.com/embed/' + m[1];
  m = u.match(/vimeo\\.com\\/(\\d{6,12})/);
  if (m) return 'https://player.vimeo.com/video/' + m[1];
  if (/^[A-Za-z0-9_-]{6,20}$/.test(u)) return 'https://www.youtube.com/embed/' + u;
  return null;
}
function showOnly(which) {
  emptyEl.style.display = which === 'empty' ? 'flex' : 'none';
  frame.style.display = which === 'frame' ? 'block' : 'none';
  imgEl.style.display = which === 'image' ? 'block' : 'none';
  videoEl.style.display = which === 'video' ? 'block' : 'none';
  audioWrap.style.display = which === 'audio' ? 'flex' : 'none';
}
function pausePlayers() {
  try { videoEl.pause(); } catch (e) {}
  try { audioEl.pause(); } catch (e) {}
}
function kindFor(file) {
  var t = (file && file.type) || '';
  if (t.indexOf('image/') === 0) return 'image';
  if (t.indexOf('video/') === 0) return 'video';
  if (t.indexOf('audio/') === 0) return 'audio';
  var n = ((file && file.name) || '').toLowerCase();
  if (/\\.(png|jpe?g|gif|webp|bmp|svg)$/.test(n)) return 'image';
  if (/\\.(mp4|webm|mov|m4v|ogv)$/.test(n)) return 'video';
  if (/\\.(mp3|m4a|wav|ogg|oga|opus|flac|aac)$/.test(n)) return 'audio';
  return null;
}
function openFile(file) {
  if (!file) return;
  var kind = kindFor(file);
  if (!kind) { status.textContent = 'That file is not an image, video, or audio file Media can open — pick one of those.'; return; }
  current = { kind: kind, name: file.name, file: file };
  linkLoaded = false;
  clearAnalysis();
  pausePlayers();
  frame.src = '';
  revokeObjectUrl();
  objectUrl = URL.createObjectURL(file);
  if (kind === 'image') {
    imgEl.src = objectUrl;
    showOnly('image');
    status.textContent = 'Showing ' + file.name + ' — tap Analyze and I will tell you what is in it, or Stop to clear.';
  } else if (kind === 'video') {
    videoEl.src = objectUrl;
    showOnly('video');
    status.textContent = 'Playing ' + file.name + ' — tap Analyze and I will tell you what is in it, or Stop to clear.';
    var pv = videoEl.play(); if (pv && pv.catch) pv.catch(function () {});
  } else {
    audioName.textContent = file.name;
    audioEl.src = objectUrl;
    showOnly('audio');
    status.textContent = 'Playing ' + file.name + ' — tap Analyze for what I can report about it, or Stop to clear.';
    var pa = audioEl.play(); if (pa && pa.catch) pa.catch(function () {});
  }
}
function load(url) {
  var e = embedFor(url);
  if (!e) { status.textContent = 'That link is not a YouTube or Vimeo video I can play — paste one of those links, or tap Open file for your own files.'; return 'That link is not a YouTube or Vimeo video I can play.'; }
  current = null;
  linkLoaded = true;
  clearAnalysis();
  pausePlayers();
  revokeObjectUrl();
  imgEl.removeAttribute('src');
  videoEl.removeAttribute('src');
  audioEl.removeAttribute('src');
  frame.src = e;
  showOnly('frame');
  status.textContent = 'Playing — tap Stop to clear Media.';
  return 'Playing that video in Media.';
}
function openPicker() {
  fileEl.click();
  return 'Opening your files — pick an image, a video, or an audio file.';
}
function stop() {
  current = null;
  linkLoaded = false;
  clearAnalysis();
  pausePlayers();
  frame.src = '';
  imgEl.removeAttribute('src');
  videoEl.removeAttribute('src'); try { videoEl.load(); } catch (e) {}
  audioEl.removeAttribute('src'); try { audioEl.load(); } catch (e) {}
  revokeObjectUrl();
  fileEl.value = '';
  showOnly('empty');
  status.textContent = 'Media cleared.';
  return 'Media stopped and cleared.';
}
function stillFrom(source, w, h, maxEdge) {
  var scale = Math.min(1, maxEdge / Math.max(w, h));
  var cw = Math.max(1, Math.round(w * scale));
  var ch = Math.max(1, Math.round(h * scale));
  var c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  var cx = c.getContext('2d');
  if (!cx) return null;
  cx.drawImage(source, 0, 0, cw, ch);
  var url = c.toDataURL('image/jpeg', 0.85);
  var comma = url.indexOf(',');
  if (comma < 0) return null;
  return { dataBase64: url.slice(comma + 1), mimeType: 'image/jpeg' };
}
function captureImageStills() {
  return new Promise(function (resolve, reject) {
    var fired = false;
    function go() {
      if (fired) return;
      fired = true;
      try {
        if (!imgEl.naturalWidth) { reject(new Error("That photo has not finished loading yet — give it a second and tap Analyze again.")); return; }
        var f = stillFrom(imgEl, imgEl.naturalWidth, imgEl.naturalHeight, 1024);
        if (f) resolve([f]);
        else reject(new Error('Could not read that photo.'));
      } catch (e) { reject(e); }
    }
    if (imgEl.complete && imgEl.naturalWidth) go();
    else { imgEl.addEventListener('load', go); setTimeout(go, 3000); }
  });
}
function grabVideoStill() {
  if (!videoEl.videoWidth) return null;
  try { return stillFrom(videoEl, videoEl.videoWidth, videoEl.videoHeight, 896); } catch (e) { return null; }
}
function seekTo(t) {
  return new Promise(function (resolve) {
    var done = false;
    function finish() {
      if (done) return;
      done = true;
      videoEl.removeEventListener('seeked', finish);
      resolve();
    }
    videoEl.addEventListener('seeked', finish);
    try { videoEl.currentTime = t; } catch (e) { finish(); return; }
    setTimeout(finish, 1500);
  });
}
function captureVideoStills() {
  var wasPlaying = !videoEl.paused && !videoEl.ended;
  var resumeAt = videoEl.currentTime || 0;
  try { videoEl.pause(); } catch (e) {}
  var stills = [];
  var d = videoEl.duration;
  var chain = Promise.resolve();
  if (isFinite(d) && d > 0.5) {
    var fracs = [0.06, 0.28, 0.5, 0.72, 0.94];
    fracs.forEach(function (fr) {
      chain = chain.then(function () { return seekTo(Math.min(d - 0.05, Math.max(0, d * fr))); }).then(function () {
        var s = grabVideoStill();
        if (s) stills.push(s);
      });
    });
  }
  return chain.then(function () {
    if (stills.length === 0) {
      var cur = grabVideoStill();
      if (cur) stills.push(cur);
    }
    return seekTo(resumeAt).then(function () {
      if (wasPlaying) { var pv = videoEl.play(); if (pv && pv.catch) pv.catch(function () {}); }
      if (stills.length === 0) throw new Error('Could not grab any frames from that video.');
      return stills;
    });
  });
}
function renderAnalysis(res, question) {
  panel.style.display = 'block';
  anLabel.textContent = res.label;
  if (question) {
    anQ.style.display = 'block';
    anQ.textContent = 'You asked: ' + question;
  } else {
    anQ.style.display = 'none';
  }
  anBody.textContent = res.answer;
  anSources.innerHTML = '';
  (res.sources || []).forEach(function (s) {
    var a = document.createElement('a');
    a.href = s.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = s.title || s.url;
    anSources.appendChild(a);
  });
}
function runAnalysis(question) {
  if (!current || analyzing) return;
  var mine = current;
  setAnalyzing(true);
  status.textContent = question ? 'Looking at ' + mine.name + ' to answer that…' : 'Analyzing ' + mine.name + '…';
  var prep;
  if (mine.kind === 'audio') prep = Promise.resolve([]);
  else if (framesCache) prep = Promise.resolve(framesCache);
  else if (mine.kind === 'image') prep = captureImageStills();
  else prep = captureVideoStills();
  prep.then(function (frames) {
    if (current !== mine) return null;
    if (mine.kind !== 'audio') framesCache = frames;
    var payload = { kind: mine.kind, fileName: mine.name, frames: frames, history: analysisHistory.slice() };
    if (question) payload.question = question;
    if (mine.kind === 'audio') {
      var facts = {};
      if (isFinite(audioEl.duration) && audioEl.duration > 0) facts.durationSec = audioEl.duration;
      if (mine.file && mine.file.type) facts.format = mine.file.type;
      payload.audioFacts = facts;
    }
    return api.analyzeMedia(payload);
  }).then(function (res) {
    if (!res || current !== mine) return;
    lastAnalysis = res;
    analysisHistory.push({ question: question || "What's in this file?", answer: res.answer });
    if (analysisHistory.length > 8) analysisHistory = analysisHistory.slice(analysisHistory.length - 8);
    renderAnalysis(res, question);
    status.textContent = 'Analysis is in for ' + mine.name + ' — ask a follow-up below, or tap Analyze to run it again.';
  }).catch(function (e) {
    if (current !== mine) return;
    status.textContent = "Analysis did not go through" + (e && e.message ? ' — ' + e.message : '') + ' Tap Analyze to try again.';
  }).then(function () { setAnalyzing(false); });
}
function askFromBox() {
  var q = (askEl.value || '').trim();
  if (!q) { status.textContent = 'Type a question about this file first, then tap Ask.'; return; }
  askEl.value = '';
  runAnalysis(q);
}
fileEl.addEventListener('change', function () {
  var f = fileEl.files && fileEl.files[0];
  if (f) openFile(f);
});
root.querySelector('#md-open').addEventListener('click', function () { openPicker(); });
root.querySelector('#md-load').addEventListener('click', function () { load(urlEl.value); });
root.querySelector('#md-stop').addEventListener('click', stop);
analyzeBtn.addEventListener('click', function () { runAnalysis(null); });
askBtn.addEventListener('click', askFromBox);
askEl.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); askFromBox(); } });
if (api && api.onCleanup) api.onCleanup(function () { pausePlayers(); revokeObjectUrl(); });
root.__lib = {
  id: 'media',
  exec: function (a) {
    if (a.op === 'load' && a.url) { urlEl.value = a.url; return load(a.url); }
    if (a.op === 'open') return openPicker();
    if (a.op === 'stop') return stop();
    if (a.op === 'analyze' || a.op === 'ask') {
      var q = a.op === 'ask' ? (a.text || '').trim() : '';
      if (a.op === 'ask' && !q) return 'Ask me a question about the file and I will look at it to answer.';
      if (!current) {
        if (linkLoaded) return "That one is a YouTube or Vimeo link playing in an embed — I cannot pull stills out of it to analyze. Open the actual file with Open file and I can analyze that.";
        return 'Media has nothing open to analyze — tap Open file and pick an image, video, or audio file first, then ask me again.';
      }
      if (analyzing) return 'An analysis is already running — it lands in Media in a few seconds.';
      runAnalysis(q || null);
      return q ? 'Looking at ' + current.name + ' to answer that — the answer lands in the analysis panel in Media.' : 'Analyzing ' + current.name + ' now — the write-up lands in the analysis panel in Media.';
    }
    if (a.op === 'read') {
      if (lastAnalysis) return lastAnalysis.label + ' — ' + lastAnalysis.answer;
      return 'No analysis yet for this file — tap Analyze in Media, or ask me to analyze it, and I will tell you what is in it.';
    }
    if (a.op === 'load') return 'Media needs a link to load — nothing was loaded.';
    return 'Media is open — tap Open file to show a photo or video, or play an audio file. Once a file is open, tap Analyze and I will tell you what is in it.';
  }
};
`.trim();

export const LIBRARY_APPS: LibraryAppDef[] = [
  {
    id: "calculator",
    glyph: "🧮",
    color: "#3dff73",
    anim: "pulse",
    name: "Calculator",
    blurb: "Built in · tap to open",
    agentOps:
      "calculate (expression: an arithmetic expression like '12*8+5' or '(3+4)/2' — the calculator works it and shows the expression and the result), clear",
    slots: { html: CALC_HTML, css: CALC_CSS, js: CALC_JS },
  },
  {
    id: "notes",
    glyph: "📝",
    color: "#7dd3fc",
    anim: "bob",
    name: "Notes",
    blurb: "Built in · tap to open",
    agentOps:
      "append / note (text: the note to add — it lands in the user's notes, which persist on the phone), replace (text: the notes' whole new content), read (hear what the notes currently say, proof pins included), clear. A proof photo pinned by the timer chain shows above the pad under a “here's the proof” link — the user can minimize it into that row or unpin it; you never pin or unpin by hand",
    slots: { html: NOTES_HTML, css: NOTES_CSS, js: NOTES_JS },
  },
  {
    id: "timer",
    glyph: "⏱️",
    color: "#ffb02e",
    anim: "pulse",
    name: "Timer",
    blurb: "Built in · tap to open",
    agentOps:
      "start (seconds: countdown length — sets it and starts it running; add a chain script to delegate the autonomous chain — you script the predetermined chain in JSON ahead of time: { version: 1, purpose, steps: [timer/start, camera/proof (camera: 'selfie' | 'rear' | 'current' | 'off'), notes/append (text: the exact line to write), notify/show (text: the spoken done-line)] } — and the foundation executes exactly that when the countdown finishes: the Timer tab minimizes itself, the scripted camera snaps the proof photo, Notes writes the scripted line with the photo pinned, note + photo delivered together like a notification), set (seconds: set without starting), stopwatch (start a count-up stopwatch), pause, reset, read (hear the time showing), armChain / disarmChain (arm or withdraw the Notes + proof handoff on the showing timer)",
    slots: { html: TIMER_HTML, css: TIMER_CSS, js: TIMER_JS },
  },
  {
    id: "weather",
    glyph: "🌦️",
    color: "#38bdf8",
    anim: "sway",
    name: "Weather",
    blurb: "your location, AR · tap to open",
    agentOps:
      "check / refresh (the app fetches the live your location weather itself and shows it — current conditions and the next days), read (hear the conditions it is currently showing)",
    slots: { html: WEATHER_HTML, css: WEATHER_CSS, js: WEATHER_JS },
  },
  {
    id: "media",
    glyph: "▶️",
    color: "#f472b6",
    anim: "bob",
    name: "Media",
    blurb: "Built in · tap to open",
    agentOps:
      "load (url: a YouTube or Vimeo link — Media converts it to an embed and plays it; only ever a link the user gave or an embed URL the app itself handed you in a video follow-up, never one you invent), open (open the file picker so the user can pick an image, video, or audio file from their device to display or play), stop (clear Media), analyze (analyze the file the user opened — ONLY when the user asks, never on open; the app grabs the stills itself and the write-up lands in Media's analysis panel), ask (text: the user's question about the opened file, in their own words — the app answers it in the panel), read (report the latest analysis text)",
    slots: { html: VIDEO_HTML, css: VIDEO_CSS, js: VIDEO_JS },
  },
];
