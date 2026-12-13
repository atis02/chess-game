import { clientKey, handle, json, playerToken, requireGameId } from "@/lib/server/http";

/** Offer a rematch (creates a new game, colours swapped) or accept the opponent's. */
export async function POST(req: Request, ctx: RouteContext<"/api/games/[id]/rematch">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    return json(await service.rematch({ gameId: id, token: playerToken(req), clientKey: clientKey(req) }));
  });
}
