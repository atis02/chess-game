import { clientKey, handle, json, playerToken, requireGameId } from "@/lib/server/http";

/** Authoritative game state for an authenticated player. */
export async function GET(req: Request, ctx: RouteContext<"/api/games/[id]">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    return json(await service.getGame(id, playerToken(req), clientKey(req)));
  });
}
