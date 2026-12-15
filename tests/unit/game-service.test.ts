import { beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createGameService, GameError } from "@/lib/server/game-service";
import { MemoryRepository } from "@/lib/server/memory-repository";
import type { TimeControlId } from "@/lib/chess/time-control";

interface Published {
  channel: string;
  event: string;
  payload: unknown;
}

function setup() {
  const repo = new MemoryRepository();
  const published: Published[] = [];
  let clock = Date.parse("2026-12-13T12:00:00Z");
  const now = () => clock;
  const service = createGameService({
    repo,
    broadcaster: { publish: async (channel, event, payload) => void published.push({ channel, event, payload }) },
    now,
  });
  const advance = (ms: number) => {
    clock += ms;
  };
  return { repo, service, published, advance, now };
}

type Ctx = ReturnType<typeof setup>;

async function startGame(ctx: Ctx, tc: TimeControlId = "unlimited") {
  const host = await ctx.service.createGame({ name: "Host", timeControlId: tc, clientKey: "ip-host" });
  const guest = await ctx.service.joinGame({
    gameId: host.gameId,
    inviteToken: host.inviteToken,
    name: "Guest",
    clientKey: "ip-guest",
  });
  return { host, guest, id: host.gameId, white: host.seatToken, black: guest.seatToken! };
}

async function expectError(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(GameError);
    expect((e as GameError).code).toBe(code);
    return e as GameError;
  }
  throw new Error(`expected error ${code}`);
}

let ctx: Ctx;
beforeEach(() => {
  ctx = setup();
});

const mv = (id: string, token: string, uci: string, expectedPly: number, clientMoveId = randomUUID()) =>
  ctx.service.makeMove({
    gameId: id,
    token,
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci[4],
    expectedPly,
    clientMoveId,
    clientKey: null,
  });

async function playMoves(id: string, white: string, black: string, ucis: string[]) {
  for (let i = 0; i < ucis.length; i++) {
    await mv(id, i % 2 === 0 ? white : black, ucis[i], i);
  }
}

describe("game creation and joining", () => {
  it("creates a waiting game with the host as White and stores only token hashes", async () => {
    const host = await ctx.service.createGame({ name: "Host", timeControlId: "5+0", clientKey: null });
    const row = ctx.repo.games.get(host.gameId)!;
    expect(row.status).toBe("waiting");
    expect(row.white_player_name).toBe("Host");
    expect(JSON.stringify(row)).not.toContain(host.seatToken);
    expect(JSON.stringify(row)).not.toContain(host.inviteToken);
    expect(JSON.stringify([...ctx.repo.profiles.values()])).not.toContain(host.profileKey);
    expect(row.white_player_token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("previews an invitation and seats the friend as Black, activating the game", async () => {
    const host = await ctx.service.createGame({ name: "Host", timeControlId: "3+2", clientKey: null });
    const preview = await ctx.service.previewInvite(host.gameId, host.inviteToken, null);
    expect(preview).toMatchObject({ hostName: "Host", hostColor: "w", seatAvailable: true, status: "waiting" });
    const guest = await ctx.service.joinGame({ gameId: host.gameId, inviteToken: host.inviteToken, name: "Guest", clientKey: null });
    expect(guest.color).toBe("b");
    const view = await ctx.service.getGame(host.gameId, guest.seatToken, null);
    expect(view.state.status).toBe("active");
    expect(view.state.black.name).toBe("Guest");
    expect(view.you).toBe("b");
  });

  it("rejects invalid invitation tokens", async () => {
    const host = await ctx.service.createGame({ name: "Host", timeControlId: "unlimited", clientKey: null });
    await expectError(ctx.service.previewInvite(host.gameId, "x".repeat(43), null), "invalid_invite");
    await expectError(
      ctx.service.joinGame({ gameId: host.gameId, inviteToken: host.seatToken, name: "Evil", clientKey: null }),
      "invalid_invite",
    );
  });

  it("full room protection: a third visitor cannot take a seat", async () => {
    const { host, id } = await startGame(ctx);
    await expectError(
      ctx.service.joinGame({ gameId: id, inviteToken: host.inviteToken, name: "Third", clientKey: null }),
      "room_full",
    );
    const preview = await ctx.service.previewInvite(id, host.inviteToken, null);
    expect(preview.seatAvailable).toBe(false);
  });

  it("concurrent joins: exactly one visitor gets the seat", async () => {
    const host = await ctx.service.createGame({ name: "Host", timeControlId: "unlimited", clientKey: null });
    ctx.repo.delayMs = 2;
    const attempts = await Promise.allSettled(
      ["A", "B", "C"].map((name) =>
        ctx.service.joinGame({ gameId: host.gameId, inviteToken: host.inviteToken, name, clientKey: null }),
      ),
    );
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((a) => a.status === "rejected").map((a) => (a as PromiseRejectedResult).reason.code)).toEqual([
      "room_full",
      "room_full",
    ]);
  });

  it("the host opening their own invite link keeps the White seat", async () => {
    const host = await ctx.service.createGame({ name: "Host", timeControlId: "unlimited", clientKey: null });
    const again = await ctx.service.joinGame({
      gameId: host.gameId,
      inviteToken: host.inviteToken,
      name: "Host",
      profileKey: host.profileKey,
      clientKey: null,
    });
    expect(again).toMatchObject({ color: "w", seatToken: null });
    expect(ctx.repo.games.get(host.gameId)!.black_player_token_hash).toBeNull();
  });
});

describe("authorization", () => {
  it("refuses access without a valid player token", async () => {
    const { id, host } = await startGame(ctx);
    await expectError(ctx.service.getGame(id, null, null), "forbidden");
    await expectError(ctx.service.getGame(id, "A".repeat(43), null), "forbidden");
    await expectError(ctx.service.getGame(id, host.inviteToken, null), "forbidden"); // invite ≠ seat
    await expectError(mv(id, host.inviteToken, "e2e4", 0), "forbidden");
  });

  it("a player cannot move the opponent's pieces", async () => {
    const { id, black } = await startGame(ctx);
    await expectError(mv(id, black, "e2e4", 0), "not_your_turn");
    await expectError(mv(id, black, "e7e5", 0), "not_your_turn");
  });

  it("returns 404 for unknown games", async () => {
    await expectError(ctx.service.getGame(randomUUID(), "A".repeat(43), null), "not_found");
  });

  it("the profile (recovery) key also authenticates the seat on another device", async () => {
    const { id, host } = await startGame(ctx);
    const view = await ctx.service.getGame(id, host.profileKey, null);
    expect(view.you).toBe("w");
    const moved = await mv(id, host.profileKey, "e2e4", 0);
    expect(moved.state.ply).toBe(1);
  });

  it("broadcasts never contain secrets", async () => {
    const { id, white, black, host, guest } = await startGame(ctx);
    await mv(id, white, "e2e4", 0);
    const all = JSON.stringify(ctx.published);
    for (const secret of [white, black, host.inviteToken, host.profileKey, guest.profileKey!]) {
      expect(all).not.toContain(secret);
    }
    expect(all).not.toMatch(/token_hash|[0-9a-f]{64}/);
    const view = await ctx.service.getGame(id, white, null);
    expect(ctx.published.every((p) => p.channel === view.channel)).toBe(true);
  });
});

describe("moves", () => {
  it("validates moves on the server and persists FEN, history and PGN", async () => {
    const { id, white, black } = await startGame(ctx);
    await mv(id, white, "e2e4", 0);
    const v = await mv(id, black, "e7e5", 1);
    expect(v.state.fen).toBe("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2");
    expect(v.state.moves.map((m) => m.san)).toEqual(["e4", "e5"]);
    expect(v.state.pgn).toContain("1. e4 e5 *");
    expect(ctx.repo.moves.get(id)!.map((m) => [m.ply, m.color, m.uci])).toEqual([
      [1, "w", "e2e4"],
      [2, "b", "e7e5"],
    ]);
  });

  it("rejects illegal moves", async () => {
    const { id, white } = await startGame(ctx);
    const err = await expectError(mv(id, white, "e2e5", 0), "illegal_move");
    expect(err.state?.ply).toBe(0);
  });

  it("rejects moves before the opponent joins", async () => {
    const host = await ctx.service.createGame({ name: "Host", timeControlId: "unlimited", clientKey: null });
    await expectError(mv(host.gameId, host.seatToken, "e2e4", 0), "not_started");
  });

  it("rejects moves based on a stale position", async () => {
    const { id, white, black } = await startGame(ctx);
    await mv(id, white, "e2e4", 0);
    await mv(id, black, "e7e5", 1);
    await expectError(mv(id, white, "d2d4", 0), "stale_state");
  });

  it("duplicate move requests are idempotent", async () => {
    const { id, white } = await startGame(ctx);
    const clientMoveId = randomUUID();
    const a = await mv(id, white, "e2e4", 0, clientMoveId);
    const b = await mv(id, white, "e2e4", 0, clientMoveId);
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect(ctx.repo.moves.get(id)).toHaveLength(1);
  });

  it("concurrent duplicate submissions store the move once and both succeed", async () => {
    const { id, white } = await startGame(ctx);
    ctx.repo.delayMs = 2;
    const clientMoveId = randomUUID();
    const results = await Promise.all([mv(id, white, "e2e4", 0, clientMoveId), mv(id, white, "e2e4", 0, clientMoveId)]);
    expect(results.map((r) => r.state.ply)).toEqual([1, 1]);
    expect(ctx.repo.moves.get(id)).toHaveLength(1);
  });

  it("concurrent different moves: exactly one wins, the other is rejected", async () => {
    const { id, white } = await startGame(ctx);
    ctx.repo.delayMs = 2;
    const results = await Promise.allSettled([mv(id, white, "e2e4", 0), mv(id, white, "d2d4", 0)]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(["stale_state", "not_your_turn"]).toContain(failed[0].reason.code);
    expect(ctx.repo.moves.get(id)).toHaveLength(1);
    expect(ctx.repo.games.get(id)!.ply_count).toBe(1);
  });

  it("checkmate ends the game and further moves are refused", async () => {
    const { id, white, black } = await startGame(ctx);
    await playMoves(id, white, black, ["f2f3", "e7e5", "g2g4"]);
    const v = await mv(id, black, "d8h4", 3);
    expect(v.state).toMatchObject({ status: "finished", result: "0-1", termination: "checkmate" });
    expect(v.state.pgn).toContain("Qh4# 0-1");
    await expectError(mv(id, white, "a2a3", 4), "game_over");
  });

  it("promotion through the service", async () => {
    const { id, white, black } = await startGame(ctx);
    await playMoves(id, white, black, ["h2h4", "g7g5", "h4g5", "h7h6", "g5h6", "e7e6", "h6h7", "e6e5"]);
    await expectError(mv(id, white, "h7g8", 8), "illegal_move"); // promotion piece required
    const v = await mv(id, white, "h7g8n", 8);
    expect(v.state.moves.at(-1)?.san).toBe("hxg8=N");
  });
});

describe("resignation and draws", () => {
  it("resignation gives the opponent the win", async () => {
    const { id, white, black } = await startGame(ctx);
    await mv(id, white, "e2e4", 0);
    const v = await ctx.service.performAction({ gameId: id, token: black, action: "resign", clientKey: null });
    expect(v.state).toMatchObject({ status: "finished", result: "1-0", termination: "resignation" });
    expect(v.state.pgn).toContain("1-0");
    await expectError(ctx.service.performAction({ gameId: id, token: white, action: "resign", clientKey: null }), "not_active");
  });

  it("draw agreement: offer then accept", async () => {
    const { id, white, black } = await startGame(ctx);
    const offered = await ctx.service.performAction({ gameId: id, token: white, action: "offer_draw", clientKey: null });
    expect(offered.state.drawOfferBy).toBe("w");
    // The offering player cannot accept their own offer.
    await expectError(ctx.service.performAction({ gameId: id, token: white, action: "accept_draw", clientKey: null }), "no_draw_offer");
    const v = await ctx.service.performAction({ gameId: id, token: black, action: "accept_draw", clientKey: null });
    expect(v.state).toMatchObject({ status: "finished", result: "1/2-1/2", termination: "agreement" });
  });

  it("draw offers can be declined, and moving declines the opponent's offer", async () => {
    const { id, white, black } = await startGame(ctx);
    await ctx.service.performAction({ gameId: id, token: white, action: "offer_draw", clientKey: null });
    const declined = await ctx.service.performAction({ gameId: id, token: black, action: "decline_draw", clientKey: null });
    expect(declined.state.drawOfferBy).toBeNull();

    await ctx.service.performAction({ gameId: id, token: black, action: "offer_draw", clientKey: null });
    const after = await mv(id, white, "e2e4", 0);
    expect(after.state.drawOfferBy).toBeNull();
  });

  it("mutual offers become an agreed draw", async () => {
    const { id, white, black } = await startGame(ctx);
    await ctx.service.performAction({ gameId: id, token: white, action: "offer_draw", clientKey: null });
    const v = await ctx.service.performAction({ gameId: id, token: black, action: "offer_draw", clientKey: null });
    expect(v.state.termination).toBe("agreement");
  });

  it("threefold repetition can be claimed; not before", async () => {
    const { id, white, black } = await startGame(ctx);
    const shuffle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    await playMoves(id, white, black, shuffle);
    await expectError(ctx.service.performAction({ gameId: id, token: white, action: "claim_draw", clientKey: null }), "no_claim");
    for (let i = 0; i < 4; i++) await mv(id, i % 2 ? black : white, shuffle[i], 4 + i);
    const st = await ctx.service.getGame(id, white, null);
    expect(st.state.claimableDraw).toBe("threefold_repetition");
    const v = await ctx.service.performAction({ gameId: id, token: black, action: "claim_draw", clientKey: null });
    expect(v.state).toMatchObject({ status: "finished", result: "1/2-1/2", termination: "threefold_repetition" });
  });

  it("fivefold repetition ends the game automatically", async () => {
    const { id, white, black } = await startGame(ctx);
    const shuffle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    const all = [...shuffle, ...shuffle, ...shuffle, ...shuffle];
    await playMoves(id, white, black, all.slice(0, -1));
    const v = await mv(id, black, all.at(-1)!, all.length - 1);
    expect(v.state.termination).toBe("fivefold_repetition");
  });

  it("abort is only possible before both players moved", async () => {
    const { id, white, black } = await startGame(ctx);
    await mv(id, white, "e2e4", 0);
    const v = await ctx.service.performAction({ gameId: id, token: black, action: "abort", clientKey: null });
    expect(v.state).toMatchObject({ status: "aborted", result: null, termination: "aborted" });

    const g2 = await startGame(ctx);
    await playMoves(g2.id, g2.white, g2.black, ["e2e4", "e7e5"]);
    await expectError(ctx.service.performAction({ gameId: g2.id, token: g2.white, action: "abort", clientKey: null }), "cannot_abort");
  });
});

describe("clocks", () => {
  it("clock starts after both first moves, switches, and applies increment", async () => {
    const { id, white, black } = await startGame(ctx, "3+2");
    ctx.advance(30_000); // thinking before the first move is free
    const a = await mv(id, white, "e2e4", 0);
    expect(a.state.clock).toMatchObject({ whiteMs: 180_000, blackMs: 180_000, turnStartedAt: null });
    ctx.advance(10_000); // Black's first move is free too
    const b = await mv(id, black, "e7e5", 1);
    expect(b.state.clock).toMatchObject({ whiteMs: 180_000, blackMs: 180_000, turnStartedAt: ctx.now() });
    ctx.advance(5_000);
    const c = await mv(id, white, "g1f3", 2);
    expect(c.state.clock!.whiteMs).toBe(180_000 - 5_000 + 2_000);
    expect(c.state.clock!.turnStartedAt).toBe(ctx.now());
    ctx.advance(7_000);
    const d = await mv(id, black, "b8c6", 3);
    expect(d.state.clock!.blackMs).toBe(180_000 - 7_000 + 2_000);
  });

  it("flag fall: a move after time expires loses on time", async () => {
    const { id, white, black } = await startGame(ctx, "1+0");
    await mv(id, white, "e2e4", 0);
    await mv(id, black, "e7e5", 1);
    ctx.advance(61_000);
    const err = await expectError(mv(id, white, "g1f3", 2), "time_out");
    expect(err.state).toMatchObject({ status: "finished", result: "0-1", termination: "timeout" });
    expect(err.state!.clock!.whiteMs).toBe(0);
  });

  it("claim_timeout ends the game; early claims are ignored", async () => {
    const { id, white, black } = await startGame(ctx, "1+0");
    await mv(id, white, "e2e4", 0);
    ctx.advance(120_000);
    // No clock runs until both sides have made their first move.
    const free = await ctx.service.performAction({ gameId: id, token: white, action: "claim_timeout", clientKey: null });
    expect(free.state.status).toBe("active");
    await mv(id, black, "e7e5", 1);
    ctx.advance(30_000);
    const early = await ctx.service.performAction({ gameId: id, token: black, action: "claim_timeout", clientKey: null });
    expect(early.state.status).toBe("active");
    ctx.advance(31_000);
    const v = await ctx.service.performAction({ gameId: id, token: black, action: "claim_timeout", clientKey: null });
    expect(v.state.termination).toBe("timeout");
    // Both clients may claim at the same time: the second just sees the result.
    const again = await ctx.service.performAction({ gameId: id, token: white, action: "claim_timeout", clientKey: null });
    expect(again.state.result).toBe("0-1");
  });

  it("reading the game also settles an expired clock", async () => {
    const { id, white, black } = await startGame(ctx, "1+0");
    await mv(id, white, "e2e4", 0);
    await mv(id, black, "e7e5", 1);
    ctx.advance(120_000);
    const v = await ctx.service.getGame(id, white, null);
    expect(v.state).toMatchObject({ termination: "timeout", result: "0-1" });
  });
});

describe("persistence, reconnection and restoration", () => {
  it("a fresh service instance (server restart / refresh) restores the exact game", async () => {
    const { id, white, black } = await startGame(ctx, "5+0");
    await playMoves(id, white, black, ["e2e4", "c7c5", "g1f3"]);
    const before = await ctx.service.getGame(id, black, null);

    const restarted = createGameService({ repo: ctx.repo, broadcaster: { publish: async () => {} }, now: ctx.now });
    const after = await restarted.getGame(id, black, null);
    expect(after.state.fen).toBe(before.state.fen);
    expect(after.state.moves).toEqual(before.state.moves);
    expect(after.state.clock).toEqual(before.state.clock);
    expect(after.you).toBe("b");
    // and play continues
    const next = await restarted.makeMove({
      gameId: id, token: black, from: "d7", to: "d6", expectedPly: 3, clientMoveId: randomUUID(), clientKey: null,
    });
    expect(next.state.ply).toBe(4);
  });

  it("reconnecting client with an old state gets the latest version", async () => {
    const { id, white, black } = await startGame(ctx);
    const stale = await ctx.service.getGame(id, black, null);
    await mv(id, white, "e2e4", 0);
    const fresh = await ctx.service.getGame(id, black, null);
    expect(fresh.state.version).toBeGreaterThan(stale.state.version);
    expect(fresh.state.turn).toBe("b");
  });
});

describe("rematch and history", () => {
  it("creates a rematch with colours swapped that the opponent can join", async () => {
    const { id, white, black } = await startGame(ctx);
    await ctx.service.performAction({ gameId: id, token: white, action: "resign", clientKey: null });
    const offer = await ctx.service.rematch({ gameId: id, token: black, clientKey: null });
    expect(offer.color).toBe("w");
    const old = await ctx.service.getGame(id, white, null);
    expect(old.state.rematchGameId).toBe(offer.gameId);
    const accept = await ctx.service.rematch({ gameId: id, token: white, clientKey: null });
    expect(accept).toMatchObject({ gameId: offer.gameId, color: "b" });
    const v = await ctx.service.getGame(offer.gameId, accept.seatToken, null);
    expect(v.state.status).toBe("active");
    expect(v.state.white.name).toBe("Guest");
    expect(v.state.black.name).toBe("Host");
    expect(v.state.previousGameId).toBe(id);
  });

  it("rematch is refused while the game is running", async () => {
    const { id, white } = await startGame(ctx);
    await expectError(ctx.service.rematch({ gameId: id, token: white, clientKey: null }), "not_finished");
  });

  it("history lists games with statistics for the browser identity", async () => {
    const g1 = await startGame(ctx);
    await ctx.service.performAction({ gameId: g1.id, token: g1.black, action: "resign", clientKey: null });
    const g2 = await ctx.service.createGame({ name: "Host", timeControlId: "unlimited", profileKey: g1.host.profileKey, clientKey: null });
    const join2 = await ctx.service.joinGame({ gameId: g2.gameId, inviteToken: g2.inviteToken, name: "Guest", profileKey: g1.guest.profileKey, clientKey: null });
    await ctx.service.performAction({ gameId: g2.gameId, token: g2.seatToken, action: "offer_draw", clientKey: null });
    await ctx.service.performAction({ gameId: g2.gameId, token: join2.seatToken, action: "accept_draw", clientKey: null });

    const hostHistory = await ctx.service.history(g1.host.profileKey, null);
    expect(hostHistory.games).toHaveLength(2);
    expect(hostHistory.stats).toEqual({ total: 2, wins: 1, losses: 0, draws: 1, winRate: 50 });
    const guestHistory = await ctx.service.history(g1.guest.profileKey!, null);
    expect(guestHistory.stats).toMatchObject({ total: 2, wins: 0, losses: 1, draws: 1 });
    expect(guestHistory.games[0].opponentName).toBe("Host");

    const nobody = await ctx.service.history("Z".repeat(43), null);
    expect(nobody.games).toHaveLength(0);
  });
});

describe("rate limiting", () => {
  it("limits game creation per client", async () => {
    for (let i = 0; i < 20; i++) {
      await ctx.service.createGame({ name: "Spam", timeControlId: "unlimited", clientKey: "same-ip" });
    }
    await expectError(ctx.service.createGame({ name: "Spam", timeControlId: "unlimited", clientKey: "same-ip" }), "rate_limited");
    await ctx.service.createGame({ name: "Other", timeControlId: "unlimited", clientKey: "other-ip" });
  });
});
