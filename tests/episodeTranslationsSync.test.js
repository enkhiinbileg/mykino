import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const translationsHandler = require("../api/episodes/translations.js");

function makeMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe("api/episodes/translations Supabase streambert_subtitles sync", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
  });

  it("GET reads episode metadata primarily from streambert_subtitles (__config_ep_meta_<id>)", async () => {
    const sample = {
      s1e1: { name: "Монгол анги 1", overview: "Монгол тайлбар" },
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/rest/v1/streambert_subtitles")) {
        expect(String(url)).toContain("__config_ep_meta_130802");
        return new Response(
          JSON.stringify([{ srt_content: JSON.stringify(sample) }]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = makeMockRes();
    await translationsHandler(
      { method: "GET", query: { tmdbId: "130802" }, headers: {} },
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      persisted: "streambert_subtitles",
      translations: sample,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("GET falls back to streambert_episode_meta if __config_ep_meta_<id> is not present in streambert_subtitles", async () => {
    const sample = { s1e2: { name: "Хоёрдугаар анги", overview: "Тайлбар" } };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/rest/v1/streambert_subtitles")) {
        return new Response("[]", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (String(url).includes("/rest/v1/streambert_episode_meta")) {
        return new Response(JSON.stringify([{ translations: sample }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("[]", { status: 404 });
    });

    const res = makeMockRes();
    await translationsHandler(
      { method: "GET", query: { tmdbId: "130802" }, headers: {} },
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.translations).toEqual(sample);
    expect(res.body.persisted).toBe("streambert_episode_meta");
  });

  it("POST upserts into streambert_subtitles (__config_ep_meta_<id>) and does not silently fake success if both tables fail", async () => {
    const sample = {
      s1e1: {
        name: "Ийм халуухан охидоор хүрээлүүлсэн байхад",
        overview: "Монгол тайлбар",
      },
    };
    let capturedBody = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, opts) => {
      if (String(url).includes("/auth/v1/user")) {
        return new Response(
          JSON.stringify({ id: "admin-1", email: "artmongolian1@gmail.com" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (String(url).includes("/rest/v1/streambert_subtitles")) {
        capturedBody = JSON.parse(opts.body);
        return new Response("", { status: 201 });
      }
      return new Response("not found", { status: 404 });
    });

    const res = makeMockRes();
    await translationsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer test-token" },
        body: { tmdbId: 130802, translations: sample },
      },
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.persisted).toBe("streambert_subtitles");
    expect(capturedBody.sub_key).toBe("__config_ep_meta_130802");
    expect(JSON.parse(capturedBody.srt_content)).toEqual(sample);

    // If both Supabase tables fail, return 500 rather than silently returning persisted: "memory"
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).includes("/auth/v1/user")) {
        return new Response(
          JSON.stringify({ id: "admin-1", email: "artmongolian1@gmail.com" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response('{"code":"PGRST205"}', { status: 404 });
    });

    const errRes = makeMockRes();
    await translationsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer test-token" },
        body: { tmdbId: 130802, translations: sample },
      },
      errRes,
    );
    expect(errRes.statusCode).toBe(500);
    expect(errRes.body.ok).toBe(false);
  });
});

describe("Client fetchEpisodeTranslations / saveEpisodeTranslations Supabase sync", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("reads and writes __config_ep_meta_<id> via streambert_subtitles directly without hitting non-existent streambert_episode_meta", async () => {
    const store = new Map();
    const queriedTables = [];
    const mockSupabase = {
      auth: {
        getSession: async () => ({ data: { session: { access_token: "tok" } } }),
      },
      from(table) {
        queriedTables.push(table);
        return {
          select() {
            return {
              eq(_col, val) {
                return {
                  maybeSingle: async () => {
                    const row = store.get(`${table}:${val}`);
                    return { data: row || null, error: null };
                  },
                };
              },
            };
          },
          upsert: async (row) => {
            store.set(`${table}:${row.sub_key}`, row);
            return { error: null };
          },
        };
      },
    };

    vi.doMock("../src/utils/supabase", async (importOriginal) => {
      const actual = await importOriginal();
      return {
        ...actual,
        isSupabaseReady: () => false,
        getSupabase: () => mockSupabase,
        getSupabaseAuthHeaders: async (extra = {}) => ({
          ...extra,
          Authorization: "Bearer tok",
        }),
      };
    });

    const {
      getEpisodeMetaSupabaseKey,
      saveEpisodeTranslations,
      fetchEpisodeTranslations,
    } = await import("../src/utils/aiSubtitleTranslator");

    expect(getEpisodeMetaSupabaseKey(130802)).toBe("__config_ep_meta_130802");

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, translations: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const saved = await saveEpisodeTranslations(
      130802,
      {
        s1e1: {
          name: "Ийм халуухан охидоор хүрээлүүлсэн байхад тэвчинэ гэдэг боломжгүй биш гэж үү?",
          overview: "Монгол тайлбар",
          videoUrl: "https://cdn.uzverse.site/tv/130802/s1e1.mp4",
        },
      },
      { overwrite: true },
    );

    expect(saved.s1e1.name).toContain("Ийм халуухан");
    expect(store.has("streambert_subtitles:__config_ep_meta_130802")).toBe(true);
    expect(queriedTables).not.toContain("streambert_episode_meta");

    // Simulate a fresh browser/visitor on LIVE (clear localStorage & re-import clean module cache)
    localStorage.clear();
    vi.resetModules();
    vi.doMock("../src/utils/supabase", async (importOriginal) => {
      const actual = await importOriginal();
      return {
        ...actual,
        isSupabaseReady: () => false,
        getSupabase: () => mockSupabase,
        getSupabaseAuthHeaders: async (extra = {}) => ({
          ...extra,
          Authorization: "Bearer tok",
        }),
      };
    });
    const freshMod = await import("../src/utils/aiSubtitleTranslator");
    const fetched = await freshMod.fetchEpisodeTranslations(130802);
    expect(fetched.s1e1.name).toContain("Ийм халуухан");
    expect(fetched.s1e1.videoUrl).toBe("https://cdn.uzverse.site/tv/130802/s1e1.mp4");
    expect(queriedTables).not.toContain("streambert_episode_meta");
  });

  it("falls back to POST /api/episodes/translations when direct Supabase client upsert fails", async () => {
    const mockSupabase = {
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({ data: null, error: null }),
                };
              },
            };
          },
          upsert: async () => ({ error: { message: "RLS denied" } }),
        };
      },
    };
    vi.doMock("../src/utils/supabase", async (importOriginal) => {
      const actual = await importOriginal();
      return {
        ...actual,
        isSupabaseReady: () => false,
        getSupabase: () => mockSupabase,
        getSupabaseAuthHeaders: async (extra = {}) => ({
          ...extra,
          Authorization: "Bearer admin-jwt",
        }),
      };
    });

    const apiCalls = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, opts) => {
      apiCalls.push({ url: String(url), method: opts?.method || "GET", body: opts?.body });
      if (String(url).startsWith("/api/episodes/translations") && opts?.method === "POST") {
        return new Response(
          JSON.stringify({ ok: true, persisted: "streambert_subtitles", translations: {} }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const { saveEpisodeTranslations } = await import("../src/utils/aiSubtitleTranslator");
    await saveEpisodeTranslations(
      130802,
      { s1e2: { name: "Монгол анги 2", overview: "Тайлбар 2" } },
      { overwrite: true },
    );

    const postCall = apiCalls.find(
      (c) => c.url === "/api/episodes/translations" && c.method === "POST",
    );
    expect(postCall).toBeTruthy();
    const parsedBody = JSON.parse(postCall.body);
    expect(parsedBody.tmdbId).toBe(130802);
    expect(parsedBody.syncSupabase).toBe(true);
    expect(parsedBody.translations.s1e2.name).toBe("Монгол анги 2");
  });
});
