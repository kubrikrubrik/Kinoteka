// «Просмотрено»: вся наша история с фильтрами, и избранное.
import { html, useMemo } from './lib.js';
import * as store from './store.js';
import { state } from './store.js';
import { catalog } from './catalog.js';
import { Poster, Pair, Card, Icon, Seg, Empty, useStore, setParams, openTitle, useInfinite } from './ui.js';
import { GENRE_CODES, genreLabel, WATCH_STATES, fmtMonth, fmtScore, pl, MEMBERS, stateMembers } from './util.js';

const SORTS = { date: 'Дата просмотра', our: 'Наша оценка', egor: 'Оценка Егора', katya: 'Оценка Кати', diff: 'Разница во мнениях', title: 'Название' };
const MIN_OPTS = [['', 'любая'], ['none', 'без оценки'], ['5', 'от 5'], ['6', 'от 6'], ['7', 'от 7'], ['8', 'от 8'], ['9', 'от 9']];

export function watchedItems() {
  const out = [];
  for (const e of state.data.entries.values()) {
    if (e.watch_state === 'none') continue;
    const v = store.titleView(e.title_id);
    if (!v) continue;
    const egor = store.scoreOf(e.title_id, 'egor'), katya = store.scoreOf(e.title_id, 'katya');
    out.push({ v, e, egor: egor === null ? null : +egor, katya: katya === null ? null : +katya, our: store.ourScore(e.title_id) });
  }
  return out;
}

const passMin = (val, min) => (!min ? true : min === 'none' ? val === null : val !== null && val >= +min);

export function ArchiveView({ route }) {
  useStore();
  const p = route.params;
  const tab = p.get('tab') || 'all';
  const f = {
    year: p.get('year') || '', type: p.get('type') || '', g: p.get('g') || '', who: p.get('who') || '',
    e: p.get('e') || '', k: p.get('k') || '', o: p.get('o') || '', sort: p.get('sort') || 'date', fav: p.get('fav') || '',
  };
  const all = useMemo(watchedItems, [state.version, catalog.version]);
  const years = useMemo(() => [...new Set(all.filter((x) => x.e.watched_at).map((x) => x.e.watched_at.slice(0, 4)))].sort().reverse(), [all]);
  const genres = useMemo(() => GENRE_CODES.filter((g) => all.some((x) => x.v.genres.includes(g))), [all]);

  const list = useMemo(() => {
    const xs = all.filter((x) => (!f.year || (f.year === 'unknown' ? !x.e.watched_at : x.e.watched_at?.startsWith(f.year)))
      && (!f.type || x.v.type === f.type) && (!f.g || x.v.genres.includes(f.g))
      && (!f.who || x.e.watch_state === f.who)
      && passMin(x.egor, f.e) && passMin(x.katya, f.k) && (!f.o || (x.our !== null && x.our >= +f.o)));
    const num = (a) => (a === null ? -1 : a);
    const cmp = {
      date: (a, b) => (b.e.watched_at || '').localeCompare(a.e.watched_at || ''),
      our: (a, b) => num(b.our) - num(a.our),
      egor: (a, b) => num(b.egor) - num(a.egor),
      katya: (a, b) => num(b.katya) - num(a.katya),
      diff: (a, b) => (b.egor !== null && b.katya !== null ? Math.abs(b.egor - b.katya) : -1) - (a.egor !== null && a.katya !== null ? Math.abs(a.egor - a.katya) : -1),
      title: (a, b) => a.v.title.localeCompare(b.v.title, 'ru'),
    }[f.sort] || (() => 0);
    return xs.sort(cmp);
  }, [all, p.toString()]);

  const favs = useMemo(() => all.filter((x) => MEMBERS.some((m) => store.getRating(x.v.id, m)?.favorite))
    .filter((x) => !f.fav || (f.fav === 'both' ? MEMBERS.every((m) => store.getRating(x.v.id, m)?.favorite) : store.getRating(x.v.id, f.fav)?.favorite)), [all, f.fav]);

  const [shown, sentinel] = useInfinite(list.length, 60, p.toString());
  const groups = useMemo(() => {
    if (f.sort !== 'date') return [{ key: 'all', items: list.slice(0, shown) }];
    const out = [];
    for (const x of list.slice(0, shown)) {
      const key = x.e.watched_at ? x.e.watched_at.slice(0, 7) : 'unknown';
      let g = out[out.length - 1];
      if (!g || g.key !== key) out.push((g = { key, items: [] }));
      g.items.push(x);
    }
    return out;
  }, [list, shown, f.sort]);

  const set = (k) => (e) => setParams({ [k]: e.target ? e.target.value : e });
  const filtered = Object.entries(f).some(([k, v]) => v && k !== 'sort' && k !== 'fav');

  return html`<div class="wrap">
    <header class="page-head">
      <div class="row">
        <h1 class="h1">Просмотрено</h1>
        <a class="btn" href="#/stats"><${Icon} n="stats" />Статистика</a>
      </div>
      <span class="count">${pl(all.length, ['произведение', 'произведения', 'произведений'])}${filtered && tab === 'all' ? ` · показано ${list.length}` : ''}</span>
    </header>
    <div class="tabs" role="tablist">
      <button role="tab" aria-selected=${tab === 'all'} onClick=${() => setParams({ tab: '' })}>Вся история</button>
      <button role="tab" aria-selected=${tab === 'fav'} onClick=${() => setParams({ tab: 'fav' })}>Избранное</button>
    </div>

    ${tab === 'fav' ? html`
      <div class="toolbar"><${Seg} label="Чьё избранное" value=${f.fav} onChange=${set('fav')}
        options=${[{ value: '', label: 'Всё' }, { value: 'egor', label: 'Егора' }, { value: 'katya', label: 'Кати' }, { value: 'both', label: 'Общее' }]} /></div>
      ${favs.length ? html`<div class="wl-grid">${favs.map((x) => html`<${Card} key=${x.v.id} v=${x.v}
          badges=${MEMBERS.filter((m) => store.getRating(x.v.id, m)?.favorite).map((m) => html`<i class=${m} />`)} />`)}</div>`
        : html`<${Empty} title="Избранного пока нет">Отмечайте сердцем в карточке просмотренного фильма то, что особенно понравилось.</${Empty}>`}`
    : html`
      ${all.length > 0 && html`<div class="toolbar scroll" style="row-gap:12px">
        <select class="select" style="width:auto" aria-label="Год просмотра" value=${f.year} onChange=${set('year')}>
          <option value="">Все годы просмотра</option>${years.map((y) => html`<option value=${y}>Смотрели в ${y}</option>`)}<option value="unknown">Дата неизвестна</option></select>
        <${Seg} label="Тип" value=${f.type} onChange=${set('type')} options=${[{ value: '', label: 'Всё' }, { value: 'movie', label: 'Фильмы' }, { value: 'tv', label: 'Сериалы' }]} />
        <select class="select" style="width:auto" aria-label="Жанр" value=${f.g} onChange=${set('g')}><option value="">Все жанры</option>${genres.map((g) => html`<option value=${g}>${genreLabel(g)}</option>`)}</select>
        <select class="select" style="width:auto" aria-label="Кто смотрел" value=${f.who} onChange=${set('who')}><option value="">Кто угодно</option>
          ${['together', 'egor', 'katya'].map((s) => html`<option value=${s}>${WATCH_STATES[s]}</option>`)}</select>
        <label class="meta" style="display:flex; gap:6px; align-items:center"><span class="c-egor">Егор</span><select class="select" style="width:auto" value=${f.e} onChange=${set('e')}>${MIN_OPTS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></label>
        <label class="meta" style="display:flex; gap:6px; align-items:center"><span class="c-katya">Катя</span><select class="select" style="width:auto" value=${f.k} onChange=${set('k')}>${MIN_OPTS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></label>
        <label class="meta" style="display:flex; gap:6px; align-items:center">Наша<select class="select" style="width:auto" value=${f.o} onChange=${set('o')}>${MIN_OPTS.filter(([v]) => v !== 'none').map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></label>
        <label class="meta" style="display:flex; gap:6px; align-items:center; margin-left:auto">Сортировка<select class="select" style="width:auto" value=${f.sort} onChange=${(e) => setParams({ sort: e.target.value === 'date' ? '' : e.target.value })}>
          ${Object.entries(SORTS).map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select></label>
      </div>`}
      ${!all.length ? html`<${Empty} title="История пока пуста" action=${html`<a class="btn primary" href="#/recs">Оценить знакомые фильмы</a>`}>
          Всё, что вы оцените или отметите просмотренным, попадает сюда. Оценка одного из вас уже считается просмотром.</${Empty}>`
        : !list.length ? html`<${Empty} title="Ничего не подходит">Снимите часть фильтров.</${Empty}>`
          : groups.map((g) => html`<section class=${g.key === 'all' ? '' : 'month'} key=${g.key}>
              ${g.key !== 'all' && html`<div class="month-head"><h2 class="h3">${g.key === 'unknown' ? 'Дата неизвестна' : fmtMonth(`${g.key}-01T12:00:00`)}</h2><span class="count">${g.items.length}</span></div>`}
              ${g.items.map((x) => html`<${ArchRow} key=${x.v.id} x=${x} />`)}
            </section>`)}
      <div ref=${sentinel} />
    `}
  </div>`;
}

function ArchRow({ x }) {
  const { v, e } = x;
  return html`<button class="arch-row" onClick=${() => openTitle(v.id)}>
    <${Poster} src=${v.poster} title=${v.title} size="w154" />
    <div class="arch-main">
      <span class="arch-title">${v.title}</span>
      <span class="small">${[v.year, v.type === 'tv' ? 'сериал' : 'фильм', WATCH_STATES[e.watch_state].toLowerCase()].filter(Boolean).join(', ')}${stateMembers(e.watch_state).some((m) => store.getRating(v.id, m)?.favorite) ? ', в избранном' : ''}</span>
    </div>
    <div class="arch-scores"><${Pair} e=${x.egor} k=${x.katya} /></div>
    <span class="arch-our" aria-label=${`Наша оценка ${x.our === null ? 'нет' : fmtScore(x.our)}`}>${x.our === null ? '—' : fmtScore(x.our)}</span>
  </button>`;
}
