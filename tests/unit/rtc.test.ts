import { describe, expect, it } from "vitest";
import { iceServersFromEnv } from "@/lib/server/rtc";

describe("video call ICE servers", () => {
  it("always offers public STUN", () => {
    const s = iceServersFromEnv({} as NodeJS.ProcessEnv);
    expect(s).toHaveLength(1);
    expect(JSON.stringify(s)).toContain("stun:");
  });

  it("adds a TURN relay only when fully configured", () => {
    expect(iceServersFromEnv({ TURN_URLS: "turn:t.example:3478" } as unknown as NodeJS.ProcessEnv)).toHaveLength(1);
    const s = iceServersFromEnv({
      TURN_URLS: "turn:t.example:3478, turns:t.example:5349, https://bad",
      TURN_USERNAME: "u",
      TURN_CREDENTIAL: "p",
    } as unknown as NodeJS.ProcessEnv);
    expect(s[1]).toEqual({ urls: ["turn:t.example:3478", "turns:t.example:5349"], username: "u", credential: "p" });
  });
});
