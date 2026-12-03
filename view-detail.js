// Подробная карточка произведения: данные TMDB/IMDb, наши оценки, состояние, заметки.
import { html, useState, useEffect, useRef } from './lib.js';
import * as store from './store.js';
import { state } from './store.js';
import * as tmdb from './tmdb.js';
import { catalog, imdbRating, loadFeatures, features } from './catalog.js';
import { similarTo } from './recommender.js';
import {
  Poster, Imdb, Icon, Rater, Seg, Sheet, Card, Rail, Spinner, closeTitle, toast, useStore,
} from './ui.js';
import { WatchlistSheet } from './view-watchlist.js';
import {
  NAMES, MEMBERS, WATCH_STATES, SUGGESTED, genreLabel, countryName, languageName, fmtRuntime, fmtScore,
  fmtDate, fmtDateTime, fmtInt, plural,
} from './util.js';

export function DetailView({ id }) {
  useStore();
  const ref = useRef(null);
  const [d, setD] = useState(null);
  const [dErr, setDErr] = useState(null);
  const [imdb, setImdb] = useState(null);
  const [sheet, setSheet] = useState(null);
  const isTmdb = /^[mt]\d+$/.test(id);

  useEffect(() => {
    document.body.classList.add('locked');
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.sheet')) closeTitle(); };
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => { document.body.classList.remove('locked'); window.removeEventListener('keydown', onKey); };
  }, []);

  useEffect(() => {
    let alive = true;
    if (!isTmdb) return undefined;
    tmdb.details(id).then((x) => { if (alive) setD(x); }, (e) => { if (alive) setDErr(e); });
    loadFeatures();
    return () => { alive = false; };
  }, [id]);

  const row = state.data.titles.get(id);
  const cat = catalog.byId.get(id);

  // IMDb: каталог → снимок → индекс рейтингов по IMDb ID.
  useEffect(() => {
    if (cat) return;
    const imdbId = row?.imdb_id || d?.imdb_id;
    if (!imdbId) return;
    imdbRating(imdbId).then((r) => r && setImdb(r));
  }, [row?.imdb_id, d?.imdb_id, cat]);

  // Освежаем сохранённый снимок, если TMDB дал более полные данные.
  useEffect(() => {
    if (!d || !row || row.is_manual) return;
    const stale = !row.directors?.length || !row.overview || !row.backdrop_path || (row.poster_path !== d.poster && d.poster);
    if (stale) store.enrichTitle(id, d);
  }, [d, !!row]);

  if (!row && !cat && !d) {
    return html`<div class="detail" role="dialog" aria-modal="true" aria-label="Карточка" tabindex="-1" ref=${ref}>
      <button class="detail-close" onClick=${closeTitle} aria-label="Закрыть"><${Icon} n="close" /></button>
      <div class="wrap" style="padding-top:120px">${dErr ? html`<div class="empty"><h2 class="h2">Не удалось открыть</h2><p class="lede">${dErr.message}</p></div>` : html`<${Spinner} />`}</div>
    </div>`;
  }

  const v = {
    title: row?.title_ru || cat?.title || d?.title,
    orig: row ? row.title_orig : (cat?.orig || d?.orig),
    year: row?.year || cat?.year || d?.year,
    type: row?.media_type || cat?.type || d?.type,
    poster: row?.poster_data || row?.poster_path || cat?.poster || d?.poster,
    backdrop: d?.backdrop || row?.backdrop_path,
    genres: (d?.genres?.length ? d.genres : null) || row?.genres || cat?.genres || [],
    countries: (d?.countries?.length ? d.countries : null) || row?.countries || cat?.countries || [],
    lang: d?.lang || row?.original_language || cat?.lang,
    runtime: d?.runtime || row?.runtime || cat?.runtime,
    seasons: d?.seasons ?? row?.seasons ?? cat?.seasons,
    episodes: d?.episodes ?? row?.episodes ?? cat?.episodes,
    tvStatus: d?.tv_status || row?.tv_status || cat?.st,
    directors: d?.directors?.length ? d.directors : (row?.directors || []),
    writers: d?.writers || [],
    cast: d?.cast?.length ? d.cast : (row?.cast_top || []),
    overview: d?.overview || row?.overview || '',
    overviewLang: d ? d.overviewLang : (row?.overview ? 'ru' : null),
    tagline: d?.tagline,
    imdb: cat ? { rating: cat.r, votes: cat.votes } : imdb || (row?.imdb_rating ? { rating: +row.imdb_rating, votes: row.imdb_votes } : null),
    manual: !!row?.is_manual,
  };
  if (!v.directors.length && cat) {
    const f = features.items.get(id);
    if (f) v.directors = f.dirs.map((p) => ({ id: p, name: features.people[p] })).filter((p) => p.name);
  }

  const ensure = () => {
    if (row) return id;
    if (d) return store.ensureTitle(tmdb.toTitleRow(d, v.imdb));
    if (cat) return store.ensureTitle(id);
    return id;
  };
  const tid = row ? id : (store.findDuplicate({ id, imdb_id: d?.imdb_id })?.id || id);
  const e = store.getEntry(tid);
  const scores = { egor: store.scoreOf(tid, 'egor'), katya: store.scoreOf(tid, 'katya') };
  const our = store.ourScore(tid);
  const watched = e.watch_state !== 'none';

  const rate = (m, val) => {
    const t = ensure();
    const r = store.setRating(t, m, val);
    if (r.moved) toast('Перенесено в «Просмотрено»', { action: () => store.returnToWatchlist(t), label: 'Вернуть в список' });
    else if (val === null) toast(`Оценка ${m === 'egor' ? 'Егора' : 'Кати'} удалена`);
  };

  const isTv = v.type === 'tv';
  const facts = [
    v.year && html`<span class="num">${v.year}</span>`,
    html`<span>${isTv ? 'Сериал' : 'Фильм'}</span>`,
    v.countries.length > 0 && html`<span>${v.countries.slice(0, 3).map(countryName).join(', ')}</span>`,
    !isTv && v.runtime && html`<span>${fmtRuntime(v.runtime)}</span>`,
    isTv && v.seasons && html`<span>${v.seasons} ${plural(v.seasons, ['сезон', 'сезона', 'сезонов'])}</span>`,
    v.genres.length > 0 && html`<span>${v.genres.slice(0, 4).map((g) => genreLabel(g).toLowerCase()).join(', ')}</span>`,
  ].filter(Boolean);

  return html`<div class="detail" role="dialog" aria-modal="true" aria-label=${v.title} tabindex="-1" ref=${ref}>
    <button class="detail-close" onClick=${closeTitle} aria-label="Закрыть"><${Icon} n="close" /></button>
    <div class=${`detail-backdrop ${v.backdrop ? '' : 'none'}`}>
      ${v.backdrop && html`<${Backdrop} path=${v.backdrop} />`}
    </div>
    <div class="wrap">
      <div class="detail-head">
        <${Poster} src=${v.poster} title=${v.title} year=${v.year} size="w500" eager sizes="(max-width: 900px) 120px, 280px" />
        <div>
          <h1 class="detail-title">${v.title}</h1>
          ${v.orig && html`<p class="detail-orig">${v.orig}</p>`}
          <div class="detail-facts">${facts}</div>
          <div class="detail-facts">
            ${v.imdb ? html`<span><${Imdb} r=${v.imdb.rating} />${v.imdb.votes ? html` <span class="small">${fmtInt(v.imdb.votes)} ${plural(v.imdb.votes, ['голос', 'голоса', 'голосов'])}</span>` : ''}</span>`
              : html`<span class="small">Рейтинг IMDb: нет данных</span>`}
            ${v.manual && html`<span class="small">Добавлено вручную</span>`}
          </div>
        </div>
      </div>

      <div class="detail-actions" style="margin-top:24px">
        ${e.in_watchlist
          ? html`<button class="btn on" onClick=${() => setSheet('wl')}><${Icon} n="check" />В «Хотим посмотреть»</button>`
          : html`<button class="btn primary" onClick=${() => setSheet('wl-add')}><${Icon} n="plus" />${watched ? 'Вернуть в «Хотим посмотреть»' : 'Хотим посмотреть'}</button>`}
        <button class="btn" onClick=${() => document.getElementById('rate-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><${Icon} n="star" />Оценить</button>
        <button class=${`btn ${watched ? 'on' : ''}`} onClick=${() => setSheet('seen')}><${Icon} n="eye" />${watched ? WATCH_STATES[e.watch_state] : 'Отметить просмотренным'}</button>
        ${catalog.status === 'ready' && html`<button class="btn quiet" onClick=${() => document.getElementById('similar')?.scrollIntoView({ behavior: 'smooth' })}>Похожие</button>`}
      </div>

      <div class="detail-body">
        <aside class="detail-side" id="rate-panel">
          <div class="panel">
            <div class="scores">
              <div class="score-block egor"><span class="name">Егор</span><span class=${`val ${scores.egor === null ? 'empty' : ''}`}>${scores.egor === null ? '—' : fmtScore(+scores.egor)}</span></div>
              <div class="score-block katya"><span class="name">Катя</span><span class=${`val ${scores.katya === null ? 'empty' : ''}`}>${scores.katya === null ? '—' : fmtScore(+scores.katya)}</span></div>
              <div class="score-block ours"><span class="name">Наша</span><span class=${`val ${our === null ? 'empty' : ''}`}>${our === null ? '—' : fmtScore(our)}</span></div>
            </div>
            ${our === null && html`<p class="small" style="margin:0">Ещё никто не оценил. Наша оценка — среднее из выставленных.</p>`}
            ${our !== null && (scores.egor === null || scores.katya === null) && html`<p class="small" style="margin:0">Наша оценка пока равна оценке ${scores.egor === null ? 'Кати' : 'Егора'} — второй ещё не оценил.</p>`}
            ${[state.member, state.member === 'egor' ? 'katya' : 'egor'].map((m) => html`<${Rater} key=${m} member=${m} value=${scores[m] === null ? null : +scores[m]}
              label=${m === state.member ? `${NAMES[m]} — это вы` : NAMES[m]} onCommit=${(val) => rate(m, val)} />`)}
            <div class="block" style="gap:10px; padding-top:6px; border-top:1px solid var(--rule)">
              <h3 class="block-title" style="padding-top:14px">Просмотр</h3>
              <${Seg} label="Кто смотрел" value=${e.watch_state}
                options=${['none', 'together', 'egor', 'katya'].map((s) => ({ value: s, label: { none: 'Не смотрели', together: 'Вместе', egor: 'Егор', katya: 'Катя' }[s], disabled: !store.allowedStates(tid).includes(s), title: !store.allowedStates(tid).includes(s) ? 'Сначала удалите оценку' : '' }))}
                onChange=${(s) => { const t = ensure(); const r = store.setWatchState(t, s); if (r.error) toast(r.error, { err: true }); else if (r.moved) toast('Перенесено в «Просмотрено»', { action: () => store.returnToWatchlist(t), label: 'Вернуть в список' }); }} />
              ${watched && html`<label class="field"><span>Дата просмотра</span>
                <input class="input" type="date" value=${e.watched_at ? e.watched_at.slice(0, 10) : ''} max=${new Date().toISOString().slice(0, 10)}
                  onChange=${(ev) => store.setWatchedAt(tid, ev.target.value ? new Date(`${ev.target.value}T20:00:00`).toISOString() : null)} />
                ${!e.watched_at && html`<span class="small">Дата не указана — фильм не попадёт в статистику по периодам.</span>`}</label>`}
              ${watched && html`<div class="chips">${MEMBERS.map((m) => {
                const fav = !!store.getRating(tid, m)?.favorite;
                return html`<button class=${`chip fav ${m}`} aria-pressed=${fav} onClick=${() => { store.toggleFavorite(ensure(), m); }}>
                  <${Icon} n="heart" />${fav ? `В избранном у ${m === 'egor' ? 'Егора' : 'Кати'}` : `Избранное ${m === 'egor' ? 'Егора' : 'Кати'}`}</button>`;
              })}</div>`}
            </div>
          </div>
          ${row && html`<${History} id=${tid} />`}
        </aside>

        <div class="detail-main">
          ${v.tagline && html`<p class="lede" style="font-family:var(--serif); font-size:var(--t-xl); color:var(--milk)">${v.tagline}</p>`}
          <section class="block">
            <h2 class="block-title">Описание</h2>
            ${v.overview
              ? html`<div class="prose"><p>${v.overview}</p>${v.overviewLang && v.overviewLang !== 'ru' && html`<p class="small">Русского описания в TMDB нет — показано на языке: ${languageName(v.overviewLang)}.</p>`}</div>`
              : d || v.manual ? html`<p class="muted">Описания нет ни в TMDB, ни в нашей записи.</p>`
                : dErr ? html`<p class="muted">${dErr.message}</p>` : html`<${Spinner} />`}
          </section>

          ${(v.directors.length > 0 || v.cast.length > 0) && html`<section class="block">
            <h2 class="block-title">Создатели</h2>
            <div class="credits">
              ${v.directors.map((p) => html`<div><span>${isTv ? 'Автор сериала' : 'Режиссёр'}</span>${p.name}</div>`)}
              ${v.writers.slice(0, 2).map((p) => html`<div><span>Сценарий</span>${p.name}</div>`)}
            </div>
            ${v.cast.length > 0 && html`<h2 class="block-title" style="margin-top:8px">В ролях</h2>
            <div class="credits">${v.cast.slice(0, 12).map((p) => html`<div>${p.name}${p.character ? html`<span>${p.character}</span>` : ''}</div>`)}</div>`}
          </section>`}

          ${isTv && html`<section class="block">
            <h2 class="block-title">Сериал</h2>
            <dl class="kv">
              <dt>Сезонов</dt><dd>${v.seasons ?? 'нет данных'}</dd>
              <dt>Эпизодов</dt><dd>${v.episodes ?? 'нет данных'}</dd>
              <dt>Статус</dt><dd>${v.tvStatus ? tmdb.tvStatusRu(v.tvStatus) : 'нет данных'}</dd>
              ${v.runtime && html`<dt>Длина серии</dt><dd>${fmtRuntime(v.runtime)}</dd>`}
            </dl>
          </section>`}

          ${(e.in_watchlist || e.comment) && html`<section class="block">
            <h2 class="block-title">Из нашего списка</h2>
            <dl class="kv">
              <dt>Предложил${e.suggested_by === 'katya' ? 'а' : e.suggested_by === 'both' ? 'и' : ''}</dt><dd>${SUGGESTED[e.suggested_by] || '—'}</dd>
              ${e.watchlist_added_at && html`<dt>Добавлено</dt><dd>${fmtDate(e.watchlist_added_at)}</dd>`}
              ${e.user_genres?.length > 0 && html`<dt>Наши жанры</dt><dd>${e.user_genres.map(genreLabel).join(', ')}</dd>`}
            </dl>
            ${e.comment ? html`<p class="note-box">${e.comment}</p>` : html`<p class="small">Комментария нет.</p>`}
            <div><button class="btn sm" onClick=${() => setSheet('wl')}><${Icon} n="edit" />Изменить</button></div>
          </section>`}

          ${watched && html`<${Notes} id=${tid} ensure=${ensure} />`}

          ${v.manual && html`<section class="block"><h2 class="block-title">Ручная запись</h2>
            <p class="small">Этого произведения не было в TMDB, поэтому данные и постер внесены вами.</p></section>`}
        </div>
      </div>

      <${Similar} id=${id} />
    </div>
    ${sheet === 'wl' && html`<${WatchlistSheet} id=${tid} mode="edit" onClose=${() => setSheet(null)} />`}
    ${sheet === 'wl-add' && html`<${WatchlistSheet} mode="add" ensure=${ensure} id=${tid} title=${v.title} genres=${v.genres} onClose=${() => setSheet(null)} />`}
    ${sheet === 'seen' && html`<${SeenSheet} id=${tid} ensure=${ensure} onClose=${() => setSheet(null)} />`}
  </div>`;
}

function Backdrop({ path }) {
  const [ok, setOk] = useState(false);
  return html`<img src=${tmdb.img(path, 'w1280')} alt="" class=${ok ? 'loaded' : ''} onLoad=${() => setOk(true)} onError=${(e) => { e.target.style.display = 'none'; }} />`;
}

function SeenSheet({ id, ensure, onClose }) {
  const e = store.getEntry(id);
  const allowed = store.allowedStates(id);
  const [s, setS] = useState(e.watch_state === 'none' ? 'together' : e.watch_state);
  const [date, setDate] = useState((e.watched_at || new Date().toISOString()).slice(0, 10));
  const save = () => {
    const t = ensure();
    const r = store.setWatchState(t, s, s === 'none' ? null : new Date(`${date}T20:00:00`).toISOString());
    if (r.error) { toast(r.error, { err: true }); return; }
    if (r.moved) toast('Перенесено в «Просмотрено»', { action: () => store.returnToWatchlist(t), label: 'Вернуть в список' });
    onClose();
    setTimeout(() => document.getElementById('rate-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
  };
  return html`<${Sheet} title="Кто смотрел?" onClose=${onClose}>
    <${Seg} label="Кто смотрел" value=${s} onChange=${setS}
      options=${['together', 'egor', 'katya', 'none'].map((x) => ({ value: x, label: WATCH_STATES[x], disabled: !allowed.includes(x) }))} />
    ${s !== 'none' && html`<label class="field"><span>Когда</span><input class="input" type="date" value=${date} max=${new Date().toISOString().slice(0, 10)} onInput=${(ev) => setDate(ev.target.value)} /></label>`}
    <p class="small" style="margin:0">Отметка о просмотре и оценка — разные вещи: можно посмотреть и не ставить оценку.</p>
    <div class="form-actions"><button class="btn quiet" onClick=${onClose}>Отмена</button><button class="btn primary" onClick=${save}>Сохранить</button></div>
  </${Sheet}>`;
}

function Notes({ id, ensure }) {
  const me = state.member;
  const partner = me === 'egor' ? 'katya' : 'egor';
  const mine = store.getRating(id, me)?.note || '';
  const theirs = store.getRating(id, partner)?.note || '';
  const [text, setText] = useState(mine);
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(mine); }, [mine]);
  return html`<section class="block">
    <h2 class="block-title">Заметки после просмотра</h2>
    ${theirs && html`<div><span class=${`small c-${partner}`}>${NAMES[partner]}</span><p class="note-box">${theirs}</p></div>`}
    <div>
      <span class=${`small c-${me}`}>${NAMES[me]} — ваша заметка</span>
      ${editing
        ? html`<div class="form-grid" style="margin-top:8px"><textarea class="textarea" value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Что запомнилось, с кем смотрели, что почувствовали" />
            <div class="form-actions"><button class="btn quiet sm" onClick=${() => { setText(mine); setEditing(false); }}>Отмена</button>
            <button class="btn primary sm" onClick=${() => { store.setNote(ensure(), me, text); setEditing(false); toast('Заметка сохранена'); }}>Сохранить заметку</button></div></div>`
        : html`${mine ? html`<p class="note-box">${mine}</p>` : html`<p class="small">Заметки пока нет.</p>`}
            <button class="btn sm" style="margin-top:8px" onClick=${() => setEditing(true)}><${Icon} n="edit" />${mine ? 'Изменить заметку' : 'Написать заметку'}</button>`}
    </div>
  </section>`;
}

function History({ id }) {
  const [open, setOpen] = useState(false);
  const [st, setSt] = useState(null);
  const load = async () => { setOpen(true); setSt({ loading: true }); setSt(await store.fetchHistory(id)); };
  if (!open) return html`<button class="btn quiet sm" onClick=${load}>История изменения оценок</button>`;
  return html`<div class="block">
    <h3 class="block-title">История оценок</h3>
    ${st?.loading ? html`<${Spinner} />` : st?.error ? html`<p class="small">${st.error}</p>`
      : !st?.items?.length ? html`<p class="small">Изменений ещё не было.</p>`
        : html`<ul class="history">${st.items.map((h) => html`<li><time>${fmtDateTime(h.changed_at)}</time>
          <span class=${`c-${h.member}`}>${NAMES[h.member]}</span>
          <span>${(h.old_score === null ? 'поставил' : h.new_score === null ? 'удалил оценку' : 'изменил').replace(/^(\S+)/, (w) => (h.member === 'katya' ? `${w}а` : w))}
          ${h.old_score !== null && html` ${fmtScore(+h.old_score)} →`} ${h.new_score !== null ? fmtScore(+h.new_score) : ''}</span>
          ${h.changed_by && h.changed_by !== h.member && html`<span class="small">(отметил${h.changed_by === 'katya' ? 'а' : ''} ${NAMES[h.changed_by]})</span>`}</li>`)}</ul>`}
  </div>`;
}

function Similar({ id }) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    if (catalog.status !== 'ready') return undefined;
    loadFeatures().then(() => similarTo(id, 14)).then((x) => { if (alive) setItems(x); });
    return () => { alive = false; };
  }, [id, catalog.status]);
  if (catalog.status !== 'ready') return null;
  return html`<section class="section" id="similar" style="padding-bottom:80px">
    <div class="section-head"><h2 class="h2">Похожие</h2></div>
    ${items === null ? html`<${Spinner} />` : !items.length ? html`<p class="muted">Похожих в каталоге не нашлось.</p>`
      : html`<${Rail} label="Похожие">${items.map((it) => html`<div role="listitem"><${Card} v=${store.titleView(it.id)} /></div>`)}</${Rail}>`}
  </section>`;
}
