// Настройки: профиль, ключ TMDB, синхронизация, каталог, резервные копии, экспорт/импорт.
import { html, useState, useEffect } from './lib.js';
import * as store from './store.js';
import { state } from './store.js';
import * as tmdb from './tmdb.js';
import * as db from './db.js';
import { catalog, loadCatalog } from './catalog.js';
import { Icon, Spinner, toast, useStore, confirmAction, openTitle } from './ui.js';
import { Footer } from './view-home.js';
import { NAMES, fmtDate, fmtDateTime, fmtScore, pl, download, fmtInt } from './util.js';

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

const KIND = { auto: 'автоматическая', manual: 'вручную', 'pre-import': 'перед импортом', 'pre-restore': 'перед восстановлением' };

export function SettingsView() {
  useStore();
  const me = state.member;
  return html`<div class="wrap">
    <header class="page-head"><h1 class="h1">Настройки и данные</h1></header>
    <div class="settings">
      <${Section} title="Профиль" text="Каждый входит под своим аккаунтом; оценки хранятся отдельно для каждого.">
        <p style="margin:0">Вы вошли как <b class=${`c-${me}`}>${NAMES[me]}</b>${state.session?.user?.email ? html` <span class="meta">(${state.session.user.email})</span>` : ''}.</p>
        <div><button class="btn" onClick=${async () => { if (state.outbox.length && !state.online && !confirmAction('Есть неотправленные изменения. Они сохранятся на устройстве и уйдут после следующего входа. Выйти?')) return; await store.logout(); }}><${Icon} n="logout" />Выйти</button></div>
      </${Section}>

      <${HouseholdName} />
      <${TmdbKey} />
      <${SyncStatus} />
      <${CatalogStatus} />
      <${Backups} />
      <${ExportImport} />
      <${Journal} />
      <${Install} />
      <${Section} title="Устройство" text="Сброс кэша не трогает ваши оценки и списки.">
        <div><button class="btn" onClick=${async () => { await db.clear('cache'); await db.clear('cacheTimes'); toast('Кэш TMDB очищен'); }}><${Icon} n="refresh" />Очистить кэш описаний и постеров</button></div>
        <p class="small" style="margin:0">Хранилище устройства: ${db.persistent ? 'постоянное (IndexedDB)' : 'временное — браузер не дал IndexedDB, данные держатся только в Supabase'}.</p>
      </${Section}>
    </div>
    <${Footer} />
  </div>`;
}

function Section({ title, text, children }) {
  return html`<section class="set-sec">
    <div><h2 class="h3">${title}</h2>${text && html`<p class="small" style="margin:0">${text}</p>`}</div>
    <div>${children}</div>
  </section>`;
}

function HouseholdName() {
  const cur = store.setting('household_name') || 'Кинотека Егора и Кати';
  const [v, setV] = useState(cur);
  useEffect(() => setV(cur), [cur]);
  return html`<${Section} title="Название кинотеки" text="Показывается на главной у вас обоих.">
    <div style="display:flex; gap:10px; flex-wrap:wrap">
      <input class="input" style="max-width:420px" value=${v} onInput=${(e) => setV(e.target.value)} maxlength="80" />
      <button class="btn" disabled=${v.trim() === cur || !v.trim()} onClick=${() => { store.setSetting('household_name', v.trim()); toast('Название сохранено'); }}>Сохранить</button>
    </div>
  </${Section}>`;
}

function TmdbKey() {
  const saved = store.setting('tmdb_token') || '';
  const [v, setV] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const save = async () => {
    setBusy(true); setMsg(null);
    const r = await tmdb.testToken(v);
    setBusy(false);
    setMsg(r);
    if (r.ok) { store.setSetting('tmdb_token', v.trim()); setV(''); toast('Ключ TMDB сохранён — он доступен на всех ваших устройствах'); }
  };
  return html`<${Section} title="Ключ TMDB" text="Нужен для русских описаний, постеров, поиска и состава. Хранится в вашей базе Supabase и виден только вам двоим.">
    <p style="margin:0">${saved ? html`Ключ добавлен: <span class="meta">${saved.slice(0, 6)}…${saved.slice(-4)}</span>` : html`<b>Ключ ещё не добавлен.</b>`}</p>
    <div style="display:flex; gap:10px; flex-wrap:wrap">
      <input class="input" style="max-width:520px" type=${show ? 'text' : 'password'} placeholder="API Read Access Token (eyJ…) или API Key" value=${v} onInput=${(e) => setV(e.target.value)} autocomplete="off" />
      <button class="btn quiet" onClick=${() => setShow(!show)}>${show ? 'Скрыть' : 'Показать'}</button>
      <button class="btn primary" disabled=${!v.trim() || busy} onClick=${save}>${busy ? 'Проверяем…' : 'Проверить и сохранить'}</button>
    </div>
    ${msg && html`<div class=${`notice ${msg.ok ? '' : 'warn'}`}>${msg.text}</div>`}
    <p class="small" style="margin:0">Где взять: themoviedb.org → войти → Settings → API → «API Read Access Token».</p>
  </${Section}>`;
}

function SyncStatus() {
  const s = state.sync;
  return html`<${Section} title="Синхронизация" text="Изменения сначала сохраняются на устройстве, затем уходят в Supabase. Ничего не теряется без сети.">
    <dl class="kv">
      <dt>Сеть</dt><dd>${state.online ? 'есть' : 'нет'}</dd>
      <dt>Живое обновление</dt><dd>${s.realtime ? 'включено' : 'нет (обновляем опросом раз в полминуты)'}</dd>
      <dt>Последняя сверка</dt><dd>${s.lastSync ? fmtDateTime(s.lastSync) : 'ещё не было'}</dd>
      <dt>Ждут отправки</dt><dd>${state.outbox.length}</dd>
    </dl>
    ${s.error && html`<div class="notice warn">${s.error}</div>`}
    ${state.failed.length > 0 && html`<div class="notice warn">
      <b>Сервер не принял ${pl(state.failed.length, ['изменение', 'изменения', 'изменений'])}.</b>
      <ul style="margin:0; padding-left:18px">${state.failed.slice(0, 5).map((f) => html`<li>${f.table}: ${f.error}</li>`)}</ul>
      <div style="display:flex; gap:8px; flex-wrap:wrap">
        <button class="btn sm" onClick=${() => store.retryFailed()}>Попробовать снова</button>
        <button class="btn sm danger" onClick=${() => { if (confirmAction('Отменить эти изменения и взять версию с сервера?')) store.discardFailed(); }}>Отменить их</button>
      </div></div>`}
    <div><button class="btn" disabled=${!state.online} onClick=${async () => { await store.syncNow(); toast('Синхронизировано'); }}><${Icon} n="refresh" />Синхронизировать сейчас</button></div>
  </${Section}>`;
}

function CatalogStatus() {
  return html`<${Section} title="Каталог" text="Собирается раз в месяц в GitHub Actions из наборов данных IMDb и TMDB.">
    ${catalog.status === 'ready' ? html`<dl class="kv">
        <dt>Обновлён</dt><dd>${fmtDate(catalog.built)}</dd>
        <dt>Фильмов</dt><dd>${fmtInt(catalog.counts.movies)}</dd>
        <dt>Сериалов</dt><dd>${fmtInt(catalog.counts.series)}</dd>
        <dt>Отбор</dt><dd>${catalog.filter ? `${catalog.filter.years.join('–')}, IMDb выше ${catalog.filter.minRatingExclusive.toFixed(1)}, от ${fmtInt(catalog.filter.minVotes)} голосов` : ''}</dd>
      </dl>`
      : catalog.status === 'missing' ? html`<div class="notice"><b>Каталог ещё не собран.</b> Запустите в репозитории Actions → «Каталог кино» → Run workflow. Подробности — в README.</div>`
        : catalog.status === 'loading' ? html`<${Spinner} />` : html`<div class="notice warn">Каталог не загрузился.</div>`}
    <div><button class="btn" onClick=${() => loadCatalog(true)}><${Icon} n="refresh" />Проверить обновление</button></div>
  </${Section}>`;
}

function Backups() {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { if (!state.online) { setList({ error: 'Нужна сеть.' }); return; } setList(await store.listBackups()); };
  useEffect(() => { load(); }, []);
  const make = async () => { setBusy(true); const r = await store.makeBackup('manual'); setBusy(false); if (r.error) toast(r.error, { err: true }); else { toast('Копия создана'); load(); } };
  const restore = async (b) => {
    if (!confirmAction(`Восстановить данные из копии от ${fmtDateTime(b.created_at)}? Записи из копии заменят текущие с тем же фильмом. Перед этим будет сохранена страховочная копия.`)) return;
    setBusy(true); const r = await store.restoreBackup(b.id); setBusy(false);
    if (r.error) toast(r.error, { err: true }); else { toast(`Восстановлено записей: ${r.count}`); load(); }
  };
  return html`<${Section} title="Резервные копии" text="Хранятся в Supabase. Приложение само делает копию раз в неделю, а при включённом pg_cron сервер делает её каждую ночь.">
    <div><button class="btn" disabled=${busy || !state.online} onClick=${make}><${Icon} n="archive" />Создать копию сейчас</button></div>
    ${list === null ? html`<${Spinner} />` : list.error ? html`<p class="small">${list.error}</p>`
      : !list.items.length ? html`<p class="small">Копий пока нет.</p>`
        : html`<div>${list.items.slice(0, 12).map((b) => html`<div class="backup-row">
            <span>${fmtDateTime(b.created_at)} <span class="meta">· ${KIND[b.kind] || b.kind}${b.created_by ? ` · ${NAMES[b.created_by] || b.created_by}` : ''} · ${b.counts?.titles ?? 0} произв., ${b.counts?.ratings ?? 0} оценок</span></span>
            <button class="btn sm" disabled=${busy} onClick=${() => restore(b)}>Восстановить</button></div>`)}</div>`}
  </${Section}>`;
}

function ExportImport() {
  const doExport = () => {
    const data = store.exportData();
    download(`cinema-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 1));
    toast('Файл сохранён');
  };
  const doImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { toast('Не удалось прочитать файл: это не JSON.', { err: true }); return; }
    const problem = store.validateImport(data);
    if (problem) { toast(problem, { err: true }); return; }
    if (!confirmAction(`Импортировать ${pl(data.titles.length, ['произведение', 'произведения', 'произведений'])} и ${pl(data.ratings.length, ['оценку', 'оценки', 'оценок'])}? Совпадающие записи заменятся записями из файла.`)) return;
    const r = await store.importData(data);
    if (r.error) toast(r.error, { err: true }); else toast(`Импортировано записей: ${r.count}`);
  };
  return html`<${Section} title="Экспорт и импорт" text="Файл JSON со всеми списками, оценками и заметками. Ключ TMDB в файл не попадает.">
    <div style="display:flex; gap:10px; flex-wrap:wrap">
      <button class="btn" onClick=${doExport}><${Icon} n="download" />Скачать файл</button>
      <label class="btn"><${Icon} n="upload" />Загрузить из файла<input type="file" accept="application/json,.json" class="sr" onChange=${doImport} /></label>
    </div>
  </${Section}>`;
}

function Journal() {
  const [st, setSt] = useState(null);
  return html`<${Section} title="Журнал оценок" text="Каждое изменение оценки записывается на сервере и не может быть стёрто из приложения.">
    ${st === null ? html`<div><button class="btn" onClick=${async () => { setSt({ loading: true }); setSt(await store.fetchHistory(null, 80)); }}>Показать последние изменения</button></div>`
      : st.loading ? html`<${Spinner} />` : st.error ? html`<p class="small">${st.error}</p>`
        : html`<ul class="history">${st.items.map((h) => {
          const v = store.titleView(h.title_id);
          return html`<li><time>${fmtDateTime(h.changed_at)}</time><span class=${`c-${h.member}`}>${NAMES[h.member]}</span>
            <button class="link" onClick=${() => openTitle(h.title_id)}>${v?.title || h.title_id}</button>
            <span>${h.old_score === null ? '' : `${fmtScore(+h.old_score)} → `}${h.new_score === null ? 'оценка удалена' : fmtScore(+h.new_score)}</span></li>`;
        })}</ul>`}
  </${Section}>`;
}

function Install() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  return html`<${Section} title="Приложение на экране" text="Кинотеку можно установить как приложение: отдельная иконка, полный экран, работа без сети.">
    ${standalone ? html`<p style="margin:0">Уже установлено.</p>` : html`
      ${installPrompt && html`<div><button class="btn primary" onClick=${async () => { installPrompt.prompt(); installPrompt = null; }}>Установить</button></div>`}
      <p class="small" style="margin:0">iPhone и iPad: Safari → «Поделиться» → «На экран „Домой“». Android: меню Chrome → «Установить приложение».</p>`}
  </${Section}>`;
}
