import { clientKey, coachSchema, handle, json, playerToken, readJson, requireGameId } from "@/lib/server/http";

/** The caller's saved AI review of this game (if any), and whether the coach is enabled. */
export async function GET(req: Request, ctx: RouteContext<"/api/games/[id]/coach">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    return json(await service.getCoachReport(id, playerToken(req), clientKey(req)));
  });
}

/**
 * Ask the AI coach to review the caller's play. The body carries the Stockfish
 * evaluations computed in the browser; the server re-derives every verdict from
 * them and the stored moves. The result is saved, so it is generated once.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/games/[id]/coach">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    const { evals } = await readJson(req, coachSchema, 131_072);
    return json(await service.coachReview({ gameId: id, token: playerToken(req), evals, clientKey: clientKey(req) }));
  });
}

export const maxDuration = 120;
