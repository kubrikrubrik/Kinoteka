// Каталог: загрузка, поиск, фильтры, подборки. Работает целиком на устройстве,
// поэтому фильтрация десятков тысяч произведений мгновенная и работает офлайн.
import { GENRE_CODES, COUNTRY_GROUPS, normalize } from './util.js';

export const catalog = {
  status: 'idle', // idle | loading | ready | missing | error
  error: null,
  built: null,
  filter: null,
  counts: { movies: 0, series: 0 },
  items: [],
  byId: new Map(),
  byImdb: new Map(),
  countries: [],
  version: 0,
};
const listeners = new Set();
export const onCatalog = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => { catalog.version++; listeners.forEach((fn) => fn()); };

let loading = null;
export function loadCatalog(force = false) {
  if (loading && !force) return loading;
  catalog.status = catalog.items.length ? catalog.status : 'loading';
  emit();
  loading = (async () => {
    try {
      const res = await fetch('catalog.json', { cache: force ? 'reload' : 'default' });
      if (res.status === 404) { catalog.status = 'missing'; emit(); return; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      ingest(data);
      catalog.status = 'ready';
    } catch (e) {
      if (!catalog.items.length) { catalog.status = 'error'; catalog.error = e.message; }
    }
    emit();
  })();
  return loading;
}

function ingest(data) {
  const F = Object.fromEntries(data.fields.map((f, i) => [f, i]));
  const gmap = (data.genres || GENRE_CODES);
  const items = new Array(data.items.length);
  const byId = new Map(), byImdb = new Map();
  const countryCount = new Map();
  for (let i = 0; i < data.items.length; i++) {
    const a = data.items[i];
    const id = a[F.id];
    const it = {
      id,
      type: id[0] === 't' ? 'tv' : 'movie',
      imdb: a[F.imdb],
      title: a[F.title],
      orig: a[F.orig] || '',
      year: a[F.year],
      r: a[F.r10] / 10,
      votes: a[F.votes],
      pop: a[F.pop] || 0,
      poster: a[F.poster],
      genres: (a[F.g] || []).map((x) => gmap[x]).filter(Boolean),
      countries: a[F.c] || [],
      runtime: a[F.rt] || 0,
      lang: a[F.lang] || '',
      date: a[F.date] || a[F.year] * 10000 + 101,
      alias: a[F.alias] || '',
      seasons: a[F.se] || 0,
      episodes: a[F.ep] || 0,
      st: a[F.st] || '',
      rank: i,
    };
    it.search = normalize(`${it.title} ${it.orig} ${it.alias}`);
    items[i] = it;
    byId.set(id, it);
    byImdb.set(it.imdb, it);
    for (const c of it.countries) countryCount.set(c, (countryCount.get(c) || 0) + 1);
  }
  catalog.items = items;
  catalog.byId = byId;
  catalog.byImdb = byImdb;
  catalog.built = data.built;
  catalog.filter = data.filter;
  catalog.counts = data.counts || { movies: 0, series: 0 };
  catalog.countries = [...countryCount.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ code: c, n }));
  queryCache.clear();
}

export const imdbNum = (imdbId) => (imdbId ? +String(imdbId).replace(/^tt/, '') : null);
export const imdbIdOf = (num) => (num ? 'tt' + String(num).padStart(7, '0') : null);

// ── Подборки ──────────────────────────────────────────────────────────
// «Лучшее» считается по взвешенному рейтингу (как IMDb Top 250), чтобы
// фильм с 600 голосами и оценкой 9.0 не обгонял признанную классику.
export const weighted = (it, m = 25000, C = 7.0) => (it.votes / (it.votes + m)) * it.r + (m / (it.votes + m)) * C;

export const PRESETS = [
  { id: 'best90', title: 'Лучшее за 90-е', q: { y1: 1990, y2: 1999, sort: 'best' } },
  { id: 'best00', title: 'Лучшее за 2000-е', q: { y1: 2000, y2: 2009, sort: 'best' } },
  { id: 'best10', title: 'Лучшее за 2010-е', q: { y1: 2010, y2: 2019, sort: 'best' } },
  { id: 'best20', title: 'Лучшее за 2020–2026', q: { y1: 2020, y2: 2026, sort: 'best' } },
  { id: 'thr', title: 'Лучшие триллеры', q: { g: ['thr'], sort: 'best' } },
  { id: 'mys', title: 'Лучшие детективы', q: { g: ['mys'], sort: 'best' } },
  { id: 'com', title: 'Лучшие комедии', q: { g: ['com'], sort: 'best' } },
  { id: 'sci', title: 'Лучшая фантастика', q: { g: ['sci'], type: 'movie', sort: 'best' } },
  { id: 'under', title: 'Недооценённое кино', q: { sort: 'under' }, note: 'Рейтинг от 7.4 при небольшом числе голосов' },
  { id: 'ru', title: 'Российское кино', q: { cg: 'russia', sort: 'best' } },
  { id: 'asia', title: 'Азиатское кино', q: { cg: 'asia', sort: 'best' } },
  { id: 'anitv', title: 'Анимационные сериалы', q: { g: ['ani'], type: 'tv', sort: 'best' } },
];

export const SORTS = {
  rating: 'Рейтинг IMDb',
  popularity: 'Популярность',
  new: 'Сначала новые',
  old: 'Сначала старые',
  best: 'Признанное лучшее',
  title: 'По названию',
};

// ── Запрос к каталогу ─────────────────────────────────────────────────
const queryCache = new Map();
export function query(opts = {}, exclude = null) {
  const key = JSON.stringify(opts) + (exclude ? `|${exclude.version}` : '');
  if (queryCache.has(key)) return queryCache.get(key);
  const { q, type, g, y1, y2, r, c, cg, sort = 'rating' } = opts;
  const tokens = q ? normalize(q).split(' ').filter(Boolean) : null;
  const group = cg ? new Set(COUNTRY_GROUPS[cg] || []) : null;
  const minR = r ? +r : 0;
  let out = catalog.items.filter((it) => {
    if (type && it.type !== type) return false;
    if (y1 && it.year < y1) return false;
    if (y2 && it.year > y2) return false;
    if (minR && it.r < minR) return false;
    if (g && g.length && !g.every((x) => it.genres.includes(x))) return false;
    if (c && !it.countries.includes(c)) return false;
    if (group && !it.countries.some((x) => group.has(x))) return false;
    if (sort === 'under' && !(it.r >= 7.4 && it.votes >= 1500 && it.votes <= 40000)) return false;
    if (exclude && exclude.has(it.id)) return false;
    if (tokens && !tokens.every((t) => it.search.includes(t))) return false;
    return true;
  });
  const cmp = {
    rating: (a, b) => (b.r - a.r) || (b.votes - a.votes),
    popularity: (a, b) => (b.pop - a.pop) || (b.votes - a.votes),
    new: (a, b) => (b.date - a.date) || (b.votes - a.votes),
    old: (a, b) => (a.date - b.date) || (b.votes - a.votes),
    best: (a, b) => weighted(b) - weighted(a),
    under: (a, b) => weighted(b, 3000) - weighted(a, 3000),
    title: (a, b) => a.title.localeCompare(b.title, 'ru'),
  }[sort] || ((a, b) => b.r - a.r);
  if (tokens) {
    const first = tokens.join(' ');
    out.sort((a, b) => {
      const sa = normalize(a.title).startsWith(first) ? 1 : 0;
      const sb = normalize(b.title).startsWith(first) ? 1 : 0;
      return (sb - sa) || (b.votes - a.votes);
    });
  } else out.sort(cmp);
  if (queryCache.size > 40) queryCache.clear();
  queryCache.set(key, out);
  return out;
}

export function searchLocal(q, limit = 12) {
  if (!q || catalog.status !== 'ready') return [];
  return query({ q }).slice(0, limit);
}

// ── Признаки для рекомендаций (грузятся по требованию) ───────────────
export const features = { status: 'idle', items: new Map(), people: {}, kw: {}, kwByName: new Map() };
let featLoading = null;
export function loadFeatures() {
  if (featLoading) return featLoading;
  features.status = 'loading';
  featLoading = (async () => {
    try {
      const res = await fetch('catalog-features.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const map = new Map();
      for (const [id, [dirs, cast, kw]] of Object.entries(data.items)) map.set(id, { dirs, cast, kw });
      features.items = map;
      features.people = data.people || {};
      features.kw = data.kw || {};
      features.status = 'ready';
    } catch (e) {
      features.status = 'error';
      features.error = e.message;
    }
    emit();
  })();
  return featLoading;
}

// ── Индекс рейтингов IMDb для произведений вне каталога ──────────────
let ratingsIndex = null, ratingsLoading = null;
export function loadRatingsIndex() {
  if (ratingsLoading) return ratingsLoading;
  ratingsLoading = (async () => {
    try {
      const res = await fetch('imdb-ratings.json');
      if (!res.ok) throw new Error();
      const data = await res.json();
      const ids = new Int32Array(data.ids.length);
      let acc = 0;
      for (let i = 0; i < data.ids.length; i++) { acc += data.ids[i]; ids[i] = acc; }
      ratingsIndex = { ids, r: data.r, v: data.v, built: data.built };
    } catch { ratingsIndex = null; ratingsLoading = null; }
    return ratingsIndex;
  })();
  return ratingsLoading;
}

// Рейтинг IMDb по идентификатору: сначала каталог, затем полный индекс.
export async function imdbRating(imdbId) {
  const n = imdbNum(imdbId);
  if (!n) return null;
  const it = catalog.byImdb.get(n);
  if (it) return { rating: it.r, votes: it.votes };
  const idx = await loadRatingsIndex();
  if (!idx) return null;
  let lo = 0, hi = idx.ids.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (idx.ids[mid] === n) return { rating: idx.r[mid] / 10, votes: idx.v[mid] };
    if (idx.ids[mid] < n) lo = mid + 1; else hi = mid - 1;
  }
  return null;
}
