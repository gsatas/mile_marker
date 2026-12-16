/* Stats tab: your Smashrun runs from the local copy kept by run_smooth (/api/runs).
   Separate from the plan: it never reads or changes plans, and the plan code doesn't call into it
   beyond MileStats.show() when the tab opens. */
(function () {
  'use strict';
  const MILE = 1609.344, FT = 0.3048;
  const UNIT_KEY = 'mile-marker-stats-unit', RANGE_KEY = 'mile-marker-stats-range';
  const el = () => document.getElementById('v-stats');

  const st = {
    index: null, loadError: '', loading: false,
    sync: null, syncError: '', tokenExpired: false, syncNote: '', timer: null,
    unit: readUnit(), range: readRange(), sort: { key: 'start', dir: -1 }, runId: null,
    page: null, ach: null, achError: '', achLoading: false, achFilter: 'all',
    shoes: null, shoesError: '', shoeEdit: null, shoeFormError: '',
    training: null, trError: '', trLoading: false, open: readOpen()
  };

  /* Where you came from: the pages visited this tab, so a run's or an achievement's back link
     returns there (the installed app has no back button). Each history entry is stamped with its
     place in the trail, so going back (or forward) is told apart from following a link to the page
     you were just on. Kept in sessionStorage so a reload doesn't forget it. Registered before the
     page's own hashchange listener, so it's current when the page renders. */
  const TRAIL_KEY = 'mile-marker-trail';
  const here = () => location.hash || '#training';
  let trail = [], trailAt = 0;
  try { trail = JSON.parse(sessionStorage.getItem(TRAIL_KEY) || '[]'); } catch (e) { trail = []; }
  function stamp(i) { history.replaceState({ ...(history.state || {}), mmTrail: i }, ''); }
  function known() { const i = history.state && history.state.mmTrail; return Number.isInteger(i) && i < trail.length ? i : null; }
  function save() { try { sessionStorage.setItem(TRAIL_KEY, JSON.stringify(trail)); } catch (e) { /* convenience only */ } }
  /* On load: pick up where this entry was, or start a fresh trail. */
  if (known() !== null) { trailAt = known(); trail[trailAt] = here(); } else { trail = [here()]; trailAt = 0; stamp(0); save(); }
  window.addEventListener('hashchange', () => {
    if (known() !== null) { trailAt = known(); trail[trailAt] = here(); return; }     /* back or forward to an entry we've seen */
    trailAt += 1; trail.length = trailAt; trail[trailAt] = here(); stamp(trailAt); save();
  });
  function placeName(h) {
    /* #achievements/<id> and #runs/<id> (and the old #stats/... forms) */
    h = h.replace(/^#stats\/(achievements|\d)/, (_, x) => (x === 'achievements' ? '#achievements' : `#runs/${x}`));
    if (h === '#achievements') return 'Achievements';
    if (h === '#runs') return 'All runs';
    const sub = h.startsWith('#achievements/') ? h.slice(1) : h.startsWith('#runs/') ? h.slice(6) : h.replace(/^#stats\/?/, '');
    if (!h.startsWith('#stats') && !h.startsWith('#achievements/') && !h.startsWith('#runs/'))
      return { '#training': 'Training', '#smooth': 'Smooth', '#settings': 'Settings' }[h] || 'Back';
    if (!sub) return 'Stats';
    if (sub === 'shoes') return 'Shoes';
    const achM = /^achievements\/([\w-]{1,64})$/.exec(sub);
    if (achM) { const a = st.ach && achList().find(x => x.id === achM[1]); return a ? a.name : 'Achievement'; }
    if (/^\d{1,12}$/.test(sub)) {
      const id = Number(sub), r = runs().find(x => x.id === id) || ((st.index && st.index.runs) || []).find(x => x.id === id);
      return r ? `${runDay(r.date)} run` : 'Run';
    }
    return 'Back';
  }
  /* Back to the previous page if there is one, otherwise to fallback. */
  function backLink(fallback, fallbackLabel) {
    const prev = trailAt > 0 ? trail[trailAt - 1] : null;
    if (!prev) return `<a class="back" href="${fallback}">← ${esc(fallbackLabel)}</a>`;
    return `<a class="back" href="${esc(prev)}" data-back>← ${esc(prev === fallback ? fallbackLabel : placeName(prev))}</a>`;
  }
  /* history.back() rather than following the link, so history doesn't grow with every back. */
  document.addEventListener('click', e => {
    const a = e.target.closest('a[data-back]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    history.back();
  });

  /* ---------- Helpers (own copies, so this file stands alone) ---------- */
  /* Folded cards: which are open, per device. */
  function readOpen() { try { return new Set(JSON.parse(localStorage.getItem('mile-marker-stats-open') || '[]')); } catch (e) { return new Set(); } }
  function saveOpen() { try { localStorage.setItem('mile-marker-stats-open', JSON.stringify([...st.open])); } catch (e) { /* per-device convenience only */ } }
  /* A card folded to its title (and a one-line summary) until the title is clicked. */
  const fold = (id, title, teaser, body, cls = '') => `<details class="fold ${cls}" data-fold="${id}" ${st.open.has(id) ? 'open' : ''}>
      <summary><h2>${title}</h2>${teaser ? `<span class="muted small teaser">${teaser}</span>` : ''}</summary>
      <div class="chart-card">${body}</div></details>`;
  function readUnit() { try { return localStorage.getItem(UNIT_KEY) === 'km' ? 'km' : 'mi'; } catch (e) { return 'mi'; } }
  function readRange() { try { return localStorage.getItem(RANGE_KEY) || 'since'; } catch (e) { return 'since'; } }
  function saveRange(v) { try { localStorage.setItem(RANGE_KEY, v); } catch (e) { /* per-device convenience only */ } }
  function saveUnit(u) { try { localStorage.setItem(UNIT_KEY, u); } catch (e) { /* per-device convenience only */ } }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const toUtc = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const fromUtc = ms => new Date(ms).toISOString().slice(0, 10);
  const addDays = (iso, n) => fromUtc(toUtc(iso) + n * 864e5);
  const monday = iso => addDays(iso, -((new Date(toUtc(iso)).getUTCDay() + 6) % 7));
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtDate = (iso, opts) => new Date(toUtc(iso)).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
  /* A run's date, with the year when it isn't this year. */
  const runDay = (iso, weekday = 'short') => fmtDate(iso, { ...(weekday ? { weekday } : {}), month: 'short', day: 'numeric',
    ...(iso.slice(0, 4) !== String(new Date().getFullYear()) ? { year: 'numeric' } : {}) });
  const one = n => { const r = Math.round(n * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };
  const two = n => (Math.round(n * 100) / 100).toFixed(2);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const clock = s => { const r = Math.round(s), h = Math.floor(r / 3600), m = Math.floor(r / 60) % 60; return h ? `${h}:${pad(m)}:${pad(r % 60)}` : `${m}:${pad(r % 60)}`; };
  const hours = s => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${pad(m % 60)}m` : `${m} min`; };
  const unitM = () => (st.unit === 'km' ? 1000 : MILE);
  const dist = m => m / unitM();
  const paceOf = (secs, m) => (m > 0 && secs > 0 ? secs / dist(m) : null);
  const fmtPace = s => { if (s == null) return '–'; const r = Math.round(s); return `${Math.floor(r / 60)}:${pad(r % 60)}`; };
  const fmtElev = m => (m == null ? '–' : String(Math.round(st.unit === 'km' ? m : m / FT)));
  const fmtTemp = c => (c == null ? '–' : `${Math.round(st.unit === 'km' ? c : c * 9 / 5 + 32)}°`);
  /* Smashrun's temperature, or else the one looked up from Open-Meteo (row.wx, in °F). */
  const tempOf = r => (r.temperature_c != null ? r.temperature_c : r.wx && r.wx.temp_f != null ? (r.wx.temp_f - 32) * 5 / 9 : null);
  /* WMO weather codes, most notable first. */
  const SKY = [[[95, 96, 99], 'thunderstorm'], [[71, 73, 75, 77, 85, 86], 'snow'], [[61, 63, 65, 66, 67], 'rain'],
    [[80, 81, 82], 'showers'], [[51, 53, 55, 56, 57], 'drizzle'], [[45, 48], 'fog'], [[3], 'overcast'],
    [[2], 'partly cloudy'], [[1], 'mostly clear'], [[0], 'clear']];
  const skyOf = codes => (SKY.find(([cs]) => cs.some(c => (codes || []).includes(c))) || [null, ''])[1];
  function ago(iso) {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (!(s >= 0)) return '';
    if (s < 90) return 'just now';
    if (s < 5400) return `${Math.round(s / 60)} minutes ago`;
    if (s < 129600) return `${Math.round(s / 3600)} hours ago`;
    return `on ${new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  }
  async function api(path, opts) {
    let res;
    try { res = await fetch(`api/${path}`, { cache: 'no-store', ...opts }); }
    catch (e) { throw new Error('The server could not be reached.'); }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`);
    return body;
  }

  /* ---------- Data ---------- */
  const runs = () => ((st.index && st.index.runs) || []).filter(r => !r.removed && r.distance_m > 0);
  /* The run list and pace chart show a range: since the sync start (the comeback), all runs, or one year.
     The weekly chart and the tiles have their own windows. */
  function ranges(list) {
    const since = st.index && st.index.since, years = [...new Set(list.map(r => r.date.slice(0, 4)))].sort().reverse();
    const out = [];
    if (since && list.some(r => r.date < since)) out.push(['since', `Since ${fmtDate(since, { month: 'short', day: 'numeric', year: 'numeric' })}`]);
    out.push(['all', 'All runs']);
    if (years.length > 1) years.forEach(y => out.push([y, y]));
    return out;
  }
  function inRange(list) {
    const opts = ranges(list), key = opts.some(([k]) => k === st.range) ? st.range : opts[0][0];
    const since = st.index && st.index.since;
    const shown = key === 'since' ? list.filter(r => r.date >= since) : key === 'all' ? list : list.filter(r => r.date.startsWith(key));
    const select = opts.length > 1 ? `<label class="range-pick"><select data-stats="range" aria-label="Runs to show">${opts.map(([k, l]) => `<option value="${k}" ${k === key ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : '';
    const label = key === 'since' ? ` since ${fmtDate(since, { month: 'short', day: 'numeric', year: 'numeric' })}` : key === 'all' ? '' : ` in ${key}`;
    return { key, shown, select, label };
  }

  async function load() {
    st.loading = true;
    try { st.index = await api('runs'); st.loadError = ''; }
    catch (e) { st.loadError = e.message; }
    st.loading = false;
    render();
  }
  async function checkSync() {
    try {
      const job = await api('runs/sync');
      if (job.status === 'queued' || job.status === 'running') { st.sync = job; poll(); }
    } catch (e) { /* the load error already says the service is down */ }
  }
  async function syncNow() {
    st.syncError = ''; st.syncNote = ''; st.tokenExpired = false;
    try { st.sync = await api('runs/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); }
    catch (e) { st.syncError = e.message; render(); return; }
    render();
    poll();
  }
  function poll() {
    clearTimeout(st.timer);
    st.timer = setTimeout(async () => {
      let job;
      try { job = await api('runs/sync'); }
      catch (e) { st.sync = null; st.syncError = e.message; render(); return; }
      st.sync = job;
      if (job.status === 'queued' || job.status === 'running') { render(); poll(); return; }
      st.sync = null;
      if (job.status === 'error') {
        st.syncError = job.error || 'The sync failed.';
        st.tokenExpired = !!job.token_expired;
      } else if (job.result) {
        st.syncNote = syncSummary(job.result);
        details.clear();
        if (st.runId) loadRun(st.runId);   // a run page waiting on this sync
        st.ach = null; loadAch();
        st.training = null; loadTraining();
        if (job.result.earned && job.result.earned.length) showEarned(job.result.earned);
      }
      await load();
    }, 900);
  }
  /* Pop-up after a sync: the achievement levels its new runs earned (worked out by run_smooth). */
  function showEarned(list) {
    let d = document.getElementById('ach-pop');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'ach-pop';
      d.setAttribute('aria-labelledby', 'ach-pop-title');
      d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close], a')) d.close(); });
      document.body.appendChild(d);
    }
    const items = list.slice(0, 8).map(a => `<li class="ach got"><h3>${esc(a.name)}</h3><p class="small">${esc(a.description)}</p>
      <span class="small">${a.levels > 1 ? `Level ${a.level} of ${a.levels} · ` : ''}<a href="#runs/${a.run}">${esc(runDay(a.date))}</a></span></li>`).join('');
    const more = list.length > 8 ? `<p class="muted small">And ${plural(list.length - 8, 'more')}.</p>` : '';
    d.innerHTML = `<div class="sheet ach-pop"><h2 id="ach-pop-title">${list.length === 1 ? 'Achievement earned' : `${list.length} achievements earned`}</h2>
      <ul>${items}</ul>${more}
      <div class="sheet-actions"><a class="btn" href="#achievements">See all achievements</a><button class="btn primary" type="button" data-close>Nice</button></div></div>`;
    if (!d.open) d.showModal();
    d.querySelector('[data-close]').focus();
  }
  function syncSummary(r) {
    const parts = [];
    if (r.new.length) parts.push(plural(r.new.length, 'new run'));
    if (r.updated.length) parts.push(`${plural(r.updated.length, 'run')} updated`);
    if (r.removed.length) parts.push(`${plural(r.removed.length, 'run')} no longer on Smashrun`);
    let s = parts.length ? `${parts.join(', ')}.` : 'Already up to date.';
    if (r.not_fetched) s += ` ${plural(r.not_fetched, 'run')} left; sync again in an hour for the rest.`;
    return s;
  }

  /* Totals for runs with dates in [from, to]. */
  function totals(list, from, to) {
    const rs = list.filter(r => r.date >= from && r.date <= to);
    return { n: rs.length, m: rs.reduce((a, r) => a + r.distance_m, 0), s: rs.reduce((a, r) => a + r.duration_s, 0) };
  }
  /* This week/month/year so far, each against the same stretch of the one before. */
  function periods(list, t, since) {
    const [y, mo, d] = t.split('-').map(Number);
    const wk = monday(t), dayOfWeek = Math.round((toUtc(t) - toUtc(wk)) / 864e5);
    const prevMonthStart = mo === 1 ? `${y - 1}-12-01` : `${y}-${pad(mo - 1)}-01`;
    const prevMonthDays = new Date(Date.UTC(y, mo - 1, 0)).getUTCDate();
    const prevMonthTo = `${prevMonthStart.slice(0, 8)}${pad(Math.min(d, prevMonthDays))}`;
    const lastYearTo = mo === 2 && d === 29 ? `${y - 1}-02-28` : `${y - 1}${t.slice(4)}`;
    const p = (label, from, to, prevFrom, prevTo, than) => ({
      label, cur: totals(list, from, to), than,
      /* No comparison with a stretch the copy doesn't cover: it would read as zero runs. */
      prev: since && prevFrom < since ? null : totals(list, prevFrom, prevTo)
    });
    return [
      p('This week', wk, t, addDays(wk, -7), addDays(wk, dayOfWeek - 7), 'last week so far'),
      p(fmtDate(t, { month: 'long' }), `${t.slice(0, 8)}01`, t, prevMonthStart, prevMonthTo, `${fmtDate(prevMonthStart, { month: 'long' })} so far`),
      p(String(y), `${y}-01-01`, t, `${y - 1}-01-01`, lastYearTo, `${y - 1} so far`),
      p('Last 30 days', addDays(t, -29), t, addDays(t, -59), addDays(t, -30), 'the 30 days before')
    ];
  }
  function weekly(list, t, since) {
    const last = monday(t);
    let first = addDays(last, -11 * 7);
    if (since && monday(since) > first) first = monday(since);
    const rows = [];
    for (let w = first; w <= last; w = addDays(w, 7)) {
      const x = totals(list, w, addDays(w, 6));
      rows.push({ mon: w, value: dist(x.m), n: x.n, s: x.s, current: w === last });
    }
    return rows;
  }

  /* ---------- Charts: small SVG, drawn after the page is in place ---------- */
  function niceScale(max, minTop) {
    max = Math.max(max, minTop || 0);
    if (!(max > 0)) return { top: 10, step: 5 };
    const rough = max / 4, mag = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= rough);
    return { top: Math.ceil(max / step) * step, step };
  }
  /* With `open`, each item also opens something: a click opens it straight away; on touch the
     first tap shows the tooltip and a second tap on the same item opens it. */
  function attachTip(host, width, items, html, open) {
    const tip = host.querySelector('.tip'), cross = host.querySelector('.cross');
    let shown = null, before = null, touch = false;
    const hide = () => { tip.hidden = true; shown = null; host.style.cursor = ''; if (cross) cross.setAttribute('visibility', 'hidden'); };
    const nearest = e => {
      const box = host.getBoundingClientRect(), px = (e.clientX - box.left) * (width / box.width);
      let best = null;
      items.forEach(it => { if (best === null || Math.abs(it.x - px) < Math.abs(best.x - px)) best = it; });
      return best && Math.abs(best.x - px) <= Math.max(24, best.reach || 0) ? best : null;
    };
    const show = e => {
      const box = host.getBoundingClientRect(), best = nearest(e);
      if (!best) return hide();
      shown = best;
      if (open) host.style.cursor = 'pointer';
      tip.innerHTML = html(best) + (open ? `<br><span class="tip-hint">${touch ? 'Tap again to open' : 'Click to open'}</span>` : '');
      tip.hidden = false;
      const scale = box.width / width, cx = best.x * scale, tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(box.width - tw, cx > box.width / 2 ? cx - tw - 12 : cx + 12))}px`;
      tip.style.top = '8px';
      if (cross) { cross.setAttribute('x1', best.x); cross.setAttribute('x2', best.x); cross.setAttribute('visibility', 'visible'); }
    };
    host.onpointermove = e => { touch = e.pointerType === 'touch'; show(e); };
    host.onpointerdown = e => { touch = e.pointerType !== 'mouse'; before = shown; show(e); };
    /* A finger lifting counts as leaving; keep the tooltip so a second tap can open the point. */
    host.onpointerleave = e => { if (e.pointerType === 'mouse' || !open) hide(); };
    if (!open) return;
    host.onclick = e => {
      const link = e.target.closest('a[data-i]');
      if (link) e.preventDefault();
      if (link && e.detail === 0) return open(items[Number(link.dataset.i)]);   // keyboard: Enter on a focused point
      const best = nearest(e);
      if (best && (!touch || before === best)) open(best);
    };
  }
  /* The tooltip for charts with a dot per run on two axes: picks the nearest dot in both directions,
     rings it (.cdot), and opens its run on a click, or on a second tap. Items are { x, y, p: { r } }. */
  function attachDotTip(host, width, items, html) {
    const tip = host.querySelector('.tip'), ring = host.querySelector('.cdot');
    const open = it => { location.hash = `runs/${it.p.r.id}`; };
    let shown = null;
    const hide = () => { tip.hidden = true; ring.setAttribute('visibility', 'hidden'); shown = null; host.style.cursor = ''; };
    const show = e => {
      const box = host.getBoundingClientRect(), k = width / box.width, px = (e.clientX - box.left) * k, py = (e.clientY - box.top) * k;
      let best = null, bd = Infinity;
      items.forEach(it => { const d = (it.x - px) ** 2 + (it.y - py) ** 2; if (d < bd) { bd = d; best = it; } });
      if (!best || bd > 28 * 28) return hide();
      shown = best; host.style.cursor = 'pointer';
      ring.setAttribute('cx', best.x); ring.setAttribute('cy', best.y); ring.setAttribute('visibility', 'visible');
      tip.innerHTML = `${html(best)}<br><span class="tip-hint">${e.pointerType === 'mouse' ? 'Click' : 'Tap again'} to open</span>`;
      tip.hidden = false;
      const cx = best.x / k, tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(box.width - tw, cx > box.width / 2 ? cx - tw - 12 : cx + 12))}px`;
      tip.style.top = '8px';
    };
    host.onpointermove = e => { if (e.pointerType === 'mouse') show(e); };
    host.onpointerleave = e => { if (e.pointerType === 'mouse') hide(); };
    host.onclick = e => {
      e.preventDefault();
      const link = e.target.closest('a[data-i]');
      if (link && e.detail === 0) return open(items[Number(link.dataset.i)]);   // keyboard: Enter on a dot
      const before = shown; show(e);
      if (shown && (before === shown || matchMedia('(hover: hover)').matches)) open(shown);
    };
  }
  function drawWeekly(host, rows) {
    const width = Math.max(260, host.clientWidth || 600), height = 220;
    const m = { l: 34, r: 8, t: 22, b: 24 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const band = pw / rows.length, { top, step } = niceScale(Math.max(0, ...rows.map(r => r.value)), 5);
    const Y = v => m.t + ph - (v / top) * ph, X = i => m.l + band * (i + 0.5);
    const every = Math.max(1, Math.ceil(44 / band)), w = Math.min(band * 0.62, 34);
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Distance run each week, in ${esc(st.unit)}">`;
    for (let v = 0; v <= top + step / 2; v += step) {
      svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${one(v)}</text>`;
    }
    rows.forEach((r, i) => {
      if (r.current) svg += `<rect x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ph}" fill="var(--sunk)"/>`;
    });
    rows.forEach((r, i) => {
      if ((rows.length - 1 - i) % every === 0) svg += `<text x="${X(i)}" y="${height - 6}" text-anchor="middle">${esc(fmtDate(r.mon, { month: 'short', day: 'numeric' }))}</text>`;
      if (r.value > 0) {
        const x = X(i) - w / 2, y = Y(r.value), h = m.t + ph - y, rad = Math.min(3, w / 2, h);
        svg += `<path d="M${x} ${m.t + ph}V${y + rad}Q${x} ${y} ${x + rad} ${y}H${x + w - rad}Q${x + w} ${y} ${x + w} ${y + rad}V${m.t + ph}Z" fill="var(--c-run)"/>`;
        if (band >= 30) svg += `<text class="value" x="${X(i)}" y="${y - 6}" text-anchor="middle">${one(r.value)}</text>`;
      }
    });
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    attachTip(host, width, rows.map((r, i) => ({ x: X(i), reach: band / 2, r })), ({ r }) =>
      `<b>Week of ${esc(fmtDate(r.mon, { month: 'short', day: 'numeric' }))}</b>${r.n ? `${one(r.value)} ${esc(st.unit)} in ${plural(r.n, 'run')}<br>${esc(hours(r.s))}` : 'No runs'}`);
  }
  /* Each run's pace, faster higher, with the pace of the last five runs together as a line. */
  function drawPace(host, list) {
    const width = Math.max(260, host.clientWidth || 600), height = 240;
    const m = { l: 44, r: 12, t: 16, b: 24 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const rs = [...list].filter(r => paceOf(r.duration_s, r.distance_m) != null).sort((a, b) => a.start.localeCompare(b.start));
    const pts = rs.map((r, i) => {
      const win = rs.slice(Math.max(0, i - 4), i + 1);
      return { r, pace: paceOf(r.duration_s, r.distance_m), avg: paceOf(win.reduce((a, x) => a + x.duration_s, 0), win.reduce((a, x) => a + x.distance_m, 0)) };
    });
    const last = toUtc(rs[rs.length - 1].date) + 864e5;
    const day0 = toUtc(rs[0].date) - 864e5, day1 = Math.max(toUtc(today()) - last < 45 * 864e5 ? toUtc(today()) : last, day0 + 8 * 864e5);
    const X = iso => m.l + ((toUtc(iso) - day0) / (day1 - day0)) * pw;
    const paces = pts.map(p => p.pace);
    const pad60 = 30, lo = Math.floor((Math.min(...paces) - pad60) / 30) * 30, hi = Math.ceil((Math.max(...paces) + pad60) / 30) * 30;
    const Y = p => m.t + ((p - lo) / (hi - lo)) * ph;   // faster (smaller) is higher
    const stepY = (hi - lo) / 30 > 8 ? 60 : 30;
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Pace of each run over time, in minutes per ${esc(st.unit)}">`;
    for (let p = Math.ceil(lo / stepY) * stepY; p <= hi; p += stepY) {
      svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(p)}" y2="${Y(p)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(p) + 4}" text-anchor="end">${fmtPace(p)}</text>`;
    }
    svg += dateTicks(day0, day1, X, width, height, m);
    if (pts.length > 1) svg += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.r.date)} ${Y(p.avg)}`).join('')}" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    pts.forEach((p, i) => {
      const label = `${runDay(p.r.date)}, ${two(dist(p.r.distance_m))} ${st.unit} at ${fmtPace(p.pace)}. Open this run`;
      const dot = p.r.is_race
        ? `<circle cx="${X(p.r.date)}" cy="${Y(p.pace)}" r="5" fill="var(--bg)" stroke="var(--c-race)" stroke-width="2.5"/>`
        : `<circle cx="${X(p.r.date)}" cy="${Y(p.pace)}" r="4.5" fill="var(--c-run)" stroke="var(--bg)" stroke-width="2"/>`;
      svg += `<a href="#runs/${p.r.id}" data-i="${i}" aria-label="${esc(label)}">${dot}</a>`;
    });
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    attachTip(host, width, pts.map(p => ({ x: X(p.r.date), p })), ({ p }) =>
      `<b>${esc(runDay(p.r.date))}${p.r.is_race ? ' · Race' : ''}</b>${two(dist(p.r.distance_m))} ${esc(st.unit)} at ${fmtPace(p.pace)}/${esc(st.unit)}<br>Last 5 runs: ${fmtPace(p.avg)}/${esc(st.unit)}${notablesOf(p.r.id).length ? `<br>${notableText(notablesOf(p.r.id)[0], p.r.date)}` : ''}`,
      ({ p }) => { location.hash = `runs/${p.r.id}`; });
  }
  /* Each run's pace against its distance, faster higher. Older runs are fainter. */
  function drawPaceDist(host, list) {
    const width = Math.max(260, host.clientWidth || 600), height = 240;
    const m = { l: 44, r: 12, t: 14, b: 26 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const pts = list.filter(r => paceOf(r.duration_s, r.distance_m) != null).sort((a, b) => a.start.localeCompare(b.start))
      .map((r, i, all) => ({ r, d: dist(r.distance_m), pace: paceOf(r.duration_s, r.distance_m), op: all.length > 1 ? (0.25 + 0.75 * i / (all.length - 1)).toFixed(2) : 1 }))
      .sort((a, b) => (a.r.is_race ? 1 : 0) - (b.r.is_race ? 1 : 0));   // races last, so runs don't cover them
    const paces = pts.map(p => p.pace), far = Math.max(...pts.map(p => p.d)), right = far * 1.04, { step } = niceScale(far);
    const lo = Math.floor((Math.min(...paces) - 15) / 30) * 30, hi = Math.ceil((Math.max(...paces) + 15) / 30) * 30;
    const X = d => m.l + (d / right) * pw, Y = p => m.t + ((p - lo) / (hi - lo)) * ph;
    const stepY = (hi - lo) / 30 > 8 ? 60 : 30;
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Pace of each run against its distance, in minutes per ${esc(st.unit)} and ${esc(st.unit)}">`;
    for (let p = Math.ceil(lo / stepY) * stepY; p <= hi; p += stepY) {
      svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(p)}" y2="${Y(p)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(p) + 4}" text-anchor="end">${fmtPace(p)}</text>`;
    }
    for (let k = 0; k * step <= right; k++) svg += `<text x="${X(k * step)}" y="${height - 6}" text-anchor="middle">${one(k * step)}${k ? '' : ` ${esc(st.unit)}`}</text>`;
    pts.forEach((p, i) => {
      const cx = X(p.d).toFixed(1), cy = Y(p.pace).toFixed(1);
      const dot = p.r.is_race ? `<circle cx="${cx}" cy="${cy}" r="5" fill="var(--bg)" stroke="var(--c-race)" stroke-width="2.5"/>`
        : `<circle cx="${cx}" cy="${cy}" r="5" fill="var(--c-run)" fill-opacity="${p.op}" stroke="var(--bg)" stroke-width="1.5"/>`;
      svg += `<a href="#runs/${p.r.id}" data-i="${i}" aria-label="${esc(`${runDay(p.r.date)}, ${two(p.d)} ${st.unit} at ${fmtPace(p.pace)}. Open this run`)}">${dot}</a>`;
    });
    svg += `<circle class="cdot" r="7.5" fill="none" stroke="var(--fg)" stroke-width="2" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    attachDotTip(host, width, pts.map(p => ({ x: X(p.d), y: Y(p.pace), p })), ({ p }) =>
      `<b>${esc(runDay(p.r.date))}${p.r.is_race ? ' · Race' : ''}</b>${two(p.d)} ${esc(st.unit)} at ${fmtPace(p.pace)}/${esc(st.unit)}<br>${clock(p.r.duration_s)}`);
  }
  /* Date ticks along the bottom: years over long spans, months over a season, otherwise days.
     Never closer than ~60px. day0/day1 are UTC ms. */
  function dateTicks(day0, day1, X, width, height, m) {
    let svg = '';
    const spanDays = (day1 - day0) / 864e5, ticks = [];
    if (spanDays > 400) {
      for (let y = Number(fromUtc(day0).slice(0, 4)) + 1; y <= Number(fromUtc(day1).slice(0, 4)); y++) ticks.push([`${y}-01-01`, String(y)]);
    } else if (spanDays > 120) {
      for (let iso = `${fromUtc(day0).slice(0, 7)}-01`; toUtc(iso) <= day1; iso = fromUtc(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 1))) {
        if (toUtc(iso) > day0) ticks.push([iso, fmtDate(iso, iso.slice(5, 7) === '01' ? { month: 'short', year: 'numeric' } : { month: 'short' })]);
      }
    } else {
      const every = spanDays > 40 ? 14 : spanDays > 20 ? 7 : 3;
      for (let k = 0; k <= Math.floor(spanDays / every); k++) { const iso = fromUtc(day1 - k * every * 864e5); ticks.push([iso, fmtDate(iso, { month: 'short', day: 'numeric' })]); }
    }
    let lastX = -Infinity;
    ticks.sort((a, b) => a[0].localeCompare(b[0])).forEach(([iso, text]) => {
      const x = X(iso);
      if (x - m.l < 20 || x > width - m.r - 20 || x - lastX < 60) return;
      lastX = x;
      svg += `<text x="${x}" y="${height - 6}" text-anchor="middle">${esc(text)}</text>`;
    });
    return svg;
  }

  /* ---------- Training: run_smooth's /training (smoothrun/training.py explains each number) ---------- */
  async function loadTraining() {
    if (st.trLoading) return;
    st.trLoading = true;
    try { st.training = await api('training'); st.trError = ''; }
    catch (e) { st.trError = e.message; }
    st.trLoading = false;
    render();
  }
  const trOf = id => (st.training && st.training.runs && st.training.runs[String(id)]) || null;
  const perUnit = sPerKm => (sPerKm == null ? null : sPerKm * unitM() / 1000);
  /* Notables: the measures a run beat every run back to some date (run_smooth's notables()). */
  const NOTABLE = { longest: 'Longest run', duration: 'Longest run by time', fastest: 'Fastest pace', climb: 'Most climb',
    earliest: 'Earliest start', latest: 'Latest start', warmest: 'Warmest run', coldest: 'Coldest run',
    hr_avg_high: 'Highest average heart rate', hr_avg_low: 'Lowest average heart rate', hr_max_high: 'Highest max heart rate',
    hr_max_low: 'Lowest max heart rate', cadence_high: 'Highest cadence', cadence_low: 'Lowest cadence' };
  function notableText(n, runDate) {
    const when = n.since ? ` since ${fmtDate(n.since, toUtc(runDate) - toUtc(n.since) > 300 * 864e5 ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' })}` : '';
    if (n.m === 'place') return `First run in ${esc(n.place)}${when}`;
    return `${NOTABLE[n.m] || esc(n.m)}${when || ' ever'}`;
  }
  const notablesOf = id => (trOf(id) || {}).notables || [];
  const SPIKE_WORD = { small: 'small spike', moderate: 'moderate spike', large: 'large spike' };
  const pctOver = ratio => `${ratio >= 1 ? '+' : '−'}${Math.round(Math.abs(ratio - 1) * 100)}%`;
  const trNeeds = () => !st.training || (st.training.settings.needs || []).length > 0;

  /* The next run's ceiling: 10% over the longest run in the last 30 days (Frandsen et al. 2025). */
  function longRunCard() {
    const L = st.training.long_run, t = today();
    const recent = runs().filter(r => r.date >= addDays(t, -60))
      .map(r => ({ r, sp: (trOf(r.id) || {}).spike })).filter(o => o.sp && o.sp.level)
      .sort((a, b) => b.r.start.localeCompare(a.r.start)).slice(0, 4);
    const body = L
      ? `<p>Longest in the last 30 days: <b>${two(dist(L.longest_m))} ${esc(st.unit)}</b>, <a href="#runs/${L.id}">${esc(runDay(L.date))}</a>. Counts until ${esc(fmtDate(L.until, { month: 'short', day: 'numeric' }))}.</p>`
      : '<p>Start short and build back up.</p>';
    const spikes = recent.length ? `<p class="muted small">Recent runs over 10%: ${recent.map(({ r, sp }) =>
      `<a href="#runs/${r.id}">${esc(runDay(r.date, null))}</a> ${pctOver(sp.ratio)}`).join(' · ')}</p>` : '';
    return fold('long', 'Long-run check', L ? `Next runs under ${two(dist(L.cap_m))} ${esc(st.unit)}` : 'No runs in 30 days', `${body}${spikes}`);
  }

  /* A per-run measure over time, with a 5-run average: pace at the reference heart rate (lower
     is fitter, drawn at the top) or efficiency factor (higher is fitter). */
  const PER_RUN = {
    refpace: { has: x => x.pace_at_ref_s_per_km != null, val: x => perUnit(x.pace_at_ref_s_per_km), fmt: v => fmtPace(v), pad: 30, steps: [30, 60], top: 'low',
      aria: () => `Grade-adjusted pace at ${st.training.ref_hr} bpm for each run, minutes per ${esc(st.unit)}`,
      tip: v => `${fmtPace(v)}/${esc(st.unit)} at ${st.training.ref_hr} bpm`, avg: v => `${fmtPace(v)}/${esc(st.unit)}` },
    ef: { has: x => x.efficiency != null, val: x => x.efficiency, fmt: v => v.toFixed(2), pad: 0.03, steps: [0.02, 0.05, 0.1], top: 'high',
      aria: () => 'Efficiency factor for each run', tip: v => `Efficiency ${v.toFixed(2)}`, avg: v => v.toFixed(2) }
  };
  function drawRefPace(host, list, kind = 'refpace') {
    const M = PER_RUN[kind];
    const width = Math.max(260, host.clientWidth || 600), height = 240;
    const m = { l: 44, r: 12, t: 16, b: 24 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const rs = list.map(r => ({ r, x: trOf(r.id) })).filter(o => o.x && M.has(o.x))
      .sort((a, b) => a.r.start.localeCompare(b.r.start));
    const pts = rs.map((o, i) => {
      const win = rs.slice(Math.max(0, i - 4), i + 1).map(w => M.val(w.x));
      return { ...o, pace: M.val(o.x), avg: win.reduce((a, v) => a + v, 0) / win.length };
    });
    const last = toUtc(pts[pts.length - 1].r.date) + 864e5;
    const day0 = toUtc(pts[0].r.date) - 864e5, day1 = Math.max(toUtc(today()) - last < 45 * 864e5 ? toUtc(today()) : last, day0 + 8 * 864e5);
    const X = iso => m.l + ((toUtc(iso) - day0) / (day1 - day0)) * pw;
    const paces = pts.map(p => p.pace), unit0 = M.steps[0];
    const lo = Math.floor((Math.min(...paces) - M.pad) / unit0) * unit0, hi = Math.ceil((Math.max(...paces) + M.pad) / unit0) * unit0;
    const Y = p => (M.top === 'low' ? m.t + ((p - lo) / (hi - lo)) * ph : m.t + ph - ((p - lo) / (hi - lo)) * ph);
    const stepY = M.steps.find(v => (hi - lo) / v <= 8) || M.steps[M.steps.length - 1];
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="${M.aria()}">`;
    for (let k = Math.ceil(lo / stepY - 1e-9); k * stepY <= hi + 1e-9; k++) {
      const p = k * stepY;
      svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(p)}" y2="${Y(p)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(p) + 4}" text-anchor="end">${M.fmt(p)}</text>`;
    }
    svg += dateTicks(day0, day1, X, width, height, m);
    if (pts.length > 1) svg += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.r.date)} ${Y(p.avg)}`).join('')}" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    pts.forEach((p, i) => {
      const c = p.x.warm ? 'var(--warn)' : 'var(--c-run)';
      const dot = p.r.is_race
        ? `<circle cx="${X(p.r.date)}" cy="${Y(p.pace)}" r="5" fill="var(--bg)" stroke="${p.x.warm ? c : 'var(--c-race)'}" stroke-width="2.5"/>`
        : `<circle cx="${X(p.r.date)}" cy="${Y(p.pace)}" r="4.5" fill="${c}" stroke="var(--bg)" stroke-width="2"/>`;
      svg += `<a href="#runs/${p.r.id}" data-i="${i}" aria-label="${esc(`${runDay(p.r.date)}: ${M.tip(p.pace).replace(/<[^>]+>/g, '')}. Open this run`)}">${dot}</a>`;
    });
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    attachTip(host, width, pts.map(p => ({ x: X(p.r.date), p })), ({ p }) => {
      const wx = [p.x.temp_f != null ? fmtTemp((p.x.temp_f - 32) * 5 / 9) : '', p.x.dew_f != null ? `dew point ${fmtTemp((p.x.dew_f - 32) * 5 / 9)}` : ''].filter(Boolean).join(', ');
      return `<b>${esc(runDay(p.r.date))}${p.r.is_race ? ' · Race' : ''}</b>${M.tip(p.pace)}<br>
        Ran ${fmtPace(perUnit(p.x.gap_s_per_km))}/${esc(st.unit)} GAP${p.x.steady_hr ? `, at ${Math.round(p.x.steady_hr)} bpm after warming up` : ''}${wx ? `<br>${esc(wx)}${p.x.warm ? ' · warm' : ''}` : ''}<br>Last 5 runs: ${M.avg(p.avg)}`;
    }, ({ p }) => { location.hash = `runs/${p.r.id}`; });
  }

  /* Each run's steady part: heart rate against GAP, over faint curves of equal
     efficiency factor, so a run that moves along a curve changed speed, not fitness. Older runs
     are fainter. */
  function drawEfMap(host, list, easyMax) {
    const width = Math.max(260, host.clientWidth || 600), height = 280;
    const m = { l: 40, r: 12, t: 14, b: 26 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const pts = list.map(r => ({ r, x: trOf(r.id) })).filter(o => o.x && o.x.steady_gap_s_per_km != null && o.x.steady_hr != null)
      .sort((a, b) => a.r.start.localeCompare(b.r.start)).map(o => ({ ...o, gap: perUnit(o.x.steady_gap_s_per_km), hr: o.x.steady_hr }));
    const g = pts.map(p => p.gap), h = pts.map(p => p.hr).concat(easyMax ? [easyMax] : []);
    const stepX = Math.max(...g) - Math.min(...g) > 240 ? 60 : 30;
    const fast = Math.floor((Math.min(...g) - 20) / stepX) * stepX, slow = Math.ceil((Math.max(...g) + 20) / stepX) * stepX;
    const lo = Math.floor((Math.min(...h) - 4) / 5) * 5, hi = Math.ceil((Math.max(...h) + 4) / 5) * 5;
    const X = v => m.l + ((slow - v) / (slow - fast)) * pw, Y = v => m.t + ph - ((v - lo) / (hi - lo)) * ph;
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Heart rate against GAP (grade-adjusted pace) for each run's steady part">`;
    const stepY = hi - lo > 40 ? 10 : 5;
    for (let v = lo; v <= hi; v += stepY) svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    const every = Math.max(1, Math.ceil(40 / (pw * stepX / (slow - fast))));   // labels at least 40px apart
    for (let v = fast; v <= slow; v += stepX * every) svg += `<text x="${X(v)}" y="${height - 6}" text-anchor="middle">${fmtPace(v)}</text>`;
    /* EF = metres a minute ÷ bpm. Pace shown is seconds per unit, so metres a minute = unitM()·60/pace. */
    svg += `<clipPath id="efmap-clip"><rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}"/></clipPath><g clip-path="url(#efmap-clip)">`;
    [0.7, 0.8, 0.9, 1.0, 1.1, 1.2].forEach(ef => {
      const at = v => unitM() * 60 / v / ef, n = 24;
      const d = Array.from({ length: n + 1 }, (_, i) => { const v = slow - (slow - fast) * i / n; return `${i ? 'L' : 'M'}${X(v).toFixed(1)} ${Y(at(v)).toFixed(1)}`; }).join('');
      svg += `<path d="${d}" fill="none" stroke="var(--line)" stroke-width="1.5" stroke-dasharray="2 4"/>`;
      /* Label where the curve leaves the top, or at the right edge if it doesn't. */
      let v = unitM() * 60 / ef / (hi - 1); if (v < fast) v = fast;
      if (v <= slow && at(v) >= lo) svg += `<text x="${X(v) - 4}" y="${Y(Math.min(hi - 1, at(v))) + 12}" text-anchor="end" fill="var(--muted)" font-size="11">EF ${ef.toFixed(1)}</text>`;
    });
    svg += '</g>';
    if (easyMax && easyMax >= lo && easyMax <= hi) svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(easyMax)}" y2="${Y(easyMax)}" stroke="var(--c-easy)" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${m.l + 4}" y="${Y(easyMax) - 5}">Easy up to ${easyMax}</text>`;
    const n = Math.max(1, pts.length - 1);
    pts.forEach((p, i) => {
      const op = (0.25 + 0.75 * i / n).toFixed(2), cx = X(p.gap).toFixed(1), cy = Y(p.hr).toFixed(1);
      const dot = p.r.is_race ? `<circle cx="${cx}" cy="${cy}" r="5" fill="var(--bg)" stroke="var(--c-race)" stroke-opacity="${op}" stroke-width="2.5"/>`
        : `<circle cx="${cx}" cy="${cy}" r="5" fill="${p.x.warm ? 'var(--warn)' : 'var(--c-run)'}" fill-opacity="${op}" stroke="var(--bg)" stroke-width="1.5"/>`;
      svg += `<a href="#runs/${p.r.id}" data-i="${i}" aria-label="${esc(`${runDay(p.r.date)}: ${fmtPace(p.gap)} per ${st.unit} GAP at ${Math.round(p.hr)} bpm. Open this run`)}">${dot}</a>`;
    });
    svg += `<circle class="cdot" r="7.5" fill="none" stroke="var(--fg)" stroke-width="2" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    attachDotTip(host, width, pts.map(p => ({ x: X(p.gap), y: Y(p.hr), p })), ({ p }) =>
      `<b>${esc(runDay(p.r.date))}${p.r.is_race ? ' · Race' : ''}</b>${fmtPace(p.gap)}/${esc(st.unit)} GAP at ${Math.round(p.hr)} bpm<br>Efficiency ${p.x.efficiency.toFixed(2)} · ${two(dist(p.r.distance_m))} ${esc(st.unit)}`);
  }
  /* The days a range covers, for the fitness chart. */
  function rangeDays(range) {
    const span = range.key === 'since' ? [st.index.since, '9999'] : range.key === 'all' ? ['0000', '9999'] : [`${range.key}-01-01`, `${range.key}-12-31`];
    /* Start a week before the range's first run, not at an empty stretch. */
    const first = range.shown.map(r => r.date).sort()[0];
    if (first && addDays(first, -7) > span[0]) span[0] = addDays(first, -7);
    return span;
  }
  /* Fitness (42-day) and fatigue (7-day) averages of daily load, from `from` to today. */
  function drawFitness(host, [from, upto]) {
    const rows = st.training.daily.filter(d => d[0] >= from && d[0] <= upto);
    if (rows.length < 2) { host.innerHTML = ''; return; }
    const width = Math.max(260, host.clientWidth || 600), height = 260;
    const m = { l: 34, r: 12, t: 16, b: 24 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const day0 = toUtc(rows[0][0]), day1 = Math.max(toUtc(rows[rows.length - 1][0]), day0 + 864e5);
    const X = iso => m.l + ((toUtc(iso) - day0) / (day1 - day0)) * pw;
    /* Form (fitness − fatigue) is usually negative while building, so the axis goes below zero. */
    const form = d => d[2] - d[3];
    const hiV = Math.max(...rows.map(d => Math.max(d[2], d[3], form(d)))), loV = Math.min(0, ...rows.map(form));
    const { step } = niceScale(hiV - loV, 10);
    const top = Math.max(step, Math.ceil(hiV / step) * step), bottom = Math.floor(loV / step) * step;
    const Y = v => m.t + ph - ((v - bottom) / (top - bottom)) * ph;
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Fitness, fatigue and form over time">`;
    for (let v = bottom; v <= top + step / 2; v += step) {
      svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? 'var(--muted)' : 'var(--line)'}"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v < 0 ? '−' : ''}${Math.abs(Math.round(v))}</text>`;
    }
    svg += dateTicks(day0, day1, X, width, height, m);
    const pathOf = f => rows.map((d, i) => `${i ? 'L' : 'M'}${X(d[0]).toFixed(1)} ${Y(f(d)).toFixed(1)}`).join('');
    const line = (f, color) => `<path d="${pathOf(f)}" fill="none" stroke="var(${color})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    /* Form as a shaded band from zero, so it reads apart from the two lines. */
    svg += `<path d="${pathOf(form)}L${X(rows[rows.length - 1][0]).toFixed(1)} ${Y(0)}L${X(rows[0][0]).toFixed(1)} ${Y(0)}Z" fill="var(--c-run)" fill-opacity=".18" stroke="none"/>`;
    svg += line(form, '--c-run') + line(d => d[3], '--c-tempo') + line(d => d[2], '--primary');
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    const every = Math.max(1, Math.floor(rows.length / pw));
    attachTip(host, width, rows.filter((d, i) => i % every === 0 || i === rows.length - 1).map(d => ({ x: X(d[0]), d })), ({ d }) =>
      `<b>${esc(runDay(d[0]))}</b>Fitness ${Math.round(d[2])} · Fatigue ${Math.round(d[3])}<br>Form ${Math.round(d[2] - d[3])}${d[1] ? `<br>Load that day: ${Math.round(d[1])}` : ''}`);
  }

  /* Weekly minutes easy / moderate / hard, from heart rate (last 12 weeks, like the weekly chart). */
  const ZONE_COLORS = ['--c-easy', '--c-tempo', '--c-intervals'];
  function zoneWeeks(list, t) {
    const last = monday(t), withHr = list.filter(r => (trOf(r.id) || {}).zones_s).map(r => r.date).sort(), rows = [];
    let first = addDays(last, -11 * 7);
    /* Not the weeks before heart rate was recorded: start at the first week with it. */
    if (withHr.length && monday(withHr[0]) > first) first = monday(withHr[0]);
    for (let w = first; w <= last; w = addDays(w, 7)) {
      const rs = list.filter(r => r.date >= w && r.date <= addDays(w, 6));
      const z = [0, 0, 0];
      let without = 0;
      rs.forEach(r => { const x = trOf(r.id); if (x && x.zones_s) x.zones_s.forEach((v, i) => { z[i] += v; }); else without++; });
      rows.push({ mon: w, z, without, n: rs.length, current: w === last });
    }
    return rows;
  }
  function drawZones(host, rows) {
    const width = Math.max(260, host.clientWidth || 600), height = 220;
    const m = { l: 34, r: 8, t: 16, b: 24 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const band = pw / rows.length, mins = r => r.z.reduce((a, v) => a + v, 0) / 60;
    const { top, step } = niceScale(Math.max(0, ...rows.map(mins)), 60);
    const Y = v => m.t + ph - (v / top) * ph, X = i => m.l + band * (i + 0.5);
    const every = Math.max(1, Math.ceil(44 / band)), w = Math.min(band * 0.62, 34);
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Minutes easy, moderate and hard each week">`;
    for (let v = 0; v <= top + step / 2; v += step) svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`;
    rows.forEach((r, i) => {
      if (r.current) svg += `<rect x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ph}" fill="var(--sunk)"/>`;
      if ((rows.length - 1 - i) % every === 0) svg += `<text x="${X(i)}" y="${height - 6}" text-anchor="middle">${esc(fmtDate(r.mon, { month: 'short', day: 'numeric' }))}</text>`;
      let acc = 0;
      r.z.forEach((v, k) => {
        if (!v) return;
        const y0 = Y(acc / 60), y1 = Y((acc + v) / 60);
        svg += `<rect x="${X(i) - w / 2}" y="${y1}" width="${w}" height="${Math.max(0, y0 - y1)}" fill="var(${ZONE_COLORS[k]})"/>`;
        acc += v;
      });
    });
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    attachTip(host, width, rows.map((r, i) => ({ x: X(i), reach: band / 2, r })), ({ r }) => {
      const total = r.z.reduce((a, v) => a + v, 0);
      const parts = ['Easy', 'Moderate', 'Hard'].map((l, k) => `${l} ${Math.round(r.z[k] / 60)} min${total ? ` (${Math.round(r.z[k] / total * 100)}%)` : ''}`).join('<br>');
      return `<b>Week of ${esc(fmtDate(r.mon, { month: 'short', day: 'numeric' }))}</b>${r.n ? parts : 'No runs'}${r.without ? `<br>${plural(r.without, 'run')} without heart rate` : ''}`;
    });
  }
  function zonesCard(list) {
    const S = st.training.settings, rows = zoneWeeks(list, today());
    const last4 = rows.slice(-4).reduce((a, r) => a.map((v, k) => v + r.z[k]), [0, 0, 0]), tot = last4.reduce((a, v) => a + v, 0);
    return fold('intensity', 'Intensity', tot ? `${Math.round(last4[0] / tot * 100)}% easy, last 4 weeks` : '', `
      <p class="muted">Minutes each week by heart rate.</p>
      <div class="chart-key"><span style="--k:var(--c-easy)"><i class="bar"></i>Easy, under ${S.easy_max} bpm</span><span style="--k:var(--c-tempo)"><i class="bar"></i>Moderate</span><span style="--k:var(--c-intervals)"><i class="bar"></i>Hard, ${S.hard_min}+ bpm</span></div>
      <div class="chart" id="stats-zones"></div>
      <p class="muted small"><a href="#settings">Change zones</a></p>`, 'half');
  }

  /* Central Park climbs and full loops: the same stretch every time, so times compare directly. */
  function benchCard() {
    const t = st.training, segs = t.segments, byRun = runs().map(r => ({ r, x: trOf(r.id) })).filter(o => o.x);
    const efforts = {};
    byRun.forEach(({ r, x }) => (x.segments || []).forEach(e => { (efforts[e.seg] = efforts[e.seg] || []).push({ r, e }); }));
    const loops = byRun.filter(o => o.x.cp_loop).sort((a, b) => b.r.start.localeCompare(a.r.start));
    const keys = Object.keys(segs).filter(k => efforts[k]).sort((a, b) => (segs[a].dir === segs[b].dir ? 0 : segs[a].dir === 'up' ? -1 : 1));
    if (!keys.length && !loops.length) return '';
    const hr = v => (v == null ? '–' : Math.round(v));
    const segTable = k => {
      const list = efforts[k].sort((a, b) => b.r.start.localeCompare(a.r.start)), best = list.reduce((b, o) => (!b || o.e.secs < b.e.secs ? o : b), null);
      const s = segs[k], unitLen = s.ref_m;
      const rowsHtml = list.slice(0, 8).map(o => `<tr class="${o === best && list.length > 1 ? 'best' : ''}"><td class="nw"><a href="#runs/${o.r.id}">${esc(runDay(o.r.date))}</a></td><td class="n">${clock(o.e.secs)}</td><td class="n">${fmtPace(o.e.secs / dist(unitLen))}</td><td class="n">${hr(o.e.hr_avg)}</td><td class="n">${hr(o.e.hr_top)}</td></tr>`).join('');
      return `<h3 class="small-h">${esc(s.name)} ${s.dir === 'up' ? 'climb' : 'descent'} <span class="muted small">${two(dist(s.ref_m))} ${esc(st.unit)}, ${s.dir === 'up' ? '+' : '−'}${fmtElev(Math.abs(s.climb_m))} ${st.unit === 'km' ? 'm' : 'ft'}${s.dir === 'up' ? ', counterclockwise' : ', clockwise'}</span></h3>
        <div class="scroll"><table><thead><tr><th>Date</th><th class="n">Time</th><th class="n">Pace</th><th class="n">Avg HR</th><th class="n">HR at end</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
    };
    const ref = t.ref_hr;
    const loopTable = loops.length ? `<h3 class="small-h">Full loops</h3><div class="scroll"><table><thead><tr><th>Date</th><th class="n wide">Distance</th><th class="n">Time</th><th class="n" title="Grade-adjusted pace: the flat pace for the same effort">GAP</th><th class="n">Avg HR</th>${ref ? `<th class="n">At ${ref} bpm</th>` : ''}</tr></thead><tbody>${loops.slice(0, 8).map(({ r, x }) =>
      `<tr><td class="nw"><a href="#runs/${r.id}">${esc(runDay(r.date))}</a></td><td class="n wide">${two(dist(r.distance_m))}</td><td class="n">${clock(r.duration_s)}</td><td class="n">${fmtPace(perUnit(x.gap_s_per_km))}</td><td class="n">${hr(x.hr_avg)}</td>${ref ? `<td class="n">${fmtPace(perUnit(x.pace_at_ref_s_per_km))}</td>` : ''}</tr>`).join('')}</tbody></table></div>
      <p class="muted small">The whole run, including getting to and from the loop.</p>` : '';
    const hh = efforts.harlem_hill, hhBest = hh && Math.min(...hh.map(o => o.e.secs));
    return fold('bench', 'Central Park benchmarks', hh ? `Harlem Hill best ${clock(hhBest)}` : '', `
      <p class="muted">Highlighted: fastest.</p>
      ${keys.map(segTable).join('')}${loopTable}`, 'bench');
  }

  /* Equivalent race times from your best recent race (Daniels' VDOT). */
  function predictCard() {
    const t = st.training, p = t.predict;
    if (!t.races || !t.races.length) return '';
    const raceRow = runs().find(r => p && r.id === p.from);
    const floor = p && p.effort === 'below';
    const head = p ? `<p>From <a href="#runs/${p.from}">${esc(raceRow && raceRow.notes ? raceRow.notes.split('\n')[0] : raceRow && raceRow.city ? `the ${raceRow.city} race` : 'your race')}, ${esc(runDay(p.date))}</a> (VDOT ${one(p.vdot)})${floor ? ', run below race effort, so these are a floor: you’re probably faster' : ''}:</p>
      <section class="stats run-facts">${p.times.map(x => `<div class="stat"><span class="label">${esc(x.name)}</span><strong>${floor && !x.ran ? '<small>≤ </small>' : ''}${clock(x.secs)}</strong><span class="muted small">${fmtPace(paceOf(x.secs, x.distance_m))}/${esc(st.unit)}${x.ran ? `<br>You ran it, <a href="#runs/${x.ran.run}">${esc(runDay(x.ran.date))}</a>` : ''}</span></div>`).join('')}</section>`
      : '<p class="muted">No races in the last 120 days to predict from.</p>';
    const effortWord = { race: 'Race effort', below: 'Below race effort', unknown: '–' };
    const races = [...t.races].sort((a, b) => b.date.localeCompare(a.date));
    const table = `<details><summary class="small">All races (${races.length})</summary><div class="scroll"><table><thead><tr><th>Date</th><th class="n">Distance</th><th class="n">Time</th><th class="n">VDOT</th><th>Effort</th></tr></thead><tbody>${races.map(x =>
      `<tr><td class="nw"><a href="#runs/${x.id}">${esc(runDay(x.date))}</a></td><td class="n">${two(dist(x.distance_m))}</td><td class="n">${clock(x.secs)}</td><td class="n">${one(x.vdot)}</td><td class="small">${esc(effortWord[x.effort])}${x.hr_share ? ` <span class="muted">(${Math.round(x.hr_share * 100)}% of max HR)</span>` : ''}</td></tr>`).join('')}</tbody></table></div></details>`;
    const five = p && p.times.find(x => x.key === '5k');
    return fold('predict', 'Race predictor', five ? `5K ${p.effort === 'below' ? '≤ ' : ''}${clock(five.secs)}` : '', `${head}
      <p class="muted small">Assumes an all-out race and training for the distance, so longer ones are optimistic.</p>
      ${table}`, 'half');
  }

  function trainingSection(range) {
    if (st.trError) return `<section class="chart-card full"><h2>Training</h2><p class="muted small">${esc(st.trError)}</p></section>`;
    if (!st.training) return '';
    const long = longRunCard();
    const extra = `${predictCard()}${benchCard()}`;
    if (trNeeds()) {
      return `${long}${extra}<section class="chart-card full"><h2>Load and pace at heart rate</h2>
        <p class="muted">Add your max and resting heart rate and a load formula in <a href="#settings">Settings</a> to see training load, fitness and fatigue, and pace at a fixed heart rate.</p></section>`;
    }
    const t = st.training, ref = t.ref_hr, nowRow = t.daily[t.daily.length - 1];
    const withRef = range.shown.filter(r => (trOf(r.id) || {}).pace_at_ref_s_per_km != null);
    const lastRef = [...runs()].sort((a, b) => b.start.localeCompare(a.start)).find(r => (trOf(r.id) || {}).pace_at_ref_s_per_km != null);
    const latestRef = lastRef ? trOf(lastRef.id).pace_at_ref_s_per_km : null;
    const withEf = range.shown.filter(r => (trOf(r.id) || {}).efficiency != null);
    const lastEf = [...runs()].sort((a, b) => b.start.localeCompare(a.start)).find(r => (trOf(r.id) || {}).efficiency != null);
    const latestEf = lastEf ? trOf(lastEf.id).efficiency : null;
    const withMap = range.shown.filter(r => (trOf(r.id) || {}).steady_gap_s_per_km != null);
    const est = range.shown.filter(r => (trOf(r.id) || {}).trimp_est).length;
    return `${long}
      ${fold('refpace', `Pace at ${ref} bpm`, latestRef ? `Latest ${fmtPace(perUnit(latestRef))}/${esc(st.unit)}` : '', `${range.select}
        <p class="muted">GAP scaled to ${ref} bpm. Faster is higher.</p>
        <div class="chart-key"><span style="--k:var(--c-run)"><i class="bar dot"></i>Run</span><span style="--k:var(--warn)"><i class="bar dot"></i>Warm (75°F+ or dew point 60°F+)</span><span style="--k:var(--c-race)"><i class="bar ring"></i>Race</span><span style="--k:var(--primary)"><i></i>Last 5 runs</span></div>
        ${withRef.length ? '<div class="chart" id="stats-refpace"></div>' : `<p class="muted small">No runs with heart rate${esc(range.label)} yet.</p>`}`, 'half')}
      ${fold('ef', 'Efficiency factor', latestEf ? `Latest ${latestEf.toFixed(2)}` : '', `${range.select}
        <p class="muted">Grade-adjusted metres per heartbeat. Higher is fitter.</p>
        <div class="chart-key"><span style="--k:var(--c-run)"><i class="bar dot"></i>Run</span><span style="--k:var(--warn)"><i class="bar dot"></i>Warm (75°F+ or dew point 60°F+)</span><span style="--k:var(--c-race)"><i class="bar ring"></i>Race</span><span style="--k:var(--primary)"><i></i>Last 5 runs</span></div>
        ${withEf.length ? '<div class="chart" id="stats-ef"></div>' : `<p class="muted small">No runs with heart rate${esc(range.label)} yet.</p>`}`, 'half')}
      ${fold('efmap', 'Heart rate and pace by run', withMap.length ? `${plural(withMap.length, 'run')}` : '', `${range.select}
        <p class="muted">Heart rate against GAP. Below and to the right is more efficient; older runs are fainter.</p>
        <div class="chart-key"><span style="--k:var(--c-run)"><i class="bar dot"></i>Run</span><span style="--k:var(--warn)"><i class="bar dot"></i>Warm</span><span style="--k:var(--c-race)"><i class="bar ring"></i>Race</span></div>
        ${withMap.length ? '<div class="chart" id="stats-efmap"></div>' : `<p class="muted small">No runs with heart rate${esc(range.label)} yet.</p>`}`, 'half')}
      ${fold('fitness', 'Fitness, fatigue and form', `Fitness ${Math.round(nowRow[2])} · form ${Math.round(nowRow[2] - nowRow[3]) < 0 ? '−' : ''}${Math.abs(Math.round(nowRow[2] - nowRow[3]))}`, `${range.select}
        <section class="stats run-facts">
          <div class="stat"><span class="label">Fitness</span><strong>${Math.round(nowRow[2])}</strong><span class="muted small">42-day load</span></div>
          <div class="stat"><span class="label">Fatigue</span><strong>${Math.round(nowRow[3])}</strong><span class="muted small">7-day load</span></div>
          <div class="stat"><span class="label">Form</span><strong>${Math.round(nowRow[2] - nowRow[3])}</strong><span class="muted small">Fitness − fatigue</span></div>
        </section>
        <div class="chart-key"><span style="--k:var(--primary)"><i></i>Fitness</span><span style="--k:var(--c-tempo)"><i></i>Fatigue</span><span style="--k:var(--c-run)"><i></i>Form (shaded from zero)</span></div>
        <div class="chart" id="stats-fitness"></div>${est ? `
        <p class="muted small">Load estimated for ${plural(est, 'run')} without heart rate.</p>` : ''}`, 'half')}
      ${zonesCard(runs())}${extra}`;
  }

  /* ---------- Page ---------- */
  function syncLine() {
    const busy = !!st.sync;
    const when = st.index && st.index.synced_at ? `Synced ${ago(st.index.synced_at)}.` : 'Not synced yet.';
    const status = busy ? `${esc(st.sync.step || 'Starting the sync')}…` : esc(st.syncNote || when);
    let err = '';
    if (st.syncError) {
      err = `<p class="notice" role="alert">${esc(st.syncError)}${st.tokenExpired ? ' <a href="#settings">Update the token in Settings</a>' : ''}</p>`;
    }
    return `<div class="sync-line"><span class="muted small" aria-live="polite">${status}</span>
      <button class="btn" type="button" data-stats="sync" ${busy ? 'disabled' : ''}>${busy ? 'Syncing…' : 'Sync now'}</button></div>${err}`;
  }
  function head(title = 'Stats') {
    const seg = ['mi', 'km'].map(u => `<label><input type="radio" name="stats-unit" value="${u}" ${st.unit === u ? 'checked' : ''}><span>${u}</span></label>`).join('');
    return `<div class="runstats-head"><h1>${esc(title)}</h1><div class="runstats-tools"><div class="seg unit-seg" role="radiogroup" aria-label="Units">${seg}</div>${syncLine()}</div></div>`;
  }
  function tile(p) {
    const d = dist(p.cur.m), diff = p.prev ? d - dist(p.prev.m) : 0;
    const delta = !p.prev || (!p.cur.n && !p.prev.n) ? '' : Math.abs(diff) < 0.05 ? `Same as ${esc(p.than)}` : `${diff > 0 ? '+' : '−'}${one(Math.abs(diff))} on ${esc(p.than)}`;
    return `<div class="stat"><span class="label">${esc(p.label)}</span><strong>${one(d)}<small> ${esc(st.unit)}</small></strong>
      <span class="small">${plural(p.cur.n, 'run')}${p.cur.n ? ` · ${esc(hours(p.cur.s))}` : ''}</span>${delta ? `<span class="muted small">${delta}</span>` : ''}</div>`;
  }
  const COLS = [
    { key: 'start', label: 'Date', val: r => r.start },
    { key: 'distance_m', label: 'Distance', val: r => r.distance_m, num: true },
    { key: 'duration_s', label: 'Time', val: r => r.duration_s, num: true },
    { key: 'pace', label: 'Pace', val: r => paceOf(r.duration_s, r.distance_m), num: true },
    { key: 'elevation_gain_m', wide: true, label: () => `Climb (${st.unit === 'km' ? 'm' : 'ft'})`, val: r => r.elevation_gain_m, num: true },
    { key: 'temperature_c', wide: true, label: () => `Temp (°${st.unit === 'km' ? 'C' : 'F'})`, val: tempOf, num: true }
  ];
  function table(list) {
    const col = COLS.find(c => c.key === st.sort.key) || COLS[0], dir = st.sort.dir;
    const sorted = [...list].sort((a, b) => {
      const x = col.val(a), y = col.val(b);
      if (x == null) return 1; if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
    const th = c => {
      const on = c.key === st.sort.key;
      return `<th class="${c.num ? 'n' : ''}${c.wide ? ' wide' : ''}" aria-sort="${on ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${c.key}">${esc(typeof c.label === 'function' ? c.label() : c.label)}${on ? (dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
    };
    const rows = sorted.map(r => {
      const tags = `${r.is_race ? '<span class="tag">Race</span>' : ''}${r.smoothed ? '<span class="tag">Smoothed</span>' : ''}${r.is_treadmill ? '<span class="tag">Treadmill</span>' : ''}`;
      const date = esc(runDay(r.date));
      const link = `<a href="#runs/${r.id}">${date}</a>`;
      return `<tr><td class="nw date">${link}${tags ? `<span class="tags">${tags}</span>` : ''}</td><td class="n">${two(dist(r.distance_m))}</td><td class="n">${clock(r.duration_s)}</td>
        <td class="n">${fmtPace(paceOf(r.duration_s, r.distance_m))}</td><td class="n wide">${fmtElev(r.elevation_gain_m)}</td><td class="n wide">${fmtTemp(tempOf(r))}</td></tr>`;
    }).join('');
    return `<div class="scroll run-table" tabindex="0" aria-label="Your runs"><table><thead><tr>${COLS.map(th).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  /* The Runs tab: every run, in the table the Stats page folds away. */
  function renderRuns(root) {
    if (!st.index) {
      root.innerHTML = st.loadError ? `${head('Runs')}<p class="notice" role="alert">${esc(st.loadError)}</p>` : '<p class="muted">Loading your runs…</p>';
      return;
    }
    const list = runs();
    if (!list.length) { root.innerHTML = `${head('Runs')}<p class="muted">No runs copied yet. Sync copies your Smashrun runs to this server.</p>`; return; }
    const range = inRange(list), all = totals(range.shown, '0000-01-01', '9999-12-31');
    root.innerHTML = `${head('Runs')}
      <section class="runs-page"><div class="runs-head"><p class="muted">${plural(all.n, 'run')} · ${one(dist(all.m))} ${esc(st.unit)} · ${esc(hours(all.s))}${esc(range.label)}</p>${range.select}</div>
      ${table(range.shown)}</section>`;
  }
  function render() {
    const root = el();
    if (!root || root.hidden) return;
    if (st.page === 'runs') return renderRuns(root);
    if (st.page === 'achievements') return st.achId ? renderAch(root, st.achId) : renderAchievements(root);
    if (st.page === 'shoes') return renderShoes(root);
    if (st.runId) return renderRun(root, st.runId);
    if (!st.index) {
      root.innerHTML = st.loadError
        ? `${head()}<p class="notice" role="alert">${esc(st.loadError)} The Stats tab needs the run_smooth service, which keeps the copy of your runs.</p>`
        : '<p class="muted">Loading your runs…</p>';
      return;
    }
    const list = runs(), t = today();
    if (!list.length) {
      root.innerHTML = `${head()}<div class="empty"><h2 class="h2">No runs copied yet</h2><p>Sync copies your Smashrun runs${st.index.since ? ` since ${esc(fmtDate(st.index.since, { month: 'long', day: 'numeric', year: 'numeric' }))}` : ''} to this server. It only reads from Smashrun.</p></div>`;
      return;
    }
    const range = inRange(list), all = totals(range.shown, '0000-01-01', '9999-12-31');
    const wk = weekly(list, t, st.index.since), wkMax = Math.max(...wk.map(r => r.value));
    root.innerHTML = `${head()}
      <section class="stats">${periods(list, t, st.index.since).map(tile).join('')}</section>
      <div class="charts">
        <section class="chart-card full"><h2>Weekly distance</h2>
          <p class="muted">${wkMax > 0 ? `Biggest week: ${one(wkMax)} ${esc(st.unit)}.` : 'No runs in these weeks.'} Shaded: this week.</p>
          <div class="chart" id="stats-weekly"></div></section>
        <section class="chart-card"><div class="runs-head"><h2>Pace</h2>${range.select}</div>
          <p class="muted">Minutes per ${esc(st.unit)}, from moving time. Faster is higher.</p>
          <div class="chart-key"><span style="--k:var(--c-run)"><i class="bar dot"></i>Run</span><span style="--k:var(--c-race)"><i class="bar ring"></i>Race</span><span style="--k:var(--primary)"><i></i>Last 5 runs</span></div>
          <div class="chart" id="stats-pace"></div></section>
        <section class="chart-card"><div class="runs-head"><h2>Pace and distance</h2>${range.select}</div>
          <p class="muted">Distance across, in ${esc(st.unit)}. Faster is higher.</p>
          <div class="chart-key"><span style="--k:var(--c-run)"><i class="bar dot"></i>Run (older is fainter)</span><span style="--k:var(--c-race)"><i class="bar ring"></i>Race</span></div>
          <div class="chart" id="stats-pacedist"></div></section>
      </div>
      ${fold('runs', 'Runs', `${plural(all.n, 'run')} · ${one(dist(all.m))} ${esc(st.unit)} · ${esc(hours(all.s))}${esc(range.label)}`, `${range.select}${table(range.shown)}`)}
      ${achSummary()}
      ${shoesSummary()}
      <div class="charts">${trainingSection(range)}</div>`;
    drawWeekly(document.getElementById('stats-weekly'), wk);
    if (range.shown.some(r => paceOf(r.duration_s, r.distance_m) != null)) {
      drawPace(document.getElementById('stats-pace'), range.shown);
      drawPaceDist(document.getElementById('stats-pacedist'), range.shown);
    }
    const refHost = document.getElementById('stats-refpace'), fitHost = document.getElementById('stats-fitness');
    if (refHost) drawRefPace(refHost, range.shown);
    const efHost = document.getElementById('stats-ef');
    if (efHost) drawRefPace(efHost, range.shown, 'ef');
    const mapHost = document.getElementById('stats-efmap');
    if (mapHost) drawEfMap(mapHost, range.shown, st.training.settings && st.training.settings.easy_max);
    if (fitHost) drawFitness(fitHost, rangeDays(range));
    const zoneHost = document.getElementById('stats-zones');
    if (zoneHost) drawZones(zoneHost, zoneWeeks(runs(), today()));
  }

  /* ---------- Achievements: computed by run_smooth from your runs since ACH_SINCE ---------- */
  async function loadAch() {
    if (st.achLoading) return;
    st.achLoading = true;
    try { st.ach = await api('achievements'); st.achError = ''; }
    catch (e) { st.achError = e.message; }
    st.achLoading = false;
    render();
  }
  const achList = () => (st.ach && st.ach.achievements) || [];
  const lastEarned = a => a.earned[a.earned.length - 1];
  function unitWord(n, unit) {
    if (!unit) return '';
    if (n !== 1) return unit;
    return unit.endsWith('ies') ? unit.slice(0, -3) + 'y' : unit.endsWith('s') ? unit.slice(0, -1) : unit;
  }
  function amount(v, unit) {
    if (v == null) return '–';
    if (unit === 'time') return clock(v);
    if (unit === 'mi') return `${one(v)} mi`;
    if (unit === 'ft') return `${Math.round(v).toLocaleString('en-US')} ft`;
    return `${Number.isInteger(v) ? v.toLocaleString('en-US') : one(v)} ${unitWord(v, unit)}`.trim();
  }
  /* Where you are now, for achievements whose value is a best (most miles in a week, longest
     streak): this week's miles, the streak still alive. 0 once its last day has passed. */
  const nowOf = a => (a.current == null ? null : a.current_until && a.current_until >= today() ? a.current : 0);
  const shownOf = a => nowOf(a) ?? a.value;
  /* The best, when it's ahead of where you are now. */
  const bestOf = a => (nowOf(a) != null && a.value > nowOf(a) ? a.value : null);
  /* How close you are to the next level, 0 to 1, or null when there's nothing to measure. */
  function ratio(a, v = shownOf(a)) {
    if (a.next == null || v == null || !a.unit) return null;
    a = { ...a, value: v };
    /* Times: each 1% you'd need to speed up costs 4% of the bar, so 6% slower than the
       target fills about three-quarters of it and 25% slower shows nothing. */
    if (a.lower) return a.value > 0 ? Math.max(0, Math.min(1, 1 - (a.value / a.next - 1) * 4)) : null;
    return a.value > 0 ? Math.min(1, a.value / a.next) : 0;
  }
  function progressText(a) {
    if (a.next == null || !a.unit) return '';
    /* Times: the name and description already give the target, so say how far off you are. */
    if (a.lower) return a.value == null ? 'No time yet' : `Best ${clock(a.value)} · ${(g => (g < 60 ? `${g} sec` : clock(g)))(Math.ceil(a.value - a.next))} to go`;
    return `${amount(shownOf(a) || 0, a.unit)} of ${amount(a.next, a.unit)}`;
  }
  const bestText = a => (bestOf(a) == null || a.next == null || !a.unit ? '' : `Best: ${amount(bestOf(a), a.unit)} of ${amount(a.next, a.unit)}`);
  /* Series (one achievement implies the smaller ones): keep the highest earned and the next to go.
     Returns the achievements to show and, for each shown one in a series, its step. */
  function seriesOrder(members) {
    return members.sort((x, y) => (x.a.series_step != null && y.a.series_step != null ? x.a.series_step - y.a.series_step
      : x.a.lower ? y.a.first - x.a.first : x.a.first - y.a.first) || x.i - y.i);
  }
  function collapse(list) {
    const bySeries = new Map(), keep = new Set(), step = new Map();
    list.forEach((a, i) => {
      if (!a.series) { keep.add(a); return; }
      if (!bySeries.has(a.series)) bySeries.set(a.series, []);
      bySeries.get(a.series).push({ a, i });
    });
    bySeries.forEach(members => {
      seriesOrder(members);
      const done = m => m.a.earned.length && m.a.next == null;
      let last = -1;
      members.forEach((m, k) => { if (done(m)) last = k; });
      const next = members.findIndex(m => !done(m));
      [last, next].forEach(k => { if (k >= 0) { keep.add(members[k].a); step.set(members[k].a, { k: k + 1, n: members.length }); } });
    });
    return { keep, step };
  }
  function achCard(a, steps) {
    const got = a.earned.length > 0, last = got ? lastEarned(a) : null, levels = a.levels.length;
    const when = last ? `<a href="#runs/${last.run}">${esc(fmtDate(last.date, { month: 'short', day: 'numeric', year: 'numeric' }))}</a>` : '';
    let status = '';
    if (levels) {
      status = `<div class="pips" aria-label="Level ${a.earned.length} of ${levels}">${a.levels.map((_, i) => `<i class="${i < a.earned.length ? 'on' : ''}"></i>`).join('')}</div>
        <span class="small">${got ? `Level ${a.earned.length} of ${levels} · ${when}` : `Level 0 of ${levels}`}</span>`;
    } else if (got) {
      status = `<span class="small earned-on">Earned ${when}</span>`;
    }
    const r = ratio(a), prog = progressText(a), best = bestText(a);
    const bestBar = best ? `<i class="best" style="width:${Math.round(ratio(a, bestOf(a)) * 100)}%"></i>` : '';
    const needs = a.needs ? `<span class="muted small">${/Settings/.test(a.needs) ? `${esc(a.needs.replace(/ in Settings\.$/, ''))} in <a href="#settings">Settings</a>.` : esc(a.needs)}</span>` : '';
    const bar = needs || (a.next != null && r != null && prog ? `<div class="track" role="img" aria-label="${esc(prog)}${best ? `. ${esc(best)}` : ''}">${bestBar}<i style="width:${Math.round(r * 100)}%"></i></div><span class="muted small">${esc(prog)}${best ? `<br>${esc(best)}` : ''}</span>` : '');
    const st8 = steps && steps.get(a);
    const where = st8 && st8.n > 1 ? `<span class="muted small ach-step">Step ${st8.k} of ${st8.n}</span>` : '';
    return `<article class="ach ${got ? 'got' : ''}"><h3><a class="ach-open" href="#achievements/${esc(a.id)}">${esc(a.name)}</a></h3><p class="small">${esc(a.description)}</p>${status}${bar}${where}</article>`;
  }
  function achSummary() {
    if (st.achError) return `<section class="ach-summary"><h2>Achievements</h2><p class="muted small">${esc(st.achError)}</p></section>`;
    if (!st.ach) return '';
    const list = achList(), got = list.filter(a => a.earned.length);
    const recent = [...got].sort((a, b) => lastEarned(b).date.localeCompare(lastEarned(a).date) || a.name.localeCompare(b.name)).slice(0, 4);
    return `<section class="ach-summary"><div class="runs-head"><h2>Achievements</h2><span class="muted small">${got.length} of ${list.length} earned</span><a class="go" href="#achievements">See all →</a></div>
      ${recent.length ? `<div class="ach-grid">${recent.map(a => achCard(a)).join('')}</div>` : '<p class="muted">None yet. They’ll appear here as you run.</p>'}</section>`;
  }
  /* Bests at each distance from run_smooth: all-time (every run in the copy) and since ACH_SINCE. */
  const PR_DIST = [['mile', 'Mile', MILE], ['5k', '5K', 5000], ['10k', '10K', 10000], ['half', 'Half marathon', 21097.5], ['marathon', 'Marathon', 42195]];
  function recordsBlock() {
    const recs = st.ach && st.ach.records;
    if (!recs) return '';
    /* The pace is left off where it would repeat the time (the mile in miles, 1 km in km never shows). */
    const cell = (x, m) => (x ? `<td class="n"><strong>${clock(x.t)}</strong>${Math.abs(m - unitM()) > 1 ? `<br><span class="muted small">${fmtPace(paceOf(x.t, m))}/${esc(st.unit)}</span>` : ''}<br><a class="small nw" href="#runs/${x.run}">${esc(runDay(x.date, null))}</a></td>` : '<td class="n muted">–</td>');
    const rows = PR_DIST.filter(([k]) => recs.all[k] || recs.since[k]).map(([k, label, m]) => `<tr><th scope="row">${label}</th>${cell(recs.all[k], m)}${cell(recs.since[k], m)}</tr>`);
    if (!rows.length) return '';
    const since = st.ach.since ? fmtDate(st.ach.since, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    return `<section class="ach-block"><h2>Records</h2>
      <p class="muted small">Fastest stretch of each distance within any run, from moving time.</p>
      <div class="scroll records" tabindex="0" aria-label="Your records"><table><thead><tr><th></th><th class="n">All-time</th><th class="n">${since ? `Since ${esc(since)}` : 'Recent'}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></section>`;
  }
  function renderAchievements(root) {
    const back = '';
    if (!st.ach) { root.innerHTML = `${back}${st.achError ? `<p class="notice" role="alert">${esc(st.achError)}</p>` : '<p class="muted">Loading achievements…</p>'}`; return; }
    const list = achList(), got = list.filter(a => a.earned.length), f = st.achFilter;
    const { keep, step } = collapse(list);
    const shown = list.filter(a => (f === 'earned' || keep.has(a)) && (f === 'all' || (f === 'earned' ? a.earned.length : !a.earned.length || (a.levels.length && a.next != null))));
    const card = a => achCard(a, step);
    const recent = [...got].sort((a, b) => lastEarned(b).date.localeCompare(lastEarned(a).date)).slice(0, 6);
    const near = list.filter(a => keep.has(a) && ratio(a) != null && ratio(a) > 0 && ratio(a) < 1).sort((a, b) => ratio(b) - ratio(a)).slice(0, 6);
    const groups = [];
    shown.forEach(a => { let g = groups.find(x => x.name === a.group); if (!g) groups.push(g = { name: a.group, items: [] }); g.items.push(a); });
    /* Within a group: earned first (in catalog order), then the rest by how close they are,
       with ones that have nothing to measure last. */
    const rank = a => (a.earned.length ? 2 : ratio(a) == null ? -1 : ratio(a));
    groups.forEach(g => { g.items = g.items.map((a, i) => ({ a, i })).sort((x, y) => rank(y.a) - rank(x.a) || x.i - y.i).map(x => x.a); });
    const seg = [['all', 'All'], ['earned', 'Earned'], ['todo', 'To go']].map(([v, l]) => `<label><input type="radio" name="ach-filter" value="${v}" ${f === v ? 'checked' : ''}><span>${l}</span></label>`).join('');
    const since = st.ach.since ? fmtDate(st.ach.since, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const later = st.ach.later || [];
    root.innerHTML = `${back}
      <div class="runstats-head"><div><h1>Achievements</h1><p class="muted">${got.length} of ${list.length} earned, from ${plural(st.ach.runs, 'run')}${since ? ` since ${esc(since)}` : ''}${st.ach.all_runs > st.ach.runs ? `. All-time records use all ${st.ach.all_runs}` : ''}.</p></div>
        <div class="seg ach-seg" role="radiogroup" aria-label="Show">${seg}</div></div>
      ${f === 'all' ? recordsBlock() : ''}
      ${f === 'all' && recent.length ? `<section class="ach-block"><h2>Recently earned</h2><div class="ach-grid">${recent.map(a => achCard(a)).join('')}</div></section>` : ''}
      ${f !== 'earned' && near.length ? `<section class="ach-block"><h2>Nearly there</h2><div class="ach-grid">${near.map(card).join('')}</div></section>` : ''}
      ${groups.map(g => {
        const all = list.filter(a => a.group === g.name);
        return `<section class="ach-block"><div class="runs-head"><h2>${esc(g.name)}</h2><span class="muted small">${all.filter(a => a.earned.length).length} of ${all.length}</span></div><div class="ach-grid">${g.items.map(card).join('')}</div></section>`;
      }).join('') || '<p class="muted">Nothing here yet.</p>'}
      ${later.length ? `<details class="numbers"><summary>${plural(later.length, 'more achievement')} coming later</summary>
        <ul class="later-list">${later.map(a => `<li><strong>${esc(a.name)}</strong> · ${esc(a.description)} <span class="muted small">(needs ${esc(a.needs)})</span></li>`).join('')}</ul></details>` : ''}`;
  }
  /* One achievement's page: every level or series step (upcoming ones included), and the runs
     behind what's been earned. */
  function achRunRows(ids, marks) {
    const byId = new Map(runs().map(r => [r.id, r]));
    return `<ul class="ach-runs">${ids.map(id => {
      const r = byId.get(id), mark = marks && marks.get(id);
      const what = r ? `<span class="muted small">${two(dist(r.distance_m))} ${esc(st.unit)} · ${fmtPace(paceOf(r.duration_s, r.distance_m))}/${esc(st.unit)}</span>` : '';
      return `<li><a href="#runs/${id}">${r ? esc(runDay(r.date, null)) : `Run ${id}`}</a>${what}${mark ? `<span class="tag">${esc(mark)}</span>` : ''}</li>`;
    }).join('')}</ul>`;
  }
  function achBehind(a) {
    if (!a.earned.length) return '';
    if (a.hits) {
      const marks = new Map();
      a.earned.forEach((e, i) => marks.set(e.run, a.levels.length ? `Level ${i + 1}` : 'Earned'));
      const ids = a.hits.map(h => h.run).reverse();
      const more = a.hits_total > a.hits.length ? `<p class="muted small">Showing the latest ${a.hits.length} of ${a.hits_total}.</p>` : '';
      return `<section class="ach-block"><h2>${a.hits_total === 1 ? 'The run' : `${a.hits_total} runs`}</h2>${achRunRows(ids, marks)}${more}</section>`;
    }
    const e = lastEarned(a);
    if (e.runs) {
      const ids = [...e.runs].reverse(), marks = new Map([[e.run, a.levels.length ? `Level ${a.earned.length}` : 'Earned']]);
      return `<section class="ach-block"><h2>${e.runs.length === 1 ? 'The run' : `The ${e.runs.length} runs`}</h2>
        ${e.runs.length > 1 ? `<p class="muted small">The runs it took${a.levels.length ? ` to reach level ${a.earned.length}` : ''}, newest first.</p>` : ''}${achRunRows(ids, marks)}</section>`;
    }
    return `<section class="ach-block"><h2>The runs</h2><p class="muted">Built from ${plural(e.count, 'run')}, reached on <a href="#runs/${e.run}">${esc(runDay(e.date, null))}</a>.</p></section>`;
  }
  /* Record achievements: the bests involved (distance, time, the best it beat, the run). */
  function achDetail(a) {
    const d = a.detail;
    if (!d) return '';
    const day = x => esc(fmtDate(x, { month: 'short', day: 'numeric', year: 'numeric' }));
    const dist = k => PR_DIST.find(p => p[0] === k) || [k, k, 0];
    const w = d.window;
    let note = d.note ? esc(d.note) : '';
    if (w) {
      const left = w.need - w.have, what = w.what;
      note = `${w.have} of ${w.need} ${esc(what)} within ${w.days} days, starting ${day(w.start)}.`
        + (a.earned.length ? '' : w.open ? ` Get ${left} more by ${day(w.until)} to earn it with these.` : ` That stretch ended ${day(w.until)}.`)
        + (what === 'distances' ? ' The distances are the mile, 5K, 10K, half marathon and marathon. Your first run at one sets its 2026 best; after that, any faster one counts.' : '');
    }
    const extra = d.rows.some(r => r.pct != null) ? ['Better by', r => `${one(r.pct)}%`]
      : d.rows.some(r => r.stood != null) ? ['Stood', r => plural(r.stood, 'day')] : null;
    const rows = d.rows.map(r => {
      const [, label, m] = dist(r.key);
      const pace = m && Math.abs(m - unitM()) > 1 ? `<br><span class="muted small">${fmtPace(paceOf(r.t, m))}/${esc(st.unit)}</span>` : '';
      const prev = r.prev != null ? `${clock(r.prev)}<br><span class="muted small">${day(r.prev_date)}</span>` : '<span class="muted">–</span>';
      return `<tr><th scope="row">${esc(label)}</th><td class="n"><strong>${clock(r.t)}</strong>${pace}</td><td class="n">${prev}</td>${extra ? `<td class="n">${esc(extra[1](r))}</td>` : ''}<td class="n"><a class="nw" href="#runs/${r.run}">${day(r.date)}</a></td></tr>`;
    }).join('');
    const table = rows ? `<div class="scroll records" tabindex="0" aria-label="${esc(d.title)}"><table><thead><tr><th></th><th class="n">Time</th><th class="n">Previous best</th>${extra ? `<th class="n">${extra[0]}</th>` : ''}<th class="n">Run</th></tr></thead><tbody>${rows}</tbody></table></div>` : '';
    return `<section class="ach-block"><h2>${esc(d.title)}</h2>${note ? `<p class="muted">${note}</p>` : ''}${table}</section>`;
  }
  /* Achievements with a fixed set to fill (dates, hours, distances): each one, linked to the run that did it. */
  function achSlots(a) {
    const name = k => (a.unit === 'hours' ? `${k % 12 || 12} ${k < 12 ? 'AM' : 'PM'}` : a.unit === 'distances' ? `${k} mi` : String(k));
    const tiles = a.slots.map(s => (s.run
      ? `<li class="got"><a href="#runs/${s.run}" aria-label="${esc(`${name(s.key)}: done ${runDay(s.date, null)}. Open the run`)}"><strong>${esc(name(s.key))}</strong><span class="small">${esc(runDay(s.date, null))}</span></a></li>`
      : `<li aria-label="${esc(`${name(s.key)}: to go`)}"><strong>${esc(name(s.key))}</strong></li>`)).join('');
    return `<section class="ach-block"><ul class="ach-slots">${tiles}</ul></section>`;
  }
  function achLadder(a, list) {
    const when = e => `<a href="#runs/${e.run}">${esc(fmtDate(e.date, { month: 'short', day: 'numeric', year: 'numeric' }))}</a>`;
    const target = (v, u) => (u && u !== 'records' && u !== 'runs' ? (u === 'time' ? `under ${clock(v)}` : amount(v, u)) : u === 'runs' ? amount(v, u) : '');
    let rows = [];
    if (a.series) {
      const members = seriesOrder(list.map((x, i) => ({ a: x, i })).filter(m => m.a.series === a.series)).map(m => m.a);
      if (members.length > 1) {
        let nextShown = false, nextAt = -1, lastGot = -1;
        rows = members.map((m, k) => {
          const got = m.earned.length && m.next == null, isNext = !got && !nextShown;
          if (isNext) { nextShown = true; nextAt = k; }
          if (got) lastGot = k;
          const status = got ? `Earned ${when(lastEarned(m))}` : isNext && progressText(m) ? esc(progressText(m)) : 'To go';
          return { name: m.id === a.id ? esc(m.name) : `<a href="#achievements/${esc(m.id)}">${esc(m.name)}</a>`,
                   desc: esc(m.description), status, got, here: m.id === a.id, next: isNext };
        });
        /* Long series: the last few earned and the next few to go, the rest behind "Show all". */
        const here = members.findIndex(m => m.id === a.id);
        const lo = Math.max(0, Math.min(lastGot, here) - 2), hi = Math.max(nextAt + 4, here + 1, lastGot + 1, 5);
        const far = k => members.length > 10 && (k < lo || k > hi);
        const hidden = rows.filter((_, k) => far(k)).length;
        return `<section class="ach-block"><div class="runs-head"><h2>The series</h2><span class="muted small">Step ${here + 1} of ${members.length}</span></div><ol class="ach-ladder${hidden ? ' trimmed' : ''}">${rows.map((r, k) => `<li class="${r.got ? 'got' : ''}${r.here ? ' here' : ''}${r.next ? ' next' : ''}${far(k) ? ' far' : ''}"><div><strong>${r.name}</strong><span class="muted small">${r.desc}</span></div><span class="small">${r.status}</span></li>`).join('')}</ol>${hidden ? `<button class="btn" type="button" data-ach-all>Show all ${members.length} steps</button>` : ''}</section>`;
      }
    }
    if (a.levels.length) {
      rows = a.levels.map((lv, i) => {
        const e = a.earned.find(x => x.at === lv), isNext = !e && lv === a.next;
        const status = e ? `Earned ${when(e)}` : isNext && progressText(a) ? esc(progressText(a)) : 'To go';
        const t = target(lv, a.unit);
        return `<li class="${e ? 'got' : ''}${isNext ? ' next' : ''}"><div><strong>Level ${i + 1}</strong>${t ? `<span class="muted small">${esc(t)}</span>` : ''}</div><span class="small">${status}</span></li>`;
      });
      return `<section class="ach-block"><h2>Levels</h2><ol class="ach-ladder">${rows.join('')}</ol></section>`;
    }
    return '';
  }
  function renderAch(root, id) {
    const back = backLink('#achievements', 'Achievements');
    if (!st.ach) { root.innerHTML = `${back}${st.achError ? `<p class="notice" role="alert">${esc(st.achError)}</p>` : '<p class="muted">Loading…</p>'}`; return; }
    const list = achList(), a = list.find(x => x.id === id);
    if (!a) { root.innerHTML = `${back}<p class="muted">There's no achievement called “${esc(id)}”.</p>`; return; }
    root.innerHTML = `${back}
      <div class="ach-detail"><p class="muted small">${esc(a.group)}</p><h1>${esc(a.name)}</h1><p>${esc(a.description)}</p>
        ${achCard(a).replace(/^<article class="ach[^"]*">.*?<\/p>/s, '<div class="ach-status">').replace(/<\/article>$/, '</div>')}</div>
      ${a.slots ? achSlots(a) : `${achDetail(a)}
      ${st.index ? achBehind(a) : a.earned.length ? '<p class="muted">Loading the runs…</p>' : ''}
      ${achLadder(a, list)}`}
      <p class="back-bottom">${back}</p>`;
  }
  function runAchievements(id) {
    const hits = [];
    achList().forEach(a => a.earned.forEach((e, i) => { if (e.run === id) hits.push({ a, level: a.levels.length ? i + 1 : null }); }));
    if (!hits.length) return '';
    return `<section class="ach-block"><h2>Earned on this run</h2><div class="ach-chips">${hits.map(h => `<a class="ach-chip" href="#achievements/${esc(h.a.id)}" title="${esc(h.a.description)}">${esc(h.a.name)}${h.level ? ` <span class="muted">· level ${h.level}</span>` : ''}</a>`).join('')}</div></section>`;
  }

  /* ---------- Shoes: stored by Mile Marker (/api/shoes), distances from the run copy ---------- */
  async function loadShoes() {
    try { st.shoes = await api('shoes'); st.shoesError = ''; }
    catch (e) { st.shoesError = e.message; }
    render();
  }
  async function saveShoes(next) {
    const prev = st.shoes;
    st.shoes = next; render();
    try {
      st.shoes = await api('shoes', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
      st.shoesError = '';
      return true;
    } catch (e) { st.shoes = prev; st.shoesError = `Couldn't save: ${e.message}`; render(); return false; }
  }
  const shoeList = () => (st.shoes && st.shoes.shoes) || [];
  /* The pair a run was in: the one picked on its page, or else the newest pair started on or
     before that day and not retired before it. null means no shoes. */
  function autoShoe(date) {
    return shoeList().filter(x => x.started <= date && (!x.retired || date <= x.retired))
      .sort((a, b) => b.started.localeCompare(a.started))[0] || null;
  }
  function shoeFor(r) {
    const pick = st.shoes && st.shoes.runs[String(r.id)];
    if (pick === 'none') return null;
    return (pick && shoeList().find(x => x.id === pick)) || autoShoe(r.date);
  }
  function shoeUse(shoe) {
    const mine = runs().filter(r => { const x = shoeFor(r); return x && x.id === shoe.id; });
    return { n: mine.length, m: shoe.start_m + mine.reduce((a, r) => a + r.distance_m, 0), last: mine.reduce((a, r) => (r.date > a ? r.date : a), '') };
  }
  const shoeLine = x => [x.size ? `size ${x.size}` : '', x.inserts].filter(Boolean).join(' · ');
  function shoeCard(x, full) {
    const u = shoeUse(x), lim = x.limit_m, r = lim ? Math.min(1, u.m / lim) : null;
    const left = lim ? lim - u.m : null;
    const status = x.retired ? `Retired ${esc(runDay(x.retired, null))}` : lim ? (left > 0 ? `${one(dist(left))} ${esc(st.unit)} to go` : 'Past its mileage') : '';
    return `<div class="shoe${x.retired ? ' retired' : ''}${lim && left <= 0 && !x.retired ? ' worn' : ''}">
      <h3>${esc(x.name)}</h3>${shoeLine(x) ? `<p class="small muted">${esc(shoeLine(x))}</p>` : ''}
      <p><strong>${one(dist(u.m))}</strong> ${esc(st.unit)}${lim ? ` <span class="muted">of ${one(dist(lim))}</span>` : ''}</p>
      ${r != null ? `<div class="track" role="img" aria-label="${Math.round(r * 100)}% of its mileage"><i style="width:${Math.round(r * 100)}%"></i></div>` : ''}
      <span class="small muted">${plural(u.n, 'run')} · since ${esc(runDay(x.started, null))}${status ? ` · ${status}` : ''}</span>
      ${full && x.notes ? `<p class="small">${esc(x.notes)}</p>` : ''}
      ${full ? `<div class="actions"><button class="btn" type="button" data-shoe="edit" data-id="${esc(x.id)}">Edit</button>
        ${x.retired ? `<button class="btn" type="button" data-shoe="unretire" data-id="${esc(x.id)}">Back in use</button>` : `<button class="btn" type="button" data-shoe="retire" data-id="${esc(x.id)}">Retire</button>`}</div>` : ''}</div>`;
  }
  function shoesSummary() {
    if (!st.shoes) return st.shoesError ? `<section class="ach-summary"><h2>Shoes</h2><p class="muted small">${esc(st.shoesError)}</p></section>` : '';
    const live = shoeList().filter(x => !x.retired).sort((a, b) => b.started.localeCompare(a.started));
    return `<section class="ach-summary"><div class="runs-head"><h2>Shoes</h2><a class="go" href="#stats/shoes">${live.length ? 'All shoes →' : 'Add a pair →'}</a></div>
      ${live.length ? `<div class="ach-grid">${live.map(x => shoeCard(x, false)).join('')}</div>` : '<p class="muted">Track how far each pair has gone.</p>'}</section>`;
  }
  function shoeForm(x) {
    const v = x || { name: '', size: '', inserts: '', notes: '', started: today(), retired: null, limit_m: 400 * MILE, start_m: 0 };
    const n = m => (m ? one(dist(m)) : '');
    return `<form class="step shoe-form" data-shoe-form="${x ? esc(x.id) : 'new'}">
      <h2>${x ? 'Edit shoes' : 'Add shoes'}</h2>
      <div class="fields">
        <label class="field"><span>Shoes</span><input type="text" name="name" required maxlength="80" value="${esc(v.name)}" placeholder="Brand and model"></label>
        <label class="field"><span>Size</span><input type="text" name="size" maxlength="20" value="${esc(v.size)}"></label>
        <label class="field"><span>Inserts</span><input type="text" name="inserts" maxlength="80" value="${esc(v.inserts)}"></label>
      </div>
      <div class="fields">
        <label class="field"><span>First run</span><input type="date" name="started" required value="${esc(v.started)}"></label>
        <label class="field"><span>Retire at (${esc(st.unit)})</span><input type="number" name="limit" min="0" step="any" value="${esc(n(v.limit_m))}"><span class="small muted">Often 300–500 mi. Leave empty for none.</span></label>
        <label class="field"><span>Already run (${esc(st.unit)})</span><input type="number" name="start" min="0" step="any" value="${esc(n(v.start_m))}"><span class="small muted">Distance before tracking here.</span></label>
      </div>
      <label class="field"><span>Notes</span><textarea name="notes" rows="2" maxlength="300">${esc(v.notes)}</textarea></label>
      ${st.shoeFormError ? `<p class="form-error" role="alert">${esc(st.shoeFormError)}</p>` : ''}
      <div class="actions"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-shoe="cancel">Cancel</button>
        ${x ? `<button class="btn danger" type="button" data-shoe="delete" data-id="${esc(x.id)}">Delete</button>` : ''}</div></form>`;
  }
  function renderShoes(root) {
    const back = '<a class="back" href="#stats">← Stats</a>';
    if (!st.shoes) { root.innerHTML = `${back}${st.shoesError ? `<p class="notice" role="alert">${esc(st.shoesError)}</p>` : '<p class="muted">Loading your shoes…</p>'}`; return; }
    const all = [...shoeList()].sort((a, b) => b.started.localeCompare(a.started));
    const live = all.filter(x => !x.retired), old = all.filter(x => x.retired);
    const editing = st.shoeEdit === 'new' ? null : all.find(x => x.id === st.shoeEdit);
    root.innerHTML = `${back}<div class="runstats-head"><h1>Shoes</h1></div>
      ${st.shoesError ? `<p class="notice" role="alert">${esc(st.shoesError)}</p>` : ''}
      <p class="muted">Each run counts toward the newest pair you'd started by that day. Pick a different pair on a run's page if you swapped.</p>
      ${st.shoeEdit ? shoeForm(editing) : `<div class="actions"><button class="btn primary" type="button" data-shoe="add">Add shoes</button></div>`}
      ${live.length ? `<section class="ach-block"><h2>In use</h2><div class="ach-grid">${live.map(x => shoeCard(x, true)).join('')}</div></section>` : ''}
      ${old.length ? `<section class="ach-block"><h2>Retired</h2><div class="ach-grid">${old.map(x => shoeCard(x, true)).join('')}</div></section>` : ''}`;
    const f = root.querySelector('.shoe-form input[name=name]');
    if (f && document.activeElement === document.body) f.focus();
  }
  function runShoe(id, date) {
    if (!st.shoes || !shoeList().length) return '';
    const pick = st.shoes.runs[String(id)] || '', auto = autoShoe(date);
    const opts = [['', `Automatic: ${auto ? auto.name : 'none'}`], ...shoeList().map(x => [x.id, `${x.name}${shoeLine(x) ? ` (${shoeLine(x)})` : ''}`]), ['none', 'No shoes recorded']];
    return `<label class="field run-shoe"><span>Shoes</span><select data-shoe-run="${id}">${opts.map(([k, l]) => `<option value="${esc(k)}" ${k === pick ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  }
  function shoeFromForm(form, old) {
    const g = k => form.elements[k].value.trim();
    const m = k => { const v = parseFloat(g(k)); return v > 0 ? Math.round(v * unitM()) : null; };
    return { ...(old || { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), retired: null }),
      name: g('name'), size: g('size'), inserts: g('inserts'), notes: g('notes'), started: g('started'), limit_m: m('limit'), start_m: m('start') || 0 };
  }

  /* ---------- One run: #runs/<id> ---------- */
  const details = new Map();   // id -> { activity, error }
  async function loadRun(id) {
    if (details.has(id)) return;
    details.set(id, { loading: true });
    let entry;
    try {
      entry = { activity: await api(`runs/${id}`) };
    } catch (e) { entry = { error: e.message }; }
    details.set(id, entry);
    render();
  }

  /* The recorded series, with moving time: Smashrun's pauseIndexes mark the gap just before
     each listed point, and leaving those gaps out gives its moving time. */
  function seriesOf(a) {
    const keys = a.recordingKeys || [], vals = a.recordingValues || [];
    const get = k => (keys.includes(k) ? vals[keys.indexOf(k)] : null);
    const clockS = get('clock'), distKm = get('distance');
    if (!clockS || !distKm) return null;
    const n = clockS.length, pauses = new Set(a.pauseIndexes || []);
    const t = new Array(n), d = new Array(n);
    let best = 0;
    for (let i = 0; i < n; i++) {
      t[i] = i === 0 ? 0 : t[i - 1] + (pauses.has(i) ? 0 : Math.max(0, (clockS[i] ?? clockS[i - 1]) - (clockS[i - 1] ?? 0)));
      const v = distKm[i];
      if (v != null && v * 1000 > best) best = v * 1000;
      d[i] = best;
    }
    const clean = (arr, ok) => (arr ? arr.map(v => (v != null && ok(v) ? v : null)) : null);
    const lat = get('latitude'), lon = get('longitude');
    const good = i => lat && lat[i] != null && lon[i] != null && !(lat[i] === -1 && lon[i] === -1) && !(lat[i] === 0 && lon[i] === 0) && Math.abs(lat[i]) <= 90 && Math.abs(lon[i]) <= 180;
    return {
      n, t, d, total: d[n - 1],
      lat: lat ? lat.map((v, i) => (good(i) ? v : null)) : null,
      lon: lon ? lon.map((v, i) => (good(i) ? v : null)) : null,
      elev: a.isBadElevation ? null : clean(get('elevation'), () => true),
      cad: clean(get('cadence'), v => v > 40 && v < 130),            // strides/min; below 40 means walking or stopped
      hr: a.isBadHR ? null : clean(get('heartRate'), v => v > 30 && v < 240)
    };
  }
  /* Index of the last point at or before distance x (binary search on the running distance). */
  function at(d, x) {
    let lo = 0, hi = d.length - 1;
    if (x <= d[0]) return 0;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (d[mid] <= x) lo = mid; else hi = mid; }
    return lo;
  }
  function interp(s, arr, x) {
    const i = at(s.d, x), j = Math.min(s.n - 1, i + 1);
    const span = s.d[j] - s.d[i], f = span > 0 ? (x - s.d[i]) / span : 0;
    const a = arr[i], b = arr[j];
    if (a == null && b == null) {
      for (let k = 1; k < 40; k++) { if (arr[i - k] != null) return arr[i - k]; if (arr[j + k] != null) return arr[j + k]; }
      return null;
    }
    if (a == null) return b; if (b == null) return a;
    return a + (b - a) * f;
  }
  const timeAt = (s, x) => interp(s, s.t, x);
  /* Grade-adjusted distance: each 10 m counts as the flat distance with the same energy cost
     (Minetti et al. 2002), after smoothing elevation over ~100 m. Same method as run_smooth's
     training.py. Returns cumulative flat metres at each 10 m step, or null without elevation. */
  const minetti = i => { i = Math.max(-0.45, Math.min(0.45, i)); return 155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6; };
  function flatOf(s) {
    if (!s.elev || !s.elev.some(v => v != null) || s.total < 20) return null;
    const step = 10, n = Math.floor(s.total / step) + 1, e = new Array(n);
    for (let k = 0; k < n; k++) e[k] = interp(s, s.elev, k * step);
    if (e.some(v => v == null)) return null;
    const w = 10, sm = e.map((_, k) => { let a = 0; for (let j = k - (w >> 1); j < k - (w >> 1) + w; j++) a += e[Math.max(0, Math.min(n - 1, j))]; return a / w; });
    const cum = [0];
    for (let k = 1; k < n; k++) cum.push(cum[k - 1] + step * minetti((sm[k] - sm[k - 1]) / step) / 3.6);
    return { step, cum };
  }
  const flatAt = (f, x) => { const k = Math.min(f.cum.length - 2, Math.max(0, Math.floor(x / f.step))), r = x / f.step - k; return f.cum[k] + (f.cum[k + 1] - f.cum[k]) * Math.min(1, r); };
  function splitsOf(s) {
    const U = unitM(), out = [], flat = flatOf(s);
    for (let k = 0; k * U < s.total - 1; k++) {
      const from = k * U, to = Math.min((k + 1) * U, s.total), frac = (to - from) / U;
      if (frac < 0.03) break;
      const secs = timeAt(s, to) - timeAt(s, from);
      const e0 = s.elev ? interp(s, s.elev, from) : null, e1 = s.elev ? interp(s, s.elev, to) : null;
      const fm = flat && flat.cum.length > 1 ? flatAt(flat, to) - flatAt(flat, from) : null;
      out.push({ k: k + 1, frac, to, secs, pace: secs / frac, gap: fm > 0 ? secs / (fm / U) : null, elev: e0 != null && e1 != null ? e1 - e0 : null });
    }
    return out;
  }
  /* Values every `step` metres for the charts. Pace is averaged over 200 m of moving time,
     so single GPS jumps don't spike it. */
  function sampled(s) {
    const steps = 300, step = s.total / steps, half = 100, rows = [], flat = flatOf(s);
    for (let k = 0; k <= steps; k++) {
      const x = k * step, a = Math.max(0, x - half), b = Math.min(s.total, x + half);
      const secs = timeAt(s, b) - timeAt(s, a);
      const i0 = at(s.d, a), i1 = Math.max(i0, at(s.d, b));
      /* The hill-adjusted pace over 400 m: grade turns small elevation wobbles into big pace swings. */
      const ga = Math.max(0, x - 2 * half), gb = Math.min(s.total, x + 2 * half), gsecs = timeAt(s, gb) - timeAt(s, ga);
      const fm = flat && gb - ga > 50 ? flatAt(flat, gb) - flatAt(flat, ga) : 0;
      rows.push({
        x, pace: b - a > 50 && secs > 0 ? secs / dist(b - a) : null,
        gap: fm > 50 && gsecs > 0 ? gsecs / dist(fm) : null,
        elev: s.elev ? interp(s, s.elev, x) : null,
        cad: s.cad ? mean(s.cad, i0, i1) : null,
        hr: s.hr ? mean(s.hr, i0, i1) : null
      });
    }
    return rows;
  }
  function mean(arr, i0, i1) {
    let sum = 0, n = 0;
    for (let i = i0; i <= i1; i++) if (arr[i] != null) { sum += arr[i]; n++; }
    return n ? sum / n : null;
  }
  /* Round tick values in the units shown (scale converts stored values to shown ones). */
  function ticksFor(lo, hi, scale, steps) {
    const a = lo * scale, b = hi * scale, span = b - a;
    const step = steps.find(st => span / st <= 4) || steps[steps.length - 1];
    const out = [];
    for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(v / scale);
    return out;
  }
  function pct(vals, p) { const v = vals.filter(x => x != null).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))] : null; }

  /* Charts against distance share one cursor: hovering any of them moves the line in all of
     them, the dot on the route and the readout above. */
  let cursorHooks = [];
  function setCursor(x) { cursorHooks.forEach(f => f(x)); }
  /* under: a second series drawn faintly behind the main one, on the same scale. */
  function drawTrack(host, rows, { key, under, showUnder = true, fmt, invert, color, total, clip, scale = 1, steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500], height = 150 }) {
    const width = Math.max(260, host.clientWidth || 600);
    const m = { l: 46, r: 10, t: 10, b: 22 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const vals = rows.flatMap(r => [r[key], under && showUnder ? r[under] : null]).filter(v => v != null);
    if (!vals.length) { host.innerHTML = ''; return; }
    let lo = clip ? pct(vals, 0.03) : Math.min(...vals), hi = clip ? pct(vals, 0.97) : Math.max(...vals);
    const padY = Math.max((hi - lo) * 0.12, clip ? 10 : 2);
    lo -= padY; hi += padY;
    const X = x => m.l + (x / total) * pw;
    const Y = v => { const f = (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo); return invert ? m.t + f * ph : m.t + ph - f * ph; };
    const unitLen = unitM(), stepX = total / unitLen > 8 ? 2 : total / unitLen < 3 ? 0.5 : 1;
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="${esc(host.dataset.alt || '')}">`;
    ticksFor(lo, hi, scale, steps).forEach(v => {
      svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${esc(fmt(v))}</text>`;
    });
    for (let u = 0; u * unitLen <= total + 1; u += stepX) svg += `<text x="${X(u * unitLen)}" y="${height - 5}" text-anchor="middle">${one(u)}</text>`;
    const line = k => { let d = '', pen = false; rows.forEach(r => { const v = r[k]; if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(r.x).toFixed(1)} ${Y(v).toFixed(1)}`; pen = true; }); return d; };
    if (under && showUnder) svg += `<path d="${line(under)}" fill="none" stroke="var(${color})" stroke-opacity=".35" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    svg += `<path d="${line(key)}" fill="none" stroke="var(${color})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" visibility="hidden"/><circle class="cdot" r="4" fill="var(${color})" stroke="var(--bg)" stroke-width="2" visibility="hidden"/></svg>`;
    host.innerHTML = svg;
    const cross = host.querySelector('.cross'), dot = host.querySelector('.cdot');
    cursorHooks = cursorHooks.filter(f => f.host !== host);   /* redrawn: drop this chart's old hook */
    cursorHooks.push(Object.assign(x => {
      if (x == null) { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); return; }
      const px = X(x), r = rows[Math.round((x / total) * (rows.length - 1))];
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      if (r && r[key] != null) { dot.setAttribute('cx', px); dot.setAttribute('cy', Y(r[key])); dot.setAttribute('visibility', 'visible'); } else dot.setAttribute('visibility', 'hidden');
    }, { host }));
    const move = e => {
      const box = host.getBoundingClientRect(), px = (e.clientX - box.left) * (width / box.width);
      setCursor(Math.max(0, Math.min(total, ((px - m.l) / pw) * total)));
    };
    host.onpointermove = move; host.onpointerdown = move; host.onpointerleave = () => setCursor(null);
  }
  /* Heart rate against grade-adjusted pace, one dot per 200 m, shaded from start (faint) to
     finish (bright). Down and to the right is less effort for the speed; dots climbing as they
     brighten at the same pace are drift (fatigue, heat). */
  /* lag: seconds of moving time to look ahead for the heart rate, since it trails effort. */
  const LAG_KEY = 'mile-marker-hr-lag', LAGS = [0, 30, 60];
  const ADJ_KEY = 'mile-marker-show-adjusted';
  function readAdj() { try { return localStorage.getItem(ADJ_KEY) !== '0'; } catch (e) { return true; } }
  function readLag() { try { const v = Number(localStorage.getItem(LAG_KEY)); return LAGS.includes(v) ? v : 0; } catch (e) { return 0; } }
  function hrGapPoints(s, lag = 0) {
    const flat = flatOf(s);
    if (!flat || !s.hr) return [];
    const seg = 200, out = [], end = s.t[s.n - 1];
    const atT = x => { let lo = 0, hi = s.n - 1; if (x <= s.t[0]) return 0; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s.t[mid] <= x) lo = mid; else hi = mid; } return lo; };
    for (let a = 0; a + seg / 2 < s.total; a += seg) {
      const b = Math.min(s.total, a + seg), ta = timeAt(s, a), tb = timeAt(s, b), secs = tb - ta, fm = flatAt(flat, b) - flatAt(flat, a);
      if (tb + lag > end) break;
      const i0 = atT(ta + lag), hr = mean(s.hr, i0, Math.max(i0, atT(tb + lag)));
      if (secs > 0 && fm > 0 && hr != null) out.push({ x: (a + b) / 2, gap: secs / dist(fm), hr });
    }
    return out;
  }
  function drawHrGap(host, pts, easyMax) {
    const width = Math.max(260, host.clientWidth || 600), height = 240;
    const m = { l: 40, r: 12, t: 12, b: 26 }, pw = width - m.l - m.r, ph = height - m.t - m.b;
    const g = pts.map(p => p.gap), h = pts.map(p => p.hr).concat(easyMax ? [easyMax] : []);
    let slow = pct(g, 0.97) + 15, fast = pct(g, 0.02) - 15;
    const span = slow - fast, stepX = span > 600 ? 120 : span > 240 ? 60 : 30;
    fast = Math.floor(fast / stepX) * stepX; slow = Math.ceil(slow / stepX) * stepX;
    let lo = Math.floor((Math.min(...h) - 5) / 10) * 10, hi = Math.ceil((Math.max(...h) + 5) / 10) * 10;
    const X = v => m.l + ((slow - Math.max(fast, Math.min(slow, v))) / (slow - fast)) * pw;   // faster to the right
    const Y = v => m.t + ph - ((v - lo) / (hi - lo)) * ph;
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="${esc(host.dataset.alt || '')}">`;
    for (let v = lo; v <= hi; v += hi - lo > 60 ? 20 : 10) svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    for (let v = fast; v <= slow; v += stepX) svg += `<text x="${X(v)}" y="${height - 6}" text-anchor="middle">${fmtPace(v)}</text>`;
    if (easyMax) svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(easyMax)}" y2="${Y(easyMax)}" stroke="var(--c-easy)" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${width - m.r}" y="${Y(easyMax) - 5}" text-anchor="end">Easy up to ${easyMax}</text>`;
    const n = Math.max(1, pts.length - 1);
    pts.forEach((p, i) => { svg += `<circle cx="${X(p.gap).toFixed(1)}" cy="${Y(p.hr).toFixed(1)}" r="4.5" fill="var(--c-run)" fill-opacity="${(0.2 + 0.8 * i / n).toFixed(2)}" stroke="var(--bg)" stroke-width="1.5"/>`; });
    svg += `<circle class="cdot" r="6" fill="none" stroke="var(--fg)" stroke-width="2" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    const tip = host.querySelector('.tip'), ring = host.querySelector('.cdot');
    const hide = () => { tip.hidden = true; ring.setAttribute('visibility', 'hidden'); };
    const show = e => {
      const box = host.getBoundingClientRect(), k = width / box.width, px = (e.clientX - box.left) * k, py = (e.clientY - box.top) * k;
      let best = null, bd = Infinity;
      pts.forEach(p => { const d = (X(p.gap) - px) ** 2 + (Y(p.hr) - py) ** 2; if (d < bd) { bd = d; best = p; } });
      if (!best || bd > 30 * 30) return hide();
      ring.setAttribute('cx', X(best.gap)); ring.setAttribute('cy', Y(best.hr)); ring.setAttribute('visibility', 'visible');
      tip.innerHTML = `<b>${two(dist(best.x))} ${esc(st.unit)} in</b>${fmtPace(best.gap)}/${esc(st.unit)} GAP<br>${Math.round(best.hr)} bpm`;
      tip.hidden = false;
      const cx = X(best.gap) / k, tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(box.width - tw, cx > box.width / 2 ? cx - tw - 12 : cx + 12))}px`;
      tip.style.top = '8px';
    };
    host.onpointermove = show; host.onpointerdown = show; host.onpointerleave = hide;
  }
  /* A faint street map behind the route, from run_smooth's local copy of OpenStreetMap. Drawn
     once it arrives; if it doesn't (no map for that area, or the smoother is down) the route
     stands on its own. Inside the box it's drawn as is; past the edge (the svg doesn't clip) a
     fainter copy fades out over HALO px. The box is rounded out to 1e-4° so redraws hit the cache. */
  const streetCache = new Map(), HALO = 100;
  function drawStreets(svg, width, height, unP, P) {
    const [n, w] = unP(-HALO, -HALO), [s, e] = unP(width + HALO, height + HALO);
    const box = [Math.floor(s * 1e4) / 1e4, Math.floor(w * 1e4) / 1e4, Math.ceil(n * 1e4) / 1e4, Math.ceil(e * 1e4) / 1e4];
    if (box[2] - box[0] > 0.4 || box[3] - box[1] > 0.4) return;
    const key = box.map(v => v.toFixed(4)).join(',');
    if (!streetCache.has(key)) streetCache.set(key, fetch(`api/streets/${key}`).then(r => (r.ok ? r.json() : null)).catch(() => null));
    streetCache.get(key).then(map => {
      if (!map || !map.ways || !map.ways.length || !svg.isConnected) return;
      const d = ['', '', ''];
      for (const way of map.ways) {
        let la = way[1], lo = way[2], [x, y] = P(la / 1e5, lo / 1e5), part = `M${x.toFixed(1)} ${y.toFixed(1)}`;
        for (let i = 3; i < way.length; i += 2) {
          la += way[i]; lo += way[i + 1]; [x, y] = P(la / 1e5, lo / 1e5);
          part += `L${x.toFixed(1)} ${y.toFixed(1)}`;
        }
        d[way[0]] += part;
      }
      const paths = `<path class="st-path" d="${d[2]}"/><path class="st-street" d="${d[1]}"/><path class="st-major" d="${d[0]}"/>`;
      const H = HALO, outer = `x="${-H}" y="${-H}" width="${width + 2 * H}" height="${height + 2 * H}"`;
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'streets');
      g.setAttribute('aria-hidden', 'true');
      /* The halo's mask: the box blurred outwards, with the box itself cut out so the two
         layers don't stack inside it. */
      g.innerHTML = `<defs>
          <clipPath id="st-in"><rect width="${width}" height="${height}"/></clipPath>
          <filter id="st-blur" ${outer} filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation="${H / 5}"/></filter>
          <mask id="st-fade" maskUnits="userSpaceOnUse" ${outer}>
            <rect x="${-H / 2}" y="${-H / 2}" width="${width + H}" height="${height + H}" fill="#fff" filter="url(#st-blur)"/>
            <rect width="${width}" height="${height}" fill="#000"/>
          </mask></defs>
        <g class="st-halo" mask="url(#st-fade)">${paths}</g>
        <g clip-path="url(#st-in)">${paths}</g>`;
      svg.insertBefore(g, svg.firstChild);
    });
  }
  /* The GPS track as a line, north up, with a marker at each mile or km. No map tiles. */
  function drawRoute(host, s, splits) {
    const pts = [];
    for (let i = 0; i < s.n; i++) if (s.lat[i] != null) pts.push(i);
    if (pts.length < 2) { host.innerHTML = '<p class="muted small">No GPS track for this run.</p>'; return; }
    const lats = pts.map(i => s.lat[i]), lons = pts.map(i => s.lon[i]);
    const lat0 = (Math.min(...lats) + Math.max(...lats)) / 2, kx = Math.cos(lat0 * Math.PI / 180);
    const xs = lons.map(v => v * kx), ys = lats.map(v => -v);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const width = Math.max(240, host.clientWidth || 400), pad = 16;
    const spanX = Math.max(maxX - minX, 1e-9), spanY = Math.max(maxY - minY, 1e-9);
    const height = Math.round(Math.min(Math.max(width * (spanY / spanX), 220), 460));
    const sc = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
    const ox = (width - spanX * sc) / 2, oy = (height - spanY * sc) / 2;
    const P = (la, lo) => [ox + (lo * kx - minX) * sc, oy + (-la - minY) * sc];
    const every = Math.max(1, Math.floor(pts.length / 1200));
    let d = '';
    pts.forEach((i, k) => { if (k % every && k !== pts.length - 1) return; const [x, y] = P(s.lat[i], s.lon[i]); d += `${d ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; });
    const [sx, sy] = P(lats[0], lons[0]), [ex, ey] = P(lats[lats.length - 1], lons[lons.length - 1]);
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="The route of this run, north up">
      <path d="${d}" fill="none" stroke="var(--c-run)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    splits.filter(p => p.frac > 0.999).forEach(p => {
      const la = interp(s, s.lat, p.to), lo = interp(s, s.lon, p.to);
      if (la == null) return;
      const [x, y] = P(la, lo);
      svg += `<circle cx="${x}" cy="${y}" r="8" fill="var(--bg)" stroke="var(--c-run)" stroke-width="1.5"/><text x="${x}" y="${y + 3.5}" text-anchor="middle" class="value" style="font-size:10px">${p.k}</text>`;
    });
    svg += `<circle cx="${ex}" cy="${ey}" r="6" fill="var(--primary)" stroke="var(--bg)" stroke-width="2"/><circle cx="${sx}" cy="${sy}" r="6" fill="var(--good)" stroke="var(--bg)" stroke-width="2"/>
      <circle class="cdot" r="6" fill="var(--fg)" stroke="var(--bg)" stroke-width="2" visibility="hidden"/></svg>`;
    host.innerHTML = svg;
    drawStreets(host.querySelector('svg'), width, height, (x, y) => [-((y - oy) / sc + minY), ((x - ox) / sc + minX) / kx], P);
    const dot = host.querySelector('.cdot');
    cursorHooks.push(x => {
      const la = x == null ? null : interp(s, s.lat, x), lo = x == null ? null : interp(s, s.lon, x);
      if (la == null) { dot.setAttribute('visibility', 'hidden'); return; }
      const [px, py] = P(la, lo);
      dot.setAttribute('cx', px); dot.setAttribute('cy', py); dot.setAttribute('visibility', 'visible');
    });
  }

  function notableBlock(id, date) {
    const ns = notablesOf(id);
    if (!ns.length) return '';
    const li = n => `<li>${notableText(n, date)}${n.m === 'place' && !n.since ? '' : ` <span class="muted small">${n.since ? `· beat ${plural(n.n, 'run')}` : `· all ${plural(n.n, 'run')} before`}</span>`}</li>`;
    return `<section class="notables"><h2 class="small-h">Notable</h2><ul>${ns.slice(0, 3).map(li).join('')}</ul>
      ${ns.length > 3 ? `<details><summary class="small">${ns.length - 3} more</summary><ul>${ns.slice(3).map(li).join('')}</ul></details>` : ''}</section>`;
  }
  function renderRun(root, id) {
    const row = runs().find(r => r.id === id) || ((st.index && st.index.runs) || []).find(r => r.id === id);
    const entry = details.get(id);
    const back = backLink('#runs', 'All runs');
    if (!entry || entry.loading) { root.innerHTML = `${back}<p class="muted">Loading the run…</p>`; return; }
    if (entry.error) {
      /* A run newer than the last sync (today's, say): offer the sync right here. */
      const busy = st.sync && (st.sync.status === 'queued' || st.sync.status === 'running');
      const notCopied = /local copy/i.test(entry.error);
      root.innerHTML = `${back}<p class="notice" role="alert">${esc(notCopied ? 'This run isn’t in the copy on the server yet.' : entry.error)}</p>
        ${notCopied ? `<div class="actions"><button class="btn primary" type="button" data-stats="sync" ${busy ? 'disabled' : ''}>${busy ? 'Syncing…' : 'Sync now'}</button></div>${st.syncError ? `<p class="form-error">${esc(st.syncError)}</p>` : ''}` : ''}`;
      return;
    }
    const a = entry.activity, s = seriesOf(a), sum = row || null;
    const start = a.startDateTimeLocal || '', date = start.slice(0, 10);
    const timeOfDay = start.length > 15 ? new Date(`2000-01-01T${start.slice(11, 16)}`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
    const distM = (a.distance || 0) * 1000, dur = a.duration || 0, user = st.index && st.index.user_name;
    const tags = `${a.isRace ? '<span class="tag">Race</span>' : ''}${/^smoothrun-/.test(a.externalId || '') ? '<span class="tag">Smoothed</span>' : ''}${a.isTreadmill ? '<span class="tag">Treadmill</span>' : ''}`;
    const cadAvg = a.cadenceAverage ? Math.round(a.cadenceAverage * 2) : null;
    /* Smashrun's reading where it has one; Open-Meteo's hours fill the gaps and add wind, UV and rain. */
    const wx = (sum && sum.wx) || null;
    const smSky = a.weatherType && a.weatherType !== 'none' ? a.weatherType.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/partlycloudy/i, 'partly cloudy') : '';
    const tC = a.temperature != null ? a.temperature : wx && wx.temp_f != null ? (wx.temp_f - 32) * 5 / 9 : null;
    const hum = a.humidity != null ? a.humidity : wx && wx.humidity != null ? Math.round(wx.humidity) : null;
    const windMph = a.windSpeed != null ? a.windSpeed / 1.609344 : wx ? wx.wind_mph : null;
    const weather = [tC != null ? fmtTemp(tC) + (st.unit === 'km' ? 'C' : 'F') : '', smSky || (wx ? skyOf(wx.codes) : ''),
      hum != null ? `${hum}% humidity` : '', windMph != null ? `wind ${st.unit === 'km' ? `${Math.round(windMph * 1.609344)} km/h` : `${Math.round(windMph)} mph`}` : '',
      wx && wx.precip_mm >= 0.1 ? `${st.unit === 'km' ? `${wx.precip_mm.toFixed(1)} mm` : `${(wx.precip_mm / 25.4).toFixed(2)} in`} of rain` : '',
      wx && wx.uv_max != null && wx.uv_max >= 1 ? `UV ${Math.round(wx.uv_max)}` : ''].filter(Boolean).join(' · ');
    const filled = wx && (a.temperature == null || !smSky || a.humidity == null);
    const seg = ['mi', 'km'].map(u => `<label><input type="radio" name="stats-unit" value="${u}" ${st.unit === u ? 'checked' : ''}><span>${u}</span></label>`).join('');
    const splits = s ? splitsOf(s) : [];
    const fastest = splits.filter(p => p.frac > 0.5).reduce((b, p) => (!b || p.pace < b.pace ? p : b), null);
    const hasGap = splits.some(p => p.gap != null);
    const splitRows = splits.map(p => `<tr class="${p === fastest ? 'best' : ''}"><td>${p.frac > 0.999 ? p.k : `${two(p.frac + p.k - 1)}`}</td><td class="n">${clock(p.secs)}</td><td class="n">${fmtPace(p.pace)}</td>${hasGap ? `<td class="n">${fmtPace(p.gap)}</td>` : ''}<td class="n">${p.elev == null ? '–' : `${p.elev >= 0 ? '+' : '−'}${fmtElev(Math.abs(p.elev))}`}</td></tr>`).join('');
    const x = trOf(id), ref = st.training && st.training.ref_hr;
    const gapRun = x && x.gap_s_per_km != null && hasGap ? perUnit(x.gap_s_per_km) : null;
    const sp = x && x.spike;
    const trLine = x ? [
      x.pace_at_ref_s_per_km != null && ref ? `Pace at ${ref} bpm: <b>${fmtPace(perUnit(x.pace_at_ref_s_per_km))}/${esc(st.unit)}</b>${x.warm ? ' (a warm run, so slower than it would be)' : ''}` : '',
      x.efficiency != null ? `Efficiency factor: <b>${x.efficiency.toFixed(2)}</b> <span class="muted">(grade-adjusted metres a minute per heartbeat, after the first 10 minutes; higher is fitter)</span>` : '',
      x.decoupling_pct != null ? `Decoupling: <b>${one(x.decoupling_pct)}%</b> <span class="muted">(how much pace per heartbeat dropped from the first half to the second; under 5% is steady)</span>` : '',
      x.zones_s && st.training.settings.easy_max ? (() => { const z = x.zones_s, tot = z[0] + z[1] + z[2]; return tot ? `Intensity: <b>${Math.round(z[0] / tot * 100)}% easy</b> · ${Math.round(z[1] / tot * 100)}% moderate · ${Math.round(z[2] / tot * 100)}% hard` : ''; })() : '',
      ...(x.segments || []).map(e => { const sg = st.training.segments[e.seg]; return sg ? `${esc(sg.name)} ${sg.dir === 'up' ? 'climb' : 'descent'}: <b>${clock(e.secs)}</b>${e.hr_avg != null ? ` at ${Math.round(e.hr_avg)} bpm` : ''}` : ''; }),
      sp && sp.ratio != null ? `${sp.ratio > 1 ? `${Math.round((sp.ratio - 1) * 100)}% longer` : sp.ratio < 1 ? `${Math.round((1 - sp.ratio) * 100)}% shorter` : 'As long as'} than your longest run in the 30 days before (<a href="#runs/${sp.prior_longest_id}">${two(dist(sp.prior_longest_m))} ${esc(st.unit)}</a>)${sp.level ? ` <span class="tag">${esc(SPIKE_WORD[sp.level])}</span>` : ''}` : sp ? 'No runs in the 30 days before this one.' : ''
    ].filter(Boolean) : [];
    let lag = readLag(), hrGap = s ? hrGapPoints(s, lag) : [];
    const charts = [
      { key: 'pace', under: s && flatOf(s) ? 'gap' : null, showUnder: readAdj(), title: 'Pace', alt: `Pace over the run, minutes per ${st.unit}`, color: '--c-run', invert: true, clip: true, steps: [15, 30, 60, 120, 300], fmt: v => fmtPace(v) },
      { key: 'elev', title: `Elevation (${st.unit === 'km' ? 'm' : 'ft'})`, alt: 'Elevation over the run', color: '--c-long', scale: st.unit === 'km' ? 1 : 1 / FT, fmt: v => fmtElev(v) },
      { key: 'cad', title: 'Cadence (steps/min)', alt: 'Cadence over the run', color: '--c-tempo', clip: true, scale: 2, fmt: v => String(Math.round(v * 2)) },
      { key: 'hr', title: 'Heart rate (bpm)', alt: 'Heart rate over the run', color: '--danger', clip: true, fmt: v => String(Math.round(v)) }
    ].filter(c => s && (c.key === 'pace' || s[c.key]));
    root.innerHTML = `${back}
      <div class="runstats-head"><div><h1>${esc(fmtDate(date, { weekday: 'long', month: 'long', day: 'numeric', ...(date.slice(0, 4) !== String(new Date().getFullYear()) ? { year: 'numeric' } : {}) }))}</h1>
        <p class="muted">${esc([timeOfDay, a.city].filter(Boolean).join(' · '))}${tags ? ` ${tags}` : ''}</p></div>
        <div class="runstats-tools"><div class="seg unit-seg" role="radiogroup" aria-label="Units">${seg}</div>${user ? `<a class="btn" href="https://smashrun.com/${encodeURIComponent(user)}/run/${a.activityId}" target="_blank" rel="noopener">On Smashrun</a>` : ''}${sum && sum.strava_id ? `<a class="btn" href="https://www.strava.com/activities/${encodeURIComponent(sum.strava_id)}" target="_blank" rel="noopener">On Strava</a>` : ''}</div></div>
      <section class="stats run-facts">
        <div class="stat"><span class="label">Distance</span><strong>${two(dist(distM))}<small> ${esc(st.unit)}</small></strong></div>
        <div class="stat"><span class="label">Moving time</span><strong>${clock(dur)}</strong></div>
        <div class="stat"><span class="label">Pace</span><strong>${fmtPace(paceOf(dur, distM))}<small> /${esc(st.unit)}</small></strong></div>
        <div class="stat"><span class="label">Climb</span><strong>${a.elevationGain != null ? fmtElev(a.elevationGain) : '–'}<small> ${st.unit === 'km' ? 'm' : 'ft'}</small></strong></div>
        ${gapRun != null ? `<div class="stat"><span class="label">GAP</span><strong>${fmtPace(gapRun)}<small> /${esc(st.unit)}</small></strong></div>` : ''}
        ${cadAvg ? `<div class="stat"><span class="label">Cadence</span><strong>${cadAvg}<small> spm</small></strong></div>` : ''}
        ${x && x.hr_avg != null ? `<div class="stat"><span class="label">Heart rate</span><strong>${Math.round(x.hr_avg)}<small> bpm</small></strong></div>` : ''}
        ${x && x.trimp != null ? `<div class="stat"><span class="label">Load${x.trimp_est ? ' (est.)' : ''}</span><strong>${Math.round(x.trimp)}</strong></div>` : ''}
      </section>
      ${notableBlock(id, date)}
      ${weather || a.notes ? `<p class="muted">${esc(weather)}${filled ? ' <span class="small">(weather from Open-Meteo)</span>' : ''}${a.notes ? `${weather ? '<br>' : ''}${esc(a.notes)}` : ''}</p>` : ''}
      ${runShoe(id, date)}
      ${runAchievements(id)}
      ${s ? `<div class="run-grid">
        <section class="chart-card"><h2>Route</h2><div class="chart route" id="run-route"></div>
          <div class="chart-key"><span style="--k:var(--good)"><i class="bar dot"></i>Start</span><span style="--k:var(--primary)"><i class="bar dot"></i>Finish</span><span>Numbers: each ${esc(st.unit)}</span></div></section>
        <section class="chart-card"><h2>Splits</h2>
          <div class="scroll split-table"><table><thead><tr><th>${esc(st.unit)}</th><th class="n">Time</th><th class="n">Pace</th>${hasGap ? '<th class="n" title="Grade-adjusted pace: the flat pace for the same effort">GAP</th>' : ''}<th class="n">Elev</th></tr></thead><tbody>${splitRows}</tbody></table></div>
          ${fastest && splits.length > 1 ? `<p class="muted small">Highlighted: fastest ${esc(st.unit)}.${hasGap ? ' GAP: grade-adjusted pace, the flat pace for the same effort (Minetti 2002).' : ''}</p>` : ''}</section>
      </div>
      <section class="run-tracks"><div class="readout" id="run-readout" aria-live="off">Hover or touch a chart to see each point.</div>
        ${charts.map(c => `<div class="chart-card"><h2 class="small-h">${esc(c.title)}</h2><div class="chart" id="run-${c.key}" data-alt="${esc(c.alt)}"></div>${c.under ? `<div class="chart-key"><label class="check" style="--k:var(${c.color});align-items:center"><input type="checkbox" id="adj-toggle" ${c.showUnder ? 'checked' : ''}><i style="opacity:.35"></i><span>GAP</span></label></div>` : ''}</div>`).join('')}
        <p class="muted small">Distance along the run in ${esc(st.unit)}. Pace is averaged over 200 m of moving time; pauses are left out.</p></section>
      ${hrGap.length > 4 ? `<section class="chart-card" id="hrgap-card"><div class="split-head"><h2>Heart rate and GAP</h2>
        <div class="seg" role="radiogroup" aria-label="Heart rate shifted for lag">${LAGS.map(v => `<label><input type="radio" name="hr-lag" value="${v}" ${v === lag ? 'checked' : ''}><span>${v ? `+${v} s` : 'No shift'}</span></label>`).join('')}</div></div>
        <div class="chart" id="run-hrgap" data-alt="Heart rate against GAP (grade-adjusted pace) for each 200 m of the run"></div>
        <div class="chart-key"><span style="--k:var(--c-run)"><i class="bar dot" style="opacity:.25"></i>Start</span><span style="--k:var(--c-run)"><i class="bar dot"></i>Finish</span></div>
        <p class="muted small">One dot for each 200 m: its GAP against your average heart rate over it. Faster is to the right. Later dots are brighter. If they sit higher at the same pace, that’s drift: the same speed costing more heartbeats late in the run. Heart rate lags effort by about half a minute, so short surges and walks show up a dot late; +30 s or +60 s pairs each stretch with your heart rate that much later, which lines them up.</p></section>` : ''}`
      : '<p class="muted">This run has no recorded track, so there are no splits or charts.</p>'}
      ${trLine.length ? `<section class="notables run-training"><h2 class="small-h">Training</h2><ul>${trLine.map(x => `<li>${x}</li>`).join('')}</ul></section>` : ''}
      <p class="back-bottom">${back}</p>`;
    if (!s) return;
    cursorHooks = [];
    const rows = sampled(s);
    drawRoute(document.getElementById('run-route'), s, splits);
    charts.forEach(c => drawTrack(document.getElementById(`run-${c.key}`), rows, { ...c, total: s.total }));
    const adj = document.getElementById('adj-toggle');
    if (adj) adj.addEventListener('change', () => {
      try { localStorage.setItem(ADJ_KEY, adj.checked ? '1' : '0'); } catch (err) { /* per-device convenience only */ }
      const c = charts.find(x => x.key === 'pace'), host = document.getElementById('run-pace');
      drawTrack(host, rows, { ...c, showUnder: adj.checked, total: s.total });
    });
    const easyMax = st.training && st.training.settings && st.training.settings.easy_max;
    if (hrGap.length > 4) {
      drawHrGap(document.getElementById('run-hrgap'), hrGap, easyMax);
      document.getElementById('hrgap-card').addEventListener('change', e => {
        if (e.target.name !== 'hr-lag') return;
        lag = Number(e.target.value);
        try { localStorage.setItem(LAG_KEY, String(lag)); } catch (err) { /* per-device convenience only */ }
        drawHrGap(document.getElementById('run-hrgap'), hrGapPoints(s, lag), easyMax);
      });
    }
    const readout = document.getElementById('run-readout');
    cursorHooks.push(x => {
      if (x == null) { readout.textContent = 'Hover or touch a chart to see each point.'; return; }
      const r = rows[Math.round((x / s.total) * (rows.length - 1))];
      readout.textContent = [`${two(dist(x))} ${st.unit}`, clock(timeAt(s, x)), r.pace != null ? `${fmtPace(r.pace)}/${st.unit}` : '', r.gap != null && adj && adj.checked ? `GAP ${fmtPace(r.gap)}` : '',
        r.elev != null ? `${fmtElev(r.elev)} ${st.unit === 'km' ? 'm' : 'ft'}` : '', r.cad != null ? `${Math.round(r.cad * 2)} spm` : '', r.hr != null ? `${Math.round(r.hr)} bpm` : ''].filter(Boolean).join(' · ');
    });
  }

  /* ---------- Events ---------- */
  document.addEventListener('click', e => {
    const all = e.target.closest && e.target.closest('[data-ach-all]');
    if (all) { const ol = all.previousElementSibling; ol.classList.remove('trimmed'); all.remove(); return; }
    const root = el();
    if (!root || !root.contains(e.target)) return;
    const sb = e.target.closest('[data-shoe]');
    if (sb) { shoeAction(sb.dataset.shoe, sb.dataset.id); return; }
    const b = e.target.closest('[data-stats], [data-sort]');
    if (!b) return;
    if (b.dataset.stats === 'sync') syncNow();
    if (b.dataset.sort) {
      const key = b.dataset.sort;
      st.sort = { key, dir: st.sort.key === key ? -st.sort.dir : key === 'start' || key === 'distance_m' ? -1 : 1 };
      render();
    }
  });
  function shoeAction(what, id) {
    const list = shoeList(), x = list.find(s => s.id === id);
    const put = shoes => saveShoes({ ...st.shoes, shoes });
    st.shoeFormError = '';
    if (what === 'add') { st.shoeEdit = 'new'; render(); }
    if (what === 'edit') { st.shoeEdit = id; render(); }
    if (what === 'cancel') { st.shoeEdit = null; render(); }
    if (what === 'retire' && x) {
      const last = shoeUse(x).last;
      put(list.map(s => (s.id === id ? { ...s, retired: last && last > today() ? last : today() } : s)));
    }
    if (what === 'unretire' && x) put(list.map(s => (s.id === id ? { ...s, retired: null } : s)));
    if (what === 'delete' && x && confirm(`Delete ${x.name}? Runs picked for it go back to automatic.`)) {
      const runsMap = Object.fromEntries(Object.entries(st.shoes.runs).filter(([, v]) => v !== id));
      st.shoeEdit = null;
      saveShoes({ shoes: list.filter(s => s.id !== id), runs: runsMap });
    }
  }
  document.addEventListener('submit', async e => {
    const form = e.target.closest && e.target.closest('[data-shoe-form]');
    if (!form) return;
    e.preventDefault();
    const key = form.dataset.shoeForm, list = shoeList(), old = list.find(s => s.id === key);
    const shoe = shoeFromForm(form, old);
    if (!shoe.name || !/^\d{4}-\d{2}-\d{2}$/.test(shoe.started)) { st.shoeFormError = 'Give the shoes a name and the date of their first run.'; render(); return; }
    if (shoe.retired && shoe.retired < shoe.started) shoe.retired = shoe.started;
    st.shoeEdit = null;
    if (!(await saveShoes({ ...st.shoes, shoes: old ? list.map(s => (s.id === key ? shoe : s)) : [...list, shoe] }))) st.shoeEdit = key;
    render();
  });
  /* toggle doesn't bubble: listen in the capture phase. Opening redraws so its charts get a width;
     a card rendered already open fires toggle too, but then nothing has changed. */
  document.addEventListener('toggle', e => {
    const d = e.target;
    if (!d.dataset || !d.dataset.fold) return;
    const id = d.dataset.fold;
    if (d.open === st.open.has(id)) return;
    if (d.open) st.open.add(id); else st.open.delete(id);
    saveOpen();
    if (d.open) render();
  }, true);
  document.addEventListener('change', e => {
    if (e.target.dataset && e.target.dataset.shoeRun) {
      const runsMap = { ...st.shoes.runs };
      if (e.target.value) runsMap[e.target.dataset.shoeRun] = e.target.value; else delete runsMap[e.target.dataset.shoeRun];
      saveShoes({ ...st.shoes, runs: runsMap });
      return;
    }
    if (e.target.name === 'ach-filter') { st.achFilter = e.target.value; render(); return; }
    if (e.target.dataset && e.target.dataset.stats === 'range') { st.range = e.target.value; saveRange(st.range); render(); return; }
    if (e.target.name !== 'stats-unit') return;
    st.unit = e.target.value === 'km' ? 'km' : 'mi';
    saveUnit(st.unit);
    render();
  });
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });

  window.MileStats = {
    /* sub is the part after #stats/: achievements[/<id>], shoes, runs, or a run's ID for its own page. */
    show(sub) {
      const achM = /^achievements\/([\w-]{1,64})$/.exec(sub || '');
      st.achId = achM ? achM[1] : null;
      st.page = sub === 'achievements' || sub === 'shoes' || sub === 'runs' || achM ? (achM ? 'achievements' : sub) : null;
      if (st.achId && !st.index && !st.loading) load();
      if (st.page !== 'shoes') st.shoeEdit = null;
      if (!st.shoes) loadShoes();
      if ((st.page === 'shoes' || st.page === 'runs') && !st.index && !st.loading) load();
      if (st.page === 'runs' && !st.sync) checkSync();
      st.runId = /^\d{1,12}$/.test(sub || '') ? Number(sub) : null;
      if (!st.ach) loadAch();
      if (!st.training && !st.page) loadTraining();
      render();
      if (st.page) return;
      if (st.runId) { loadRun(st.runId); if (!st.index && !st.loading) load(); if (!st.training) loadTraining(); return; }
      if (!st.loading) load();
      if (!st.sync) checkSync();
    },
    /* Settings changed: fetch achievements again next time they're shown. */
    refreshAchievements() { st.ach = null; st.training = null; details.clear(); },
    /* Another device changed something: pick up shoe changes. */
    refreshShoes() { if (st.shoes && !st.shoeEdit) loadShoes(); }
  };
})();
