import { clientKey, createGameSchema, handle, json, readJson } from "@/lib/server/http";

/** Create a private game. The caller becomes White and receives secret tokens. */
export async function POST(req: Request) {
  return handle(async (service) => {
    const body = await readJson(req, createGameSchema);
    const created = await service.createGame({
      name: body.name,
      timeControlId: body.timeControl,
      profileKey: body.profileKey,
      clientKey: clientKey(req),
    });
    return json(created, 201);
  });
}
