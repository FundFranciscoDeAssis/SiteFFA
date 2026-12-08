// Aba "Site" do Admin: edita colaboradores e projetos (salva no GitHub pela API /api/site/conteudo).
"use strict";
(() => {
  const API = "/api/site/conteudo";
  const root = document.getElementById("tabSite");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const S = { loaded: false, data: null, versions: null, uploads: new Map(), previews: new Map(), dirty: false, view: "colab", cat: 0, busy: false, publishing: null };

  /* ---------- utilidades ---------- */
  const toast = (t) => window.adminToast(t);
  async function api(body) {
    const r = await fetch(API, body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" }
      : { credentials: "same-origin", cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { window.adminShowLogin(); throw new Error(j.error || "Sessão expirada."); }
    if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
    return j;
  }
  const get = (path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), S.data);
  function set(path, value) {
    const ks = path.split("."); const last = ks.pop();
    const o = ks.reduce((x, k) => x[k], S.data); o[last] = value;
  }
  const slug = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  const src = (p) => (p ? S.previews.get(p) || encodeURI(p) : "");
  function setDirty(v) {
    S.dirty = v;
    const st = root.querySelector("#stStatus");
    if (st && v) { S.publishing = null; st.innerHTML = "Alterações não salvas"; }
  }

  /* ---------- fotos ---------- */
  const SIZES = { pessoa: 1000, foto: 1920, logo: 600 };
  async function prepareImage(file, kind) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch { throw new Error("Não consegui abrir esta imagem. Use uma foto JPG ou PNG."); }
    const scale = Math.min(1, SIZES[kind] / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d");
    const png = kind === "logo";
    if (!png) { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise((ok) => cv.toBlob(ok, png ? "image/png" : "image/jpeg", 0.82));
    if (!blob) throw new Error("Não consegui processar a imagem.");
    if (blob.size > 2.8 * 1024 * 1024) throw new Error("A imagem ficou grande demais. Tente outra foto.");
    const b64 = await new Promise((ok, err) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.onerror = err; fr.readAsDataURL(blob); });
    return { blob, b64 };
  }
  function pickPhoto(path, kind, name) {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/jpeg,image/png,image/webp";
    inp.onchange = async () => {
      const file = inp.files[0]; if (!file) return;
      busy(true, "Enviando foto…");
      try {
        const { blob, b64 } = await prepareImage(file, kind);
        const r = await api({ action: "upload", data: b64, kind, name: name || kind });
        S.uploads.set(r.path, r.sha);
        S.previews.set(r.path, URL.createObjectURL(blob));
        set(path, r.path);
        setDirty(true); render();
        toast("Foto pronta. Clique em \"Salvar e publicar\" para colocar no site.");
      } catch (e) { toast(e.message); }
      busy(false);
    };
    inp.click();
  }
  function busy(on, msg) {
    S.busy = on;
    root.querySelectorAll("button, input, textarea, select").forEach((el) => { if (!el.dataset.keep) el.disabled = on; });
    const st = root.querySelector("#stStatus"); if (st && msg) st.textContent = msg;
    if (!on && st) st.textContent = S.dirty ? "Alterações não salvas" : "";
  }

  /* ---------- telas ---------- */
  const moveBtns = (list, i, n, horiz) => `
    <button class="ic" title="${horiz ? "Mover para a esquerda" : "Mover para cima"}" data-act="move" data-list="${list}" data-i="${i}" data-d="-1" ${i === 0 ? "disabled" : ""}>${horiz ? "←" : "↑"}</button>
    <button class="ic" title="${horiz ? "Mover para a direita" : "Mover para baixo"}" data-act="move" data-list="${list}" data-i="${i}" data-d="1" ${i === n - 1 ? "disabled" : ""}>${horiz ? "→" : "↓"}</button>
    <button class="ic del" title="Remover" data-act="del" data-list="${list}" data-i="${i}">✕</button>`;

  function pessoasGrid(listPath, setorIdx) {
    const lista = get(listPath);
    const setores = S.data.colaboradores.setores;
    return `<div class="pg">` + lista.map((p, i) => `
      <div class="pc">
        <button class="ph ph-p" data-act="photo" data-path="${listPath}.${i}.foto" data-kind="pessoa" data-name="${esc(p.nome)}" title="Trocar foto">
          ${p.foto ? `<img src="${esc(src(p.foto))}" alt="">` : `<span>+ Foto</span>`}<i>Trocar foto</i></button>
        <input type="text" placeholder="Nome" data-bind="${listPath}.${i}.nome" value="${esc(p.nome)}">
        <input type="text" placeholder="Cargo" data-bind="${listPath}.${i}.cargo" value="${esc(p.cargo)}">
        ${setorIdx != null ? `<select data-act="setor" data-from="${setorIdx}" data-i="${i}" title="Mudar de setor">${setores.map((s, si) => `<option value="${si}" ${si === setorIdx ? "selected" : ""}>${esc(s.nome || "Setor sem nome")}</option>`).join("")}</select>` : ""}
        <div class="tools">${moveBtns(listPath, i, lista.length, true)}</div>
      </div>`).join("") +
      `<button class="pc add" data-act="add-pessoa" data-list="${listPath}"><span>+</span>Adicionar pessoa</button></div>`;
  }

  function teamPhoto(base, label) {
    const d = get(base);
    return `<div class="team">
      <button class="ph ph-w" data-act="photo" data-path="${base}.fotoEquipe" data-kind="foto" data-name="equipe" title="Trocar foto">
        <img src="${esc(src(d.fotoEquipe))}" alt=""><i>Trocar foto</i></button>
      <div class="flds">
        <label>Título da faixa<input type="text" data-bind="${base}.titulo" value="${esc(d.titulo)}"></label>
        <label>${label}<input type="text" data-bind="${base}.fotoEquipeAlt" value="${esc(d.fotoEquipeAlt)}" placeholder="Ex.: Foto da equipe da Fundação"></label>
      </div></div>`;
  }

  function viewColab() {
    const c = S.data.colaboradores;
    return `
      <div class="blk"><div class="bh"><h2>Topo da página</h2></div>
        <p class="hint">Foto grande no alto da página <a href="/colaboradores.html" target="_blank" rel="noopener">Colaboradores</a> e o título logo abaixo.</p>
        ${teamPhoto("colaboradores", "Descrição da foto (para quem usa leitor de tela)")}</div>
      ${c.setores.map((s, si) => `
        <div class="blk">
          <div class="bh setor"><input type="text" class="h2in" data-bind="colaboradores.setores.${si}.nome" value="${esc(s.nome)}" placeholder="Nome do setor">
            <span class="sp"></span>${moveBtns("colaboradores.setores", si, c.setores.length, false)}</div>
          ${pessoasGrid(`colaboradores.setores.${si}.pessoas`, si)}
        </div>`).join("")}
      <div class="blk"><button data-act="add-setor">+ Adicionar setor</button></div>
      <div class="blk"><div class="bh"><h2>Além da Bola</h2></div>
        <p class="hint">Parte final da página, com a equipe do projeto Além da Bola.</p>
        ${teamPhoto("colaboradores.alemDaBola", "Descrição da foto")}
        ${pessoasGrid("colaboradores.alemDaBola.pessoas", null)}
      </div>`;
  }

  function viewProj() {
    const cats = S.data.projetos.categorias;
    const ci = S.cat, c = cats[ci], base = `projetos.categorias.${ci}`;
    return `
      <div class="chips">${cats.map((x, i) => `<button class="chip ${i === ci ? "on" : ""}" data-act="cat" data-i="${i}">${esc(x.nome)} <small>${x.projetos.length}</small></button>`).join("")}</div>
      <div class="blk">
        <p class="hint">Página <a href="/projetos_html/${esc(c.pagina)}.html" target="_blank" rel="noopener">${esc(c.nome)}</a>. Os projetos também aparecem como cards na página inicial, na mesma ordem.</p>
        <label class="full">Texto de introdução da página <small>(opcional)</small>
          <textarea rows="4" data-bind="${base}.introducao">${esc(c.introducao)}</textarea></label>
        <label class="full">Descrição para o Google e o WhatsApp <small>(uma frase)</small>
          <input type="text" data-bind="${base}.descricao" value="${esc(c.descricao)}"></label>
      </div>
      ${c.projetos.map((p, i) => `
        <div class="blk proj">
          <div class="pimgs">
            <button class="ph ph-f" data-act="photo" data-path="${base}.projetos.${i}.foto" data-kind="foto" data-name="${esc(p.titulo)}" title="Trocar foto">
              ${p.foto ? `<img src="${esc(src(p.foto))}" alt="">` : `<span>+ Foto do projeto</span>`}<i>Trocar foto</i></button>
            <div class="logo-row">
              <button class="ph ph-l" data-act="photo" data-path="${base}.projetos.${i}.logo" data-kind="logo" data-name="logo-${esc(p.titulo)}" title="Trocar logo">
                ${p.logo ? `<img src="${esc(src(p.logo))}" alt="">` : `<span>+ Logo</span>`}<i>Trocar</i></button>
              <span>Logo do card<br>${p.logo ? `<a href="#" data-act="nologo" data-path="${base}.projetos.${i}.logo">remover logo</a>` : "<small>(PNG com fundo transparente)</small>"}</span>
            </div>
          </div>
          <div class="pf">
            <div class="row2">
              <label>Título<input type="text" data-bind="${base}.projetos.${i}.titulo" value="${esc(p.titulo)}"></label>
              <label>Nome no card da página inicial<input type="text" data-bind="${base}.projetos.${i}.nomeCard" value="${esc(p.nomeCard)}" placeholder="${esc(p.titulo)}"></label>
            </div>
            <label class="full">Texto<textarea rows="6" data-bind="${base}.projetos.${i}.texto">${esc(p.texto)}</textarea></label>
            <div class="row2">
              <label>Contato (nome) <small>opcional</small><input type="text" data-bind="${base}.projetos.${i}.contato.nome" value="${esc(p.contato?.nome)}"></label>
              <label>WhatsApp do contato <small>opcional</small><input type="text" data-bind="${base}.projetos.${i}.contato.telefone" value="${esc(p.contato?.telefone)}" placeholder="(31)99999-9999"></label>
            </div>
            <label class="full">Descrição da foto <small>(para quem usa leitor de tela)</small><input type="text" data-bind="${base}.projetos.${i}.fotoAlt" value="${esc(p.fotoAlt)}"></label>
          </div>
          <div class="tools v">${moveBtns(`${base}.projetos`, i, c.projetos.length, false)}</div>
        </div>`).join("")}
      <div class="blk"><button data-act="add-proj">+ Adicionar projeto em ${esc(c.nome)}</button></div>`;
  }

  function render() {
    if (!S.loaded) return;
    const scroll = scrollY;
    root.querySelector("#stBody").innerHTML = S.view === "colab" ? viewColab() : viewProj();
    root.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.view === S.view));
    scrollTo(0, scroll);
  }

  function shell() {
    root.innerHTML = `
      <div class="seg"><button data-view="colab" data-act="view">Colaboradores</button><button data-view="proj" data-act="view">Projetos</button>
        <span class="sp"></span><a class="btn" href="/" target="_blank" rel="noopener">Ver site</a></div>
      <div class="sec" id="stBody"></div>
      <div class="act"><span class="status" id="stStatus"></span>
        <button data-act="discard">Descartar alterações</button><button class="pri" data-act="save">Salvar e publicar</button></div>`;
  }

  function notConfigured() {
    root.innerHTML = `<div class="sec"><div class="blk">
      <div class="bh"><h2>Falta ligar o Admin ao GitHub</h2></div>
      <p class="hint">Para editar colaboradores e projetos por aqui, o site precisa de uma chave do GitHub
      (variável <b>GITHUB_TOKEN</b> na Vercel), com permissão só de <b>Contents: Read and write</b> no repositório <b>SiteFFA</b>.
      Depois de criar a variável, faça um <b>Redeploy</b> e recarregue esta página.</p></div></div>`;
  }

  /* ---------- carregar / salvar ---------- */
  async function load() {
    root.innerHTML = `<div class="sec"><div class="blk"><p class="hint">Carregando…</p></div></div>`;
    try {
      const r = await api();
      if (!r.configured) { S.loaded = false; return notConfigured(); }
      S.data = { colaboradores: r.colaboradores, projetos: r.projetos };
      S.versions = r.versions; S.uploads.clear();
      S.loaded = true; shell(); render(); setDirty(false);
      root.querySelector("#stStatus").textContent = "";
    } catch (e) {
      root.innerHTML = `<div class="sec"><div class="blk"><div class="warn">${esc(e.message)}</div><p class="hint"><button data-act="retry">Tentar de novo</button></p></div></div>`;
    }
  }

  async function save() {
    // Projetos novos ganham um identificador (usado nos links #) a partir do título
    S.data.projetos.categorias.forEach((c) => {
      const used = new Set(c.projetos.filter((p) => !p._new).map((p) => p.id));
      c.projetos.forEach((p) => {
        if (!p._new) return;
        let id = slug(p.titulo) || "projeto", n = 2, b = id;
        while (used.has(id)) id = `${b}-${n++}`;
        p.id = id; used.add(id);
      });
    });
    busy(true, "Salvando…");
    try {
      const r = await api({ action: "save", ...S.data, versions: S.versions, uploads: [...S.uploads].map(([path, sha]) => ({ path, sha })) });
      S.data.projetos.categorias.forEach((c) => c.projetos.forEach((p) => delete p._new));
      S.versions = r.versions; S.uploads.clear();
      busy(false); setDirty(false);
      if (r.unchanged) { toast("Nada mudou desde o último salvamento."); return; }
      waitPublish(r.commit);
    } catch (e) { busy(false); toast(e.message); }
  }

  async function waitPublish(commit) {
    S.publishing = commit;
    const st = () => root.querySelector("#stStatus");
    st().innerHTML = `<span class="pub">Publicando no site… leva cerca de 1 minuto.</span>`;
    toast("Salvo! O site atualiza em cerca de 1 minuto.");
    const t0 = Date.now();
    while (S.publishing === commit && Date.now() - t0 < 5 * 60 * 1000) {
      await new Promise((ok) => setTimeout(ok, 6000));
      try {
        const v = await (await fetch(`/versao.json?t=${Date.now()}`, { cache: "no-store" })).json();
        if (v.commit === commit) {
          if (S.publishing === commit) { st().innerHTML = `<span class="okp">✓ Publicado.</span> <a href="/" target="_blank" rel="noopener">Ver site</a>`; S.publishing = null; }
          return;
        }
      } catch { /* tenta de novo */ }
    }
    if (S.publishing === commit) st().textContent = "Salvo. A publicação está demorando; confira o site em alguns minutos.";
  }

  /* ---------- eventos ---------- */
  function newPessoa() { return { nome: "", cargo: "", foto: "" }; }
  root.addEventListener("input", (e) => {
    const b = e.target.dataset.bind; if (!b) return;
    if (b.endsWith(".contato.nome") || b.endsWith(".contato.telefone")) {
      const pp = b.split(".").slice(0, -2).join("."); const p = get(pp); p.contato = p.contato || { nome: "", telefone: "" };
    }
    set(b, e.target.value); setDirty(true);
  });
  root.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-act]"); if (!el || S.busy) return;
    const a = el.dataset.act;
    if (a === "nologo") e.preventDefault();
    if (a === "view") { S.view = el.dataset.view; render(); return; }
    if (a === "cat") { S.cat = +el.dataset.i; render(); return; }
    if (a === "retry") return load();
    if (a === "save") return save();
    if (a === "discard") { if (!S.dirty || confirm("Descartar as alterações não salvas?")) load(); return; }
    if (a === "photo") { const it = get(el.dataset.path.split(".").slice(0, -1).join(".")) || {}; return pickPhoto(el.dataset.path, el.dataset.kind, (el.dataset.kind === "logo" ? "logo-" : "") + (it.nome || it.titulo || el.dataset.name)); }
    if (a === "nologo") { set(el.dataset.path, ""); setDirty(true); render(); return; }
    const list = el.dataset.list && get(el.dataset.list);
    const i = +el.dataset.i;
    if (a === "move") { const d = +el.dataset.d; [list[i], list[i + d]] = [list[i + d], list[i]]; }
    else if (a === "del") {
      const it = list[i];
      const nome = it.nome || it.titulo || "este item";
      const extra = it.pessoas && it.pessoas.length ? ` e as ${it.pessoas.length} pessoa(s) dele` : "";
      if (!confirm(`Remover ${nome}${extra}? (Só sai do site depois de salvar.)`)) return;
      list.splice(i, 1);
    }
    else if (a === "add-pessoa") { list.push(newPessoa()); }
    else if (a === "add-setor") { S.data.colaboradores.setores.push({ nome: "Novo setor", pessoas: [] }); }
    else if (a === "add-proj") {
      S.data.projetos.categorias[S.cat].projetos.push({ id: "", _new: true, titulo: "", nomeCard: "", texto: "", foto: "", fotoAlt: "", logo: "" });
    } else return;
    setDirty(true); render();
    if (a === "add-pessoa" || a === "add-proj" || a === "add-setor") {
      const ins = root.querySelectorAll(a === "add-setor" ? ".h2in" : a === "add-proj" ? ".proj input[type=text]" : "");
      const target = a === "add-pessoa" ? el.parentElement.querySelectorAll(".pc:not(.add)") : null;
      const f = target ? target[target.length - 1].querySelector("input") : (a === "add-proj" ? root.querySelectorAll(".proj")[root.querySelectorAll(".proj").length - 1]?.querySelector("input") : ins[ins.length - 1]);
      f?.focus(); f?.scrollIntoView({ block: "center" });
    }
  });
  root.addEventListener("change", (e) => {
    const el = e.target; if (el.dataset.act !== "setor") return;
    const from = +el.dataset.from, to = +el.value, i = +el.dataset.i;
    const s = S.data.colaboradores.setores;
    const [p] = s[from].pessoas.splice(i, 1); s[to].pessoas.push(p);
    setDirty(true); render(); toast(`${p.nome || "Pessoa"} movida para ${s[to].nome}.`);
  });

  window.SiteAdmin = {
    open() { if (!S.loaded) load(); },
    isDirty: () => S.dirty,
    reset() { S.loaded = false; S.dirty = false; },
  };
})();
