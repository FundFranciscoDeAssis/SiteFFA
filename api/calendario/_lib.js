// Funções compartilhadas do Calendário da TV.
// Arquivos que começam com "_" não viram rota na Vercel; só são importados pelas funções.
import crypto from "node:crypto";

export const TZ = "America/Sao_Paulo";
const CONFIG_KEY = "calendario:config";
const GTOKEN_KEY = "calendario:google_access_token";
const SESSION_COOKIE = "cal_admin";
const SESSION_HOURS = 12;

/* ------------------------------------------------------------------ */
/* Banco (Upstash Redis via REST — integração "Upstash for Redis" da Vercel) */
/* ------------------------------------------------------------------ */
const mem = new Map(); // só para testes locais (CAL_DEV_MEMORY=1)

function memCmd([cmd, key, ...args]) {
  const now = Date.now();
  const cur = mem.get(key);
  if (cur && cur.exp && cur.exp < now) mem.delete(key);
  switch (cmd.toUpperCase()) {
    case "GET": return mem.get(key)?.v ?? null;
    case "SET": {
      const exIdx = args.findIndex((a) => String(a).toUpperCase() === "EX");
      mem.set(key, { v: args[0], exp: exIdx >= 0 ? now + Number(args[exIdx + 1]) * 1000 : 0 });
      return "OK";
    }
    case "DEL": mem.delete(key); return 1;
    case "INCR": {
      const n = Number(mem.get(key)?.v || 0) + 1;
      mem.set(key, { v: String(n), exp: mem.get(key)?.exp || 0 });
      return n;
    }
    case "EXPIRE": { const e = mem.get(key); if (e) e.exp = now + Number(args[0]) * 1000; return 1; }
    default: throw new Error("Comando não suportado no modo memória: " + cmd);
  }
}

export async function redis(cmd) {
  if (process.env.CAL_DEV_MEMORY === "1") return memCmd(cmd);
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new HttpError(500, "Banco de dados não configurado na Vercel (Upstash Redis: KV_REST_API_URL / KV_REST_API_TOKEN).");
  }
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error("Erro no banco de dados: " + (j.error || r.status));
  return j.result;
}

/* ------------------------------------------------------------------ */
/* Configuração salva                                                   */
/* ------------------------------------------------------------------ */
// {
//   google:   { refreshToken, email, connectedAt } | null
//   calendars:[{ id, name, googleColor, color, show }]
//   avisos:   { on, calendarId }
//   tvToken:  "xxxx-xxxx-xxxx"
// }
export function newTvToken() {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(18);
  let s = "";
  for (let i = 0; i < 18; i++) s += abc[bytes[i] % abc.length];
  return `${s.slice(0, 6)}-${s.slice(6, 12)}-${s.slice(12)}`;
}

export async function getConfig() {
  const raw = await redis(["GET", CONFIG_KEY]);
  const cfg = raw ? JSON.parse(raw) : {};
  cfg.google ??= null;
  cfg.calendars ??= [];
  cfg.avisos ??= { on: false, calendarId: "" };
  if (!cfg.tvToken) {
    cfg.tvToken = newTvToken();
    await saveConfig(cfg);
  }
  return cfg;
}

export async function saveConfig(cfg) {
  await redis(["SET", CONFIG_KEY, JSON.stringify(cfg)]);
}

/* ------------------------------------------------------------------ */
/* Utilidades HTTP                                                      */
/* ------------------------------------------------------------------ */
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error("[calendario]", e);
      if (!res.headersSent) {
        res.setHeader("Cache-Control", "no-store");
        res.status(e.status || 500).json({ error: e.message || "Erro interno." });
      }
    }
  };
}

export function cookies(req) {
  if (req.cookies && Object.keys(req.cookies).length) return req.cookies;
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isHttps(req) {
  return (req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
}

export function setCookie(req, res, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push("Secure");
  const prev = res.getHeader("Set-Cookie");
  const list = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
  res.setHeader("Set-Cookie", [...list, parts.join("; ")]);
}

export function baseUrl(req) {
  if (process.env.CAL_BASE_URL) return process.env.CAL_BASE_URL.replace(/\/$/, "");
  const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
  const host = (req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return `${proto}://${host}`;
}

export function clientIp(req) {
  return (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();
}

// POST de admin só com JSON: formulários de outros sites não conseguem enviar isso sem permissão (proteção CSRF).
export function requireJson(req) {
  if (!(req.headers["content-type"] || "").includes("application/json")) {
    throw new HttpError(415, "Envie os dados como JSON.");
  }
  return req.body || {};
}

/* ------------------------------------------------------------------ */
/* Sessão do administrador                                              */
/* ------------------------------------------------------------------ */
function secret() {
  const s = process.env.CAL_SESSION_SECRET;
  if (!s || s.length < 16) throw new HttpError(500, "CAL_SESSION_SECRET não configurado na Vercel (mínimo 16 caracteres).");
  return s;
}

const sign = (data) => crypto.createHmac("sha256", secret()).update(data).digest("base64url");

export function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function startSession(req, res, user) {
  const payload = Buffer.from(JSON.stringify({ u: user, exp: Date.now() + SESSION_HOURS * 3600e3 })).toString("base64url");
  setCookie(req, res, SESSION_COOKIE, `${payload}.${sign(payload)}`, SESSION_HOURS * 3600);
}

export function endSession(req, res) {
  setCookie(req, res, SESSION_COOKIE, "", 0);
}

export function sessionUser(req) {
  const raw = cookies(req)[SESSION_COOKIE];
  if (!raw || !raw.includes(".")) return null;
  const [payload, sig] = raw.split(".");
  if (!safeEqual(sig, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    return data.exp > Date.now() ? data.u : null;
  } catch { return null; }
}

export function requireAdmin(req) {
  const u = sessionUser(req);
  if (!u) throw new HttpError(401, "Sessão expirada. Entre novamente.");
  return u;
}

/* ------------------------------------------------------------------ */
/* Google                                                               */
/* ------------------------------------------------------------------ */
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.readonly"];

function googleCreds() {
  const id = process.env.GOOGLE_CLIENT_ID, sec = process.env.GOOGLE_CLIENT_SECRET;
  if (!id || !sec) throw new HttpError(500, "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET não configurados na Vercel.");
  return { id, sec };
}

export const googleRedirectUri = (req) => `${baseUrl(req)}/api/calendario/google`;

export function googleAuthUrl(req, state) {
  const p = new URLSearchParams({
    client_id: googleCreds().id,
    redirect_uri: googleRedirectUri(req),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(params) {
  const { id, sec } = googleCreds();
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: sec, ...params }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new HttpError(502, "Google recusou: " + (j.error_description || j.error || r.status));
    err.googleError = j.error;
    throw err;
  }
  return j;
}

export async function exchangeCode(req, code) {
  const j = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: googleRedirectUri(req) });
  let email = "";
  if (j.id_token) {
    try { email = JSON.parse(Buffer.from(j.id_token.split(".")[1], "base64url").toString()).email || ""; } catch {}
  }
  if (j.access_token) await redis(["SET", GTOKEN_KEY, j.access_token, "EX", Math.max(60, (j.expires_in || 3600) - 120)]);
  return { refreshToken: j.refresh_token, email };
}

export async function accessToken(cfg) {
  if (!cfg.google?.refreshToken) throw new HttpError(409, "Google Agenda não conectado.");
  const cached = await redis(["GET", GTOKEN_KEY]);
  if (cached) return cached;
  try {
    const j = await tokenRequest({ refresh_token: cfg.google.refreshToken, grant_type: "refresh_token" });
    await redis(["SET", GTOKEN_KEY, j.access_token, "EX", Math.max(60, (j.expires_in || 3600) - 120)]);
    return j.access_token;
  } catch (e) {
    if (e.googleError === "invalid_grant") {
      throw new HttpError(409, "A conexão com o Google expirou ou foi revogada. Conecte novamente no Admin.");
    }
    throw e;
  }
}

export async function clearAccessToken() {
  await redis(["DEL", GTOKEN_KEY]);
}

export async function gapi(token, path, params = {}) {
  const url = `https://www.googleapis.com/calendar/v3${path}?${new URLSearchParams(params)}`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, "Erro do Google Agenda: " + (j.error?.message || r.status));
  return j;
}

export async function listGoogleCalendars(token) {
  const out = [];
  let pageToken;
  do {
    const j = await gapi(token, "/users/me/calendarList", { maxResults: "250", ...(pageToken ? { pageToken } : {}) });
    out.push(...(j.items || []));
    pageToken = j.nextPageToken;
  } while (pageToken);
  return out
    .filter((c) => !c.deleted)
    .map((c) => ({
      id: c.id,
      name: c.summaryOverride || c.summary || c.id,
      googleColor: c.backgroundColor || "#08273A",
      mine: c.accessRole === "owner" || c.accessRole === "writer",
      primary: !!c.primary,
    }));
}

// Junta a lista atual do Google com as escolhas salvas (agendas novas aparecem; removidas somem).
export function mergeCalendars(saved, live) {
  const byId = new Map(saved.map((c) => [c.id, c]));
  return live.map((g) => {
    const s = byId.get(g.id);
    return {
      id: g.id,
      name: g.name,
      googleColor: g.googleColor,
      color: s?.color || g.googleColor,
      show: s ? !!s.show : g.mine,
    };
  });
}
