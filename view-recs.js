// Советы: «Вам обоим», «Егору», «Кате», объяснения, калибровка вкуса.
import { html, useState, useEffect } from './lib.js';
import * as store from './store.js';
import { state } from './store.js';
import * as tmdb from './tmdb.js';
import { catalog, loadFeatures, features } from './catalog.js';
import {
  computeRecommendations, MIN_RATINGS, GOOD_RATINGS, markShown, calibrationSet, markUnseen, onLinks,
} from './recommender.js';
import { Poster, Imdb, Icon, Sheet, Seg, Rater, Empty, Spinner, openTitle, toast, useStore, setParams } from './ui.js';
import { NAMES, genreLabel, countryAdj, fmtScore, pl, WATCH_STATES } from './util.js';

const TABS = [
  { id: 'both', label: 'Вам обоим' },
  { id: 'egor', label: 'Егору' },
  { id: 'katya', label: 'Кате' },
];

export function useRecs() {
  useStore();
  const [res, setRes] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { loadFeatures(); return onLinks(() => setTick((t) => t + 1)); }, []);
  useEffect(() => {
    const t = setTimeout(() => setRes(computeRecommendations()), 30);
    return () => clearTimeout(t);
  }, [state.version, catalog.version, features.status, tick]);
  return res;
}

export function RecsView({ route }) {
  const res = useRecs();
  const tab = route.params.get('tab') || 'both';
  const [limit, setLimit] = useState(8);
  const [calib, setCalib] = useState(false);
  useEffect(() => setLimit(8), [tab]);
  const shownList = res?.lists?.[tab] || [];
  useEffect(() => { if (shownList.length) markShown(shownList.slice(0, limit).map((r) => r.id)); }, [tab, limit, shownList.length]);

  const head = html`<header class="page-head">
    <h1 class="h1">Советы</h1>
    <p class="lede">Подбираем по вашим оценкам: жанры, темы, режиссёры, актёры, страны и сходство с тем, что вам понравилось. Чем больше оценок, тем точнее.</p>
  </header>`;

  if (catalog.status === 'missing') return html`<div class="wrap">${head}<${Empty} title="Нужен каталог">Советы выбираются из каталога, а он ещё не собран. Инструкция — в README.</${Empty}></div>`;
  if (!res || res.status === 'loading') return html`<div class="wrap">${head}<div style="padding:40px 0"><${Spinner} /> <span class="muted">Подбираем…</span></div></div>`;

  const counts = res.counts;
  const list = res.lists[tab] || [];
  const needFor = tab === 'both' ? ['egor', 'katya'].filter((m) => counts[m] < MIN_RATINGS) : (counts[tab] < MIN_RATINGS ? [tab] : []);
  const weakFor = tab === 'both' ? ['egor', 'katya'].filter((m) => counts[m] < GOOD_RATINGS) : (counts[tab] < GOOD_RATINGS ? [tab] : []);

  return html`<div class="wrap">
    ${head}
    <div class="tabs" role="tablist" style="margin-top:20px">
      ${TABS.map((t) => html`<button role="tab" aria-selected=${tab === t.id} onClick=${() => setParams({ tab: t.id === 'both' ? '' : t.id })}>${t.label}
        ${res.lists[t.id] && html`<span class="tabcount">${Math.min(res.lists[t.id].length, 30)}</span>`}</button>`)}
    </div>

    ${weakFor.length > 0 && html`<div class="notice" style="margin-top:24px">
      <b>${needFor.length ? 'Пока мало оценок для советов.' : 'Советы пока приблизительные.'}</b>
      <span>${weakFor.map((m) => `${NAMES[m]}: ${pl(counts[m], ['оценка', 'оценки', 'оценок'])}`).join(', ')}. Для уверенных рекомендаций нужно хотя бы ${GOOD_RATINGS} у каждого${tab !== 'both' ? '' : ''}. Быстрее всего — оценить известные фильмы, которые вы уже видели.</span>
      <div class="progress"><i style=${`width:${Math.min(100, (Math.min(...weakFor.map((m) => counts[m])) / GOOD_RATINGS) * 100)}%`} /></div>
      <div><button class="btn" onClick=${() => setCalib(true)}><${Icon} n="star" />Быстро оценить знакомое</button></div>
    </div>`}

    ${needFor.length ? html`<${Empty} title=${tab === 'both' ? 'Нужны оценки обоих' : `Нужны оценки ${tab === 'egor' ? 'Егора' : 'Кати'}`}>
        Чтобы советовать честно, а не наугад, нужно хотя бы ${MIN_RATINGS} оценки${tab === 'both' ? ' у каждого' : ''}. Сейчас: ${needFor.map((m) => `${NAMES[m]} — ${counts[m]}`).join(', ')}.</${Empty}>`
      : !list.length ? html`<${Empty} title="Подходящего не осталось">Всё подходящее уже в списке, просмотрено или отклонено. Оцените ещё несколько фильмов — профиль обновится.</${Empty}>`
        : html`<div class="recs">${list.slice(0, limit).map((r) => html`<${RecItem} key=${r.id} r=${r} tab=${tab} />`)}</div>
          ${limit < Math.min(list.length, 30) && html`<div class="more"><button class="btn" onClick=${() => setLimit(limit + 8)}>Показать ещё</button></div>`}`}

    <${TasteProfiles} res=${res} />
    ${calib && html`<${CalibrationSheet} onClose=${() => setCalib(false)} />`}
  </div>`;
}

function RecItem({ r, tab }) {
  const v = store.titleView(r.id);
  const [d, setD] = useState(null);
  const [full, setFull] = useState(false);
  const [seen, setSeen] = useState(false);
  useEffect(() => { let a = true; tmdb.details(r.id).then((x) => a && setD(x), () => a && setD({ error: true })); return () => { a = false; }; }, [r.id]);
  if (!v) return null;
  const add = () => {
    const id = store.ensureTitle(r.id);
    if (d && !d.error) store.enrichTitle(id, d);
    store.addToWatchlist(id, { suggested_by: tab === 'both' ? 'both' : tab });
    toast(`«${v.title}» — в «Хотим посмотреть»`, { action: () => store.removeFromWatchlist(id) });
  };
  const dismiss = () => {
    const id = store.ensureTitle(r.id);
    const undo = store.dismiss(id, tab);
    toast('Больше не предложим', { action: undo });
  };
  const desc = d && !d.error ? d.overview : '';
  return html`<article class="rec" data-id=${r.id}>
    <div class="rec-poster" onClick=${() => openTitle(r.id)} role="link" tabindex="0" aria-label=${`Открыть «${v.title}»`} onKeyDown=${(e) => e.key === 'Enter' && openTitle(r.id)}>
      <${Poster} src=${v.poster} title=${v.title} size="w500" sizes="(max-width: 760px) 96px, 260px" />
    </div>
    <div class="rec-head">
      <h2 class="rec-title" onClick=${() => openTitle(r.id)}>${v.title}</h2>
      <div class="card-meta" style="font-size:var(--t-s)">
        <span class="num">${v.year}</span><${Imdb} r=${v.imdb} />
        <span>${v.genres.slice(0, 3).map((g) => genreLabel(g).toLowerCase()).join(', ')}</span>
        <span>${v.type === 'tv' ? 'сериал' : 'фильм'}</span>
      </div>
    </div>
    <div class="rec-body">
      <p class="rec-why">${r.why}</p>
      ${r.caution && html`<p class="rec-caution">${r.caution}</p>`}
      <div class="rec-pred">
        ${r.pred.egor !== null && html`<span class="pred egor">Егору <b>≈ ${fmtScore(r.pred.egor, 1)}</b></span>`}
        ${r.pred.katya !== null && html`<span class="pred katya">Кате <b>≈ ${fmtScore(r.pred.katya, 1)}</b></span>`}
        <span class="small">уверенность ${r.confidenceLabel}</span>
      </div>
      ${r.partnerSeen && html`<p class="small" style="margin:0">${NAMES[r.partnerSeen.member]} уже ${r.partnerSeen.member === 'katya' ? 'видела' : 'видел'} — ${fmtScore(r.partnerSeen.score)}.</p>`}
      ${d === null ? html`<div class="skeleton" style="height:60px; max-width:40em" />`
        : desc ? html`<p class=${`rec-desc ${full ? '' : 'clamp'}`}>${desc}</p>
            ${!full && desc.length > 260 && html`<div><button class="btn quiet sm" onClick=${() => setFull(true)}>Читать полностью</button></div>`}
            ${d.overviewLang && d.overviewLang !== 'ru' && html`<p class="small" style="margin:0">Русского описания в TMDB нет.</p>`}`
          : html`<p class="small">${d.error ? 'Описание загрузится, когда будет связь с TMDB.' : 'В TMDB нет описания.'}</p>`}
      <div class="rec-actions">
        <button class="btn primary" onClick=${add}><${Icon} n="plus" />Хотим посмотреть</button>
        <button class="btn" onClick=${() => setSeen(true)}><${Icon} n="eye" />Уже смотрели</button>
        <button class="btn quiet" onClick=${() => { openTitle(r.id); setTimeout(() => document.getElementById('similar')?.scrollIntoView({ behavior: 'smooth' }), 500); }}>Похожие</button>
        <button class="btn quiet" onClick=${dismiss}>Не предлагать</button>
      </div>
    </div>
    ${seen && html`<${SeenRateSheet} id=${r.id} title=${v.title} onClose=${() => setSeen(false)} />`}
  </article>`;
}

export function SeenRateSheet({ id, title, onClose }) {
  useStore();
  const tid = state.data.titles.has(id) ? id : null;
  const e = store.getEntry(id);
  const [who, setWho] = useState(e.watch_state === 'none' ? 'together' : e.watch_state);
  const ensure = () => store.ensureTitle(tid || id);
  const members = who === 'together' ? ['egor', 'katya'] : [who];
  const done = () => {
    const t = ensure();
    if (store.getEntry(t).watch_state === 'none' || store.allowedStates(t).includes(who)) store.setWatchState(t, who);
    toast(`«${title}» — в «Просмотрено»`);
    onClose();
  };
  return html`<${Sheet} title=${`Уже смотрели «${title}»`} onClose=${onClose}>
    <${Seg} label="Кто смотрел" value=${who} onChange=${setWho} options=${['together', 'egor', 'katya'].map((x) => ({ value: x, label: WATCH_STATES[x] }))} />
    <p class="small" style="margin:0">Оценки необязательны, но именно они учат советы.</p>
    <div>${members.map((m) => html`<${Rater} key=${m} member=${m} value=${store.scoreOf(id, m) === null ? null : +store.scoreOf(id, m)} onCommit=${(val) => store.setRating(ensure(), m, val)} />`)}</div>
    <div class="form-actions"><button class="btn primary" onClick=${done}>Готово</button></div>
  </${Sheet}>`;
}

// ── Калибровка ────────────────────────────────────────────────────────
export function CalibrationSheet({ onClose }) {
  useStore();
  const [member, setMember] = useState(state.member);
  const [queue, setQueue] = useState(() => calibrationSet(state.member, 30));
  const [done, setDone] = useState(0);
  const [picked, setPicked] = useState(null);
  useEffect(() => { setQueue(calibrationSet(member, 30)); }, [member]);
  const cur = queue[0];
  const next = () => { setPicked(null); setQueue((q) => q.slice(1)); };
  const rate = (score) => {
    setPicked(score);
    const id = store.ensureTitle(cur.id);
    store.setRating(id, member, score, { calibration: true });
    setDone((n) => n + 1);
    setTimeout(next, 260);
  };
  const skip = () => { markUnseen(member, cur.id); next(); };
  return html`<${Sheet} title="Быстрая оценка" onClose=${onClose} wide>
    <div style="display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; align-items:center">
      <${Seg} label="Кто оценивает" value=${member} onChange=${setMember} options=${[{ value: 'egor', label: 'Оценивает Егор' }, { value: 'katya', label: 'Оценивает Катя' }]} />
      <span class="meta">Оценено сейчас: ${done} · всего у ${member === 'egor' ? 'Егора' : 'Кати'}: ${[...state.data.ratings.values()].filter((r) => r.member === member && r.score !== null).length}</span>
    </div>
    ${!cur ? html`<p class="lede">Известные фильмы закончились. Можно оценивать то, что найдёте в каталоге.</p>` : html`<div class="calib">
      <div class="calib-card">
        <${Poster} src=${cur.poster} title=${cur.title} eager size="w342" />
        <div style="display:grid; gap:10px">
          <h3 class="h2">${cur.title}</h3>
          <div class="card-meta" style="font-size:var(--t-s)"><span class="num">${cur.year}</span><${Imdb} r=${cur.r} /><span>${cur.genres.slice(0, 2).map((g) => genreLabel(g).toLowerCase()).join(', ')}</span></div>
          ${cur.orig && html`<p class="meta" style="margin:0">${cur.orig}</p>`}
          <p class="small" style="margin:0">Если смотрели — поставьте оценку. Фильм попадёт в «Просмотрено» без даты.</p>
        </div>
      </div>
      <div class="quick" role="group" aria-label="Оценка">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => html`<button class=${picked === n ? 'on' : ''} onClick=${() => rate(n)}>${n}</button>`)}</div>
      <div class="form-actions" style="justify-content:space-between">
        <button class="btn" onClick=${skip}>${member === 'egor' ? 'Не смотрел' : 'Не смотрела'}</button>
        <button class="btn quiet" onClick=${onClose}>Хватит на сегодня</button>
      </div>
    </div>`}
  </${Sheet}>`;
}

// ── Что приложение знает о вкусах ─────────────────────────────────────
function TasteProfiles({ res }) {
  const a = res.agreement;
  return html`<section class="section">
    <div class="section-head"><h2 class="h2">Что мы знаем о ваших вкусах</h2></div>
    ${a.n >= 3 && html`<p class="lede" style="margin-bottom:24px">Вы оба оценили ${pl(a.n, ['произведение', 'произведения', 'произведений'])}; в среднем ваши оценки расходятся на ${fmtScore(a.mad, 1)} балла.
      ${a.rho > 0.5 ? 'Вкусы во многом совпадают.' : a.rho > 0.15 ? 'Вкусы совпадают частично — это учитывается в советах.' : 'Вкусы заметно расходятся — советы для каждого подбираются отдельно.'}</p>`}
    <div class="taste">${['egor', 'katya'].map((m) => {
      const p = res.profiles[m];
      if (p.n < MIN_RATINGS) return html`<div class=${`taste-card ${m}`}><h3 class="h3">${NAMES[m]}</h3><p class="muted">Пока ${pl(p.n, ['оценка', 'оценки', 'оценок'])} — слишком мало для выводов.</p></div>`;
      return html`<div class=${`taste-card ${m}`}>
        <h3 class="h3">${NAMES[m]}</h3>
        <dl>
          <dt>Оценок</dt><dd>${p.n}, в среднем ${fmtScore(p.mean, 1)}${p.style.length ? ` — ${p.style.join(', ')}` : ''}</dd>
          ${p.loved.length > 0 && html`<dt>Любимые жанры</dt><dd>${p.loved.map((g) => `${genreLabel(g.code).toLowerCase()} (${fmtScore(g.average, 1)})`).join(', ')}</dd>`}
          ${p.disliked.length > 0 && html`<dt>Не близки</dt><dd>${p.disliked.map((g) => `${genreLabel(g.code).toLowerCase()} (${fmtScore(g.average, 1)})`).join(', ')}</dd>`}
          ${p.themes.length > 0 && html`<dt>Темы</dt><dd>${p.themes.join(', ')}</dd>`}
          ${p.directors.length > 0 && html`<dt>Режиссёры</dt><dd>${p.directors.map((x) => `${x.name} (${fmtScore(x.average, 1)})`).join(', ')}</dd>`}
          ${p.actors.length > 0 && html`<dt>Актёры</dt><dd>${p.actors.map((x) => `${x.name} (${fmtScore(x.average, 1)})`).join(', ')}</dd>`}
          ${p.countries.length > 0 && html`<dt>Страны</dt><dd>${p.countries.map((x) => `${countryAdj(x.code)} (${fmtScore(x.average, 1)})`).join(', ')}</dd>`}
          ${p.decades.length > 0 && html`<dt>Десятилетие</dt><dd>${p.decades.map((x) => `${x.text} (${fmtScore(x.average, 1)})`).join(', ')}</dd>`}
        </dl>
      </div>`;
    })}</div>
  </section>`;
}
