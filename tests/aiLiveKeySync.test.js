import { describe, it, expect, vi, afterEach } from "vitest";
import {
  checkServerGeminiStatus,
  getServerGeminiKeyCount,
  hasAnyGeminiKey,
  saveGeminiSubtitleConfig,
} from "../src/utils/aiSubtitleTranslator";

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
});
