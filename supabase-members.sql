-- ════════════════════════════════════════════════════════════════════
--  Привязка аккаунтов к участникам кинотеки.
--  1) Authentication → Users → Add user → Create new user:
--     создайте два аккаунта (почта + пароль, галочка Auto Confirm User).
--  2) Замените две почты ниже на настоящие и выполните скрипт в SQL Editor.
-- ════════════════════════════════════════════════════════════════════

insert into public.members (user_id, member, display_name)
select id, 'egor', 'Егор' from auth.users where lower(email) = lower('egor@example.com')
on conflict (user_id) do update set member = excluded.member, display_name = excluded.display_name;

insert into public.members (user_id, member, display_name)
select id, 'katya', 'Катя' from auth.users where lower(email) = lower('katya@example.com')
on conflict (user_id) do update set member = excluded.member, display_name = excluded.display_name;

-- Проверка: должно вернуться две строки.
select m.member, m.display_name, u.email
from public.members m join auth.users u on u.id = m.user_id;
