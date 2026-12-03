-- ════════════════════════════════════════════════════════════════════
--  Cinéma — наша кинотека. Схема базы данных Supabase.
--  Выполните целиком: Supabase → SQL Editor → New query → вставить → Run.
--  Скрипт можно запускать повторно: он ничего не удаляет.
-- ════════════════════════════════════════════════════════════════════

-- ── 1. Участники ─────────────────────────────────────────────────────
-- Связь аккаунта Supabase Auth с участником кинотеки (egor / katya).
-- Заполняется отдельным скриптом supabase-members.sql.
create table if not exists public.members (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  member       text not null unique check (member in ('egor', 'katya')),
  display_name text not null
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid());
$$;

create or replace function public.my_member() returns text
language sql stable security definer set search_path = public as $$
  select member from public.members where user_id = auth.uid();
$$;

-- ── 2. Произведения (снимок данных TMDB/IMDb или ручная запись) ─────
-- id: m<tmdb id> — фильм, t<tmdb id> — сериал, x<uuid> — добавлено вручную.
create table if not exists public.titles (
  id                text primary key check (id ~ '^(m|t)[0-9]+$' or id ~ '^x[0-9a-f-]{8,}$'),
  media_type        text not null check (media_type in ('movie', 'tv')),
  tmdb_id           integer,
  imdb_id           text check (imdb_id is null or imdb_id ~ '^tt[0-9]+$'),
  title_ru          text not null check (length(title_ru) between 1 and 300),
  title_orig        text,
  year              integer check (year is null or year between 1870 and 2100),
  release_date      date,
  poster_path       text,
  poster_data       text check (poster_data is null or length(poster_data) < 400000),
  backdrop_path     text,
  genres            text[] not null default '{}',
  countries         text[] not null default '{}',
  original_language text,
  runtime           integer,
  seasons           integer,
  episodes          integer,
  tv_status         text,
  imdb_rating       numeric(3,1),
  imdb_votes        integer,
  directors         jsonb not null default '[]',
  cast_top          jsonb not null default '[]',
  keywords          integer[] not null default '{}',
  overview          text,
  is_manual         boolean not null default false,
  extra             jsonb not null default '{}',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        text
);
create unique index if not exists titles_imdb_unique on public.titles (imdb_id) where imdb_id is not null;
create index if not exists titles_updated_idx on public.titles (updated_at);

-- ── 3. Состояние произведения в нашей кинотеке ──────────────────────
create table if not exists public.entries (
  title_id            text primary key references public.titles(id) on delete cascade,
  in_watchlist        boolean not null default false,
  watchlist_added_at  timestamptz,
  suggested_by        text check (suggested_by in ('egor', 'katya', 'both')),
  comment             text check (comment is null or length(comment) <= 4000),
  user_genres         text[],
  watch_state         text not null default 'none'
                      check (watch_state in ('none', 'together', 'egor', 'katya')),
  watched_at          timestamptz,
  dismissed_at        timestamptz,
  dismissed_for       text check (dismissed_for in ('both', 'egor', 'katya')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          text
);
create index if not exists entries_updated_idx on public.entries (updated_at);

-- ── 4. Оценки: у каждого участника своя строка ──────────────────────
create table if not exists public.ratings (
  title_id    text not null references public.titles(id) on delete cascade,
  member      text not null check (member in ('egor', 'katya')),
  score       numeric(3,1) check (score is null or (score >= 1 and score <= 10 and score * 2 = floor(score * 2))),
  note        text check (note is null or length(note) <= 4000),
  favorite    boolean not null default false,
  rated_at    timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  text,
  primary key (title_id, member)
);
create index if not exists ratings_updated_idx on public.ratings (updated_at);

-- ── 5. История изменения оценок (пишется только триггером) ──────────
create table if not exists public.rating_history (
  id          bigint generated always as identity primary key,
  title_id    text not null,
  member      text not null,
  old_score   numeric(3,1),
  new_score   numeric(3,1),
  changed_by  text,
  changed_at  timestamptz not null default now()
);
create index if not exists rating_history_title_idx on public.rating_history (title_id, changed_at desc);

-- ── 6. Общие настройки (название кинотеки, ключ TMDB) ───────────────
create table if not exists public.app_settings (
  key         text primary key,
  value       jsonb,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

-- ── 7. Резервные копии ──────────────────────────────────────────────
create table if not exists public.backups (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  created_by  text,
  kind        text not null default 'manual'
              check (kind in ('auto', 'manual', 'pre-import', 'pre-restore')),
  counts      jsonb not null default '{}',
  payload     jsonb not null
);
create index if not exists backups_created_idx on public.backups (created_at desc);

-- ════════════════════════════════════════════════════════════════════
--  Триггеры
-- ════════════════════════════════════════════════════════════════════

-- Серверное время изменения и автор (по аккаунту, а не по словам клиента).
create or replace function public.tg_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(public.my_member(), new.updated_by);
  return new;
end $$;

drop trigger if exists touch_titles on public.titles;
create trigger touch_titles before insert or update on public.titles
  for each row execute function public.tg_touch();
drop trigger if exists touch_entries on public.entries;
create trigger touch_entries before insert or update on public.entries
  for each row execute function public.tg_touch();
drop trigger if exists touch_ratings on public.ratings;
create trigger touch_ratings before insert or update on public.ratings
  for each row execute function public.tg_touch();
drop trigger if exists touch_settings on public.app_settings;
create trigger touch_settings before insert or update on public.app_settings
  for each row execute function public.tg_touch();

-- Объединение состояний просмотра: none ∪ egor = egor, egor ∪ katya = together.
create or replace function public.watch_union(a text, b text) returns text
language sql immutable as $$
  select case
    when a is null or a = 'none' then coalesce(nullif(b, 'none'), 'none')
    when b is null or b = 'none' then a
    when a = b then a
    else 'together'
  end;
$$;

-- Кто из участников уже поставил оценку этому произведению.
create or replace function public.rated_state(p_title text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when bool_or(member = 'egor') and bool_or(member = 'katya') then 'together'
    when bool_or(member = 'egor') then 'egor'
    when bool_or(member = 'katya') then 'katya'
    else 'none'
  end
  from public.ratings where title_id = p_title and score is not null;
$$;

-- Состояние просмотра никогда не может «забыть» того, кто уже оценил.
-- Так два устройства, оценивающие одновременно, всегда сходятся к верному итогу.
create or replace function public.tg_entries_consistency() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_rated text;
begin
  v_rated := coalesce(public.rated_state(new.title_id), 'none');
  new.watch_state := public.watch_union(new.watch_state, v_rated);
  if tg_op = 'UPDATE' and old.watch_state = 'none' and new.watch_state <> 'none'
     and new.in_watchlist and old.in_watchlist then
    new.in_watchlist := false;                    -- посмотрели → уходит из списка ожидания
  end if;
  return new;
end $$;

drop trigger if exists entries_consistency on public.entries;
create trigger entries_consistency before insert or update on public.entries
  for each row execute function public.tg_entries_consistency();

-- Оценка → отметка о просмотре + запись в историю оценок.
create or replace function public.tg_ratings_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_old numeric; v_new numeric; v_title text; v_member text; v_by text;
begin
  if tg_op = 'DELETE' then
    v_old := old.score; v_new := null; v_title := old.title_id; v_member := old.member; v_by := old.updated_by;
  elsif tg_op = 'UPDATE' then
    v_old := old.score; v_new := new.score; v_title := new.title_id; v_member := new.member; v_by := new.updated_by;
  else
    v_old := null; v_new := new.score; v_title := new.title_id; v_member := new.member; v_by := new.updated_by;
  end if;

  if v_old is distinct from v_new then
    insert into public.rating_history (title_id, member, old_score, new_score, changed_by)
    values (v_title, v_member, v_old, v_new, coalesce(public.my_member(), v_by));
  end if;

  if v_new is not null then
    insert into public.entries (title_id, watch_state)
    values (v_title, v_member)
    on conflict (title_id) do update
      set watch_state = public.watch_union(public.entries.watch_state, excluded.watch_state)
      where public.entries.watch_state is distinct from
            public.watch_union(public.entries.watch_state, excluded.watch_state);
  end if;
  return null;
end $$;

drop trigger if exists ratings_after on public.ratings;
create trigger ratings_after after insert or update or delete on public.ratings
  for each row execute function public.tg_ratings_after();

-- ════════════════════════════════════════════════════════════════════
--  Резервное копирование на стороне сервера
-- ════════════════════════════════════════════════════════════════════
create or replace function public.make_backup(p_kind text default 'manual') returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_payload jsonb; v_counts jsonb;
begin
  if auth.uid() is not null and not public.is_member() then
    raise exception 'Нет доступа к кинотеке';
  end if;
  v_payload := jsonb_build_object(
    'format', 'cinema-backup',
    'version', 1,
    'created_at', now(),
    'titles',         coalesce((select jsonb_agg(to_jsonb(t)) from public.titles t), '[]'::jsonb),
    'entries',        coalesce((select jsonb_agg(to_jsonb(e)) from public.entries e), '[]'::jsonb),
    'ratings',        coalesce((select jsonb_agg(to_jsonb(r)) from public.ratings r), '[]'::jsonb),
    'rating_history', coalesce((select jsonb_agg(to_jsonb(h)) from public.rating_history h), '[]'::jsonb),
    'app_settings',   coalesce((select jsonb_agg(to_jsonb(s)) from public.app_settings s), '[]'::jsonb)
  );
  v_counts := jsonb_build_object(
    'titles',  (select count(*) from public.titles),
    'entries', (select count(*) from public.entries),
    'ratings', (select count(*) from public.ratings where score is not null)
  );
  insert into public.backups (kind, created_by, counts, payload)
  values (coalesce(p_kind, 'manual'), coalesce(public.my_member(), 'сервер'), v_counts, v_payload)
  returning id into v_id;

  -- храним 30 автоматических и 30 остальных копий
  delete from public.backups where id in (
    select id from public.backups where kind = 'auto' order by created_at desc offset 30);
  delete from public.backups where id in (
    select id from public.backups where kind <> 'auto' order by created_at desc offset 30);
  return v_id;
end $$;

-- ════════════════════════════════════════════════════════════════════
--  Безопасность: доступ только у двух участников кинотеки
-- ════════════════════════════════════════════════════════════════════
alter table public.members        enable row level security;
alter table public.titles         enable row level security;
alter table public.entries        enable row level security;
alter table public.ratings        enable row level security;
alter table public.rating_history enable row level security;
alter table public.app_settings   enable row level security;
alter table public.backups        enable row level security;

drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated using (public.is_member());

drop policy if exists titles_all on public.titles;
create policy titles_all on public.titles for all to authenticated
  using (public.is_member()) with check (public.is_member());

drop policy if exists entries_all on public.entries;
create policy entries_all on public.entries for all to authenticated
  using (public.is_member()) with check (public.is_member());

drop policy if exists ratings_all on public.ratings;
create policy ratings_all on public.ratings for all to authenticated
  using (public.is_member()) with check (public.is_member());

drop policy if exists history_read on public.rating_history;
create policy history_read on public.rating_history for select to authenticated using (public.is_member());

drop policy if exists settings_all on public.app_settings;
create policy settings_all on public.app_settings for all to authenticated
  using (public.is_member()) with check (public.is_member());

drop policy if exists backups_read on public.backups;
create policy backups_read on public.backups for select to authenticated using (public.is_member());
drop policy if exists backups_insert on public.backups;
create policy backups_insert on public.backups for insert to authenticated with check (public.is_member());
drop policy if exists backups_delete on public.backups;
create policy backups_delete on public.backups for delete to authenticated using (public.is_member());

revoke all on public.members, public.titles, public.entries, public.ratings,
              public.rating_history, public.app_settings, public.backups from anon;
grant select on public.members, public.rating_history to authenticated;
grant select, insert, update, delete on public.titles, public.entries, public.ratings,
              public.app_settings to authenticated;
grant select, insert, delete on public.backups to authenticated;
revoke execute on function public.make_backup(text) from public, anon;
grant execute on function public.make_backup(text) to authenticated;
grant execute on function public.is_member(), public.my_member() to authenticated;

-- ════════════════════════════════════════════════════════════════════
--  Синхронизация в реальном времени между устройствами
-- ════════════════════════════════════════════════════════════════════
do $$
declare t text;
begin
  foreach t in array array['titles', 'entries', 'ratings', 'app_settings'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception
      when duplicate_object then null;
      when undefined_object then raise notice 'Публикация supabase_realtime не найдена — realtime выключен, приложение синхронизируется опросом.';
    end;
  end loop;
end $$;

-- ════════════════════════════════════════════════════════════════════
--  Ежедневная серверная копия (если в проекте доступен pg_cron)
-- ════════════════════════════════════════════════════════════════════
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('cinema-daily-backup', '40 1 * * *', $c$select public.make_backup('auto')$c$);
exception when others then
  raise notice 'pg_cron недоступен (%). Включите Integrations → Cron и запустите этот блок ещё раз. Без него приложение само делает копию раз в неделю.', sqlerrm;
end $$;
