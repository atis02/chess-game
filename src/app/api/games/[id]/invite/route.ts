import { clientKey, handle, inviteSchema, json, readJson, requireGameId } from "@/lib/server/http";

/** Public details shown on the invitation screen (requires the invite token). */
export async function POST(req: Request, ctx: RouteContext<"/api/games/[id]/invite">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    const { inviteToken } = await readJson(req, inviteSchema);
    return json(await service.previewInvite(id, inviteToken, clientKey(req)));
  });
}
