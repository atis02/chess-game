import { clientKey, handle, json, playerToken, requireGameId } from "@/lib/server/http";

/** ICE servers for the video call; only for the two seated players. */
export async function GET(req: Request, ctx: RouteContext<"/api/games/[id]/rtc">) {
  return handle(async (service) => {
    const id = requireGameId((await ctx.params).id);
    return json(await service.getRtcConfig(id, playerToken(req), clientKey(req)));
  });
}
