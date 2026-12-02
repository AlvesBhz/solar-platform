# Solar do Espinhaço — imagem única para a VPS: Inspect (app de vistorias) em /, site em /site/ e guia em /guia-do-hospede/,
# o mesmo desenho do GitHub Pages. Banco e login ficam no Supabase; o servidor só entrega arquivos estáticos.
# Construir: docker compose -f deploy/docker-compose.yml up -d --build   (o contexto é a raiz do repositório)

# ── 1. build do Inspect (React + Vite)
FROM node:22-alpine AS build
WORKDIR /repo
# catálogo de ícones conferido no build (npm run icons)
COPY brand/icons/index.html brand/icons/index.html
COPY design-system/Index.html design-system/Index.html
COPY solar-inspect/package.json solar-inspect/package-lock.json solar-inspect/
RUN cd solar-inspect && npm ci --no-audit --no-fund
COPY solar-inspect/ solar-inspect/
RUN cd solar-inspect && npm run build && rm -f dist/_redirects

# ── 2. páginas estáticas montadas como no Pages
FROM alpine:3.20 AS paginas
WORKDIR /out
COPY --from=build /repo/solar-inspect/dist/ ./
COPY site/ ./site/
COPY guia-do-hospede/ ./guia-do-hospede/
# arquivos internos ficam só no repositório; o guia (em revisão) fica fora das buscas
RUN rm -rf site/database site/claude "site/index - Copia.html" site/*.docx site/*.txt \
 && sed -i '0,/<head>/s//<head>\n<meta name="robots" content="noindex, nofollow">/' guia-do-hospede/index.html

# ── 3. servidor
FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/seguranca.inc /etc/nginx/conf.d/seguranca.inc
COPY --from=paginas /out/ /usr/share/nginx/html/
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1/saude || exit 1
