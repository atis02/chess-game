import { clientKey, handle, joinGameSchema, json, readJson, requireGameId } from "@/lib/server/http";

/** Take the free seat using the invitation token. */
export async function POST(req: Request, ctx: RouteContext<"/api/games/[id]/join">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    const body = await readJson(req, joinGameSchema);
    const grant = await service.joinGame({
      gameId: id,
      inviteToken: body.inviteToken,
      name: body.name,
      profileKey: body.profileKey,
      clientKey: clientKey(req),
    });
    return json(grant);
  });
}
