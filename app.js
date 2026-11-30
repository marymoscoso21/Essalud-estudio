/* EsSalud Estudio · motor de la app (misma base que Fitzpatrick Estudio) */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plain = h => String(h).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const norm = s => plain(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const L5 = 'ABCDE';
  // Íconos dibujados (definidos una vez en index.html)
  const ic = (n, c = '') => `<svg class="i${c ? ' ' + c : ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  // ¿Abierta dentro de Claude (sincroniza con la cuenta) o como app independiente instalada?
  const EN_CLAUDE = () => !!(window.claude && typeof window.claude.use === 'function');
  const INSTALADA = () => !!((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true);
  let INSTALL_EVT = null;
  // Se escucha desde el inicio: Chrome puede lanzar este aviso antes de que la app termine de arrancar
  if (!EN_CLAUDE()) window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); INSTALL_EVT = e; pintarInstalar(); });
  const shuffle = a => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

  // ---------- fechas ----------
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const toT = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const fromT = t => { const d = new Date(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const addD = (s, n) => fromT(toT(s) + n * 864e5);
  const diffD = (a, b) => Math.round((toT(b) - toT(a)) / 864e5);
  const fmtD = s => s ? s.split('-').reverse().join('/') : '—';
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fmtC = s => { if (!s) return '—'; const [, m, d] = s.split('-').map(Number); return d + ' ' + MES[m - 1]; };
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

  // ---------- estado ----------
  const KEY = 'essalud-estudio-v1';
  const PARTS = ['set', 'tema', 'q', 'fc', 'sims', 'misc'];
  const defaults = () => ({
    v: 1,
    set: { theme: 'auto', font: 17, nuevas: 20, meta: 15, examen: '2027-11-14', f0: '2026-11-24', f1: '2026-12-07', f2: '2027-06-28', f3: '2027-08-23', f4: '2027-11-01', rep: [1, 7, 30] },
    tema: {}, q: {}, fc: {}, sims: [], simsX: {}, fav: { q: {}, t: {} }, notas: {}, notasU: {}, log: {}, last: null, upd: {}, ep: 0
  });
  // Identificador estable de cada simulacro (los antiguos sin id reciben uno calculado igual en todos los dispositivos)
  const simId = s => 'L' + [s.d, s.n, s.ok, s.fuente || '', s.seg || '', s.tipo || ''].join('|');
  const newId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const normFav = f => ({ q: Object.assign({}, (f && f.q) || {}), t: Object.assign({}, (f && f.t) || {}) });
  function normSims(d) {
    const l = Array.isArray(d) ? d : ((d && d.l) || []), x = (!Array.isArray(d) && d && d.x) || {};
    return { l: l.map(s => s.id ? s : Object.assign({}, s, { id: simId(s) })), x: Object.assign({}, x) };
  }
  function normalize(o) {
    o.fav = normFav(o.fav); o.notas = o.notas || {}; o.notasU = o.notasU || {}; o.log = o.log || {};
    o.tema = o.tema || {}; o.q = o.q || {}; o.fc = o.fc || {}; o.upd = o.upd || {}; o.ep = o.ep || 0;
    const ns = normSims(o.sims || []); o.sims = ns.l; o.simsX = Object.assign({}, o.simsX || {}, ns.x);
    return o;
  }
  function load() {
    const d = defaults();
    try {
      const t = localStorage.getItem(KEY);
      if (t) { const o = JSON.parse(t); return normalize(Object.assign(d, o, { set: Object.assign(d.set, o.set || {}), upd: o.upd || {} })); }
    } catch (e) { }
    return d;
  }
  // Marcadores: true (antiguo) o fecha positiva = guardado; fecha negativa = quitado (sirve para sincronizar)
  const favOn = v => v === true || v > 0;
  const favT = v => v === true ? 0 : Math.abs(+v || 0);
  function toggleFav(map, k) { const on = favOn(map[k]); map[k] = on ? -Date.now() : Date.now(); return !on; }
  let S = load();
  const saveLocal = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } };
  function touch(...parts) { const t = Date.now(); parts.forEach(k => { S.upd[k] = t; SYNC.pending.add(k); }); saveLocal(); if (SYNC.ready) schedule(); }
  const logDay = () => { const t = today(); S.log[t] = S.log[t] || {}; return S.log[t]; };

  // ---------- sincronización entre dispositivos (db por persona) ----------
  // Cada parte se guarda como { t, ep, d }. Al leer o escribir se FUSIONA elemento por elemento (gana el cambio más
  // reciente de cada tarjeta, pregunta, tema, nota o simulacro), así no se pierde lo hecho en otro dispositivo.
  // ep = «época»: cambia al borrar todo o importar un respaldo; una época más nueva reemplaza en vez de fusionar.
  const SYNC = { db: null, uid: null, ready: false, pending: new Set(), timer: null, lastPull: 0, chain: Promise.resolve() };
  const partData = k => k === 'misc' ? { fav: S.fav, notas: S.notas, notasU: S.notasU, log: S.log, last: S.last }
    : k === 'sims' ? { l: S.sims, x: S.simsX } : S[k];
  function applyPart(k, d) {
    if (k === 'misc') { d = d || {}; S.fav = normFav(d.fav); S.notas = d.notas || {}; S.notasU = d.notasU || {}; S.log = d.log || {}; if ('last' in d) S.last = d.last; }
    else if (k === 'sims') { const o = normSims(d); S.sims = o.l; S.simsX = o.x; }
    else if (k === 'set') S.set = Object.assign(defaults().set, d);
    else S[k] = d || {};
  }
  const stable = v => v === null || typeof v !== 'object' ? JSON.stringify(v)
    : Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
    : '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  const clone = v => JSON.parse(JSON.stringify(v));
  const uOf = v => (v && v.u) || 0;
  function mergeEntries(a, b, tie) {
    const o = Object.assign({}, a || {});
    for (const k in (b || {})) { const x = o[k], y = b[k]; if (!x || uOf(y) > uOf(x) || (uOf(y) === uOf(x) && tie && tie(y, x))) o[k] = y; }
    return o;
  }
  const tieQ = (y, x) => (y.n || 0) > (x.n || 0);
  const tieTema = (y, x) => (!!y.d && !x.d) || ((y.r || 0) > (x.r || 0));
  function mergeFav(a, b) {
    const o = { q: {}, t: {} };
    ['q', 't'].forEach(g => { const A = a[g], B = b[g]; Object.keys(Object.assign({}, A, B)).forEach(k => { o[g][k] = (A[k] === undefined || favT(B[k]) > favT(A[k])) && B[k] !== undefined ? B[k] : A[k]; }); });
    return o;
  }
  function mergeNotas(aN, aU, bN, bU) {
    const N = {}, U = {};
    Object.keys(Object.assign({}, aN, aU, bN, bU)).forEach(k => {
      const ua = aU[k] || 0, ub = bU[k] || 0;
      const remota = ub > ua || (ub === ua && !(k in aN) && (k in bN));
      const src = remota ? bN : aN;
      if (k in src) N[k] = src[k];
      if (Math.max(ua, ub)) U[k] = Math.max(ua, ub);
    });
    return { N, U };
  }
  function mergeLog(a, b) {
    const o = clone(a || {});
    for (const d in (b || {})) { o[d] = o[d] || {}; for (const c in b[d]) o[d][c] = Math.max(o[d][c] || 0, b[d][c] || 0); }
    return o;
  }
  function mergeSims(a, b) {
    const x = Object.assign({}, a.x);
    for (const id in b.x) x[id] = Math.max(x[id] || 0, b.x[id]);
    const m = {}; a.l.concat(b.l).forEach(s => { if (!m[s.id]) m[s.id] = s; });
    return { l: Object.values(m).filter(s => !x[s.id]).sort((p, q) => p.d < q.d ? -1 : p.d > q.d ? 1 : (p.id < q.id ? -1 : 1)), x };
  }
  function mergePart(k, loc, rem) {
    if (k === 'tema') return mergeEntries(loc, rem, tieTema);
    if (k === 'q') return mergeEntries(loc, rem, tieQ);
    if (k === 'fc') return mergeEntries(loc, rem, null);
    if (k === 'sims') return mergeSims(normSims(loc), normSims(rem));
    const notas = mergeNotas(loc.notas || {}, loc.notasU || {}, rem.notas || {}, rem.notasU || {});
    return { fav: mergeFav(normFav(loc.fav), normFav(rem.fav)), notas: notas.N, notasU: notas.U, log: mergeLog(loc.log, rem.log), last: loc.last || rem.last || null };
  }
  // Compara una parte local con la remota: { changed: cambió lo local, push: hay que escribir, reset: llegó una época nueva }
  function reconcile(k, b) {
    if (!b || b.d === undefined || b.d === null) return { changed: false, push: !!S.upd[k] };
    const lEp = S.ep || 0, rEp = b.ep || 0;
    if (rEp > lEp) { applyPart(k, clone(b.d)); S.upd[k] = b.t || 0; return { changed: true, push: false, reset: true }; }
    if (rEp < lEp) return { changed: false, push: true };
    if (k === 'set') {
      const rt = b.t || 0, lt = S.upd.set || 0;
      if (rt > lt) { applyPart('set', clone(b.d)); S.upd.set = rt; return { changed: true, push: false }; }
      return { changed: false, push: lt > rt };
    }
    const loc = partData(k), m = mergePart(k, loc, b.d), sm = stable(m);
    const changed = sm !== stable(loc), push = sm !== stable(b.d);
    if (changed) applyPart(k, clone(m));
    return { changed, push };
  }
  // Importar = COMBINAR: de cada tema, pregunta, tarjeta, nota y simulacro se queda lo más reciente; no se borra nada
  function combinar(d) {
    const o = normalize(Object.assign(defaults(), d, { set: Object.assign(defaults().set, d.set || {}), upd: d.upd || {} }));
    const rem = { tema: o.tema, q: o.q, fc: o.fc, sims: { l: o.sims, x: o.simsX }, misc: { fav: o.fav, notas: o.notas, notasU: o.notasU, log: o.log, last: o.last } };
    ['tema', 'q', 'fc', 'sims', 'misc'].forEach(k => applyPart(k, clone(mergePart(k, partData(k), rem[k]))));
    if (((o.upd && o.upd.set) || 0) > (S.upd.set || 0)) S.set = o.set;
    touch(...PARTS);
  }
  function setSync(cls, txt) { const el = $('#sync'); if (!el) return; el.className = 'sync ' + cls; $('span', el).textContent = txt; }
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej({ code: 'timeout' }), ms))]);
  const ref = k => SYNC.db.collection('data/users/' + SYNC.uid).doc(k);
  // Lecturas y escrituras de una en una (nunca se pisan entre sí)
  function serial(fn) { const p = SYNC.chain.then(fn); SYNC.chain = p.catch(() => { }); return p; }
  // Volver a dibujar con datos nuevos solo si no interrumpe nada (examen, preguntas, tarjetas o escritura en curso)
  function refrescar() {
    applyTheme();
    if (ocupado()) updateBadges(); else route(true);
  }
  async function initSync() {
    try {
      if (!EN_CLAUDE()) { setSync('', 'Guardado en este dispositivo · respaldo en Ajustes'); return; }
      setSync('wait', 'Conectando tu cuenta…');
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      if (!db || !user) { setSync('', 'Guardado solo en este dispositivo'); return; }
      const uid = await user.id();
      if (!uid) { setSync('', 'Guardado solo en este dispositivo'); return; }
      SYNC.db = db; SYNC.uid = uid; SYNC.ready = true;
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - SYNC.lastPull > 60000) serial(pullAll).catch(() => { }); });
    } catch (e) { setSync('', 'Guardado solo en este dispositivo'); return; }
    const intentar = () => serial(pullAll).then(() => setSync('ok', 'Sincronizado entre tus dispositivos'))
      .catch(() => { setSync('err', 'Sin conexión: se guarda en este dispositivo'); setTimeout(intentar, 30000); });
    intentar();
  }
  async function pullAll() {
    SYNC.lastPull = Date.now();
    let changed = false, maxEp = S.ep || 0;
    const eps = {};
    for (const k of PARTS) {
      const snap = await withTimeout(ref(k).get(), 10000);
      const b = snap.exists ? (snap.data() || {}) : null;
      eps[k] = b ? (b.ep || 0) : null;
      const r = reconcile(k, b);
      if (r.changed) changed = true;
      if (r.push) SYNC.pending.add(k);
      if (b && (b.ep || 0) > maxEp) maxEp = b.ep;
    }
    if (maxEp > (S.ep || 0)) { S.ep = maxEp; changed = true; PARTS.forEach(k => { if (eps[k] !== null && eps[k] < maxEp) SYNC.pending.add(k); }); }
    if (changed) { saveLocal(); refrescar(); }
    if (SYNC.pending.size) schedule();
  }
  function schedule() { clearTimeout(SYNC.timer); SYNC.timer = setTimeout(() => serial(flush).catch(() => { }), 2000); }
  async function flush() {
    if (!SYNC.db) return;
    const ks = [...SYNC.pending]; SYNC.pending.clear();
    let changed = false, reset = false, retry = false;
    for (const k of ks) {
      try {
        const snap = await withTimeout(ref(k).get(), 10000);
        const r = reconcile(k, snap.exists ? (snap.data() || {}) : null);
        if (r.changed) changed = true;
        if (r.reset) { reset = true; continue; }
        if (r.push) await withTimeout(ref(k).set({ t: k === 'set' ? (S.upd.set || Date.now()) : Date.now(), ep: S.ep || 0, d: partData(k) }), 15000);
        setSync('ok', 'Sincronizado entre tus dispositivos');
      } catch (e) {
        if (e && (e.code === 'quota_exceeded' || e.code === 'invalid_argument')) setSync('err', 'No se pudo guardar en la nube (límite): exporta un respaldo');
        else { SYNC.pending.add(k); retry = true; setSync('err', 'Sin conexión: se guarda en este dispositivo'); }
      }
    }
    if (changed) { saveLocal(); refrescar(); }
    if (reset) serial(pullAll).catch(() => { });
    if (retry) setTimeout(schedule, 10000 + Math.random() * 5000);
  }

  // ---------- datos ----------
  let CAT = null;
  const ESP = {}, CONT = {}, AREA = {};
  let PLAN = [], FASES = [];
  const LOADING = {};
  let ALL_READY = false;
  function loadEsp(id) {
    if (CONT[id] || !ESP[id] || !ESP[id].listo) return Promise.resolve();
    if (!LOADING[id]) LOADING[id] = fetch('data/' + id + '.json').then(r => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(d => { d.map = {}; d.temas.forEach(t => d.map[t.n] = t); CONT[id] = d; })
      .catch(e => { delete LOADING[id]; throw e; });
    return LOADING[id];
  }
  async function loadData() {
    CAT = await (await fetch('data/catalogo.json')).json();
    CAT.areas.forEach(a => AREA[a.id] = a);
    CAT.esp.forEach((e, i) => { e.i = i; ESP[e.id] = e; });
    buildPlan();
    const seg = (location.hash || '').slice(1).split('-');
    if ((seg[0] === 'esp' || seg[0] === 'tema') && ESP[seg[1]]) { try { await loadEsp(seg[1]); } catch (e) { } }
  }
  // Carga el resto del material en segundo plano (4 a la vez) y refresca las vistas que dependen de todo el banco
  function loadRest() {
    const ids = CAT.esp.filter(e => e.listo && !CONT[e.id]).map(e => e.id);
    let i = 0;
    const worker = async () => { while (i < ids.length) { const id = ids[i++]; try { await loadEsp(id); } catch (e) { } } };
    return Promise.all([worker(), worker(), worker(), worker()]).then(() => {
      ALL_READY = true;
      const v = (location.hash || '#inicio').slice(1).split('-')[0] || 'inicio';
      if (esperaSesion && (location.hash || '') === '#sesion') { esperaSesion = false; route(); return; }
      if (!ocupado() && ['inicio', 'repaso', 'teoria', 'progreso', 'marcadores', 'buscar', 'simulacro'].includes(v)) route(true);
      else updateBadges();
    });
  }
  function buildPlan() {
    const st = S.set, P = [];
    let d = st.f1;
    CAT.esp.forEach(e => {
      P.push({ tipo: 'esp', id: e.id, nombre: e.nombre, ini: d, fin: addD(d, e.dias - 1) }); d = addD(d, e.dias);
      if (CAT.colchonTras.includes(e.id)) { P.push({ tipo: 'colchon', nombre: 'Semana colchón: ponerse al día y repasos vencidos', ini: d, fin: addD(d, 6) }); d = addD(d, 7); }
    });
    CAT.fase2.forEach((t, i) => P.push({ tipo: 'fase', fase: 2, nombre: t, ini: addD(st.f2, 7 * i), fin: addD(st.f2, 7 * i + 6) }));
    CAT.fase3.forEach((t, i) => P.push({ tipo: 'fase', fase: 3, nombre: t, ini: addD(st.f3, 7 * i), fin: addD(st.f3, 7 * i + 6) }));
    P.push({ tipo: 'fase', fase: 4, nombre: CAT.fase4, ini: st.f4, fin: addD(st.examen, -1) });
    P.push({ tipo: 'examen', nombre: 'EXAMEN EsSalud', ini: st.examen, fin: st.examen });
    PLAN = P;
    FASES = [
      { n: 0, r: '0', nombre: 'Diagnóstico', ini: st.f0, fin: addD(st.f1, -1), txt: 'Simulacro inicial y puesta a punto' },
      { n: 1, r: 'I', nombre: 'Codificación', ini: st.f1, fin: addD(st.f2, -1), txt: 'Teoría por especialidad, casos y flashcards' },
      { n: 2, r: 'II', nombre: 'Consolidación', ini: st.f2, fin: addD(st.f3, -1), txt: 'Banqueo por áreas y 2.ª vuelta a lo prioritario' },
      { n: 3, r: 'III', nombre: 'Recuperación', ini: st.f3, fin: addD(st.f4, -1), txt: 'Simulacro semanal y repaso de falladas' },
      { n: 4, r: 'IV', nombre: 'Fijas', ini: st.f4, fin: addD(st.examen, -1), txt: 'Fijas de examen y simulacro final' },
    ];
  }
  const blockOf = d => PLAN.find(b => b.ini <= d && d <= b.fin) || null;
  const faseOf = d => FASES.find(f => f.ini <= d && d <= f.fin) || null;
  const espBlock = id => PLAN.find(b => b.tipo === 'esp' && b.id === id);
  const temaKey = (id, n) => id + '-' + n;
  const temaSt = (id, n) => S.tema[temaKey(id, n)] || null;
  const nextRep = st => (!st || !st.d || (st.r || 0) >= 3) ? null : addD(st.d, S.set.rep[st.r || 0]);
  function temasDue() {
    const t = today(), L = [];
    for (const k in S.tema) { const st = S.tema[k], nx = nextRep(st); if (nx && nx <= t) { const [id, n] = k.split('-'); if (ESP[id]) L.push({ id, n: +n, nx }); } }
    return L.sort((a, b) => a.nx < b.nx ? -1 : 1);
  }
  function allQ(ids) {
    const L = [];
    for (const id in CONT) { if (ids && !ids.includes(id)) continue; CONT[id].temas.forEach(t => t.casos.forEach((c, i) => L.push({ key: id + '-' + t.n + '-' + i, id, n: t.n, i, c: c.c, o: c.o, r: c.r, e: c.e }))); }
    return L;
  }
  function allC(ids) {
    const L = [];
    for (const id in CONT) { if (ids && !ids.includes(id)) continue; CONT[id].temas.forEach(t => t.fc.forEach((c, i) => L.push({ key: id + '-' + t.n + '-' + i, id, n: t.n, f: c[0], b: c[1] }))); }
    return L;
  }
  const qOfTema = (id, n) => allQ([id]).filter(q => q.n === n);
  const cOfTema = (id, n) => allC([id]).filter(c => c.n === n);
  function qStats(qs) { let done = 0, ok = 0; qs.forEach(q => { const s = S.q[q.key]; if (s) { done++; if (s.last) ok++; } }); return { done, ok, pct: done ? Math.round(ok * 100 / done) : 0 }; }
  function deck(cards) {
    const t = today(); let toca = 0, nueva = 0, apr = 0;
    cards.forEach(c => { const s = S.fc[c.key]; if (!s) nueva++; else { if (s.due <= t) toca++; if (s.iv >= 21) apr++; } });
    return { toca, nueva, apr, total: cards.length };
  }
  const newToday = () => (S.log[today()] || {}).nf || 0;
  const cupoNuevas = () => Math.max(0, S.set.nuevas - newToday());
  function dueToday() { const d = deck(allC()); return d.toca + Math.min(d.nueva, cupoNuevas()) + temasDue().length; }
  function streak() { let n = 0, d = today(); if (!S.log[d]) d = addD(d, -1); while (S.log[d]) { n++; d = addD(d, -1); } return n; }
  const temasEstudiados = id => Object.keys(S.tema).filter(k => (!id || k.startsWith(id + '-')) && S.tema[k] && S.tema[k].d).length;
  const totalTemas = () => CAT.esp.reduce((a, e) => a + e.temas.length, 0);
  const areaVar = a => `--ac:var(--a-${a});`;
  const prioTag = p => `<span class="tag ${p === 'A' ? 'alta' : p === 'M' ? 'media' : 'baja'}">${p === 'A' ? 'Alta' : p === 'M' ? 'Media' : 'Baja'}</span>`;
  function estadoTema(id, n) {
    const st = temaSt(id, n);
    if (!st || !st.d) return '<span class="tag">Pendiente</span>';
    const r = st.r || 0, nx = nextRep(st);
    if (r >= 3) return '<span class="tag ok">✓ Consolidado</span>';
    const venc = nx && nx <= today();
    return `<span class="tag ${venc ? 'media' : 'acc'}">${venc ? '↻ Repaso ' + (r + 1) + ' toca' : 'Estudiado · repaso ' + (r + 1) + ' el ' + fmtC(nx)}</span>`;
  }

  // ---------- sesiones en curso (no se interrumpen al sincronizar) y dueño del teclado ----------
  const SESION = new Set();
  let KEYS = null, EXAMEN = null;
  const ocupado = () => SESION.size > 0 || !!(document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
  // Solo la última actividad tocada (preguntas, tarjetas o examen) responde al teclado
  function claimKeys(host) { const tok = {}; KEYS = tok; if (host) host.addEventListener('pointerdown', () => { KEYS = tok; }); return tok; }

  // ---------- utilidades de interfaz ----------
  let toastT;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2200); }
  function ask(msg, okLabel = 'Aceptar', cancel = 'Cancelar') {
    return new Promise(res => {
      const m = document.createElement('div'); m.className = 'modal';
      m.innerHTML = `<div class="card" role="dialog" aria-modal="true"><div style="font-size:16px;margin-bottom:16px">${esc(msg)}</div><div class="row"><span class="spacer"></span><button class="btn" data-a="0">${esc(cancel)}</button><button class="btn primary" data-a="1">${esc(okLabel)}</button></div></div>`;
      m.onclick = e => { const b = e.target.closest('[data-a]'); if (e.target === m || b) { m.remove(); res(!!(b && b.dataset.a === '1')); } };
      document.body.appendChild(m); $('[data-a="1"]', m).focus();
    });
  }
  const setNav = n => $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === n));
  const crumb = h => { $('#crumb').innerHTML = h; };
  const actions = h => { $('#topActions').innerHTML = h || ''; };
  let leave = [];
  const onLeave = f => leave.push(f);
  function ring(pct, label, size = 54) {
    const r = size / 2 - 5, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct));
    return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle class="tr" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="5"/><circle class="pr" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`;
  }
  function applyTheme() {
    const pref = S.set.theme, vt = document.documentElement.getAttribute('data-theme');
    const dark = pref === 'dark' || (pref === 'auto' && (vt ? vt === 'dark' : (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches)));
    document.body.classList.toggle('dark', dark);
    document.documentElement.style.setProperty('--read', (S.set.font || 17) + 'px');
  }
  function updateBadges() { const n = CAT ? dueToday() : 0; ['#dueBadge', '#dueBadge2'].forEach(s => { const b = $(s); if (b) b.textContent = n ? (n > 99 ? '99+' : n) : ''; }); }

  // ---------- barra lateral ----------
  function renderTree() {
    const cur = (location.hash.match(/^#(?:esp|tema)-([a-z]+)/) || [])[1];
    $('#tree').innerHTML = CAT.areas.map(a => {
      const es = CAT.esp.filter(e => e.area === a.id);
      const open = es.some(e => e.id === cur) || (!cur && a.id === 'med') ? ' open' : '';
      return `<details class="grp"${open}><summary><span class="dot" style="background:var(--a-${a.id})"></span><span>${esc(a.n)}</span><span class="cnt">${es.length}</span></summary>${es.map(e => `<a class="espl${cur === e.id ? ' on' : ''}" href="#esp-${e.id}"><span>${esc(e.nombre)}</span>${e.listo ? '<span class="star" title="Material completo">★</span>' : ''}</a>`).join('')}</details>`;
    }).join('');
  }

  // ---------- enrutador ----------
  function route(keepScroll) {
    if (EXAMEN && !EXAMEN.ended && !EXAMEN.salir) {
      const destino = location.hash;
      history.replaceState(null, '', '#simulacro');
      ask('Tienes un simulacro en curso. Si sales ahora se pierden tus respuestas. ¿Salir del examen?', 'Salir', 'Seguir en el examen').then(y => {
        if (!y || !EXAMEN) return;
        EXAMEN.salir = true;
        if (destino === location.hash) route(); else location.hash = destino;
      });
      return;
    }
    const y = keepScroll === true ? window.scrollY : 0;
    leave.forEach(f => { try { f(); } catch (e) { } }); leave = [];
    document.body.classList.remove('side-open');
    if (!CAT) return;
    const h = (location.hash || '#inicio').slice(1) || 'inicio';
    const seg = h.split('-');
    actions('');
    const v = $('#view');
    if ((seg[0] === 'esp' || seg[0] === 'tema') && ESP[seg[1]] && ESP[seg[1]].listo && !CONT[seg[1]]) {
      v.innerHTML = '<div class="card pad muted">Cargando ' + esc(ESP[seg[1]].nombre) + '…</div>';
      renderTree();
      loadEsp(seg[1]).then(() => { if ((location.hash || '').slice(1).split('-')[1] === seg[1]) route(); })
        .catch(() => { v.innerHTML = '<div class="card pad">No se pudo cargar el material de ' + esc(ESP[seg[1]].nombre) + '. Revisa tu conexión y vuelve a intentarlo.</div>'; });
      return;
    }
    try {
      if (seg[0] === 'esp' && ESP[seg[1]]) viewEsp(seg[1], seg[2] || 'temas');
      else if (seg[0] === 'tema' && ESP[seg[1]] && ESP[seg[1]].temas[+seg[2] - 1]) viewTema(seg[1], +seg[2], seg[3] || 'teoria');
      else if (seg[0] === 'repaso') viewRepaso();
      else if (seg[0] === 'sesion') viewSesion();
      else if (seg[0] === 'teoria') viewTeoria();
      else if (seg[0] === 'cronograma') viewCrono();
      else if (seg[0] === 'simulacro') viewSim();
      else if (seg[0] === 'progreso') viewProgreso();
      else if (seg[0] === 'marcadores') viewMarc();
      else if (seg[0] === 'glosario') viewGlosario();
      else if (seg[0] === 'ajustes') viewAjustes();
      else if (seg[0] === 'buscar') viewBuscar();
      else viewInicio();
    } catch (e) { v.innerHTML = '<div class="card pad">Ocurrió un error al mostrar esta vista: ' + esc(e.message) + '</div>'; if (window.console) console.error(e); }
    renderTree(); updateBadges();
    window.scrollTo(0, y);
  }

  // ---------- INICIO ----------
  function faseProg(f) {
    let pct = 0, sub = '';
    if (f.n === 0) { const n = S.sims.length; pct = n ? 1 : 0; sub = n ? 'Diagnóstico registrado' : 'Registra tu simulacro diagnóstico'; }
    else if (f.n === 1) { const k = temasEstudiados(), T = totalTemas(); pct = k / T; sub = `${Math.round(pct * 100)}% · ${k} de ${T} temas`; }
    else if (f.n === 2) { const qs = allQ(), st = qStats(qs); pct = qs.length ? st.done / qs.length : 0; sub = `${st.done} de ${qs.length} casos resueltos`; }
    else if (f.n === 3) { const n = S.sims.filter(s => s.d >= f.ini).length; pct = n / 10; sub = `${n} de 10 simulacros`; }
    else { const cs = allC(), d = deck(cs); pct = cs.length ? d.apr / cs.length : 0; sub = `${d.apr} de ${cs.length} flashcards dominadas`; }
    return { pct, sub };
  }
  function faseCard(f) {
    const t = today(), now = f.ini <= t && t <= f.fin, { pct, sub } = faseProg(f);
    return `<div class="fase${now ? ' now' : ''}">${now ? '<span class="badge">ESTÁS AQUÍ</span>' : ''}<div class="ft">${ring(pct, f.r)}<div><div class="fn">${esc(f.nombre)}</div><div class="fd">${fmtC(f.ini)} – ${fmtC(f.fin)}</div></div></div><div class="fx desc">${esc(f.txt)}</div><div class="fx" style="color:#14284B;font-weight:600">${esc(sub)}</div></div>`;
  }
  function rutaItem(f) {
    const t = today(), now = f.ini <= t && t <= f.fin, past = f.fin < t, { pct, sub } = faseProg(f);
    return `<div class="rp${now ? ' now' : ''}${past ? ' past' : ''}"><div class="rh">${ring(pct, f.r, 46)}</div><div class="rn">${esc(f.nombre)}${now ? '<span class="nowb">ESTÁS AQUÍ</span>' : ''}</div><div class="rd">${fmtC(f.ini)} – ${fmtC(f.fin)}</div><div class="rs">${esc(f.txt)}</div><div class="rs" style="color:var(--text);font-weight:600">${esc(sub)}</div></div>`;
  }
  function espCard(e) {
    const b = espBlock(e.id), k = temasEstudiados(e.id), T = e.temas.length, a = AREA[e.area];
    return `<a class="card espc" href="#esp-${e.id}" style="${areaVar(e.area)}"><div class="row" style="flex-wrap:nowrap"><span class="et" style="flex:1">${esc(e.nombre)}</span>${e.listo ? '<span class="tag ok">★ Completo</span>' : '<span class="tag">Temario</span>'}</div><div class="em">${esc(a.n)} · ${T} temas · ≈${e.preg} preg./100</div><div class="em">${b ? fmtC(b.ini) + ' – ' + fmtC(b.fin) + ' · ' + e.dias + ' días' : ''}</div><div class="bar"><i style="width:${(k * 100 / T).toFixed(0)}%;background:var(--a-${e.area})"></i></div><div class="em">${k}/${T} temas estudiados</div></a>`;
  }
  const saludo = () => { const h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; };
  // Qué toca hoy: tarjetas vencidas + nuevas, 10 casos de la especialidad del cronograma y hasta 10 falladas
  function planHoy() {
    const t = today(), blk = blockOf(t), dk = deck(allC());
    let espId = blk && blk.tipo === 'esp' ? blk.id : (S.last && ESP[S.last.id] ? S.last.id : CAT.esp[0].id);
    if (!ESP[espId].listo) espId = (CAT.esp.find(e => e.listo) || CAT.esp[0]).id;
    const qE = allQ([espId]);
    const casos = shuffle(qE.filter(q => !S.q[q.key])).concat(shuffle(qE.filter(q => S.q[q.key]))).slice(0, 10);
    const ya = new Set(casos.map(q => q.key));
    const fallAll = allQ().filter(q => S.q[q.key] && !S.q[q.key].last && !ya.has(q.key));
    return { espId, fc: dk.toca + Math.min(dk.nueva, cupoNuevas()), casos, fall: shuffle(fallAll).slice(0, 10), nFall: fallAll.length, temas: temasDue().length };
  }
  function viewInicio() {
    setNav('inicio'); crumb('<b>Inicio</b>');
    const t = today(), f0 = new Date().toLocaleDateString('es-PE', { weekday: 'long', day: 'numeric', month: 'long' }), fecha = f0.charAt(0).toUpperCase() + f0.slice(1);
    const faltan = diffD(t, S.set.examen), P = planHoy(), n = x => ALL_READY ? x : '…';
    const qs = allQ(), qst = qStats(qs), cs = allC(), dk = deck(cs), blk = blockOf(t), eN = ESP[P.espId].nombre;
    let html = `<section class="band hero"><div class="htop"><div><div class="hk">${esc(fecha)}</div><h1>${saludo()}</h1><p class="bsub">Preinternado EsSalud · ${faltan >= 0 ? 'faltan <b>' + faltan + '</b> días para el examen (' + fmtD(S.set.examen) + ')' : 'examen rendido'}</p></div></div>
      <div class="hoyp"><div><div class="hl">HOY</div><div class="tiles">
        <a class="tile" href="#repaso">${ic('cards')}<b>${n(P.fc)}</b><span>tarjetas por repasar</span></a>
        <a class="tile" href="#esp-${P.espId}-casos">${ic('clip')}<b>${n(P.casos.length)}</b><span>casos de ${esc(eN)}</span></a>
        <a class="tile" href="#repaso">${ic('alert')}<b>${n(P.nFall)}</b><span>${P.nFall === 1 ? 'pregunta fallada' : 'preguntas falladas'}</span></a>
        <a class="tile" href="#repaso">${ic('repeat')}<b>${P.temas}</b><span>${P.temas === 1 ? 'tema por repasar' : 'temas por repasar'}</span></a></div></div>
        <div class="go-w"><a class="btn go" href="#sesion">${ic('play')}Empezar sesión de hoy</a><a class="lnk" href="#simulacro">o haz un simulacro con reloj</a></div></div></section>`;
    let hoy;
    if (blk && blk.tipo === 'esp') { const e = ESP[blk.id]; hoy = `<a class="card hoy" href="#esp-${e.id}"><div class="big">${ic('book', 'lg')}</div><div style="flex:1"><div class="faint" style="font-size:13px;font-weight:650">Hoy toca · día ${diffD(blk.ini, t) + 1} de ${diffD(blk.ini, blk.fin) + 1}</div><div style="font-size:18px;font-weight:750;color:var(--navy)">${esc(e.nombre)}</div><div class="muted" style="font-size:13.5px">${temasEstudiados(e.id)} de ${e.temas.length} temas estudiados · hasta el ${fmtC(blk.fin)}</div></div><span class="btn sm primary">Abrir</span></a>`; }
    else if (blk) hoy = `<div class="card hoy"><div class="big">${ic('cal', 'lg')}</div><div style="flex:1"><div class="faint" style="font-size:13px;font-weight:650">Esta semana</div><div style="font-size:17px;font-weight:750;color:var(--navy)">${esc(blk.nombre)}</div><div class="muted" style="font-size:13.5px">${fmtC(blk.ini)} – ${fmtC(blk.fin)}</div></div><a class="btn sm" href="#cronograma">Cronograma</a></div>`;
    else hoy = `<div class="card hoy"><div class="big">${ic('target', 'lg')}</div><div style="flex:1"><div class="faint" style="font-size:13px;font-weight:650">Fase 0 · Diagnóstico</div><div style="font-size:17px;font-weight:750;color:var(--navy)">Haz tu simulacro diagnóstico; Cardiología empieza el ${fmtD(S.set.f1)}</div><div class="muted" style="font-size:13.5px">Hazlo en Simulacro o registra uno externo. Las 35 especialidades ya están completas: puedes adelantar cualquiera.</div></div><a class="btn sm primary" href="#simulacro">Simulacro</a></div>`;
    let cont = '';
    if (S.last && ESP[S.last.id] && ESP[S.last.id].temas[S.last.n - 1]) {
      const e = ESP[S.last.id], tt = e.temas[S.last.n - 1];
      cont = `<a class="card hoy" href="#tema-${e.id}-${S.last.n}"><div class="big">${ic('play', 'lg')}</div><div style="flex:1"><div class="faint" style="font-size:13px;font-weight:650">Continuar donde te quedaste</div><div style="font-weight:700;color:var(--navy)">${S.last.n}. ${esc(tt.t)}</div><div class="muted" style="font-size:13.5px">${esc(e.nombre)}</div></div><span class="btn sm">Abrir</span></a>`;
    }
    html += cont ? `<div class="duo">${hoy}${cont}</div>` : `<div style="margin-top:14px">${hoy}</div>`;
    html += `<section class="card pad" style="margin-top:14px"><div class="row"><h2 style="margin:0;font-size:19px">Tu ruta al examen</h2><span class="spacer"></span><a class="btn sm ghost" href="#cronograma">${ic('cal', 'sm')} Cronograma</a></div><div class="ruta">${FASES.map(rutaItem).join('')}</div></section>`;
    html += `<div class="grid g4 keep" style="margin-top:14px">
      <div class="card pad stat"><div class="l">Temas estudiados</div><div class="v">${temasEstudiados()}<span class="faint" style="font-size:15px"> / ${totalTemas()}</span></div><div class="bar"><i style="width:${(temasEstudiados() * 100 / totalTemas()).toFixed(1)}%"></i></div></div>
      <div class="card pad stat"><div class="l">Flashcards dominadas</div><div class="v">${dk.apr}<span class="faint" style="font-size:15px"> / ${cs.length}</span></div><div class="bar"><i style="width:${cs.length ? (dk.apr * 100 / cs.length).toFixed(0) : 0}%"></i></div></div>
      <div class="card pad stat"><div class="l">Casos resueltos</div><div class="v">${qst.done}<span class="faint" style="font-size:15px"> / ${qs.length}</span></div><div class="bar"><i style="width:${qs.length ? (qst.done * 100 / qs.length).toFixed(0) : 0}%"></i></div></div>
      <div class="card pad stat"><div class="l">Acierto · racha</div><div class="v">${qst.done ? qst.pct + '%' : '—'}<span class="faint" style="font-size:15px"> · ${streak()} ${streak() === 1 ? 'día' : 'días'}</span></div><div class="bar"><i style="width:${qst.pct}%"></i></div></div></div>`;
    html += `<h2 class="sec">Especialidades</h2>` + CAT.areas.map(a => `<h3 style="font-size:14px;color:var(--a-${a.id});margin:18px 0 8px">${esc(a.n)}</h3><div class="grid g3">${CAT.esp.filter(e => e.area === a.id).map(espCard).join('')}</div>`).join('');
    $('#view').innerHTML = html;
  }

  // ---------- SESIÓN GUIADA DE HOY ----------
  let esperaSesion = false;
  function viewSesion() {
    setNav('inicio'); crumb('<a href="#inicio">Inicio</a> › <b>Sesión de hoy</b>');
    const v = $('#view');
    if (!ALL_READY) { esperaSesion = true; v.innerHTML = '<div class="card empty">Preparando tu sesión de hoy…</div>'; return; }
    esperaSesion = false;
    const P = planHoy(), eN = ESP[P.espId].nombre, t0 = Date.now(), pasos = [];
    if (P.fc) pasos.push({ k: 'fc', t: 'Tarjetas', n: P.fc });
    if (P.casos.length) pasos.push({ k: 'casos', t: 'Casos de ' + eN, n: P.casos.length });
    if (P.fall.length) pasos.push({ k: 'fall', t: 'Falladas', n: P.fall.length });
    v.innerHTML = `<h1 style="margin:0 0 4px">Sesión de hoy</h1><p class="muted" style="margin:0 0 12px">Primero lo que toca repasar, luego casos nuevos y al final tus errores. Puedes saltar cualquier paso.</p><div class="steps" id="steps"></div><div id="sHost"></div>`;
    let i = 0, stop = null;
    const paintSteps = () => { $('#steps').innerHTML = pasos.map((p, j) => `<div class="step${j < i ? ' ok' : j === i ? ' on' : ''}"><span class="sn">${j < i ? ic('check') : j + 1}</span>${esc(p.t)} · ${p.n}</div>`).join(''); };
    const next = () => { if (stop) { stop(); stop = null; } i++; go(); window.scrollTo(0, 0); };
    function go() {
      if (!$('#sHost')) return;
      paintSteps();
      const h = $('#sHost');
      if (i >= pasos.length) { fin(h); return; }
      const p = pasos[i], sig = pasos[i + 1];
      h.innerHTML = `<div class="row" style="margin-bottom:10px"><b style="color:var(--navy)">Paso ${i + 1} de ${pasos.length}: ${esc(p.t)}</b><span class="spacer"></span><button class="btn sm ghost" id="skipP">Saltar este paso ${ic('right', 'sm')}</button></div><div id="pHost"></div>`;
      $('#skipP').onclick = next;
      const ph = $('#pHost'), contLabel = sig ? 'Seguir con ' + sig.t.charAt(0).toLowerCase() + sig.t.slice(1) : 'Terminar la sesión';
      const setStop = f => { stop = f; };
      if (p.k === 'fc') runCards(ph, allC(), 'Tarjetas de hoy', false, { onDone: next, setStop });
      else runQuiz(ph, p.k === 'casos' ? P.casos : P.fall, { cont: next, contLabel, setStop });
    }
    function fin(h) {
      const qd = Object.values(S.q).filter(s => s && s.u >= t0), fd = Object.values(S.fc).filter(s => s && s.u >= t0);
      const ok = qd.filter(s => s.last).length, td = temasDue().length;
      h.innerHTML = `<div class="card done-c">${ic('check', 'lg')}<h2 style="margin:12px 0 4px">${pasos.length ? '¡Sesión de hoy completa!' : 'No tienes nada pendiente hoy'}</h2><div class="muted">${pasos.length ? `${fd.length} tarjetas repasadas · ${qd.length} casos resueltos${qd.length ? ' · ' + Math.round(ok * 100 / qd.length) + '% de acierto' : ''}` : 'Puedes adelantar teoría o hacer un simulacro.'}</div>
        <div class="row" style="justify-content:center;margin-top:18px">${td ? `<a class="btn" href="#repaso">${ic('repeat', 'sm')} Repasar ${td} ${td === 1 ? 'tema' : 'temas'}</a>` : ''}<a class="btn" href="#esp-${P.espId}">${ic('book', 'sm')} Teoría de ${esc(eN)}</a><a class="btn primary" href="#inicio">Volver al inicio</a></div></div>`;
      updateBadges();
    }
    go();
  }
  function viewTeoria() {
    setNav('teoria'); crumb('<b>Teoría por especialidad</b>');
    $('#view').innerHTML = `<h1 style="margin:0 0 4px">Teoría por especialidad</h1><p class="muted" style="margin:0 0 8px">Las ${CAT.esp.length} especialidades con sus ${totalTemas()} temas, en el orden del cronograma. Cada una tiene teoría, fijas, casos clínicos y flashcards (★ = material completo).</p>` +
      CAT.areas.map(a => `<h2 class="sec" style="color:var(--a-${a.id})">${esc(a.n)}</h2><div class="grid g3">${CAT.esp.filter(e => e.area === a.id).map(espCard).join('')}</div>`).join('');
  }

  // ---------- ESPECIALIDAD ----------
  function marcarEstudiado(id, n) {
    const k = temaKey(id, n);
    S.tema[k] = { d: today(), r: 0, u: Date.now() };
    const L = logDay(); L.t = (L.t || 0) + 1;
    touch('tema', 'misc'); toast('Tema marcado como estudiado: primer repaso mañana');
  }
  function repasoHecho(id, n) {
    const k = temaKey(id, n), st = S.tema[k]; if (!st) return;
    S.tema[k] = Object.assign({}, st, { r: Math.min(3, (st.r || 0) + 1), u: Date.now() });
    touch('tema'); toast((st.r || 0) + 1 >= 3 ? 'Tema consolidado: completaste los 3 repasos' : 'Repaso registrado');
  }
  function temaActions(id, n) {
    const st = temaSt(id, n);
    if (!st || !st.d) return `<button class="btn sm primary" data-est="${id}-${n}">✓ Estudiado hoy</button>`;
    const nx = nextRep(st);
    if (nx && nx <= today()) return `<button class="btn sm ok" data-rep="${id}-${n}">↻ Repaso hecho</button>`;
    return `<button class="btn sm ghost" data-undo="${id}-${n}" title="Quitar la marca">Desmarcar</button>`;
  }
  function bindTemaActions(host, after) {
    host.addEventListener('click', async e => {
      const b = e.target.closest('[data-est],[data-rep],[data-undo]'); if (!b) return;
      e.preventDefault();
      const [id, n] = (b.dataset.est || b.dataset.rep || b.dataset.undo).split('-');
      if (b.dataset.est) marcarEstudiado(id, +n);
      else if (b.dataset.rep) repasoHecho(id, +n);
      else { if (!(await ask('¿Quitar la marca de estudiado de este tema? Se borran sus repasos programados.', 'Quitar'))) return; S.tema[temaKey(id, +n)] = { u: Date.now(), x: 1 }; touch('tema'); }
      after(); updateBadges();
    });
  }
  function viewEsp(id, tab) {
    const e = ESP[id], a = AREA[e.area], b = espBlock(id), c = CONT[id];
    setNav('teoria'); crumb(`${esc(a.n)} › <b>${esc(e.nombre)}</b>`);
    const qs = allQ([id]), cs = allC([id]), qst = qStats(qs), dk = deck(cs);
    const cnt = { A: 0, M: 0, B: 0 }; e.temas.forEach(t => cnt[t.p]++);
    const tabs = [['temas', 'Temas (' + e.temas.length + ')'], ...(c ? [['fijas', 'Fijas'], ['casos', 'Casos (' + qs.length + ')'], ['fc', 'Flashcards (' + cs.length + ')']] : [])];
    if (!tabs.some(x => x[0] === tab)) tab = 'temas';
    let html = `<section class="card pad" style="border-left:5px solid var(--a-${e.area})"><div class="faint" style="font-size:13px;font-weight:650">${esc(a.n)} · ≈${e.preg} preguntas de cada 100 (estimado)</div><h1 style="margin:4px 0 6px;font-size:clamp(26px,3.5vw,36px)">${esc(e.nombre)}</h1>
      <div class="row muted" style="font-size:14px">${b ? `<span>Cronograma: <b>${fmtD(b.ini)} – ${fmtD(b.fin)}</b> (${e.dias} días)</span>` : ''}<span>Prioridad: <span class="tag alta">${cnt.A} Alta</span> <span class="tag media">${cnt.M} Media</span> <span class="tag baja">${cnt.B} Baja</span></span></div>
      <div class="row" style="margin-top:10px;font-size:13.5px"><span class="tag acc">${temasEstudiados(id)}/${e.temas.length} estudiados</span>${c ? `<span class="tag">${qst.done}/${qs.length} casos · ${qst.pct}% acierto</span><span class="tag">${dk.toca + Math.min(dk.nueva, cupoNuevas())} flashcards hoy</span>` : '<span class="tag">Teoría en preparación</span>'}</div></section>
      <div class="tabs">${tabs.map(([k, l]) => `<a href="#esp-${id}-${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</div><div id="espBody"></div>`;
    $('#view').innerHTML = html;
    const body = $('#espBody');
    if (tab === 'temas') {
      const paint = () => {
        body.innerHTML = (c ? '' : `<div class="box ojo" style="margin-top:0"><b>Teoría en preparación</b>Mientras se completa esta especialidad, estudia con tu material y marca cada tema como estudiado: los repasos a 1, 7 y 30 días se programan igual.</div>`) +
          `<div class="card tl">${e.temas.map(t => `<div class="ti"><div class="n">${t.n}</div><div>${c ? `<a class="tt" href="#tema-${id}-${t.n}">${esc(t.t)}</a>` : `<span class="tt">${esc(t.t)}</span>`}<div class="tk">${esc(t.k)}</div><div class="tm">${prioTag(t.p)}${estadoTema(id, t.n)}</div></div><div class="act">${temaActions(id, t.n)}</div></div>`).join('')}</div>`;
      };
      paint(); bindTemaActions(body, paint);
    } else if (tab === 'fijas') {
      body.innerHTML = c.temas.map(t => `<div class="card pad" style="margin-bottom:12px"><a href="#tema-${id}-${t.n}" style="font-weight:700;color:var(--navy)">${t.n}. ${esc(e.temas[t.n - 1].t)}</a><ul class="fijas" style="margin-top:10px">${t.fijas.map(f => `<li>${f}</li>`).join('')}</ul></div>`).join('');
    } else if (tab === 'casos') {
      quizLauncher(body, qs, e.nombre);
    } else if (tab === 'fc') {
      runCards(body, cs, e.nombre);
    }
  }
  function quizLauncher(host, qs, nombre) {
    const nuevas = qs.filter(q => !S.q[q.key]), fall = qs.filter(q => S.q[q.key] && !S.q[q.key].last);
    host.innerHTML = `<div class="card pad"><div style="font-weight:700;font-size:17px;margin-bottom:6px">Casos clínicos de ${esc(nombre)}</div><div class="muted" style="margin-bottom:12px">Modo práctica: respuesta y explicación inmediatas. Las alternativas se mezclan cada vez.</div>
      <div class="row"><button class="btn primary" data-m="todas">Todas (${qs.length})</button><button class="btn" data-m="nuevas" ${nuevas.length ? '' : 'disabled'}>Sin responder (${nuevas.length})</button><button class="btn" data-m="fall" ${fall.length ? '' : 'disabled'}>Falladas (${fall.length})</button></div></div>`;
    host.onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; const L = b.dataset.m === 'todas' ? qs : b.dataset.m === 'nuevas' ? nuevas : fall; host.onclick = null; runQuiz(host, shuffle(L)); };
  }

  // ---------- TEMA ----------
  function viewTema(id, n, tab) {
    const e = ESP[id], tc = e.temas[n - 1], c = CONT[id], t = c && c.map[n];
    if (!t) { location.replace('#esp-' + id); return; }
    S.last = { id, n }; saveLocal();
    setNav('teoria'); crumb(`<a href="#esp-${id}">${esc(e.nombre)}</a> › <b>${n}. ${esc(tc.t)}</b>`);
    const prev = n > 1 ? n - 1 : null, next = n < e.temas.length ? n + 1 : null;
    actions(`<a class="btn sm ghost" ${prev ? `href="#tema-${id}-${prev}-${tab}"` : 'disabled'} title="Tema anterior" aria-label="Tema anterior">‹</a><a class="btn sm ghost" ${next ? `href="#tema-${id}-${next}-${tab}"` : 'disabled'} title="Tema siguiente" aria-label="Tema siguiente">›</a>`);
    const qs = qOfTema(id, n), cs = cOfTema(id, n), fk = temaKey(id, n);
    const tabs = [['teoria', 'Teoría'], ['fijas', 'Fijas (' + t.fijas.length + ')'], ['casos', 'Casos (' + qs.length + ')'], ['fc', 'Flashcards (' + cs.length + ')']];
    $('#view').innerHTML = `<div class="thead"><div class="num">${n}</div><div style="flex:1;min-width:220px"><div class="faint" style="font-size:13px;font-weight:650">${esc(e.nombre)} · ${esc(AREA[e.area].n)}</div><h1>${esc(tc.t)}</h1><div class="row" style="margin-top:8px" id="tStat">${prioTag(tc.p)}${estadoTema(id, n)}</div></div>
      <div class="row" id="tAct">${temaActions(id, n)}<button class="btn sm" id="favT">${favOn(S.fav.t[fk]) ? '★ Guardado' : '☆ Guardar'}</button></div></div>
      <div class="kp"><b>Qué preguntan:</b> ${esc(tc.k)}</div>
      <div class="tabs">${tabs.map(([k, l]) => `<a href="#tema-${id}-${n}-${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</div><div id="tBody"></div>`;
    const repaint = () => { $('#tStat').innerHTML = prioTag(tc.p) + estadoTema(id, n); $('#tAct').firstElementChild.outerHTML = temaActions(id, n); };
    bindTemaActions($('#tAct'), repaint);
    $('#favT').onclick = () => { const on = toggleFav(S.fav.t, fk); touch('misc'); $('#favT').textContent = on ? '★ Guardado' : '☆ Guardar'; };
    const body = $('#tBody');
    if (tab === 'teoria') {
      const heads = [...t.html.matchAll(/<h3 id="(s\d+)">(.*?)<\/h3>/g)];
      body.innerHTML = `${heads.length > 2 ? `<div class="toc">${heads.map(m => `<a href="#tema-${id}-${n}" data-sec="${m[1]}">${m[2]}</a>`).join('')}</div>` : ''}<article class="card pad ficha">${t.html}</article>
        <h2 class="sec">Mis notas</h2><textarea id="nota" placeholder="Escribe aquí tus apuntes, dudas o mnemotecnias de este tema">${esc(S.notas[fk] || '')}</textarea>
        <div class="row" style="margin-top:14px"><a class="btn" href="#tema-${id}-${n}-fijas">Ver fijas</a><a class="btn primary" href="#tema-${id}-${n}-casos">Resolver casos →</a></div>`;
      $$('.toc a', body).forEach(a => a.onclick = ev => { ev.preventDefault(); const s = $('#' + a.dataset.sec, body); if (s) s.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      let nt; $('#nota').oninput = ev => { clearTimeout(nt); const v = ev.target.value; nt = setTimeout(() => { if (v.trim()) S.notas[fk] = v; else delete S.notas[fk]; S.notasU[fk] = Date.now(); touch('misc'); }, 900); };
    } else if (tab === 'fijas') {
      body.innerHTML = `<div class="card pad"><div class="muted" style="margin-bottom:10px">Lo que no puede faltarte el día del examen. Léelas en voz alta y repásalas antes de cada simulacro.</div><ul class="fijas">${t.fijas.map(f => `<li>${f}</li>`).join('')}</ul></div><div class="row" style="margin-top:14px"><span class="spacer"></span><a class="btn primary" href="#tema-${id}-${n}-casos">Resolver casos →</a></div>`;
    } else if (tab === 'casos') {
      runQuiz(body, qs, { onEnd: () => `<a class="btn" href="#tema-${id}-${n}-fc">Ir a las flashcards</a>${next ? `<a class="btn primary" href="#tema-${id}-${next}">Siguiente tema →</a>` : ''}` });
    } else runCards(body, cs, tc.t);
  }

  // ---------- PREGUNTAS (práctica) ----------
  function record(q, good) {
    const s = S.q[q.key] || { n: 0, ok: 0 };
    S.q[q.key] = { n: (s.n || 0) + 1, ok: (s.ok || 0) + (good ? 1 : 0), last: good, d: today(), u: Date.now() };
    const L = logDay(); L.q = (L.q || 0) + 1;
    touch('q', 'misc');
  }
  const temaLabel = q => ESP[q.id].nombre + ' · ' + q.n + '. ' + ESP[q.id].temas[q.n - 1].t;
  // Alternativa con botón para tacharla (como en los bancos de preguntas)
  const optW = (k, html, extra = '') => `<div class="optw" data-w="${k}"><button class="opt${extra}" data-k="${k}"><span class="L">${L5[k]}</span><span class="ot">${html}</span></button><button class="tch" data-stk="${k}" title="Tachar esta opción" aria-label="Tachar la opción ${L5[k]}">${ic('strike')}</button></div>`;
  const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const OM = (j, ck, mine) => j === ck ? '<span class="om">Correcta</span>' : j === mine ? '<span class="om">Tu respuesta</span>' : '';
  function runQuiz(host, items, opts = {}) {
    if (!items.length) { host.innerHTML = '<div class="card empty">No hay preguntas en esta selección.</div>'; return null; }
    let i = 0, ok = 0, answered = false, perm = [], fin = false;
    const fails = [], tok = claimKeys(host);
    SESION.add(tok); onLeave(() => SESION.delete(tok));
    const key = ev => {
      if (fin || KEYS !== tok || /INPUT|TEXTAREA/.test(ev.target.tagName) || $('.modal')) return;
      const k = ev.key.toUpperCase();
      if (!answered) {
        let idx = L5.indexOf(k); if (idx < 0 && /^[1-5]$/.test(k)) idx = +k - 1;
        if (idx >= 0) { ev.preventDefault(); if (ev.shiftKey) tachar(idx); else answer(idx); }
      } else if (ev.key === 'Enter') { ev.preventDefault(); nextQ(); }
    };
    document.addEventListener('keydown', key); onLeave(() => document.removeEventListener('keydown', key));
    const stop = () => { fin = true; SESION.delete(tok); document.removeEventListener('keydown', key); };
    if (opts.setStop) opts.setStop(stop);
    function show() {
      const q = items[i]; perm = shuffle([0, 1, 2, 3, 4]); answered = false;
      host.innerHTML = `<div class="card pad"><div class="qprog"><i style="width:${(i * 100 / items.length).toFixed(1)}%"></i></div><div class="qhead"><b style="color:var(--navy);font-size:14px">Pregunta ${i + 1} de ${items.length}</b><span>${esc(temaLabel(q))}</span><span class="spacer"></span><button class="btn sm ghost" data-fav>${favOn(S.fav.q[q.key]) ? '★ Guardada' : '☆ Guardar'}</button></div>
        <div class="qcase">${q.c}</div>${i === 0 ? `<div class="tip">${ic('strike', 'sm')}<span>Toca este ícono, a la derecha de cada opción, para tachar las que descartas<span class="kb"> · teclas A–E para responder y Enter para seguir</span>.</span></div>` : ''}<div class="opts">${perm.map((p, k) => optW(k, q.o[p])).join('')}</div>
        <div class="exp" hidden></div><div class="row qnav" hidden><a class="btn sm ghost" href="#tema-${q.id}-${q.n}">${ic('book', 'sm')} Ver teoría del tema</a><span class="spacer"></span><button class="btn primary" data-next>${i + 1 < items.length ? 'Siguiente ' + ic('right', 'sm') : 'Ver resultado'}</button></div></div>`;
    }
    function tachar(k) { if (answered) return; const w = $(`.optw[data-w="${k}"]`, host); if (w) w.classList.toggle('x'); }
    function answer(k) {
      if (answered || fin) return; answered = true;
      const q = items[i], good = perm[k] === q.r, ck = perm.indexOf(q.r);
      if (good) ok++; else fails.push(q);
      record(q, good);
      $('.opts', host).classList.add('done');
      $$('.optw', host).forEach(w => w.classList.remove('x'));
      $$('.opt', host).forEach((b, j) => { b.disabled = true; b.classList.add(j === ck ? 'ok' : j === k ? 'bad' : 'dim'); b.insertAdjacentHTML('beforeend', OM(j, ck, k)); });
      $('.qprog i', host).style.width = ((i + 1) * 100 / items.length).toFixed(1) + '%';
      const s = S.q[q.key], ex = $('.exp', host); ex.hidden = false; ex.className = 'exp ' + (good ? 'ok' : 'bad');
      ex.innerHTML = `<b>${good ? '¡Correcto!' : 'Incorrecto: la respuesta es la ' + L5[ck] + '.'}</b>${q.e}${s && s.n > 1 ? `<div class="faint" style="font-size:12.5px;margin-top:8px">Tu historial con este caso: ${s.ok} de ${s.n} intentos correctos.</div>` : ''}`;
      $('.qnav', host).hidden = false; $('[data-next]', host).focus({ preventScroll: true });
      updateBadges();
    }
    function nextQ() { if (fin) return; i++; if (i < items.length) { show(); host.scrollIntoView({ block: 'start' }); } else end(); }
    function end() {
      fin = true; SESION.delete(tok);
      const pct = Math.round(ok * 100 / items.length);
      host.innerHTML = `<div class="card pad"><div class="res-h">${ring(ok / items.length, pct + '%', 84)}<div><div class="faint" style="font-weight:650">Resultado</div><div class="big" style="font-size:36px">${ok} de ${items.length}</div><div class="muted">correctas · equivale a ${(ok * 20 / items.length).toFixed(1)} en escala vigesimal</div></div><span class="spacer"></span><div class="row">${fails.length ? '<button class="btn" data-rep>Repetir las falladas (' + fails.length + ')</button>' : ''}<button class="btn" data-again>Repetir todo</button>${opts.onEnd ? opts.onEnd() : ''}${opts.cont ? `<button class="btn primary" data-cont>${esc(opts.contLabel || 'Continuar')} ${ic('right', 'sm')}</button>` : ''}</div></div>
        ${fails.length ? `<h3 style="margin:18px 0 8px;color:var(--navy)">Para tu cuaderno de errores</h3><div class="tl">${fails.map(q => `<div class="ti" style="grid-template-columns:minmax(0,1fr)"><div><div class="tk" style="margin:0 0 4px">${esc(temaLabel(q))}</div><div style="font-size:14.5px">${esc(plain(q.c).slice(0, 180))}…</div><div class="tm"><span class="tag ok" style="white-space:normal">Correcta: ${q.o[q.r]}</span></div></div></div>`).join('')}</div>` : '<p class="muted" style="margin-top:14px">¡Sin errores en esta tanda!</p>'}</div>`;
      const r = $('[data-rep]', host); if (r) r.onclick = () => runQuiz(host, shuffle(fails), opts);
      $('[data-again]', host).onclick = () => runQuiz(host, shuffle(items), opts);
      const c = $('[data-cont]', host); if (c) c.onclick = () => opts.cont();
    }
    host.onclick = ev => {
      if (fin) return;
      const s = ev.target.closest('[data-stk]'); if (s) { tachar(+s.dataset.stk); return; }
      const o = ev.target.closest('.opt'); if (o && !answered) { answer(+o.dataset.k); return; }
      if (ev.target.closest('[data-next]')) { nextQ(); return; }
      const f = ev.target.closest('[data-fav]');
      if (f) { const q = items[i], on = toggleFav(S.fav.q, q.key); touch('misc'); f.textContent = on ? '★ Guardada' : '☆ Guardar'; }
    };
    show();
    return stop;
  }

  // ---------- FLASHCARDS ----------
  function nextState(c, g) {
    const s0 = S.fc[c.key] || { iv: 0, ef: 2.5, reps: 0, lap: 0 }, s = Object.assign({}, s0);
    if (g === 1) { s.reps = 0; s.iv = 0; s.lap = (s.lap || 0) + 1; s.ef = Math.max(1.3, s.ef - 0.2); }
    else if (g === 2) { s.iv = s.reps === 0 ? 1 : Math.max(1, Math.round(s.iv * 1.2)); s.ef = Math.max(1.3, s.ef - 0.15); s.reps++; }
    else if (g === 3) { s.iv = s.reps === 0 ? 1 : s.reps === 1 ? 3 : Math.max(s.iv + 1, Math.round(s.iv * s.ef)); s.reps++; }
    else { s.iv = s.reps === 0 ? 4 : Math.max(s.iv + 2, Math.round(s.iv * s.ef * 1.3)); s.ef = s.ef + 0.15; s.reps++; }
    s.due = addD(today(), s.iv); s.u = Date.now();
    return s;
  }
  const ivLabel = d => d === 0 ? 'hoy' : d === 1 ? '1 día' : d < 31 ? d + ' días' : Math.round(d / 30) + ' meses';
  function runCards(host, cards, nombre, libre, opts = {}) {
    const t = today();
    let queue;
    if (libre) queue = shuffle(cards);
    else {
      const due = shuffle(cards.filter(c => S.fc[c.key] && S.fc[c.key].due <= t));
      const nuevas = cards.filter(c => !S.fc[c.key]).slice(0, cupoNuevas());
      queue = due.concat(nuevas);
    }
    if (!cards.length) { host.innerHTML = '<div class="card empty">Aún no hay flashcards aquí.</div>'; return null; }
    if (!queue.length) {
      if (opts.onDone) { setTimeout(opts.onDone, 0); return null; }
      const d = deck(cards), prox = cards.map(c => S.fc[c.key] && S.fc[c.key].due).filter(Boolean).sort()[0];
      host.innerHTML = `<div class="card empty"><div style="font-size:18px;font-weight:700;color:var(--navy);margin-bottom:6px">Nada pendiente por ahora ✓</div><div>${d.nueva ? 'Ya usaste el cupo de ' + S.set.nuevas + ' tarjetas nuevas de hoy (puedes subirlo en Ajustes). ' : ''}${prox ? 'Próxima tarjeta: ' + fmtC(prox) + '.' : ''}</div><div class="row" style="justify-content:center;margin-top:14px"><button class="btn" data-libre>Repasar todo el mazo igualmente</button></div></div>`;
      $('[data-libre]', host).onclick = () => runCards(host, cards, nombre, true, opts);
      return null;
    }
    let done = 0, flipped = false, fin = false;
    const total = queue.length, tok = claimKeys(host);
    SESION.add(tok); onLeave(() => SESION.delete(tok));
    const key = ev => {
      if (fin || KEYS !== tok || /INPUT|TEXTAREA/.test(ev.target.tagName) || $('.modal')) return;
      if (!flipped && (ev.key === ' ' || ev.key === 'Enter')) { ev.preventDefault(); flip(); }
      else if (flipped && /^[1-4]$/.test(ev.key)) { ev.preventDefault(); rate(+ev.key); }
      else if (flipped && ev.key === 'ArrowLeft') { ev.preventDefault(); rate(1); }
      else if (flipped && ev.key === 'ArrowRight') { ev.preventDefault(); rate(3); }
    };
    document.addEventListener('keydown', key); onLeave(() => document.removeEventListener('keydown', key));
    const stop = () => { fin = true; SESION.delete(tok); document.removeEventListener('keydown', key); };
    if (opts.setStop) opts.setStop(stop);
    function show() {
      const c = queue[0]; flipped = false;
      const isNew = !S.fc[c.key], meta = `${esc(ESP[c.id].nombre)} · tema ${c.n}`;
      host.innerHTML = `<div class="fcbar"><span class="muted">${esc(nombre)}</span><div class="bar"><i style="width:${(done * 100 / (done + queue.length)).toFixed(0)}%"></i></div><b style="color:var(--navy);font-variant-numeric:tabular-nums">${done}/${done + queue.length}</b>${isNew ? '<span class="tag acc">Nueva</span>' : '<span class="tag">Repaso</span>'}</div>
        <div class="fc3" tabindex="0" role="button" aria-label="Tarjeta: toca para ver la respuesta"><span class="sw l">Otra vez</span><span class="sw r">Bien</span><div class="fc-in"><div class="face front"><div class="fm">${meta}</div><div class="ftx">${c.f}</div><div class="fh">Toca la tarjeta para ver la respuesta</div></div><div class="face back" aria-hidden="true"><div class="fm">${meta} · respuesta</div><div class="bq">${c.f}</div><div class="btx">${c.b}</div></div></div></div>
        <div id="fcAct" style="margin-top:12px"><button class="btn primary flipb" data-flip>Mostrar respuesta</button></div><div class="fkeys kb">Espacio: girar · 1 a 4: calificar · ← otra vez · → bien</div>`;
      bindSwipe();
    }
    function flip() {
      if (flipped || fin) return; flipped = true;
      const c = queue[0], card = $('.fc3', host);
      card.classList.add('flip'); $('.face.back', host).removeAttribute('aria-hidden'); $('.face.front', host).setAttribute('aria-hidden', 'true');
      card.setAttribute('aria-label', 'Respuesta de la tarjeta');
      $('#fcAct', host).innerHTML = `<div class="grades">${[[1, 'Otra vez'], [2, 'Difícil'], [3, 'Bien'], [4, 'Fácil']].map(([g, l]) => `<button class="g${g}" data-g="${g}">${l}<small>${g === 1 ? 'vuelve hoy' : ivLabel(nextState(c, g).iv)}</small></button>`).join('')}</div><div class="fkeys tc">También puedes deslizar la tarjeta: ← otra vez · → bien</div>`;
    }
    function rate(g) {
      if (!flipped || fin) return; flipped = false;
      const c = queue.shift(), isNew = !S.fc[c.key];
      S.fc[c.key] = nextState(c, g);
      const L = logDay(); L.f = (L.f || 0) + 1; if (isNew) L.nf = (L.nf || 0) + 1;
      touch('fc', 'misc');
      if (g === 1) queue.splice(Math.min(queue.length, 3), 0, c); else done++;
      if (queue.length) show();
      else {
        stop();
        if (opts.onDone) { toast(done + ' tarjetas repasadas'); opts.onDone(); }
        else host.innerHTML = `<div class="card done-c">${ic('check', 'lg')}<h2 style="margin:12px 0 4px">¡Tarjetas terminadas!</h2><div class="muted">${done} tarjetas repasadas de ${total}. Vuelve cuando el repaso de hoy te avise.</div><div class="row" style="justify-content:center;margin-top:14px"><a class="btn primary" href="#repaso">Repaso de hoy</a></div></div>`;
      }
      updateBadges();
    }
    // En el celular: deslizar la tarjeta ya girada (izquierda = otra vez, derecha = bien)
    function bindSwipe() {
      const el = $('.fc3', host); if (!el) return;
      let x0 = null, y0 = 0, dx = 0, moved = false, pid = null;
      const lbl = (l, r) => { $('.sw.l', el).style.opacity = l; $('.sw.r', el).style.opacity = r; };
      el.addEventListener('pointerdown', e => { if (!flipped || (e.pointerType === 'mouse' && e.button !== 0)) return; x0 = e.clientX; y0 = e.clientY; dx = 0; moved = false; pid = e.pointerId; });
      el.addEventListener('pointermove', e => {
        if (x0 === null || e.pointerId !== pid || !flipped) return;
        dx = e.clientX - x0; const dy = e.clientY - y0;
        if (!moved && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) { moved = true; el.classList.add('drag'); try { el.setPointerCapture(pid); } catch (er) { } }
        if (moved) { el.style.transform = `translateX(${dx}px) rotate(${(dx / 24).toFixed(1)}deg)`; lbl(Math.min(1, Math.max(0, -dx / 90)), Math.min(1, Math.max(0, dx / 90))); }
      });
      const end = () => {
        if (x0 === null) return; x0 = null;
        if (!moved) return;
        el.classList.remove('drag'); el.classList.add('back-anim');
        if (Math.abs(dx) >= 90) { const dir = dx < 0 ? -1 : 1; el.style.transform = `translateX(${dir * 130}%) rotate(${dir * 14}deg)`; setTimeout(() => rate(dir < 0 ? 1 : 3), 190); }
        else { el.style.transform = ''; lbl(0, 0); }
      };
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
      el.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
    }
    host.onclick = ev => { if (ev.target.closest('[data-flip]') || (!flipped && ev.target.closest('.fc3'))) flip(); const g = ev.target.closest('[data-g]'); if (g) rate(+g.dataset.g); };
    show();
    return stop;
  }

  // ---------- REPASO DE HOY ----------
  function viewRepaso() {
    setNav('repaso'); crumb('<b>Repaso de hoy</b>');
    const cs = allC(), dk = deck(cs), td = temasDue();
    const fall = allQ().filter(q => S.q[q.key] && !S.q[q.key].last);
    $('#view').innerHTML = `<h1 style="margin:0 0 4px">Repaso de hoy</h1><p class="muted" style="margin:0 0 16px">Primero lo vencido, luego lo nuevo. Un repaso a tiempo vale más que un tema nuevo.</p>
      <div class="grid g3 keep">
        <div class="card pad stat"><div class="l">Flashcards que tocan</div><div class="v">${dk.toca}</div><div class="muted" style="font-size:13px">+ ${Math.min(dk.nueva, cupoNuevas())} nuevas (cupo diario ${S.set.nuevas})</div></div>
        <div class="card pad stat"><div class="l">Temas por repasar (1–7–30)</div><div class="v">${td.length}</div><div class="muted" style="font-size:13px">Según la fecha en que los estudiaste</div></div>
        <div class="card pad stat"><div class="l">Preguntas falladas</div><div class="v">${fall.length}</div><div class="muted" style="font-size:13px">Vuelve a intentarlas hasta acertarlas</div></div></div>
      <h2 class="sec">Temas que toca repasar</h2><div id="rpT"></div>
      <h2 class="sec">Flashcards</h2><div id="rpF"></div>
      <h2 class="sec">Preguntas falladas</h2><div id="rpQ"></div>`;
    const paintT = () => {
      const L = temasDue();
      $('#rpT').innerHTML = L.length ? `<div class="card tl">${L.map(x => { const e = ESP[x.id], t = e.temas[x.n - 1], st = temaSt(x.id, x.n); return `<div class="ti"><div class="n">${x.n}</div><div>${CONT[x.id] ? `<a class="tt" href="#tema-${x.id}-${x.n}">${esc(t.t)}</a>` : `<span class="tt">${esc(t.t)}</span>`}<div class="tk">${esc(e.nombre)} · estudiado el ${fmtD(st.d)} · repaso ${(st.r || 0) + 1} de 3 desde el ${fmtC(x.nx)}</div><div class="tm">${prioTag(t.p)}${CONT[x.id] ? `<a class="tag acc" href="#tema-${x.id}-${x.n}-fijas">Leer fijas</a>` : ''}</div></div><div class="act">${temaActions(x.id, x.n)}</div></div>`; }).join('')}</div>`
        : '<div class="card empty">No tienes temas pendientes de repaso hoy. Marca cada tema como «Estudiado» al terminarlo y la app te los traerá a los 1, 7 y 30 días.</div>';
    };
    paintT(); bindTemaActions($('#rpT'), () => { paintT(); updateBadges(); });
    runCards($('#rpF'), cs, 'Todas las especialidades');
    const q = $('#rpQ');
    if (fall.length) { q.innerHTML = `<div class="card pad row"><div style="flex:1" class="muted">${fall.length} preguntas que respondiste mal la última vez.</div><button class="btn primary" id="goFall">Practicarlas</button></div>`; $('#goFall').onclick = () => runQuiz(q, shuffle(fall)); }
    else q.innerHTML = '<div class="card empty">No tienes preguntas falladas pendientes.</div>';
  }

  // ---------- SIMULACRO ----------
  function viewSim() {
    setNav('simulacro'); crumb('<b>Simulacro</b>');
    const listos = CAT.esp.filter(e => CONT[e.id]), total = allQ().length;
    const sims = S.sims.slice().sort((a, b) => a.d < b.d ? -1 : 1);
    const notas = sims.map(s => s.nota), best = notas.length ? Math.max(...notas) : null;
    $('#view').innerHTML = `<h1 style="margin:0 0 4px">Simulacro</h1><p class="muted" style="margin:0 0 16px">Practica como el día del examen: reloj de 72 segundos por pregunta (100 preguntas en 2 horas), mapa para saltar entre preguntas, marcar las dudosas y tachar alternativas. El banco tiene ${total} casos de ${listos.length} especialidades${ALL_READY ? '' : ' <b>(cargando el resto del banco…)</b>'}.</p>
      <div class="grid g2" style="align-items:start">
        <div class="card pad"><div style="font-weight:700;font-size:17px;margin-bottom:12px">Nuevo simulacro</div>
          <div class="field" style="margin-bottom:12px">Modo<div class="mode" id="simM"><button class="on" data-m="examen">${ic('timer')}<span><b>Examen con reloj</b><small>Sin respuestas hasta el final, como el día del examen. Se guarda en tu evolución.</small></span></button><button data-m="tutor">${ic('book')}<span><b>Tutor</b><small>Sin reloj: ves la respuesta y la explicación al instante.</small></span></button></div></div>
          <div class="field" style="margin-bottom:12px">Número de preguntas<div class="seg2" id="simN">${[10, 20, 50, 100].map(n => `<button data-n="${n}" class="${n === 20 ? 'on' : ''}">${n}</button>`).join('')}</div></div>
          <div class="field" style="margin-bottom:8px"><div class="row">Especialidades <span class="tag acc" id="simCnt"></span><span class="spacer"></span><button class="lnkb" data-all="1">Todas</button><button class="lnkb" data-all="0">Ninguna</button></div></div>
          <div id="simEsp">${CAT.areas.map(a => { const es = listos.filter(e => e.area === a.id); return es.length ? `<div class="chipg"><div class="chiph"><span class="dot" style="background:var(--a-${a.id})"></span>${esc(a.n)}<button data-area="${a.id}">todas / ninguna</button></div><div class="chips">${es.map(e => `<label class="chip on"><input type="checkbox" value="${e.id}" data-ar="${a.id}" checked>${ic('check')}${esc(e.nombre)} <span class="faint">${allQ([e.id]).length}</span></label>`).join('')}</div></div>` : ''; }).join('')}</div>
          <label class="chk" style="margin:6px 0 10px"><input type="checkbox" id="simNew"> Priorizar preguntas que aún no respondí</label>
          <button class="btn primary" id="simGo" style="width:100%;min-height:50px;font-size:15.5px">${ic('play', 'sm')} Empezar</button></div>
        <div class="card pad"><div style="font-weight:700;font-size:17px;margin-bottom:4px">Registrar simulacro externo</div><div class="muted" style="font-size:13.5px;margin-bottom:10px">Exámenes EsSalud o ENAM (Examen Nacional de Medicina) en papel, simulacros de academia o tu diagnóstico.</div>
          <div class="grid g2" style="gap:10px"><label class="field">Fecha<input type="date" id="exD" value="${today()}"></label><label class="field">Fuente<input id="exF" placeholder="Ej. EsSalud 2019"></label><label class="field">Preguntas<input type="number" id="exN" value="100" min="1" inputmode="numeric"></label><label class="field">Correctas<input type="number" id="exOk" min="0" inputmode="numeric"></label></div>
          <button class="btn" id="exGo" style="width:100%;margin-top:12px">Guardar resultado</button></div></div>
      <h2 class="sec">Mi evolución</h2><div class="card pad">${sims.length ? `<div class="row" style="gap:24px;margin-bottom:6px"><div><div class="faint" style="font-size:12.5px;font-weight:650">Último</div><div class="big" style="font-size:32px">${sims[sims.length - 1].nota.toFixed(1)}</div></div><div><div class="faint" style="font-size:12.5px;font-weight:650">Mejor</div><div class="big" style="font-size:32px">${best.toFixed(1)}</div></div><div><div class="faint" style="font-size:12.5px;font-weight:650">Promedio</div><div class="big" style="font-size:32px">${(notas.reduce((a, b) => a + b, 0) / notas.length).toFixed(1)}</div></div><div class="muted" style="font-size:13px">Nota mínima para adjudicar: 13 · tu meta: ${S.set.meta}</div></div><div class="fig" id="simFig"></div>` : '<div class="empty">Aún no registras simulacros. Empieza por tu diagnóstico.</div>'}</div>
      ${sims.length ? `<h2 class="sec">Historial</h2><div class="card pad" id="simHist" style="overflow-x:auto"><table class="dt"><thead><tr><th>Fecha</th><th>Fuente</th><th class="r">Correctas</th><th class="r">Nota</th><th></th></tr></thead><tbody>${sims.slice().reverse().map(s => `<tr><td>${fmtD(s.d)}</td><td>${esc(s.fuente || 'Simulacro en la app')}</td><td class="r">${s.ok}/${s.n}</td><td class="r"><b style="color:${s.nota >= S.set.meta ? 'var(--ok)' : s.nota >= 13 ? 'var(--gold)' : 'var(--bad)'}">${s.nota.toFixed(1)}</b></td><td class="r"><button class="btn sm ghost" data-del="${esc(s.id)}" aria-label="Borrar">✕</button></td></tr>`).join('')}</tbody></table></div>` : ''}`;
    let N = 20, M = 'examen';
    $('#simM').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; M = b.dataset.m; $$('#simM button').forEach(x => x.classList.toggle('on', x === b)); };
    $('#simN').onclick = e => { const b = e.target.closest('[data-n]'); if (!b) return; N = +b.dataset.n; $$('#simN button').forEach(x => x.classList.toggle('on', x === b)); };
    const cnt = () => { const all = $$('#simEsp input'), on = all.filter(x => x.checked); $('#simCnt').textContent = on.length + ' de ' + all.length; all.forEach(x => x.closest('.chip').classList.toggle('on', x.checked)); };
    $('#simEsp').onchange = cnt;
    $('#simEsp').onclick = e => { const b = e.target.closest('[data-area]'); if (!b) return; const ins = $$(`#simEsp input[data-ar="${b.dataset.area}"]`), all = ins.every(x => x.checked); ins.forEach(x => { x.checked = !all; }); cnt(); };
    $$('[data-all]').forEach(b => { b.onclick = () => { $$('#simEsp input').forEach(x => { x.checked = b.dataset.all === '1'; }); cnt(); }; });
    cnt();
    $('#simGo').onclick = () => {
      const ids = $$('#simEsp input:checked').map(x => x.value); if (!ids.length) { toast('Elige al menos una especialidad'); return; }
      let pool = shuffle(allQ(ids));
      if ($('#simNew').checked) pool = pool.filter(q => !S.q[q.key]).concat(pool.filter(q => S.q[q.key]));
      const items = pool.slice(0, Math.min(N, pool.length));
      if (M === 'tutor') runTutor(items); else runExam(items, ids);
    };
    $('#exGo').onclick = () => {
      const d = $('#exD').value, n = +$('#exN').value, ok = +$('#exOk').value;
      if (!isDate(d) || !(n > 0) || $('#exOk').value === '' || ok < 0 || ok > n) { toast('Revisa la fecha y que las correctas no superen las preguntas'); return; }
      S.sims.push({ id: newId(), d, n, ok, pct: Math.round(ok * 100 / n), nota: Math.round(ok * 200 / n) / 10, tipo: 'ext', fuente: $('#exF').value.trim().slice(0, 60) || 'Simulacro externo' });
      touch('sims'); toast('Simulacro registrado'); route(true);
    };
    const hist = $('#simHist');
    if (hist) hist.onclick = async e => {
      const b = e.target.closest('[data-del]'); if (!b) return;
      if (!(await ask('¿Borrar este simulacro del historial?', 'Borrar'))) return;
      const id = b.dataset.del, i = S.sims.findIndex(s => s.id === id); if (i < 0) return;
      S.sims.splice(i, 1); S.simsX[id] = Date.now(); touch('sims'); route(true);
    };
    const fig = $('#simFig'); if (fig) drawSims(fig, sims);
  }
  function runTutor(items) {
    crumb('<a href="#simulacro">Simulacro</a> › <b>Modo tutor</b>'); actions('');
    $('#view').innerHTML = `<div class="row" style="margin-bottom:12px"><h1 style="margin:0;font-size:26px">Modo tutor</h1><span class="tag acc">${items.length} preguntas</span><span class="spacer"></span><a class="btn sm" href="#simulacro">Salir</a></div><div id="tut"></div>`;
    runQuiz($('#tut'), items, { onEnd: () => '<a class="btn primary" href="#simulacro">Nuevo simulacro</a>' });
    window.scrollTo(0, 0);
  }
  function drawSims(fig, sims) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const draw = () => {
      const W = fig.clientWidth, H = fig.clientHeight; if (!W) return;
      const m = { l: 30, r: 12, t: 12, b: 24 }, w = W - m.l - m.r, h = H - m.t - m.b;
      const x = i => m.l + (sims.length === 1 ? w / 2 : i * w / (sims.length - 1)), y = v => m.t + h - v / 20 * h;
      let s = `<svg xmlns="${svgNS}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Notas de simulacros">`;
      [0, 5, 10, 15, 20].forEach(v => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--faint)">${v}</text>`; });
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(13)}" y2="${y(13)}" stroke="var(--bad)" stroke-dasharray="5 4"/><text x="${W - m.r}" y="${y(13) - 5}" text-anchor="end" font-size="11" fill="var(--bad)">mínimo 13</text>`;
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(S.set.meta)}" y2="${y(S.set.meta)}" stroke="var(--ok)" stroke-dasharray="5 4"/><text x="${m.l + 4}" y="${y(S.set.meta) - 5}" font-size="11" fill="var(--ok)">meta ${S.set.meta}</text>`;
      s += `<polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="${sims.map((p, i) => x(i) + ',' + y(p.nota)).join(' ')}"/>`;
      sims.forEach((p, i) => { s += `<circle cx="${x(i)}" cy="${y(p.nota)}" r="4.5" fill="var(--accent)"><title>${fmtD(p.d)}: ${p.nota.toFixed(1)}</title></circle>`; });
      if (W > 520) sims.forEach((p, i) => { if (sims.length <= 12 || i % 2 === 0) s += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="var(--faint)">${fmtC(p.d)}</text>`; });
      fig.innerHTML = s + '</svg>';
    };
    draw();
    if (window.ResizeObserver) { const ro = new ResizeObserver(draw); ro.observe(fig); onLeave(() => ro.disconnect()); }
  }
  // Simulacro con reloj: mapa de preguntas, marcar dudosas, tachar alternativas y revisión antes de terminar
  function runExam(items, ids) {
    const n = items.length, perms = items.map(() => shuffle([0, 1, 2, 3, 4])), ans = Array(n).fill(null), flag = Array(n).fill(false), tach = items.map(() => new Set());
    let cur = 0, ended = false, filtro = 'todas';
    const t0 = Date.now(), dur = n * 72, tok = claimKeys(null);
    const EX = EXAMEN = { ended: false };
    SESION.add(tok); onLeave(() => { SESION.delete(tok); if (EXAMEN === EX) EXAMEN = null; });
    document.body.classList.add('exam-mode'); onLeave(() => document.body.classList.remove('exam-mode', 'map-open'));
    const bu = e => { if (!ended) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', bu); onLeave(() => window.removeEventListener('beforeunload', bu));
    crumb('<b>Simulacro en curso</b>'); actions('');
    const v = $('#view');
    v.innerHTML = `<div class="exam-top"><span class="qn" id="qn"></span><span class="spacer"></span><span class="clock" id="clk"></span><button class="btn sm" id="flagB" aria-label="Marcar esta pregunta">${ic('flag', 'sm')} <span>Marcar</span></button><button class="btn sm primary" id="finB">Terminar</button><div class="tbar"><i id="tbar"></i></div></div>
      <div class="exam"><div><div id="exQ"></div><div class="row exam-nav"><button class="btn" id="prevB">${ic('left', 'sm')} Anterior</button><span class="spacer"></span><button class="btn primary" id="nextB">Siguiente ${ic('right', 'sm')}</button></div></div>
      <aside class="card pad exam-side" id="exSide" aria-label="Mapa del examen"><div class="row"><h3>Mapa del examen</h3><span class="spacer"></span><button class="iconbtn only-m" id="mapX" aria-label="Cerrar mapa">${ic('x')}</button></div><div class="muted" style="font-size:13px;margin-top:4px" id="ansN"></div><div class="legend"><span><i class="a"></i>Respondida</span><span><i></i>Sin responder</span><span><i class="f"></i>Marcada</span></div><div class="seg2" id="flt"><button data-f="todas" class="on">Todas</button><button data-f="sin">Pendientes</button><button data-f="marc">Marcadas</button></div><div class="qgrid" id="grid"></div></aside></div>
      <div class="exam-foot"><button class="btn" id="prevF">${ic('left', 'sm')} Anterior</button><button class="btn" id="mapF" aria-label="Mapa del examen">${ic('grid')}</button><button class="btn primary" id="nextF">Siguiente ${ic('right', 'sm')}</button></div><div class="mscrim" id="mScrim"></div>`;
    const tick = () => {
      const left = Math.max(0, dur - Math.floor((Date.now() - t0) / 1000));
      const c = $('#clk'); if (!c) return;
      const h = Math.floor(left / 3600), m = Math.floor(left / 60) % 60;
      c.innerHTML = ic('clock', 'sm') + (h ? h + ':' + pad(m) : m) + ':' + pad(left % 60); c.classList.toggle('low', left < 300);
      const b = $('#tbar'); if (b) { b.style.width = (left * 100 / dur).toFixed(2) + '%'; b.classList.toggle('low', left < 300); }
      if (left === 0 && !ended) finish(true);
    };
    const iv = setInterval(tick, 1000); onLeave(() => clearInterval(iv));
    const paintGrid = () => {
      $('#grid').innerHTML = items.map((_, i) => { const hide = (filtro === 'sin' && ans[i] !== null) || (filtro === 'marc' && !flag[i]); return `<button data-i="${i}" class="${ans[i] !== null ? 'a' : ''}${flag[i] ? ' f' : ''}${i === cur ? ' c' : ''}${hide ? ' hide' : ''}" aria-label="Pregunta ${i + 1}${ans[i] !== null ? ', respondida' : ''}${flag[i] ? ', marcada' : ''}">${i + 1}</button>`; }).join('');
      $('#ansN').textContent = ans.filter(x => x !== null).length + ' de ' + n + ' respondidas · ' + flag.filter(Boolean).length + ' marcadas';
    };
    const paint = () => {
      const q = items[cur], p = perms[cur];
      $('#exQ').innerHTML = `<div class="card pad"><div class="qcase">${q.c}</div>${cur === 0 ? `<div class="tip">${ic('strike', 'sm')}<span>Toca este ícono para tachar una alternativa que descartas<span class="kb"> · teclas A–E para responder, ← → para moverte, M para marcar</span>.</span></div>` : ''}<div class="opts">${p.map((o, k) => optW(k, q.o[o], ans[cur] === k ? ' sel' : '')).join('')}</div></div>`;
      tach[cur].forEach(k => { const w = $(`.optw[data-w="${k}"]`, v); if (w) w.classList.add('x'); });
      $('#qn').textContent = 'Pregunta ' + (cur + 1) + ' de ' + n;
      $('#flagB').classList.toggle('flagon', flag[cur]); $('#flagB span').textContent = flag[cur] ? 'Marcada' : 'Marcar';
      ['#prevB', '#prevF'].forEach(s => { $(s).disabled = cur === 0; });
      ['#nextB', '#nextF'].forEach(s => { $(s).disabled = cur === n - 1; });
      paintGrid();
    };
    const goTo = i => { cur = Math.max(0, Math.min(n - 1, i)); document.body.classList.remove('map-open'); paint(); window.scrollTo(0, 0); };
    const elegir = k => { ans[cur] = k; tach[cur].delete(k); paint(); };
    const tachar = k => { if (tach[cur].has(k)) tach[cur].delete(k); else { tach[cur].add(k); if (ans[cur] === k) ans[cur] = null; } paint(); };
    const exClick = v.onclick = e => {
      if (ended) return;
      const s = e.target.closest('[data-stk]'); if (s) { tachar(+s.dataset.stk); return; }
      const o = e.target.closest('.opt'); if (o) { elegir(+o.dataset.k); return; }
      const g = e.target.closest('[data-i]'); if (g) { goTo(+g.dataset.i); return; }
      const f = e.target.closest('[data-f]'); if (f) { filtro = f.dataset.f; $$('#flt button').forEach(x => x.classList.toggle('on', x === f)); paintGrid(); return; }
      if (e.target.closest('#prevB,#prevF')) goTo(cur - 1);
      else if (e.target.closest('#nextB,#nextF')) goTo(cur + 1);
      else if (e.target.closest('#flagB')) { flag[cur] = !flag[cur]; paint(); }
      else if (e.target.closest('#mapF')) document.body.classList.add('map-open');
      else if (e.target.closest('#mapX,#mScrim')) document.body.classList.remove('map-open');
      else if (e.target.closest('#finB')) revisar();
    };
    onLeave(() => { if (v.onclick === exClick) v.onclick = null; });
    const key = ev => {
      if (ended || KEYS !== tok || /INPUT|TEXTAREA/.test(ev.target.tagName) || $('.modal')) return;
      let idx = L5.indexOf(ev.key.toUpperCase()); if (idx < 0 && /^[1-5]$/.test(ev.key)) idx = +ev.key - 1;
      if (idx >= 0) { ev.preventDefault(); if (ev.shiftKey) tachar(idx); else elegir(idx); }
      else if (ev.key === 'ArrowRight' && cur < n - 1) goTo(cur + 1);
      else if (ev.key === 'ArrowLeft' && cur > 0) goTo(cur - 1);
      else if (ev.key.toLowerCase() === 'm') { flag[cur] = !flag[cur]; paint(); }
    };
    document.addEventListener('keydown', key); onLeave(() => document.removeEventListener('keydown', key));
    function revisar() {
      if ($('.modal')) return;
      document.body.classList.remove('map-open');
      const nr = ans.filter(x => x !== null).length, sin = n - nr, nf = flag.filter(Boolean).length;
      const m = document.createElement('div'); m.className = 'modal rev';
      m.innerHTML = `<div class="card" role="dialog" aria-modal="true" aria-label="Revisión antes de terminar"><h2 style="margin:0 0 2px;font-size:21px">Antes de terminar</h2><div class="muted" style="font-size:14px">Toca un número para volver a esa pregunta.</div>
        <div class="nums"><div><b>${nr}</b><span>respondidas</span></div><div><b style="color:${sin ? 'var(--bad)' : 'var(--ok)'}">${sin}</b><span>sin responder</span></div><div><b style="color:var(--gold)">${nf}</b><span>marcadas</span></div></div>
        <div class="qgrid">${items.map((_, i) => `<button data-j="${i}" class="${ans[i] !== null ? 'a' : ''}${flag[i] ? ' f' : ''}" aria-label="Ir a la pregunta ${i + 1}">${i + 1}</button>`).join('')}</div>
        <div class="acts"><button class="btn" data-a="0">Volver al examen</button><button class="btn primary" data-a="1">Terminar y corregir</button></div></div>`;
      m.onclick = e => {
        const j = e.target.closest('[data-j]'); if (j) { m.remove(); goTo(+j.dataset.j); return; }
        const b = e.target.closest('[data-a]'); if (e.target === m || b) { m.remove(); if (b && b.dataset.a === '1' && !ended) finish(false); }
      };
      document.body.appendChild(m); $('[data-a="1"]', m).focus();
    }
    function finish(timeout) {
      if (ended) return;
      ended = true; EX.ended = true; clearInterval(iv); SESION.delete(tok);
      window.removeEventListener('beforeunload', bu);
      document.body.classList.remove('exam-mode', 'map-open');
      $$('.modal').forEach(m => m.remove());
      let ok = 0; const byT = {}, byE = {};
      const res = items.map((q, i) => {
        const good = ans[i] !== null && perms[i][ans[i]] === q.r; if (good) ok++; if (ans[i] !== null) record(q, good);
        const k = q.id + '-' + q.n; byT[k] = byT[k] || { q, n: 0, ok: 0 }; byT[k].n++; if (good) byT[k].ok++;
        byE[q.id] = byE[q.id] || { id: q.id, n: 0, ok: 0 }; byE[q.id].n++; if (good) byE[q.id].ok++;
        return { q, i, st: ans[i] === null ? 'sin' : good ? 'ok' : 'mal', f: flag[i] };
      });
      const nota = Math.round(ok * 200 / n) / 10, secs = Math.round((Date.now() - t0) / 1000);
      S.sims.push({ id: newId(), d: today(), n, ok, pct: Math.round(ok * 100 / n), nota, tipo: 'app', esp: ids, seg: secs, fuente: 'Simulacro en la app (' + n + ' preg.)' });
      touch('sims');
      const malas = res.filter(r => r.st === 'mal'), nSin = res.filter(r => r.st === 'sin').length, nf = flag.filter(Boolean).length;
      const temas = Object.values(byT).sort((a, b) => a.ok / a.n - b.ok / b.n), esps = Object.values(byE).sort((a, b) => a.ok / a.n - b.ok / b.n);
      const col = nota >= S.set.meta ? 'var(--ok)' : nota >= 13 ? 'var(--gold)' : 'var(--bad)';
      v.onclick = null; crumb('<a href="#simulacro">Simulacro</a> › <b>Resultado</b>');
      v.innerHTML = `<div class="card pad"><div class="res-h">${ring(ok / n, Math.round(ok * 100 / n) + '%', 96)}<div><div class="faint" style="font-weight:650">${timeout ? 'Se acabó el tiempo' : 'Resultado del simulacro'}</div><div class="big" style="color:${col}">${nota.toFixed(1)}<span class="faint" style="font-size:18px;font-weight:650"> / 20</span></div><div class="muted">${ok} de ${n} correctas · ${Math.floor(secs / 60)} min ${secs % 60} s (${Math.round(secs / n)} s por pregunta)</div><div class="muted" style="font-size:14px;margin-top:2px">${nota >= S.set.meta ? '¡Por encima de tu meta!' : nota >= 13 ? 'Aprobado: sigue subiendo hacia tu meta de ' + S.set.meta + '.' : 'Por debajo de 13: revisa los temas más débiles de abajo.'}</div></div><span class="spacer"></span><div class="row">${malas.length ? `<button class="btn" id="prMal">Practicar las ${malas.length} incorrectas</button>` : ''}<a class="btn primary" href="#simulacro">Nuevo simulacro</a></div></div>
        <div class="chipsum"><span class="tag ok">✓ ${pl(ok, 'correcta')}</span><span class="tag alta">✗ ${pl(malas.length, 'incorrecta')}</span><span class="tag">${nSin} sin responder</span><span class="tag media">⚑ ${pl(nf, 'marcada')}</span></div></div>
        <div id="exPract" style="margin-top:14px"></div>
        ${esps.length > 1 ? `<h2 class="sec">Rendimiento por especialidad</h2><div class="card pad">${esps.map(x => hbar(`<a href="#esp-${x.id}">${esc(ESP[x.id].nombre)}</a>`, x.ok * 100 / x.n, x.ok + '/' + x.n)).join('')}</div>` : ''}
        <h2 class="sec">Rendimiento por tema</h2><div class="card pad">${temas.map(x => hbar(`<a href="#tema-${x.q.id}-${x.q.n}">${esc(ESP[x.q.id].temas[x.q.n - 1].t)}</a>`, x.ok * 100 / x.n, x.ok + '/' + x.n)).join('')}</div>
        <h2 class="sec">Revisión de respuestas</h2><div style="overflow-x:auto;margin-bottom:12px"><div class="seg2" id="rvF"><button data-r="todas" class="on">Todas (${n})</button><button data-r="mal">Incorrectas (${malas.length})</button><button data-r="marc">Marcadas (${nf})</button><button data-r="sin">Sin responder (${nSin})</button></div></div><div id="rvL"></div>`;
      const rv = f => {
        $('#rvL').innerHTML = res.filter(r => f === 'todas' || (f === 'marc' ? r.f : r.st === f)).map(r => {
          const q = r.q, p = perms[r.i], ck = p.indexOf(q.r);
          return `<details class="card pad" style="margin-bottom:8px"><summary style="cursor:pointer;display:flex;gap:10px;align-items:center"><span class="tag ${r.st === 'ok' ? 'ok' : r.st === 'mal' ? 'alta' : ''}">${r.st === 'ok' ? '✓' : r.st === 'mal' ? '✗' : 'Sin responder'}</span>${r.f ? '<span class="tag media">⚑</span>' : ''}<b>${r.i + 1}.</b><span class="muted" style="font-size:14px">${esc(plain(q.c).slice(0, 110))}…</span></summary><div class="qcase" style="margin-top:12px">${q.c}</div><div class="opts done">${p.map((o, k) => `<div class="opt ${k === ck ? 'ok' : k === ans[r.i] ? 'bad' : 'dim'}"><span class="L">${L5[k]}</span><span class="ot">${q.o[o]}</span>${OM(k, ck, ans[r.i])}</div>`).join('')}</div><div class="exp ${r.st === 'ok' ? 'ok' : 'bad'}"><b>Explicación</b>${q.e}</div></details>`;
        }).join('') || '<div class="card empty">No hay preguntas en este filtro.</div>';
      };
      rv('todas');
      $('#rvF').onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; $$('#rvF button').forEach(x => x.classList.toggle('on', x === b)); rv(b.dataset.r); };
      const pm = $('#prMal'); if (pm) pm.onclick = () => { runQuiz($('#exPract'), shuffle(malas.map(r => r.q))); $('#exPract').scrollIntoView({ block: 'start', behavior: 'smooth' }); };
      updateBadges(); window.scrollTo(0, 0);
    }
    paint(); tick();
  }
  const hbar = (label, pct, val) => `<div class="hrow"><div>${label}</div><div class="hb"><i class="${pct < 60 ? 'bad' : pct < 80 ? 'mid' : 'okk'}" style="width:${Math.max(2, pct).toFixed(0)}%"></i></div><div class="hv">${val}</div></div>`;

  // ---------- CRONOGRAMA ----------
  function viewCrono() {
    setNav('cronograma'); crumb('<b>Cronograma</b>');
    const t = today();
    $('#view').innerHTML = `<h1 style="margin:0 0 4px">Cronograma hasta el examen</h1><p class="muted" style="margin:0 0 14px">El mismo plan de tu organizador en Excel. Las fechas se calculan desde Ajustes (inicio de cada fase y fecha del examen). La fila resaltada es la de hoy.</p>
      <div class="grid g4 keep" style="margin-bottom:14px">${FASES.map(f => `<div class="card pad"><div class="faint" style="font-size:12.5px;font-weight:650">Fase ${f.r}</div><div style="font-weight:750;color:var(--navy)">${esc(f.nombre)}</div><div class="muted" style="font-size:13px">${fmtD(f.ini)} – ${fmtD(f.fin)}</div></div>`).join('')}</div>
      <div class="card" style="overflow-x:auto"><table class="dt"><thead><tr><th>Bloque</th><th>Inicio</th><th>Fin</th><th class="r">Días</th><th>Avance</th></tr></thead><tbody>${PLAN.map(b => {
        const now = b.ini <= t && t <= b.fin, past = b.fin < t; let av = '';
        if (b.tipo === 'esp') { const e = ESP[b.id], k = temasEstudiados(b.id); av = `<span class="tag ${k === e.temas.length ? 'ok' : past && k < e.temas.length ? 'alta' : ''}">${k}/${e.temas.length} temas</span>`; }
        else av = past ? '<span class="tag ok">Pasado</span>' : now ? '<span class="tag media">En curso</span>' : '';
        const name = b.tipo === 'esp' ? `<a href="#esp-${b.id}" style="font-weight:650">${esc(b.nombre)}</a>${ESP[b.id].listo ? ' <span style="color:var(--gold)">★</span>' : ''}` : `<span style="font-weight:${b.tipo === 'examen' ? 800 : 550};color:${b.tipo === 'colchon' ? 'var(--faint)' : 'var(--navy)'}">${esc(b.nombre)}</span>`;
        return `<tr class="${now ? 'now' : ''}"><td>${name}</td><td>${fmtD(b.ini)}</td><td>${fmtD(b.fin)}</td><td class="r">${diffD(b.ini, b.fin) + 1}</td><td>${av}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }

  // ---------- PROGRESO ----------
  function viewProgreso() {
    setNav('progreso'); crumb('<b>Mi progreso</b>');
    const qs = allQ(), qst = qStats(qs), cs = allC(), dk = deck(cs);
    const days = []; for (let i = 13; i >= 0; i--) { const d = addD(today(), -i), v = S.log[d] || {}; days.push({ d, q: v.q || 0, f: v.f || 0, t: v.t || 0 }); }
    const mx = Math.max(1, ...days.map(x => x.q + x.f + x.t * 5));
    const byT = {}; qs.forEach(q => { const s = S.q[q.key]; if (!s) return; const k = q.id + '-' + q.n; byT[k] = byT[k] || { id: q.id, n: q.n, ok: 0, c: 0 }; byT[k].c++; if (s.last) byT[k].ok++; });
    const temas = Object.values(byT).map(x => Object.assign(x, { pct: x.ok * 100 / x.c })).sort((a, b) => a.pct - b.pct);
    const sims = S.sims.slice().sort((a, b) => a.d < b.d ? -1 : 1);
    $('#view').innerHTML = `<section class="band"><div class="hk">Estadísticas</div><h1>Mi progreso</h1><div class="fases" style="margin-top:14px">${FASES.map(faseCard).join('')}</div></section>
      <div class="grid g4 keep" style="margin-top:14px">
        <div class="card pad stat"><div class="l">Temas estudiados</div><div class="v">${temasEstudiados()}<span class="faint" style="font-size:15px"> / ${totalTemas()}</span></div></div>
        <div class="card pad stat"><div class="l">Acierto en casos</div><div class="v">${qst.done ? qst.pct + '%' : '—'}<span class="faint" style="font-size:15px"> · ${qst.done}/${qs.length}</span></div></div>
        <div class="card pad stat"><div class="l">Flashcards dominadas</div><div class="v">${dk.apr}<span class="faint" style="font-size:15px"> / ${cs.length}</span></div></div>
        <div class="card pad stat"><div class="l">Simulacros · mejor nota</div><div class="v">${sims.length}<span class="faint" style="font-size:15px"> · ${sims.length ? Math.max(...sims.map(s => s.nota)).toFixed(1) : '—'}</span></div></div></div>
      <div class="grid g2" style="margin-top:14px">
        <div class="card pad"><div style="font-weight:700">Actividad de los últimos 14 días</div><div class="act14">${days.map(x => `<div class="col" title="${fmtD(x.d)}: ${x.q} preguntas, ${x.f} flashcards, ${x.t} temas"><div class="stk" style="height:${((x.q + x.f + x.t * 5) * 100 / mx).toFixed(0)}%"></div><span>${+x.d.slice(8)}</span></div>`).join('')}</div><div class="muted" style="font-size:13px;margin-top:8px">Racha actual: <b>${streak()} ${streak() === 1 ? 'día' : 'días'}</b></div></div>
        <div class="card pad"><div style="font-weight:700;margin-bottom:6px">Avance por especialidad</div>${CAT.esp.filter(e => temasEstudiados(e.id) || CONT[e.id]).map(e => hbar(`<a href="#esp-${e.id}">${esc(e.nombre)}</a>`, temasEstudiados(e.id) * 100 / e.temas.length, temasEstudiados(e.id) + '/' + e.temas.length)).join('') || '<div class="muted">Marca temas como estudiados para ver tu avance.</div>'}</div></div>
      <h2 class="sec">Rendimiento por tema <span class="faint" style="font-size:14px;font-family:var(--font)">de menor a mayor</span></h2><div class="card pad">${temas.length ? temas.map((x, k) => hbar(`<a href="#tema-${x.id}-${x.n}">${esc(ESP[x.id].temas[x.n - 1].t)}</a>${k < 3 && x.pct < 70 ? ' <span class="tag alta">Reforzar</span>' : ''}`, x.pct, x.ok + '/' + x.c)).join('') : '<div class="muted">Aún no respondes casos.</div>'}</div>
      <h2 class="sec">Simulacros</h2><div class="card pad">${sims.length ? '<div class="fig" id="pFig"></div>' : '<div class="muted">Sin simulacros todavía.</div>'}</div>`;
    const f = $('#pFig'); if (f) drawSims(f, sims);
  }

  // ---------- MARCADORES ----------
  function viewMarc() {
    setNav('marcadores'); crumb('<b>Marcadores y notas</b>');
    const ts = Object.keys(S.fav.t).filter(k => favOn(S.fav.t[k])).map(k => k.split('-')).filter(([id, n]) => ESP[id] && ESP[id].temas[+n - 1]);
    const qs = allQ().filter(q => favOn(S.fav.q[q.key]));
    const ns = Object.keys(S.notas).filter(k => (S.notas[k] || '').trim()).map(k => [k, ...k.split('-')]).filter(([, id, n]) => ESP[id] && ESP[id].temas[+n - 1]);
    $('#view').innerHTML = `<h1 style="margin:0 0 14px">Marcadores y notas</h1>
      <h2 class="sec">Temas guardados</h2>${ts.length ? `<div class="card tl">${ts.map(([id, n]) => `<div class="ti" style="grid-template-columns:34px minmax(0,1fr)"><div class="n">${n}</div><div><a class="tt" href="#tema-${id}-${n}">${esc(ESP[id].temas[n - 1].t)}</a><div class="tk">${esc(ESP[id].nombre)}</div></div></div>`).join('')}</div>` : '<div class="card empty">Usa «☆ Guardar» en un tema para tenerlo aquí.</div>'}
      <h2 class="sec">Preguntas guardadas</h2><div id="mQ">${qs.length ? `<div class="card pad row"><div style="flex:1" class="muted">${qs.length} preguntas guardadas.</div><button class="btn primary" id="mQgo">Resolverlas</button></div>` : '<div class="card empty">Durante un caso toca «☆ Guardar» para tenerlo aquí.</div>'}</div>
      <h2 class="sec">Mis notas</h2>${ns.length ? ns.map(([k, id, n]) => `<div class="card pad" style="margin-bottom:10px"><a href="#tema-${id}-${n}" style="font-weight:700">${esc(ESP[id].nombre)} · ${n}. ${esc(ESP[id].temas[n - 1].t)}</a><div style="white-space:pre-wrap;margin-top:6px">${esc(S.notas[k].slice(0, 800))}</div></div>`).join('') : '<div class="card empty">Aún no tienes notas. Cada tema tiene un espacio «Mis notas» al final de la teoría.</div>'}`;
    const g = $('#mQgo'); if (g) g.onclick = () => runQuiz($('#mQ'), shuffle(qs));
  }

  // ---------- GLOSARIO ----------
  function viewGlosario() {
    setNav('glosario'); crumb('<b>Glosario de siglas</b>');
    const G = CAT.glosario || [];
    $('#view').innerHTML = `<h1 style="margin:0 0 4px">Glosario de siglas</h1><p class="muted" style="margin:0 0 14px">En las fichas cada sigla aparece con su significado la primera vez; aquí las tienes todas juntas.</p><div class="card pad"><input id="gF" type="search" placeholder="Buscar sigla o palabra" autocomplete="off" style="width:100%;padding:10px 12px;border:1px solid var(--border);border-radius:9px;background:var(--surface2);font-size:16px;margin-bottom:12px"><div style="overflow-x:auto"><table class="dt"><thead><tr><th>Sigla</th><th>Significado</th></tr></thead><tbody id="gB"></tbody></table></div></div>`;
    const paint = v => { const q = norm(v); const L = G.filter(([a, b]) => !q || norm(a).includes(q) || norm(b).includes(q)); $('#gB').innerHTML = L.map(([a, b]) => `<tr><td style="white-space:nowrap;font-weight:700">${esc(a)}</td><td>${esc(b)}</td></tr>`).join('') || '<tr><td colspan="2">Sin resultados</td></tr>'; };
    paint(''); $('#gF').oninput = e => paint(e.target.value);
  }

  // ---------- BUSCAR ----------
  let lastQuery = '';
  function viewBuscar() {
    setNav(''); crumb('<b>Buscar</b>');
    $('#view').innerHTML = `<h1 style="margin:0 0 12px">Buscar</h1><input id="bq" type="search" value="${esc(lastQuery)}" placeholder="Ej. Kussmaul, troponina, Jones, warfarina" autocomplete="off" style="width:100%;padding:12px 14px;border:1px solid var(--border);border-radius:10px;font-size:16px;background:var(--surface)"><div id="br" style="margin-top:14px"></div>`;
    const run = v => {
      lastQuery = v; const q = norm(v).trim(); const out = [];
      if (q.length >= 2) {
        CAT.esp.forEach(e => e.temas.forEach(t => {
          const c = CONT[e.id] && CONT[e.id].map[t.n];
          const hitT = norm(t.t).includes(q) || norm(t.k).includes(q);
          let snip = '';
          if (c) { const txt = plain(c.html.replace(/<\/(p|li|td|h3|div)>/g, ' · ')); const i = norm(txt).indexOf(q); if (i >= 0) snip = (i > 60 ? '…' : '') + txt.slice(Math.max(0, i - 60), i + 140) + '…'; }
          if (hitT || snip) out.push({ e, t, c: !!c, snip: snip || t.k });
        }));
      }
      $('#br').innerHTML = q.length < 2 ? '<div class="muted">Escribe al menos 2 letras.</div>' : out.length ? `<div class="muted" style="margin-bottom:8px">${out.length} resultados</div><div class="card tl">${out.slice(0, 80).map(r => `<div class="ti" style="grid-template-columns:minmax(0,1fr)"><div>${r.c ? `<a class="tt" href="#tema-${r.e.id}-${r.t.n}">${esc(r.t.t)}</a>` : `<a class="tt" href="#esp-${r.e.id}">${esc(r.t.t)}</a>`}<div class="tk">${esc(r.e.nombre)} · ${esc(r.snip)}</div></div></div>`).join('')}</div>` : '<div class="card empty">Sin resultados.</div>';
    };
    run(lastQuery); $('#bq').oninput = e => run(e.target.value); $('#bq').focus();
  }

  // ---------- AJUSTES ----------
  function viewAjustes() {
    setNav('ajustes'); crumb('<b>Ajustes y respaldo</b>');
    const st = S.set;
    const fechas = [['examen', 'Fecha estimada del examen'], ['f0', 'Inicio Fase 0 · Diagnóstico'], ['f1', 'Inicio Fase I · Codificación'], ['f2', 'Inicio Fase II · Consolidación'], ['f3', 'Inicio Fase III · Recuperación'], ['f4', 'Inicio Fase IV · Fijas']];
    $('#view').innerHTML = `<h1 style="margin:0 0 14px">Ajustes y respaldo</h1>
      <div class="grid g2">
        <div class="card pad"><div style="font-weight:700;margin-bottom:10px">Apariencia</div>
          <div class="field" style="margin-bottom:12px">Tema<div class="seg2" id="thm">${[['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([k, l]) => `<button data-t="${k}" class="${st.theme === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
          <div class="field">Tamaño de letra de las fichas<div class="seg2" id="fnt">${[15, 16, 17, 18, 20].map(k => `<button data-f="${k}" class="${st.font === k ? 'on' : ''}">${k}</button>`).join('')}</div></div></div>
        <div class="card pad"><div style="font-weight:700;margin-bottom:10px">Estudio</div>
          <label class="field" style="margin-bottom:10px">Flashcards nuevas por día<input type="number" id="nuevas" min="0" max="200" value="${st.nuevas}" inputmode="numeric"></label>
          <label class="field">Mi meta de nota (vigesimal)<input type="number" id="meta" min="13" max="20" step="0.5" value="${st.meta}" inputmode="decimal"></label></div></div>
      <h2 class="sec">Fechas del plan</h2><div class="card pad"><div class="muted" style="font-size:13.5px;margin-bottom:12px">Actualiza la fecha del examen cuando EsSalud publique las bases (≈ septiembre de 2027). El cronograma de la Fase I se calcula con los días de cada especialidad desde el inicio de la Fase I.</div><div class="grid g3" style="gap:10px">${fechas.map(([k, l]) => `<label class="field">${l}<input type="date" data-k="${k}" value="${st[k]}"></label>`).join('')}</div></div>
      ${EN_CLAUDE() ? '' : `<h2 class="sec">Instalar la app</h2><div class="card pad" id="instCard"></div>`}
      <h2 class="sec">${EN_CLAUDE() ? 'Sincronización' : 'Tu progreso entre dispositivos'}</h2><div class="card pad"><div id="syncInfo" class="muted"></div></div>
      <h2 class="sec">Respaldo</h2><div class="card pad">
        ${EN_CLAUDE() ? '' : `<div class="muted" style="margin-bottom:10px">Guarda o envía un archivo con todo tu progreso. En el otro dispositivo, tócalo en «Cargar respaldo»: se combina con lo que ya tengas, sin borrar nada.</div>
        <div class="row" style="margin-bottom:14px"><button class="btn primary" id="bkD">⬇ Descargar respaldo</button>${puedeCompartir() ? '<button class="btn" id="bkS">↗ Enviar respaldo</button>' : ''}<span class="spacer"></span><button class="btn" id="bkL">⬆ Cargar respaldo</button><input type="file" id="bkF" accept=".json,application/json" hidden></div>`}
        <details${EN_CLAUDE() ? ' open' : ''}><summary class="muted" style="cursor:pointer;margin-bottom:10px">${EN_CLAUDE() ? 'Copiar o pegar el respaldo como texto' : 'Otra forma: copiar o pegar el respaldo como texto'}</summary>
        <div class="muted" style="margin-bottom:10px">Copia este texto y guárdalo en una nota o envíatelo por chat. Para recuperarlo, pégalo abajo y toca «Combinar».</div><div class="row" style="margin-bottom:10px"><button class="btn" id="bkC">⧉ Copiar respaldo</button><span class="spacer"></span><button class="btn" id="bkI">⇧ Combinar respaldo pegado</button></div><textarea id="bkT" placeholder="Pega aquí un respaldo"></textarea></details>
        <div class="row" style="margin-top:14px"><span class="spacer"></span><button class="btn" id="rst" style="color:var(--bad)">Borrar todo mi progreso</button></div></div>`;
    $('#syncInfo').textContent = SYNC.ready ? 'Tu progreso se guarda en tu cuenta y se sincroniza entre tu laptop y tu celular cuando abres la app con la misma cuenta de Claude.'
      : EN_CLAUDE() ? 'En esta vista el progreso se guarda en este navegador. Al abrir la app desde claude.ai con tu cuenta, se sincroniza entre dispositivos.'
      : 'La app guarda tu progreso en este dispositivo y funciona sin internet. Para pasarlo entre tu celular y tu laptop: aquí toca «Descargar respaldo» o «Enviar respaldo», y en el otro dispositivo «Cargar respaldo». Hazlo al cambiar de equipo o una vez por semana como copia de seguridad.';
    pintarInstalar();
    if ($('#bkD')) {
      $('#bkD').onclick = descargarResp;
      if ($('#bkS')) $('#bkS').onclick = compartirResp;
      $('#bkL').onclick = () => $('#bkF').click();
      $('#bkF').onchange = e => { const f = e.target.files && e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => importarResp(String(r.result)); r.readAsText(f); e.target.value = ''; };
    }
    $('#thm').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; st.theme = b.dataset.t; touch('set'); applyTheme(); viewAjustes(); };
    $('#fnt').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; st.font = +b.dataset.f; touch('set'); applyTheme(); viewAjustes(); };
    $('#nuevas').onchange = e => { const v = Math.max(0, Math.min(200, Math.round(+e.target.value || 0))); st.nuevas = v; touch('set'); toast('Guardado'); updateBadges(); };
    $('#meta').onchange = e => { const v = Math.max(13, Math.min(20, +e.target.value || 15)); st.meta = v; touch('set'); toast('Guardado'); };
    $$('input[type=date][data-k]').forEach(i => i.onchange = () => { if (!isDate(i.value)) return; st[i.dataset.k] = i.value; touch('set'); buildPlan(); toast('Fechas actualizadas'); updateBadges(); });
    $('#bkC').onclick = () => {
      const txt = respaldoTxt();
      const ta = $('#bkT'); ta.value = txt; ta.focus(); ta.select();
      const done = () => toast('Respaldo copiado'), fail = () => toast('Selecciona el texto y cópialo a mano');
      try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, fail); else fail(); } catch (e) { fail(); }
    };
    $('#bkI').onclick = () => importarResp($('#bkT').value);
    $('#rst').onclick = async () => { if (!(await ask('Se borrarán temas estudiados, flashcards, preguntas, simulacros y notas. ¿Continuar?', 'Borrar todo'))) return; const keep = S.set; S = defaults(); S.set = keep; S.ep = Date.now(); touch(...PARTS); toast('Progreso borrado'); route(); };
  }

  // ---------- respaldo por archivo ----------
  const respaldoTxt = () => JSON.stringify({ app: 'essalud-estudio', v: 1, fecha: new Date().toISOString(), datos: S });
  const nombreResp = () => 'essalud-respaldo-' + today() + '.json';
  function descargarResp() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([respaldoTxt()], { type: 'application/json' })); a.download = nombreResp();
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); toast('Respaldo descargado');
  }
  function puedeCompartir() { try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'r.json', { type: 'application/json' })] })); } catch (e) { return false; } }
  async function compartirResp() {
    try { await navigator.share({ files: [new File([respaldoTxt()], nombreResp(), { type: 'application/json' })], title: 'Respaldo de EsSalud Estudio' }); }
    catch (e) { if (!e || e.name !== 'AbortError') descargarResp(); }
  }
  async function importarResp(txt) {
    let d; try { const o = JSON.parse(txt); d = o.datos || o; if (!d || !d.set || !d.tema) throw 0; } catch (e) { toast('Ese archivo o texto no es un respaldo válido'); return; }
    if (!(await ask('¿Combinar este respaldo con tu progreso actual? No se borra nada: de cada tema, pregunta y tarjeta se queda lo más reciente.', 'Combinar'))) return;
    combinar(d); applyTheme(); buildPlan(); toast('Respaldo combinado'); route();
  }

  // ---------- app instalable (fuera de Claude) ----------
  function pintarInstalar() {
    const b = $('#instBtn'); if (b) { b.hidden = !INSTALL_EVT || INSTALADA(); b.onclick = instalar; }
    const c = $('#instCard'); if (!c) return;
    c.innerHTML = INSTALADA() ? '<b style="color:var(--ok)">✓ Estás usando la app instalada.</b> <span class="muted">Funciona sin internet y tu progreso se guarda en este dispositivo.</span>'
      : `${INSTALL_EVT ? '<button class="btn primary" id="instGo" style="margin-bottom:12px">⬇ Instalar EsSalud Estudio</button>' : ''}<div class="muted" style="margin-bottom:6px">Instálala en cada dispositivo para tener su ícono y usarla sin internet:</div>
        <ul style="margin:0;padding-left:20px;line-height:1.6"><li><b>Celular Android (Chrome):</b> menú ⋮ → «Instalar aplicación» o «Agregar a la pantalla principal».</li><li><b>iPhone (Safari):</b> botón Compartir (cuadrado con flecha) → «Agregar a pantalla de inicio».</li><li><b>Laptop (Chrome o Edge):</b> ícono de instalar al final de la barra de direcciones, o menú → «Instalar EsSalud Estudio».</li></ul>`;
    const g = $('#instGo'); if (g) g.onclick = instalar;
  }
  function instalar() {
    if (!INSTALL_EVT) return;
    const ev = INSTALL_EVT; ev.prompt();
    (ev.userChoice || Promise.resolve()).then(() => { INSTALL_EVT = null; pintarInstalar(); }, () => { });
  }
  function initApp() {
    if (EN_CLAUDE()) return;
    window.addEventListener('appinstalled', () => { INSTALL_EVT = null; pintarInstalar(); toast('App instalada: ya puedes abrirla desde su ícono'); });
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').then(reg => {
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Hay una versión nueva: se aplicará la próxima vez que abras la app'); });
        });
      }).catch(() => { });
    }
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { }); } catch (e) { }
    pintarInstalar();
  }

  // ---------- arranque ----------
  async function init() {
    applyTheme();
    try { new MutationObserver(() => applyTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); } catch (e) { }
    $('#menuBtn').onclick = () => document.body.classList.toggle('side-open');
    $('#scrim').onclick = () => document.body.classList.remove('side-open');
    $('#sideClose').onclick = () => document.body.classList.remove('side-open');
    $('#tree').addEventListener('click', e => { if (e.target.closest('a')) document.body.classList.remove('side-open'); });
    $('#sideSearch').addEventListener('keydown', e => { if (e.key === 'Enter') { lastQuery = e.target.value; e.target.value = ''; if (location.hash === '#buscar') route(); else location.hash = 'buscar'; } });
    window.addEventListener('hashchange', route);
    document.addEventListener('click', e => { if (e.defaultPrevented) return; const a = e.target.closest('a[href^="#"]'); if (a && a.getAttribute('href') === location.hash) { e.preventDefault(); route(); } });
    try { await loadData(); }
    catch (e) { $('#view').innerHTML = '<div class="card pad">No se pudo cargar el material. Revisa tu conexión y vuelve a abrir la app.</div>'; return; }
    route();
    initSync();
    initApp();
    loadRest();
  }
  init();
})();
