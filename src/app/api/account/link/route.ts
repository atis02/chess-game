import { bearerToken } from "@/lib/server/auth";
import { GameError } from "@/lib/server/game-service";
import { clientKey, handle, json, linkAccountSchema, readJson } from "@/lib/server/http";

/**
 * Link this browser to the signed-in email account (Supabase Auth session in the
 * Authorization header). All of the account's browsers then share one history.
 */
export async function POST(req: Request) {
  return handle(async (service) => {
    const accessToken = bearerToken(req);
    if (!accessToken) throw new GameError("unauthorized", "Сначала войдите по почте.", 401);
    const body = await readJson(req, linkAccountSchema);
    return json(
      await service.linkAccount({
        accessToken,
        profileKey: body.profileKey,
        name: body.name ?? null,
        clientKey: clientKey(req),
      }),
    );
  });
}
