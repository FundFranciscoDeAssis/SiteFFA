// Conteúdo editável do site (colaboradores e projetos), salvo direto no GitHub.
// Cada "Salvar" vira um commit no repositório; o Vercel publica sozinho em ~1 minuto.
//
// GET                                   -> { configured, colaboradores, projetos, versions }
// POST { action: "upload", data, kind, name } -> { path, sha }   (envia a foto, ainda sem publicar)
// POST { action: "save", colaboradores, projetos, versions, uploads: [{ path, sha }] } -> { ok, commit }
//
// Variáveis na Vercel: GITHUB_TOKEN (obrigatória; token fine-grained com "Contents: Read and write"
// só no repositório do site), GITHUB_REPO (padrão FundFranciscoDeAssis/SiteFFA), GITHUB_BRANCH (padrão main).
import crypto from "node:crypto";
import { handle, HttpError, requireJson, requireAdmin } from "../calendario/_lib.js";

const REPO = () => process.env.GITHUB_REPO || "FundFranciscoDeAssis/SiteFFA";
const BRANCH = () => process.env.GITHUB_BRANCH || "main";
const FILES = { colaboradores: "_data/colaboradores.json", projetos: "_data/projetos.json" };
const UPLOAD_DIR = "assets/uploads/";
const MAX_IMAGE = 3 * 1024 * 1024;

/* ---------------- GitHub ---------------- */
async function gh(path, { method = "GET", body } = {}) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new HttpError(503, "O Admin do site ainda não foi ligado ao GitHub (falta GITHUB_TOKEN na Vercel).");
  const r = await fetch(`https://api.github.com/repos/${REPO()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "site-ffa-admin",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) throw new HttpError(502, "A chave do GitHub (GITHUB_TOKEN) é inválida ou expirou. Gere uma nova e atualize na Vercel.");
    if (r.status === 403 || r.status === 404) throw new HttpError(502, "A chave do GitHub não tem permissão no repositório do site (precisa de \"Contents: Read and write\").");
    if (r.status === 409 || r.status === 422) throw new HttpError(409, "O site foi alterado ao mesmo tempo por outra pessoa. Recarregue a página e tente de novo.");
    throw new HttpError(502, `O GitHub respondeu com erro ${r.status}. Tente de novo em instantes.`);
  }
  return data;
}

async function readFile(path) {
  const f = await gh(`/contents/${path}?ref=${encodeURIComponent(BRANCH())}`);
  return { sha: f.sha, data: JSON.parse(Buffer.from(f.content, "base64").toString("utf8")) };
}

/* ---------------- Validação ---------------- */
const bad = (msg) => { throw new HttpError(400, msg); };
function str(v, max, label, required = false) {
  if (v == null) v = "";
  if (typeof v !== "string") bad(`${label}: valor inválido.`);
  v = v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
  if (required && !v) bad(`${label}: preencha este campo.`);
  if (v.length > max) bad(`${label}: texto muito longo (máximo ${max} caracteres).`);
  return v;
}
const oneLine = (v, max, label, required) => str(v, max, label, required).replace(/\s*\n\s*/g, " ");
const IMG_RE = /^\/(assets|img)\/(?!.*\.\.)[^"'<>\\?#\n]+\.(jpe?g|png|svg|webp|gif)$/i;
function img(v, label, images, required = true) {
  if (!v && !required) return "";
  if (typeof v !== "string" || !IMG_RE.test(v)) bad(`${label}: escolha uma foto.`);
  images.add(v);
  return v;
}
function list(v, max, label) {
  if (!Array.isArray(v)) bad(`${label}: lista inválida.`);
  if (v.length > max) bad(`${label}: itens demais (máximo ${max}).`);
  return v;
}
const obj = (v, label) => (v && typeof v === "object" && !Array.isArray(v) ? v : bad(`${label}: dados inválidos.`));

function cleanPessoas(v, label, images) {
  return list(v, 80, label).map((p, i) => {
    obj(p, label);
    const nome = oneLine(p.nome, 80, `${label}, pessoa ${i + 1} (nome)`, true);
    return { nome, cargo: oneLine(p.cargo, 120, `${nome} (cargo)`), foto: img(p.foto, `${nome} (foto)`, images) };
  });
}

function cleanColaboradores(c, images) {
  obj(c, "Colaboradores");
  const a = obj(c.alemDaBola, "Além da Bola");
  return {
    titulo: oneLine(c.titulo, 80, "Título da página de colaboradores", true),
    fotoEquipe: img(c.fotoEquipe, "Foto da equipe", images),
    fotoEquipeAlt: oneLine(c.fotoEquipeAlt, 200, "Descrição da foto da equipe"),
    setores: list(c.setores, 30, "Setores").map((s, i) => {
      obj(s, "Setor");
      const nome = oneLine(s.nome, 80, `Setor ${i + 1} (nome)`, true);
      return { nome, pessoas: cleanPessoas(s.pessoas, `Setor ${nome}`, images) };
    }),
    alemDaBola: {
      titulo: oneLine(a.titulo, 80, "Título do Além da Bola", true),
      fotoEquipe: img(a.fotoEquipe, "Foto da equipe do Além da Bola", images),
      fotoEquipeAlt: oneLine(a.fotoEquipeAlt, 200, "Descrição da foto do Além da Bola"),
      pessoas: cleanPessoas(a.pessoas, "Além da Bola", images),
    },
  };
}

// As 6 categorias são fixas: o Admin muda textos e projetos, não cria nem renomeia categorias.
function cleanProjetos(p, current, images) {
  obj(p, "Projetos");
  const cats = list(p.categorias, 20, "Categorias");
  const fixed = current.categorias;
  if (cats.length !== fixed.length) bad("As categorias de projetos não podem ser criadas nem removidas.");
  return {
    categorias: fixed.map((base, ci) => {
      const c = obj(cats.find((x) => x && x.pagina === base.pagina), `Categoria ${base.nome}`);
      const ids = new Set();
      return {
        pagina: base.pagina,
        nome: base.nome,
        descricao: oneLine(c.descricao, 300, `${base.nome} (descrição para o Google)`),
        introducao: str(c.introducao, 6000, `${base.nome} (texto de introdução)`),
        ...(base.linhaFinal ? { linhaFinal: true } : {}),
        projetos: list(c.projetos, 40, `${base.nome} (projetos)`).map((x, i) => {
          obj(x, "Projeto");
          const titulo = oneLine(x.titulo, 100, `${base.nome}, projeto ${i + 1} (título)`, true);
          const id = String(x.id || "");
          if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id) || ids.has(id)) bad(`${titulo}: identificador inválido. Recarregue a página.`);
          ids.add(id);
          const out = {
            id,
            titulo,
            nomeCard: oneLine(x.nomeCard, 60, `${titulo} (nome no card)`),
            texto: str(x.texto, 8000, `${titulo} (texto)`, true),
            foto: img(x.foto, `${titulo} (foto)`, images),
            fotoAlt: oneLine(x.fotoAlt, 200, `${titulo} (descrição da foto)`),
            logo: img(x.logo, `${titulo} (logo)`, images, false),
          };
          const ct = x.contato && typeof x.contato === "object" ? x.contato : {};
          const nome = oneLine(ct.nome, 80, `${titulo} (nome do contato)`);
          const telefone = oneLine(ct.telefone, 30, `${titulo} (telefone)`);
          if (telefone && telefone.replace(/\D/g, "").length < 10) bad(`${titulo}: telefone do contato incompleto (use DDD + número).`);
          if (nome || telefone) {
            if (!telefone) bad(`${titulo}: informe o telefone do contato.`);
            out.contato = { nome, telefone };
          }
          return out;
        }),
      };
    }),
  };
}

/* ---------------- Fotos ---------------- */
function detectImage(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  return null;
}
const slug = (s) => String(s || "foto").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "foto";

/* ---------------- Handler ---------------- */
export default handle(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const adminUser = requireAdmin(req);

  if (req.method === "GET") {
    if (!process.env.GITHUB_TOKEN) return res.status(200).json({ configured: false });
    const [c, p] = await Promise.all([readFile(FILES.colaboradores), readFile(FILES.projetos)]);
    return res.status(200).json({
      configured: true,
      colaboradores: c.data,
      projetos: p.data,
      versions: { colaboradores: c.sha, projetos: p.sha },
    });
  }
  if (req.method !== "POST") throw new HttpError(405, "Método não permitido.");
  const body = requireJson(req);

  if (body.action === "upload") {
    if (typeof body.data !== "string" || body.data.length > Math.ceil(MAX_IMAGE * 4 / 3) + 8) bad("Foto muito grande.");
    const buf = Buffer.from(body.data, "base64");
    const ext = detectImage(buf);
    if (!ext) bad("Formato de foto não suportado (use JPG ou PNG).");
    if (buf.length > MAX_IMAGE) bad("Foto muito grande.");
    const blob = await gh("/git/blobs", { method: "POST", body: { content: body.data, encoding: "base64" } });
    const path = `/${UPLOAD_DIR}${slug(body.name)}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
    return res.status(200).json({ path, sha: blob.sha });
  }

  if (body.action === "save") {
    // Estado atual do repositório
    const ref = await gh(`/git/ref/heads/${encodeURIComponent(BRANCH())}`);
    const head = await gh(`/git/commits/${ref.object.sha}`);
    const tree = await gh(`/git/trees/${head.tree.sha}?recursive=1`);
    const files = new Map(tree.tree.filter((t) => t.type === "blob").map((t) => [t.path, t.sha]));

    const v = body.versions || {};
    if (v.colaboradores !== files.get(FILES.colaboradores) || v.projetos !== files.get(FILES.projetos)) {
      throw new HttpError(409, "O site foi alterado ao mesmo tempo por outra pessoa. Recarregue a página (suas mudanças não salvas serão perdidas) e tente de novo.");
    }
    const currentProjetos = (await readFile(FILES.projetos)).data;

    const images = new Set();
    const colaboradores = cleanColaboradores(body.colaboradores, images);
    const projetos = cleanProjetos(body.projetos, currentProjetos, images);

    // Fotos novas enviadas nesta edição
    const uploads = new Map();
    for (const u of list(body.uploads || [], 200, "Fotos")) {
      if (!u || typeof u.path !== "string" || !/^\/assets\/uploads\/[a-z0-9-]+\.(jpg|png)$/.test(u.path) || !/^[0-9a-f]{40}$/.test(u.sha)) bad("Foto enviada inválida. Recarregue a página.");
      uploads.set(u.path, u.sha);
    }
    for (const p of images) {
      if (!files.has(p.slice(1)) && !uploads.has(p)) bad(`A foto ${p} não foi encontrada. Escolha a foto de novo.`);
    }

    const entries = [];
    const put = (path, data) => {
      const content = JSON.stringify(data, null, 2) + "\n";
      entries.push({ path, mode: "100644", type: "blob", content });
      return content;
    };
    put(FILES.colaboradores, colaboradores);
    put(FILES.projetos, projetos);
    for (const [p, sha] of uploads) if (images.has(p)) entries.push({ path: p.slice(1), mode: "100644", type: "blob", sha });
    // Remove fotos enviadas pelo Admin que não são mais usadas
    for (const path of files.keys()) {
      if (path.startsWith(UPLOAD_DIR) && !images.has("/" + path)) entries.push({ path, mode: "100644", type: "blob", sha: null });
    }

    const newTree = await gh("/git/trees", { method: "POST", body: { base_tree: head.tree.sha, tree: entries } });
    if (newTree.sha === head.tree.sha) return res.status(200).json({ ok: true, unchanged: true, versions: v });

    const who = adminUser;
    const commit = await gh("/git/commits", {
      method: "POST",
      body: { message: `Admin do site: atualiza colaboradores/projetos (${who})`, tree: newTree.sha, parents: [head.sha] },
    });
    await gh(`/git/refs/heads/${encodeURIComponent(BRANCH())}`, { method: "PATCH", body: { sha: commit.sha, force: false } });

    const after = await gh(`/git/trees/${newTree.sha}?recursive=1`);
    const sha = (path) => (after.tree.find((t) => t.path === path) || {}).sha;
    return res.status(200).json({ ok: true, commit: commit.sha, versions: { colaboradores: sha(FILES.colaboradores), projetos: sha(FILES.projetos) } });
  }

  throw new HttpError(400, "Ação inválida.");
});
