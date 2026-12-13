import { clientKey, handle, historySchema, json, readJson } from "@/lib/server/http";

/** Games and statistics for the browser identity proven by its profile key. */
export async function POST(req: Request) {
  return handle(async (service) => {
    const { profileKey } = await readJson(req, historySchema);
    return json(await service.history(profileKey, clientKey(req)));
  });
}
