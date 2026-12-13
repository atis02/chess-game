import {
  advance,
  automaticEnd,
  buildPgn,
  claimableDraw,
  clockAfterMove,
  opposite,
  remainingMs,
  replay,
  START_FEN,
  timeoutEnd,
  winFor,
  type ClockState,
  type Color,
  type GameEnd,
  type ReplayResult,
} from "@/lib/chess/rules";
import { getTimeControl, type TimeControlId } from "@/lib/chess/time-control";
import type {
  GameAction,
  HistoryGame,
  HistoryStats,
  InvitePreview,
  PlayerGameView,
  PublicGameState,
} from "@/lib/game/types";
import type { Broadcaster, GamePatch, GameRepository, GameRow, MoveRow, NewMove, ProfileRow } from "./repository";
import { generateToken, hashesEqual, hashToken, TOKEN_PATTERN } from "./tokens";

export class GameError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public state?: PublicGameState,
  ) {
    super(message);
    this.name = "GameError";
  }
}

export interface ServiceDeps {
  repo: GameRepository;
  broadcaster: Broadcaster;
  now?: () => number;
}

export interface RateLimitPolicy {
  limit: number;
  windowSeconds: number;
}

export const RATE_LIMITS = {
  create: { limit: 20, windowSeconds: 600 },
  join: { limit: 40, windowSeconds: 600 },
  move: { limit: 240, windowSeconds: 60 },
  action: { limit: 60, windowSeconds: 60 },
  read: { limit: 300, windowSeconds: 60 },
} satisfies Record<string, RateLimitPolicy>;

const MAX_COMMIT_ATTEMPTS = 4;

export interface SeatGrant {
  gameId: string;
  color: Color;
  /** Seat token for this game, or null if the caller's profile key already authenticates the seat. */
  seatToken: string | null;
  /** Present when the caller's browser identity was created or confirmed. */
  profileKey?: string;
}

export function createGameService({ repo, broadcaster, now = Date.now }: ServiceDeps) {
  // ------------------------------------------------------------ helpers

  async function rateLimit(kind: keyof typeof RATE_LIMITS, clientKey: string | null) {
    if (!clientKey) return;
    const policy = RATE_LIMITS[kind];
    const ok = await repo.hitRateLimit(`${kind}:${clientKey}`, policy.limit, policy.windowSeconds);
    if (!ok) throw new GameError("rate_limited", "Too many requests. Please wait a moment and try again.", 429);
  }

  async function resolveProfile(
    profileKey: string | null | undefined,
    name: string | null,
  ): Promise<{ profile: ProfileRow; profileKey: string }> {
    if (profileKey && TOKEN_PATTERN.test(profileKey)) {
      const existing = await repo.findProfileByHash(hashToken(profileKey));
      if (existing) {
        await repo.touchProfile(existing.id, name ?? undefined);
        return { profile: existing, profileKey };
      }
    }
    const key = generateToken();
    const profile = await repo.insertProfile(hashToken(key), name);
    return { profile, profileKey: key };
  }

  async function authenticate(row: GameRow, token: string | null | undefined): Promise<Color | null> {
    if (!token || !TOKEN_PATTERN.test(token)) return null;
    const h = hashToken(token);
    if (hashesEqual(h, row.white_player_token_hash)) return "w";
    if (hashesEqual(h, row.black_player_token_hash)) return "b";
    // A profile (recovery) key also authenticates the seats that profile holds.
    const profile = await repo.findProfileByHash(h);
    if (profile) {
      if (profile.id === row.white_profile_id) return "w";
      if (profile.id === row.black_profile_id) return "b";
    }
    return null;
  }

  async function requirePlayer(gameId: string, token: string | null | undefined) {
    const row = await repo.getGame(gameId);
    if (!row) throw new GameError("not_found", "This game does not exist or is no longer available.", 404);
    const color = await authenticate(row, token);
    if (!color) {
      throw new GameError("forbidden", "You are not a player in this game. Use your invitation or recovery link.", 403);
    }
    return { row, color };
  }

  function analyze(moves: MoveRow[]): ReplayResult {
    return replay(moves.map((m) => m.uci));
  }

  function clockOf(row: GameRow): ClockState | null {
    if (row.initial_ms === null || row.white_time_ms === null || row.black_time_ms === null) return null;
    return {
      whiteMs: row.white_time_ms,
      blackMs: row.black_time_ms,
      turnStartedAt: row.turn_started_at ? Date.parse(row.turn_started_at) : null,
    };
  }

  function pgnFor(row: GameRow, sans: string[], end?: GameEnd | null): string {
    return buildPgn(
      {
        white: row.white_player_name ?? "White",
        black: row.black_player_name ?? "Black",
        date: new Date(row.created_at),
        result: end ? end.result : row.result,
        termination: end ? end.termination : row.termination,
        timeControl: row.time_control,
      },
      sans,
    );
  }

  function toPublicState(row: GameRow, moves: MoveRow[], game: ReplayResult | null, at: number): PublicGameState {
    const clock = clockOf(row);
    return {
      id: row.id,
      status: row.status,
      result: row.result,
      termination: row.termination,
      fen: row.current_fen,
      pgn: row.pgn,
      turn: row.current_turn,
      ply: row.ply_count,
      moveNumber: row.move_number,
      version: row.version,
      white: { name: row.white_player_name, joined: row.white_player_token_hash !== null },
      black: { name: row.black_player_name, joined: row.black_player_token_hash !== null },
      timeControl: { id: row.time_control, initialMs: row.initial_ms, incrementMs: row.increment_ms },
      clock,
      drawOfferBy: row.draw_offer_by,
      claimableDraw: row.status === "active" && game ? claimableDraw(game.chess, game.repetitions) : null,
      moves: moves.map((m) => ({ san: m.san, uci: m.uci })),
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      rematchGameId: row.rematch_game_id,
      previousGameId: row.previous_game_id,
      serverNow: at,
    };
  }

  async function publish(state: PublicGameState, row: GameRow) {
    try {
      await broadcaster.publish(row.realtime_channel, "state", state);
    } catch (err) {
      // Realtime is a fast path only; clients re-fetch from PostgreSQL.
      console.error("[realtime] broadcast failed", err);
    }
  }

  /** Patch that ends the game, freezing the clocks at `at`. */
  function finishPatch(row: GameRow, end: GameEnd, at: number, sans?: string[], moves?: MoveRow[]): GamePatch {
    const patch: GamePatch = {
      status: end.termination === "aborted" ? "aborted" : "finished",
      result: end.result,
      termination: end.termination,
      finished_at: new Date(at).toISOString(),
      draw_offer_by: null,
    };
    const clock = clockOf(row);
    if (clock && clock.turnStartedAt !== null) {
      const left = Math.max(0, remainingMs(clock, row.current_turn, row.current_turn, at));
      if (row.current_turn === "w") patch.white_time_ms = left;
      else patch.black_time_ms = left;
      patch.turn_started_at = null;
    }
    const sanList = sans ?? moves?.map((m) => m.san) ?? [];
    patch.pgn = pgnFor(row, sanList, end);
    return patch;
  }

  /** If the side to move has run out of time, end the game. Returns the new row or null. */
  async function settleTimeout(row: GameRow, moves: MoveRow[], game: ReplayResult, at: number) {
    if (row.status !== "active") return null;
    const clock = clockOf(row);
    if (!clock || clock.turnStartedAt === null) return null;
    if (remainingMs(clock, row.current_turn, row.current_turn, at) > 0) return null;
    const end = timeoutEnd(game.chess, row.current_turn);
    return repo.commit(row.id, row.version, finishPatch(row, end, at, undefined, moves));
  }

  async function view(row: GameRow, moves: MoveRow[], color: Color, game?: ReplayResult): Promise<PlayerGameView> {
    const g = game ?? analyze(moves);
    return { state: toPublicState(row, moves, g, now()), you: color, channel: row.realtime_channel };
  }

  function newGameRow(opts: {
    timeControlId: TimeControlId;
    hostColor: Color;
    hostName: string;
    hostProfileId: string;
    hostSeatHash: string;
    inviteHash: string;
    previousGameId?: string | null;
  }) {
    const tc = getTimeControl(opts.timeControlId);
    const white = opts.hostColor === "w";
    const createdAt = new Date(now()).toISOString();
    const base = {
      invite_token_hash: opts.inviteHash,
      white_player_token_hash: white ? opts.hostSeatHash : null,
      black_player_token_hash: white ? null : opts.hostSeatHash,
      white_profile_id: white ? opts.hostProfileId : null,
      black_profile_id: white ? null : opts.hostProfileId,
      white_player_name: white ? opts.hostName : null,
      black_player_name: white ? null : opts.hostName,
      host_color: opts.hostColor,
      time_control: tc.id,
      initial_ms: tc.initialMs,
      increment_ms: tc.incrementMs,
      white_time_ms: tc.initialMs,
      black_time_ms: tc.initialMs,
      turn_started_at: null,
      current_fen: START_FEN,
      pgn: "",
      status: "waiting" as const,
      result: null,
      termination: null,
      current_turn: "w" as const,
      ply_count: 0,
      move_number: 1,
      draw_offer_by: null,
      realtime_channel: `game-${generateToken(24)}`,
      previous_game_id: opts.previousGameId ?? null,
      rematch_game_id: null,
      started_at: null,
      finished_at: null,
    };
    // created_at is assigned by the database; used here only for the empty PGN.
    return { base, createdAt };
  }

  /** Seat the caller in the free seat of `row`. Retries on version conflicts. */
  async function claimSeat(
    gameId: string,
    pickSeat: (row: GameRow) => Color,
    name: string,
    profile: ProfileRow,
  ): Promise<{ row: GameRow; color: Color; seatToken: string | null }> {
    for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
      const row = await repo.getGame(gameId);
      if (!row) throw new GameError("not_found", "This game does not exist or is no longer available.", 404);
      // Same browser identity already holds a seat here: just hand it back.
      if (row.white_profile_id === profile.id) return { row, color: "w", seatToken: null };
      if (row.black_profile_id === profile.id) return { row, color: "b", seatToken: null };
      if (row.status === "finished" || row.status === "aborted") {
        throw new GameError("game_over", "This game has already finished.", 410);
      }
      const color = pickSeat(row);
      const seatHashCol = color === "w" ? "white_player_token_hash" : "black_player_token_hash";
      if (row[seatHashCol] !== null) {
        throw new GameError("room_full", "Both seats in this game are already taken.", 409);
      }
      const seatToken = generateToken();
      const otherJoined = color === "w" ? row.black_player_token_hash !== null : row.white_player_token_hash !== null;
      const patch: GamePatch =
        color === "w"
          ? { white_player_token_hash: hashToken(seatToken), white_profile_id: profile.id, white_player_name: name }
          : { black_player_token_hash: hashToken(seatToken), black_profile_id: profile.id, black_player_name: name };
      if (otherJoined) {
        patch.status = "active";
        patch.started_at = new Date(now()).toISOString();
      }
      // Keep the (still empty) PGN headers in sync with the names.
      const named = { ...row, ...patch } as GameRow;
      patch.pgn = pgnFor(named, []);
      const updated = await repo.commit(row.id, row.version, patch);
      if (updated) return { row: updated, color, seatToken };
    }
    throw new GameError("conflict", "The game was busy. Please try again.", 409);
  }

  // ------------------------------------------------------------ operations

  async function createGame(input: {
    name: string;
    timeControlId: TimeControlId;
    profileKey?: string | null;
    clientKey: string | null;
  }) {
    await rateLimit("create", input.clientKey);
    const { profile, profileKey } = await resolveProfile(input.profileKey, input.name);
    const seatToken = generateToken();
    const inviteToken = generateToken();
    const { base, createdAt } = newGameRow({
      timeControlId: input.timeControlId,
      hostColor: "w",
      hostName: input.name,
      hostProfileId: profile.id,
      hostSeatHash: hashToken(seatToken),
      inviteHash: hashToken(inviteToken),
    });
    base.pgn = buildPgn(
      { white: input.name, black: "?", date: new Date(createdAt), result: null, termination: null, timeControl: base.time_control },
      [],
    );
    const row = await repo.insertGame(base);
    return { gameId: row.id, color: "w" as Color, seatToken, inviteToken, profileKey };
  }

  async function previewInvite(gameId: string, inviteToken: string, clientKey: string | null): Promise<InvitePreview> {
    await rateLimit("read", clientKey);
    const row = await repo.getGame(gameId);
    if (!row || !TOKEN_PATTERN.test(inviteToken) || !hashesEqual(hashToken(inviteToken), row.invite_token_hash)) {
      throw new GameError("invalid_invite", "This invitation link is invalid or has expired.", 404);
    }
    const hostColor = row.host_color;
    const hostName = hostColor === "w" ? row.white_player_name : row.black_player_name;
    const guestSeatFree = hostColor === "w" ? row.black_player_token_hash === null : row.white_player_token_hash === null;
    return {
      gameId: row.id,
      hostName,
      hostColor,
      timeControl: { id: row.time_control, initialMs: row.initial_ms, incrementMs: row.increment_ms },
      status: row.status,
      seatAvailable: guestSeatFree && row.status === "waiting",
    };
  }

  async function joinGame(input: {
    gameId: string;
    inviteToken: string;
    name: string;
    profileKey?: string | null;
    clientKey: string | null;
  }): Promise<SeatGrant> {
    await rateLimit("join", input.clientKey);
    const existing = await repo.getGame(input.gameId);
    if (
      !existing ||
      !TOKEN_PATTERN.test(input.inviteToken) ||
      !hashesEqual(hashToken(input.inviteToken), existing.invite_token_hash)
    ) {
      throw new GameError("invalid_invite", "This invitation link is invalid or has expired.", 404);
    }
    const { profile, profileKey } = await resolveProfile(input.profileKey, input.name);
    // The invitation only ever grants the guest seat — never the host's.
    const guest = opposite(existing.host_color);
    const { row, color, seatToken } = await claimSeat(input.gameId, () => guest, input.name, profile);
    if (seatToken) {
      const moves = await repo.listMoves(row.id);
      await publish(toPublicState(row, moves, analyze(moves), now()), row);
    }
    return { gameId: row.id, color, seatToken, profileKey };
  }

  async function getGame(gameId: string, token: string | null, clientKey: string | null): Promise<PlayerGameView> {
    await rateLimit("read", clientKey);
    const { row, color } = await requirePlayer(gameId, token);
    const moves = await repo.listMoves(row.id);
    const game = analyze(moves);
    const settled = await settleTimeout(row, moves, game, now());
    if (settled) {
      const v = await view(settled, moves, color, game);
      await publish(v.state, settled);
      return v;
    }
    return view(row, moves, color, game);
  }

  async function makeMove(input: {
    gameId: string;
    token: string | null;
    from: string;
    to: string;
    promotion?: string;
    expectedPly: number;
    clientMoveId: string;
    clientKey: string | null;
  }): Promise<PlayerGameView & { duplicate: boolean }> {
    await rateLimit("move", input.clientKey);
    for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
      const { row, color } = await requirePlayer(input.gameId, input.token);
      const moves = await repo.listMoves(row.id);

      // Idempotency: the same submission (e.g. a retried request) succeeds once.
      if (moves.some((m) => m.client_move_id === input.clientMoveId)) {
        return { ...(await view(row, moves, color)), duplicate: true };
      }

      const game = analyze(moves);
      const at = now();
      const stateNow = () => toPublicState(row, moves, game, at);

      if (row.status === "waiting") {
        throw new GameError("not_started", "Waiting for your opponent to join.", 409, stateNow());
      }
      if (row.status !== "active") {
        throw new GameError("game_over", "This game has already finished.", 409, stateNow());
      }
      const settled = await settleTimeout(row, moves, game, at);
      if (settled) {
        const v = await view(settled, moves, color, game);
        await publish(v.state, settled);
        throw new GameError("time_out", "Time ran out.", 409, v.state);
      }
      if (row.current_turn !== color) {
        throw new GameError("not_your_turn", "It is not your turn.", 409, stateNow());
      }
      if (input.expectedPly !== row.ply_count) {
        throw new GameError("stale_state", "The board was out of date and has been refreshed.", 409, stateNow());
      }

      const move = advance(game, { from: input.from, to: input.to, promotion: input.promotion });
      if (!move) throw new GameError("illegal_move", "That move is not legal.", 400, stateNow());

      const end = automaticEnd(game.chess, game.repetitions);
      const ply = row.ply_count + 1;
      const fenAfter = game.chess.fen();
      const sans = [...moves.map((m) => m.san), move.san];

      const patch: GamePatch = {
        current_fen: fenAfter,
        current_turn: game.chess.turn(),
        ply_count: ply,
        move_number: game.chess.moveNumber(),
        // Moving implicitly declines an opponent's pending draw offer.
        draw_offer_by: row.draw_offer_by === color ? color : null,
      };

      const clock = clockOf(row);
      if (clock) {
        const next = clockAfterMove(clock, color, at, row.increment_ms);
        patch.white_time_ms = next.clock.whiteMs;
        patch.black_time_ms = next.clock.blackMs;
        patch.turn_started_at = next.clock.turnStartedAt === null ? null : new Date(next.clock.turnStartedAt).toISOString();
      }

      if (end) {
        Object.assign(patch, {
          status: "finished",
          result: end.result,
          termination: end.termination,
          finished_at: new Date(at).toISOString(),
          draw_offer_by: null,
          turn_started_at: null,
        } satisfies GamePatch);
      }
      patch.pgn = pgnFor({ ...row, ...patch } as GameRow, sans, end);

      const newMove: NewMove = {
        ply,
        move_number: Math.ceil(ply / 2),
        color,
        san: move.san,
        uci: `${move.from}${move.to}${move.promotion ?? ""}`,
        fen_after_move: fenAfter,
        client_move_id: input.clientMoveId,
        white_time_ms: patch.white_time_ms ?? null,
        black_time_ms: patch.black_time_ms ?? null,
      };

      const updated = await repo.commit(row.id, row.version, patch, newMove);
      if (!updated) continue; // Someone else committed first: re-read and re-validate.

      const allMoves: MoveRow[] = [
        ...moves,
        { ...newMove, id: 0, game_id: row.id, created_at: new Date(at).toISOString() },
      ];
      const v = await view(updated, allMoves, color, game);
      await publish(v.state, updated);
      return { ...v, duplicate: false };
    }
    throw new GameError("conflict", "The game was busy. Please try again.", 409);
  }

  async function performAction(input: {
    gameId: string;
    token: string | null;
    action: GameAction;
    clientKey: string | null;
  }): Promise<PlayerGameView> {
    await rateLimit("action", input.clientKey);
    for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
      const { row, color } = await requirePlayer(input.gameId, input.token);
      const moves = await repo.listMoves(row.id);
      const game = analyze(moves);
      const at = now();
      const them = opposite(color);
      const fail = (code: string, message: string, status = 409): never => {
        throw new GameError(code, message, status, toPublicState(row, moves, game, at));
      };

      // Any pending flag fall takes precedence over the requested action.
      const settled = await settleTimeout(row, moves, game, at);
      if (settled) {
        const v = await view(settled, moves, color, game);
        await publish(v.state, settled);
        if (input.action === "claim_timeout") return v;
        throw new GameError("time_out", "Time ran out.", 409, v.state);
      }
      let patch: GamePatch | null = null;
      const isActive = row.status === "active";

      switch (input.action) {
        case "resign":
          if (!isActive) fail("not_active", "You can only resign an active game.");
          patch = finishPatch(row, { result: winFor(them), termination: "resignation" }, at, undefined, moves);
          break;
        case "offer_draw":
          if (!isActive) fail("not_active", "You can only offer a draw in an active game.");
          if (row.draw_offer_by === them) {
            patch = finishPatch(row, { result: "1/2-1/2", termination: "agreement" }, at, undefined, moves);
          } else if (row.draw_offer_by === color) {
            return view(row, moves, color, game);
          } else {
            patch = { draw_offer_by: color };
          }
          break;
        case "accept_draw":
          if (!isActive || row.draw_offer_by !== them) fail("no_draw_offer", "There is no draw offer to accept.");
          patch = finishPatch(row, { result: "1/2-1/2", termination: "agreement" }, at, undefined, moves);
          break;
        case "decline_draw":
          if (!isActive || row.draw_offer_by !== them) fail("no_draw_offer", "There is no draw offer to decline.");
          patch = { draw_offer_by: null };
          break;
        case "claim_draw": {
          if (!isActive) fail("not_active", "The game is not active.");
          const claim = claimableDraw(game.chess, game.repetitions);
          if (!claim) fail("no_claim", "A draw cannot be claimed in this position.");
          patch = finishPatch(row, { result: "1/2-1/2", termination: claim! }, at, undefined, moves);
          break;
        }
        case "claim_timeout":
          // No flag has fallen (checked above): just return the authoritative state.
          return view(row, moves, color, game);
        case "abort":
          if (!(row.status === "waiting" || (isActive && row.ply_count < 2))) {
            fail("cannot_abort", "A game can only be aborted before both players have moved.");
          }
          patch = finishPatch(row, { result: null, termination: "aborted" }, at, undefined, moves);
          break;
      }

      const updated = await repo.commit(row.id, row.version, patch!);
      if (!updated) continue;
      const v = await view(updated, moves, color, game);
      await publish(v.state, updated);
      return v;
    }
    throw new GameError("conflict", "The game was busy. Please try again.", 409);
  }

  /**
   * Offer or accept a rematch. The first caller creates a new game (with colours
   * swapped) and links it from the finished game; the opponent's call seats them.
   */
  async function rematch(input: { gameId: string; token: string | null; clientKey: string | null }): Promise<SeatGrant> {
    await rateLimit("create", input.clientKey);
    for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
      const { row, color } = await requirePlayer(input.gameId, input.token);
      if (row.status !== "finished" && row.status !== "aborted") {
        throw new GameError("not_finished", "A rematch is only possible after the game ends.", 409);
      }
      const myProfileId = color === "w" ? row.white_profile_id : row.black_profile_id;
      const myName = (color === "w" ? row.white_player_name : row.black_player_name) ?? "Player";
      const profile = myProfileId ? await repo.getProfile(myProfileId) : null;
      if (!profile) throw new GameError("forbidden", "Your player identity could not be found.", 403);
      const myNewColor = opposite(color);

      if (row.rematch_game_id) {
        const { row: next, color: seat, seatToken } = await claimSeat(
          row.rematch_game_id,
          () => myNewColor,
          myName,
          profile,
        );
        if (seatToken) {
          const moves = await repo.listMoves(next.id);
          await publish(toPublicState(next, moves, analyze(moves), now()), next);
        }
        return { gameId: next.id, color: seat, seatToken };
      }

      const seatToken = generateToken();
      const { base, createdAt } = newGameRow({
        timeControlId: row.time_control,
        hostColor: myNewColor,
        hostName: myName,
        hostProfileId: profile.id,
        hostSeatHash: hashToken(seatToken),
        inviteHash: hashToken(generateToken()), // never shared: the opponent joins via the old game
        previousGameId: row.id,
      });
      base.pgn = buildPgn(
        {
          white: base.white_player_name ?? "?",
          black: base.black_player_name ?? "?",
          date: new Date(createdAt),
          result: null,
          termination: null,
          timeControl: base.time_control,
        },
        [],
      );
      const created = await repo.insertGame(base);
      const linked = await repo.commit(row.id, row.version, { rematch_game_id: created.id });
      if (!linked) {
        await repo.deleteGame(created.id); // lost a race; join the winner's game instead
        continue;
      }
      const moves = await repo.listMoves(row.id);
      await publish(toPublicState(linked, moves, analyze(moves), now()), linked);
      return { gameId: created.id, color: myNewColor, seatToken };
    }
    throw new GameError("conflict", "The game was busy. Please try again.", 409);
  }

  async function history(profileKey: string, clientKey: string | null): Promise<{ games: HistoryGame[]; stats: HistoryStats }> {
    await rateLimit("read", clientKey);
    const empty = { games: [], stats: { total: 0, wins: 0, losses: 0, draws: 0, winRate: 0 } };
    if (!TOKEN_PATTERN.test(profileKey)) return empty;
    const profile = await repo.findProfileByHash(hashToken(profileKey));
    if (!profile) return empty;
    const rows = await repo.listGamesForProfile(profile.id, 200);
    const games: HistoryGame[] = rows.map((r) => {
      const you: Color = r.white_profile_id === profile.id ? "w" : "b";
      return {
        id: r.id,
        createdAt: r.created_at,
        startedAt: r.started_at,
        finishedAt: r.finished_at,
        status: r.status,
        result: r.result,
        termination: r.termination,
        you,
        opponentName: you === "w" ? r.black_player_name : r.white_player_name,
        plies: r.ply_count,
        fen: r.current_fen,
        pgn: r.pgn,
        timeControlId: r.time_control,
      };
    });
    const finished = games.filter((g) => g.status === "finished" && g.result);
    const wins = finished.filter((g) => g.result === winFor(g.you)).length;
    const draws = finished.filter((g) => g.result === "1/2-1/2").length;
    const losses = finished.length - wins - draws;
    return {
      games,
      stats: {
        total: finished.length,
        wins,
        losses,
        draws,
        winRate: finished.length ? Math.round((wins / finished.length) * 1000) / 10 : 0,
      },
    };
  }

  return { createGame, previewInvite, joinGame, getGame, makeMove, performAction, rematch, history, authenticate };
}

export type GameService = ReturnType<typeof createGameService>;
