-- Private chess: initial schema.
--
-- Security model
--   * Browsers never talk to these tables. Row Level Security is enabled on every
--     table with NO policies for the anon/authenticated roles, and table/function
--     privileges are revoked from them, so the public anon key can read nothing.
--   * All reads and writes go through Next.js server routes using the
--     service-role key, which authenticate players by hashed secret tokens.
--   * Realtime uses Broadcast on secret channel names (no postgres_changes),
--     so no table needs to be exposed to Realtime either.


-- ---------------------------------------------------------------- profiles
-- Anonymous, registration-free browser identities. Only a SHA-256 hash of the
-- secret profile key is stored.
create table public.profiles (
  id            uuid primary key default gen_random_uuid(),
  secret_hash   text not null unique check (secret_hash ~ '^[0-9a-f]{64}$'),
  display_name  text check (char_length(display_name) <= 24),
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- games
create table public.games (
  id                        uuid primary key default gen_random_uuid(),
  invite_token_hash         text not null check (invite_token_hash ~ '^[0-9a-f]{64}$'),
  white_player_token_hash   text check (white_player_token_hash ~ '^[0-9a-f]{64}$'),
  black_player_token_hash   text check (black_player_token_hash ~ '^[0-9a-f]{64}$'),
  white_profile_id          uuid references public.profiles(id) on delete set null,
  black_profile_id          uuid references public.profiles(id) on delete set null,
  white_player_name         text check (char_length(white_player_name) between 1 and 24),
  black_player_name         text check (char_length(black_player_name) between 1 and 24),
  host_color                char(1) not null default 'w' check (host_color in ('w', 'b')),
  time_control              text not null default 'unlimited'
                              check (time_control in ('unlimited', '1+0', '3+0', '3+2', '5+0', '10+0', '15+10')),
  initial_ms                integer check (initial_ms > 0),
  increment_ms              integer not null default 0 check (increment_ms >= 0),
  white_time_ms             integer check (white_time_ms >= 0),
  black_time_ms             integer check (black_time_ms >= 0),
  turn_started_at           timestamptz,
  current_fen               text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  pgn                       text not null default '',
  status                    text not null default 'waiting'
                              check (status in ('waiting', 'active', 'finished', 'aborted')),
  result                    text check (result in ('1-0', '0-1', '1/2-1/2')),
  termination               text check (termination in (
                              'checkmate', 'resignation', 'timeout', 'timeout_vs_insufficient_material',
                              'stalemate', 'insufficient_material', 'threefold_repetition',
                              'fivefold_repetition', 'fifty_move_rule', 'seventy_five_move_rule',
                              'agreement', 'aborted')),
  current_turn              char(1) not null default 'w' check (current_turn in ('w', 'b')),
  ply_count                 integer not null default 0 check (ply_count >= 0),
  move_number               integer not null default 1 check (move_number >= 1),
  version                   integer not null default 1,
  draw_offer_by             char(1) check (draw_offer_by in ('w', 'b')),
  realtime_channel          text not null unique,
  previous_game_id          uuid references public.games(id) on delete set null,
  rematch_game_id           uuid references public.games(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  started_at                timestamptz,
  finished_at               timestamptz,

  -- A finished game always has a termination; an active one never does.
  constraint games_finished_consistency check (
    (status in ('finished', 'aborted')) = (termination is not null)
  ),
  constraint games_result_consistency check (
    (status = 'finished' and result is not null) or (status <> 'finished' and result is null)
  ),
  constraint games_active_has_both_seats check (
    status <> 'active' or (white_player_token_hash is not null and black_player_token_hash is not null)
  ),
  constraint games_distinct_seats check (
    white_player_token_hash is null or black_player_token_hash is null
    or white_player_token_hash <> black_player_token_hash
  )
);

create index games_white_profile_idx on public.games (white_profile_id, created_at desc);
create index games_black_profile_idx on public.games (black_profile_id, created_at desc);
create index games_status_idx on public.games (status);

-- ---------------------------------------------------------------- moves
create table public.moves (
  id              bigint generated always as identity primary key,
  game_id         uuid not null references public.games(id) on delete cascade,
  ply             integer not null check (ply >= 1),
  move_number     integer not null check (move_number >= 1),
  color           char(1) not null check (color in ('w', 'b')),
  san             text not null check (char_length(san) between 2 and 10),
  uci             text not null check (uci ~ '^[a-h][1-8][a-h][1-8][qrbn]?$'),
  fen_after_move  text not null,
  client_move_id  uuid,
  white_time_ms   integer,
  black_time_ms   integer,
  created_at      timestamptz not null default now(),
  unique (game_id, ply),
  unique (game_id, client_move_id)
);

create index moves_game_idx on public.moves (game_id, ply);

-- ---------------------------------------------------------------- rate limits
create table public.rate_limits (
  key           text primary key,
  window_start  timestamptz not null default now(),
  count         integer not null default 0
);

-- ---------------------------------------------------------------- RLS & privileges
alter table public.profiles    enable row level security;
alter table public.games       enable row level security;
alter table public.moves       enable row level security;
alter table public.rate_limits enable row level security;

-- No policies are created for anon/authenticated: they can do nothing.
revoke all on public.profiles, public.games, public.moves, public.rate_limits from anon, authenticated;
grant all on public.profiles, public.games, public.moves, public.rate_limits to service_role;

-- ---------------------------------------------------------------- commit_game
-- Atomic optimistic-concurrency update. Locks the row, checks the version,
-- merges the whitelisted patch, bumps the version and (optionally) appends a
-- move — all in one transaction. Returns no rows on a version conflict.
create or replace function public.commit_game(
  p_game_id uuid,
  p_expected_version integer,
  p_patch jsonb,
  p_move jsonb default null
) returns setof public.games
language plpgsql
security definer
set search_path = public
as $$
declare
  cur public.games;
  merged public.games;
begin
  select * into cur from public.games where id = p_game_id for update;
  if not found or cur.version <> p_expected_version then
    return;
  end if;

  -- Immutable columns are never taken from the patch.
  merged := jsonb_populate_record(cur, p_patch - array[
    'id', 'version', 'created_at', 'updated_at', 'realtime_channel', 'invite_token_hash'
  ]);

  update public.games set
    white_player_token_hash = merged.white_player_token_hash,
    black_player_token_hash = merged.black_player_token_hash,
    white_profile_id        = merged.white_profile_id,
    black_profile_id        = merged.black_profile_id,
    white_player_name       = merged.white_player_name,
    black_player_name       = merged.black_player_name,
    host_color              = merged.host_color,
    time_control            = merged.time_control,
    initial_ms              = merged.initial_ms,
    increment_ms            = merged.increment_ms,
    white_time_ms           = merged.white_time_ms,
    black_time_ms           = merged.black_time_ms,
    turn_started_at         = merged.turn_started_at,
    current_fen             = merged.current_fen,
    pgn                     = merged.pgn,
    status                  = merged.status,
    result                  = merged.result,
    termination             = merged.termination,
    current_turn            = merged.current_turn,
    ply_count               = merged.ply_count,
    move_number             = merged.move_number,
    draw_offer_by           = merged.draw_offer_by,
    previous_game_id        = merged.previous_game_id,
    rematch_game_id         = merged.rematch_game_id,
    started_at              = merged.started_at,
    finished_at             = merged.finished_at,
    version                 = cur.version + 1,
    updated_at              = now()
  where id = p_game_id
  returning * into merged;

  if p_move is not null then
    insert into public.moves (
      game_id, ply, move_number, color, san, uci, fen_after_move,
      client_move_id, white_time_ms, black_time_ms
    ) values (
      p_game_id,
      (p_move->>'ply')::integer,
      (p_move->>'move_number')::integer,
      p_move->>'color',
      p_move->>'san',
      p_move->>'uci',
      p_move->>'fen_after_move',
      nullif(p_move->>'client_move_id', '')::uuid,
      (p_move->>'white_time_ms')::integer,
      (p_move->>'black_time_ms')::integer
    );
    -- The move must be exactly the next ply.
    if (p_move->>'ply')::integer <> merged.ply_count then
      raise exception 'move ply % does not match game ply %', p_move->>'ply', merged.ply_count
        using errcode = 'check_violation';
    end if;
  end if;

  return next merged;
end;
$$;

-- ---------------------------------------------------------------- hit_rate_limit
create or replace function public.hit_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  c integer;
begin
  insert into public.rate_limits as r (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update set
    count = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count into c;

  -- Opportunistic cleanup of stale buckets.
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;

  return c <= p_limit;
end;
$$;

revoke all on function public.commit_game(uuid, integer, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.commit_game(uuid, integer, jsonb, jsonb) to service_role;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
