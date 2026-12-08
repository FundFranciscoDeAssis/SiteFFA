// Conexão com a conta Google da Fundação (OAuth).
// GET sem "code"  -> manda o administrador para a tela de permissão do Google
// GET com "code"  -> volta do Google: guarda a conexão e retorna ao Admin
import crypto from "node:crypto";
import {
  handle, cookies, setCookie, sessionUser, safeEqual,
  googleAuthUrl, exchangeCode, getConfig, saveConfig, accessToken, listGoogleCalendars, mergeCalendars,
} from "./_lib.js";

const STATE_COOKIE = "cal_oauth_state";
const back = (res, status) => res.redirect(302, `/calendario/admin?google=${status}`);

export default handle(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!sessionUser(req)) return res.redirect(302, "/calendario/admin");

  const { code, state, error } = req.query;

  // 1) Início: gera um "state" aleatório (proteção contra falsificação) e vai para o Google
  if (!code && !error) {
    const st = crypto.randomBytes(16).toString("hex");
    setCookie(req, res, STATE_COOKIE, st, 600);
    return res.redirect(302, googleAuthUrl(req, st));
  }

  // 2) Retorno do Google
  const expected = cookies(req)[STATE_COOKIE];
  setCookie(req, res, STATE_COOKIE, "", 0);
  if (error) return back(res, error === "access_denied" ? "cancelado" : "erro");
  if (!expected || !state || !safeEqual(state, expected)) return back(res, "erro");

  const { refreshToken, email } = await exchangeCode(req, String(code));
  if (!refreshToken) return back(res, "sem-token");

  const cfg = await getConfig();
  cfg.google = { refreshToken, email, connectedAt: new Date().toISOString() };

  // Já carrega a lista de agendas para o Admin
  try {
    const live = await listGoogleCalendars(await accessToken(cfg));
    cfg.calendars = mergeCalendars(cfg.calendars, live);
  } catch (e) {
    console.error("[calendario] lista de agendas após conectar:", e);
  }

  await saveConfig(cfg);
  return back(res, "ok");
});
