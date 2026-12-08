// Dados para a tela da TV.
// GET ?token=xxx&from=AAAA-MM-DD&to=AAAA-MM-DD
import { handle, HttpError, getConfig, safeEqual, accessToken, gapi, TZ } from "./_lib.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 50;

// Converte data local de Brasília (AAAA-MM-DD, 00:00) em ISO com fuso
const isoBR = (d) => `${d}T00:00:00-03:00`;

function normalize(e, calId) {
  const isPrivate = e.visibility === "private" || e.visibility === "confidential";
  return {
    cal: calId,
    title: isPrivate ? "Compromisso particular" : (e.summary || "(sem título)").trim(),
    location: isPrivate ? "" : (e.location || "").split(",")[0].trim(),
    allDay: !!e.start?.date,
    start: e.start?.dateTime || e.start?.date,
    end: e.end?.dateTime || e.end?.date,
  };
}

async function eventsOf(token, calId, timeMin, timeMax, max = 2500) {
  const out = [];
  let pageToken;
  do {
    const j = await gapi(token, `/calendars/${encodeURIComponent(calId)}/events`, {
      timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: String(Math.min(max, 2500)), timeZone: TZ,
      ...(pageToken ? { pageToken } : {}),
    });
    out.push(...(j.items || []).filter((e) => e.status !== "cancelled" && e.start));
    pageToken = j.nextPageToken;
  } while (pageToken && out.length < max);
  return out;
}

export default handle(async (req, res) => {
  if (req.method !== "GET") throw new HttpError(405, "Método não permitido.");
  res.setHeader("X-Robots-Tag", "noindex");
  const { token, from, to } = req.query;

  const cfg = await getConfig();
  if (!token || !safeEqual(String(token), cfg.tvToken)) {
    res.setHeader("Cache-Control", "no-store");
    throw new HttpError(403, "Link da TV inválido.");
  }
  if (!DATE.test(from || "") || !DATE.test(to || "")) throw new HttpError(400, "Período inválido.");
  const days = (Date.parse(to) - Date.parse(from)) / 864e5;
  if (!(days > 0 && days <= MAX_DAYS)) throw new HttpError(400, "Período inválido.");

  if (!cfg.google) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ status: "not_connected" });
  }

  const gtoken = await accessToken(cfg);
  const shown = cfg.calendars.filter((c) => c.show);
  const timeMin = isoBR(from), timeMax = isoBR(to);

  const results = await Promise.allSettled(shown.map((c) => eventsOf(gtoken, c.id, timeMin, timeMax)));
  const events = [];
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") events.push(...r.value.map((e) => normalize(e, shown[i].id)));
    else failed.push(shown[i].name);
  });

  // Avisos: eventos da agenda escolhida que estão "valendo" agora
  let avisos = [];
  if (cfg.avisos.on && cfg.avisos.calendarId) {
    const now = new Date();
    try {
      const list = await eventsOf(gtoken, cfg.avisos.calendarId, now.toISOString(), new Date(now.getTime() + 1000).toISOString(), 50);
      avisos = list
        .filter((e) => e.visibility !== "private" && e.visibility !== "confidential")
        .map((e) => (e.summary || "").trim())
        .filter(Boolean);
      // "URGENTE" ou "!" no início vão para a frente
      const urgent = (t) => /^(!|❗|urgente)/i.test(t);
      avisos.sort((a, b) => urgent(b) - urgent(a));
    } catch {
      failed.push("Avisos");
    }
  }

  // A TV busca a cada poucos minutos; a Vercel guarda a resposta por 60s para não sobrecarregar o Google.
  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=240");
  return res.status(200).json({
    status: "ok",
    calendars: shown.map(({ id, name, color }) => ({ id, name, color })),
    events,
    avisosOn: !!cfg.avisos.on,
    avisos,
    failed,
    updatedAt: new Date().toISOString(),
  });
});
