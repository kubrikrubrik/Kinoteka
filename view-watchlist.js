// «Хотим посмотреть»: список, добавление, ручные записи, случайный выбор.
import { html, useState, useEffect, useMemo, useRef } from './lib.js';
import * as store from './store.js';
import { state } from './store.js';
import * as tmdb from './tmdb.js';
import { catalog, searchLocal, imdbRating, loadRatingsIndex } from './catalog.js';
import {
  Card, Poster, Imdb, Icon, Sheet, Seg, Chip, Empty, Spinner, openTitle, toast, useStore, setParams,
} from './ui.js';
import {
  GENRE_CODES, genreLabel, SUGGESTED, NAMES, WATCH_STATES, pl, debounce, fmtScore, seeded, normalize,
} from './util.js';

const SORTS = { added: 'Дата добавления', imdb: 'Рейтинг IMDb', title: 'Название', year: 'Год выпуска' };

export function WatchlistView({ route }) {
  useStore();
  const p = route.params;
  const sort = p.get('sort') || 'added';
  const type = p.get('type') || '';
  const genre = p.get('g') || '';
  const by = p.get('by') || '';
  const fresh = p.get('fresh') === '1';
  const [sheet, setSheet] = useState(p.get('add') === '1' ? 'add' : null);

  const all = useMemo(() => {
    const out = [];
    for (const e of state.data.entries.values()) {
      if (!e.in_watchlist) continue;
      const v = store.titleView(e.title_id);
      if (v) out.push({ v, e });
    }
    return out;
  }, [state.version, catalog.version]);

  const list = useMemo(() => {
    let xs = all.filter(({ v, e }) => (!type || v.type === type)
      && (!genre || v.genres.includes(genre))
      && (!by || e.suggested_by === by)
      && (!fresh || e.watch_state === 'none'));
    const cmp = {
      added: (a, b) => (b.e.watchlist_added_at || '').localeCompare(a.e.watchlist_added_at || ''),
      imdb: (a, b) => (b.v.imdb ?? -1) - (a.v.imdb ?? -1),
      title: (a, b) => a.v.title.localeCompare(b.v.title, 'ru'),
      year: (a, b) => (b.v.year || 0) - (a.v.year || 0),
    }[sort];
    return xs.sort(cmp);
  }, [all, sort, type, genre, by, fresh]);

  const genres = useMemo(() => GENRE_CODES.filter((g) => all.some(({ v }) => v.genres.includes(g))), [all]);
  const filtered = type || genre || by || fresh;

  return html`<div class="wrap">
    <header class="page-head">
      <div class="row">
        <h1 class="h1">Хотим посмотреть</h1>
        <div style="display:flex; gap:8px; flex-wrap:wrap">
          <button class="btn" onClick=${() => setSheet('random')} disabled=${!list.length}><${Icon} n="dice" />Что посмотрим?</button>
          <button class="btn primary" onClick=${() => setSheet('add')}><${Icon} n="plus" />Добавить</button>
        </div>
      </div>
      <span class="count">${all.length ? pl(all.length, ['произведение', 'произведения', 'произведений']) : ''}${filtered && all.length ? ` · показано ${list.length}` : ''}</span>
    </header>

    ${all.length > 0 && html`<div class="toolbar scroll">
      <${Seg} label="Тип" value=${type} onChange=${(x) => setParams({ type: x })}
        options=${[{ value: '', label: 'Всё' }, { value: 'movie', label: 'Фильмы' }, { value: 'tv', label: 'Сериалы' }]} />
      <select class="select" style="width:auto; min-width:150px" aria-label="Жанр" value=${genre} onChange=${(e) => setParams({ g: e.target.value })}>
        <option value="">Все жанры</option>${genres.map((g) => html`<option value=${g}>${genreLabel(g)}</option>`)}
      </select>
      <select class="select" style="width:auto; min-width:170px" aria-label="Кто предложил" value=${by} onChange=${(e) => setParams({ by: e.target.value })}>
        <option value="">Предложил кто угодно</option>
        <option value="egor">Предложил Егор</option><option value="katya">Предложила Катя</option><option value="both">Предложили оба</option>
      </select>
      <${Chip} on=${fresh} onClick=${() => setParams({ fresh: fresh ? '' : '1' })}>Оба ещё не смотрели</${Chip}>
      <label style="margin-left:auto; display:flex; gap:8px; align-items:center" class="meta"><span class="sr">Сортировка</span>
        <select class="select" style="width:auto" value=${sort} onChange=${(e) => setParams({ sort: e.target.value === 'added' ? '' : e.target.value })}>
          ${Object.entries(SORTS).map(([k, l]) => html`<option value=${k}>${l}</option>`)}
        </select></label>
    </div>`}

    ${!all.length ? html`<${Empty} title="Список пока пуст" action=${html`<button class="btn primary" onClick=${() => setSheet('add')}><${Icon} n="plus" />Добавить первый фильм</button>`}>
        Добавляйте сюда то, что хотите посмотреть: найдите по названию или внесите вручную. После оценки фильм сам переедет в «Просмотрено».</${Empty}>`
      : !list.length ? html`<${Empty} title="Ничего не подходит">Снимите часть фильтров.</${Empty}>`
        : html`<div class="wl-grid">${list.map(({ v }) => html`<${Card} key=${v.id} v=${v} showGenre=${false} />`)}</div>`}

    ${sheet === 'add' && html`<${AddSheet} onClose=${() => { setSheet(null); if (p.get('add')) setParams({ add: '' }); }} />`}
    ${sheet === 'random' && html`<${RandomSheet} items=${list} onClose=${() => setSheet(null)} />`}
  </div>`;
}

// ── Добавление: поиск → форма ─────────────────────────────────────────
export function AddSheet({ onClose }) {
  const [q, setQ] = useState('');
  const [remote, setRemote] = useState({ items: [], hidden: 0, loading: false, error: null });
  const [picked, setPicked] = useState(null);
  const [manual, setManual] = useState(false);
  const runRemote = useMemo(() => debounce(async (text) => {
    if (text.trim().length < 2) { setRemote({ items: [], hidden: 0, loading: false, error: null }); return; }
    setRemote((r) => ({ ...r, loading: true, error: null }));
    try {
      const r = await tmdb.search(text);
      setRemote({ items: r.items, hidden: r.hiddenNoPoster, loading: false, error: null });
    } catch (e) { setRemote({ items: [], hidden: 0, loading: false, error: e.message }); }
  }, 380), []);
  useEffect(() => { runRemote(q); }, [q]);

  const local = searchLocal(q, 8);
  const merged = useMemo(() => {
    const seen = new Set(), out = [];
    for (const it of local) { seen.add(it.id); out.push({ key: it.id, type: it.type, title: it.title, orig: it.orig, year: it.year, poster: it.poster, genres: it.genres, imdb: it.r, inCatalog: true }); }
    for (const r of remote.items) if (!seen.has(r.key)) { seen.add(r.key); out.push({ ...r, imdb: catalog.byId.get(r.key)?.r ?? null }); }
    return out;
  }, [q, remote.items, catalog.version]);

  if (manual) return html`<${Sheet} title="Добавить вручную" onClose=${onClose}><${ManualForm} initialTitle=${q} onDone=${onClose} onBack=${() => setManual(false)} /></${Sheet}>`;
  if (picked) return html`<${Sheet} title="В «Хотим посмотреть»" onClose=${onClose}><${WatchlistForm} item=${picked} mode="add" onDone=${onClose} onBack=${() => setPicked(null)} /></${Sheet}>`;

  return html`<${Sheet} title="Добавить фильм или сериал" onClose=${onClose} wide>
    <div class="searchbox"><${Icon} n="search" /><input class="input" type="search" placeholder="Название на русском или в оригинале" value=${q} onInput=${(e) => setQ(e.target.value)} autofocus /></div>
    ${!tmdb.hasToken() && html`<div class="notice">Поиск идёт только по каталогу: ключ TMDB ещё не добавлен в <a class="link" href="#/settings" onClick=${onClose}>настройках</a>.</div>`}
    <div>
      ${merged.map((r) => {
        const e = state.data.entries.get(r.key) || state.data.entries.get(store.findDuplicate({ id: r.key })?.id);
        const tag = e?.in_watchlist ? 'Уже в списке' : e && e.watch_state !== 'none' ? WATCH_STATES[e.watch_state] : '';
        return html`<button class="result" key=${r.key} onClick=${() => (e?.in_watchlist ? (toast('Уже в «Хотим посмотреть»'), onClose(), openTitle(r.key)) : setPicked(r))}>
          <${Poster} src=${r.poster} title=${r.title} size="w92" />
          <div><div class="t">${r.title}</div><div class="s">${[r.year, r.type === 'tv' ? 'сериал' : 'фильм', r.orig].filter(Boolean).join(', ')}</div></div>
          <div class="tag">${tag || (r.imdb ? html`<${Imdb} r=${r.imdb} />` : '')}</div>
        </button>`;
      })}
      ${remote.loading && html`<div style="padding:14px 0"><${Spinner} /></div>`}
      ${remote.error && html`<p class="small">${remote.error} ${local.length ? 'Показаны совпадения из каталога.' : ''}</p>`}
      ${q.trim().length >= 2 && !remote.loading && !merged.length && !remote.error && html`<p class="muted">Ничего не нашлось.</p>`}
      ${remote.hidden > 0 && html`<p class="small">Ещё ${remote.hidden} результ. без постера скрыто — такие можно внести вручную.</p>`}
    </div>
    <div class="form-actions" style="justify-content:space-between">
      <button class="btn quiet" onClick=${() => setManual(true)}>Нет в поиске? Добавить вручную</button>
    </div>
  </${Sheet}>`;
}

// Подготовка снимка выбранного результата поиска.
async function snapshotFor(item) {
  if (item.inCatalog || catalog.byId.has(item.key)) {
    const id = store.ensureTitle(item.key);
    store.enrichTitle(id);
    return id;
  }
  try {
    const d = await tmdb.details(item.key);
    const imdb = d.imdb_id ? await imdbRating(d.imdb_id) : null;
    return store.ensureTitle(tmdb.toTitleRow(d, imdb));
  } catch {
    // Нет сети: сохраняем то, что дал поиск; подробности подтянутся при открытии карточки.
    return store.ensureTitle({ id: item.key, media_type: item.type, tmdb_id: +item.key.slice(1), title_ru: item.title,
      title_orig: item.orig || null, year: item.year, poster_path: item.poster, genres: item.genres || [] });
  }
}

export function WatchlistForm({ item, id, mode, onDone, onBack, ensure }) {
  const e = id ? store.getEntry(id) : null;
  const [by, setBy] = useState(e?.suggested_by || state.member);
  const [genres, setGenres] = useState(e?.user_genres?.length ? e.user_genres : (item?.genres || (id ? store.titleView(id)?.genres : []) || []));
  const [comment, setComment] = useState(e?.comment || '');
  const [busy, setBusy] = useState(false);
  const title = item?.title || (id ? store.titleView(id)?.title : '');
  const existing = item ? (state.data.entries.get(item.key) || state.data.entries.get(store.findDuplicate({ id: item.key })?.id)) : null;

  const save = async () => {
    setBusy(true);
    let tid = id;
    if (mode === 'add') {
      tid = ensure ? ensure() : await snapshotFor(item);
      const cur = store.getEntry(tid);
      if (cur.in_watchlist) { toast('Это уже есть в «Хотим посмотреть»'); onDone(); return; }
      const baseGenres = store.titleView(tid)?.cat?.genres || state.data.titles.get(tid)?.genres || [];
      const custom = genres.join() !== baseGenres.join() ? genres : null;
      store.addToWatchlist(tid, { suggested_by: by, comment, user_genres: custom });
      toast(`«${title}» — в списке`, { action: () => store.removeFromWatchlist(tid) });
    } else {
      store.updateWatchlistMeta(tid, { suggested_by: by, comment, user_genres: genres });
      toast('Изменения сохранены');
    }
    onDone();
  };
  const remove = () => {
    const undo = store.removeFromWatchlist(id);
    toast(`«${title}» убран из списка`, { action: undo });
    onDone();
  };
  return html`<div class="form-grid">
    <p class="h3" style="margin:0">${title}</p>
    ${existing && existing.watch_state !== 'none' && mode === 'add' && html`<div class="notice">
      <b>${WATCH_STATES[existing.watch_state]}.</b>
      ${['egor', 'katya'].map((m) => store.scoreOf(existing.title_id, m) !== null && html` ${NAMES[m]}: ${fmtScore(+store.scoreOf(existing.title_id, m))}.`)}
      Его можно добавить снова — например, чтобы посмотреть вместе; оценки сохранятся.</div>`}
    <div class="field"><span>Кто предложил</span>
      <${Seg} label="Кто предложил" value=${by} onChange=${setBy} options=${Object.entries(SUGGESTED).map(([value, label]) => ({ value, label }))} /></div>
    <div class="field"><span>Жанры</span>
      <div class="chips">${GENRE_CODES.map((g) => html`<${Chip} on=${genres.includes(g)} onClick=${() => setGenres(genres.includes(g) ? genres.filter((x) => x !== g) : [...genres, g])}>${genreLabel(g)}</${Chip}>`)}</div></div>
    <label class="field"><span>Комментарий — виден только в карточке</span>
      <textarea class="textarea" value=${comment} onInput=${(ev) => setComment(ev.target.value)} placeholder="Почему хотим посмотреть, кто советовал, под какое настроение" /></label>
    <div class="form-actions">
      ${mode === 'edit' && html`<button class="btn danger" style="margin-right:auto" onClick=${remove}><${Icon} n="trash" />Убрать из списка</button>`}
      ${onBack && html`<button class="btn quiet" onClick=${onBack}>Назад</button>`}
      <button class="btn primary" onClick=${save} disabled=${busy}>${mode === 'add' ? 'Добавить в список' : 'Сохранить'}</button>
    </div>
  </div>`;
}

export function WatchlistSheet({ id, mode, onClose, ensure, title, genres }) {
  return html`<${Sheet} title=${mode === 'add' ? 'В «Хотим посмотреть»' : 'Запись в списке'} onClose=${onClose}>
    <${WatchlistForm} id=${mode === 'edit' ? id : null} item=${mode === 'add' ? { key: id, title, genres } : null} mode=${mode} ensure=${ensure} onDone=${onClose} />
  </${Sheet}>`;
}

// ── Ручная запись ─────────────────────────────────────────────────────
async function resizeImage(file) {
  const bmp = await createImageBitmap(file);
  const w = 342, h = 513;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const scale = Math.max(w / bmp.width, h / bmp.height);
  const dw = bmp.width * scale, dh = bmp.height * scale;
  ctx.drawImage(bmp, (w - dw) / 2, (h - dh) / 2, dw, dh);
  return c.toDataURL('image/jpeg', 0.82);
}

function ManualForm({ initialTitle = '', onDone, onBack }) {
  const [f, setF] = useState({ title_ru: initialTitle, title_orig: '', year: '', media_type: 'movie', imdb_id: '', poster_url: '' });
  const [genres, setGenres] = useState([]);
  const [poster, setPoster] = useState(null);
  const [by, setBy] = useState(state.member);
  const [comment, setComment] = useState('');
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useEffect(() => { loadRatingsIndex(); }, []);
  const pickFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try { setPoster(await resizeImage(file)); } catch { setErr('Не удалось прочитать изображение.'); }
  };
  const save = async () => {
    setErr('');
    if (!f.title_ru.trim()) { setErr('Укажите название.'); return; }
    if (f.year && !(+f.year >= 1870 && +f.year <= 2100)) { setErr('Проверьте год.'); return; }
    let imdbId = f.imdb_id.trim();
    const m = imdbId.match(/tt\d{5,}/);
    if (imdbId && !m) { setErr('IMDb ID выглядит как tt1234567 (его можно взять из адреса страницы на imdb.com).'); return; }
    imdbId = m ? m[0] : null;
    const rating = imdbId ? await imdbRating(imdbId) : null;
    const url = f.poster_url.trim();
    if (url && !/^https:\/\//.test(url)) { setErr('Ссылка на постер должна начинаться с https://'); return; }
    const res = store.createManualTitle({ ...f, imdb_id: imdbId, imdb_rating: rating?.rating ?? null, imdb_votes: rating?.votes ?? null, genres, poster_data: poster, poster_url: url || null });
    if (res.duplicate) {
      toast('Такое произведение уже есть в кинотеке — открываю его');
      onDone();
      openTitle(res.duplicate);
      return;
    }
    store.addToWatchlist(res.id, { suggested_by: by, comment });
    toast(`«${f.title_ru.trim()}» — в списке`);
    onDone();
  };
  return html`<div class="form-grid">
    <div class="form-grid two">
      <label class="field"><span>Название *</span><input class="input" value=${f.title_ru} onInput=${set('title_ru')} /></label>
      <label class="field"><span>Оригинальное название</span><input class="input" value=${f.title_orig} onInput=${set('title_orig')} /></label>
      <label class="field"><span>Год выпуска</span><input class="input" inputmode="numeric" value=${f.year} onInput=${set('year')} /></label>
      <div class="field"><span>Тип</span><${Seg} label="Тип" value=${f.media_type} onChange=${(x) => setF({ ...f, media_type: x })} options=${[{ value: 'movie', label: 'Фильм' }, { value: 'tv', label: 'Сериал' }]} /></div>
    </div>
    <label class="field"><span>IMDb ID — по нему подтянется рейтинг IMDb</span><input class="input" placeholder="tt1234567" value=${f.imdb_id} onInput=${set('imdb_id')} /></label>
    <div class="field"><span>Постер</span>
      <div style="display:flex; gap:14px; align-items:flex-start">
        ${(poster || f.poster_url) && html`<div style="width:72px"><${Poster} src=${poster || f.poster_url} title=${f.title_ru} /></div>`}
        <div class="form-grid" style="flex:1">
          <label class="btn" style="width:max-content"><${Icon} n="upload" />Загрузить изображение<input type="file" accept="image/*" class="sr" onChange=${pickFile} /></label>
          <input class="input" placeholder="или ссылка https://… на официальный постер" value=${f.poster_url} onInput=${set('poster_url')} />
        </div>
      </div></div>
    <div class="field"><span>Жанры</span>
      <div class="chips">${GENRE_CODES.map((g) => html`<${Chip} on=${genres.includes(g)} onClick=${() => setGenres(genres.includes(g) ? genres.filter((x) => x !== g) : [...genres, g])}>${genreLabel(g)}</${Chip}>`)}</div></div>
    <div class="field"><span>Кто предложил</span><${Seg} label="Кто предложил" value=${by} onChange=${setBy} options=${Object.entries(SUGGESTED).map(([value, label]) => ({ value, label }))} /></div>
    <label class="field"><span>Комментарий</span><textarea class="textarea" value=${comment} onInput=${(e) => setComment(e.target.value)} /></label>
    ${err && html`<div class="notice warn">${err}</div>`}
    <div class="form-actions"><button class="btn quiet" onClick=${onBack}>Назад к поиску</button><button class="btn primary" onClick=${save}>Добавить в список</button></div>
  </div>`;
}

// ── Случайный выбор ───────────────────────────────────────────────────
function RandomSheet({ items, onClose }) {
  const [type, setType] = useState('');
  const [fresh, setFresh] = useState(true);
  const pool = items.filter(({ v, e }) => (!type || v.type === type) && (!fresh || e.watch_state === 'none'));
  const [cur, setCur] = useState(null);
  const [spinning, setSpinning] = useState(false);
  const timer = useRef(null);
  const spin = () => {
    if (!pool.length) return;
    const rnd = seeded(Date.now());
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const final = pool[Math.floor(rnd() * pool.length)];
    if (reduce || pool.length === 1) { setCur(final); return; }
    setSpinning(true);
    let i = 0, delay = 60;
    const step = () => {
      i++;
      setCur(pool[Math.floor(rnd() * pool.length)]);
      delay *= 1.17;
      if (delay < 380) timer.current = setTimeout(step, delay);
      else { setCur(final); setSpinning(false); }
    };
    step();
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return html`<${Sheet} title="Что посмотрим?" onClose=${onClose}>
    <div style="display:flex; gap:8px; flex-wrap:wrap">
      <${Seg} label="Тип" value=${type} onChange=${setType} options=${[{ value: '', label: 'Всё' }, { value: 'movie', label: 'Фильм' }, { value: 'tv', label: 'Сериал' }]} />
      <${Chip} on=${fresh} onClick=${() => setFresh(!fresh)}>Оба ещё не смотрели</${Chip}>
    </div>
    <div class="roulette">
      ${cur ? html`<${Poster} src=${cur.v.poster} title=${cur.v.title} className=${spinning ? 'spin' : ''} eager />
        <div><div class="t">${cur.v.title}</div><div class="meta">${cur.v.year || ''} ${cur.v.imdb ? html`· <${Imdb} r=${cur.v.imdb} />` : ''}</div></div>`
        : html`<p class="lede">${pool.length ? `Выберем из ${pl(pool.length, ['варианта', 'вариантов', 'вариантов'])} в вашем списке.` : 'Под эти условия в списке ничего нет.'}</p>`}
      <div style="display:flex; gap:10px; flex-wrap:wrap; justify-content:center">
        <button class="btn primary" onClick=${spin} disabled=${!pool.length || spinning}><${Icon} n="dice" />${cur ? 'Ещё раз' : 'Выбрать случайно'}</button>
        ${cur && !spinning && html`<button class="btn" onClick=${() => { onClose(); setTimeout(() => openTitle(cur.v.id), 50); }}>Открыть карточку</button>`}
      </div>
    </div>
  </${Sheet}>`;
}
