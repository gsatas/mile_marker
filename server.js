'use strict';
/* Mile Marker server. No dependencies: Node's standard library only.
   Each plan is one JSON file in DATA_DIR/plans. Writes are atomic, and Node's
   single thread runs each read-merge-write without interruption. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PLANS_DIR = path.join(DATA_DIR, 'plans');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 2 * 1024 * 1024;
const ID = /^plan-[A-Za-z0-9_-]{1,80}$/;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/* The run_smooth service behind the Smooth tab, e.g. http://run-smooth:8000. Optional. */
const SMOOTHER_URL = (process.env.SMOOTHER_URL || '').replace(/\/+$/, '');

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/selfhost.js': ['selfhost.js', 'text/javascript; charset=utf-8'],
  '/stats.js': ['stats.js', 'text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/favicon-32.png': ['favicon-32.png', 'image/png'],
  '/icon-180.png': ['icon-180.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/maskable-192.png': ['maskable-192.png', 'image/png'],
  '/maskable-512.png': ['maskable-512.png', 'image/png']
};
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

fs.mkdirSync(PLANS_DIR, { recursive: true });

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const planFile = id => path.join(PLANS_DIR, `${id}.json`);
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

/* Personal settings for the achievements and training numbers run_smooth works out (it reads
   this file). Each field may be null. */
function readSettings() {
  try { return cleanSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))); } catch (e) { return cleanSettings({}); }
}
function cleanSettings(v) {
  const s = isObject(v) ? v : {};
  const str = (x, re) => (typeof x === 'string' && re.test(x) ? x : null);
  const int = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : null);
  return {
    birthday: str(s.birthday, /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/),
    home_place: str(s.home_place, /^[^\u0000-\u001f]{1,120}$/),
    home_tz: str(s.home_tz, /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/),
    /* Heart rate, for training load (Banister's TRIMP) and pace at a fixed heart rate. */
    hr_max: int(s.hr_max, 120, 230),
    hr_rest: int(s.hr_rest, 30, 100),
    hr_easy_max: int(s.hr_easy_max, 100, 220),
    trimp_formula: s.trimp_formula === 'men' || s.trimp_formula === 'women' ? s.trimp_formula : null
  };
}

/* Shoes (public/stats.js): each pair, and which shoes a run was in when it isn't the automatic
   choice (the newest pair started on or before the run's date and not yet retired). Distances
   are in metres. A run id maps to a shoe id, or to "none". */
const SHOES_FILE = path.join(DATA_DIR, 'shoes.json');
function readShoes() {
  try { return cleanShoes(JSON.parse(fs.readFileSync(SHOES_FILE, 'utf8'))); } catch (e) { return cleanShoes({}); }
}
function cleanShoes(v) {
  const s = isObject(v) ? v : {};
  const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, SHOE_ID = /^[a-z0-9]{4,24}$/;
  const text = (x, n) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
  const metres = (x, lo, hi) => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : null);
  const shoes = [], ids = new Set();
  for (const x of Array.isArray(s.shoes) ? s.shoes.slice(0, 200) : []) {
    if (!isObject(x) || !SHOE_ID.test(x.id || '') || ids.has(x.id) || !DAY.test(x.started || '')) continue;
    const name = text(x.name, 80);
    if (!name) continue;
    ids.add(x.id);
    shoes.push({
      id: x.id, name, size: text(x.size, 20), inserts: text(x.inserts, 80), notes: text(x.notes, 300),
      started: x.started, retired: DAY.test(x.retired || '') && x.retired >= x.started ? x.retired : null,
      limit_m: metres(x.limit_m, 1000, 5e6), start_m: metres(x.start_m, 0, 5e6) || 0
    });
  }
  const runs = {};
  if (isObject(s.runs)) {
    for (const [k, val] of Object.entries(s.runs).slice(0, 20000)) {
      if (/^\d{1,12}$/.test(k) && (val === 'none' || ids.has(val))) runs[k] = val;
    }
  }
  return { shoes, runs };
}

/* Nested objects merge; anything else, arrays included, replaces the field. */
function merge(target, patch) {
  for (const key of Object.keys(patch)) {
    if (BLOCKED_KEYS.has(key)) continue;
    if (isObject(patch[key]) && isObject(target[key])) merge(target[key], patch[key]);
    else target[key] = patch[key];
  }
  return target;
}
function stripBlocked(value) {
  if (Array.isArray(value)) return value.map(stripBlocked);
  if (!isObject(value)) return value;
  const out = {};
  for (const key of Object.keys(value)) if (!BLOCKED_KEYS.has(key)) out[key] = stripBlocked(value[key]);
  return out;
}
function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}
function readPlan(id) {
  try {
    return JSON.parse(fs.readFileSync(planFile(id), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
function listPlans() {
  const plans = [];
  for (const name of fs.readdirSync(PLANS_DIR)) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (!ID.test(id)) continue;
    try {
      plans.push({ id, data: readPlan(id) });
    } catch (e) {
      console.error(`Skipping unreadable plan file ${name}: ${e.message}`);
    }
  }
  return plans;
}

/* Live updates, so a change on one device appears on the others. */
const listeners = new Set();
function broadcast() {
  for (const res of listeners) res.write('event: change\ndata: {}\n\n');
}
const heartbeat = setInterval(() => {
  for (const res of listeners) res.write(': keep-alive\n\n');
}, 25000);
heartbeat.unref();

function send(res, status, body) {
  const data = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    /* Requiring JSON makes browsers ask permission for cross-site writes, and this server never grants it. */
    if (type !== 'application/json') return reject(Object.assign(new Error('Send JSON.'), { status: 415 }));
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('That plan is too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!isObject(body)) throw new Error('not an object');
        resolve(body);
      } catch (e) {
        reject(Object.assign(new Error('The request body must be a JSON object.'), { status: 400 }));
      }
    });
  });
}

/* Forwards the Smooth tab's requests to run_smooth. Only these routes pass through. */
const SMOOTH_ROUTES = [
  ['GET', /^\/healthz$/],
  ['POST', /^\/(preview|preview-gpx|trim|replace|restore|token|keep-local|undo-local)$/],
  ['POST', /^\/strava\/(connect|exchange|disconnect|post)$/],
  ['GET', /^\/jobs\/[A-Za-z0-9_-]{8,40}$/],
  ['GET', /^\/jobs\/[A-Za-z0-9_-]{8,40}\/(map|pace)\.png$/]
];
/* The local copy of your Smashrun runs, also kept by run_smooth. Read-only, apart from asking it to sync. */
const RUNS_ROUTES = [
  ['GET', /^\/runs$/],
  ['GET', /^\/runs\/sync$/],
  ['POST', /^\/runs\/sync$/],
  ['GET', /^\/runs\/\d{1,12}$/]
];
const COORD = '-?\\d{1,3}(?:\\.\\d{1,6})?';
const STREETS_ROUTES = [['GET', new RegExp(`^/streets/${COORD},${COORD},${COORD},${COORD}$`)]];
async function proxySmooth(req, res, sub, routes = SMOOTH_ROUTES) {
  if (!routes.some(([m, re]) => m === req.method && re.test(sub))) return send(res, 404, { error: 'Not found.' });
  if (!SMOOTHER_URL) return send(res, 503, { error: 'The smoother isn’t set up on this server.' });
  const body = req.method === 'POST' ? JSON.stringify(await readJson(req)) : undefined;
  const upstream = http.request(`${SMOOTHER_URL}${sub}`, {
    method: req.method,
    timeout: 15000,
    headers: body === undefined
      ? (/\bgzip\b/.test(String(req.headers['accept-encoding'] || '')) ? { 'Accept-Encoding': 'gzip' } : {})
      : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
  }, up => {
    const type = String(up.headers['content-type'] || '');
    const head = {
      'Content-Type': type.startsWith('image/png') ? 'image/png' : 'application/json; charset=utf-8',
      'Cache-Control': up.headers['cache-control'] || 'no-store'
    };
    if (up.headers['content-encoding'] === 'gzip') { head['Content-Encoding'] = 'gzip'; head.Vary = 'Accept-Encoding'; }
    res.writeHead(up.statusCode, head);
    up.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
  upstream.on('error', () => { if (!res.headersSent) send(res, 502, { error: 'The smoother isn’t running.' }); else res.end(); });
  upstream.end(body);
  return undefined;
}

async function handleApi(req, res, pathname) {
  if (pathname.startsWith('/api/smooth/')) return proxySmooth(req, res, pathname.slice('/api/smooth'.length));
  if (pathname === '/api/runs' || pathname.startsWith('/api/runs/')) return proxySmooth(req, res, pathname.slice('/api'.length), RUNS_ROUTES);
  /* A light street map for a box, drawn behind a run's route (run_smooth's local map store). */
  if (pathname.startsWith('/api/streets/')) return proxySmooth(req, res, pathname.slice('/api'.length), STREETS_ROUTES);
  if (pathname === '/api/achievements') return proxySmooth(req, res, '/achievements', [['GET', /^\/achievements$/]]);
  if (pathname === '/api/training') return proxySmooth(req, res, '/training', [['GET', /^\/training$/]]);
  if (pathname === '/api/settings') {
    if (req.method === 'GET') return send(res, 200, readSettings());
    if (req.method !== 'PUT') return send(res, 405, { error: 'Method not allowed.' });
    const settings = cleanSettings(await readJson(req));
    writeAtomic(SETTINGS_FILE, JSON.stringify(settings, null, 2));
    return send(res, 200, settings);
  }
  if (pathname === '/api/shoes') {
    if (req.method === 'GET') return send(res, 200, readShoes());
    if (req.method !== 'PUT') return send(res, 405, { error: 'Method not allowed.' });
    const shoes = cleanShoes(await readJson(req));
    writeAtomic(SHOES_FILE, JSON.stringify(shoes, null, 2));
    broadcast();
    return send(res, 200, shoes);
  }
  if (pathname === '/api/plans') {
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
    return send(res, 200, listPlans());
  }
  if (pathname === '/api/events') {
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(': connected\n\n');
    listeners.add(res);
    req.on('close', () => listeners.delete(res));
    return undefined;
  }
  const match = pathname.match(/^\/api\/plans\/([^/]+)$/);
  if (!match) return send(res, 404, { error: 'Not found.' });
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch (e) {
    return send(res, 400, { error: 'Invalid plan ID.' });
  }
  if (!ID.test(id)) return send(res, 400, { error: 'Invalid plan ID.' });

  if (req.method === 'GET') {
    const plan = readPlan(id);
    return plan ? send(res, 200, plan) : send(res, 404, { error: 'Plan not found.' });
  }
  if (req.method === 'PUT') {
    const body = stripBlocked(await readJson(req));
    writeAtomic(planFile(id), JSON.stringify(body));
    broadcast();
    return send(res, 200, { ok: true });
  }
  if (req.method === 'PATCH') {
    const patch = await readJson(req);
    const plan = readPlan(id);
    if (!plan) return send(res, 404, { error: 'Plan not found.' });
    writeAtomic(planFile(id), JSON.stringify(merge(plan, patch)));
    broadcast();
    return send(res, 200, { ok: true });
  }
  if (req.method === 'DELETE') {
    fs.rmSync(planFile(id), { force: true });
    broadcast();
    return send(res, 200, { ok: true });
  }
  return send(res, 405, { error: 'Method not allowed.' });
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch (e) {
    return send(res, 400, { error: 'Bad request.' });
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (pathname === '/healthz') return send(res, 200, { ok: true });
    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
    const entry = STATIC[pathname];
    if (!entry) return send(res, 404, { error: 'Not found.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });
    const data = fs.readFileSync(path.join(PUBLIC_DIR, entry[0]));
    const isPng = entry[1] === 'image/png';
    res.writeHead(200, {
      'Content-Type': entry[1],
      'Cache-Control': isPng ? 'public, max-age=86400' : 'no-cache',
      'Content-Security-Policy': CSP
    });
    return res.end(req.method === 'HEAD' ? undefined : data);
  } catch (e) {
    if (e.status) return send(res, e.status, { error: e.message });
    console.error(e);
    if (!res.headersSent) return send(res, 500, { error: 'The server could not complete that request.' });
    return res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Mile Marker is running at http://${HOST}:${PORT}`);
  console.log(`Plans are stored in ${PLANS_DIR}`);
});

function shutdown() {
  clearInterval(heartbeat);
  for (const res of listeners) res.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
