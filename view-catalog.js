// Каталог: поиск, фильтры, подборки, постраничная подгрузка.
import { html, useState, useEffect, useMemo } from './lib.js';
import * as store from './store.js';
import { state } from './store.js';
import { catalog, query, PRESETS, SORTS, loadCatalog } from './catalog.js';
import { Card, Poster, Icon, Seg, Chip, Sheet, Empty, useStore, setParams, go, useInfinite, useMedia } from './ui.js';
import { GENRE_CODES, genreLabel, countryName, pl, fmtDate, debounce, stateMembers } from './util.js';

const RATINGS = [['', 'Любой (выше 6.0)'], ['6.5', 'от 6.5'], ['7', 'от 7.0'], ['7.5', 'от 7.5'], ['8', 'от 8.0'], ['8.5', 'от 8.5']];
const GROUPS = [['', 'Все страны'], ['g:europe', 'Европа'], ['g:asia', 'Азия'], ['g:russia', 'Россия и СССР']];

function readOpts(p) {
  const c = p.get('c') || '';
  return {
    q: p.get('q') || '',
    type: p.get('type') || '',
    g: (p.get('g') || '').split(',').filter(Boolean),
    y1: +p.get('y1') || 0,
    y2: +p.get('y2') || 0,
    r: p.get('r') || '',
    c: c.startsWith('g:') ? '' : c,
    cg: c.startsWith('g:') ? c.slice(2) : '',
    sort: p.get('sort') || 'rating',
    nw: p.get('nw') === '1',
    p: p.get('p') || '',
  };
}

export function CatalogView({ route }) {
  useStore();
  const o = readOpts(route.params);
  const wide = useMedia('(min-width: 1100px)');
  const [showFilters, setShowFilters] = useState(false);
  const [qLocal, setQLocal] = useState(o.q);
  const pushQ = useMemo(() => debounce((v) => setParams({ q: v, p: '' }), 250), []);
  useEffect(() => { if (o.q !== qLocal && document.activeElement?.type !== 'search') setQLocal(o.q); }, [o.q]);

  const exclude = useMemo(() => {
    if (!o.nw) return null;
    const seen = new Set();
    for (const e of state.data.entries.values()) if (stateMembers(e.watch_state).length) seen.add(e.title_id);
    return { has: (id) => seen.has(id), version: state.version };
  }, [o.nw, o.nw ? state.version : 0]);

  const results = useMemo(() => (catalog.status === 'ready'
    ? query({ q: o.q, type: o.type, g: o.g, y1: o.y1, y2: o.y2, r: o.r, c: o.c, cg: o.cg, sort: o.sort }, exclude)
    : []), [catalog.version, route.params.toString(), exclude]);
  const resetKey = route.params.toString();
  const [shown, sentinel] = useInfinite(results.length, 48, resetKey);
  const activeCount = [o.type, o.g.length, o.y1, o.y2, o.r, o.c || o.cg, o.nw].filter(Boolean).length;

  if (catalog.status === 'missing') {
    return html`<div class="wrap"><header class="page-head"><h1 class="h1">Каталог</h1></header>
      <${Empty} title="Каталог ещё не собран">
        Каталог фильмов и сериалов собирается из открытых данных IMDb и TMDB автоматически, в GitHub Actions.
        Запустите workflow «Каталог кино» по инструкции из README — первая сборка занимает около часа.
        Пока его нет, фильмы можно добавлять в «Хотим посмотреть» поиском по TMDB.
      </${Empty}></div>`;
  }
  if (catalog.status === 'error') {
    return html`<div class="wrap"><header class="page-head"><h1 class="h1">Каталог</h1></header>
      <${Empty} title="Каталог не загрузился" action=${html`<button class="btn" onClick=${() => loadCatalog(true)}><${Icon} n="refresh" />Повторить</button>`}>
        Проверьте соединение. Если ошибка повторяется — откройте приложение позже.</${Empty}></div>`;
  }

  const filters = html`<${Filters} o=${o} />`;
  return html`<div class="wrap">
    <header class="page-head">
      <h1 class="h1">Каталог</h1>
      ${catalog.status === 'ready' && html`<span class="count">${pl(catalog.counts.movies, ['фильм', 'фильма', 'фильмов'])} и ${pl(catalog.counts.series, ['сериал', 'сериала', 'сериалов'])} ${catalog.filter ? `${catalog.filter.years[0]}–${catalog.filter.years[1]} годов с рейтингом IMDb выше ${catalog.filter.minRatingExclusive.toFixed(1)}` : ''}${catalog.built ? `. Обновлён ${fmtDate(catalog.built)}` : ''}</span>`}
    </header>

    <div class="searchbox big" style="margin:12px 0 28px">
      <${Icon} n="search" />
      <input class="input" type="search" placeholder="Найти по названию" aria-label="Поиск по каталогу" value=${qLocal}
        onInput=${(e) => { setQLocal(e.target.value); pushQ(e.target.value); }} />
    </div>

    ${!o.q && html`<section aria-label="Подборки" style="margin-bottom:28px"><div class="presets">
      ${PRESETS.map((pr) => html`<${PresetTile} key=${pr.id} pr=${pr} active=${o.p === pr.id} />`)}
    </div></section>`}

    <div class="catalog-layout">
      ${wide && html`<aside class="filters side" aria-label="Фильтры">${filters}</aside>`}
      <div>
        <div class="toolbar" style="padding-top:0">
          ${!wide && html`<button class="btn" onClick=${() => setShowFilters(true)}><${Icon} n="filter" />Фильтры${activeCount ? ` (${activeCount})` : ''}</button>`}
          <span class="count">${catalog.status === 'ready' ? `Найдено: ${results.length.toLocaleString('ru-RU')}` : 'Загружаем каталог…'}</span>
          <label class="meta" style="margin-left:auto; display:flex; gap:8px; align-items:center">
            <span class=${wide ? '' : 'sr'}>Сортировка</span>
            <select class="select" style="width:auto" value=${o.sort} onChange=${(e) => setParams({ sort: e.target.value === 'rating' ? '' : e.target.value })}>
              ${Object.entries(SORTS).filter(([k]) => k !== 'title').map(([k, l]) => html`<option value=${k}>${l}</option>`)}
            </select>
          </label>
        </div>
        ${catalog.status !== 'ready' ? html`<div class="grid">${Array.from({ length: 12 }, () => html`<div class="card"><div class="poster skeleton" /><div class="skeleton" style="height:16px; width:70%" /></div>`)}</div>`
          : !results.length ? html`<${Empty} title="Ничего не нашлось">Попробуйте другое написание или снимите часть фильтров.</${Empty}>`
            : html`<div class=${`grid ${o.q ? '' : 'editorial'}`}>
              ${results.slice(0, shown).map((it, i) => html`<${Card} key=${it.id} v=${store.titleView(it.id)} eager=${i < 6} badges=${badges(it.id)} />`)}
            </div>
            <div ref=${sentinel} class="more">${shown < results.length && html`<span class="small">Загружаем ещё…</span>`}</div>`}
      </div>
    </div>
    ${showFilters && html`<${Sheet} title="Фильтры" onClose=${() => setShowFilters(false)}>${filters}
      <div class="form-actions"><button class="btn primary" onClick=${() => setShowFilters(false)}>Показать ${results.length.toLocaleString('ru-RU')}</button></div></${Sheet}>`}
  </div>`;
}

function badges(id) {
  const e = state.data.entries.get(id);
  if (!e) return null;
  const ms = stateMembers(e.watch_state);
  if (!ms.length) return null;
  return ms.map((m) => html`<i class=${m} title=${m === 'egor' ? 'Егор смотрел' : 'Катя смотрела'} />`);
}

function PresetTile({ pr, active }) {
  const items = useMemo(() => (catalog.status === 'ready' ? query(pr.q) : []), [catalog.version]);
  const apply = () => {
    if (active) { go('/catalog', {}, { replace: true }); return; }
    const q = pr.q;
    go('/catalog', { p: pr.id, type: q.type, g: q.g, y1: q.y1, y2: q.y2, c: q.cg ? `g:${q.cg}` : '', sort: q.sort }, { replace: true });
  };
  return html`<button class="preset" aria-pressed=${active} onClick=${apply}>
    <div class="preset-fan" aria-hidden="true">${items.slice(0, 3).map((it) => html`<${Poster} src=${it.poster} title=${it.title} size="w154" />`)}</div>
    <div><div class="t">${pr.title.split(/(\d{4}[-–]\S+)/).map((part, i) => (i % 2 ? html`<span class="nowrap">${part}</span>` : part))}</div><div class="n">${items.length ? pl(items.length, ['произведение', 'произведения', 'произведений']) : ''}${pr.note ? ` · ${pr.note}` : ''}</div></div>
  </button>`;
}

function Filters({ o }) {
  const [y1, setY1] = useState(o.y1 || '');
  const [y2, setY2] = useState(o.y2 || '');
  useEffect(() => {
    // Не перетираем то, что человек сейчас печатает.
    if (document.activeElement?.closest?.('.yearrange')) return;
    setY1(o.y1 || ''); setY2(o.y2 || '');
  }, [o.y1, o.y2]);
  const applyYears = () => {
    let a = +y1 || 0, b = +y2 || 0;
    if (a && b && a > b) [a, b] = [b, a];
    setParams({ y1: a || '', y2: b || '', p: '' });
  };
  const toggleGenre = (g) => setParams({ g: o.g.includes(g) ? o.g.filter((x) => x !== g) : [...o.g, g], p: '' });
  const country = o.cg ? `g:${o.cg}` : o.c;
  return html`<div class="filters">
    <div><h4>Тип</h4><${Seg} label="Тип" value=${o.type} onChange=${(x) => setParams({ type: x, p: '' })}
      options=${[{ value: '', label: 'Всё' }, { value: 'movie', label: 'Фильмы' }, { value: 'tv', label: 'Сериалы' }]} /></div>
    <div><h4>Годы выпуска</h4>
      <div class="yearrange">
        <input class="input" inputmode="numeric" placeholder="1990" aria-label="С года" value=${y1} onInput=${(e) => setY1(e.target.value)} onBlur=${applyYears} onKeyDown=${(e) => e.key === 'Enter' && applyYears()} />
        <span class="small">—</span>
        <input class="input" inputmode="numeric" placeholder="2026" aria-label="По год" value=${y2} onInput=${(e) => setY2(e.target.value)} onBlur=${applyYears} onKeyDown=${(e) => e.key === 'Enter' && applyYears()} />
      </div></div>
    <div><h4>Жанры</h4><div class="chips">${GENRE_CODES.filter((g) => g !== 'rea').map((g) => html`<${Chip} on=${o.g.includes(g)} onClick=${() => toggleGenre(g)}>${genreLabel(g)}</${Chip}>`)}</div></div>
    <label class="field"><span>Рейтинг IMDb</span>
      <select class="select" value=${o.r} onChange=${(e) => setParams({ r: e.target.value, p: '' })}>${RATINGS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></label>
    <label class="field"><span>Страна производства</span>
      <select class="select" value=${country} onChange=${(e) => setParams({ c: e.target.value, p: '' })}>
        ${GROUPS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}
        <option disabled>──────</option>
        ${catalog.countries.slice(0, 70).sort((a, b) => countryName(a.code).localeCompare(countryName(b.code), 'ru')).map((c) => html`<option value=${c.code}>${countryName(c.code)}</option>`)}
      </select></label>
    <div><${Chip} on=${o.nw} onClick=${() => setParams({ nw: o.nw ? '' : '1' })}>Оба ещё не смотрели</${Chip}></div>
    ${(o.type || o.g.length || o.y1 || o.y2 || o.r || country || o.nw) && html`<div><button class="btn quiet" onClick=${() => go('/catalog', { q: o.q, sort: o.sort === 'rating' ? '' : o.sort }, { replace: true })}>Сбросить фильтры</button></div>`}
  </div>`;
}
