const OWNER_EMAILS = new Set(["artmongolian1@gmail.com"]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Range, X-Content-Type, X-File-Name",
  "Access-Control-Expose-Headers":
    "Content-Length, Content-Range, Accept-Ranges, ETag",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function sanitizeObjectKey(raw = "") {
  const cleaned = String(raw || "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\.\.+/g, "")
    .replace(/[^a-zA-Z0-9._/\-]/g, "_")
    .replace(/\/{2,}/g, "/")
    .slice(0, 240);
  if (!cleaned || cleaned.endsWith("/")) return "";
  return cleaned;
}

function buildPublicUrl(env, key) {
  const base = String(env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
  const encodedPath = key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `${base}/${encodedPath}`;
}

async function verifyAdmin(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) {
    return { ok: false, status: 401, message: "Нэвтрэх шаардлагатай." };
  }
  const token = auth.slice(7).trim();
  const supabaseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = String(env.SUPABASE_ANON_KEY || "").trim();
  if (!token || !supabaseUrl || !anonKey) {
    return {
      ok: false,
      status: 401,
      message: "Серверийн баталгаажуулалт тохируулагдаагүй байна.",
    };
  }

  let user = null;
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
      },
    });
    if (!res.ok) {
      return {
        ok: false,
        status: 401,
        message: "Хүчингүй нэвтрэлт (Session дууссан). Дахин нэвтэрнэ үү.",
      };
    }
    user = await res.json();
  } catch {
    return {
      ok: false,
      status: 502,
      message: "Auth сервертэй холбогдож чадсангүй.",
    };
  }

  if (!user?.id) {
    return { ok: false, status: 401, message: "Хэрэглэгч баталгаажсангүй." };
  }

  const email = String(user.email || "").trim().toLowerCase();
  let isAdmin = OWNER_EMAILS.has(email);

  if (!isAdmin) {
    try {
      const profRes = await fetch(
        `${supabaseUrl}/rest/v1/streambert_profiles?id=eq.${encodeURIComponent(user.id)}&select=is_admin`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            apikey: anonKey,
          },
        },
      );
      if (profRes.ok) {
        const rows = await profRes.json();
        isAdmin = Boolean(Array.isArray(rows) && rows[0]?.is_admin);
      }
    } catch {}
  }

  if (!isAdmin) {
    return {
      ok: false,
      status: 403,
      message: "Зөвхөн админ эрхтэй хэрэглэгч видео байршуулах боломжтой.",
    };
  }

  return { ok: true, user };
}

async function handlePublicVideoStream(request, env, rawKey) {
  const key = sanitizeObjectKey(decodeURIComponent(rawKey));
  if (!key) return jsonResponse({ ok: false, error: "Invalid key" }, 400);

  if (request.method === "HEAD") {
    const head = await env.VIDEOS.head(key);
    if (!head) return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
    const headers = new Headers(CORS_HEADERS);
    head.writeHttpMetadata(headers);
    headers.set("ETag", head.httpEtag);
    headers.set("Content-Length", String(head.size));
    headers.set("Accept-Ranges", "bytes");
    return new Response(null, { status: 200, headers });
  }

  const rangeHeader = request.headers.get("Range");
  const object = rangeHeader
    ? await env.VIDEOS.get(key, { range: request.headers })
    : await env.VIDEOS.get(key);

  if (!object) {
    return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
  }

  const headers = new Headers(CORS_HEADERS);
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  }

  if (rangeHeader && object.range) {
    const offset = object.range.offset ?? 0;
    const length = object.range.length ?? object.size - offset;
    const end = Math.min(object.size - 1, offset + length - 1);
    headers.set("Content-Range", `bytes ${offset}-${end}/${object.size}`);
    headers.set("Content-Length", String(end - offset + 1));
    return new Response(object.body, { status: 206, headers });
  }

  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "GET" && (path === "/" || path === "/health")) {
      return jsonResponse({
        ok: true,
        service: "mykino-r2-media",
        bucket: "mykino-videos",
        publicBaseUrl: env.PUBLIC_BASE_URL || "",
      });
    }

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      path.startsWith("/v/")
    ) {
      return handlePublicVideoStream(request, env, path.slice(3));
    }

    // All upload / file management endpoints require MyKino Admin auth
    const auth = await verifyAdmin(request, env);
    if (!auth.ok) {
      return jsonResponse({ ok: false, error: auth.message }, auth.status);
    }

    try {
      // Single-part upload (<= 25 MB)
      if (request.method === "PUT" && path === "/upload/single") {
        const key = sanitizeObjectKey(url.searchParams.get("key") || "");
        if (!key) {
          return jsonResponse({ ok: false, error: "Invalid object key" }, 400);
        }
        const contentType =
          request.headers.get("X-Content-Type") ||
          request.headers.get("Content-Type") ||
          "video/mp4";
        const putResult = await env.VIDEOS.put(key, request.body, {
          httpMetadata: {
            contentType,
            cacheControl: "public, max-age=31536000, immutable",
          },
        });
        console.log(
          JSON.stringify({
            event: "r2_upload_single",
            key,
            size: putResult?.size || 0,
            admin: auth.user.email,
          }),
        );
        return jsonResponse({
          ok: true,
          key,
          size: putResult?.size || 0,
          etag: putResult?.httpEtag || "",
          publicUrl: buildPublicUrl(env, key),
        });
      }

      // Multipart Step 1: Start
      if (request.method === "POST" && path === "/upload/start") {
        const body = await request.json().catch(() => ({}));
        const key = sanitizeObjectKey(body.key || "");
        if (!key) {
          return jsonResponse({ ok: false, error: "Invalid object key" }, 400);
        }
        const contentType = String(body.contentType || "video/mp4").trim();
        const upload = await env.VIDEOS.createMultipartUpload(key, {
          httpMetadata: {
            contentType,
            cacheControl: "public, max-age=31536000, immutable",
          },
        });
        console.log(
          JSON.stringify({
            event: "r2_multipart_start",
            key,
            uploadId: upload.uploadId,
            admin: auth.user.email,
          }),
        );
        return jsonResponse({
          ok: true,
          key: upload.key,
          uploadId: upload.uploadId,
        });
      }

      // Multipart Step 2: Upload chunk
      if (request.method === "PUT" && path === "/upload/part") {
        const key = sanitizeObjectKey(url.searchParams.get("key") || "");
        const uploadId = String(url.searchParams.get("uploadId") || "").trim();
        const partNumber = Number(url.searchParams.get("partNumber"));
        if (
          !key ||
          !uploadId ||
          !Number.isInteger(partNumber) ||
          partNumber < 1 ||
          partNumber > 10000
        ) {
          return jsonResponse(
            { ok: false, error: "Invalid multipart parameters" },
            400,
          );
        }
        const upload = env.VIDEOS.resumeMultipartUpload(key, uploadId);
        const uploadedPart = await upload.uploadPart(partNumber, request.body);
        return jsonResponse({
          ok: true,
          partNumber: uploadedPart.partNumber,
          etag: uploadedPart.etag,
        });
      }

      // Multipart Step 3: Complete
      if (request.method === "POST" && path === "/upload/complete") {
        const body = await request.json().catch(() => ({}));
        const key = sanitizeObjectKey(body.key || "");
        const uploadId = String(body.uploadId || "").trim();
        const parts = Array.isArray(body.parts) ? body.parts : [];
        if (!key || !uploadId || parts.length === 0) {
          return jsonResponse(
            { ok: false, error: "Missing key, uploadId, or parts" },
            400,
          );
        }
        const upload = env.VIDEOS.resumeMultipartUpload(key, uploadId);
        const obj = await upload.complete(parts);
        console.log(
          JSON.stringify({
            event: "r2_multipart_complete",
            key,
            size: obj?.size || 0,
            parts: parts.length,
            admin: auth.user.email,
          }),
        );
        return jsonResponse({
          ok: true,
          key,
          size: obj?.size || 0,
          etag: obj?.httpEtag || "",
          publicUrl: buildPublicUrl(env, key),
        });
      }

      // Multipart Abort
      if (request.method === "POST" && path === "/upload/abort") {
        const body = await request.json().catch(() => ({}));
        const key = sanitizeObjectKey(body.key || "");
        const uploadId = String(body.uploadId || "").trim();
        if (key && uploadId) {
          const upload = env.VIDEOS.resumeMultipartUpload(key, uploadId);
          await upload.abort().catch(() => {});
        }
        return jsonResponse({ ok: true });
      }

      // List objects
      if (request.method === "GET" && path === "/files") {
        const prefix = url.searchParams.get("prefix") || "";
        const limit = Math.min(
          200,
          Math.max(1, Number(url.searchParams.get("limit")) || 100),
        );
        const listed = await env.VIDEOS.list({ prefix, limit });
        return jsonResponse({
          ok: true,
          objects: (listed.objects || []).map((o) => ({
            key: o.key,
            size: o.size,
            uploaded: o.uploaded,
            publicUrl: buildPublicUrl(env, o.key),
          })),
          truncated: Boolean(listed.truncated),
        });
      }

      // Delete object
      if (request.method === "DELETE" && path === "/files") {
        const key = sanitizeObjectKey(url.searchParams.get("key") || "");
        if (!key) {
          return jsonResponse({ ok: false, error: "Invalid key" }, 400);
        }
        await env.VIDEOS.delete(key);
        console.log(
          JSON.stringify({ event: "r2_delete", key, admin: auth.user.email }),
        );
        return jsonResponse({ ok: true, key });
      }

      return jsonResponse({ ok: false, error: "Not Found" }, 404);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "r2_worker_error",
          path,
          message: err?.message || String(err),
        }),
      );
      return jsonResponse(
        { ok: false, error: err?.message || "R2 серверийн алдаа гарлаа." },
        500,
      );
    }
  },
};
