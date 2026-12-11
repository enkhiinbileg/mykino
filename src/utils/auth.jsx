import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import { getSupabase, getSupabaseAuthHeaders } from "./supabase";
import { applyPromoToPlan } from "./qpayHelpers";
import {
  setCurrentUserAnimeAccess,
  setCurrentUserAdminAccess,
} from "./adminCatalog";

export const ANIME_ACCESS_CONFIG_KEY = "private_anime_access_v1";

const AuthContext = createContext(null);

const OWNER_EMAILS = new Set(["artmongolian1@gmail.com"]);

export function isOwnerEmail(email = "") {
  return OWNER_EMAILS.has(String(email || "").trim().toLowerCase());
}

export function getAuthRedirectUrl(
  loc = typeof window !== "undefined" ? window.location : null,
) {
  const origin = String(loc?.origin || "").trim();
  if (!origin || origin === "null" || !/^https?:\/\//i.test(origin)) {
    return undefined;
  }
  return origin.endsWith("/") ? origin : `${origin}/`;
}

export function isSecretPlan(plan) {
  if (!plan) return false;
  if (plan.is_nsfw) return true;
  const hay = `${plan.id || ""} ${plan.title || ""}`.toLowerCase();
  return hay.includes("secret") || hay.includes("nsfw") || hay.includes("18+");
}

export function hasActiveStandardVip(profile, nowMs = Date.now()) {
  if (!profile?.is_vip) return false;
  if (!profile.vip_expiration) return true;
  return new Date(profile.vip_expiration).getTime() > nowMs;
}

export function hasActiveSecretVip(profile, nowMs = Date.now()) {
  if (!profile?.is_secret_vip) return false;
  if (!profile.secret_vip_expiration) return true;
  return new Date(profile.secret_vip_expiration).getTime() > nowMs;
}

export function hasActiveAnimeAccess(profile, nowMs = Date.now()) {
  if (!profile?.is_anime_vip) return false;
  if (!profile.anime_vip_expiration) return true;
  const expMs = new Date(profile.anime_vip_expiration).getTime();
  return Number.isFinite(expMs) && expMs > nowMs;
}

function isMissingAnimeColumnError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const text = `${error.message || ""} ${error.details || ""} ${error.hint || ""}`;
  if (
    (code === "PGRST204" || code === "42703") &&
    /is_anime_vip|anime_vip_expiration/i.test(text)
  ) {
    return true;
  }
  return (
    /is_anime_vip|anime_vip_expiration/i.test(text) &&
    /(column|schema cache|does not exist)/i.test(text)
  );
}

export function mergeAnimeAccessIntoProfile(row, configMap = null) {
  if (!row || !row.id) return row;
  const hasNativeCol = Object.prototype.hasOwnProperty.call(row, "is_anime_vip");
  const entry =
    configMap && typeof configMap === "object" ? configMap[row.id] : null;
  if (hasNativeCol) {
    if (row.is_anime_vip) return row;
    if (entry?.active) {
      const exp = entry.expiration || null;
      if (!exp || new Date(exp).getTime() > Date.now()) {
        return {
          ...row,
          is_anime_vip: true,
          anime_vip_expiration: exp,
        };
      }
    }
    return row;
  }
  if (entry?.active) {
    return {
      ...row,
      is_anime_vip: true,
      anime_vip_expiration: entry.expiration || null,
    };
  }
  return {
    ...row,
    is_anime_vip: false,
    anime_vip_expiration: null,
  };
}

async function fetchAnimeAccessConfigMap(sb) {
  if (!sb) return {};
  try {
    const { data, error } = await sb
      .from("streambert_app_config")
      .select("config_value")
      .eq("config_key", ANIME_ACCESS_CONFIG_KEY)
      .maybeSingle();
    if (error || !data?.config_value || typeof data.config_value !== "object") {
      return {};
    }
    return data.config_value;
  } catch {
    return {};
  }
}

async function writeAnimeAccessConfigEntry(sb, userId, entryOrNull) {
  if (!sb || !userId) return { ok: false, error: "Supabase холболт алга." };
  try {
    const existing = await fetchAnimeAccessConfigMap(sb);
    const nextMap = { ...(existing || {}) };
    if (entryOrNull && entryOrNull.active) {
      nextMap[userId] = {
        active: true,
        expiration: entryOrNull.expiration || null,
        updatedAt: new Date().toISOString(),
      };
    } else {
      if (!Object.prototype.hasOwnProperty.call(nextMap, userId)) {
        return { ok: true };
      }
      delete nextMap[userId];
    }
    const { error } = await sb
      .from("streambert_app_config")
      .upsert(
        {
          config_key: ANIME_ACCESS_CONFIG_KEY,
          config_value: nextMap,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "config_key" },
      );
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "Хадгалахад алдаа гарлаа." };
  }
}

export const FALLBACK_PRICING_PLANS = [
  {
    id: "kat-plan-1m",
    title: "1 Сар VIP",
    price: 6000,
    duration_value: 1,
    duration_unit: "months",
    features: [
      "Бүх кино, драма, анимэ үзэх",
      "1080p Full HD чанар",
      "Зар сурталчилгаагүй",
      "VIP цол тэмдэг",
    ],
    is_recommended: false,
    is_nsfw: false,
    order_index: 1,
  },
  {
    id: "kat-plan-3m",
    title: "3 Сар VIP",
    price: 15000,
    duration_value: 3,
    duration_unit: "months",
    features: [
      "Бүх кино, драма, анимэ үзэх",
      "1080p Full HD чанар",
      "Зар сурталчилгаагүй",
      "VIP цол тэмдэг",
      "15% Хэмнэлттэй",
    ],
    is_recommended: true,
    is_nsfw: false,
    order_index: 2,
  },
  {
    id: "kat-plan-1y",
    title: "1 Жил VIP",
    price: 50000,
    duration_value: 1,
    duration_unit: "years",
    features: [
      "Бүх кино, драма, анимэ бүтэн жил үзэх",
      "1080p Full HD чанар",
      "Зар сурталчилгаагүй",
      "VIP цол тэмдэг",
      "2 Сар үнэгүй",
    ],
    is_recommended: false,
    is_nsfw: false,
    order_index: 3,
  },
  {
    id: "kat-secret-1m",
    title: "1 Сар Secret",
    price: 9000,
    duration_value: 1,
    duration_unit: "months",
    features: [
      "Бүх 18+ Порн болон Хентай хязгааргүй үзэх",
      "1080p Full HD өндөр чанар",
      "Зар сурталчилгаагүй",
      "Монгол AI хадмал орчуулга",
      "Secret 18+ тусгай эрх",
    ],
    is_recommended: false,
    is_nsfw: true,
    order_index: 10,
  },
  {
    id: "kat-secret-3m",
    title: "3 Сар Secret",
    price: 22000,
    duration_value: 3,
    duration_unit: "months",
    features: [
      "Бүх 18+ Порн болон Хентай 3 сар үзэх",
      "1080p Full HD өндөр чанар",
      "Зар сурталчилгаагүй",
      "Монгол AI хадмал орчуулга",
      "18% хэмнэлттэй",
    ],
    is_recommended: true,
    is_nsfw: true,
    order_index: 11,
  },
  {
    id: "kat-secret-1y",
    title: "1 Жил Secret",
    price: 70000,
    duration_value: 1,
    duration_unit: "years",
    features: [
      "Бүх 18+ Порн болон Хентай бүтэн жил үзэх",
      "1080p Full HD өндөр чанар",
      "Зар сурталчилгаагүй",
      "Монгол AI хадмал орчуулга",
      "Хамгийн өндөр хэмнэлт",
    ],
    is_recommended: false,
    is_nsfw: true,
    order_index: 12,
  },
];

function translateAuthError(msg = "") {
  const m = String(msg).toLowerCase();
  if (m.includes("invalid login credentials")) {
    return "И-мэйл эсвэл нууц үг буруу байна.";
  }
  if (m.includes("email not confirmed")) {
    return "Та и-мэйл хаягаа баталгаажуулаагүй байна. И-мэйлээ шалгана уу.";
  }
  if (
    m.includes("user already registered") ||
    m.includes("already been registered")
  ) {
    return "Энэ и-мэйл хаяг аль хэдийн бүртгэлтэй байна. Нэвтрэх хэсгээр орно уу.";
  }
  if (m.includes("password should be at least")) {
    return "Нууц үг хамгийн багадаа 6 тэмдэгт байх ёстой.";
  }
  if (m.includes("rate limit") || m.includes("too many requests")) {
    return "Хэт олон удаа оролдлоо. Түр хүлээгээд дахин оролдоно уу.";
  }
  if (m.includes("duplicate key") && m.includes("username")) {
    return "Энэ хэрэглэгчийн нэр (username) бүртгэлтэй байна. Өөр нэр сонгоно уу.";
  }
  return msg || "Алдаа гарлаа. Дахин оролдоно уу.";
}

const PROFILE_CACHE_KEY = "streambert_cached_profile";

function readCachedProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(prof) {
  try {
    if (prof && prof.id) {
      localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(prof));
    } else {
      localStorage.removeItem(PROFILE_CACHE_KEY);
    }
  } catch {}
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(() => readCachedProfile());
  const [authLoading, setAuthLoading] = useState(true);
  const [passwordRecoveryPending, setPasswordRecoveryPending] = useState(false);
  const [configTick, setConfigTick] = useState(0);

  useEffect(() => {
    const onCfg = () => setConfigTick((t) => t + 1);
    window.addEventListener("streambert:supabase-config-changed", onCfg);
    return () =>
      window.removeEventListener("streambert:supabase-config-changed", onCfg);
  }, []);

  const fetchProfile = useCallback(async (authUser) => {
    if (!authUser?.id) {
      setProfile(null);
      writeCachedProfile(null);
      return null;
    }
    const sb = getSupabase();
    if (!sb) return null;

    try {
      // Read from KATDRAMA's dedicated `streambert_profiles` table
      const { data, error } = await sb
        .from("streambert_profiles")
        .select("*")
        .eq("id", authUser.id)
        .maybeSingle();

      if (error) {
        return null;
      }

      if (data) {
        const needsConfigFallback =
          !Object.prototype.hasOwnProperty.call(data, "is_anime_vip") ||
          !data.is_anime_vip;
        const animeMap = needsConfigFallback
          ? await fetchAnimeAccessConfigMap(sb)
          : null;
        const merged = mergeAnimeAccessIntoProfile(data, animeMap);
        setProfile(merged);
        writeCachedProfile(merged);
        sb.from("streambert_profiles")
          .update({ last_seen: new Date().toISOString() })
          .eq("id", authUser.id)
          .then(() => {})
          .catch(() => {});
        return merged;
      }

      // First time logging into KATDRAMA -> create a fresh KATDRAMA profile with is_vip = false!
      const meta = authUser.user_metadata || {};
      const fallbackName =
        meta.full_name ||
        meta.name ||
        (authUser.email ? authUser.email.split("@")[0] : "Хэрэглэгч");
      const fallbackAvatar = meta.avatar_url || meta.picture || null;
      const baseUsername = (
        meta.username ||
        (authUser.email ? authUser.email.split("@")[0] : "user")
      )
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "");
      const randomUniqueId = String(
        Math.floor(10000000 + Math.random() * 90000000),
      );

      const newRow = {
        id: authUser.id,
        email: authUser.email || null,
        full_name: fallbackName,
        avatar_url: fallbackAvatar,
        username: baseUsername || `user_${randomUniqueId.slice(-4)}`,
        unique_id: randomUniqueId,
        is_vip: false,
        vip_expiration: null,
        is_admin: false,
        last_seen: new Date().toISOString(),
      };

      const { data: inserted } = await sb
        .from("streambert_profiles")
        .upsert(newRow, { onConflict: "id", ignoreDuplicates: true })
        .select("*")
        .maybeSingle();

      const resolvedBase = inserted || newRow;
      const animeMap = await fetchAnimeAccessConfigMap(sb);
      const resolved = mergeAnimeAccessIntoProfile(resolvedBase, animeMap);
      setProfile(resolved);
      writeCachedProfile(resolved);
      return resolved;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const sb = getSupabase();
    if (!sb) {
      setAuthLoading(false);
      return;
    }

    let mounted = true;

    sb.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        const currentUser = data?.session?.user ?? null;
        setUser(currentUser);
        if (currentUser) {
          await fetchProfile(currentUser);
        } else {
          setProfile(null);
          writeCachedProfile(null);
        }
        if (mounted) setAuthLoading(false);
      })
      .catch(() => {
        if (mounted) setAuthLoading(false);
      });

    const { data: sub } = sb.auth.onAuthStateChange(async (_event, session) => {
      if (!mounted) return;
      if (_event === "PASSWORD_RECOVERY") {
        setPasswordRecoveryPending(true);
      }
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      if (nextUser) {
        await fetchProfile(nextUser);
      } else {
        setProfile(null);
        writeCachedProfile(null);
      }
      if (mounted) setAuthLoading(false);
    });

    return () => {
      mounted = false;
      sub?.subscription?.unsubscribe?.();
    };
  }, [fetchProfile, configTick]);

  const refreshProfile = useCallback(async () => {
    if (!user) return null;
    return fetchProfile(user);
  }, [user, fetchProfile]);

  // ── Google OAuth Sign-In (works in both Web and Electron Desktop) ──────────
  const signInWithGoogle = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) {
      return { ok: false, error: "Supabase холболт тохируулаагүй байна." };
    }

    try {
      const isElectronPopup =
        typeof window !== "undefined" &&
        typeof window.electron?.openOAuthWindow === "function";

      if (isElectronPopup) {
        const redirectTo = "http://localhost:3000/";
        const { data, error } = await sb.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo,
            skipBrowserRedirect: true,
            queryParams: {
              prompt: "select_account",
            },
          },
        });

        if (error || !data?.url) {
          return {
            ok: false,
            error: translateAuthError(
              error?.message || "Google URL үүсгэж чадсангүй.",
            ),
          };
        }

        const popupRes = await window.electron.openOAuthWindow({
          url: data.url,
          redirectPrefix: "http://localhost:3000",
        });

        if (!popupRes?.ok) {
          if (popupRes?.cancelled) {
            return { ok: false, cancelled: true };
          }
          return {
            ok: false,
            error: popupRes?.error || "Google нэвтрэлт цуцлагдлаа.",
          };
        }

        const cbUrl = popupRes.callbackUrl || "";
        const hashIdx = cbUrl.indexOf("#");
        const queryIdx = cbUrl.indexOf("?");
        const hashParams =
          hashIdx >= 0 ? new URLSearchParams(cbUrl.slice(hashIdx + 1)) : null;
        const queryParams =
          queryIdx >= 0
            ? new URLSearchParams(
                cbUrl.slice(queryIdx + 1, hashIdx >= 0 ? hashIdx : undefined),
              )
            : null;

        const accessToken =
          hashParams?.get("access_token") || queryParams?.get("access_token");
        const refreshToken =
          hashParams?.get("refresh_token") || queryParams?.get("refresh_token");
        const code = queryParams?.get("code") || hashParams?.get("code");

        if (accessToken && refreshToken) {
          const { data: sessionData, error: sessionErr } =
            await sb.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken,
            });
          if (sessionErr) {
            return { ok: false, error: translateAuthError(sessionErr.message) };
          }
          if (sessionData?.user) {
            await fetchProfile(sessionData.user);
          }
          return { ok: true, user: sessionData?.user };
        }

        if (code) {
          const { data: codeData, error: codeErr } =
            await sb.auth.exchangeCodeForSession(code);
          if (codeErr) {
            return { ok: false, error: translateAuthError(codeErr.message) };
          }
          if (codeData?.user) {
            await fetchProfile(codeData.user);
          }
          return { ok: true, user: codeData?.user };
        }

        return {
          ok: false,
          error: "Google нэвтрэх токен олдсонгүй. Дахин оролдоно уу.",
        };
      }

      // Standard Web Browser OAuth redirect
      const redirectTo = getAuthRedirectUrl();
      const { error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: {
          ...(redirectTo ? { redirectTo } : {}),
          queryParams: {
            prompt: "select_account",
          },
        },
      });

      if (error) {
        return { ok: false, error: translateAuthError(error.message) };
      }
      return { ok: true, redirecting: true };
    } catch (err) {
      return { ok: false, error: translateAuthError(err?.message) };
    }
  }, [fetchProfile]);

  // ── Email & Password Sign-In ───────────────────────────────────────────────
  const signInWithEmail = useCallback(
    async (email, password) => {
      const sb = getSupabase();
      if (!sb) return { ok: false, error: "Supabase холболт алга байна." };
      try {
        const { data, error } = await sb.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          return { ok: false, error: translateAuthError(error.message) };
        }
        if (data?.user) {
          await fetchProfile(data.user);
        }
        return { ok: true, user: data?.user };
      } catch (err) {
        return { ok: false, error: translateAuthError(err?.message) };
      }
    },
    [fetchProfile],
  );

  // ── Email & Password Sign-Up ───────────────────────────────────────────────
  const signUpWithEmail = useCallback(
    async ({ email, password, fullName = "", username = "" }) => {
      const sb = getSupabase();
      if (!sb) return { ok: false, error: "Supabase холболт алга байна." };
      try {
        const cleanEmail = email.trim();
        const cleanName = fullName.trim() || cleanEmail.split("@")[0];
        const cleanUsername =
          username
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, "") ||
          `${cleanEmail.split("@")[0].toLowerCase().replace(/[^a-z0-9_]/g, "")}_${String(Date.now()).slice(-4)}`;

        const emailRedirectTo = getAuthRedirectUrl();
        const { data, error } = await sb.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            ...(emailRedirectTo ? { emailRedirectTo } : {}),
            data: {
              full_name: cleanName,
              username: cleanUsername,
            },
          },
        });

        if (error) {
          return { ok: false, error: translateAuthError(error.message) };
        }

        if (data?.user && data.session) {
          await fetchProfile(data.user);
        }

        return {
          ok: true,
          user: data?.user,
          needsConfirmation: !data?.session,
        };
      } catch (err) {
        return { ok: false, error: translateAuthError(err?.message) };
      }
    },
    [fetchProfile],
  );

  // ── Password Reset ─────────────────────────────────────────────────────────
  const resetPassword = useCallback(async (email) => {
    const sb = getSupabase();
    if (!sb) return { ok: false, error: "Supabase холболт алга байна." };
    try {
      const redirectTo = getAuthRedirectUrl();
      const { error } = await sb.auth.resetPasswordForEmail(email.trim(), {
        ...(redirectTo ? { redirectTo } : {}),
      });
      if (error) {
        return { ok: false, error: translateAuthError(error.message) };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: translateAuthError(err?.message) };
    }
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setPasswordRecoveryPending(false);
  }, []);

  const updatePassword = useCallback(async (newPassword) => {
    const sb = getSupabase();
    if (!sb) return { ok: false, error: "Supabase холболт алга байна." };
    if (!newPassword || String(newPassword).length < 6) {
      return { ok: false, error: "Нууц үг хамгийн багадаа 6 тэмдэгт байх ёстой." };
    }
    try {
      const { error } = await sb.auth.updateUser({ password: newPassword });
      if (error) {
        return { ok: false, error: translateAuthError(error.message) };
      }
      setPasswordRecoveryPending(false);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: translateAuthError(err?.message) };
    }
  }, []);

  // ── Sign Out ───────────────────────────────────────────────────────────────
  const signOut = useCallback(async () => {
    const sb = getSupabase();
    if (sb) {
      try {
        await sb.auth.signOut();
      } catch {}
    }
    setUser(null);
    setProfile(null);
    writeCachedProfile(null);
    setCurrentUserAnimeAccess(false);
  }, []);

  // ── Update Profile ─────────────────────────────────────────────────────────
  const updateProfile = useCallback(
    async (updates) => {
      const sb = getSupabase();
      if (!sb || !user?.id) {
        return { ok: false, error: "Нэвтэрсэн хэрэглэгч олдсонгүй." };
      }
      try {
        const payload = {
          ...updates,
          updated_at: new Date().toISOString(),
        };
        const { data, error } = await sb
          .from("streambert_profiles")
          .update(payload)
          .eq("id", user.id)
          .select("*")
          .maybeSingle();

        if (error) {
          return { ok: false, error: translateAuthError(error.message) };
        }
        if (data) {
          const merged = Object.prototype.hasOwnProperty.call(data, "is_anime_vip")
            ? data
            : {
                ...data,
                is_anime_vip: Boolean(profile?.is_anime_vip),
                anime_vip_expiration: profile?.anime_vip_expiration ?? null,
              };
          setProfile(merged);
          writeCachedProfile(merged);
          return { ok: true, profile: merged };
        }
        return { ok: true, profile: data };
      } catch (err) {
        return { ok: false, error: translateAuthError(err?.message) };
      }
    },
    [user, profile],
  );

  // ── Computed VIP & Role states (strictly from streambert_profiles) ─────────
  const isVip = useMemo(() => hasActiveStandardVip(profile), [profile]);

  const isSecretVip = useMemo(() => hasActiveSecretVip(profile), [profile]);

  const isNsfwVip = isSecretVip;

  const isAnimeVip = useMemo(() => hasActiveAnimeAccess(profile), [profile]);

  const vipDaysLeft = useMemo(() => {
    if (!isVip) return 0;
    if (!profile?.vip_expiration) return null;
    const diffMs = new Date(profile.vip_expiration).getTime() - Date.now();
    return Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  }, [isVip, profile]);

  const secretVipDaysLeft = useMemo(() => {
    if (!isSecretVip) return 0;
    if (!profile?.secret_vip_expiration) return null;
    const diffMs =
      new Date(profile.secret_vip_expiration).getTime() - Date.now();
    return Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  }, [isSecretVip, profile]);

  const animeVipDaysLeft = useMemo(() => {
    if (!isAnimeVip) return 0;
    if (!profile?.anime_vip_expiration) return null;
    const diffMs =
      new Date(profile.anime_vip_expiration).getTime() - Date.now();
    return Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
  }, [isAnimeVip, profile]);

  const isOwner = useMemo(() => isOwnerEmail(user?.email), [user]);

  const isAdmin = useMemo(
    () => isOwner || Boolean(profile?.is_admin),
    [isOwner, profile],
  );

  const canAccessAnime = useMemo(
    () => Boolean(user && (isAdmin || isAnimeVip)),
    [user, isAdmin, isAnimeVip],
  );

  useEffect(() => {
    setCurrentUserAnimeAccess(canAccessAnime);
  }, [canAccessAnime]);

  useEffect(() => {
    setCurrentUserAdminAccess(Boolean(user && isAdmin));
  }, [user, isAdmin]);

  const value = useMemo(
    () => ({
      user,
      profile,
      authLoading,
      isVip,
      isSecretVip,
      isNsfwVip,
      isAnimeVip,
      canAccessAnime,
      vipDaysLeft,
      secretVipDaysLeft,
      animeVipDaysLeft,
      isAdmin,
      isOwner,
      passwordRecoveryPending,
      clearPasswordRecovery,
      updatePassword,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      signOut,
      updateProfile,
      refreshProfile,
    }),
    [
      user,
      profile,
      authLoading,
      isVip,
      isSecretVip,
      isNsfwVip,
      isAnimeVip,
      canAccessAnime,
      vipDaysLeft,
      secretVipDaysLeft,
      animeVipDaysLeft,
      isAdmin,
      isOwner,
      passwordRecoveryPending,
      clearPasswordRecovery,
      updatePassword,
      signInWithGoogle,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      signOut,
      updateProfile,
      refreshProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}

// ── KATDRAMA VIP & Pricing Plans DB Helpers (streambert_* tables) ───────────

export async function fetchPricingPlans() {
  const sb = getSupabase();
  if (!sb) return FALLBACK_PRICING_PLANS;
  try {
    const { data, error } = await sb
      .from("streambert_pricing_plans")
      .select("*")
      .order("order_index", { ascending: true });
    if (error || !Array.isArray(data) || data.length === 0) {
      return FALLBACK_PRICING_PLANS;
    }
    // Ensure Secret plans are always available even before DB seed migration is run
    const hasSecret = data.some((p) => isSecretPlan(p));
    if (!hasSecret) {
      const fallbackSecret = FALLBACK_PRICING_PLANS.filter((p) =>
        isSecretPlan(p),
      );
      return [...data, ...fallbackSecret];
    }
    return data;
  } catch {
    return FALLBACK_PRICING_PLANS;
  }
}

function createPlanUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function adminSavePricingPlan(plan) {
  const sb = getSupabase();
  if (!sb) {
    return { ok: false, error: "Supabase холболт тохируулаагүй байна." };
  }
  const rawId = String(plan?.id || "").trim();
  const title = String(plan?.title || "").trim();
  const price = Math.round(Number(plan?.price) || 0);
  const durationValue = Math.max(1, Math.round(Number(plan?.duration_value) || 1));
  const durationUnit = ["days", "months", "years"].includes(plan?.duration_unit)
    ? plan.duration_unit
    : "months";
  const features = Array.isArray(plan?.features)
    ? plan.features.map((f) => String(f || "").trim()).filter(Boolean)
    : String(plan?.features || "")
        .split(/\r?\n/)
        .map((f) => f.trim())
        .filter(Boolean);

  if (!title) {
    return { ok: false, error: "Багцын нэр заавал шаардлагатай." };
  }
  if (price < 100) {
    return { ok: false, error: "Багцын үнэ хамгийн багадаа 100₮ байх ёстой." };
  }

  const effectiveId = rawId || createPlanUuid();
  const isNsfw = Boolean(plan?.is_nsfw);
  const baseRow = {
    id: effectiveId,
    title,
    price,
    duration_value: durationValue,
    duration_unit: durationUnit,
    features,
    is_recommended: Boolean(plan?.is_recommended),
    order_index: Number.isFinite(Number(plan?.order_index))
      ? Math.round(Number(plan.order_index))
      : 0,
    updated_at: new Date().toISOString(),
  };

  async function tryUpsert(rowPayload) {
    return sb
      .from("streambert_pricing_plans")
      .upsert(rowPayload, { onConflict: "id" })
      .select("*")
      .maybeSingle();
  }

  try {
    let payload = { ...baseRow, is_nsfw: isNsfw };
    let { data, error } = await tryUpsert(payload);

    // Gracefully fall back if DB table does not have `updated_at` column yet
    if (error && /updated_at/i.test(String(error.message || ""))) {
      const { updated_at: _omitUpdatedAt, ...rest } = payload;
      payload = rest;
      ({ data, error } = await tryUpsert(payload));
    }

    // Gracefully fall back if DB table does not have `is_nsfw` column yet
    if (error && /is_nsfw/i.test(String(error.message || ""))) {
      const safeTitle =
        isNsfw && !/(secret|nsfw|18\+)/i.test(title)
          ? `${title} Secret`
          : title;
      const { is_nsfw: _omitNsfw, ...rest } = payload;
      payload = { ...rest, title: safeTitle };
      ({ data, error } = await tryUpsert(payload));
    }

    // Gracefully convert fallback slug IDs (e.g. "kat-secret-1m") when DB `id` column is uuid
    if (
      error &&
      (error.code === "22P02" || /invalid input syntax for type uuid/i.test(String(error.message || "")))
    ) {
      payload = { ...payload, id: createPlanUuid() };
      ({ data, error } = await tryUpsert(payload));
    }

    if (error) {
      const msg = String(error.message || "");
      if (
        error.code === "42501" ||
        /row-level security|permission denied/i.test(msg)
      ) {
        return {
          ok: false,
          error:
            "Багц засах админ эрх баталгаажсангүй (RLS). Дахин нэвтэрч оролдоно уу.",
        };
      }
      return { ok: false, error: msg || "Багц хадгалахад алдаа гарлаа." };
    }
    if (!data) {
      return {
        ok: false,
        error:
          "Багц хадгалагдсангүй. Админ эрх болон Supabase холболтоо шалгана уу.",
      };
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("streambert:pricing-plans-changed"));
    }
    return { ok: true, plan: data };
  } catch (err) {
    return { ok: false, error: err?.message || "Багц хадгалахад алдаа гарлаа." };
  }
}

export async function adminDeletePricingPlan(planId) {
  const sb = getSupabase();
  if (!sb || !planId) {
    return { ok: false, error: "Багц олдсонгүй." };
  }
  try {
    const { data, error } = await sb
      .from("streambert_pricing_plans")
      .delete()
      .eq("id", planId)
      .select("id");
    if (error) {
      if (
        error.code === "22P02" ||
        /invalid input syntax for type uuid/i.test(String(error.message || ""))
      ) {
        return {
          ok: false,
          error: "Энэ нь өгөгдмөл багц тул эхлээд хадгалаад дараа нь устгах боломжтой.",
        };
      }
      return { ok: false, error: error.message };
    }
    if (!Array.isArray(data) || data.length === 0) {
      return {
        ok: false,
        error:
          "Багц устгагдсангүй (админ эрх хүрэхгүй эсвэл багц өгөгдлийн санд олдсонгүй).",
      };
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("streambert:pricing-plans-changed"));
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "Багц устгахад алдаа гарлаа." };
  }
}

export async function fetchUserPayments(userId) {
  const sb = getSupabase();
  if (!sb || !userId) return [];
  try {
    const [grantsRes, qpayRes] = await Promise.all([
      sb
        .from("streambert_vip_grants")
        .select("*")
        .eq("user_id", userId)
        .order("granted_at", { ascending: false })
        .limit(10),
      sb
        .from("payments")
        .select("id, amount, status, transaction_id, plan_id, created_at")
        .eq("user_id", userId)
        .eq("access_type", "katdrama_vip")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(5),
    ]);

    const grants = Array.isArray(grantsRes.data)
      ? grantsRes.data.map((row) => ({
          id: `grant-${row.id}`,
          amount: row.price,
          package_type: row.package_type,
          duration_days: row.duration_days,
          status: "completed",
          created_at: row.granted_at,
        }))
      : [];

    const pendingQpay = Array.isArray(qpayRes.data)
      ? qpayRes.data.map((row) => ({
          id: `qpay-${row.id}`,
          amount: row.amount,
          package_type: `QPay (${row.transaction_id || "Нэхэмжлэх"})`,
          status: row.status,
          created_at: row.created_at,
        }))
      : [];

    return [...pendingQpay, ...grants]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 10);
  } catch {
    return [];
  }
}

async function getFreshAccessToken(sb) {
  if (!sb) return "";
  try {
    const { data } = await sb.auth.getSession();
    let session = data?.session || null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!session?.access_token || (session.expires_at && session.expires_at - nowSec < 60)) {
      const refreshed = await sb.auth.refreshSession().catch(() => null);
      if (refreshed?.data?.session?.access_token) {
        session = refreshed.data.session;
      }
    }
    return session?.access_token || "";
  } catch {
    return "";
  }
}

async function callLocalQpayApi(endpoint, payload, sb) {
  try {
    const headers = { "Content-Type": "application/json" };
    if (sb) {
      const token = await getFreshAccessToken(sb);
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      } else {
        Object.assign(headers, await getSupabaseAuthHeaders());
      }
    }
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload || {}),
    });
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("application/json")) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function validatePromoCode(code, planPrice) {
  const cleanCode = String(code || "").trim().toUpperCase();
  if (!cleanCode) return { ok: false, error: "Промо код оруулна уу." };
  const sb = getSupabase();
  if (!sb) return { ok: false, error: "Supabase холболт алга байна." };
  try {
    const { data, error } = await sb
      .from("streambert_promo_codes")
      .select("*")
      .eq("code", cleanCode)
      .eq("is_active", true)
      .maybeSingle();
    if (error || !data) {
      return { ok: false, error: "Промо код олдсонгүй эсвэл хүчингүй байна." };
    }
    if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) {
      return { ok: false, error: "Энэ промо кодын хугацаа дууссан байна." };
    }
    if (data.max_uses != null && (data.used_count || 0) >= data.max_uses) {
      return { ok: false, error: "Промо кодын ашиглах хязгаар дууссан байна." };
    }
    const calc = applyPromoToPlan({
      basePrice: planPrice,
      baseDays: 30,
      promo: data,
    });
    if (!calc.appliedPromo || calc.discountAmount <= 0 && (calc.bonusDays || 0) <= 0) {
      return { ok: false, error: "Хөнгөлөлт тооцох боломжгүй код байна." };
    }
    return {
      ok: true,
      promo: data,
      ...calc,
      finalAmount: calc.finalPrice,
      applied: true,
    };
  } catch {
    return { ok: false, error: "Промо код шалгахад алдаа гарлаа." };
  }
}

export async function checkQpayStatus() {
  const sb = getSupabase();
  const localRes = await callLocalQpayApi("/api/qpay/status", {}, null);
  if (localRes?.configured) {
    return localRes;
  }

  if (sb) {
    try {
      const { data, error } = await sb.functions.invoke("qpay", {
        body: { action: "status" },
      });
      if (!error && data?.configured) {
        return { ...data, mode: "edge" };
      }
    } catch {}
  }

  return localRes || { ok: true, configured: false };
}

export async function createQpayInvoice(planId, promoCode = "") {
  const sb = getSupabase();
  if (!sb) {
    return { ok: false, error: "Supabase холболт тохируулаагүй байна." };
  }
  const cleanPromo = String(promoCode || "").trim().toUpperCase();
  const apiPayload = cleanPromo ? { planId, promoCode: cleanPromo } : { planId };

  // Prefer same-origin /api/qpay/create (Vercel Serverless & Vite Dev)
  const localData = await callLocalQpayApi("/api/qpay/create", apiPayload, sb);
  if (localData && (localData.ok || !localData.notConfigured)) {
    return localData;
  }

  // Fallback to Supabase Edge Function (e.g. packaged Electron app)
  const reqBody = cleanPromo
    ? { action: "create_invoice", planId, promoCode: cleanPromo }
    : { action: "create_invoice", planId };
  let edgeErrBody = null;
  try {
    const token = await getFreshAccessToken(sb);
    const { data, error } = await sb.functions.invoke("qpay", {
      body: reqBody,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!error && data?.ok) {
      return data;
    }
    if (error) {
      try {
        edgeErrBody = await error.context?.json?.();
      } catch {}
    } else if (data) {
      edgeErrBody = data;
    }
  } catch {}

  if (edgeErrBody && edgeErrBody.code !== "NOT_FOUND") {
    return edgeErrBody;
  }
  return (
    localData || {
      ok: false,
      error: "QPay нэхэмжлэх үүсгэж чадсангүй.",
    }
  );
}

export async function checkQpayPayment({
  paymentId,
  qpayInvoiceId,
  reconcilePending = false,
} = {}) {
  const sb = getSupabase();
  if (!sb) return { ok: false, paid: false, error: "Supabase холболт алга." };

  const localData = await callLocalQpayApi(
    "/api/qpay/check",
    { paymentId, qpayInvoiceId, reconcilePending },
    sb,
  );
  if (localData && (localData.ok || !localData.notConfigured)) {
    return localData;
  }

  let edgeErrBody = null;
  try {
    const token = await getFreshAccessToken(sb);
    const { data, error } = await sb.functions.invoke("qpay", {
      body: {
        action: "check_payment",
        paymentId,
        qpayInvoiceId,
        reconcilePending,
      },
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!error && data?.ok) {
      return data;
    }
    if (error) {
      try {
        edgeErrBody = await error.context?.json?.();
      } catch {}
    } else if (data) {
      edgeErrBody = data;
    }
  } catch {}

  if (edgeErrBody && edgeErrBody.code !== "NOT_FOUND") {
    return edgeErrBody;
  }
  return (
    localData || {
      ok: false,
      paid: false,
      error: "QPay төлбөр шалгахад алдаа гарлаа.",
    }
  );
}

export async function adminReconcileQpayPayments({ paymentId } = {}) {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: "Supabase холболт алга." };
  const payload = paymentId ? { paymentId } : {};
  const localData = await callLocalQpayApi("/api/qpay/reconcile", payload, sb);
  return (
    localData || {
      ok: false,
      error: "QPay нөхөн шалгах сервертэй холбогдож чадсангүй.",
    }
  );
}

export async function adminTestTelegramAlert() {
  const sb = getSupabase();
  if (!sb) return { ok: false, error: "Supabase холболт алга." };
  const localData = await callLocalQpayApi("/api/qpay/telegram-test", {}, sb);
  return (
    localData || {
      ok: false,
      error: "Telegram тест илгээх сервертэй холбогдож чадсангүй.",
    }
  );
}

export async function adminSearchUsers(opts = "") {
  const sb = getSupabase();
  if (!sb) return [];
  const options =
    typeof opts === "string" ? { query: opts } : opts || {};
  const q = String(options.query || "").trim();
  const sortBy = options.sortBy || "created_at";
  const limit = Number(options.limit) || 60;

  try {
    const validSortColumns = new Set([
      "created_at",
      "last_seen",
      "vip_expiration",
      "updated_at",
    ]);
    const sortCol = validSortColumns.has(sortBy) ? sortBy : "created_at";

    let builder = sb
      .from("streambert_profiles")
      .select("*")
      .order(sortCol, { ascending: false, nullsFirst: false })
      .limit(limit);

    if (q) {
      builder = builder.or(
        `email.ilike.%${q}%,username.ilike.%${q}%,full_name.ilike.%${q}%,unique_id.ilike.%${q}%`,
      );
    }

    const [{ data, error }, animeMap] = await Promise.all([
      builder,
      fetchAnimeAccessConfigMap(sb),
    ]);
    if (error || !Array.isArray(data)) return [];
    return data.map((row) => mergeAnimeAccessIntoProfile(row, animeMap));
  } catch {
    return [];
  }
}

export async function adminFetchUserStats() {
  const sb = getSupabase();
  const empty = {
    totalUsers: 0,
    activeVipCount: 0,
    activeSecretCount: 0,
    activeAnimeCount: 0,
    expiringSoonCount: 0,
    expiredVipCount: 0,
    adminCount: 0,
  };
  if (!sb) return empty;

  try {
    const [{ data, error }, animeMap] = await Promise.all([
      sb.from("streambert_profiles").select("*"),
      fetchAnimeAccessConfigMap(sb),
    ]);

    if (error || !Array.isArray(data)) return empty;

    const now = Date.now();
    const soonThresholdMs = 5 * 24 * 60 * 60 * 1000;
    let activeVipCount = 0;
    let activeSecretCount = 0;
    let activeAnimeCount = 0;
    let expiringSoonCount = 0;
    let expiredVipCount = 0;
    let adminCount = 0;

    for (const rawRow of data) {
      const row = mergeAnimeAccessIntoProfile(rawRow, animeMap);
      const expTime = row.vip_expiration
        ? new Date(row.vip_expiration).getTime()
        : null;
      const isActiveVip =
        Boolean(row.is_vip) && (expTime === null || expTime > now);
      const isExpired =
        (Boolean(row.is_vip) && expTime !== null && expTime <= now) ||
        (!row.is_vip && expTime !== null && expTime <= now);

      if (isActiveVip) {
        activeVipCount++;
        if (expTime !== null && expTime - now <= soonThresholdMs) {
          expiringSoonCount++;
        }
      } else if (isExpired) {
        expiredVipCount++;
      }

      if (hasActiveSecretVip(row, now)) {
        activeSecretCount++;
      }

      if (hasActiveAnimeAccess(row, now)) {
        activeAnimeCount++;
      }

      if (row.is_admin || isOwnerEmail(row.email)) {
        adminCount++;
      }
    }

    return {
      totalUsers: data.length,
      activeVipCount,
      activeSecretCount,
      activeAnimeCount,
      expiringSoonCount,
      expiredVipCount,
      adminCount,
    };
  } catch {
    return empty;
  }
}

export async function adminGrantVip({
  targetUser,
  plan = null,
  adminUserId,
  customDays = null,
  isLifetime = false,
  customExpirationDate = null,
  note = "",
  tier = null,
}) {
  const sb = getSupabase();
  if (!sb || !targetUser?.id) {
    return { ok: false, error: "Хэрэглэгч сонгогдоогүй байна." };
  }

  const isAnimeTier = tier === "anime";
  const isSecretTier =
    !isAnimeTier &&
    (tier === "secret" || (tier !== "vip" && isSecretPlan(plan)));
  const tierLabel = isAnimeTier ? "Анимэ" : isSecretTier ? "Secret" : "VIP";

  try {
    const currentExp = isAnimeTier
      ? targetUser.anime_vip_expiration
      : isSecretTier
        ? targetUser.secret_vip_expiration
        : targetUser.vip_expiration;
    const currentlyActive = isAnimeTier
      ? Boolean(targetUser.is_anime_vip)
      : isSecretTier
        ? Boolean(targetUser.is_secret_vip)
        : Boolean(targetUser.is_vip);
    const baseDate =
      currentlyActive &&
      currentExp &&
      new Date(currentExp).getTime() > Date.now()
        ? new Date(currentExp)
        : new Date();

    let durationDays = 30;
    let newExp = null;
    let baseTitle = "";
    let grantPrice = 0;

    if (
      isLifetime ||
      (isAnimeTier && !customExpirationDate && !(customDays && Number(customDays) > 0) && !plan)
    ) {
      newExp = null;
      durationDays = 36500;
      baseTitle = `♾️ Хугацаагүй ${tierLabel}`;
      grantPrice = 0;
    } else if (customExpirationDate) {
      const parsedDate = new Date(customExpirationDate);
      if (Number.isNaN(parsedDate.getTime())) {
        return { ok: false, error: "Огноо буруу байна." };
      }
      // Set to end of that day
      parsedDate.setHours(23, 59, 59, 999);
      newExp = parsedDate.toISOString();
      durationDays = Math.max(
        1,
        Math.ceil((parsedDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)),
      );
      baseTitle = `${tierLabel} (${parsedDate.toLocaleDateString("mn-MN")} хүртэл)`;
      grantPrice = 0;
    } else if (customDays && Number(customDays) > 0) {
      durationDays = Math.max(1, Math.round(Number(customDays)));
      newExp = new Date(
        baseDate.getTime() + durationDays * 24 * 60 * 60 * 1000,
      ).toISOString();
      baseTitle = `${durationDays} хоног ${tierLabel}`;
      grantPrice = 0;
    } else {
      if (plan) {
        if (plan.duration_unit === "years") {
          durationDays = (Number(plan.duration_value) || 1) * 365;
        } else if (plan.duration_unit === "months") {
          durationDays = (Number(plan.duration_value) || 1) * 30;
        } else {
          durationDays = Number(plan.duration_value) || 30;
        }
        baseTitle = isAnimeTier
          ? `${durationDays} хоног ${tierLabel}`
          : plan.title || `${durationDays} хоног ${tierLabel}`;
        grantPrice = isAnimeTier ? 0 : Number(plan.price) || 0;
      } else {
        durationDays = 30;
        baseTitle = `30 хоног ${tierLabel}`;
      }
      newExp = new Date(
        baseDate.getTime() + durationDays * 24 * 60 * 60 * 1000,
      ).toISOString();
    }

    const cleanNote = String(note || "").trim();
    const packageLabel = cleanNote ? `${baseTitle} • ${cleanNote}` : baseTitle;

    const profileUpdates = isAnimeTier
      ? {
          is_anime_vip: true,
          anime_vip_expiration: newExp,
          updated_at: new Date().toISOString(),
        }
      : isSecretTier
        ? {
            is_secret_vip: true,
            secret_vip_expiration: newExp,
            updated_at: new Date().toISOString(),
          }
        : {
            is_vip: true,
            vip_expiration: newExp,
            updated_at: new Date().toISOString(),
          };

    const { data: updatedProfile, error: updateErr } = await sb
      .from("streambert_profiles")
      .update(profileUpdates)
      .eq("id", targetUser.id)
      .select("*")
      .maybeSingle();

    let usedAnimeFallback = false;
    if (updateErr) {
      if (isAnimeTier && isMissingAnimeColumnError(updateErr)) {
        const fbRes = await writeAnimeAccessConfigEntry(sb, targetUser.id, {
          active: true,
          expiration: newExp,
        });
        if (!fbRes.ok) {
          return {
            ok: false,
            error:
              fbRes.error ||
              "Анимэ эрх хадгалахад алдаа гарлаа. Админ эрхээ шалгана уу.",
          };
        }
        usedAnimeFallback = true;
      } else {
        const msg = String(updateErr.message || "");
        if (isSecretTier && msg.includes("is_secret_vip")) {
          return {
            ok: false,
            error:
              "Supabase дээр 003_secret_vip_tier.sql миграци ажиллаагүй байна (is_secret_vip багана алга).",
          };
        }
        return { ok: false, error: msg };
      }
    } else if (isAnimeTier) {
      // Native column succeeded — clear any older zero-migration fallback entry cleanly
      await writeAnimeAccessConfigEntry(sb, targetUser.id, null).catch(() => {});
    }

    await sb
      .from("streambert_vip_grants")
      .insert({
        user_id: targetUser.id,
        granted_by: adminUserId || targetUser.id,
        package_type: packageLabel,
        price: grantPrice,
        duration_days: durationDays,
      })
      .then(() => {})
      .catch(() => {});

    return {
      ok: true,
      tier: isAnimeTier ? "anime" : isSecretTier ? "secret" : "vip",
      usedFallback: usedAnimeFallback,
      profile: usedAnimeFallback
        ? { ...targetUser, ...profileUpdates }
        : updatedProfile || { ...targetUser, ...profileUpdates },
      newExpiration: newExp,
      packageTitle: packageLabel,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || `${tierLabel} эрх олгоход алдаа гарлаа.`,
    };
  }
}

export async function adminRevokeVip(targetUserId, { tier = "vip" } = {}) {
  const sb = getSupabase();
  if (!sb || !targetUserId) return { ok: false, error: "Хэрэглэгч олдсонгүй." };
  try {
    if (tier === "anime") {
      const animePatch = {
        is_anime_vip: false,
        anime_vip_expiration: null,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await sb
        .from("streambert_profiles")
        .update(animePatch)
        .eq("id", targetUserId)
        .select("*")
        .maybeSingle();

      const fbRes = await writeAnimeAccessConfigEntry(sb, targetUserId, null);
      if (error && !isMissingAnimeColumnError(error)) {
        return { ok: false, error: error.message };
      }
      if (error && isMissingAnimeColumnError(error) && !fbRes.ok) {
        return { ok: false, error: fbRes.error || error.message };
      }
      return {
        ok: true,
        profile: data
          ? { ...data, is_anime_vip: false, anime_vip_expiration: null }
          : { id: targetUserId, is_anime_vip: false, anime_vip_expiration: null },
      };
    }

    const patch =
      tier === "secret"
        ? {
            is_secret_vip: false,
            secret_vip_expiration: null,
            updated_at: new Date().toISOString(),
          }
        : tier === "all"
          ? {
              is_vip: false,
              vip_expiration: null,
              is_secret_vip: false,
              secret_vip_expiration: null,
              updated_at: new Date().toISOString(),
            }
          : {
              is_vip: false,
              vip_expiration: null,
              updated_at: new Date().toISOString(),
            };

    const { data, error } = await sb
      .from("streambert_profiles")
      .update(patch)
      .eq("id", targetUserId)
      .select("*")
      .maybeSingle();

    if (error) return { ok: false, error: error.message };
    return { ok: true, profile: data };
  } catch (err) {
    return { ok: false, error: err?.message || "Эрх цуцлахад алдаа гарлаа." };
  }
}

export async function adminToggleAdminRole({ targetUser, makeAdmin }) {
  const sb = getSupabase();
  if (!sb || !targetUser?.id) {
    return { ok: false, error: "Хэрэглэгч сонгогдоогүй байна." };
  }
  if (!makeAdmin && isOwnerEmail(targetUser.email)) {
    return {
      ok: false,
      error: "Үндсэн эзэмшигчийн (Owner) админ эрхийг цуцлах боломжгүй.",
    };
  }

  try {
    const { data, error } = await sb
      .from("streambert_profiles")
      .update({
        is_admin: Boolean(makeAdmin),
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetUser.id)
      .select("*")
      .maybeSingle();

    if (error) return { ok: false, error: error.message };
    return {
      ok: true,
      profile: data || { ...targetUser, is_admin: Boolean(makeAdmin) },
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "Админ эрх өөрчлөхөд алдаа гарлаа.",
    };
  }
}

export async function adminFetchVipGrantsHistory(limit = 50) {
  const sb = getSupabase();
  if (!sb) return [];

  try {
    const { data: grants, error } = await sb
      .from("streambert_vip_grants")
      .select("*")
      .order("granted_at", { ascending: false })
      .limit(limit);

    if (error || !Array.isArray(grants) || grants.length === 0) return [];

    const userIds = Array.from(
      new Set(
        grants
          .flatMap((g) => [g.user_id, g.granted_by])
          .filter(Boolean),
      ),
    );

    let profileMap = {};
    if (userIds.length > 0) {
      const { data: profiles } = await sb
        .from("streambert_profiles")
        .select("id, email, username, full_name, avatar_url, unique_id")
        .in("id", userIds);

      if (Array.isArray(profiles)) {
        for (const p of profiles) {
          profileMap[p.id] = p;
        }
      }
    }

    return grants.map((g) => ({
      ...g,
      targetUser: profileMap[g.user_id] || null,
      grantedByUser: profileMap[g.granted_by] || null,
    }));
  } catch {
    return [];
  }
}
