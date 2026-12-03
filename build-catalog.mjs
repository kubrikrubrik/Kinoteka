// ════════════════════════════════════════════════════════════════════
//  Сборщик каталога Cinéma.
//  IMDb non-commercial datasets → отбор (1990–2026, рейтинг > 6.0)
//  → сопоставление IMDb ID ↔ TMDB ID → русские названия, постеры,
//  жанры, страны, режиссёры, актёры, ключевые слова из TMDB.
//
//  Запускается в GitHub Actions (catalog-workflow.yml), ключ TMDB
//  берётся из секрета репозитория TMDB_TOKEN и в код не попадает.
//
//  Результат (в корень репозитория):
//    catalog.json           — каталог для приложения
//    catalog-features.json  — признаки для рекомендаций (грузится по требованию)
//    imdb-ratings.json      — рейтинги IMDb для любых фильмов и сериалов
//    catalog-cache.json.gz  — кэш сборщика, чтобы не запрашивать TMDB повторно
// ════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';

const env = process.env;
const TMDB_TOKEN = (env.TMDB_TOKEN || '').trim();
const TMDB_API = (env.TMDB_API_BASE || 'https://api.themoviedb.org/3').replace(/\/$/, '');
const IMDB_BASE = (env.IMDB_BASE || 'https://datasets.imdbws.com').replace(/\/$/, '');
const OUT = env.OUT_DIR || '.';
const MIN_VOTES = int(env.MIN_VOTES, 500);
const MIN_RATING10 = Math.round(num(env.MIN_RATING, 6.0) * 10); // строго больше
const YEAR_FROM = int(env.YEAR_FROM, 1990);
const YEAR_TO = int(env.YEAR_TO, 2026);
const INDEX_MIN_VOTES = int(env.INDEX_MIN_VOTES, 100);
const CONCURRENCY = int(env.CONCURRENCY, 8);
const REFRESH_DAYS = int(env.REFRESH_DAYS, 120);
const REFRESH_LIMIT = int(env.REFRESH_LIMIT, 4000);
const MAX_NEW = int(env.MAX_NEW, 60000);
const RETRY_SKIPPED_DAYS = int(env.RETRY_SKIPPED_DAYS, 45);
const TODAY = Math.floor(Date.now() / 864e5);

function int(v, d) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; }
function num(v, d) { const n = parseFloat(v); return Number.isFinite(n) ? n : d; }
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ── Единый словарь жанров (совпадает с util.js приложения) ──────────
export const GENRES = ['dra', 'com', 'thr', 'cri', 'mys', 'sci', 'fan', 'hor', 'act', 'adv', 'ani',
  'doc', 'rom', 'fam', 'his', 'bio', 'war', 'mus', 'spo', 'wes', 'kid', 'rea'];
const TMDB_GENRES = {
  28: ['act'], 12: ['adv'], 16: ['ani'], 35: ['com'], 80: ['cri'], 99: ['doc'], 18: ['dra'],
  10751: ['fam'], 14: ['fan'], 36: ['his'], 27: ['hor'], 10402: ['mus'], 9648: ['mys'],
  10749: ['rom'], 878: ['sci'], 53: ['thr'], 10752: ['war'], 37: ['wes'],
  10759: ['act', 'adv'], 10762: ['kid'], 10764: ['rea'], 10765: ['sci', 'fan'], 10766: ['dra'], 10768: ['war'],
};
const IMDB_GENRES = {
  Action: 'act', Adventure: 'adv', Animation: 'ani', Biography: 'bio', Comedy: 'com', Crime: 'cri',
  Documentary: 'doc', Drama: 'dra', Family: 'fam', Fantasy: 'fan', 'Film-Noir': 'cri', History: 'his',
  Horror: 'hor', Music: 'mus', Musical: 'mus', Mystery: 'mys', Romance: 'rom', 'Sci-Fi': 'sci',
  Sport: 'spo', Thriller: 'thr', War: 'war', Western: 'wes', 'Reality-TV': 'rea',
};
const NOISE_KEYWORDS = new Set(['duringcreditsstinger', 'aftercreditsstinger', 'woman director',
  '3d', 'imax', 'short film', 'live action remake', 'remake', 'sequel', 'prequel', 'based on comic',
  'anime', 'animation', 'cgi', 'stop motion', 'miniseries', 'tv mini-series', 'based on tv series']);
const TV_STATUS = { 'Returning Series': 'r', Ended: 'e', Canceled: 'c', 'In Production': 'p', Planned: 'pl', Pilot: 'pi' };

// ── Шаг 1. IMDb: рейтинги и базовые данные ──────────────────────────
async function streamTsv(name, onRow) {
  const url = `${IMDB_BASE}/${name}`;
  log('Загрузка', url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`IMDb ${name}: HTTP ${res.status}`);
  const rl = readline.createInterface({
    input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()),
    crlfDelay: Infinity,
  });
  let header = true, n = 0;
  for await (const line of rl) {
    if (header) { header = false; continue; }
    onRow(line.split('\t'));
    n++;
  }
  log(`  строк: ${n.toLocaleString('ru-RU')}`);
}

function imdbKind(titleType) {
  if (titleType === 'movie' || titleType === 'tvMovie') return 'movie';
  if (titleType === 'tvSeries' || titleType === 'tvMiniSeries') return 'tv';
  return null;
}

async function readImdb() {
  const ratings = new Map(); // tnum → r10 * 1e9 + votes
  await streamTsv('title.ratings.tsv.gz', ([tconst, avg, votes]) => {
    const v = +votes;
    if (v < Math.min(INDEX_MIN_VOTES, MIN_VOTES)) return;
    ratings.set(+tconst.slice(2), Math.round(+avg * 10) * 1e9 + v);
  });
  const index = [];          // [tnum, r10, votes] для imdb-ratings.json
  const candidates = [];
  await streamTsv('title.basics.tsv.gz', (c) => {
    const kind = imdbKind(c[1]);
    if (!kind) return;
    const tnum = +c[0].slice(2);
    const packed = ratings.get(tnum);
    if (packed === undefined) return;
    const r10 = Math.floor(packed / 1e9), votes = packed % 1e9;
    if (votes >= INDEX_MIN_VOTES) index.push([tnum, r10, votes]);
    const year = +c[5];
    if (c[4] !== '0' || !(year >= YEAR_FROM && year <= YEAR_TO)) return;
    if (r10 <= MIN_RATING10 || votes < MIN_VOTES) return;
    candidates.push({
      tnum, kind, year, r10, votes,
      primary: c[2], original: c[3],
      runtime: c[7] === '\\N' ? 0 : +c[7],
      igenres: c[8] === '\\N' ? [] : c[8].split(','),
    });
  });
  index.sort((a, b) => a[0] - b[0]);
  log(`Кандидатов в каталог: ${candidates.length.toLocaleString('ru-RU')}, рейтингов в индексе: ${index.length.toLocaleString('ru-RU')}`);
  return { index, candidates };
}

// ── Шаг 2. TMDB ─────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let tmdbCalls = 0;

async function tmdb(p, params = {}) {
  const url = new URL(TMDB_API + p);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers = { accept: 'application/json' };
  if (TMDB_TOKEN.startsWith('eyJ')) headers.authorization = `Bearer ${TMDB_TOKEN}`;
  else url.searchParams.set('api_key', TMDB_TOKEN);
  for (let attempt = 0; attempt < 6; attempt++) {
    let res;
    try {
      tmdbCalls++;
      res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
    } catch (e) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    if (res.status === 200) return res.json();
    if (res.status === 404) return null;
    if (res.status === 401) throw new Error('TMDB отклонил ключ (401). Проверьте секрет TMDB_TOKEN.');
    if (res.status === 429) { await sleep((+res.headers.get('retry-after') || 2) * 1000); continue; }
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`TMDB: не удалось получить ${p}`);
}

function pickPoster(d) {
  const posters = d.images?.posters || [];
  const ru = posters.filter((p) => p.iso_639_1 === 'ru')
    .sort((a, b) => (b.vote_average - a.vote_average) || (b.vote_count - a.vote_count))[0];
  return ru?.file_path || d.poster_path || posters[0]?.file_path || null;
}

function unifyGenres(tmdbGenres, imdbGenres) {
  const set = new Set();
  for (const g of tmdbGenres || []) for (const code of TMDB_GENRES[g.id] || []) set.add(code);
  for (const g of imdbGenres || []) if (IMDB_GENRES[g]) set.add(IMDB_GENRES[g]);
  return [...set].map((c) => GENRES.indexOf(c)).filter((i) => i >= 0).sort((a, b) => a - b);
}

async function enrich(cand) {
  const tt = 'tt' + String(cand.tnum).padStart(7, '0');
  const found = await tmdb(`/find/${tt}`, { external_source: 'imdb_id', language: 'ru-RU' });
  if (!found) return { skip: 'nomatch' };
  const primary = cand.kind === 'tv' ? found.tv_results : found.movie_results;
  const secondary = cand.kind === 'tv' ? found.movie_results : found.tv_results;
  let hit = primary?.[0], type = cand.kind;
  if (!hit && secondary?.[0]) { hit = secondary[0]; type = type === 'tv' ? 'movie' : 'tv'; }
  if (!hit) return { skip: 'nomatch' };

  const d = await tmdb(`/${type}/${hit.id}`, {
    language: 'ru-RU',
    append_to_response: 'credits,keywords,images',
    include_image_language: 'ru,null,en',
  });
  if (!d) return { skip: 'nomatch' };
  const poster = pickPoster(d);
  if (!poster) return { skip: 'noposter' };

  const title = (type === 'movie' ? d.title : d.name) || cand.primary;
  const orig = (type === 'movie' ? d.original_title : d.original_name) || cand.original;
  const dateStr = (type === 'movie' ? d.release_date : d.first_air_date) || '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? +dateStr.replaceAll('-', '') : cand.year * 10000 + 101;
  const countries = [...new Set([...(d.origin_country || []), ...(d.production_countries || []).map((c) => c.iso_3166_1)])].slice(0, 3);
  const dirs = type === 'movie'
    ? (d.credits?.crew || []).filter((c) => c.job === 'Director').slice(0, 2)
    : (d.created_by || []).slice(0, 2);
  const cast = (d.credits?.cast || []).slice().sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).slice(0, 6);
  const kws = (d.keywords?.keywords || d.keywords?.results || [])
    .filter((k) => !NOISE_KEYWORDS.has(k.name)).slice(0, 20);
  const runtime = type === 'movie'
    ? (d.runtime || cand.runtime || 0)
    : ((d.episode_run_time || [])[0] || d.last_episode_to_air?.runtime || cand.runtime || 0);

  return {
    rec: {
      key: (type === 'movie' ? 'm' : 't') + d.id,
      type, title, orig, date, poster,
      alias: cand.primary,
      pop: Math.round((d.popularity || 0) * 10) / 10,
      g: unifyGenres(d.genres, cand.igenres),
      c: countries,
      lang: d.original_language || '',
      rt: runtime,
      se: type === 'tv' ? d.number_of_seasons || 0 : 0,
      ep: type === 'tv' ? d.number_of_episodes || 0 : 0,
      st: type === 'tv' ? TV_STATUS[d.status] || '' : '',
      dirs: dirs.map((p) => [p.id, p.name]),
      cast: cast.map((p) => [p.id, p.name]),
      kws: kws.map((k) => [k.id, k.name]),
      day: TODAY,
    },
  };
}

async function pool(items, worker, label) {
  let i = 0, done = 0;
  const started = Date.now();
  async function run() {
    while (i < items.length) {
      const item = items[i++];
      await worker(item);
      done++;
      if (done % 500 === 0 || done === items.length) {
        const rate = done / ((Date.now() - started) / 1000);
        log(`  ${label}: ${done}/${items.length} (${rate.toFixed(1)}/с, запросов TMDB: ${tmdbCalls})`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length || 1) }, run));
}

// ── Шаг 3. Сборка ───────────────────────────────────────────────────
function readCache() {
  const file = path.join(OUT, 'catalog-cache.json.gz');
  if (!fs.existsSync(file)) return { recs: {}, skip: {} };
  try {
    const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    log(`Кэш: ${Object.keys(data.recs || {}).length} записей, ${Object.keys(data.skip || {}).length} пропусков`);
    return { recs: data.recs || {}, skip: data.skip || {} };
  } catch (e) {
    log('Кэш повреждён, собираю заново:', e.message);
    return { recs: {}, skip: {} };
  }
}

function writeJson(name, data) {
  const file = path.join(OUT, name);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
  log(`Записан ${name}: ${(fs.statSync(file).size / 1048576).toFixed(2)} МБ`);
}

async function main() {
  if (!TMDB_TOKEN) throw new Error('Не задан TMDB_TOKEN (секрет репозитория).');
  const { index, candidates } = await readImdb();
  const cache = readCache();

  const fresh = [], stale = [];
  for (const c of candidates) {
    const rec = cache.recs[c.tnum];
    if (rec) { if (TODAY - rec.day > REFRESH_DAYS) stale.push(c); continue; }
    const sk = cache.skip[c.tnum];
    if (sk && TODAY - sk.day < RETRY_SKIPPED_DAYS) continue;
    fresh.push(c);
  }
  fresh.sort((a, b) => b.votes - a.votes);
  stale.sort((a, b) => cache.recs[a.tnum].day - cache.recs[b.tnum].day);
  const queue = [...fresh.slice(0, MAX_NEW), ...stale.slice(0, REFRESH_LIMIT)];
  log(`Новых: ${fresh.length}, к обновлению: ${stale.length}, в работу: ${queue.length}`);

  let errors = 0;
  await pool(queue, async (c) => {
    try {
      const r = await enrich(c);
      if (r.rec) { cache.recs[c.tnum] = r.rec; delete cache.skip[c.tnum]; }
      else { cache.skip[c.tnum] = { day: TODAY, why: r.skip }; delete cache.recs[c.tnum]; }
    } catch (e) {
      if (/401/.test(e.message)) throw e;
      errors++;
      if (errors > 200) throw new Error('Слишком много ошибок TMDB, сборка остановлена: ' + e.message);
    }
  }, 'TMDB');

  // Итоговый каталог: только прошедшие фильтр IMDb и имеющие постер.
  const live = [];
  for (const c of candidates) {
    const rec = cache.recs[c.tnum];
    if (rec) live.push({ c, rec });
  }
  // Дедупликация по TMDB-ключу (редкие склейки в IMDb).
  const seen = new Map();
  for (const x of live) {
    const prev = seen.get(x.rec.key);
    if (!prev || prev.c.votes < x.c.votes) seen.set(x.rec.key, x);
  }
  const items = [...seen.values()].sort((a, b) => b.c.votes - a.c.votes);

  // Частоты признаков — для отсечения уникальных (бесполезных для сходства).
  const dfPeople = new Map(), dfKw = new Map();
  for (const { rec } of items) {
    for (const [id] of [...rec.dirs, ...rec.cast]) dfPeople.set(id, (dfPeople.get(id) || 0) + 1);
    for (const [id] of rec.kws) dfKw.set(id, (dfKw.get(id) || 0) + 1);
  }

  const people = {}, kw = {}, feats = {};
  let movies = 0, series = 0;
  const coreItems = items.map(({ c, rec }) => {
    if (rec.type === 'movie') movies++; else series++;
    const dirs = rec.dirs.filter(([id]) => dfPeople.get(id) >= 2);
    const cast = rec.cast.filter(([id]) => dfPeople.get(id) >= 2);
    const kws = rec.kws.filter(([id]) => dfKw.get(id) >= 3);
    for (const [id, name] of [...dirs, ...cast]) people[id] = name;
    for (const [id, name] of kws) kw[id] = name;
    feats[rec.key] = [dirs.map((x) => x[0]), cast.map((x) => x[0]), kws.map((x) => x[0])];
    const alias = rec.alias && rec.alias !== rec.title && rec.alias !== rec.orig ? rec.alias : '';
    const row = [rec.key, c.tnum, rec.title, rec.orig === rec.title ? '' : rec.orig, c.year, c.r10, c.votes,
      rec.pop, rec.poster, rec.g, rec.c, rec.rt, rec.lang, rec.date, alias];
    if (rec.type === 'tv') row.push(rec.se, rec.ep, rec.st);
    return row;
  });

  const built = new Date().toISOString();
  writeJson('catalog.json', {
    v: 1, built,
    source: { imdb: 'IMDb non-commercial datasets', tmdb: 'The Movie Database API' },
    filter: { minRatingExclusive: MIN_RATING10 / 10, minVotes: MIN_VOTES, years: [YEAR_FROM, YEAR_TO] },
    genres: GENRES,
    fields: ['id', 'imdb', 'title', 'orig', 'year', 'r10', 'votes', 'pop', 'poster', 'g', 'c', 'rt', 'lang', 'date', 'alias', 'se', 'ep', 'st'],
    counts: { movies, series },
    items: coreItems,
  });
  writeJson('catalog-features.json', { v: 1, built, people, kw, items: feats });

  // imdb-ratings.json — дельта-кодированный индекс рейтингов IMDb.
  const ids = [], r = [], v = [];
  let prev = 0;
  for (const [t, r10, votes] of index) { ids.push(t - prev); prev = t; r.push(r10); v.push(votes); }
  writeJson('imdb-ratings.json', { v: 1, built, minVotes: INDEX_MIN_VOTES, ids, r, v });

  const cacheFile = path.join(OUT, 'catalog-cache.json.gz');
  fs.writeFileSync(cacheFile + '.tmp', zlib.gzipSync(JSON.stringify({ v: 1, built, recs: cache.recs, skip: cache.skip }), { level: 9 }));
  fs.renameSync(cacheFile + '.tmp', cacheFile);
  log(`Готово: фильмов ${movies}, сериалов ${series}. Запросов TMDB: ${tmdbCalls}, ошибок: ${errors}.`);
}

main().catch((e) => { console.error('ОШИБКА:', e.message); process.exit(1); });
