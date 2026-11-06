/* Connects the Mile Marker page to its own server. The page was built around a small
   storage and download interface, and this file provides that interface over HTTP. */
(function () {
  'use strict';
  const LOCAL_USER = 'local';
  const BLOCKED = new Set(['__proto__', 'constructor', 'prototype']);
  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const clone = v => JSON.parse(JSON.stringify(v));
  const unavailable = message => ({ code: 'unavailable', message });

  function merge(target, patch) {
    Object.keys(patch).forEach(key => {
      if (BLOCKED.has(key)) return;
      if (isObject(patch[key]) && isObject(target[key])) merge(target[key], patch[key]);
      else target[key] = clone(patch[key]);
    });
    return target;
  }

  let docs = new Map();
  let confirmed = false;
  let pending = 0;
  let generation = 0;
  let retryTimer = null;
  const subscribers = new Set();

  function snapshot() {
    const metadata = { fromCache: !confirmed, hasPendingWrites: pending > 0 };
    const list = [...docs.keys()].sort().map(id => {
      const body = docs.get(id);
      return { id, exists: true, data: () => clone(body), metadata };
    });
    return { docs: list, size: list.length, empty: !list.length, docChanges: () => [], metadata };
  }
  function emit() {
    const snap = snapshot();
    subscribers.forEach(next => next(snap));
  }

  async function refresh() {
    if (pending > 0) return;
    const startedAt = generation;
    clearTimeout(retryTimer);
    try {
      const res = await fetch('api/plans', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      /* A write began while this was loading, so this answer may be out of date. */
      if (startedAt !== generation || pending > 0) return;
      docs = new Map(rows.map(row => [row.id, row.data]));
      confirmed = true;
      emit();
    } catch (e) {
      retryTimer = setTimeout(refresh, 5000);
    }
  }

  async function write(method, id, body, applyLocally) {
    generation++;
    pending++;
    applyLocally();
    emit();
    try {
      let res;
      try {
        res = await fetch(`api/plans/${encodeURIComponent(id)}`, {
          method,
          headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body)
        });
      } catch (e) {
        throw unavailable('The server could not be reached.');
      }
      if (!res.ok) {
        throw { code: res.status >= 500 ? 'unavailable' : 'invalid_argument', message: `The server answered ${res.status}.` };
      }
    } finally {
      pending--;
      if (pending === 0) refresh();
    }
  }

  function docRef(id) {
    return {
      id,
      path: id,
      get: async () => {
        const body = docs.get(id);
        return { id, exists: body !== undefined, data: () => (body === undefined ? undefined : clone(body)), metadata: snapshot().metadata };
      },
      set: data => write('PUT', id, data, () => { docs.set(id, clone(data)); }),
      update: data => write('PATCH', id, data, () => { if (docs.has(id)) merge(docs.get(id), data); }),
      delete: () => write('DELETE', id, undefined, () => { docs.delete(id); })
    };
  }
  const collectionRef = {
    path: `data/users/${LOCAL_USER}`,
    doc: docRef,
    onSnapshot(next) {
      subscribers.add(next);
      refresh();
      return () => subscribers.delete(next);
    }
  };
  const db = { collection: () => collectionRef, doc: path => docRef(path.split('/').pop()) };
  const user = { id: async () => LOCAL_USER };

  async function save({ filename, data }) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    /* Blob links are unreliable in an iPhone home screen app, so use the share sheet there. */
    const standalone = window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
    if (standalone && navigator.canShare && typeof File === 'function') {
      const file = new File([blob], filename, { type: 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return { status: 'saved' };
        } catch (e) {
          if (e && e.name === 'AbortError') throw { code: 'declined', message: 'The save was cancelled.' };
        }
      }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return { status: 'saved' };
  }

  const capabilities = { db, user, downloads: { save } };
  window.claude = { use: async name => capabilities[name] || null };

  if (window.EventSource) {
    const events = new EventSource('api/events');
    events.addEventListener('change', refresh);
    events.addEventListener('change', () => { if (window.MileStats && window.MileStats.refreshShoes) window.MileStats.refreshShoes(); });
    events.addEventListener('open', refresh);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('online', refresh);
})();
