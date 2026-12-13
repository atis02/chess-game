-- Accounts (email sign-in through Supabase Auth) and AI game reviews.
--
-- * A browser profile can be linked to a Supabase Auth user. Every profile linked
--   to the same user shares one game history, and any of them can open the seats
--   the others hold (so signing in on a new phone brings all games along).
-- * game_reviews caches the AI coach's report per game and per side.
-- Same security model as before: RLS on, no policies, only service_role has access.

alter table public.profiles
  add column if not exists user_id uuid references auth.users(id) on delete set null;

create index if not exists profiles_user_idx on public.profiles (user_id);

create table if not exists public.game_reviews (
  game_id     uuid not null references public.games(id) on delete cascade,
  color       char(1) not null check (color in ('w', 'b')),
  profile_id  uuid references public.profiles(id) on delete set null,
  report      jsonb not null,
  model       text not null,
  created_at  timestamptz not null default now(),
  primary key (game_id, color)
);

create index if not exists game_reviews_profile_idx on public.game_reviews (profile_id, created_at desc);

alter table public.game_reviews enable row level security;
revoke all on public.game_reviews from anon, authenticated;
grant all on public.game_reviews to service_role;
