import { resolveVidnestAnimeHls } from "../_shared/vidnestHls.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method Not Allowed" });
  }

  const { anilistId, episode, dubMode = "sub" } = req.query || {};
  const result = await resolveVidnestAnimeHls({ anilistId, episode, dubMode });
  if (!result.ok) {
    return res.status(404).json(result);
  }
  return res.status(200).json(result);
}
