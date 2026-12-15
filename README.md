# PrivateChess

A private, real-time chess platform for two friends. It is Lichess-inspired and has **no registration**: create a game, send one link, and play.

- **Next.js 16** (App Router, TypeScript), **Tailwind CSS 4**, shadcn/ui-style components, **react-chessboard**
- **chess.js** as the authoritative rules engine, **run on the server** for every move
- **Supabase PostgreSQL** is the source of truth, with atomic, version-checked commits
- **Supabase Realtime** (Broadcast + Presence) for instant updates, with automatic resync and a polling fallback
- Deploys to **Vercel** with no other backend

---

## How it works

| Step | What happens |
| --- | --- |
| Create | `POST /api/games` creates the game. You get a secret **seat token** (White) and an **invitation token**, both from 256 bits of CSPRNG output. The database stores only their SHA-256 hashes. |
| Invite | Your link is `https://your-app/game/<id>?invite=<token>`. It can only ever grant the **guest** seat, and it stops working once that seat is taken. |
| Join | Your friend enters a name and gets their own seat token. The game starts and colours are fixed: the host is White, the guest is Black. |
| Play | Each move goes to `POST /api/games/<id>/move`. The server replays the game with chess.js, validates the move, updates the clocks, and commits game, move and PGN in one PostgreSQL transaction (`commit_game`). It then broadcasts the new public state. |
| Sync | Clients subscribe to a **secret channel name** that is only revealed to authenticated players. Broadcasts are treated as hints and confirmed against the database. On every (re)connect, focus or `online` event the full state is fetched again. |
| Resume | Seat tokens live in `localStorage`. **Copy my private resume link** (`/game/<id>#key=…`) opens your seat in any browser. The fragment never reaches the server logs. |
| History | Each browser has a secret **recovery key** that ties it to its games (`/history`). Copy it to another device to see your history and stats there and to resume your seats. |

### Chess rules

All rules are enforced on the server:

- Legal movement, castling (with all its restrictions), en passant and promotion to Q/R/B/N
- Check, checkmate and stalemate
- Automatic draws: insufficient material, fivefold repetition, 75-move rule
- Claimable draws (a "Claim draw" button appears): threefold repetition, 50-move rule
- Resignation, draw offer/accept/decline, abort before both sides have moved, and rematch (a new game with colours swapped; it never resets the old one)

Repetition is detected per FIDE: the en-passant right only counts if an en-passant capture is actually legal.

### Clocks

The clock settings are Unlimited, 1+0, 3+0, 3+2, 5+0, 10+0 and 15+10.

- **The server is authoritative.** It stores each side's remaining milliseconds plus the server timestamp when the side to move started thinking.
- **White's first move is free.** The clock starts with the first move.
- **Increments** are added on every move.
- **The browser only displays time.** It estimates the server clock offset from each response.
- **Flag fall is checked by the server.** A client that sees zero calls `claim_timeout`, and every read and move also settles an expired clock.
- **Timeout against a lone king (or king + one minor piece) is a draw.**

### Concurrency and reliability

- **No lost or doubled moves.** Every move carries a `clientMoveId`, and retries reuse it, so duplicates are idempotent.
- **Stale boards are rejected.** Every move carries the `expectedPly` it was played from, so a move from an out-of-date board is refused and the client resyncs.
- **One write at a time.** `commit_game` locks the row (`SELECT … FOR UPDATE`), checks `version`, applies the patch and inserts the move atomically. If two requests race, exactly one wins; the other re-reads and re-validates.
- **Moves are never dropped silently.** The client shows the move straight away. If the network drops, it keeps retrying in the background ("your move will be sent as soon as you're back online"). If the server rejects the move, the board snaps back to the server position and shows a message.

### Security model

- Row Level Security is enabled on **every** table, with **no** policies for `anon`/`authenticated`. All table and function privileges are revoked from those roles too, so the public anon key can read and write nothing.
- All data access runs in server route handlers using `SUPABASE_SERVICE_ROLE_KEY`. That key is imported only from `server-only` modules and is never prefixed `NEXT_PUBLIC_`.
- **Tokens are hashed at rest.** Seat, invite and recovery tokens are stored only as SHA-256 hashes and compared in constant time.
- **Every protected request is checked.** The `x-player-token` header is validated each time. Room IDs are never used as credentials.
- **Inputs are validated with Zod** (names, squares, promotion piece, UUIDs, token shapes).
- **Rate limiting is shared across all serverless instances.** It is stored in PostgreSQL (`hit_rate_limit`) and keyed by a hash of the client IP. The limits cover creating, joining, moving, actions and reads.
- **Security headers are set:** CSP, `Referrer-Policy: no-referrer` (so invite links never leak via Referer), HSTS, `X-Frame-Options: DENY`, `nosniff`, and `robots: noindex`.
- **Broadcasts never contain tokens or hashes.** The test suite checks this.

---

## 1. Set up Supabase (about 5 minutes)

1. Create a free project at <https://supabase.com/dashboard>. Any region works; choose one between you and your friend, e.g. *Central EU (Frankfurt)*.
2. Open **SQL Editor → New query**. Paste the whole of [`supabase/migrations/20261213000000_init_chess.sql`](supabase/migrations/20261213000000_init_chess.sql) and click **Run**. It creates the tables, indexes, constraints, RLS, privileges and the `commit_game` / `hit_rate_limit` functions.
   - With the Supabase CLI instead: `npx supabase init`, then `npx supabase link --project-ref <ref>`, then `npx supabase db push`.
3. Open **Project Settings → API** (or **API Keys**) and copy:
   - the Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - the `anon` / publishable key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - the `service_role` / secret key → `SUPABASE_SERVICE_ROLE_KEY` (**secret**)
4. Open **Realtime → Settings** and make sure **"Allow public access"** is enabled; it is the default. The app uses public Broadcast/Presence channels whose names are unguessable secrets. No table is added to the Realtime publication.
5. Run the second migration the same way: [`supabase/migrations/20261214000000_accounts_reviews.sql`](supabase/migrations/20261214000000_accounts_reviews.sql). It adds email accounts (`profiles.user_id`) and the saved AI reviews (`game_reviews`). It is safe to run more than once.
6. **Email sign-in** (Authentication):
   - **Sign In / Providers → Email** must be enabled (default). Passwordless "magic link" sign-in is used; no passwords are stored.
   - **URL Configuration**: set **Site URL** to your deployed address (e.g. `https://your-app.vercel.app`) and add `http://localhost:3000/**` and `https://your-app.vercel.app/**` to **Redirect URLs**. The email link returns to `/account`.
   - **Email sending**: Supabase's built-in mailer only delivers to members of your Supabase team and only a few emails per hour. For your friend to receive the sign-in email, either add a custom SMTP server under **Authentication → Emails → SMTP Settings** (e.g. Resend, Brevo or a Gmail app password), or invite their address to your Supabase organisation.
   - Optional: to also allow signing in by typing a code, add `{{ .Token }}` to the **Magic Link** and **Confirm signup** email templates.

### AI coach (optional)

After a game, **Разбор → Анализ компьютера** runs Stockfish 19 (lite, WebAssembly) in the browser — no server cost. **Получить разбор от ИИ-тренера** then sends the engine's numbers to the server, which re-derives every verdict and asks the AI (Gemini or Claude) for a report in Russian: where you went wrong, what was better, what went well, and 3–5 lessons. The coach also sees the lessons from your previous reviews and points out mistakes you repeated. Reports are saved (one per game and side), so each costs one API call; the History page shows the latest lessons under **Работа над ошибками**.

Set **one** key on the server — in `.env.local` and in Vercel:

- `GEMINI_API_KEY` — Google Gemini; get a key at <https://aistudio.google.com/apikey> (a Gemini app subscription does not include API access, but AI Studio has a free tier). Optional `GEMINI_MODEL`, default `gemini-flash-latest`.
- or `ANTHROPIC_API_KEY` — Claude (`claude-opus-5-5`), from <https://console.anthropic.com>.

If both are set, Gemini is used. Without any, the engine analysis still works and the coach button explains that it is not configured. Keys are server-only.

## 2. Run locally

```powershell
npm install
copy .env.example .env.local   # then fill in the three values
npm run dev
```

Open <http://localhost:3000>. To test as two players on one computer, use two separate browser profiles, for example a normal window and a private window. Two tabs of the same browser share the same identity.

**Without Supabase** (UI testing only): `npm run dev:memory` keeps games in memory and uses polling instead of Realtime. Data is lost on restart. This mode is refused on Vercel.

## 3. Deploy to Vercel

1. Push this folder to a GitHub repository. `.env*` files are git-ignored, so secrets are never committed.
2. In Vercel, go to **Add New → Project → Import** and pick the repository. The framework preset is Next.js and no build settings need changing.
3. Under **Settings → Environment Variables**, add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` for Production (and Preview if you like), plus `ANTHROPIC_API_KEY` for the AI coach.
4. **Deploy.** If you change environment variables later, redeploy, because `NEXT_PUBLIC_*` values are baked in at build time.

With the Vercel CLI instead: `npx vercel`, add the variables with `npx vercel env add …`, then `npx vercel --prod`.

All persistent data lives in Supabase. Vercel functions are stateless, so deployments never lose games.

## 4. Play with your friend

1. Open your deployed site, enter your name, pick a time control and click **Create Private Game**.
2. Click **Copy** next to the invitation link and send it to your friend (Telegram, WhatsApp, …).
3. Your friend opens it, types their name and clicks **Join game**. You play White, they play Black, and the clocks start with your first move.
4. Optional: click **Copy my private resume link** and keep it somewhere safe. It lets you return to the game from any device. Your friend can do the same.
5. After the game, use **Rematch** (colours swap), **Review** (step through the moves) or **PGN** (download). Everything is saved under **History**.

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run typecheck` | Generate route types + `tsc --noEmit` |
| `npm run lint` | ESLint (Next.js core-web-vitals + TypeScript) |
| `npm test` | Unit/integration tests (Vitest) |
| `npm run test:e2e` | Two-browser multiplayer tests (Playwright; first run `npx playwright install chromium`; needs `npm run build` first) |
| `npm run build` | Production build |
| `npm run check` | typecheck + lint + test + build |

### What the tests cover

- `tests/unit/rules.test.ts`: legal and illegal moves, pins, check, checkmate, stalemate, castling (occupied, attacked, lost rights), en passant (and its expiry), promotion to all four pieces, insufficient material, threefold/fivefold repetition, 50/75-move rules, clocks (first move, increment, flag fall, timeout vs insufficient material) and PGN.
- `tests/unit/game-service.test.ts`: creating and joining a game, invalid invitations, full-room protection, concurrent joins, player authorization, secret-free broadcasts, server-side validation, duplicate and concurrent move requests, stale state, checkmate, resignation, draw offer/accept/decline, threefold claims, fivefold draws, abort, clocks and timeouts, restoration after a server restart, reconnection, rematch, history and stats, and rate limiting.
- `tests/unit/migration.test.ts`: runs the real SQL migration in embedded PostgreSQL (PGlite). It checks atomic version-checked commits, immutable columns, move/ply consistency, constraints, rate limiting, RLS, and that the `anon` role cannot read, write or call anything.
- `tests/e2e/multiplayer.spec.ts`: two separate browser contexts. One creates a game and the other joins; moves sync both ways; a third visitor is turned away; the game survives a refresh and a closed tab; they agree a draw and it shows in history; then a checkmate, a rematch with colours swapped, a resignation and the review page. It also checks friendly error pages. By default it runs on the in-memory backend. Set `E2E_USE_SUPABASE=1` (with `.env.local` filled in) to run it against your real Supabase project.

## Project layout

```
src/app/                      pages (/, /game/[id], /game/[id]/analysis, /history) and API routes
src/app/api/games/...         create · state · invite · join · move · action · rematch
src/lib/chess/                rules, clocks and PGN (pure, shared by server and tests)
src/lib/server/               game service (authoritative logic), Supabase repository, tokens, HTTP/Zod
src/lib/client/               browser identity (localStorage), API client, Realtime client
src/hooks/use-game.ts         sync engine: fetch + Realtime + presence + polling fallback + reliable moves
src/components/               board, clocks, move list, game screens, shadcn-style UI
supabase/migrations/          SQL schema, RLS, atomic functions
tests/                        Vitest unit/integration + Playwright e2e
```

## Video call

During a game both players can turn on camera and microphone ("Видеосвязь с соперником"). The call is peer-to-peer WebRTC: audio and video go directly between the two browsers; only the connection set-up messages travel over the game's secret Supabase Realtime channel. It needs Supabase Realtime (not available on the in-memory backend) and HTTPS (or localhost).

Public STUN servers are used by default. If both players are on strict mobile networks the direct connection can fail; then add a TURN relay with `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` (server-side; handed only to the two seated players).

Clocks: like lichess, neither clock runs until both sides have made their first move.
