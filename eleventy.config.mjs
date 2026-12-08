// Configuração do Eleventy (gera o site estático na pasta _site durante o deploy).
//
// Como funciona:
// - As páginas (index.html, sobre.html, colaboradores.html e projetos_html/*.html)
//   contêm só o conteúdo do meio. O topo de cada uma (entre os ---) define título e descrição.
// - O <head>, o cabeçalho e o rodapé ficam em _includes/ e são iguais para todas as páginas.
// - Pastas de arquivos (imagens, estilos, scripts, calendário da TV) são copiadas sem mudanças.
export default function (eleventyConfig) {
  // Copiados como estão
  for (const p of ["assets", "img", "styles", "JavaScript", "calendario", "privacidade.html", "robots.txt"]) {
    eleventyConfig.addPassthroughCopy(p);
  }

  // Não são páginas do site
  for (const p of ["api/**", "calendario/**", "privacidade.html", "README.md", "node_modules/**", "_site/**"]) {
    eleventyConfig.ignores.add(p);
  }

  // Mantém os endereços de sempre: sobre.html -> /sobre.html (e não /sobre/)
  eleventyConfig.addGlobalData("permalink", () => (data) => `${data.page.filePathStem}.html`);

  return {
    dir: { input: ".", includes: "_includes", data: "_data", output: "_site" },
    templateFormats: ["html", "njk"],
    htmlTemplateEngine: "njk",
  };
}
