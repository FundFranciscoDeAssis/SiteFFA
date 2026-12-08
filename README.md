# Site da Fundação Francisco de Assis

O site é HTML, CSS e JavaScript puros, montado pelo [Eleventy](https://www.11ty.dev/) na hora do deploy no Vercel.

## Onde editar

| O quê | Arquivo |
|---|---|
| Cabeçalho / menu (todas as páginas) | `_includes/cabecalho.html` |
| Rodapé (todas as páginas) | `_includes/rodape.html` |
| `<head>`: estilos, ícone, prévia do WhatsApp/Google | `_includes/base.njk` |
| Endereço do site, imagem de prévia | `_data/site.json` |
| Colaboradores e projetos (fotos, nomes, textos) | **pelo Admin**: `/admin` → aba **Site** (salva em `_data/colaboradores.json` e `_data/projetos.json`) |
| Páginas de projetos e cards da inicial | gerados por `projetos_html/categoria.njk` e `_includes/projetos-cards.njk` |
| Conteúdo das outras páginas | `index.html` (topo), `sobre.html`, `colaboradores.html` (estrutura) |
| Estilos, imagens, scripts | `styles/`, `assets/`, `img/`, `JavaScript/` (copiados sem mudanças) |

No topo de cada página, entre as linhas `---`, ficam o título da aba e a descrição usada pelo Google e pelo WhatsApp:

```
---
layout: base.njk
title: "Sobre nós | Fundação Francisco de Assis"
description: "Conheça a história da Fundação..."
---
```

Use caminhos começando com `/` no cabeçalho e no rodapé (ex.: `/img/logo.svg`), porque eles aparecem em páginas de pastas diferentes.

**Página nova:** crie o arquivo `.html` com o topo acima e só o conteúdo do meio. Ela entra sozinha no `sitemap.xml`.

## Ver no computador antes de publicar

```
npm install
npm start
```

Abra http://localhost:8080. O site gerado fica na pasta `_site` (não vai para o GitHub).

## Admin do site

Em `/admin` (mesmo login do calendário), a aba **Site** edita colaboradores e projetos. Cada "Salvar e publicar" vira um commit no GitHub (pela API em `api/site/conteudo.js`) e o Vercel publica em ~1 minuto. Fotos enviadas são reduzidas no navegador e ficam em `assets/uploads/`.

Precisa da variável `GITHUB_TOKEN` na Vercel: token *fine-grained* do GitHub com acesso só ao repositório SiteFFA e permissão **Contents: Read and write**. Quando o token expirar, gere outro e troque o valor na Vercel (e faça Redeploy).

## Outras partes

- `calendario/` e `api/calendario/`: calendário da TV (`/calendario/admin`).
- `api/search-face.js`: busca de fotos por reconhecimento facial.
