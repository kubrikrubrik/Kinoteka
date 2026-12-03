// Статистика нашей киножизни.
import { html, useMemo } from './lib.js';
import { state } from './store.js';
import { catalog } from './catalog.js';
import { Poster, Seg, Empty, useStore, setParams, openTitle } from './ui.js';
import { Butterfly, Dumbbell, Bars } from './charts.js';
import { watchedItems } from './view-archive.js';
import { GENRE_CODES, GENRES, genreLabel, fmtScore, fmtInt, pl, plural, avg, countryName } from './util.js';

const PERIODS = [
  { value: 'm1', label: 'Месяц', months: 1, phrase: 'за последний месяц' },
  { value: 'm3', label: '3 месяца', months: 3, phrase: 'за последние 3 месяца' },
  { value: 'm6', label: 'Полгода', months: 6, phrase: 'за полгода' },
  { value: 'y1', label: 'Год', months: 12, phrase: 'за год' },
  { value: 'all', label: 'Всё время', months: 0, phrase: 'за всё время' },
];

function minutesOf(v) {
  if (v.type === 'tv') return v.runtime && v.episodes ? v.runtime * v.episodes : 0;
  return v.runtime || 0;
}

export function StatsView({ route }) {
  useStore();
  const period = PERIODS.find((x) => x.value === route.params.get('p')) || PERIODS[4];
  const all = useMemo(watchedItems, [state.version, catalog.version]);
  const items = useMemo(() => {
    if (!period.months) return all;
    const from = new Date();
    from.setMonth(from.getMonth() - period.months);
    const iso = from.toISOString();
    return all.filter((x) => x.e.watched_at && x.e.watched_at >= iso);
  }, [all, period.value]);

  const s = useMemo(() => compute(items), [items]);
  const unknownDates = period.months ? all.filter((x) => !x.e.watched_at).length : 0;

  return html`<div class="wrap">
    <header class="page-head">
      <h1 class="h1">Наша киножизнь</h1>
      <div><${Seg} label="Период" value=${period.value} onChange=${(v) => setParams({ p: v === 'all' ? '' : v })} options=${PERIODS} /></div>
    </header>
    ${!items.length ? html`<${Empty} title="Здесь пока пусто">${period.months ? `${period.phrase[0].toUpperCase()}${period.phrase.slice(1)} отметок о просмотре нет.` : 'Оцените или отметьте просмотренными несколько фильмов — и здесь появится статистика.'}
        ${unknownDates ? ` Ещё ${pl(unknownDates, ['фильм', 'фильма', 'фильмов'])} без даты просмотра видно только за всё время.` : ''}</${Empty}>`
      : html`
      <section class="section" style="padding-top:28px">
        <p class="ledger">
          ${period.phrase[0].toUpperCase() + period.phrase.slice(1)} вместе посмотрели <span class="n">${s.moviesTogether}</span> ${plural(s.moviesTogether, ['фильм', 'фильма', 'фильмов'])}${s.moviesSolo ? html`, ещё <span class="n">${s.moviesSolo}</span> — поодиночке` : ''},
          и <span class="n">${s.series}</span> ${plural(s.series, ['сериал', 'сериала', 'сериалов'])}.
          ${s.hours > 0 && html`<span class="soft"> Это около ${fmtInt(s.hours)} ${plural(s.hours, ['часа', 'часов', 'часов'])} у экрана.</span>`}
        </p>
        ${unknownDates > 0 && html`<p class="small" style="margin-top:12px">${pl(unknownDates, ['произведение', 'произведения', 'произведений'])} без даты просмотра (например, из быстрой оценки) учтены только в «Всё время».</p>`}
      </section>

      <section class="section">
        <h2 class="h2" style="margin-bottom:18px">Средние оценки</h2>
        <div class="scores" style="gap:8px clamp(24px, 5vw, 48px)">
          <div class="score-block egor"><span class="name">Егор</span><span class="val">${s.avgE === null ? '—' : fmtScore(s.avgE, 2)}</span><span class="sub">${pl(s.nE, ['оценка', 'оценки', 'оценок'])}</span></div>
          <div class="score-block katya"><span class="name">Катя</span><span class="val">${s.avgK === null ? '—' : fmtScore(s.avgK, 2)}</span><span class="sub">${pl(s.nK, ['оценка', 'оценки', 'оценок'])}</span></div>
          <div class="score-block"><span class="name">Наша</span><span class="val">${s.avgO === null ? '—' : fmtScore(s.avgO, 2)}</span><span class="sub">по ${pl(s.nO, ['произведению', 'произведениям', 'произведениям'])}</span></div>
        </div>
      </section>

      <div class="stat-grid cols section">
        <section class="block">
          <h2 class="h2">Как мы оцениваем</h2>
          <${Butterfly} egor=${s.histE} katya=${s.histK} />
        </section>
        <section class="block">
          <h2 class="h2">Насколько совпадаем</h2>
          ${s.co.length < 2 ? html`<p class="muted">Нужно хотя бы два произведения, оценённых обоими.</p>` : html`
            <div class="facts">
              <div class="fact"><span class="v">${Math.round(s.closeShare * 100)}%</span><span class="l">оценок расходятся не больше чем на балл</span></div>
              <div class="fact"><span class="v">${fmtScore(s.mad, 1)}</span><span class="l">средняя разница в баллах</span></div>
              <div class="fact"><span class="v">${s.co.length}</span><span class="l">${plural(s.co.length, ['оценено', 'оценено', 'оценено'])} обоими</span></div>
              <div class="fact"><span class="v">${s.gen === null ? '—' : s.gen > 0 ? 'Егор' : 'Катя'}</span><span class="l">${s.gen === null ? 'щедрость одинакова' : `в среднем щедрее на ${fmtScore(Math.abs(s.gen), 1)}`}</span></div>
            </div>`}
        </section>
      </div>

      ${s.genreRows.length > 0 && html`<section class="section">
        <div class="section-head"><h2 class="h2">Жанры</h2></div>
        <div class="two-col">
          <${Dumbbell} rows=${s.genreRows} />
          <div class="taste">
            <${GenreList} title="Любимые жанры Егора" cls="egor" list=${s.lovedE} k="e" />
            <${GenreList} title="Любимые жанры Кати" cls="katya" list=${s.lovedK} k="k" />
            <${GenreList} title="Нравятся обоим" list=${s.shared} both />
            <${GenreList} title="Здесь мы расходимся" list=${s.split} both />
          </div>
        </div>
      </section>`}

      <section class="section">
        <div class="section-head"><h2 class="h2">Наши разногласия</h2><span class="meta">где разница от 3 баллов</span></div>
        ${s.disagreements.length ? html`<div class="disagree">${s.disagreements.map((x) => html`<button class="dis-row" onClick=${() => openTitle(x.v.id)}>
            <${Poster} src=${x.v.poster} title=${x.v.title} size="w92" />
            <div><div class="h3">${x.v.title}</div><div class="small">${x.v.year || ''}</div></div>
            <div class="dis-vs"><span class="e">${fmtScore(x.egor)}</span><i>против</i><span class="k">${fmtScore(x.katya)}</span></div>
          </button>`)}</div>`
          : html`<p class="muted">Серьёзных разногласий ${period.months ? period.phrase : 'пока'} нет — вы оцениваете похоже.</p>`}
      </section>

      <div class="stat-grid cols section">
        <section class="block"><h2 class="h2">Лучшее по нашей оценке</h2><${TopList} list=${s.top} /></section>
        <section class="block"><h2 class="h2">Меньше всего понравилось</h2><${TopList} list=${s.bottom} /></section>
      </div>

      ${s.months.length > 1 && html`<section class="section">
        <div class="section-head"><h2 class="h2">По месяцам</h2><span class="meta">сколько посмотрели</span></div>
        <${Bars} rows=${s.months} label="Просмотры по месяцам" />
      </section>`}

      ${(s.decades.length > 0 || s.countries.length > 0) && html`<div class="stat-grid cols section">
        ${s.decades.length > 0 && html`<section class="block"><h2 class="h2">Десятилетия</h2>
          <div class="facts">${s.decades.map((d) => html`<div class="fact"><span class="v">${d.label}</span><span class="l">${pl(d.n, ['произведение', 'произведения', 'произведений'])}${d.avg !== null ? `, наша средняя ${fmtScore(d.avg, 1)}` : ''}</span></div>`)}</div></section>`}
        ${s.countries.length > 0 && html`<section class="block"><h2 class="h2">Страны</h2>
          <div class="facts">${s.countries.map((d) => html`<div class="fact"><span class="v" style="font-size:var(--t-xl)">${d.label}</span><span class="l">${pl(d.n, ['произведение', 'произведения', 'произведений'])}</span></div>`)}</div></section>`}
      </div>`}
    `}
  </div>`;
}

function GenreList({ title, list, cls = '', k, both }) {
  return html`<div class=${`taste-card ${cls}`}>
    <h3 class="h3">${title}</h3>
    ${!list.length ? html`<p class="small">Пока мало данных.</p>` : html`<dl>${list.map((g) => html`<dt>${genreLabel(g.code)}</dt>
      <dd class="num">${both ? html`<span class="c-egor">${fmtScore(g.e, 1)}</span> и <span class="c-katya">${fmtScore(g.k, 1)}</span>` : fmtScore(g[k], 1)}</dd>`)}</dl>`}
  </div>`;
}

function TopList({ list }) {
  if (!list.length) return html`<p class="muted">Пока нет оценок.</p>`;
  return html`<div class="recent">${list.map((x) => html`<button class="recent-row" onClick=${() => openTitle(x.v.id)}>
    <${Poster} src=${x.v.poster} title=${x.v.title} size="w92" />
    <div><div class="t">${x.v.title}</div><div class="s">${x.v.year || ''}${x.egor !== null ? ` · Егор ${fmtScore(x.egor)}` : ''}${x.katya !== null ? ` · Катя ${fmtScore(x.katya)}` : ''}</div></div>
    <span class="our">${fmtScore(x.our)}</span>
  </button>`)}</div>`;
}

function compute(items) {
  const s = {};
  s.moviesTogether = items.filter((x) => x.v.type === 'movie' && x.e.watch_state === 'together').length;
  s.moviesSolo = items.filter((x) => x.v.type === 'movie' && x.e.watch_state !== 'together').length;
  s.series = items.filter((x) => x.v.type === 'tv').length;
  s.hours = Math.round(items.reduce((a, x) => a + minutesOf(x.v), 0) / 60);

  const es = items.filter((x) => x.egor !== null), ks = items.filter((x) => x.katya !== null), os = items.filter((x) => x.our !== null);
  s.avgE = avg(es.map((x) => x.egor)); s.nE = es.length;
  s.avgK = avg(ks.map((x) => x.katya)); s.nK = ks.length;
  s.avgO = avg(os.map((x) => x.our)); s.nO = os.length;
  const bin = (v) => Math.min(9, Math.floor(v) - 1);
  s.histE = Array(10).fill(0); s.histK = Array(10).fill(0);
  for (const x of es) s.histE[bin(x.egor)]++;
  for (const x of ks) s.histK[bin(x.katya)]++;

  s.co = items.filter((x) => x.egor !== null && x.katya !== null);
  s.mad = avg(s.co.map((x) => Math.abs(x.egor - x.katya)));
  s.closeShare = s.co.length ? s.co.filter((x) => Math.abs(x.egor - x.katya) <= 1).length / s.co.length : 0;
  const g = avg(s.co.map((x) => x.egor - x.katya));
  s.gen = g === null || Math.abs(g) < 0.25 ? null : g;

  const rows = [];
  for (const code of GENRE_CODES) {
    const inG = items.filter((x) => x.v.genres.includes(code));
    const e = inG.filter((x) => x.egor !== null).map((x) => x.egor);
    const k = inG.filter((x) => x.katya !== null).map((x) => x.katya);
    if (e.length < 2 && k.length < 2) continue;
    rows.push({ code, label: GENRES[code].label, e: e.length ? avg(e) : null, k: k.length ? avg(k) : null, ne: e.length, nk: k.length });
  }
  rows.sort((a, b) => (avg([b.e, b.k]) ?? 0) - (avg([a.e, a.k]) ?? 0));
  s.genreRows = rows.slice(0, 12);
  const solid = rows.filter((r) => r.ne >= 2 && r.nk >= 2);
  s.lovedE = rows.filter((r) => r.ne >= 2).sort((a, b) => b.e - a.e).slice(0, 3);
  s.lovedK = rows.filter((r) => r.nk >= 2).sort((a, b) => b.k - a.k).slice(0, 3);
  s.shared = solid.filter((r) => r.e >= (s.avgE ?? 0) && r.k >= (s.avgK ?? 0)).sort((a, b) => (b.e + b.k) - (a.e + a.k)).slice(0, 3);
  s.split = solid.filter((r) => Math.abs(r.e - r.k) >= 1.5).sort((a, b) => Math.abs(b.e - b.k) - Math.abs(a.e - a.k)).slice(0, 3);

  s.disagreements = s.co.filter((x) => Math.abs(x.egor - x.katya) >= 3).sort((a, b) => Math.abs(b.egor - b.katya) - Math.abs(a.egor - a.katya)).slice(0, 8);
  const ranked = os.slice().sort((a, b) => b.our - a.our);
  s.top = ranked.slice(0, 5);
  s.bottom = ranked.length > 5 ? ranked.slice(-5).reverse() : [];

  // По месяцам (только с известной датой)
  const byMonth = new Map();
  for (const x of items) if (x.e.watched_at) { const k = x.e.watched_at.slice(0, 7); byMonth.set(k, (byMonth.get(k) || 0) + 1); }
  const keys = [...byMonth.keys()].sort();
  s.months = [];
  if (keys.length) {
    const [y0, m0] = keys[0].split('-').map(Number);
    const now = new Date();
    let y = y0, m = m0;
    const endY = now.getFullYear(), endM = now.getMonth() + 1;
    const fmt = new Intl.DateTimeFormat('ru-RU', { month: 'short' });
    const fmtL = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
    while (y < endY || (y === endY && m <= endM)) {
      const k = `${y}-${String(m).padStart(2, '0')}`;
      const d = new Date(y, m - 1, 15);
      s.months.push({ label: fmt.format(d).replace('.', ''), value: byMonth.get(k) || 0, tip: `${fmtL.format(d)}: ${byMonth.get(k) || 0}` });
      m++; if (m > 12) { m = 1; y++; }
    }
    s.months = s.months.slice(-12);
  }

  const dec = new Map();
  for (const x of items) if (x.v.year) { const d = Math.floor(x.v.year / 10) * 10; const r = dec.get(d) || { n: 0, sc: [] }; r.n++; if (x.our !== null) r.sc.push(x.our); dec.set(d, r); }
  s.decades = [...dec.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 4).map(([d, r]) => ({ label: `${d}-е`, n: r.n, avg: avg(r.sc) }));
  const cn = new Map();
  for (const x of items) for (const c of (x.v.countries || []).slice(0, 1)) cn.set(c, (cn.get(c) || 0) + 1);
  s.countries = [...cn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, n]) => ({ label: countryName(c), n }));
  return s;
}
