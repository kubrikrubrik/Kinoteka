// ════════════════════════════════════════════════════════════════════
//  Рекомендательная система Cinéma.
//
//  Гибрид из трёх сигналов, считается на устройстве:
//  1. Вкусовой профиль каждого: насколько выше или ниже своей обычной
//     оценки человек ставит жанрам, режиссёрам, актёрам, странам,
//     десятилетиям, темам (ключевые слова TMDB) — с поправкой на мало данных.
//  2. Сходство с конкретными оценёнными фильмами (kNN): атмосфера и стиль
//     через темы, режиссёров, актёров, язык, а также связи «зрителям этого
//     фильма нравится и тот» из рекомендаций TMDB — это ловит похожие
//     по духу фильмы разных жанров.
//  3. Оценка партнёра, если он уже видел фильм, с учётом того, насколько
//     ваши вкусы вообще совпадают.
//  Плюс слабая поправка на рейтинг IMDb. Оценки нормируются по манере
//  оценивания: «8» у строгого и у щедрого значат разное.
// ════════════════════════════════════════════════════════════════════
import { state, scoreOf, titleView, isDismissed } from './store.js';
import { catalog, features } from './catalog.js';
import * as tmdb from './tmdb.js';
import {
  GENRES, MEMBERS, NAMES, NAMES_GEN, other, stateMembers, keywordRu, countryAdj,
  avg, clamp, fmtScore, todayKey,
} from './util.js';

const GROUPS = {
  g: { K: 2, alpha: 0.9, beta: 0.5 },   // жанр
  k: { K: 3, alpha: 0.7, beta: 1.0 },   // тема (ключевое слово)
  p: { K: 1.5, alpha: 0.6, beta: 1.6 }, // режиссёр / автор сериала
  a: { K: 2, alpha: 0.45, beta: 0.7 },  // актёр
  c: { K: 2, alpha: 0.3, beta: 0.4 },   // страна
  d: { K: 2, alpha: 0.25, beta: 0.4 },  // десятилетие
  l: { K: 2, alpha: 0.3, beta: 0.5 },   // язык оригинала
  t: { K: 3, alpha: 0.15, beta: 0.3 },  // фильм / сериал
};

// ── Модель признаков каталога ─────────────────────────────────────────
const M = { key: null, fid: new Map(), names: [], group: [], df: [], idf: null, itemF: [], itemNorm: null, post: null, idx: new Map() };

function fidFor(name) {
  let id = M.fid.get(name);
  if (id === undefined) {
    id = M.names.length;
    M.fid.set(name, id);
    M.names.push(name);
    M.group.push(name[0]);
    M.df.push(0);
  }
  return id;
}

function namesOf({ genres, countries, year, dirs, cast, kw, lang, type }) {
  const out = [];
  for (const g of genres || []) out.push('g:' + g);
  for (const c of (countries || []).slice(0, 2)) out.push('c:' + c);
  if (year) out.push('d:' + Math.floor(year / 10) * 10);
  for (const p of dirs || []) out.push('p:' + p);
  for (const a of (cast || []).slice(0, 5)) out.push('a:' + a);
  for (const k of kw || []) out.push('k:' + k);
  if (lang) out.push('l:' + lang);
  if (type) out.push('t:' + type);
  return out;
}

function catalogFeatureNames(it) {
  const f = features.items.get(it.id);
  return namesOf({ genres: it.genres, countries: it.countries, year: it.year, dirs: f?.dirs, cast: f?.cast, kw: f?.kw, lang: it.lang, type: it.type });
}

function rowFeatureNames(row, it) {
  if (!row) return it ? catalogFeatureNames(it) : [];
  const f = it ? features.items.get(it.id) : null;
  const dirs = row.directors?.length ? row.directors.map((d) => d.id) : f?.dirs;
  const cast = row.cast_top?.length ? row.cast_top.map((d) => d.id) : f?.cast;
  const kw = row.keywords?.length ? row.keywords : f?.kw;
  return namesOf({
    genres: row.genres?.length ? row.genres : it?.genres, countries: row.countries?.length ? row.countries : it?.countries,
    year: row.year || it?.year, dirs, cast, kw, lang: row.original_language || it?.lang, type: row.media_type,
  });
}

function buildModel() {
  const key = `${catalog.version}|${features.status}|${catalog.items.length}`;
  if (M.key === key) return;
  M.key = key; M.fid = new Map(); M.names = []; M.group = []; M.df = []; M.itemF = []; M.idx = new Map();
  for (let i = 0; i < catalog.items.length; i++) {
    const it = catalog.items[i];
    const fids = Int32Array.from(catalogFeatureNames(it).map(fidFor));
    for (const f of fids) M.df[f]++;
    M.itemF.push(fids);
    M.idx.set(it.id, i);
  }
  const N = Math.max(1, catalog.items.length);
  M.idf = new Float32Array(M.names.length + 4096);
  for (let f = 0; f < M.names.length; f++) M.idf[f] = Math.log(1 + N / Math.max(1, M.df[f]));
  M.itemNorm = new Float32Array(catalog.items.length);
  for (let i = 0; i < M.itemF.length; i++) {
    let s = 0;
    for (const f of M.itemF[i]) s += weight(f) ** 2;
    M.itemNorm[i] = Math.sqrt(s) || 1;
  }
  // Инвертированный индекс по редким признакам (для поиска похожих).
  const lists = new Map();
  for (let i = 0; i < M.itemF.length; i++) {
    for (const f of M.itemF[i]) {
      if (M.df[f] > 2500) continue;
      let l = lists.get(f);
      if (!l) lists.set(f, (l = []));
      l.push(i);
    }
  }
  M.post = lists;
}

function idfOf(f) {
  if (f >= M.idf.length) return 3;
  return M.idf[f] || Math.log(1 + Math.max(1, catalog.items.length));
}
const weight = (f) => GROUPS[M.group[f]].beta * idfOf(f);

// ── Профили вкуса ─────────────────────────────────────────────────────
function ratedItems(member) {
  const out = [];
  for (const r of state.data.ratings.values()) {
    if (r.member !== member || r.score === null || r.score === undefined) continue;
    const row = state.data.titles.get(r.title_id);
    const it = catalog.byId.get(r.title_id);
    if (!row && !it) continue;
    const fids = rowFeatureNames(row, it).map(fidFor);
    let norm = 0;
    for (const f of fids) norm += weight(f) ** 2;
    out.push({ id: r.title_id, score: +r.score, fids, norm: Math.sqrt(norm) || 1, row, it });
  }
  return out;
}

function buildProfile(member) {
  const items = ratedItems(member);
  const scores = items.map((x) => x.score);
  const n = items.length;
  const mu = n ? avg(scores) : 7;
  const sdRaw = n > 1 ? Math.sqrt(scores.reduce((a, s) => a + (s - mu) ** 2, 0) / (n - 1)) : 1.5;
  const sd = clamp(sdRaw, 0.9, 3);
  const sum = new Map(), cnt = new Map(), raw = new Map();
  for (const x of items) {
    x.dev = clamp((x.score - mu) / sd, -2.5, 2.5);
    for (const f of new Set(x.fids)) {
      sum.set(f, (sum.get(f) || 0) + x.dev);
      cnt.set(f, (cnt.get(f) || 0) + 1);
      raw.set(f, (raw.get(f) || 0) + x.score);
    }
  }
  const W = new Map();
  for (const [f, s] of sum) W.set(f, s / (cnt.get(f) + GROUPS[M.group[f]].K));
  const sorted = scores.slice().sort((a, b) => a - b);
  const pct = (q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] : 7);
  // Инвертированный индекс по оценённым — для быстрого kNN.
  const post = new Map();
  items.forEach((x, i) => { for (const f of new Set(x.fids)) { let l = post.get(f); if (!l) post.set(f, (l = [])); l.push(i); } });
  return { member, items, n, mu, sd, sdRaw, W, cnt, raw, post, p90: Math.max(mu + 0.5, pct(0.9)), p10: Math.min(mu - 0.5, pct(0.1)), byId: new Map(items.map((x) => [x.id, x])) };
}

function profileScore(P, fids) {
  // Один проход: суммы весов, число признаков и «известность» по группам.
  const sums = {}, ns = {}, known = {};
  for (const f of fids) {
    const g = M.group[f];
    ns[g] = (ns[g] || 0) + 1;
    const v = P.W.get(f);
    if (v !== undefined) {
      sums[g] = (sums[g] || 0) + v;
      known[g] = (known[g] || 0) + Math.min(1, P.cnt.get(f) / 3);
    }
  }
  let z = 0, a = 0, evidence = 0;
  for (const g in ns) {
    const G = GROUPS[g];
    z += G.alpha * Math.tanh((sums[g] || 0) / Math.sqrt(ns[g]));
    a += G.alpha;
    evidence += G.alpha * Math.min(1, (known[g] || 0) / Math.min(ns[g], 3));
  }
  return { z: a ? z / a : 0, evidence: a ? evidence / a : 0 };
}

function knn(P, fids, candId, links) {
  const dots = new Map();
  for (const f of new Set(fids)) {
    const l = P.post.get(f);
    if (!l) continue;
    const ww = weight(f) ** 2;
    for (const i of l) dots.set(i, (dots.get(i) || 0) + ww);
  }
  let cnorm = 0;
  for (const f of fids) cnorm += weight(f) ** 2;
  cnorm = Math.sqrt(cnorm) || 1;
  const sims = [];
  for (const [i, dot] of dots) {
    let s = dot / (cnorm * P.items[i].norm);
    if (links.get(P.items[i].id)?.has(candId)) s = Math.min(1, s + 0.25);
    if (s > 0.08) sims.push([i, s]);
  }
  for (const [ratedId, set] of links) {
    if (!set.has(candId)) continue;
    const x = P.byId.get(ratedId);
    if (x && !dots.has(P.items.indexOf(x))) sims.push([P.items.indexOf(x), 0.3]);
  }
  sims.sort((a, b) => b[1] - a[1]);
  const top = sims.slice(0, 12);
  let num = 0, den = 0.3;
  for (const [i, s] of top) { num += s * P.items[i].dev; den += s; }
  const best = top.filter(([i]) => P.items[i].dev > 0.2).sort((a, b) => b[1] * P.items[b[0]].dev - a[1] * P.items[a[0]].dev)[0];
  return { z: num / den, mass: top.reduce((a, [, s]) => a + s, 0), best: best ? { item: P.items[best[0]], sim: best[1] } : null };
}

function agreement(PE, PK) {
  const pairs = [];
  for (const x of PE.items) { const y = PK.byId.get(x.id); if (y) pairs.push([x.score, y.score]); }
  const n = pairs.length;
  let rho = 0;
  if (n >= 3) {
    const mx = avg(pairs.map((p) => p[0])), my = avg(pairs.map((p) => p[1]));
    let sxy = 0, sxx = 0, syy = 0;
    for (const [a, b] of pairs) { sxy += (a - mx) * (b - my); sxx += (a - mx) ** 2; syy += (b - my) ** 2; }
    rho = sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
  }
  const shrunk = (rho * n + 0.3 * 4) / (n + 4);
  const mad = n ? avg(pairs.map(([a, b]) => Math.abs(a - b))) : null;
  return { n, rho, shrunk, mad };
}

// ── TMDB-связи «похожим зрителям нравится» для любимых фильмов ───────
const links = new Map(); // ratedId → Set(keys)
let linksVersion = 0, linksPending = false;
async function loadLinks(profiles) {
  if (linksPending || !tmdb.hasToken() || !navigator.onLine) return;
  const liked = [];
  for (const P of profiles) for (const x of P.items) if (x.dev > 0.6 && /^[mt]\d+$/.test(x.id) && !links.has(x.id)) liked.push(x);
  liked.sort((a, b) => b.dev - a.dev);
  const batch = [...new Map(liked.map((x) => [x.id, x])).values()].slice(0, 14);
  if (!batch.length) return;
  linksPending = true;
  for (const x of batch) {
    try { links.set(x.id, new Set(await tmdb.recommendations(x.id))); }
    catch { links.set(x.id, new Set()); }
  }
  linksPending = false;
  linksVersion++;
  linkListeners.forEach((fn) => fn());
}
const linkListeners = new Set();
export const onLinks = (fn) => { linkListeners.add(fn); return () => linkListeners.delete(fn); };

// ── Показы: чтобы одни и те же советы не висели неделями ──────────────
function impressions() { try { return JSON.parse(localStorage.getItem('cinema-impr') || '{}'); } catch { return {}; } }
export function markShown(ids) {
  const imp = impressions();
  const day = todayKey();
  for (const id of ids) {
    const r = imp[id] || { days: 0, last: '' };
    if (r.last !== day) { r.days++; r.last = day; }
    imp[id] = r;
  }
  const keys = Object.keys(imp);
  if (keys.length > 3000) keys.sort((a, b) => (imp[a].last < imp[b].last ? -1 : 1)).slice(0, 1000).forEach((k) => delete imp[k]);
  try { localStorage.setItem('cinema-impr', JSON.stringify(imp)); } catch { /* ignore */ }
}

// ── Главный расчёт ────────────────────────────────────────────────────
export const MIN_RATINGS = 3;      // меньше — рекомендаций нет совсем
export const GOOD_RATINGS = 15;    // меньше — честно предупреждаем о малой точности

let cache = { sig: null, result: null };

function signature() {
  let s = `${catalog.version}|${features.status}|${linksVersion}|`;
  let maxR = '', maxE = '';
  for (const r of state.data.ratings.values()) if (r.updated_at > maxR) maxR = r.updated_at;
  for (const e of state.data.entries.values()) if (e.updated_at > maxE) maxE = e.updated_at;
  return s + state.data.ratings.size + maxR + state.data.entries.size + maxE;
}

function predict(P, Q, agree, c, fids, prof) {
  const k = knn(P, fids, c.id, links);
  let zp = 0;
  const partnerScore = Q ? Q.byId.get(c.id)?.score ?? null : null;
  if (partnerScore !== null) zp = agree.shrunk * clamp((partnerScore - Q.mu) / Q.sd, -2.5, 2.5);
  const zq = clamp((c.r - 7.0) / 1.0, -1, 1.5) * 0.35;
  const z = 0.75 * prof.z + 0.7 * k.z + 0.6 * zp + zq;
  // Мягкий потолок: прогноз редко выше того, что человек обычно ставит любимому.
  let raw = P.mu + P.sd * z;
  if (raw > P.p90) raw = P.p90 + (raw - P.p90) * 0.35;
  if (raw < P.p10) raw = P.p10 - (P.p10 - raw) * 0.35;
  const pred = clamp(raw, 1, 10);
  const nF = 1 - Math.exp(-P.n / 10);
  let conf = nF * (0.35 + 0.35 * prof.evidence + 0.3 * Math.min(1, k.mass / 1.5));
  if (partnerScore !== null) conf = Math.min(1, conf + 0.1 * Math.abs(agree.shrunk));
  return { pred, conf, knn: k, partnerScore, zProfile: prof.z };
}

export function confLabel(c) { return c >= 0.55 ? 'высокая' : c >= 0.35 ? 'средняя' : 'низкая'; }

export function computeRecommendations() {
  const sig = signature();
  if (cache.sig === sig && cache.result) return cache.result;
  if (catalog.status !== 'ready') return { status: catalog.status === 'missing' ? 'no-catalog' : 'loading' };
  buildModel();
  const P = { egor: buildProfile('egor'), katya: buildProfile('katya') };
  const agree = agreement(P.egor, P.katya);
  loadLinks([P.egor, P.katya]);

  const imp = impressions();
  const day = todayKey();
  const fatigue = (id) => { const r = imp[id]; if (!r) return 0; return 0.12 * Math.min(4, r.days - (r.last === day ? 1 : 0)); };

  const eligible = (it, forWhom) => {
    const e = state.data.entries.get(it.id);
    if (it.r <= 6.0 || !it.poster) return false;
    if (e) {
      if (e.in_watchlist) return false;
      if (isDismissed(it.id, forWhom)) return false;
      const seen = stateMembers(e.watch_state);
      if (forWhom === 'both' ? seen.length > 0 : seen.includes(forWhom)) return false;
    }
    if (forWhom === 'both' ? MEMBERS.some((m) => P[m].byId.has(it.id)) : P[forWhom].byId.has(it.id)) return false;
    return true;
  };

  // Предотбор по профилю и качеству, плюс всё, что TMDB связал с любимыми фильмами.
  const linked = new Set();
  for (const s of links.values()) for (const k of s) linked.add(k);
  const pre = new Map();
  for (const m of MEMBERS) {
    if (P[m].n < MIN_RATINGS) continue;
    const scored = [];
    for (let i = 0; i < catalog.items.length; i++) {
      const it = catalog.items[i];
      if (!eligible(it, m)) continue;
      const pr = profileScore(P[m], M.itemF[i]);
      scored.push([i, pr.z + clamp((it.r - 7) / 1.5, -1, 1) * 0.25 + (linked.has(it.id) ? 0.5 : 0)]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    for (const [i] of scored.slice(0, 900)) pre.set(i, true);
  }

  const evals = new Map();
  for (const i of pre.keys()) {
    const it = catalog.items[i];
    const fids = M.itemF[i];
    const r = {};
    for (const m of MEMBERS) {
      if (P[m].n < MIN_RATINGS) continue;
      const prof = profileScore(P[m], fids);
      r[m] = predict(P[m], P[other(m)], agree, it, fids, prof);
    }
    evals.set(it.id, { it, i, r });
  }

  const pick = (forWhom, rank, exclude = new Set()) => {
    const pool = [];
    for (const ev of evals.values()) {
      if (exclude.has(ev.it.id) || !eligible(ev.it, forWhom)) continue;
      const s = rank(ev);
      if (s === null) continue;
      pool.push([ev, s - fatigue(ev.it.id)]);
    }
    pool.sort((a, b) => b[1] - a[1]);
    // Разнообразие (MMR): не выдавать десять одинаковых триллеров подряд.
    const chosen = [];
    const cand = pool.slice(0, 160);
    while (chosen.length < 30 && cand.length) {
      let bestIdx = 0, bestVal = -Infinity;
      for (let j = 0; j < cand.length; j++) {
        const [ev, s] = cand[j];
        let maxSim = 0;
        for (const c of chosen) maxSim = Math.max(maxSim, itemSim(ev.i, c.i));
        const v = s - 0.6 * maxSim;
        if (v > bestVal) { bestVal = v; bestIdx = j; }
      }
      chosen.push(cand.splice(bestIdx, 1)[0][0]);
    }
    return chosen;
  };

  const lists = {};
  const enough = (m) => P[m].n >= MIN_RATINGS;
  if (enough('egor') && enough('katya')) {
    lists.both = pick('both', (ev) => {
      const a = ev.r.egor.pred, b = ev.r.katya.pred;
      return 0.65 * Math.min(a, b) + 0.35 * (a + b) / 2 - 0.15 * Math.abs(a - b);
    }).map((ev) => decorate(ev, 'both', P, agree));
  }
  const bothTop = new Set((lists.both || []).slice(0, 12).map((x) => x.id));
  for (const m of MEMBERS) {
    if (!enough(m)) continue;
    lists[m] = pick(m, (ev) => ev.r[m].pred * (0.75 + 0.25 * ev.r[m].conf), bothTop).map((ev) => decorate(ev, m, P, agree));
  }

  const result = {
    status: 'ready',
    lists,
    counts: { egor: P.egor.n, katya: P.katya.n },
    profiles: { egor: summarize(P.egor, P.katya), katya: summarize(P.katya, P.egor) },
    agreement: agree,
  };
  cache = { sig, result };
  return result;
}

function itemSim(i, j) {
  const a = M.itemF[i], b = M.itemF[j];
  let dot = 0;
  for (const f of a) if (b.includes(f)) dot += weight(f) ** 2;
  return dot / (M.itemNorm[i] * M.itemNorm[j]);
}

// ── Объяснения ────────────────────────────────────────────────────────
function featureLabel(f) {
  const name = M.names[f];
  const g = name[0], v = name.slice(2);
  if (g === 'g') return GENRES[v] ? { kind: 'genre', code: v } : null;
  if (g === 'k') { const en = features.kw[v]; const ru = keywordRu(en); return ru ? { kind: 'kw', text: ru } : null; }
  if (g === 'p') return personName(v) ? { kind: 'dir', text: personName(v) } : null;
  if (g === 'a') return personName(v) ? { kind: 'actor', text: personName(v) } : null;
  if (g === 'c') return { kind: 'country', code: v };
  if (g === 'd') return { kind: 'decade', text: `${v}-е` };
  return null;
}
function personName(id) {
  if (features.people[id]) return features.people[id];
  for (const t of state.data.titles.values()) {
    for (const p of [...(t.directors || []), ...(t.cast_top || [])]) if (String(p.id) === String(id) && p.name) return p.name;
  }
  return null;
}

function topReasons(P, fids, minCnt = 2) {
  const out = [];
  for (const f of new Set(fids)) {
    const v = P.W.get(f);
    const n = P.cnt.get(f) || 0;
    if (v === undefined || n < minCnt) continue;
    const lab = featureLabel(f);
    if (!lab) continue;
    const average = P.raw.get(f) / n;
    out.push({ f, lab, v: v * GROUPS[M.group[f]].alpha, average, n });
  }
  return out.filter((x) => x.v > 0.05 && x.average >= P.mu).sort((a, b) => b.v - a.v);
}

const scoreTxt = (s) => fmtScore(s, 1);

function reasonPhrase(x, who) {
  const a = scoreTxt(x.average);
  switch (x.lab.kind) {
    case 'genre': return who ? `${NAMES[who]} ставит ${GENRES[x.lab.code].dat} в среднем ${a}` : GENRES[x.lab.code].acc;
    case 'dir': return who ? `фильмы ${x.lab.text} у ${NAMES_GEN[who]} в среднем на ${a}` : `работы ${x.lab.text}`;
    case 'actor': return who ? `с ${x.lab.text} ${NAMES[who]} оценивает фильмы в среднем на ${a}` : `фильмы с ${x.lab.text}`;
    case 'kw': return who ? `тема «${x.lab.text}» — ${who === 'katya' ? 'её' : 'его'} любимая` : `тему «${x.lab.text}»`;
    case 'country': return who ? `${countryAdj(x.lab.code)} у ${NAMES_GEN[who]} в среднем ${a}` : countryAdj(x.lab.code);
    case 'decade': return who ? `кино ${x.lab.text} — ${a} в среднем` : `кино ${x.lab.text}`;
    default: return '';
  }
}

function decorate(ev, forWhom, P, agree) {
  const { it, i } = ev;
  const fids = M.itemF[i];
  const pred = { egor: ev.r.egor?.pred ?? null, katya: ev.r.katya?.pred ?? null };
  const conf = { egor: ev.r.egor?.conf ?? 0, katya: ev.r.katya?.conf ?? 0 };
  let why = '', caution = '';
  const confidence = forWhom === 'both' ? Math.min(conf.egor, conf.katya) : conf[forWhom];

  if (forWhom === 'both') {
    const rE = topReasons(P.egor, fids), rK = topReasons(P.katya, fids);
    const shared = rE.filter((x) => rK.some((y) => y.f === x.f)).slice(0, 2);
    const parts = [];
    if (shared.length) parts.push(`вы оба высоко оцениваете ${shared.map((x) => reasonPhrase(x)).join(' и ')}`);
    const nE = ev.r.egor.knn.best, nK = ev.r.katya.knn.best;
    const near = nE && nK && nE.item.id === nK.item.id ? nE : (nE && (!nK || nE.sim >= nK.sim) ? nE : nK);
    if (near) {
      const t = titleView(near.item.id);
      const se = scoreOf(near.item.id, 'egor'), sk = scoreOf(near.item.id, 'katya');
      const sc = [se, sk].filter((x) => x !== null).map((x) => scoreTxt(+x)).join(' и ');
      if (t) parts.push(`по духу он близок к «${t.title}»${sc ? `, которому вы поставили ${sc}` : ''}`);
    }
    if (!parts.length) {
      const best = [...rE.slice(0, 1), ...rK.slice(0, 1)];
      if (best.length) parts.push(best.map((x) => reasonPhrase(x, x === rE[0] ? 'egor' : 'katya')).join(', а '));
    }
    why = parts.length ? `Мы думаем, это понравится вам обоим: ${parts.join(', а ')}.` : 'Совпадает с тем, что вы оба оцениваете выше обычного.';
    const lowM = pred.egor < pred.katya ? 'egor' : 'katya';
    if (Math.abs(pred.egor - pred.katya) >= 1.2) {
      const neg = negativeReason(P[lowM], fids);
      caution = neg ? `${NAMES[lowM]} может понравиться меньше: ${neg}.` : `${NAMES[lowM]} может понравиться меньше.`;
    }
  } else {
    const r = topReasons(P[forWhom], fids).slice(0, 2);
    const parts = r.map((x) => reasonPhrase(x, forWhom));
    const near = ev.r[forWhom].knn.best;
    if (near) {
      const t = titleView(near.item.id);
      if (t) parts.push(`похоже на «${t.title}» (${scoreTxt(near.item.score)})`);
    }
    const ps = ev.r[forWhom].partnerScore;
    const partner = other(forWhom);
    if (ps !== null && ps >= P[partner].mu) parts.unshift(`${NAMES[partner]} уже ${partner === 'katya' ? 'смотрела' : 'смотрел'} и ${partner === 'katya' ? 'поставила' : 'поставил'} ${scoreTxt(ps)}`);
    why = parts.length ? `${parts.slice(0, 3).join('; ')}.` : 'Близко к тому, что нравится, хотя явных совпадений пока мало.';
    why = why.charAt(0).toUpperCase() + why.slice(1);
  }
  if (confidence < 0.35) why = `Пока это догадка — данных мало. ${why}`;
  return {
    id: it.id, it, pred, conf, confidence, confidenceLabel: confLabel(confidence), why, caution,
    partnerSeen: forWhom !== 'both' && ev.r[forWhom].partnerScore !== null ? { member: other(forWhom), score: ev.r[forWhom].partnerScore } : null,
  };
}

function negativeReason(P, fids) {
  let worst = null;
  for (const f of new Set(fids)) {
    const v = P.W.get(f), n = P.cnt.get(f) || 0;
    if (v === undefined || n < 2 || v > -0.1) continue;
    const lab = featureLabel(f);
    if (!lab || lab.kind !== 'genre') continue;
    if (!worst || v < worst.v) worst = { v, lab, average: P.raw.get(f) / n };
  }
  if (!worst) return null;
  return `${GENRES[worst.lab.code].dat} ${P.member === 'katya' ? 'она' : 'он'} ставит в среднем ${scoreTxt(worst.average)}`;
}

// ── Что приложение знает о вкусах ────────────────────────────────────
function summarize(P, Q) {
  const byGroup = (g, minN = 2) => {
    const out = [];
    for (const [f, n] of P.cnt) {
      if (M.group[f] !== g || n < minN) continue;
      out.push({ f, n, average: P.raw.get(f) / n, w: P.W.get(f), lab: featureLabel(f) });
    }
    return out.filter((x) => x.lab);
  };
  const genres = byGroup('g').sort((a, b) => b.w - a.w);
  const style = [];
  if (P.n >= 5) {
    if (Q.n >= 5 && Math.abs(P.mu - Q.mu) >= 0.4) style.push(P.mu > Q.mu ? 'оценивает щедрее' : 'оценивает строже');
    if (P.sdRaw >= 1.9) style.push('использует всю шкалу');
    else if (P.sdRaw <= 1.0) style.push('ставит осторожно, без крайностей');
  }
  return {
    n: P.n,
    mean: P.n ? P.mu : null,
    loved: genres.filter((x) => x.w > 0.05).slice(0, 3).map((x) => ({ code: x.lab.code, average: x.average, n: x.n })),
    disliked: genres.filter((x) => x.w < -0.1).sort((a, b) => a.w - b.w).slice(0, 2).map((x) => ({ code: x.lab.code, average: x.average, n: x.n })),
    directors: byGroup('p').filter((x) => x.w > 0.1).sort((a, b) => b.w - a.w).slice(0, 2).map((x) => ({ name: x.lab.text, average: x.average })),
    actors: byGroup('a').filter((x) => x.w > 0.1).sort((a, b) => b.w - a.w).slice(0, 2).map((x) => ({ name: x.lab.text, average: x.average })),
    countries: byGroup('c').filter((x) => x.w > 0.05).sort((a, b) => b.w - a.w).slice(0, 2).map((x) => ({ code: x.lab.code, average: x.average })),
    decades: byGroup('d').sort((a, b) => b.w - a.w).slice(0, 1).map((x) => ({ text: x.lab.text, average: x.average })),
    themes: byGroup('k', 2).filter((x) => x.w > 0.1).sort((a, b) => b.w - a.w).slice(0, 3).map((x) => x.lab.text),
    style,
  };
}

// ── Похожие произведения ──────────────────────────────────────────────
export async function similarTo(id, limit = 12) {
  if (catalog.status !== 'ready') return [];
  buildModel();
  const row = state.data.titles.get(id);
  const it = catalog.byId.get(id);
  const fids = [...new Set(rowFeatureNames(row, it).map(fidFor))];
  let norm = 0;
  for (const f of fids) norm += weight(f) ** 2;
  norm = Math.sqrt(norm) || 1;
  const acc = new Map();
  for (const f of fids) {
    const l = M.post.get(f);
    if (!l) continue;
    const ww = weight(f) ** 2;
    for (const i of l) acc.set(i, (acc.get(i) || 0) + ww);
  }
  // Учитываем и частые признаки (жанр, язык) для уже найденных кандидатов.
  for (const [i] of acc) {
    for (const f of M.itemF[i]) if (M.df[f] > 2500 && fids.includes(f)) acc.set(i, acc.get(i) + weight(f) ** 2);
  }
  let tmdbRecs = new Set();
  try { if (/^[mt]\d+$/.test(id)) tmdbRecs = new Set(await tmdb.recommendations(id)); } catch { /* без сети — только по признакам */ }
  const scored = [];
  for (const [i, dot] of acc) {
    const c = catalog.items[i];
    if (c.id === id) continue;
    let s = dot / (norm * M.itemNorm[i]);
    if (tmdbRecs.has(c.id)) s += 0.3;
    scored.push([c, s]);
  }
  for (const k of tmdbRecs) {
    const c = catalog.byId.get(k);
    if (c && c.id !== id && !acc.has(M.idx.get(k))) scored.push([c, 0.3]);
  }
  scored.sort((a, b) => b[1] - a[1] || b[0].votes - a[0].votes);
  return scored.slice(0, limit).map(([c]) => c);
}

// ── Калибровка: известные фильмы, чтобы быстро набрать оценок ─────────
export function calibrationSet(member, count = 24) {
  if (catalog.status !== 'ready') return [];
  const seen = new Set();
  for (const r of state.data.ratings.values()) if (r.member === member && r.score !== null) seen.add(r.title_id);
  for (const e of state.data.entries.values()) {
    if (stateMembers(e.watch_state).includes(member) || e.in_watchlist) seen.add(e.title_id);
    if (e.dismissed_for === 'both' || e.dismissed_for === member) seen.add(e.title_id);
  }
  try { for (const id of JSON.parse(localStorage.getItem(`cinema-unseen-${member}`) || '[]')) seen.add(id); } catch { /* ignore */ }
  const pool = catalog.items.filter((it) => !seen.has(it.id) && it.votes >= 20000).slice(0, 1200);
  // Разнообразие: по жанру, десятилетию и стране, начиная с самых известных.
  const usedG = new Map(), usedD = new Map(), usedC = new Map();
  const out = [];
  for (const it of pool) {
    const g = it.genres[0] || 'x', d = Math.floor(it.year / 10), c = it.countries[0] || 'x';
    if ((usedG.get(g) || 0) >= 3 || (usedD.get(d) || 0) >= 7 || (usedC.get(c) || 0) >= (c === 'US' ? 10 : 4)) continue;
    usedG.set(g, (usedG.get(g) || 0) + 1);
    usedD.set(d, (usedD.get(d) || 0) + 1);
    usedC.set(c, (usedC.get(c) || 0) + 1);
    out.push(it);
    if (out.length >= count) break;
  }
  return out;
}
export function markUnseen(member, id) {
  try {
    const key = `cinema-unseen-${member}`;
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    if (!list.includes(id)) list.push(id);
    localStorage.setItem(key, JSON.stringify(list.slice(-2000)));
  } catch { /* ignore */ }
}

// Для главной: «сеанс дня» — устойчивый выбор на сегодня.
export function dailyPick(result) {
  const list = result?.lists?.both?.length ? result.lists.both : null;
  if (!list) return null;
  const top = list.slice(0, 5);
  let h = 0;
  for (const ch of todayKey()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return top[h % top.length];
}
