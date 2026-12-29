-- Tatah database. Run this once in Supabase: SQL Editor > New query > Run.
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  username text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  is_mod boolean not null default false
);
create unique index on public.profiles (lower(username));
create table public.communities (
  name text primary key check (name ~ '^[A-Za-z0-9_]{3,20}$'),
  created_by uuid references public.profiles on delete set null
);
create unique index on public.communities (lower(name));
insert into public.communities (name) values ('Politics'), ('Music'), ('Entertainment');
create table public.posts (
  id bigint generated always as identity primary key,
  community text not null references public.communities,
  author uuid not null references public.profiles on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  body text not null default '' check (char_length(body) <= 5000),
  image_url text,
  score int not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.comments (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.posts on delete cascade,
  parent_id bigint references public.comments on delete cascade,
  author uuid not null references public.profiles on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create table public.votes (
  post_id bigint references public.posts on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  value int not null check (value in (-1, 1)),
  primary key (post_id, user_id)
);
create table public.saves (
  post_id bigint references public.posts on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  primary key (post_id, user_id)
);
create table public.reports (
  post_id bigint references public.posts on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  primary key (post_id, user_id)
);

create function public.new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, username) values (new.id, new.raw_user_meta_data->>'username');
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function public.new_user();

create function public.count_votes() returns trigger language plpgsql security definer set search_path = '' as $$
declare pid bigint := coalesce(new.post_id, old.post_id);
begin
  perform 1 from public.posts where id = pid for update;
  update public.posts set score = (select coalesce(sum(value), 0) from public.votes where post_id = pid) where id = pid;
  return null;
end $$;
create trigger on_vote after insert or update or delete on public.votes for each row execute function public.count_votes();

create function public.check_reports() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.reports where post_id = new.post_id) >= 3 then
    update public.posts set hidden = true where id = new.post_id;
  end if;
  return null;
end $$;
create trigger on_report after insert on public.reports for each row execute function public.check_reports();

create function public.is_mod() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_mod)
$$;

alter table public.profiles enable row level security;
alter table public.communities enable row level security;
alter table public.posts enable row level security;
alter table public.comments enable row level security;
alter table public.votes enable row level security;
alter table public.saves enable row level security;
alter table public.reports enable row level security;

create policy read on public.profiles for select using (true);
create policy read on public.communities for select using (true);
create policy add on public.communities for insert with check (created_by = auth.uid());
create policy read on public.posts for select using (not hidden or author = auth.uid() or public.is_mod());
create policy add on public.posts for insert with check (author = auth.uid());
create policy remove on public.posts for delete using (author = auth.uid() or public.is_mod());
create policy read on public.comments for select using (true);
create policy add on public.comments for insert with check (author = auth.uid());
create policy remove on public.comments for delete using (author = auth.uid() or public.is_mod());
create policy own on public.votes using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own on public.saves using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy add on public.reports for insert with check (user_id = auth.uid());

create view public.feed with (security_invoker = true) as
select p.*, u.username,
  (select count(*) from public.comments c where c.post_id = p.id) as comment_count,
  (select count(distinct t.who) from (
     select p.author as who where p.created_at > now() - interval '1 hour'
     union all
     select c.author from public.comments c where c.post_id = p.id and c.created_at > now() - interval '1 hour'
  ) t) as talking
from public.posts p join public.profiles u on u.id = p.author;

revoke all on public.profiles, public.communities, public.posts, public.comments, public.votes, public.saves, public.reports, public.feed from anon, authenticated;
grant select on public.profiles, public.communities, public.posts, public.comments, public.feed to anon, authenticated;
grant insert (name, created_by) on public.communities to authenticated;
grant insert (community, author, title, body, image_url) on public.posts to authenticated;
grant insert (post_id, parent_id, author, body) on public.comments to authenticated;
grant delete on public.posts, public.comments to authenticated;
grant select, insert, update, delete on public.votes, public.saves to authenticated;
grant insert on public.reports to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('images', 'images', true, 5242880, array['image/jpeg']);
create policy "upload own images" on storage.objects for insert to authenticated
  with check (bucket_id = 'images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "see own images" on storage.objects for select to authenticated
  using (bucket_id = 'images' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_mod()));
create policy "delete own images" on storage.objects for delete to authenticated
  using (bucket_id = 'images' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_mod()));
