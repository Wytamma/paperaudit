'use strict';
const $ = id => document.getElementById(id);
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const labels = {confirmed: 'Confirmed', inconclusive: 'Inconclusive', rejected: 'Rejected', pending: 'Pending'};
const choices = document.querySelectorAll('[data-choice]');
const reviews = new Map();
const dirty = new Map();
const numbers = new Map();
let data, current, visible, page, saving = false, timer;
const review = item => reviews.get(item.id) || {decision: '', note: ''};
const state = item => review(item).decision || 'pending';
const locationOf = f => f.file + (f.line_start ? `:${f.line_start}${f.line_end > f.line_start ? '–' + f.line_end : ''}` : f.csv_row ? ` · row ${f.csv_row}` : '');
const verifier = f => [f.verdict, f.reason, f.changed && f.changed !== 'nothing' ? f.changed : ''].filter(Boolean).join(' · ');
const press = (button, on) => button.setAttribute('aria-pressed', String(on));
function fail(message) {
  $('error').textContent = message;
  $('error').hidden = false;
}

// Serialize writes, retaining edits made during an in-flight request.
async function save() {
  if (saving) return;
  saving = true;
  try {
    for (const [id, entry] of dirty) {
      const response = await fetch('review', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({id, ...entry}), keepalive: true});
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      if (dirty.get(id) === entry) dirty.delete(id);
    }
    $('saved').textContent = 'Saved locally';
    $('error').hidden = true;
  } catch (error) {
    $('saved').textContent = 'Not saved';
    fail(`Could not save review.json (${error.message}). Keep this tab open and edit again to retry.`);
  } finally {
    saving = false;
    if (dirty.size && $('error').hidden) save();
  }
}
function update(change) {
  const entry = {...review(current), ...change};
  reviews.set(current.id, entry);
  dirty.set(current.id, entry);
  $('saved').textContent = 'Saving…';
  clearTimeout(timer);
  if ('decision' in change) save();
  else timer = setTimeout(save, 300);
}
window.addEventListener('beforeunload', event => {
  if (dirty.size) { save(); event.preventDefault(); event.returnValue = true; }
});
$('notes').oninput = () => update({note: $('notes').value});
$('notes').onblur = () => { if (dirty.size) save(); };

// Every search term must occur in the finding's text, metadata, verdict or reviewer note.
const fold = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const searchText = new Map();
function haystack(f) {
  if (!searchText.has(f)) {
    searchText.set(f, fold([f.id, f.title, f.category, f.topic, f.status, f.severity, f.confidence, locationOf(f),
      f.paper_ref, f.quote, f.claim, f.concern, f.resolution, verifier(f), f.check_script].filter(Boolean).join('\n')));
  }
  return searchText.get(f);
}
function matches(f) {
  const filter = $('filter').value;
  if (filter !== 'all' && state(f) !== filter) return false;
  const terms = fold($('search').value).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const text = `${haystack(f)}\n${fold(review(f).note)}`;
  return terms.every(term => text.includes(term));
}
// High before low; ties fall back to the other rating, then audit order (toSorted is stable).
const rank = {high: 0, medium: 1, low: 2};
const sortKeys = {severity: ['severity', 'confidence'], confidence: ['confidence', 'severity']};
function ordered(findings) {
  const keys = sortKeys[$('sort').value];
  if (!keys) return findings;
  return findings.toSorted((a, b) => keys.reduce((diff, key) => diff || (rank[a[key]] ?? 3) - (rank[b[key]] ?? 3), 0));
}
// Reload the detail panes only when filtering changes the selected finding.
function refine() {
  const before = current;
  showList();
  if (current && current !== before) choose(current);
  else document.querySelector('.item[aria-current=true]')?.scrollIntoView({block:'nearest', inline:'nearest'});
}

function showList() {
  const all = data.findings;
  const done = all.filter(f => review(f).decision).length;
  $('total').textContent = `${done} / ${all.length} reviewed`;
  $('bar').max = all.length || 1;
  $('bar').value = done;
  visible = ordered(all.filter(matches));
  $('count').textContent = visible.length;
  if (!visible.includes(current)) current = visible[0];
  const list = $('list');
  list.replaceChildren();
  for (const f of visible) {
    const btn = make('button', null, 'item');
    const heading = make('span', null, 'rowTitle');
    const dot = make('span', null, `dot ${f.severity}`);
    dot.title = `Severity: ${f.severity}`;
    heading.append(dot, make('b', numbers.get(f)), make('span', f.title));
    const meta = make('span', `${f.category} · ${f.confidence} conf.`, 'meta');
    if (review(f).decision) meta.append(make('strong', labels[state(f)]));
    if (f.status === 'question') meta.append(make('strong', 'Question'));
    btn.append(heading, meta);
    btn.setAttribute('aria-current', String(current === f));
    btn.onclick = () => choose(f);
    list.append(btn);
  }
  $('detail').hidden = Boolean(!current);
  $('empty').hidden = Boolean(current);
  $('empty').textContent = all.length ? 'No findings match this search or filter.' : 'No findings in this audit.';
}
function choose(f) {
  if (f) current = f;
  if (f && !matches(f)) {
    $('filter').value = 'all';
    $('search').value = '';
  }
  showList();
  if (!current) return;
  document.querySelector('.item[aria-current=true]').scrollIntoView({block:'nearest', inline:'nearest'});
  const item = current;
  $('title').textContent = item.title;
  $('kind').replaceChildren(make('span', null, `dot ${item.severity}`), `${item.category} · ${item.status} · ${item.topic}`);
  $('claimLabel').textContent = item.file.endsWith('.pdf') ? 'In the paper' : 'Observed evidence';
  for (const field of ['claim', 'concern', 'resolution']) $(field).textContent = item[field];
  $('verification').hidden = !item.verdict;
  $('verdict').textContent = verifier(item);
  $('support').textContent = [item.check_script && `Check: ${item.check_script}`, item.url_retrieved_at && `Retrieved: ${item.url_retrieved_at}`].filter(Boolean).join(' · ');
  $('links').replaceChildren();
  for (const id of item.cross_refs || []) {
    const target = data.findings.find(x => x.id === id || x.id_local === id);
    if (target) {
      const link = make('button', id);
      link.onclick = () => choose(target);
      $('links').append(link);
    } else $('links').append(`${id} `);
  }
  $('severity').textContent = `Severity · ${item.severity}`;
  $('severity').className = item.severity;
  $('confidence').textContent = `Confidence · ${item.confidence}`;
  $('notes').value = review(item).note;
  for (const button of choices) press(button, review(item).decision === button.dataset.choice);
  for (const panel of document.querySelectorAll('.analysis, .decision')) panel.scrollTop = 0;
  showSource(!item.source);
  $('ref').textContent = item.paper_ref || 'No paper reference';
  $('ref').title = $('ref').textContent;
  $('paperView').classList.remove('zoomed');
  showPage(item.page);
}
function decide(decision) {
  if (!current) return;
  const previous = current;
  update({decision: review(current).decision === decision ? '' : decision});
  showList();
  if (current !== previous) choose(current);
  else for (const button of choices) press(button, button.dataset.choice === review(current).decision);
}
for (const button of choices) button.onclick = () => decide(button.dataset.choice);
$('filter').onchange = refine;
$('sort').onchange = refine;
$('search').oninput = refine;
$('search').onkeydown = event => {
  if (event.key === 'Escape' && $('search').value) {
    $('search').value = '';
    refine();
  } else if (event.key === 'Escape' || event.key === 'Enter') {
    $('search').blur();
  }
};

const grammars = new Map();
for (const [language, extensions] of Object.entries({
  python: 'py pyi pyw', r: 'r', julia: 'jl', matlab: 'm', fortran: 'f f90 f95 f03 f08',
  c: 'c h', cpp: 'cc cpp cxx hpp hxx cu cuh', csharp: 'cs', java: 'java', kotlin: 'kt kts',
  scala: 'scala', go: 'go', rust: 'rs', zig: 'zig', swift: 'swift', ruby: 'rb', perl: 'pl pm',
  javascript: 'js mjs cjs', typescript: 'ts mts cts', jsx: 'jsx', tsx: 'tsx', lua: 'lua',
  bash: 'sh bash zsh', powershell: 'ps1', sql: 'sql', makefile: 'makefile mk', docker: 'dockerfile',
  json: 'json jsonl ipynb', yaml: 'yaml yml', toml: 'toml', ini: 'ini', markdown: 'md markdown',
  markup: 'html htm xml svg', css: 'css', latex: 'tex', diff: 'diff patch',
})) {
  for (const extension of extensions.split(' ')) grammars.set(extension, language);
}

function renderCode(code, file, quote, source) {
  const language = grammars.get(file.split(/[/.]/).pop().toLowerCase());
  const grammar = language && window.Prism?.languages[language];
  let index = 0;
  function nextLine() {
    const number = source.first + index++;
    const cited = number >= source.start && number <= source.end;
    const row = make('span', null, cited ? 'line cited' : 'line');
    row.append(make('em', number));
    code.append(row);
    return row;
  }

  // Tokenize the whole snippet so multiline strings and comments retain their scope.
  // Only insert text nodes: the audited code may itself be HTML or contain scripts.
  let row = source ? nextLine() : code;
  function append(token, type) {
    if (Array.isArray(token)) {
      for (const child of token) append(child, type);
    } else if (typeof token !== 'string') {
      append(token.content, token.type);
    } else if (source && token.includes('\n')) {
      const parts = token.split('\n');
      for (let i = 0; i < parts.length; i++) {
        if (i) row = nextLine();
        if (parts[i]) append(parts[i], type);
      }
    } else if (token) {
      row.append(type ? make('span', token, `syntax-${type}`) : token);
    }
  }
  const text = source ? source.lines.join('\n') : quote;
  append(grammar && text.length <= 65536 ? Prism.tokenize(text, grammar) : text);
}

function showSource(quote) {
  const source = current.source;
  const code = $('code');
  const status = $('sourceStatus');
  $('filename').textContent = locationOf(current);
  $('filename').title = locationOf(current);
  $('toggleQuote').hidden = !source;
  $('toggleQuote').textContent = quote ? 'Context' : 'Quote';
  $('toggleQuote').onclick = () => showSource(!quote);
  code.classList.toggle('quote', quote);
  code.replaceChildren();
  code.scrollTop = code.scrollLeft = 0;
  status.classList.remove('warn');
  status.hidden = false;
  renderCode(code, current.file, current.quote, quote ? null : source);
  if (quote) {
    status.textContent = source ? 'Original audit quote' : 'Audit quote only · no local source context';
    return;
  }
  const match = source.comparison;
  status.classList.toggle('warn', match.kind === 'different' || match.kind === 'incomplete');
  status.textContent = {
    excerpt: `Excerpt matches ${match.start === match.end ? `line ${match.start}` : `lines ${match.start}–${match.end}`} within citation`,
    different: 'Quote differs from local lines · compare with Quote',
    incomplete: 'Incomplete source range · cannot compare quote',
  }[match.kind] || '';
  status.hidden = !status.textContent;
  const first = code.querySelector('.cited');
  if (first) code.scrollTop = first.getBoundingClientRect().top - code.getBoundingClientRect().top - code.clientHeight * .32;
}

async function showText(path) {
  const view = $('paperView');
  try {
    const response = await fetch(path + '.txt');
    const text = response.ok ? await response.text() : '';
    if (view.dataset.path !== path) return;
    view.replaceChildren(text ? make('pre', text) : 'Preview unavailable. Check the original paper.');
  } catch {
    if (view.dataset.path === path) view.textContent = 'Could not load paper text.';
  }
}
function focusHighlight() {
  const view = $('paperView');
  const mark = view.querySelector('svg:not([hidden]) g');
  if (!mark) return;
  const box = mark.getBoundingClientRect();
  const frame = view.getBoundingClientRect();
  view.scrollTop += box.top - frame.top - view.clientHeight * .33;
  view.scrollLeft += box.left - frame.left - Math.max(0, (view.clientWidth - box.width) / 2);
}

function renderPaper(view, img) {
  const sheet = make('div', null, 'paperSheet');
  sheet.append(img);
  const highlight = page === current.page && current.highlight;
  if (highlight) {
    const ns = 'http://www.w3.org/2000/svg';
    const overlay = document.createElementNS(ns, 'svg');
    overlay.setAttribute('viewBox', '0 0 1 1');
    overlay.setAttribute('preserveAspectRatio', 'none');
    overlay.setAttribute('aria-hidden', 'true');
    const region = document.createElementNS(ns, 'g');
    overlay.append(region);
    for (const [x, y, width, height] of highlight.rects) {
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', x - .002);
      rect.setAttribute('y', y - .001);
      rect.setAttribute('width', width + .004);
      rect.setAttribute('height', height + .002);
      region.append(rect);
    }
    overlay.toggleAttribute('hidden', $('highlight').getAttribute('aria-pressed') !== 'true');
    sheet.append(overlay);
    $('highlight').hidden = false;
    $('match').textContent = `${current.match} · ${highlight.kind}`;
  }
  view.replaceChildren(sheet);
  focusHighlight();
}

$('highlight').onclick = () => {
  const overlay = $('paperView').querySelector('svg');
  const hidden = overlay.toggleAttribute('hidden');
  press($('highlight'), !hidden);
  if (!hidden) focusHighlight();
};

function showPage(number) {
  const doc = current.doc;
  const paper = data.papers[doc];
  const view = $('paperView');
  page = Math.max(1, Math.min(paper.count || 1, Math.trunc(number) || 1));
  const path = `${doc}/${page}`;
  view.dataset.path = path;
  $('highlight').hidden = true;
  $('pdf').hidden = !paper.pdf;
  $('pdf').href = `${doc}.pdf#page=${page}`;
  $('match').textContent = paper.count ? (page === current.page ? current.match : 'Manual page') : 'No page preview';
  $('page').value = page;
  $('page').max = paper.count || 1;
  $('page').disabled = paper.count < 2;
  $('pages').textContent = `/ ${paper.count || '–'}`;
  $('prev').disabled = page <= 1;
  $('next').disabled = page >= paper.count;
  $('zoom').hidden = !paper.preview;
  $('zoom').textContent = view.classList.contains('zoomed') ? 'Fit' : 'Zoom';
  view.scrollTop = view.scrollLeft = 0;
  if (!paper.count) {
    view.textContent = paper.pdf ? 'Open the PDF to inspect the cited material.' : 'Add paper.pdf or paper_text.txt to this audit for a preview.';
    return;
  }
  view.textContent = 'Loading page…';
  if (!paper.preview) return showText(path);
  const img = make('img');
  img.alt = `${doc}, page ${page}`;
  img.onload = () => { if (view.dataset.path === path) renderPaper(view, img); };
  img.onerror = () => { if (view.dataset.path === path) { $('zoom').hidden = true; showText(path); } };
  img.onclick = () => $('zoom').click();
  img.src = path + '.png';
}
$('prev').onclick = () => showPage(page - 1);
$('next').onclick = () => showPage(page + 1);
$('page').onchange = () => showPage(Number($('page').value));
$('zoom').onclick = () => {
  const zoomed = $('paperView').classList.toggle('zoomed');
  $('zoom').textContent = zoomed ? 'Fit' : 'Zoom';
  focusHighlight();
};

// Use the same content for the report preview and the Markdown download.
function report() {
  const summary = $('summary');
  summary.replaceChildren();
  const lines = [];
  let parent = summary;
  function block(tag, value) {
    parent.append(make(tag, value));
    if (tag === 'pre') {
      const fence = '`'.repeat(Math.max(3, ...(value.match(/`+/g) || []).map(s => s.length + 1)));
      lines.push(fence, value.trimEnd(), fence, '');
    } else {
      const prefix = tag.startsWith('h') ? '#'.repeat(Number(tag[1])) + ' ' : '';
      lines.push(prefix + value.replace(/[\\`*_<>\[\]#|]/g, '\\$&'), '');
    }
  }
  block('h1', `Referee report · ${data.title}`);
  block('p', `${$('total').textContent} · ${data.input}. Decisions are human assessments of candidate discrepancies, not verdicts on the paper.`);
  for (const [key, label] of Object.entries(labels)) {
    const items = data.findings.filter(f => state(f) === key);
    parent = summary;
    block('h2', `${label} (${items.length})`);
    for (const f of items) {
      parent = make('section');
      summary.append(parent);
      block('h3', f.title);
      block('p', `${f.id} · ${f.category} · ${f.status} · Severity: ${f.severity} · Confidence: ${f.confidence}`);
      block('p', [locationOf(f), f.paper_ref, f.check_script].filter(Boolean).join(' · '));
      block('pre', f.quote);
      block('p', `Observation: ${f.claim}`);
      block('p', `Concern: ${f.concern}`);
      block('p', `Suggested resolution: ${f.resolution}`);
      if (f.verdict) block('p', `Verifier: ${verifier(f)}`);
      if (review(f).note) block('p', `Reviewer: ${review(f).note}`);
    }
  }
  return lines.join('\n');
}
function reportMode(active) {
  $('workspace').hidden = active;
  $('report').hidden = !active;
  press($('findingsTab'), !active);
  press($('reportTab'), active);
  if (active) report();
  else choose(current);
}
function original(active) {
  $('summary').hidden = active;
  $('audit').hidden = !active;
  press($('refereeTab'), !active);
  press($('auditTab'), active);
}
$('reportTab').onclick = () => reportMode(true);
$('findingsTab').onclick = () => reportMode(false);
$('refereeTab').onclick = () => original(false);
$('auditTab').onclick = () => original(true);
$('export').onclick = () => {
  const link = make('a');
  link.href = URL.createObjectURL(new Blob([report()], {type:'text/markdown;charset=utf-8'}));
  link.download = 'referee-report.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
function enableResize(handle) {
  const grid = handle.parentElement;
  const pane = handle.previousElementSibling;
  const horizontal = handle.getAttribute('aria-orientation') === 'horizontal';
  const axis = horizontal ? 'clientY' : 'clientX';
  const dimension = horizontal ? 'offsetHeight' : 'offsetWidth';
  const keys = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
  const key = `paperaudit.split.${pane.id}`;
  handle.title = 'Drag or use arrow keys to resize · Double-click or press Enter to reset';
  let drag;
  try {
    const saved = Number(localStorage.getItem(key));
    if (saved > 0 && saved < 100) grid.style.setProperty('--split', `${saved}%`);
  } catch { /* Browser storage is optional. */ }

  function bounds() {
    const style = getComputedStyle(grid);
    const size = grid[dimension];
    return {size, min: parseFloat(style.getPropertyValue('--before')),
            max: size - handle[dimension] - parseFloat(style.getPropertyValue('--after'))};
  }
  function move(px, {size, min, max}) {
    grid.style.setProperty('--split', `${100 * Math.max(min, Math.min(px, max)) / size}%`);
  }
  function finish() {
    const value = grid.style.getPropertyValue('--split');
    try {
      if (value) localStorage.setItem(key, parseFloat(value));
      else localStorage.removeItem(key);
    } catch { /* Keep the layout for this tab even without storage. */ }
    if (pane.id !== 'analysis') focusHighlight();
  }
  function reset() {
    grid.style.removeProperty('--split');
    finish();
  }
  new ResizeObserver(() => {
    if (!handle[dimension]) return;
    const {size, min, max} = bounds();
    handle.setAttribute('aria-valuemin', Math.round(min * 100 / size));
    handle.setAttribute('aria-valuemax', Math.round(max * 100 / size));
    handle.setAttribute('aria-valuenow', Math.round(pane[dimension] * 100 / size));
  }).observe(pane);

  handle.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    handle.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, offset: event[axis] - pane[dimension], ...bounds()};
    handle.classList.add('dragging');
  };
  handle.onpointermove = event => {
    if (drag?.id === event.pointerId) move(event[axis] - drag.offset, drag);
  };
  handle.onlostpointercapture = event => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    handle.classList.remove('dragging');
    finish();
  };
  handle.ondblclick = reset;
  handle.onkeydown = event => {
    if (event.key === 'Enter') return reset();
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    move(pane[dimension] + (event.key === keys[0] ? -16 : 16), bounds());
    finish();
  };
}
document.querySelectorAll('.divider').forEach(enableResize);

// The system theme applies until the reviewer picks the other one.
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const systemTheme = () => darkQuery.matches ? 'dark' : 'light';
const activeTheme = () => document.documentElement.dataset.theme || systemTheme();
function showTheme() {
  const dark = activeTheme() === 'dark';
  press($('theme'), dark);
  // SVG elements lack the `hidden` property; set the attribute.
  $('moon').toggleAttribute('hidden', dark);
  $('sun').toggleAttribute('hidden', !dark);
}
$('theme').onclick = () => {
  const next = activeTheme() === 'dark' ? 'light' : 'dark';
  const follow = next === systemTheme();
  if (follow) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  try {
    if (follow) localStorage.removeItem('paperaudit.theme');
    else localStorage.setItem('paperaudit.theme', next);
  } catch { /* The choice still applies to this tab. */ }
  showTheme();
};
darkQuery.addEventListener('change', showTheme);
showTheme();

document.addEventListener('keydown', event => {
  if ($('workspace').hidden || event.ctrlKey || event.altKey || event.metaKey || event.repeat ||
      event.target.matches('textarea, input, select')) return;
  if (event.key === '/') {
    event.preventDefault();
    $('search').select();
    return;
  }
  if (!current) return;
  const key = event.key.toLowerCase();
  if (key === 'j' || key === 'k') {
    const next = visible[visible.indexOf(current) + (key === 'j' ? 1 : -1)];
    if (next) choose(next);
  } else if (['c','x','i'].includes(key)) decide({c:'confirmed', x:'rejected', i:'inconclusive'}[key]);
});
async function load() {
  const response = await fetch('data');
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  data = await response.json();
  data.findings.forEach((f, i) => numbers.set(f, String(i + 1).padStart(2, '0')));
  for (const [id, entry] of Object.entries(data.reviews)) reviews.set(id, {note:entry.note, decision:entry.decision});
  $('paperTitle').textContent = $('paperTitle').title = data.title;
  document.title = `${data.title} · PaperAudit`;
  $('origin').textContent = [data.repo, data.input].filter(Boolean).join(' / ');
  $('audit').textContent = data.audit;
  $('auditTab').hidden = !data.audit;
  choose();
}
load().catch(error => fail(`Could not load audit: ${error.message}`));
