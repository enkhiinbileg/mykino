import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";
import {
  checkServerGeminiStatus,
  getServerGeminiKeyCount,
  hasAnyGeminiKey,
  parseGeminiApiKeys,
  saveGeminiSubtitleConfig,
} from "../src/utils/aiSubtitleTranslator";

const require = createRequire(import.meta.url);
const geminiHandler = require("../api/ai/gemini.js");

describe("Live server Gemini key detection after pre-login 401", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not poison server-key cache on pre-login 401 and recovers cleanly once authenticated", async () => {
    saveGeminiSubtitleConfig({ apiKeys: [] }, { syncServer: false });

    let call = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/api/ai/status")) {
        call++;
        if (call === 1) {
          return new Response(
            JSON.stringify({ ok: false, error: { message: "Нэвтрэх шаардлагатай." } }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({ ok: true, hasKey: true, keyCount: 7 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    // Pre-login 401 should return false without permanently poisoning the cache
    const beforeLogin = await checkServerGeminiStatus();
    expect(beforeLogin).toBe(false);

    // Subsequent call after login (even without force=true) re-checks and succeeds
    const afterLogin = await checkServerGeminiStatus();
    expect(afterLogin).toBe(true);
    expect(getServerGeminiKeyCount()).toBe(7);
    expect(hasAnyGeminiKey()).toBe(true);
  });

  it("strips accidental env var prefixes and quotes in both client and server key parsers", () => {
    const pasted = 'GEMINI_API_KEYS="AQ.Ab1234567890abcd,AQ.Ab9876543210wxyz"';
    expect(parseGeminiApiKeys(pasted)).toEqual([
      "AQ.Ab1234567890abcd",
      "AQ.Ab9876543210wxyz",
    ]);
    expect(geminiHandler._parseKeys(pasted)).toEqual([
      "AQ.Ab1234567890abcd",
      "AQ.Ab9876543210wxyz",
    ]);
  });

  it("normalizes thinkingLevel=minimal on 3.8/3.7 fallback models, adds BLOCK_NONE safety, and rotates on HTTP 400 invalid key", () => {
    const prepared38 = geminiHandler._prepareBodyForModel(
      {
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        generationConfig: { thinkingConfig: { thinkingLevel: "minimal" } },
      },
      "gemini-3.8-flash",
      false,
    );
    expect(prepared38.generationConfig.thinkingConfig.thinkingLevel).toBe("low");
    expect(Array.isArray(prepared38.safetySettings)).toBe(true);
    expect(prepared38.safetySettings.length).toBe(4);

    expect(
      geminiHandler._isInvalidApiKeyResponse(
        400,
        '{"error":{"message":"API key not valid. Please pass a valid API key."}}',
      ),
    ).toBe(true);
    expect(
      geminiHandler._isInvalidApiKeyResponse(
        400,
        '{"error":{"message":"Invalid JSON payload"}}',
      ),
    ).toBe(false);
  });
});
