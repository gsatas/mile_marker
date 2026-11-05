/* Stats tab: your Smashrun runs from the local copy kept by run_smooth (/api/runs).
   Separate from the plan: it never reads or changes plans, and the plan code doesn't call into it
   beyond MileStats.show() when the tab opens. */
(function () {
  'use strict';
  const MILE = 1609.344, FT = 0.3048;
  const UNIT_KEY = 'mile-marker-stats-unit';
  const el = () => document.getElementById('v-stats');

  const st = {
    index: null, loadError: '', loading: false,
    sync: null, syncError: '', tokenExpired: false, syncNote: '', timer: null,
    unit: readUnit(), sort: { key: 'start', dir: -1 }
  };

  /* ---------- Helpers (own copies, so this file stands alone) ---------- */
  function readUnit() { try { return localStorage.getItem(UNIT_KEY) === 'km' ? 'km' : 'mi'; } catch (e) { return 'mi'; } }
  function saveUnit(u) { try { localStorage.setItem(UNIT_KEY, u); } catch (e) { /* per-device convenience only */ } }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const toUtc = iso => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const fromUtc = ms => new Date(ms).toISOString().slice(0, 10);
  const addDays = (iso, n) => fromUtc(toUtc(iso) + n * 864e5);
  const monday = iso => addDays(iso, -((new Date(toUtc(iso)).getUTCDay() + 6) % 7));
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const fmtDate = (iso, opts) => new Date(toUtc(iso)).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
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
      }
      await load();
    }, 900);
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
  function attachTip(host, width, items, html) {
    const tip = host.querySelector('.tip'), cross = host.querySelector('.cross');
    const hide = () => { tip.hidden = true; if (cross) cross.setAttribute('visibility', 'hidden'); };
    const show = e => {
      const box = host.getBoundingClientRect(), px = (e.clientX - box.left) * (width / box.width);
      let best = null;
      items.forEach(it => { if (best === null || Math.abs(it.x - px) < Math.abs(best.x - px)) best = it; });
      if (!best || Math.abs(best.x - px) > Math.max(24, best.reach || 0)) return hide();
      tip.innerHTML = html(best);
      tip.hidden = false;
      const scale = box.width / width, cx = best.x * scale, tw = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(box.width - tw, cx > box.width / 2 ? cx - tw - 12 : cx + 12))}px`;
      tip.style.top = '8px';
      if (cross) { cross.setAttribute('x1', best.x); cross.setAttribute('x2', best.x); cross.setAttribute('visibility', 'visible'); }
    };
    host.onpointermove = show; host.onpointerdown = show; host.onpointerleave = hide;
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
    const day0 = toUtc(rs[0].date) - 864e5, day1 = Math.max(toUtc(today()), day0 + 8 * 864e5);
    const X = iso => m.l + ((toUtc(iso) - day0) / (day1 - day0)) * pw;
    const paces = pts.map(p => p.pace);
    const pad60 = 30, lo = Math.floor((Math.min(...paces) - pad60) / 30) * 30, hi = Math.ceil((Math.max(...paces) + pad60) / 30) * 30;
    const Y = p => m.t + ((p - lo) / (hi - lo)) * ph;   // faster (smaller) is higher
    const stepY = (hi - lo) / 30 > 8 ? 60 : 30;
    let svg = `<svg viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="Pace of each run over time, in minutes per ${esc(st.unit)}">`;
    for (let p = Math.ceil(lo / stepY) * stepY; p <= hi; p += stepY) {
      svg += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(p)}" y2="${Y(p)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${Y(p) + 4}" text-anchor="end">${fmtPace(p)}</text>`;
    }
    const spanDays = (day1 - day0) / 864e5, tickEvery = spanDays > 120 ? 30 : spanDays > 40 ? 14 : spanDays > 20 ? 7 : 3;
    const tickCount = Math.floor(spanDays / tickEvery);
    for (let k = 0; k <= tickCount; k++) {
      const iso = fromUtc(day1 - k * tickEvery * 864e5), x = X(iso);
      if (x - m.l < 20 || (k && x > width - m.r - 30)) continue;
      svg += `<text x="${x}" y="${height - 6}" text-anchor="middle">${esc(fmtDate(iso, { month: 'short', day: 'numeric' }))}</text>`;
    }
    if (pts.length > 1) svg += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.r.date)} ${Y(p.avg)}`).join('')}" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    pts.forEach(p => {
      svg += p.r.is_race
        ? `<circle cx="${X(p.r.date)}" cy="${Y(p.pace)}" r="5" fill="var(--bg)" stroke="var(--c-race)" stroke-width="2.5"/>`
        : `<circle cx="${X(p.r.date)}" cy="${Y(p.pace)}" r="4.5" fill="var(--c-run)" stroke="var(--bg)" stroke-width="2"/>`;
    });
    svg += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--muted)" visibility="hidden"/></svg><div class="tip" hidden></div>`;
    host.innerHTML = svg;
    attachTip(host, width, pts.map(p => ({ x: X(p.r.date), p })), ({ p }) =>
      `<b>${esc(fmtDate(p.r.date, { weekday: 'short', month: 'short', day: 'numeric' }))}${p.r.is_race ? ' · Race' : ''}</b>${two(dist(p.r.distance_m))} ${esc(st.unit)} at ${fmtPace(p.pace)}/${esc(st.unit)}<br>Last 5 runs: ${fmtPace(p.avg)}/${esc(st.unit)}`);
  }

  /* ---------- Page ---------- */
  function syncLine() {
    const busy = !!st.sync;
    const when = st.index && st.index.synced_at ? `Synced ${ago(st.index.synced_at)}.` : 'Not synced yet.';
    const status = busy ? `${esc(st.sync.step || 'Starting the sync')}…` : esc(st.syncNote || when);
    let err = '';
    if (st.syncError) {
      err = `<p class="notice" role="alert">${esc(st.syncError)}${st.tokenExpired ? ' <a href="#smooth">Update the token in the Smooth tab</a>' : ''}</p>`;
    }
    return `<div class="sync-line"><span class="muted small" aria-live="polite">${status}</span>
      <button class="btn" type="button" data-stats="sync" ${busy ? 'disabled' : ''}>${busy ? 'Syncing…' : 'Sync now'}</button></div>${err}`;
  }
  function head() {
    const seg = ['mi', 'km'].map(u => `<label><input type="radio" name="stats-unit" value="${u}" ${st.unit === u ? 'checked' : ''}><span>${u}</span></label>`).join('');
    return `<div class="runstats-head"><h1>Stats</h1><div class="runstats-tools"><div class="seg unit-seg" role="radiogroup" aria-label="Units">${seg}</div>${syncLine()}</div></div>`;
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
    { key: 'temperature_c', wide: true, label: () => `Temp (°${st.unit === 'km' ? 'C' : 'F'})`, val: r => r.temperature_c, num: true }
  ];
  function table(list) {
    const col = COLS.find(c => c.key === st.sort.key) || COLS[0], dir = st.sort.dir;
    const sorted = [...list].sort((a, b) => {
      const x = col.val(a), y = col.val(b);
      if (x == null) return 1; if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
    const user = st.index && st.index.user_name;
    const th = c => {
      const on = c.key === st.sort.key;
      return `<th class="${c.num ? 'n' : ''}${c.wide ? ' wide' : ''}" aria-sort="${on ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-sort="${c.key}">${esc(typeof c.label === 'function' ? c.label() : c.label)}${on ? (dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
    };
    const rows = sorted.map(r => {
      const tags = `${r.is_race ? '<span class="tag">Race</span>' : ''}${r.smoothed ? '<span class="tag">Smoothed</span>' : ''}${r.is_treadmill ? '<span class="tag">Treadmill</span>' : ''}`;
      const date = esc(fmtDate(r.date, { weekday: 'short', month: 'short', day: 'numeric' }));
      const link = user ? `<a href="https://smashrun.com/${encodeURIComponent(user)}/run/${r.id}" target="_blank" rel="noopener">${date}</a>` : date;
      return `<tr><td class="nw date">${link}${tags ? `<span class="tags">${tags}</span>` : ''}</td><td class="n">${two(dist(r.distance_m))}</td><td class="n">${clock(r.duration_s)}</td>
        <td class="n">${fmtPace(paceOf(r.duration_s, r.distance_m))}</td><td class="n wide">${fmtElev(r.elevation_gain_m)}</td><td class="n wide">${fmtTemp(r.temperature_c)}</td></tr>`;
    }).join('');
    return `<div class="scroll run-table" tabindex="0" aria-label="Your runs"><table><thead><tr>${COLS.map(th).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function render() {
    const root = el();
    if (!root || root.hidden) return;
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
    const all = totals(list, '0000-01-01', '9999-12-31');
    const sinceText = st.index.since ? ` since ${fmtDate(st.index.since, { month: 'short', day: 'numeric', year: 'numeric' })}` : '';
    const wk = weekly(list, t, st.index.since), wkMax = Math.max(...wk.map(r => r.value));
    root.innerHTML = `${head()}
      <section class="stats">${periods(list, t, st.index.since).map(tile).join('')}</section>
      <div class="charts">
        <section class="chart-card full"><h2>Weekly distance</h2>
          <p class="muted">${wkMax > 0 ? `Biggest week: ${one(wkMax)} ${esc(st.unit)}.` : 'No runs in these weeks.'} Shaded: this week.</p>
          <div class="chart" id="stats-weekly"></div></section>
        <section class="chart-card full"><h2>Pace</h2>
          <p class="muted">Minutes per ${esc(st.unit)}, from moving time. Faster is higher.</p>
          <div class="chart-key"><span style="--k:var(--c-run)"><i class="bar dot"></i>Run</span><span style="--k:var(--c-race)"><i class="bar ring"></i>Race</span><span style="--k:var(--primary)"><i></i>Last 5 runs</span></div>
          <div class="chart" id="stats-pace"></div></section>
      </div>
      <section class="runs-section"><div class="runs-head"><h2>Runs</h2><span class="muted small">${plural(all.n, 'run')} · ${one(dist(all.m))} ${esc(st.unit)} · ${esc(hours(all.s))}${esc(sinceText)}</span></div>
        ${table(list)}</section>`;
    drawWeekly(document.getElementById('stats-weekly'), wk);
    drawPace(document.getElementById('stats-pace'), list);
  }

  /* ---------- Events ---------- */
  document.addEventListener('click', e => {
    const root = el();
    if (!root || !root.contains(e.target)) return;
    const b = e.target.closest('[data-stats], [data-sort]');
    if (!b) return;
    if (b.dataset.stats === 'sync') syncNow();
    if (b.dataset.sort) {
      const key = b.dataset.sort;
      st.sort = { key, dir: st.sort.key === key ? -st.sort.dir : key === 'start' || key === 'distance_m' ? -1 : 1 };
      render();
    }
  });
  document.addEventListener('change', e => {
    if (e.target.name !== 'stats-unit') return;
    st.unit = e.target.value === 'km' ? 'km' : 'mi';
    saveUnit(st.unit);
    render();
  });
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });

  window.MileStats = {
    show() {
      render();
      if (!st.loading) load();
      if (!st.sync) checkSync();
    }
  };
})();
