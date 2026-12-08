// Login do administrador do calendário.
// GET  -> { logged, user }
// POST { action: "login", user, password } | { action: "logout" }
import { handle, HttpError, requireJson, redis, clientIp, safeEqual, startSession, endSession, sessionUser } from "./_lib.js";

const MAX_TRIES = 10;       // tentativas erradas
const WINDOW_SEC = 15 * 60; // por 15 minutos, por IP

export default handle(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    const user = sessionUser(req);
    return res.status(200).json({ logged: !!user, user });
  }
  if (req.method !== "POST") throw new HttpError(405, "Método não permitido.");

  const body = requireJson(req);

  if (body.action === "logout") {
    endSession(req, res);
    return res.status(200).json({ ok: true });
  }

  if (body.action === "login") {
    const U = process.env.CAL_ADMIN_USER, P = process.env.CAL_ADMIN_PASSWORD;
    if (!U || !P) throw new HttpError(500, "CAL_ADMIN_USER / CAL_ADMIN_PASSWORD não configurados na Vercel.");

    const key = `calendario:login:${clientIp(req)}`;
    const tries = Number((await redis(["GET", key])) || 0);
    if (tries >= MAX_TRIES) throw new HttpError(429, "Muitas tentativas. Aguarde 15 minutos e tente de novo.");

    const okUser = safeEqual(String(body.user || "").trim().toLowerCase(), U.trim().toLowerCase());
    const okPass = safeEqual(String(body.password || ""), P);
    if (!(okUser && okPass)) {
      const n = await redis(["INCR", key]);
      if (n === 1) await redis(["EXPIRE", key, WINDOW_SEC]);
      throw new HttpError(401, "Usuário ou senha incorretos.");
    }

    await redis(["DEL", key]);
    startSession(req, res, U);
    return res.status(200).json({ ok: true, user: U });
  }

  throw new HttpError(400, "Ação inválida.");
});
