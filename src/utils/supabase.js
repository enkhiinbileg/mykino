import { createClient } from "@supabase/supabase-js";
import { storage } from "./storage";

const SUPABASE_CONFIG_KEY = "supabaseConfig";

const ENV_SUPABASE_URL =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_SUPABASE_URL) ||
  "https://lbyvrpbvgfpffjrioppf.supabase.co";
const ENV_SUPABASE_ANON_KEY =
  (typeof import.meta !== "undefined" &&
    import.meta.env?.VITE_SUPABASE_ANON_KEY) ||
  "sb_publishable_2y9oHEzEJ1STAblWsUz_zg_VKMFI1K4";

const LEGACY_SUPABASE_URL = "https://jtlwllzaxscxqtcoqpll.supabase.co";

let cachedClient = null;
let cachedSignature = "";

export function getSupabaseConfig() {
  const stored = storage.get(SUPABASE_CONFIG_KEY) || {};
  const isLegacy =
    (stored.url || "").trim().replace(/\/+$/, "") === LEGACY_SUPABASE_URL;
  const url = ((!isLegacy && stored.url) || ENV_SUPABASE_URL || "").trim();
  const anonKey = (
    (!isLegacy && stored.anonKey) ||
    ENV_SUPABASE_ANON_KEY ||
    ""
  ).trim();
  return { url, anonKey };
}

export function isSupabaseReady() {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(url && anonKey);
}

export function getSupabase() {
  const { url, anonKey } = getSupabaseConfig();
  if (!url || !anonKey) return null;

  const sig = `${url}::${anonKey}`;
  if (cachedClient && cachedSignature === sig) {
    return cachedClient;
  }

  try {
    cachedClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
    cachedSignature = sig;
    return cachedClient;
  } catch {
    return null;
  }
}

export async function getSupabaseAccessToken() {
  const sb = getSupabase();
  if (!sb) return "";
  try {
    const { data } = await sb.auth.getSession();
    return data?.session?.access_token || "";
  } catch {
    return "";
  }
}

export async function getSupabaseAuthHeaders(extraHeaders = {}) {
  const headers = { ...extraHeaders };
  const token = await getSupabaseAccessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function saveSupabaseConfig({ url = "", anonKey = "" }) {
  const cleanUrl = url.trim().replace(/\/+$/, "");
  const cleanKey = anonKey.trim();
  if (!cleanUrl && !cleanKey) {
    storage.remove(SUPABASE_CONFIG_KEY);
  } else {
    storage.set(SUPABASE_CONFIG_KEY, { url: cleanUrl, anonKey: cleanKey });
  }
  cachedClient = null;
  cachedSignature = "";
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("streambert:supabase-config-changed"));
  }
}

export async function testSupabaseConnection() {
  const sb = getSupabase();
  if (!sb) {
    return { ok: false, error: "Supabase URL эсвэл Anon Key тохируулаагүй байна." };
  }
  try {
    const { count: catalogCount, error: catErr } = await sb
      .from("streambert_catalog")
      .select("item_key", { count: "exact", head: true });
    if (catErr) {
      return { ok: false, error: catErr.message };
    }
    const { count: subCount, error: subErr } = await sb
      .from("streambert_subtitles")
      .select("sub_key", { count: "exact", head: true })
      .not("sub_key", "like", "__config_%");
    if (subErr) {
      return { ok: false, error: subErr.message };
    }
    return {
      ok: true,
      catalogCount: catalogCount ?? 0,
      subCount: subCount ?? 0,
    };
  } catch (err) {
    return { ok: false, error: err?.message || "Холболтын алдаа гарлаа." };
  }
}
