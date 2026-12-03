// Точка входа: загрузка, вход, каркас, навигация.
import { html, render, useState, useEffect } from './lib.js';
import { state, boot, configured, login, flush, pull, setting } from './store.js';
import { catalog, loadCatalog } from './catalog.js';
import { useRoute, useStore, Toasts, Icon, Mark, go, toast } from './ui.js';
import { NAMES } from './util.js';
import { HomeView } from './view-home.js';
import { WatchlistView } from './view-watchlist.js';
import { CatalogView } from './view-catalog.js';
import { RecsView } from './view-recs.js';
import { ArchiveView } from './view-archive.js';
import { StatsView } from './view-stats.js';
import { SettingsView } from './view-settings.js';
import { DetailView } from './view-detail.js';

const ROUTES = [
  { path: '/', label: 'Главная', short: 'Главная', icon: 'home', view: HomeView },
  { path: '/watchlist', label: 'Хотим посмотреть', short: 'Хотим', icon: 'list', view: WatchlistView },
  { path: '/catalog', label: 'Каталог', short: 'Каталог', icon: 'grid', view: CatalogView },
  { path: '/recs', label: 'Советы', short: 'Советы', icon: 'match', view: RecsView },
  { path: '/archive', label: 'Просмотрено', short: 'Архив', icon: 'archive', view: ArchiveView },
  { path: '/stats', label: 'Статистика', short: 'Статистика', icon: 'stats', view: StatsView, desktopOnly: true },
  { path: '/settings', label: 'Настройки', short: 'Настройки', icon: 'settings', view: SettingsView, hidden: true },
];

function SetupScreen() {
  return html`<main class="login">
    <h1 class="login-title">Cinéma</h1>
    <div class="prose">
      <p>Приложение загружено, но ещё не подключено к базе данных.</p>
      <p>Откройте файл <b>config.js</b> в репозитории и вставьте адрес проекта Supabase и публичный ключ (Project Settings → API). Подробная инструкция — в README.md.</p>
    </div>
  </main>`;
}

function LoginScreen() {
  const [who, setWho] = useState(() => localStorage.getItem('cinema-last-who') || '');
  const [email, setEmail] = useState(() => (localStorage.getItem('cinema-last-who') ? localStorage.getItem(`cinema-email-${localStorage.getItem('cinema-last-who')}`) || '' : ''));
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(state.authProblem === 'not-member' ? 'Этот аккаунт не привязан к кинотеке. Выполните supabase-members.sql.' : '');
  const choose = (m) => { setWho(m); setEmail(localStorage.getItem(`cinema-email-${m}`) || ''); setErr(''); };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    const r = await login(email, pw);
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    if (who) { localStorage.setItem('cinema-last-who', who); localStorage.setItem(`cinema-email-${who}`, email.trim()); }
  };
  return html`<main class="login">
    <div style="display:grid; gap:14px">
      <${Mark} className="wordmark-mark" />
      <h1 class="login-title">Cinéma</h1>
      <p class="lede">Наша кинотека. Кто смотрит?</p>
    </div>
    <div class="login-who" role="group" aria-label="Кто входит">
      ${['egor', 'katya'].map((m) => html`<button class=${m} aria-pressed=${who === m} onClick=${() => choose(m)}>
        <span class="bar" /><span class="n">${NAMES[m]}</span></button>`)}
    </div>
    ${who && html`<form onSubmit=${submit} class="form-grid" style="max-width:440px">
      <label class="field"><span>Почта</span><input class="input" type="email" autocomplete="username" required value=${email} onInput=${(e) => setEmail(e.target.value)} /></label>
      <label class="field"><span>Пароль</span><input class="input" type="password" autocomplete="current-password" required value=${pw} onInput=${(e) => setPw(e.target.value)} /></label>
      ${err && html`<div class="notice warn">${err}</div>`}
      <div><button class="btn primary" disabled=${busy}>${busy ? 'Входим…' : 'Войти'}</button></div>
    </form>`}
    ${!who && err && html`<div class="notice warn">${err}</div>`}
  </main>`;
}

function SyncIndicator() {
  const s = state.sync;
  const pending = state.outbox.length;
  let cls = 'ok', text = 'Синхронизировано';
  if (!state.online) { cls = 'err'; text = pending ? `Офлайн · ${pending} ждут отправки` : 'Офлайн'; }
  else if (s.status === 'syncing') { cls = 'busy'; text = 'Синхронизация'; }
  else if (s.status === 'error' || state.failed.length) { cls = 'err'; text = state.failed.length ? 'Есть несохранённые изменения' : 'Нет связи с базой'; }
  else if (pending) { cls = 'busy'; text = `Отправка (${pending})`; }
  return html`<a href="#/settings" class=${`syncdot ${cls}`} title=${text}><i /><span class="sr">${text}</span></a>`;
}

function Shell() {
  useStore();
  const route = useRoute();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const f = () => setScrolled(window.scrollY > 8);
    window.addEventListener('scroll', f, { passive: true });
    return () => window.removeEventListener('scroll', f);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
    // Без realtime подтягиваем изменения другого устройства при каждом переходе.
    if (!state.sync.realtime && Date.now() - Date.parse(state.sync.lastSync || 0) > 8000) pull();
  }, [route.path]);
  const current = ROUTES.find((r) => r.path === route.path) || ROUTES[0];
  const View = current.view;
  const detailId = route.params.get('t');
  const mobileTabs = ROUTES.filter((r) => !r.hidden && !r.desktopOnly);
  const me = state.member;

  return html`<div class="app">
    <header class=${`topbar ${scrolled ? 'scrolled' : ''}`}>
      <div class="wrap topbar-in">
        <a href="#/" class="wordmark" aria-label="Cinéma — на главную"><${Mark} /><span>Cinéma</span></a>
        <nav class="nav" aria-label="Разделы">
          ${ROUTES.filter((r) => !r.hidden).map((r) => html`<a href=${`#${r.path}`} aria-current=${current.path === r.path ? 'page' : undefined}>${r.label}</a>`)}
        </nav>
        <div class="topbar-right">
          <${SyncIndicator} />
          <a href="#/settings" class="who" aria-label="Настройки и профиль">
            <span class=${`who-dot ${me || ''}`}>${me ? NAMES[me][0] : '?'}</span>
            <span>${me ? NAMES[me] : 'Гость'}</span>
          </a>
        </div>
      </div>
    </header>
    ${!state.online && html`<div class="banner"><div class="wrap"><${Icon} n="cloudoff" width="18" height="18" />
      <span><b>Нет сети.</b> Всё работает на сохранённых данных, изменения отправятся автоматически${state.outbox.length ? ` (в очереди: ${state.outbox.length})` : ''}.</span></div></div>`}
    ${state.online && state.authProblem === 'expired' && html`<div class="banner"><div class="wrap"><span><b>Сессия истекла.</b> Изменения сохранены на устройстве — войдите снова, чтобы их отправить.</span>
      <a class="btn sm" href="#/settings">Войти</a></div></div>`}
    ${state.failed.length > 0 && html`<div class="banner"><div class="wrap"><span><b>${state.failed.length} изм. не принял сервер.</b> Данные сохранены на устройстве.</span><a class="btn sm" href="#/settings">Разобраться</a></div></div>`}
    <main class="main" id="main">
      <${View} route=${route} key=${current.path} />
    </main>
    <nav class="tabbar" aria-label="Разделы">
      ${mobileTabs.map((r) => html`<a href=${`#${r.path}`} aria-current=${current.path === r.path || (r.path === '/archive' && current.path === '/stats') ? 'page' : undefined}><${Icon} n=${r.icon} /><span>${r.short}</span></a>`)}
    </nav>
    ${detailId && html`<${DetailView} id=${detailId} key=${detailId} />`}
    <${Toasts} />
  </div>`;
}

function Root() {
  useStore();
  if (!configured) return html`<${SetupScreen} />`;
  if (!state.booted) return html`<div class="login"><span class="spinner" /></div>`;
  if (!state.member) return html`<${LoginScreen} />`;
  return html`<${Shell} />`;
}

// ── Старт ────────────────────────────────────────────────────────────
async function start() {
  render(html`<${Root} />`, document.getElementById('root'));
  loadCatalog();
  await boot();
  const name = setting('household_name');
  if (name) document.title = `${name} — Cinéma`;
}
start();

// Service worker: офлайн-режим и установка как приложение.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            toast('Доступна новая версия приложения', { action: () => { nw.postMessage('skip-waiting'); }, label: 'Обновить' });
          }
        });
      });
    }).catch(() => {});
    let reloaded = false;
    // Перезагружаемся только при обновлении версии, а не при первой установке.
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  });
}

// Перед закрытием пробуем отправить очередь.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
export { catalog, go };
