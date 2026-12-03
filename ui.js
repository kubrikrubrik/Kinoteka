// Общие компоненты интерфейса, маршрутизация, тосты.
import { html, useState, useEffect, useRef, useCallback } from './lib.js';
import { state, subscribe } from './store.js';
import { catalog, onCatalog } from './catalog.js';
import * as tmdb from './tmdb.js';
import { fmtImdb, fmtScore, genreLabel, NAMES } from './util.js';

// ── Маршрутизация (hash) ──────────────────────────────────────────────
export function parseHash() {
  const h = location.hash.slice(1) || '/';
  const [path, qs] = h.split('?');
  return { path: path || '/', params: new URLSearchParams(qs || '') };
}
function buildHash(path, params) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === '' || v === null || v === undefined || v === false || (Array.isArray(v) && !v.length)) continue;
    qs.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = qs.toString();
  return `#${path}${s ? `?${s}` : ''}`;
}
export function go(path, params = {}, { replace = false, state: st = null } = {}) {
  const h = buildHash(path, params);
  if (h === location.hash && !replace) return;
  if (replace) history.replaceState(st || history.state, '', h); else history.pushState(st, '', h);
  window.dispatchEvent(new Event('routechange'));
}
export function setParams(patch, { replace = true } = {}) {
  const r = parseHash();
  const p = Object.fromEntries(r.params);
  for (const [k, v] of Object.entries(patch)) p[k] = v;
  go(r.path, p, { replace });
}
export function useRoute() {
  const [r, setR] = useState(parseHash);
  useEffect(() => {
    const f = () => setR(parseHash());
    window.addEventListener('hashchange', f);
    window.addEventListener('popstate', f);
    window.addEventListener('routechange', f);
    return () => { window.removeEventListener('hashchange', f); window.removeEventListener('popstate', f); window.removeEventListener('routechange', f); };
  }, []);
  return r;
}
export function openTitle(id) {
  const r = parseHash();
  const p = Object.fromEntries(r.params);
  if (p.t === id) return;
  const nested = !!p.t;
  p.t = id;
  if (nested) go(r.path, p, { replace: true, state: history.state });
  else go(r.path, p, { state: { detail: true } });
}
export function closeTitle() {
  if (history.state && history.state.detail) { history.back(); return; }
  const r = parseHash();
  const p = Object.fromEntries(r.params);
  delete p.t;
  go(r.path, p, { replace: true, state: null });
}

// ── Подписка на изменения данных ──────────────────────────────────────
export function useStore() {
  const [, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((v) => v + 1);
    const a = subscribe(bump), b = onCatalog(bump);
    return () => { a(); b(); };
  }, []);
  return `${state.version}:${catalog.version}`;
}

// ── Тосты ─────────────────────────────────────────────────────────────
let toasts = [];
const toastListeners = new Set();
export function toast(text, opts = {}) {
  const id = Math.random().toString(36).slice(2);
  toasts = [...toasts.slice(-2), { id, text, ...opts }];
  toastListeners.forEach((f) => f());
  setTimeout(() => dismissToast(id), opts.action ? 7000 : 3800);
}
function dismissToast(id) { toasts = toasts.filter((t) => t.id !== id); toastListeners.forEach((f) => f()); }
export function Toasts() {
  const [, setV] = useState(0);
  useEffect(() => { const f = () => setV((v) => v + 1); toastListeners.add(f); return () => toastListeners.delete(f); }, []);
  return html`<div class="toasts" role="status" aria-live="polite">
    ${toasts.map((t) => html`<div class=${`toast ${t.err ? 'err' : ''}`} key=${t.id}>
      <span>${t.text}</span>
      ${t.action && html`<button onClick=${() => { t.action(); dismissToast(t.id); }}>${t.label || 'Отменить'}</button>`}
    </div>`)}
  </div>`;
}

// ── Иконки (линейные, 24×24) ──────────────────────────────────────────
const P = {
  home: 'M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z',
  list: 'M7 3.5h10a1 1 0 0 1 1 1V21l-6-4-6 4V4.5a1 1 0 0 1 1-1z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  match: 'M9.5 7.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM14.5 7.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z',
  archive: 'M4 5h16v14H4zM4 9h16M8 3v4M16 3v4M9 14l2 2 4-4',
  stats: 'M5 20V11M10 20V5M15 20v-7M20 20V8M3 20h18',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5 20 20',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  check: 'M5 12.5 10 17l9-10',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  shuffle: 'M4 7h3c4 0 6 10 10 10h3M4 17h3c1.6 0 2.8-1.6 3.8-3.6M13.2 9.6C14.2 7.6 15.4 7 17 7h3M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5',
  filter: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  cloudoff: 'M4 4l16 16M8.5 8.6A5 5 0 0 0 7 18h10.5M19.7 16.4A3.5 3.5 0 0 0 17.5 11 5.5 5.5 0 0 0 10.6 6.8',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.4 7.4 0 0 1-2 1.2L14.8 21h-4l-.3-2.4a7.4 7.4 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-2.4L4.6 9.9l2-3.4 1.9.7a7.4 7.4 0 0 1 2-1.2L10.8 3h4l.3 2.4a7.4 7.4 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 2.4z',
  star: 'M12 4l2.4 5 5.6.8-4 3.9.9 5.5L12 16.6 7.1 19.2l.9-5.5-4-3.9 5.6-.8z',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  dice: 'M5 5h14v14H5zM9 9h.01M15 15h.01M15 9h.01M9 15h.01M12 12h.01',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
};
export function Icon({ n, ...rest }) {
  return html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ...${rest}><path d=${P[n] || ''} /></svg>`;
}

export function Mark({ className = 'wordmark-mark' }) {
  return html`<svg class=${className} viewBox="0 0 30 18" aria-hidden="true">
    <circle cx="9" cy="9" r="8" fill="#E8603F" />
    <circle cx="21" cy="9" r="8" fill="#3FAE9F" />
    <path d="M15 3.7a8 8 0 0 1 0 10.6 8 8 0 0 1 0-10.6z" fill="#EFE8DA" />
  </svg>`;
}

// ── Постер ────────────────────────────────────────────────────────────
// Только настоящие постеры TMDB (или загруженный вами для ручной записи).
// Если картинка не загрузилась (нет сети), честно показываем название.
export function Poster({ src, title, year, size = 'w342', eager = false, sizes = '(max-width: 700px) 45vw, 200px', className = '' }) {
  const [st, setSt] = useState(src ? 'loading' : 'none');
  const prev = useRef(src);
  if (prev.current !== src) { prev.current = src; if (st !== (src ? 'loading' : 'none')) setSt(src ? 'loading' : 'none'); }
  // Картинка из кэша может загрузиться раньше, чем навесится обработчик, — проверяем сразу.
  const imgRef = useCallback((el) => {
    if (el && el.complete && el.naturalWidth > 0) setSt('loaded');
  }, [src]);
  const url = tmdb.img(src, size);
  const set = tmdb.srcset(src);
  return html`<div class=${`poster ${className}`}>
    ${url && st !== 'error' && html`<img ref=${imgRef} src=${url} srcset=${set} sizes=${set ? sizes : undefined} alt=${title ? `Постер: ${title}` : ''}
      loading=${eager ? 'eager' : 'lazy'} decoding="async" class=${st === 'loaded' ? 'loaded' : ''}
      onLoad=${() => setSt('loaded')} onError=${() => setSt('error')} />`}
    ${(st === 'error' || st === 'none') && html`<div class="poster-text" aria-hidden=${!!title}>${title}
      <small>${st === 'none' ? (year || 'без постера') : 'постер не загрузился'}</small></div>`}
  </div>`;
}

export function Imdb({ r, votes, showVotes = false }) {
  if (r === null || r === undefined) return html`<span class="imdb"><span class="imdb-mark">IMDb</span>нет данных</span>`;
  return html`<span class="imdb" title=${votes ? `${votes.toLocaleString('ru-RU')} голосов` : ''}><span class="imdb-mark">IMDb</span><b>${fmtImdb(r)}</b>${showVotes && votes ? html`<span>· ${votes.toLocaleString('ru-RU')}</span>` : ''}</span>`;
}

// Карточка сетки: постер, название, год, IMDb, жанр.
export function Card({ v, badges = null, showGenre = true, eager = false }) {
  if (!v) return null;
  return html`<button class="card" onClick=${() => openTitle(v.id)} aria-label=${`${v.title}, ${v.year || ''}`}>
    ${badges && html`<span class="card-badge">${badges}</span>`}
    <${Poster} src=${v.poster} title=${v.title} year=${v.year} eager=${eager} />
    <div>
      <h3 class="card-title">${v.title}</h3>
      <div class="card-meta">
        <span class="num">${v.year || '—'}</span>
        <${Imdb} r=${v.imdb} votes=${v.votes} />
        ${showGenre && v.genres?.[0] && html`<span>${genreLabel(v.genres[0]).toLowerCase()}</span>`}
      </div>
    </div>
  </button>`;
}

// Две плёнки: оценки Егора и Кати рядом.
export function Pair({ e, k, compact = false }) {
  return html`<div class="pair" aria-label=${`Егор ${e ?? 'нет оценки'}, Катя ${k ?? 'нет оценки'}`}>
    <div class="pair-row">
      <span><span class="lab">Е</span><span class="num">${e !== null && e !== undefined ? fmtScore(+e) : '—'}</span></span>
      <span><span class="lab">К</span><span class="num">${k !== null && k !== undefined ? fmtScore(+k) : '—'}</span></span>
    </div>
    ${!compact && html`<div class="pair-track egor"><i style=${`width:${e ? e * 10 : 0}%`} /></div>
    <div class="pair-track katya"><i style=${`width:${k ? k * 10 : 0}%`} /></div>`}
  </div>`;
}

// Ввод оценки 1–10 с шагом 0,5. Сохраняется по отпусканию бегунка.
export function Rater({ member, value, onCommit, label, isMe }) {
  const [v, setV] = useState(value ?? null);
  const dragging = useRef(false);
  useEffect(() => { if (!dragging.current) setV(value ?? null); }, [value]);
  const shown = v ?? 7;
  const pct = ((shown - 1) / 9) * 100;
  const color = member === 'egor' ? 'var(--egor)' : 'var(--katya)';
  const commit = (x) => { dragging.current = false; if (x !== value) onCommit(x); };
  return html`<div class="rater">
    <div class="rater-head">
      <span class=${`rater-name ${member}`}><span>${label || NAMES[member]}${isMe ? '' : ''}</span></span>
      <span class=${`rater-val ${v === null ? 'empty' : ''}`} aria-live="polite">${v === null ? 'нет оценки' : fmtScore(v)}</span>
    </div>
    <div class="rater-row">
      <button class="iconbtn" aria-label="Минус полбалла" onClick=${() => { const x = Math.max(1, (v ?? 7.5) - 0.5); setV(x); commit(x); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 12h12"/></svg></button>
      <input type="range" min="1" max="10" step="0.5" class=${`range ${v === null ? 'unset' : ''}`} value=${shown}
        style=${`--c:${color};--p:${v === null ? 0 : pct}%`}
        aria-label=${`Оценка: ${NAMES[member]}`} aria-valuetext=${v === null ? 'нет оценки' : `${fmtScore(v)} из 10`}
        onInput=${(e) => { dragging.current = true; setV(+e.target.value); }}
        onChange=${(e) => commit(+e.target.value)} />
      <button class="iconbtn" aria-label="Плюс полбалла" onClick=${() => { const x = Math.min(10, (v ?? 6.5) + 0.5); setV(x); commit(x); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 12h12M12 6v12"/></svg></button>
    </div>
    <div class="ticks" aria-hidden="true" style="padding: 0 52px">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => html`<span>${n}</span>`)}</div>
    ${v !== null && html`<div class="rater-actions"><button class="btn quiet sm" onClick=${() => { setV(null); onCommit(null); }}>Убрать оценку</button></div>`}
  </div>`;
}

// ── Шторка / диалог ───────────────────────────────────────────────────
export function Sheet({ title, onClose, wide = false, children, label }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    document.body.classList.add('locked');
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    setTimeout(() => ref.current?.querySelector('input, textarea, select, button:not(.iconbtn)')?.focus?.(), 60);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (!document.querySelector('.detail')) document.body.classList.remove('locked');
      prev?.focus?.();
    };
  }, []);
  return html`<div>
    <div class="sheet-backdrop" onClick=${onClose} />
    <div class=${`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label=${label || title} ref=${ref}>
      <div class="sheet-grip" />
      <div class="sheet-head">
        <h2 class="h3">${title}</h2>
        <button class="iconbtn" onClick=${onClose} aria-label="Закрыть"><${Icon} n="close" /></button>
      </div>
      <div class="sheet-body">${children}</div>
    </div>
  </div>`;
}

export function Seg({ options, value, onChange, label }) {
  return html`<div class="seg" role="group" aria-label=${label}>
    ${options.map((o) => html`<button aria-pressed=${value === o.value} disabled=${o.disabled} title=${o.title || ''}
      onClick=${() => !o.disabled && onChange(o.value)}>${o.label}</button>`)}
  </div>`;
}

export function Chip({ on, onClick, children, cls = '' }) {
  return html`<button class=${`chip ${cls}`} aria-pressed=${!!on} onClick=${onClick}>${children}</button>`;
}

export function Rail({ children, label }) {
  const ref = useRef(null);
  const scroll = (dir) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.8, behavior: 'smooth' });
  return html`<div class="rail-wrap">
    <div class="rail" ref=${ref} role="list" aria-label=${label}>${children}</div>
    <div class="rail-arrows" style="position:absolute; right:0; top:-58px">
      <button class="iconbtn" onClick=${() => scroll(-1)} aria-label="Назад"><${Icon} n="back" /></button>
      <button class="iconbtn" onClick=${() => scroll(1)} aria-label="Вперёд"><${Icon} n="next" /></button>
    </div>
  </div>`;
}

export function Empty({ title, children, action }) {
  return html`<div class="empty"><h2 class="h2">${title}</h2><div class="lede">${children}</div>${action && html`<div>${action}</div>`}</div>`;
}

export function Spinner() { return html`<span class="spinner" aria-label="Загрузка" />`; }

// Подгрузка следующей порции при прокрутке.
export function useInfinite(total, step = 48, resetKey = '') {
  const [n, setN] = useState(step);
  const ref = useRef(null);
  useEffect(() => { setN(step); }, [resetKey]);
  useEffect(() => {
    const el = ref.current;
    if (!el || n >= total) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setN((x) => Math.min(total, x + step)); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [n, total, resetKey]);
  return [n, ref, () => setN((x) => Math.min(total, x + step))];
}

export function useAsync(fn, deps) {
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    let alive = true;
    setSt((s) => ({ ...s, loading: true, error: null }));
    Promise.resolve().then(fn).then(
      (data) => alive && setSt({ loading: false, data, error: null }),
      (error) => alive && setSt({ loading: false, data: null, error }),
    );
    return () => { alive = false; };
  }, deps);
  return st;
}

export function useMedia(q) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const mq = window.matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, [q]);
  return m;
}

// Подсказка для графиков.
let tipEl = null;
export function showTip(e, text) {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tooltip'; document.body.appendChild(tipEl); }
  tipEl.textContent = text;
  tipEl.style.display = 'block';
  const x = Math.min(window.innerWidth - 250, e.clientX + 14);
  tipEl.style.left = `${x}px`;
  tipEl.style.top = `${e.clientY + 14}px`;
}
export function hideTip() { if (tipEl) tipEl.style.display = 'none'; }

export const confirmAction = (text) => window.confirm(text);
export { useCallback };
