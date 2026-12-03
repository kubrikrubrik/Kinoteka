// ════════════════════════════════════════════════════════════════════
//  Хранилище и синхронизация.
//  Локальная копия базы живёт на устройстве (IndexedDB) — приложение
//  открывается мгновенно и работает без сети. Каждое изменение сразу
//  записывается локально и в очередь отправки; очередь уходит в Supabase,
//  как только есть связь. Ничего не удаляется из очереди, пока сервер
//  не подтвердил запись. Изменения другого устройства приходят через
//  Supabase Realtime, а при его недоступности — опросом.
// ════════════════════════════════════════════════════════════════════
import { CONFIG } from './config.js';
import * as db from './db.js';
import * as tmdb from './tmdb.js';
import { catalog, features, imdbIdOf, imdbRating } from './catalog.js';
import { unionState, stateMembers, normalize, uuid, MEMBERS } from './util.js';

export const configured = !!(CONFIG.SUPABASE_URL && CONFIG.SUPABASE_KEY);

const TABLES = {
  titles: { pk: ['id'], cols: ['id', 'media_type', 'tmdb_id', 'imdb_id', 'title_ru', 'title_orig', 'year', 'release_date',
    'poster_path', 'poster_data', 'backdrop_path', 'genres', 'countries', 'original_language', 'runtime', 'seasons',
    'episodes', 'tv_status', 'imdb_rating', 'imdb_votes', 'directors', 'cast_top', 'keywords', 'overview', 'is_manual', 'extra'],
    defaults: { genres: [], countries: [], directors: [], cast_top: [], keywords: [], is_manual: false, extra: {} } },
  entries: { pk: ['title_id'], cols: ['title_id', 'in_watchlist', 'watchlist_added_at', 'suggested_by', 'comment', 'user_genres',
    'watch_state', 'watched_at', 'dismissed_at', 'dismissed_for'],
    defaults: { in_watchlist: false, watch_state: 'none' } },
  ratings: { pk: ['title_id', 'member'], cols: ['title_id', 'member', 'score', 'note', 'favorite', 'rated_at'],
    defaults: { favorite: false } },
  app_settings: { pk: ['key'], cols: ['key', 'value'], defaults: {} },
};
const ORDER = ['titles', 'entries', 'ratings', 'app_settings'];
const pkOf = (table, row) => TABLES[table].pk.map((k) => row[k]).join('|');
const nowIso = () => new Date().toISOString();

export const state = {
  booted: false,
  session: null,
  member: null,           // 'egor' | 'katya'
  authProblem: null,      // 'not-member' | 'expired' | null
  online: navigator.onLine,
  sync: { status: 'idle', lastSync: null, error: null, realtime: false },
  data: { titles: new Map(), entries: new Map(), ratings: new Map(), app_settings: new Map() },
  outbox: [],
  failed: [],
  version: 0,
};

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
let emitQueued = false;
function emit() {
  state.version++;
  if (emitQueued) return;
  emitQueued = true;
  queueMicrotask(() => { emitQueued = false; listeners.forEach((fn) => fn(state.version)); });
}

let sb = null;
export function client() {
  if (!sb && configured) {
    sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'cinema-auth', detectSessionInUrl: false },
      realtime: { params: { eventsPerSecond: 5 } },
    });
  }
  return sb;
}

// ── Локальное сохранение ──────────────────────────────────────────────
let cursors = {};
const saveTable = {};
for (const t of ORDER) {
  let timer = null;
  saveTable[t] = () => {
    clearTimeout(timer);
    timer = setTimeout(() => db.set('kv', `table:${t}`, [...state.data[t].values()]), 250);
  };
}
const saveQueue = () => {
  db.set('kv', 'outbox', state.outbox.map(({ key, table, row, rev }) => ({ key, table, row, rev })));
  db.set('kv', 'failed', state.failed);
};

async function loadLocal() {
  for (const t of ORDER) {
    const rows = (await db.get('kv', `table:${t}`)) || [];
    const map = new Map();
    for (const r of rows) map.set(pkOf(t, r), r);
    state.data[t] = map;
  }
  state.outbox = (await db.get('kv', 'outbox')) || [];
  state.failed = (await db.get('kv', 'failed')) || [];
  cursors = (await db.get('kv', 'cursors')) || {};
  state.sync.lastSync = (await db.get('kv', 'lastSync')) || null;
  applySettingsSideEffects();
}

function applySettingsSideEffects() {
  const t = state.data.app_settings.get('tmdb_token')?.value;
  if (typeof t === 'string' && t) tmdb.setToken(t);
}

// ── Запись: локально + очередь ────────────────────────────────────────
function put(table, row) {
  const full = { ...row, updated_at: nowIso(), updated_by: state.member || row.updated_by || null };
  const key = pkOf(table, full);
  state.data[table].set(key, full);
  saveTable[table]();
  const qk = `${table}:${key}`;
  const existing = state.outbox.find((o) => o.key === qk);
  if (existing) { existing.row = full; existing.rev = (existing.rev || 0) + 1; }
  else state.outbox.push({ key: qk, table, row: full, rev: 1 });
  saveQueue();
  emit();
  scheduleFlush(150);
  return full;
}

function normalizeRow(table, row) {
  const { cols, defaults } = TABLES[table];
  const out = {};
  for (const c of cols) {
    let v = row[c];
    if (v === undefined) v = defaults[c] !== undefined ? defaults[c] : null;
    out[c] = v;
  }
  return out;
}

// ── Отправка очереди ──────────────────────────────────────────────────
let flushing = false, flushTimer = null, retryDelay = 2000;
function scheduleFlush(ms = 0) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, ms);
}

function classify(res) {
  if (!res || !res.error) return 'ok';
  const st = res.status || 0;
  const msg = `${res.error.message || ''} ${res.error.details || ''}`;
  if (!st || /fetch|network|load failed|timed? ?out|abort/i.test(msg)) return 'network';
  if (st === 401 || /jwt/i.test(msg)) return 'auth';
  if (st >= 500 || st === 408 || st === 429) return 'retry';
  return 'reject';
}

const REJECT_TEXT = {
  23505: 'Такое произведение уже есть в кинотеке.',
  23514: 'Сервер не принял значение (проверка данных).',
  42501: 'Нет прав на запись: аккаунт не привязан к кинотеке.',
  23503: 'Связанная запись не найдена на сервере.',
};

export async function flush() {
  if (flushing || !configured || !state.session || !state.online || !state.member) return;
  if (!state.outbox.length) return;
  flushing = true;
  state.sync.status = 'syncing';
  emit();
  let pullAfter = false;
  try {
    while (state.outbox.length) {
      const table = ORDER.find((t) => state.outbox.some((o) => o.table === t));
      const ops = state.outbox.filter((o) => o.table === table).slice(0, 100);
      const sent = ops.map((o) => ({ op: o, rev: o.rev }));
      const onConflict = TABLES[table].pk.join(',');
      let res = await sb.from(table).upsert(ops.map((o) => normalizeRow(table, o.row)), { onConflict });
      let kind = classify(res);
      if (kind === 'auth') {
        const r = await sb.auth.refreshSession();
        if (r.error) { state.authProblem = 'expired'; throw new Error('auth'); }
        res = await sb.from(table).upsert(ops.map((o) => normalizeRow(table, o.row)), { onConflict });
        kind = classify(res);
      }
      if (kind === 'network' || kind === 'retry') throw new Error(res.error.message || 'network');
      if (kind === 'reject') {
        // Выясняем, какая именно запись не прошла, остальные сохраняем.
        for (const { op, rev } of sent) {
          const r1 = await sb.from(table).upsert([normalizeRow(table, op.row)], { onConflict });
          const k1 = classify(r1);
          if (k1 === 'network' || k1 === 'retry' || k1 === 'auth') throw new Error('network');
          if (k1 === 'reject') {
            state.failed.push({ ...op, error: REJECT_TEXT[r1.error.code] || r1.error.message, at: nowIso() });
            state.outbox = state.outbox.filter((o) => o !== op);
          } else if (op.rev === rev) state.outbox = state.outbox.filter((o) => o !== op);
        }
      } else {
        for (const { op, rev } of sent) if (op.rev === rev) state.outbox = state.outbox.filter((o) => o !== op);
      }
      pullAfter = true;
      saveQueue();
    }
    retryDelay = 2000;
    state.sync.status = 'idle';
    state.sync.error = null;
  } catch (e) {
    state.sync.status = state.online ? 'error' : 'offline';
    state.sync.error = state.online ? 'Не удалось отправить изменения, повторим автоматически.' : null;
    scheduleFlush(retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000);
  } finally {
    flushing = false;
    emit();
  }
  if (pullAfter) schedulePull(1200);
}

// ── Получение изменений ───────────────────────────────────────────────
let pullTimer = null, pulling = null;
function schedulePull(ms) { clearTimeout(pullTimer); pullTimer = setTimeout(() => pull(), ms); }

function pendingKey(table, row) { return state.outbox.some((o) => o.key === `${table}:${pkOf(table, row)}`); }

function mergeRemote(table, row) {
  if (!row || pendingKey(table, row)) return false;
  // Сервер — источник истины для всего, что не ждёт отправки с этого устройства.
  const key = pkOf(table, row);
  state.data[table].set(key, row);
  saveTable[table]();
  if (table === 'app_settings') applySettingsSideEffects();
  return true;
}

export function pull() {
  if (pulling) return pulling;
  if (!configured || !state.session || !state.online || !state.member) return Promise.resolve();
  pulling = (async () => {
    state.sync.status = 'syncing';
    emit();
    try {
      for (const table of ORDER) {
        let from = 0;
        const since = cursors[table] ? new Date(Date.parse(cursors[table]) - 120000).toISOString() : null;
        let maxSeen = cursors[table] || null;
        for (;;) {
          let q = sb.from(table).select('*').order('updated_at', { ascending: true }).range(from, from + 999);
          if (since) q = q.gt('updated_at', since);
          const res = await q;
          const kind = classify(res);
          if (kind === 'auth') {
            const r = await sb.auth.refreshSession();
            if (r.error) { state.authProblem = 'expired'; throw new Error('auth'); }
            continue;
          }
          if (kind !== 'ok') throw new Error(res.error.message);
          for (const row of res.data) {
            mergeRemote(table, row);
            if (!maxSeen || row.updated_at > maxSeen) maxSeen = row.updated_at;
          }
          if (res.data.length < 1000) break;
          from += 1000;
        }
        if (maxSeen) cursors[table] = maxSeen;
      }
      await db.set('kv', 'cursors', cursors);
      state.sync.lastSync = nowIso();
      await db.set('kv', 'lastSync', state.sync.lastSync);
      state.sync.status = 'idle';
      state.sync.error = null;
      maybeAutoBackup();
    } catch (e) {
      state.sync.status = state.online ? 'error' : 'offline';
      state.sync.error = state.online ? 'Не удалось получить изменения с сервера.' : null;
    } finally {
      pulling = null;
      emit();
    }
  })();
  return pulling;
}

// ── Realtime и опрос ──────────────────────────────────────────────────
let channel = null, pollTimer = null;
function startRealtime() {
  stopRealtime();
  try {
    channel = sb.channel('cinema-sync');
    for (const table of ORDER) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => {
        if (p.eventType === 'DELETE') {
          const key = pkOf(table, p.old || {});
          if (state.data[table].has(key) && !pendingKey(table, p.old)) { state.data[table].delete(key); saveTable[table](); emit(); }
          return;
        }
        if (mergeRemote(table, p.new)) {
          if (p.new.updated_at > (cursors[table] || '')) cursors[table] = p.new.updated_at;
          emit();
        }
      });
    }
    channel.subscribe((status) => {
      state.sync.realtime = status === 'SUBSCRIBED';
      if (status === 'SUBSCRIBED') pull();
      emit();
    });
  } catch { state.sync.realtime = false; }
  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (!state.sync.realtime || Date.now() - Date.parse(state.sync.lastSync || 0) > 180000) pull();
    if (state.outbox.length) flush();
  }, 30000);
}
function stopRealtime() {
  if (channel) { try { sb.removeChannel(channel); } catch { /* ignore */ } channel = null; }
  state.sync.realtime = false;
  clearInterval(pollTimer);
}

// ── Вход и участник ───────────────────────────────────────────────────
async function resolveMember(session) {
  const cachedRaw = localStorage.getItem('cinema-member');
  const cached = cachedRaw ? JSON.parse(cachedRaw) : null;
  if (cached && cached.user === session.user.id) state.member = cached.member;
  if (!state.online) return;
  const res = await sb.from('members').select('member, display_name').eq('user_id', session.user.id).maybeSingle();
  if (res.error) {
    if (classify(res) === 'network') return;
    state.authProblem = 'not-member';
    return;
  }
  if (!res.data) { state.member = null; state.authProblem = 'not-member'; localStorage.removeItem('cinema-member'); return; }
  state.member = res.data.member;
  state.authProblem = null;
  localStorage.setItem('cinema-member', JSON.stringify({ user: session.user.id, member: state.member }));
}

let handling = null, handlingUser = null;
function onSession(session) {
  if (session && handling && handlingUser === session.user.id) return handling;
  handlingUser = session?.user.id || null;
  handling = (async () => {
    state.session = session;
    if (!session) { state.member = null; stopRealtime(); emit(); return; }
    await resolveMember(session);
    emit();
    if (state.member) {
      await flush();
      await pull();
      startRealtime();
    }
  })().finally(() => { setTimeout(() => { handling = null; }, 2000); });
  return handling;
}

export async function boot() {
  await loadLocal();
  if (!configured) { state.booted = true; emit(); return; }
  client();
  // Офлайн-режим: если сеть недоступна, работаем с локальной копией.
  try {
    const { data } = await sb.auth.getSession();
    state.session = data.session;
    if (data.session) {
      const cachedRaw = localStorage.getItem('cinema-member');
      const cached = cachedRaw ? JSON.parse(cachedRaw) : null;
      if (cached && cached.user === data.session.user.id) state.member = cached.member;
    }
  } catch { /* нет сети */ }
  state.booted = true;
  emit();
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') { onSession(null); return; }
    if (event === 'TOKEN_REFRESHED') { state.session = session; state.authProblem = state.authProblem === 'expired' ? null : state.authProblem; return; }
    if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
      if (session && (!state.session || state.session.user.id !== session.user.id || event === 'INITIAL_SESSION')) setTimeout(() => onSession(session), 0);
      else if (session) state.session = session;
    }
  });
  window.addEventListener('online', () => { state.online = true; emit(); if (state.session) { if (!state.member) onSession(state.session); else { flush(); pull(); } } });
  window.addEventListener('offline', () => { state.online = false; state.sync.status = 'offline'; emit(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.member) { flush(); pull(); }
  });
}

export async function login(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    if (/invalid login/i.test(error.message)) return { error: 'Неверная почта или пароль.' };
    if (/fetch|network/i.test(error.message)) return { error: 'Нет связи с сервером. Проверьте интернет.' };
    return { error: error.message };
  }
  try { localStorage.setItem('cinema-last-email', email.trim()); } catch { /* ignore */ }
  await onSession(data.session);
  if (state.authProblem === 'not-member') {
    await sb.auth.signOut().catch(() => {});
    state.session = null;
    emit();
    return { error: 'Этот аккаунт не привязан к кинотеке. Выполните supabase-members.sql с его почтой.' };
  }
  return { ok: true };
}

export async function logout() {
  if (state.outbox.length && state.online) await flush();
  stopRealtime();
  await sb.auth.signOut().catch(() => {});
  localStorage.removeItem('cinema-member');
  state.session = null;
  state.member = null;
  emit();
}

export function retryFailed() {
  for (const f of state.failed) {
    const { error, at, ...op } = f;
    if (!state.outbox.some((o) => o.key === op.key)) state.outbox.push({ ...op, rev: (op.rev || 1) + 1 });
  }
  state.failed = [];
  saveQueue();
  emit();
  flush();
}
export async function discardFailed() {
  state.failed = [];
  saveQueue();
  cursors = {};
  emit();
  await pull();
}

export function syncNow() { flush(); return pull(); }

// ══════════════════════════════════════════════════════════════════════
//  Чтение данных
// ══════════════════════════════════════════════════════════════════════
export const getEntry = (id) => state.data.entries.get(id) || { title_id: id, in_watchlist: false, watch_state: 'none' };
export const hasEntry = (id) => state.data.entries.has(id);
export const getRating = (id, m) => state.data.ratings.get(`${id}|${m}`) || null;
export const scoreOf = (id, m) => getRating(id, m)?.score ?? null;
export const setting = (key, fallback = null) => state.data.app_settings.get(key)?.value ?? fallback;

export function ourScore(id) {
  const xs = MEMBERS.map((m) => scoreOf(id, m)).filter((x) => x !== null);
  if (!xs.length) return null;
  return xs.reduce((a, b) => a + +b, 0) / xs.length;
}

// Единое представление произведения для карточек: из нашей базы и/или каталога.
export function titleView(id) {
  const row = state.data.titles.get(id);
  const it = catalog.byId.get(id);
  if (!row && !it) return null;
  const e = state.data.entries.get(id);
  return {
    id,
    type: row?.media_type || it.type,
    title: row?.title_ru || it.title,
    orig: row ? (row.title_orig || '') : it.orig,
    year: row?.year ?? it?.year ?? null,
    poster: row?.poster_data || row?.poster_path || it?.poster || null,
    backdrop: row?.backdrop_path || null,
    imdb: it ? it.r : row?.imdb_rating != null ? +row.imdb_rating : null,
    votes: it ? it.votes : row?.imdb_votes ?? null,
    genres: (e?.user_genres && e.user_genres.length ? e.user_genres : null) || row?.genres || it?.genres || [],
    countries: row?.countries?.length ? row.countries : it?.countries || [],
    runtime: row?.runtime || it?.runtime || null,
    seasons: row?.seasons || it?.seasons || null,
    episodes: row?.episodes || it?.episodes || null,
    lang: row?.original_language || it?.lang || '',
    pop: it?.pop || 0,
    manual: !!row?.is_manual,
    imdbId: row?.imdb_id || (it ? imdbIdOf(it.imdb) : null),
    row, cat: it,
  };
}

// ══════════════════════════════════════════════════════════════════════
//  Действия
// ══════════════════════════════════════════════════════════════════════
function dateFromInt(n) {
  if (!n) return null;
  const s = String(n);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

export function rowFromCatalog(it) {
  const f = features.items.get(it.id);
  const person = (id) => ({ id, name: features.people[id] || '' });
  return {
    id: it.id, media_type: it.type, tmdb_id: +it.id.slice(1), imdb_id: imdbIdOf(it.imdb),
    title_ru: it.title, title_orig: it.orig || null, year: it.year, release_date: dateFromInt(it.date),
    poster_path: it.poster, genres: it.genres, countries: it.countries, original_language: it.lang || null,
    runtime: it.runtime || null, seasons: it.seasons || null, episodes: it.episodes || null,
    tv_status: it.st || null, imdb_rating: it.r, imdb_votes: it.votes,
    directors: f ? f.dirs.map(person) : [], cast_top: f ? f.cast.map(person) : [], keywords: f ? f.kw : [],
    is_manual: false,
  };
}

// Найти уже сохранённую запись того же произведения (по IMDb ID или названию и году).
export function findDuplicate(row) {
  for (const t of state.data.titles.values()) {
    if (t.id === row.id) return t;
    if (row.imdb_id && t.imdb_id === row.imdb_id) return t;
  }
  if (row.is_manual) {
    const n = normalize(row.title_ru);
    for (const t of state.data.titles.values()) {
      if (normalize(t.title_ru) === n && (!row.year || !t.year || +t.year === +row.year)) return t;
      if (t.title_orig && normalize(t.title_orig) === n && (!row.year || +t.year === +row.year)) return t;
    }
  }
  return null;
}

// Сохраняет снимок произведения (или обновляет его), возвращает id.
export function ensureTitle(input) {
  let row = input;
  if (typeof input === 'string') {
    if (state.data.titles.has(input)) return input;
    const it = catalog.byId.get(input);
    if (!it) throw new Error('Произведение не найдено в каталоге');
    row = rowFromCatalog(it);
  }
  const dup = findDuplicate(row);
  if (dup && dup.id !== row.id) return dup.id;
  const cur = state.data.titles.get(row.id);
  if (!cur) {
    put('titles', { ...TABLES.titles.defaults, ...row, created_at: nowIso() });
    return row.id;
  }
  let changed = false;
  const merged = { ...cur };
  for (const [k, v] of Object.entries(row)) {
    if (v === null || v === undefined || k === 'created_at') continue;
    if (Array.isArray(v) && !v.length && Array.isArray(cur[k]) && cur[k].length) continue;
    if (JSON.stringify(cur[k]) !== JSON.stringify(v)) { merged[k] = v; changed = true; }
  }
  if (changed) put('titles', merged);
  return row.id;
}

// Дополнить снимок данными TMDB (режиссёры, актёры, описание) — при наличии сети.
export async function enrichTitle(id, details) {
  try {
    const d = details || await tmdb.details(id);
    const imdb = d.imdb_id ? await imdbRating(d.imdb_id) : null;
    const row = tmdb.toTitleRow(d, imdb);
    const cur = state.data.titles.get(id);
    if (cur?.is_manual) return;
    ensureTitle(row);
  } catch { /* нет сети или ключа — снимок из каталога остаётся */ }
}

function putEntry(id, patch) {
  const cur = state.data.entries.get(id) || { title_id: id, ...TABLES.entries.defaults, created_at: nowIso() };
  return put('entries', { ...cur, ...patch });
}

export function addToWatchlist(id, { suggested_by, comment, user_genres } = {}) {
  putEntry(id, {
    in_watchlist: true,
    watchlist_added_at: nowIso(),
    suggested_by: suggested_by || state.member,
    comment: comment?.trim() || null,
    user_genres: user_genres && user_genres.length ? user_genres : null,
    dismissed_at: null, dismissed_for: null,
  });
}

export function updateWatchlistMeta(id, patch) {
  const clean = { ...patch };
  if ('comment' in clean) clean.comment = clean.comment?.trim() || null;
  if ('user_genres' in clean) clean.user_genres = clean.user_genres?.length ? clean.user_genres : null;
  putEntry(id, clean);
}

export function removeFromWatchlist(id) {
  const prev = { ...getEntry(id) };
  putEntry(id, { in_watchlist: false });
  return () => putEntry(id, { in_watchlist: prev.in_watchlist, watchlist_added_at: prev.watchlist_added_at });
}

export function returnToWatchlist(id) {
  putEntry(id, { in_watchlist: true, watchlist_added_at: nowIso() });
}

// Оценка. Выставленная оценка автоматически отмечает просмотр этим человеком
// и переносит произведение из «Хотим посмотреть» в «Просмотрено».
export function setRating(id, member, score, { calibration = false } = {}) {
  const k = `${id}|${member}`;
  const cur = state.data.ratings.get(k) || { title_id: id, member, score: null, note: null, favorite: false, rated_at: null, created_at: nowIso() };
  const value = score === null ? null : Math.round(score * 2) / 2;
  const e = getEntry(id);
  let moved = false;
  if (value !== null) {
    const ns = unionState(e.watch_state, member);
    if (ns !== e.watch_state || !hasEntry(id)) {
      const patch = { watch_state: ns };
      if (e.watch_state === 'none') {
        if (!calibration) patch.watched_at = e.watched_at || nowIso();
        if (e.in_watchlist) { patch.in_watchlist = false; moved = true; }
      }
      putEntry(id, patch);
    }
  }
  put('ratings', { ...cur, score: value, rated_at: value !== null ? nowIso() : cur.rated_at });
  return { moved };
}

export function allowedStates(id) {
  const rated = MEMBERS.filter((m) => scoreOf(id, m) !== null);
  return ['none', 'together', 'egor', 'katya'].filter((s) => rated.every((m) => stateMembers(s).includes(m)));
}

export function setWatchState(id, s, watchedAt) {
  if (!allowedStates(id).includes(s)) return { error: 'Сначала удалите оценку того, кто смотрел.' };
  const e = getEntry(id);
  const patch = { watch_state: s };
  if (s === 'none') patch.watched_at = null;
  else if (e.watch_state === 'none') {
    patch.watched_at = watchedAt || e.watched_at || nowIso();
    if (e.in_watchlist) patch.in_watchlist = false;
  } else if (watchedAt) patch.watched_at = watchedAt;
  putEntry(id, patch);
  return { moved: e.in_watchlist && s !== 'none' && e.watch_state === 'none' };
}

export function setWatchedAt(id, date) { putEntry(id, { watched_at: date }); }

function patchRating(id, member, patch) {
  const k = `${id}|${member}`;
  const cur = state.data.ratings.get(k) || { title_id: id, member, score: null, note: null, favorite: false, rated_at: null, created_at: nowIso() };
  put('ratings', { ...cur, ...patch });
}
export const setNote = (id, member, note) => patchRating(id, member, { note: note?.trim() || null });
export const toggleFavorite = (id, member) => patchRating(id, member, { favorite: !getRating(id, member)?.favorite });

export function dismiss(id, forWhom) {
  const e = getEntry(id);
  let target = forWhom;
  if (e.dismissed_for && e.dismissed_for !== forWhom) target = 'both';
  putEntry(id, { dismissed_at: nowIso(), dismissed_for: target });
  return () => putEntry(id, { dismissed_at: e.dismissed_at || null, dismissed_for: e.dismissed_for || null });
}
export function isDismissed(id, forWhom) {
  const e = state.data.entries.get(id);
  if (!e?.dismissed_for) return false;
  return e.dismissed_for === 'both' || e.dismissed_for === forWhom || forWhom === 'both';
}

export function createManualTitle(fields) {
  const row = {
    id: `x${uuid()}`,
    media_type: fields.media_type || 'movie',
    title_ru: fields.title_ru.trim(),
    title_orig: fields.title_orig?.trim() || null,
    year: fields.year ? +fields.year : null,
    imdb_id: fields.imdb_id?.trim() || null,
    imdb_rating: fields.imdb_rating ?? null,
    imdb_votes: fields.imdb_votes ?? null,
    genres: fields.genres || [],
    countries: fields.countries || [],
    poster_data: fields.poster_data || null,
    poster_path: fields.poster_url || null,
    is_manual: true,
  };
  const dup = findDuplicate(row);
  if (dup) return { duplicate: dup.id };
  put('titles', { ...TABLES.titles.defaults, ...row, created_at: nowIso() });
  return { id: row.id };
}

export function updateManualTitle(id, patch) {
  const cur = state.data.titles.get(id);
  if (!cur) return;
  put('titles', { ...cur, ...patch });
}

export function setSetting(key, value) {
  put('app_settings', { key, value });
  if (key === 'tmdb_token') tmdb.setToken(value || '');
}

// ══════════════════════════════════════════════════════════════════════
//  История оценок, резервные копии, экспорт и импорт
// ══════════════════════════════════════════════════════════════════════
export async function fetchHistory(titleId = null, limit = 60) {
  if (!state.online || !state.session) return { error: 'История оценок хранится на сервере — нужна сеть.' };
  let q = sb.from('rating_history').select('*').order('changed_at', { ascending: false }).limit(limit);
  if (titleId) q = q.eq('title_id', titleId);
  const res = await q;
  if (res.error) return { error: 'Не удалось загрузить историю.' };
  return { items: res.data };
}

export async function listBackups() {
  const res = await sb.from('backups').select('id, created_at, created_by, kind, counts').order('created_at', { ascending: false }).limit(40);
  if (res.error) return { error: 'Не удалось получить список копий.' };
  return { items: res.data };
}

export async function makeBackup(kind = 'manual') {
  if (!state.online || !state.session) return { error: 'Нужна сеть.' };
  await flush();
  const res = await sb.rpc('make_backup', { p_kind: kind });
  if (res.error) return { error: 'Не удалось создать копию: ' + res.error.message };
  return { id: res.data };
}

let autoBackupChecked = false;
async function maybeAutoBackup() {
  if (autoBackupChecked || !state.member) return;
  autoBackupChecked = true;
  try {
    const res = await sb.from('backups').select('created_at').order('created_at', { ascending: false }).limit(1);
    if (res.error) return;
    const last = res.data[0]?.created_at;
    const hasData = state.data.titles.size > 0;
    if (hasData && (!last || Date.now() - Date.parse(last) > 7 * 864e5)) await sb.rpc('make_backup', { p_kind: 'auto' });
  } catch { /* не критично */ }
}

export function exportData() {
  const rows = (t) => [...state.data[t].values()];
  return {
    format: 'cinema-export',
    version: 1,
    exported_at: nowIso(),
    exported_by: state.member,
    titles: rows('titles'),
    entries: rows('entries'),
    ratings: rows('ratings'),
    app_settings: rows('app_settings').filter((s) => s.key !== 'tmdb_token'),
  };
}

export function validateImport(data) {
  if (!data || (data.format !== 'cinema-export' && data.format !== 'cinema-backup')) return 'Это не файл кинотеки Cinéma.';
  for (const t of ['titles', 'entries', 'ratings']) if (!Array.isArray(data[t])) return `В файле нет раздела ${t}.`;
  const titleIds = new Set(data.titles.map((r) => r.id));
  for (const r of [...data.entries, ...data.ratings]) if (!titleIds.has(r.title_id)) return 'Файл повреждён: есть оценки без произведений.';
  return null;
}

// Импорт/восстановление: записи из файла заменяют записи с тем же ключом,
// остальные остаются. Перед этим на сервере создаётся страховочная копия.
export async function importData(data, kind = 'pre-import') {
  const problem = validateImport(data);
  if (problem) return { error: problem };
  if (state.online && state.session) await makeBackup(kind);
  let n = 0;
  for (const table of ORDER) {
    for (const raw of data[table] || []) {
      if (table === 'app_settings' && raw.key === 'tmdb_token') continue;
      const row = {};
      for (const c of [...TABLES[table].cols, 'created_at']) if (raw[c] !== undefined) row[c] = raw[c];
      put(table, row);
      n++;
    }
  }
  return { count: n };
}

export async function restoreBackup(id) {
  const res = await sb.from('backups').select('payload').eq('id', id).single();
  if (res.error) return { error: 'Не удалось загрузить копию.' };
  return importData(res.data.payload, 'pre-restore');
}

export const outboxCount = () => state.outbox.length;
export { pkOf };
