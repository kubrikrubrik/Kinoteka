// Клиент TMDB: русские названия и описания, постеры, состав, ключевые слова.
// Ответы кэшируются на устройстве; при ошибке сети показываются сохранённые.
import { CONFIG } from './config.js';
import * as db from './db.js';
import { genresFromTmdb } from './util.js';

const API = (CONFIG.TMDB_API_BASE || 'https://api.themoviedb.org/3').replace(/\/$/, '');
const IMG = (CONFIG.TMDB_IMAGE_BASE || 'https://image.tmdb.org/t/p').replace(/\/$/, '');
const DAY = 864e5;
let token = '';
try { token = localStorage.getItem('cinema-tmdb') || ''; } catch { /* ignore */ }

export function setToken(t) {
  token = (t || '').trim();
  try { if (token) localStorage.setItem('cinema-tmdb', token); else localStorage.removeItem('cinema-tmdb'); } catch { /* ignore */ }
}
export const hasToken = () => !!token;

export function img(pathOrData, size = 'w342') {
  if (!pathOrData) return null;
  if (pathOrData.startsWith('data:') || pathOrData.startsWith('http')) return pathOrData;
  return `${IMG}/${size}${pathOrData}`;
}
export function srcset(path, sizes = ['w185', 'w342', 'w500']) {
  if (!path || path.startsWith('data:') || path.startsWith('http')) return undefined;
  const w = { w92: 92, w154: 154, w185: 185, w342: 342, w500: 500, w780: 780, w1280: 1280 };
  return sizes.map((s) => `${IMG}/${s}${path} ${w[s]}w`).join(', ');
}

export class TmdbError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
export const ERROR_TEXT = {
  nokey: 'Ключ TMDB не задан. Добавьте его в настройках.',
  auth: 'TMDB не принял ключ. Проверьте его в настройках.',
  offline: 'Нет сети. Эти данные ещё не сохранены на устройстве.',
  notfound: 'TMDB не знает такого произведения.',
  server: 'TMDB сейчас не отвечает. Попробуйте позже.',
};

async function request(path, params = {}, { ttl = 14 * DAY } = {}) {
  const qs = new URLSearchParams(params).toString();
  const key = `${path}?${qs}`;
  const cached = await db.cacheGet(key);
  if (cached && Date.now() - cached.t < ttl) return cached.d;
  if (!token) { if (cached) return cached.d; throw new TmdbError('nokey', ERROR_TEXT.nokey); }

  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers = { accept: 'application/json' };
  if (token.startsWith('eyJ')) headers.authorization = `Bearer ${token}`;
  else url.searchParams.set('api_key', token);

  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      res = await fetch(url, { headers, signal: ctrl.signal });
      clearTimeout(timer);
    } catch {
      if (cached) return cached.d;
      throw new TmdbError('offline', ERROR_TEXT.offline);
    }
    if (res.ok) {
      const data = await res.json();
      db.cachePut(key, { t: Date.now(), d: data });
      return data;
    }
    if (res.status === 401) throw new TmdbError('auth', ERROR_TEXT.auth);
    if (res.status === 404) throw new TmdbError('notfound', ERROR_TEXT.notfound);
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
    if (cached) return cached.d;
    if (attempt === 2) throw new TmdbError('server', ERROR_TEXT.server);
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  if (cached) return cached.d;
  throw new TmdbError('server', ERROR_TEXT.server);
}

export async function testToken(t) {
  const prev = token;
  token = (t || '').trim();
  try {
    const url = new URL(API + '/configuration');
    const headers = { accept: 'application/json' };
    if (token.startsWith('eyJ')) headers.authorization = `Bearer ${token}`;
    else url.searchParams.set('api_key', token);
    const res = await fetch(url, { headers });
    if (res.status === 401) return { ok: false, text: 'TMDB отклонил ключ.' };
    if (!res.ok) return { ok: false, text: `TMDB ответил с ошибкой ${res.status}.` };
    return { ok: true, text: 'Ключ работает.' };
  } catch {
    return { ok: false, text: 'Нет связи с TMDB. Проверьте интернет.' };
  } finally { token = prev; }
}

const TV_STATUS_RU = {
  'Returning Series': 'Продолжается', Ended: 'Завершён', Canceled: 'Закрыт',
  'In Production': 'В производстве', Planned: 'Запланирован', Pilot: 'Пилот',
};
export const tvStatusRu = (s) => TV_STATUS_RU[s] || { r: 'Продолжается', e: 'Завершён', c: 'Закрыт', p: 'В производстве', pl: 'Запланирован', pi: 'Пилот' }[s] || s || '';

function pickPoster(d) {
  const posters = d.images?.posters || [];
  const ru = posters.filter((p) => p.iso_639_1 === 'ru')
    .sort((a, b) => (b.vote_average - a.vote_average) || (b.vote_count - a.vote_count))[0];
  return ru?.file_path || d.poster_path || posters[0]?.file_path || null;
}

export const keyOf = (type, id) => (type === 'tv' ? 't' : 'm') + id;
export function parseKey(key) {
  if (!key || (key[0] !== 'm' && key[0] !== 't')) return null;
  return { type: key[0] === 't' ? 'tv' : 'movie', id: +key.slice(1) };
}

// Полная информация о произведении, нормализованная под приложение.
export async function details(key) {
  const p = parseKey(key);
  if (!p) throw new TmdbError('notfound', ERROR_TEXT.notfound);
  const d = await request(`/${p.type}/${p.id}`, {
    language: 'ru-RU',
    append_to_response: 'credits,keywords,external_ids,images,recommendations,translations',
    include_image_language: 'ru,null,en',
  });
  const isTv = p.type === 'tv';
  const title = (isTv ? d.name : d.title) || '';
  const orig = (isTv ? d.original_name : d.original_title) || '';
  const date = (isTv ? d.first_air_date : d.release_date) || null;

  // Описание: русское, если его нет — английское (с пометкой), иначе на языке оригинала.
  const tr = d.translations?.translations || [];
  let overview = (d.overview || '').trim(), overviewLang = 'ru';
  const ruTr = tr.find((t) => t.iso_639_1 === 'ru')?.data?.overview?.trim();
  if (!overview && ruTr) overview = ruTr;
  if (!overview) {
    const en = tr.find((t) => t.iso_639_1 === 'en')?.data?.overview?.trim();
    const orig = tr.find((t) => t.iso_639_1 === d.original_language)?.data?.overview?.trim();
    if (en) { overview = en; overviewLang = 'en'; }
    else if (orig) { overview = orig; overviewLang = d.original_language; }
    else overviewLang = null;
  }

  const crew = d.credits?.crew || [];
  const directors = isTv
    ? (d.created_by || []).map((p2) => ({ id: p2.id, name: p2.name }))
    : crew.filter((c) => c.job === 'Director').map((c) => ({ id: c.id, name: c.name }));
  const writers = crew.filter((c) => ['Screenplay', 'Writer', 'Novel'].includes(c.job)).slice(0, 3).map((c) => ({ id: c.id, name: c.name }));
  const cast = (d.credits?.cast || []).slice().sort((a, b) => (a.order ?? 99) - (b.order ?? 99))
    .slice(0, 14).map((c) => ({ id: c.id, name: c.name, character: c.character || '' }));
  const keywords = (d.keywords?.keywords || d.keywords?.results || []).map((k) => ({ id: k.id, name: k.name }));
  const countries = [...new Set([...(d.origin_country || []), ...(d.production_countries || []).map((c) => c.iso_3166_1)])];
  const recs = (d.recommendations?.results || [])
    .filter((r) => r.poster_path)
    .map((r) => keyOf(r.media_type || (r.first_air_date !== undefined ? 'tv' : p.type), r.id));

  return {
    key, type: p.type, tmdb_id: p.id,
    imdb_id: (isTv ? d.external_ids?.imdb_id : d.imdb_id || d.external_ids?.imdb_id) || null,
    title: title || orig, orig: orig && orig !== title ? orig : '',
    year: date ? +date.slice(0, 4) : null, release_date: date,
    poster: pickPoster(d), backdrop: d.backdrop_path || (d.images?.backdrops || [])[0]?.file_path || null,
    genres: genresFromTmdb(d.genres), countries, lang: d.original_language || '',
    runtime: isTv ? ((d.episode_run_time || [])[0] || d.last_episode_to_air?.runtime || null) : (d.runtime || null),
    seasons: isTv ? d.number_of_seasons ?? null : null,
    episodes: isTv ? d.number_of_episodes ?? null : null,
    tv_status: isTv ? d.status || null : null,
    directors, writers, cast, keywords,
    overview, overviewLang, tagline: d.tagline || '',
    recommendations: recs,
    tmdbPopularity: d.popularity || 0,
  };
}

// Поиск по TMDB: фильмы и сериалы (персоны отбрасываются).
export async function search(query) {
  const q = query.trim();
  if (!q) return { items: [], hiddenNoPoster: 0 };
  const data = await request('/search/multi', { query: q, language: 'ru-RU', include_adult: 'false', page: '1' }, { ttl: DAY });
  const all = (data.results || []).filter((r) => r.media_type === 'movie' || r.media_type === 'tv');
  const items = all.filter((r) => r.poster_path).map((r) => {
    const isTv = r.media_type === 'tv';
    const date = (isTv ? r.first_air_date : r.release_date) || '';
    const title = (isTv ? r.name : r.title) || '';
    const orig = (isTv ? r.original_name : r.original_title) || '';
    return {
      key: keyOf(r.media_type, r.id), type: r.media_type, title, orig: orig !== title ? orig : '',
      year: date ? +date.slice(0, 4) : null, poster: r.poster_path, genres: genresFromTmdb(r.genre_ids),
      popularity: r.popularity || 0,
    };
  });
  return { items, hiddenNoPoster: all.length - items.length };
}

export async function recommendations(key) {
  const p = parseKey(key);
  if (!p) return [];
  const data = await request(`/${p.type}/${p.id}/recommendations`, { language: 'ru-RU', page: '1' }, { ttl: 21 * DAY });
  return (data.results || []).map((r) => keyOf(r.media_type || p.type, r.id));
}

// Строка таблицы titles из подробных данных TMDB.
export function toTitleRow(d, imdb) {
  return {
    id: d.key, media_type: d.type, tmdb_id: d.tmdb_id, imdb_id: d.imdb_id || null,
    title_ru: d.title, title_orig: d.orig || null, year: d.year, release_date: d.release_date || null,
    poster_path: d.poster, backdrop_path: d.backdrop, genres: d.genres, countries: d.countries.slice(0, 4),
    original_language: d.lang || null, runtime: d.runtime, seasons: d.seasons, episodes: d.episodes,
    tv_status: d.tv_status, imdb_rating: imdb?.rating ?? null, imdb_votes: imdb?.votes ?? null,
    directors: d.directors.slice(0, 3), cast_top: d.cast.slice(0, 6).map(({ id, name }) => ({ id, name })),
    keywords: d.keywords.slice(0, 20).map((k) => k.id), overview: d.overview || null,
    is_manual: false,
  };
}
