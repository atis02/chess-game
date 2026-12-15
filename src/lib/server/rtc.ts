import "server-only";

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/**
 * ICE servers for the in-game video call. Public STUN servers are always
 * included; a TURN relay (needed when both players sit behind strict mobile
 * NATs) is added when TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL are set.
 * The list is only handed to the two seated players.
 */
export function iceServersFromEnv(env: NodeJS.ProcessEnv = process.env): IceServer[] {
  const servers: IceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
  const urls = (env.TURN_URLS ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => /^turns?:/.test(u));
  if (urls.length && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    servers.push({ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  return servers;
}
