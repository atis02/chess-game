import "server-only";
import { ApiError, GoogleGenAI } from "@google/genai";
import { z } from "zod/v4";
import type { CoachReport } from "@/lib/game/types";
import { buildCoachPrompt, COACH_SYSTEM, CoachUnavailableError, ReportSchema, type Coach, type CoachInput } from "./coach";

/** Raw text generator, injectable for tests. */
export type GenerateJson = (prompt: string, system: string, schema: unknown) => Promise<string | undefined>;

/** JSON schema of the report for Gemini's structured output (without the $schema marker). */
export function reportJsonSchema(): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(ReportSchema) as Record<string, unknown>;
  void _ignored;
  return schema;
}

/**
 * Google Gemini-backed coach. Needs GEMINI_API_KEY (from Google AI Studio).
 * The model can be changed with GEMINI_MODEL; by default the latest Flash.
 */
export class GeminiCoach implements Coach {
  readonly model: string;
  private generate: GenerateJson;

  constructor(apiKey: string, model = "gemini-flash-latest", generate?: GenerateJson) {
    this.model = model;
    if (generate) {
      this.generate = generate;
    } else {
      const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: 120_000 } });
      this.generate = async (prompt, system, schema) => {
        const res = await ai.models.generateContent({
          model,
          contents: prompt,
          config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: schema },
        });
        return res.text;
      };
    }
  }

  async review(input: CoachInput): Promise<CoachReport> {
    let text: string | undefined;
    try {
      text = await this.generate(buildCoachPrompt(input), COACH_SYSTEM, reportJsonSchema());
    } catch (err) {
      if (err instanceof ApiError) {
        console.error("[coach:gemini] API error", err.status, err.message);
        if (err.status === 400 && /api key/i.test(err.message)) {
          throw new CoachUnavailableError("ИИ-тренер не настроен: проверьте ключ GEMINI_API_KEY на сервере.");
        }
        if (err.status === 401 || err.status === 403) {
          throw new CoachUnavailableError("ИИ-тренер не настроен: проверьте ключ GEMINI_API_KEY на сервере.");
        }
        if (err.status === 429) throw new CoachUnavailableError("ИИ-тренер сейчас перегружен. Попробуйте через минуту.");
        throw new CoachUnavailableError("ИИ-тренер временно недоступен. Попробуйте позже.");
      }
      throw err;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text ?? "");
    } catch {
      throw new CoachUnavailableError("ИИ-тренер вернул непонятный ответ. Попробуйте ещё раз.");
    }
    const result = ReportSchema.safeParse(parsed);
    if (!result.success) throw new CoachUnavailableError("ИИ-тренер вернул неполный разбор. Попробуйте ещё раз.");
    return result.data;
  }
}
