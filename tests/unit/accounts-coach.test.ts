import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createGameService, GameError } from "@/lib/server/game-service";
import { MemoryRepository } from "@/lib/server/memory-repository";
import { TestAuthVerifier } from "@/lib/server/auth";
import { FakeCoach, buildCoachPrompt, sanitizeReport, type Coach, type CoachInput } from "@/lib/server/coach";
import { MATE, reviewGame, type PositionEval } from "@/lib/chess/review";
import type { CoachReport } from "@/lib/game/types";

function setup(coach: Coach | null = new FakeCoach()) {
  const repo = new MemoryRepository();
  const service = createGameService({
    repo,
    broadcaster: { publish: async () => {} },
    auth: new TestAuthVerifier(),
    coach,
  });
  return { repo, service };
}
type Ctx = ReturnType<typeof setup>;

const userA = `test:${randomUUID()}:a@example.com`;
const userB = `test:${randomUUID()}:b@example.com`;

async function play(ctx: Ctx, hostKey: string | null, guestKey: string | null, ucis: string[], hostName = "Атамырат", guestName = "Devlet") {
  const host = await ctx.service.createGame({ name: hostName, timeControlId: "unlimited", profileKey: hostKey, clientKey: null });
  const guest = await ctx.service.joinGame({
    gameId: host.gameId,
    inviteToken: host.inviteToken,
    name: guestName,
    profileKey: guestKey,
    clientKey: null,
  });
  for (let i = 0; i < ucis.length; i++) {
    await ctx.service.makeMove({
      gameId: host.gameId,
      token: i % 2 === 0 ? host.seatToken : guest.seatToken!,
      from: ucis[i].slice(0, 2),
      to: ucis[i].slice(2, 4),
      promotion: ucis[i][4],
      expectedPly: i,
      clientMoveId: randomUUID(),
      clientKey: null,
    });
  }
  return { id: host.gameId, hostKey: host.profileKey, guestKey: guest.profileKey!, hostSeat: host.seatToken, guestSeat: guest.seatToken! };
}

const FOOLS_MATE = ["f2f3", "e7e5", "g2g4", "d8h4"]; // Black wins
const SCHOLARS = ["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6", "h5f7"]; // White wins

async function resign(ctx: Ctx, id: string, token: string) {
  await ctx.service.performAction({ gameId: id, token, action: "resign", clientKey: null });
}

describe("email accounts", () => {
  it("links a browser, and another browser of the same account sees the history and can open the seats", async () => {
    const ctx = setup();
    const g = await play(ctx, null, null, ["e2e4"]);
    const linkA = await ctx.service.linkAccount({ accessToken: userA, profileKey: g.hostKey, name: "Атамырат", clientKey: null });
    expect(linkA.profileKey).toBe(g.hostKey);

    // New phone: no profile yet. Signing in creates one and links it.
    const phone = await ctx.service.linkAccount({ accessToken: userA, profileKey: null, name: null, clientKey: null });
    expect(phone.profileKey).not.toBe(g.hostKey);
    expect(phone.linkedBrowsers).toBe(2);

    const hist = await ctx.service.history(phone.profileKey, null);
    expect(hist.account).toBe(true);
    expect(hist.games.map((x) => x.id)).toContain(g.id);
    expect(hist.games[0].you).toBe("w");

    // The phone's key opens the game the laptop created.
    const view = await ctx.service.getGame(g.id, phone.profileKey, null);
    expect(view.you).toBe("w");
  });

  it("rejects invalid sessions and does not take over another account's browser", async () => {
    const ctx = setup();
    await expect(ctx.service.linkAccount({ accessToken: "nope", profileKey: null, name: null, clientKey: null })).rejects.toMatchObject({
      code: "unauthorized",
    });
    const g = await play(ctx, null, null, ["e2e4"]);
    await ctx.service.linkAccount({ accessToken: userA, profileKey: g.hostKey, name: null, clientKey: null });
    // B signs in on a browser that still holds A's key: B gets a fresh profile, not A's games.
    const b = await ctx.service.linkAccount({ accessToken: userB, profileKey: g.hostKey, name: null, clientKey: null });
    expect(b.profileKey).not.toBe(g.hostKey);
    const hist = await ctx.service.history(b.profileKey, null);
    expect(hist.games).toHaveLength(0);
    await expect(ctx.service.getGame(g.id, b.profileKey, null)).rejects.toBeInstanceOf(GameError);
  });

  it("an unlinked profile cannot open games of other profiles", async () => {
    const ctx = setup();
    const g = await play(ctx, null, null, ["e2e4"]);
    const stranger = await ctx.service.createGame({ name: "X", timeControlId: "unlimited", clientKey: null });
    await expect(ctx.service.getGame(g.id, stranger.profileKey, null)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("head-to-head statistics", () => {
  it("counts wins, losses and draws against each opponent, merged across devices", async () => {
    const ctx = setup();
    // Game 1: host (me) wins with scholar's mate.
    const g1 = await play(ctx, null, null, SCHOLARS);
    const me = g1.hostKey;
    const devlet = g1.guestKey;
    // Game 2: rematch-like new game, same people, Black (Devlet) wins.
    await play(ctx, me, devlet, FOOLS_MATE);
    // Game 3: draw by agreement.
    const g3 = await play(ctx, me, devlet, ["e2e4", "e7e5"]);
    await ctx.service.performAction({ gameId: g3.id, token: g3.hostSeat, action: "offer_draw", clientKey: null });
    await ctx.service.performAction({ gameId: g3.id, token: g3.guestSeat, action: "accept_draw", clientKey: null });
    // Game 4: Devlet plays from a second device of his account; I win by resignation.
    await ctx.service.linkAccount({ accessToken: userB, profileKey: devlet, name: null, clientKey: null });
    const devletPhone = (await ctx.service.linkAccount({ accessToken: userB, profileKey: null, name: null, clientKey: null })).profileKey;
    const g4 = await play(ctx, me, devletPhone, ["d2d4"]);
    await resign(ctx, g4.id, g4.guestSeat);
    // A game against someone else.
    const g5 = await play(ctx, me, null, ["d2d4"], "Атамырат", "Миша");
    await resign(ctx, g5.id, g5.hostSeat);

    const hist = await ctx.service.history(me, null);
    expect(hist.stats).toMatchObject({ total: 5, wins: 2, losses: 2, draws: 1 });
    const vsDevlet = hist.opponents.find((o) => o.name === "Devlet")!;
    expect(vsDevlet).toMatchObject({ games: 4, wins: 2, losses: 1, draws: 1 });
    const vsMisha = hist.opponents.find((o) => o.name === "Миша")!;
    expect(vsMisha).toMatchObject({ games: 1, wins: 0, losses: 1, draws: 0 });
    // Devlet sees the mirror image.
    const theirs = await ctx.service.history(devletPhone, null);
    expect(theirs.opponents[0]).toMatchObject({ name: "Атамырат", games: 4, wins: 1, losses: 2, draws: 1 });
    // No profile ids or secrets leak in the stats.
    expect(JSON.stringify(hist.opponents)).not.toContain(devlet);
  });
});

/** Fake but consistent engine output: material count only. */
function evalsFor(ucis: string[]): PositionEval[] {
  // Fool's mate: Black mates on move 4; white's g4 is the blunder.
  if (ucis.join() === FOOLS_MATE.join()) {
    return [
      { e: 20, b: "e2e4" },
      { e: -30, b: "e7e5" },
      { e: -20, b: "e2e4" },
      { e: -(MATE - 1), b: "d8h4" },
      { e: -MATE, b: null },
    ];
  }
  return ucis.map(() => ({ e: 0, b: null })).concat([{ e: 0, b: null }]);
}

describe("engine review math", () => {
  it("classifies the fool's mate blunder and the mating move as best", () => {
    const r = reviewGame(FOOLS_MATE, evalsFor(FOOLS_MATE));
    expect(r.moves[2]).toMatchObject({ san: "g4", cls: "blunder", bestSan: "e4" });
    expect(r.moves[3]).toMatchObject({ san: "Qh4#", cls: "best" });
    expect(r.white.blunders).toBe(1);
    expect(r.black.blunders).toBe(0);
    expect(r.black.accuracy).toBeGreaterThan(r.white.accuracy);
  });

  it("ignores illegal engine suggestions instead of trusting them", () => {
    const ev = evalsFor(FOOLS_MATE);
    ev[2] = { e: -20, b: "a1a8" };
    const r = reviewGame(FOOLS_MATE, ev);
    expect(r.moves[2].bestSan).toBeNull();
  });

  it("refuses evaluations that do not match the game", () => {
    expect(() => reviewGame(FOOLS_MATE, [{ e: 0, b: null }])).toThrow();
  });
});

describe("AI coach", () => {
  it("reviews a finished game once, stores it, and shows lessons in the history", async () => {
    const ctx = setup();
    const g = await play(ctx, null, null, FOOLS_MATE);
    const first = await ctx.service.coachReview({ gameId: g.id, token: g.hostSeat, evals: evalsFor(FOOLS_MATE), clientKey: null });
    expect(first.color).toBe("w");
    expect(first.report.mistakes[0]).toMatchObject({ ply: 3 });
    const again = await ctx.service.coachReview({ gameId: g.id, token: g.hostSeat, evals: evalsFor(FOOLS_MATE), clientKey: null });
    expect(again.createdAt).toBe(first.createdAt);
    const got = await ctx.service.getCoachReport(g.id, g.hostSeat, null);
    expect(got.report?.report.summary).toContain("Devlet");
    // Each player gets their own review; the opponent's is separate.
    const black = await ctx.service.getCoachReport(g.id, g.guestSeat, null);
    expect(black.report).toBeNull();

    const hist = await ctx.service.history(g.hostKey, null);
    expect(hist.lessons[0]).toMatchObject({ gameId: g.id, opponentName: "Devlet" });
  });

  it("passes earlier lessons to the coach so repeated mistakes can be flagged", async () => {
    const seen: CoachInput[] = [];
    const fake = new FakeCoach();
    const spy: Coach = { model: "spy", review: async (i) => (seen.push(i), fake.review(i)) };
    const ctx = setup(spy);
    const g1 = await play(ctx, null, null, FOOLS_MATE);
    await ctx.service.coachReview({ gameId: g1.id, token: g1.hostSeat, evals: evalsFor(FOOLS_MATE), clientKey: null });
    const g2 = await play(ctx, g1.hostKey, g1.guestKey, FOOLS_MATE);
    const second = await ctx.service.coachReview({ gameId: g2.id, token: g2.hostSeat, evals: evalsFor(FOOLS_MATE), clientKey: null });
    expect(seen[1].previousLessons.length).toBeGreaterThan(0);
    expect(second.report.repeated.length).toBe(1);
    expect(buildCoachPrompt(seen[1])).toContain("Уроки игроку из прошлых партий");
  });

  it("refuses unfinished games, mismatched analysis, outsiders, and works without a coach only for reading", async () => {
    const ctx = setup();
    const live = await play(ctx, null, null, ["e2e4", "e7e5"]);
    await expect(
      ctx.service.coachReview({ gameId: live.id, token: live.hostSeat, evals: evalsFor(["e2e4", "e7e5"]), clientKey: null }),
    ).rejects.toMatchObject({ code: "not_finished" });
    const g = await play(ctx, null, null, FOOLS_MATE);
    await expect(
      ctx.service.coachReview({ gameId: g.id, token: g.hostSeat, evals: [{ e: 0, b: null }, { e: 0, b: null }], clientKey: null }),
    ).rejects.toMatchObject({ code: "validation" });
    await expect(
      ctx.service.coachReview({ gameId: g.id, token: "x".repeat(43), evals: evalsFor(FOOLS_MATE), clientKey: null }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const noCoach = setup(null);
    const g2 = await play(noCoach, null, null, FOOLS_MATE);
    expect((await noCoach.service.getCoachReport(g2.id, g2.hostSeat, null)).available).toBe(false);
    await expect(
      noCoach.service.coachReview({ gameId: g2.id, token: g2.hostSeat, evals: evalsFor(FOOLS_MATE), clientKey: null }),
    ).rejects.toMatchObject({ code: "coach_disabled" });
  });

  it("sanitizes the model output before storing it", () => {
    const long = "x".repeat(5000);
    const report: CoachReport = {
      summary: long,
      opening: "ok",
      mistakes: [
        { ply: 3, title: "t", explanation: "e", better: "b" },
        { ply: 999, title: "bad ply", explanation: "", better: "" },
      ],
      strengths: [],
      lessons: Array.from({ length: 20 }, (_, i) => `урок ${i}`),
      repeated: [],
    };
    const s = sanitizeReport(report, 4);
    expect(s.summary.length).toBe(1200);
    expect(s.mistakes).toHaveLength(1);
    expect(s.lessons).toHaveLength(6);
  });
});

describe("Gemini coach", () => {
  const input = (): CoachInput => ({
    you: "w",
    yourName: "Атамырат",
    opponentName: "Devlet",
    result: "0-1",
    termination: "Мат — победа чёрных",
    timeControl: "без лимита",
    pgnMoves: "1. f3 e5 2. g4 Qh4#",
    review: reviewGame(FOOLS_MATE, evalsFor(FOOLS_MATE)),
    previousLessons: [],
  });
  const good: CoachReport = {
    summary: "s",
    opening: "o",
    mistakes: [{ ply: 3, title: "t", explanation: "e", better: "b" }],
    strengths: [],
    lessons: ["l"],
    repeated: [],
  };

  it("sends the prompt with a JSON schema and validates the answer", async () => {
    let seen: { prompt: string; schema: unknown } | null = null;
    const { GeminiCoach } = await import("@/lib/server/gemini-coach");
    const coach = new GeminiCoach("k", "gemini-test", async (prompt, _system, schema) => {
      seen = { prompt, schema };
      return JSON.stringify(good);
    });
    expect(await coach.review(input())).toEqual(good);
    expect(seen!.prompt).toContain("g4");
    expect(JSON.stringify(seen!.schema)).toContain("lessons");
    expect(JSON.stringify(seen!.schema)).not.toContain("$schema");
  });

  it("turns broken answers into a friendly error", async () => {
    const { GeminiCoach } = await import("@/lib/server/gemini-coach");
    const notJson = new GeminiCoach("k", "m", async () => "oops");
    await expect(notJson.review(input())).rejects.toThrow("непонятный");
    const partial = new GeminiCoach("k", "m", async () => JSON.stringify({ summary: "x" }));
    await expect(partial.review(input())).rejects.toThrow("неполный");
  });
});
