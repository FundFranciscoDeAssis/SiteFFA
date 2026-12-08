// Configurações do calendário (somente administrador logado).
// GET  -> configuração atual + agendas da conta Google
// POST { action: "save", calendars: [{ id, show, color }], avisos: { on, calendarId } }
// POST { action: "newToken" }    -> gera novo link da TV (o anterior para de funcionar)
// POST { action: "disconnect" }  -> desvincula a conta Google
import {
  handle, HttpError, requireAdmin, requireJson, baseUrl,
  getConfig, saveConfig, newTvToken, accessToken, clearAccessToken, listGoogleCalendars, mergeCalendars,
} from "./_lib.js";

const HEX = /^#[0-9a-fA-F]{6}$/;

function view(req, cfg, warning) {
  return {
    google: cfg.google ? { connected: true, email: cfg.google.email || "", connectedAt: cfg.google.connectedAt } : { connected: false },
    calendars: cfg.calendars.map(({ id, name, googleColor, color, show }) => ({ id, name, googleColor, color, show })),
    avisos: cfg.avisos,
    tvUrl: `${baseUrl(req)}/calendario/tv/${cfg.tvToken}`,
    warning: warning || null,
  };
}

export default handle(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  requireAdmin(req);
  const cfg = await getConfig();

  if (req.method === "GET") {
    let warning = null;
    if (cfg.google) {
      try {
        const live = await listGoogleCalendars(await accessToken(cfg));
        const merged = mergeCalendars(cfg.calendars, live);
        if (JSON.stringify(merged) !== JSON.stringify(cfg.calendars)) {
          cfg.calendars = merged;
          await saveConfig(cfg);
        }
      } catch (e) {
        warning = e.message;
      }
    }
    return res.status(200).json(view(req, cfg, warning));
  }

  if (req.method !== "POST") throw new HttpError(405, "Método não permitido.");
  const body = requireJson(req);

  switch (body.action) {
    case "save": {
      const wanted = new Map((Array.isArray(body.calendars) ? body.calendars : []).map((c) => [c.id, c]));
      cfg.calendars = cfg.calendars.map((c) => {
        const w = wanted.get(c.id);
        if (!w) return c;
        return { ...c, show: !!w.show, color: HEX.test(w.color || "") ? w.color : c.color };
      });
      const av = body.avisos || {};
      const calId = String(av.calendarId || "");
      cfg.avisos = {
        on: !!av.on,
        calendarId: cfg.calendars.some((c) => c.id === calId) ? calId : "",
      };
      if (cfg.avisos.on && !cfg.avisos.calendarId) throw new HttpError(400, "Escolha a agenda dos avisos.");
      break;
    }
    case "newToken":
      cfg.tvToken = newTvToken();
      break;
    case "disconnect": {
      const rt = cfg.google?.refreshToken;
      if (rt) {
        // Revoga no Google também (se falhar, apenas desvincula aqui)
        await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: rt }),
        }).catch(() => {});
      }
      cfg.google = null;
      await clearAccessToken();
      break;
    }
    default:
      throw new HttpError(400, "Ação inválida.");
  }

  await saveConfig(cfg);
  return res.status(200).json(view(req, cfg));
});
