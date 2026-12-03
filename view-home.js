// Главная: сеанс дня, наша киножизнь одной фразой, советы, недавние оценки.
import { html, useState, useEffect, useMemo } from './lib.js';
import * as store from './store.js';
import { state } from './store.js';
import * as tmdb from './tmdb.js';
import { catalog } from './catalog.js';
import { dailyPick } from './recommender.js';
import { useRecs, CalibrationSheet } from './view-recs.js';
import { watchedItems } from './view-archive.js';
import { Poster, Card, Pair, Rail, Icon, Imdb, openTitle, toast, useStore } from './ui.js';
import { NAMES, fmtScore, fmtInt, plural, pl, avg, genreLabel, GENRES } from './util.js';

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

function greeting(name) {
  const h = new Date().getHours();
  const part = h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  return `${part}, ${name}`;
}

export function HomeView() {
  useStore();
  const res = useRecs();
  const [calib, setCalib] = useState(false);
  const pick = res?.status === 'ready' ? dailyPick(res) : null;
  const household = store.setting('household_name') || 'Кинотека Егора и Кати';
  const me = state.member;

  const watched = useMemo(watchedItems, [state.version, catalog.version]);
  const stats = useMemo(() => {
    const movies = watched.filter((x) => x.v.type === 'movie').length;
    const series = watched.filter((x) => x.v.type === 'tv').length;
    const e = watched.filter((x) => x.egor !== null).map((x) => x.egor);
    const k = watched.filter((x) => x.katya !== null).map((x) => x.katya);
    let wl = 0;
    for (const en of state.data.entries.values()) if (en.in_watchlist) wl++;
    const co = watched.filter((x) => x.egor !== null && x.katya !== null);
    const close = co.length ? Math.round((co.filter((x) => Math.abs(x.egor - x.katya) <= 1).length / co.length) * 100) : null;
    const monthAgo = new Date(Date.now() - 30 * 864e5).toISOString();
    const lastMonth = watched.filter((x) => x.e.watched_at && x.e.watched_at >= monthAgo);
    const hours = Math.round(lastMonth.reduce((a, x) => a + (x.v.type === 'tv' ? (x.v.runtime || 0) * (x.v.episodes || 0) : (x.v.runtime || 0)), 0) / 60);
    // общий любимый жанр
    let shared = null;
    for (const code of Object.keys(GENRES)) {
      const g = co.filter((x) => x.v.genres.includes(code));
      if (g.length < 2) continue;
      const a = avg(g.map((x) => (x.egor + x.katya) / 2));
      if (!shared || a > shared.a) shared = { code, a };
    }
    const dis = co.slice().sort((a, b) => Math.abs(b.egor - b.katya) - Math.abs(a.egor - a.katya))[0];
    return { movies, series, avgE: avg(e), avgK: avg(k), wl, close, hours, lastMonth: lastMonth.length, shared, dis: dis && Math.abs(dis.egor - dis.katya) >= 2 ? dis : null };
  }, [watched, state.version]);

  const recent = useMemo(() => {
    const byTitle = new Map();
    for (const r of state.data.ratings.values()) {
      if (r.score === null || !r.rated_at) continue;
      const cur = byTitle.get(r.title_id);
      if (!cur || r.rated_at > cur) byTitle.set(r.title_id, r.rated_at);
    }
    return [...byTitle.entries()].sort((a, b) => b[1].localeCompare(a[1])).slice(0, 6)
      .map(([id]) => ({ v: store.titleView(id), e: store.scoreOf(id, 'egor'), k: store.scoreOf(id, 'katya'), our: store.ourScore(id) }))
      .filter((x) => x.v);
  }, [state.version, catalog.version]);

  const recList = res?.lists?.both?.length ? res.lists.both : res?.lists?.[me] || [];
  const recTitle = res?.lists?.both?.length ? 'Советуем вам обоим' : `Советуем ${me === 'egor' ? 'Егору' : 'Кате'}`;
  const totalRated = (res?.counts?.egor || 0) + (res?.counts?.katya || 0);

  return html`<div>
    ${pick ? html`<${Hero} pick=${pick} />` : html`<section class="hero plain"><div class="wrap hero-in">
      <p class="meta" style="margin:0">${greeting(NAMES[me])}</p>
      <h1 class="hero-title long">${household}</h1>
      <p class="hero-why">${totalRated < 6 ? 'Начните с быстрой оценки знакомых фильмов — после нескольких оценок у каждого здесь появится сеанс дня, подобранный для вас обоих.' : 'Когда у каждого из вас будет хотя бы три оценки, здесь появится сеанс дня для вас обоих.'}</p>
      <div class="hero-actions">
        ${catalog.status === 'ready' && html`<button class="btn primary" onClick=${() => setCalib(true)}><${Icon} n="star" />Быстро оценить знакомое</button>`}
        <a class="btn" href="#/watchlist?add=1"><${Icon} n="plus" />Добавить в «Хотим посмотреть»</a>
      </div>
    </div></section>`}

    <div class="wrap">
      <section class="section">
        ${pick && html`<p class="meta" style="margin:0 0 12px">${greeting(NAMES[me])}. ${household}.</p>`}
        <p class="ledger">
          ${stats.movies + stats.series === 0 ? 'Пока мы не отметили ни одного просмотренного фильма.' : html`Мы посмотрели <span class="n">${stats.movies}</span> ${plural(stats.movies, ['фильм', 'фильма', 'фильмов'])} и <span class="n">${stats.series}</span> ${plural(stats.series, ['сериал', 'сериала', 'сериалов'])}.`}
          ${stats.avgE !== null && html` Егор ставит в среднем <span class="n egor">${fmtScore(stats.avgE, 1)}</span>`}${stats.avgK !== null && html`${stats.avgE !== null ? ', Катя — ' : ' Катя ставит в среднем '}<span class="n katya">${fmtScore(stats.avgK, 1)}</span>`}${stats.avgE !== null || stats.avgK !== null ? '.' : ''}
          <span class="soft">${stats.wl ? html` В очереди ${plural(stats.wl, ['ждёт', 'ждут', 'ждут'])} ещё <span class="n">${stats.wl}</span>.` : ' Список ожидания пока пуст.'}</span>
        </p>
      </section>

      ${recList.length > 0 && html`<section class="section">
        <div class="section-head"><h2 class="h2">${recTitle}</h2><a class="link meta" href="#/recs">Все советы</a></div>
        <${Rail} label=${recTitle}>${recList.slice(pick ? 1 : 0, 9).map((r) => html`<div role="listitem"><${Card} v=${store.titleView(r.id)} /></div>`)}</${Rail}>
      </section>`}

      <div class="two-col section">
        <section>
          <div class="section-head"><h2 class="h2">Недавно оценили</h2><a class="link meta" href="#/archive">Вся история</a></div>
          ${recent.length ? html`<div class="recent">${recent.map((x) => html`<button class="recent-row" onClick=${() => openTitle(x.v.id)}>
              <${Poster} src=${x.v.poster} title=${x.v.title} size="w92" />
              <div><div class="t">${x.v.title}</div><div style="margin-top:6px"><${Pair} e=${x.e} k=${x.k} compact /></div></div>
              <span class="our" aria-label="Наша оценка">${x.our === null ? '—' : fmtScore(x.our)}</span>
            </button>`)}</div>`
            : html`<p class="muted">Оценок пока нет. Откройте любой фильм и сдвиньте бегунок — у каждого из вас своя шкала от 1 до 10.</p>`}
        </section>
        <section>
          <div class="section-head"><h2 class="h2">Наша киножизнь</h2><a class="link meta" href="#/stats">Статистика</a></div>
          <div class="facts" style="grid-template-columns:1fr 1fr">
            <div class="fact"><span class="v">${stats.lastMonth}</span><span class="l">${plural(stats.lastMonth, ['просмотр', 'просмотра', 'просмотров'])} за 30 дней${stats.hours ? `, около ${fmtInt(stats.hours)} ч` : ''}</span></div>
            <div class="fact"><span class="v">${stats.close === null ? '—' : `${stats.close}%`}</span><span class="l">${stats.close === null ? 'совпадение оценок появится, когда вы оба оцените одно и то же' : 'фильмов вы оценили почти одинаково'}</span></div>
            ${stats.shared && html`<div class="fact"><span class="v" style="font-size:var(--t-xl)">${genreLabel(stats.shared.code)}</span><span class="l">общий любимый жанр, ${fmtScore(stats.shared.a, 1)} в среднем</span></div>`}
            ${stats.dis && html`<button class="fact" style="text-align:left" onClick=${() => openTitle(stats.dis.v.id)}><span class="v" style="font-size:var(--t-xl)"><span class="c-egor">${fmtScore(stats.dis.egor)}</span> и <span class="c-katya">${fmtScore(stats.dis.katya)}</span></span><span class="l">главное разногласие: «${stats.dis.v.title}»</span></button>`}
          </div>
        </section>
      </div>

      <section class="section">
        <ul class="index">
          <li><a href="#/watchlist"><span class="t">Хотим посмотреть</span><span class="c">${stats.wl}</span></a></li>
          <li><a href="#/catalog"><span class="t">Каталог</span><span class="c">${catalog.status === 'ready' ? fmtInt(catalog.items.length) : ''}</span></a></li>
          <li><a href="#/recs"><span class="t">Советы</span><span class="c">${res?.lists?.both ? pl(Math.min(30, res.lists.both.length), ['совет', 'совета', 'советов']) : ''}</span></a></li>
          <li><a href="#/archive"><span class="t">Просмотрено</span><span class="c">${stats.movies + stats.series}</span></a></li>
          <li><a href="#/stats"><span class="t">Статистика</span><span class="c" /></a></li>
        </ul>
      </section>
      <${Footer} />
    </div>
    ${calib && html`<${CalibrationSheet} onClose=${() => setCalib(false)} />`}
  </div>`;
}

function Hero({ pick }) {
  const v = store.titleView(pick.id);
  const [d, setD] = useState(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { let a = true; tmdb.details(pick.id).then((x) => a && setD(x), () => {}); return () => { a = false; }; }, [pick.id]);
  if (!v) return null;
  const now = new Date();
  const add = () => {
    const id = store.ensureTitle(pick.id);
    if (d) store.enrichTitle(id, d);
    store.addToWatchlist(id, { suggested_by: 'both' });
    toast(`«${v.title}» — в «Хотим посмотреть»`, { action: () => store.removeFromWatchlist(id) });
  };
  return html`<section class="hero" aria-label="Сеанс дня">
    <div class="hero-bg">${d?.backdrop && html`<img src=${tmdb.img(d.backdrop, 'w1280')} alt="" class=${loaded ? 'loaded' : ''} onLoad=${() => setLoaded(true)} />`}</div>
    <div class="hero-scrim" />
    <div class="wrap hero-in">
      <div class="hero-date">
        <span class="d num">${now.getDate()}</span>
        <span class="m"><b>${MONTHS_GEN[now.getMonth()]}, ${WEEKDAYS[now.getDay()]}</b>сеанс дня для вас обоих</span>
      </div>
      <h1 class=${`hero-title ${v.title.length > 22 ? 'long' : ''}`}>${v.title}</h1>
      <div class="card-meta" style="font-size:var(--t-s)"><span class="num">${v.year}</span><${Imdb} r=${v.imdb} /><span>${v.genres.slice(0, 3).map((g) => genreLabel(g).toLowerCase()).join(', ')}</span></div>
      <p class="hero-why">${pick.why}</p>
      <div class="rec-pred">
        <span class="pred egor">Егору <b>≈ ${fmtScore(pick.pred.egor, 1)}</b></span>
        <span class="pred katya">Кате <b>≈ ${fmtScore(pick.pred.katya, 1)}</b></span>
      </div>
      <div class="hero-actions">
        <button class="btn primary" onClick=${() => openTitle(pick.id)}>Открыть карточку</button>
        <button class="btn" onClick=${add}><${Icon} n="plus" />Хотим посмотреть</button>
      </div>
      <div class="hero-poster"><${Poster} src=${v.poster} title=${v.title} size="w500" eager sizes="260px" /></div>
    </div>
  </section>`;
}

export function Footer() {
  return html`<footer class="footer">
    <p class="attribution">Данные о фильмах и постеры — The Movie Database (TMDB). Это приложение использует TMDB API, но не одобрено и не сертифицировано TMDB.
    Рейтинги IMDb — из некоммерческих наборов данных IMDb: Information courtesy of IMDb (https://www.imdb.com). Used with permission.</p>
  </footer>`;
}
