import { actionSchema, clientKey, handle, json, playerToken, readJson, requireGameId } from "@/lib/server/http";

/** Resign, draw offers/claims, timeout claims and abort. */
export async function POST(req: Request, ctx: RouteContext<"/api/games/[id]/action">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    const { action } = await readJson(req, actionSchema);
    return json(await service.performAction({ gameId: id, token: playerToken(req), action, clientKey: clientKey(req) }));
  });
}
