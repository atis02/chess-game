import { clientKey, handle, json, moveSchema, playerToken, readJson, requireGameId } from "@/lib/server/http";

/** Submit a move. Validated with chess.js on the server and committed atomically. */
export async function POST(req: Request, ctx: RouteContext<"/api/games/[id]/move">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    const body = await readJson(req, moveSchema);
    const result = await service.makeMove({ gameId: id, token: playerToken(req), clientKey: clientKey(req), ...body });
    return json(result);
  });
}
