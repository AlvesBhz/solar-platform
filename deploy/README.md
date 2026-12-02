# Publicar na VPS

Tudo é **estático**: não há Python, Streamlit nem backend. O Nginx do container entrega os arquivos e o navegador fala direto com o Supabase (banco, login, fotos).

| Endereço | O que é |
|---|---|
| `/` | Inspect (app de vistorias e gestão) |
| `/site/` | Site da pousada |
| `/guia-do-hospede/` | Guia do hóspede (fora das buscas) |
| `/saude` | Checagem do container (responde `ok`) |

## Caminho recomendado: imagem pronta (GitHub Actions + GHCR)

A cada mudança na `main`, o GitHub Actions (`.github/workflows/imagem.yml`) gera a imagem e publica em `ghcr.io/alvesbhz/solar-web` (`latest` e uma etiqueta por commit). A VPS só baixa a imagem: não precisa de git, de Node nem de compilar.

**Uma vez só, no GitHub:** depois da primeira execução do workflow (aba Actions › "Gerar imagem Docker"), abra o pacote `solar-web` (perfil › Packages › solar-web › Package settings) e, se quiser baixar sem senha, mude a visibilidade para **Public**. Mantendo privado, a VPS precisa entrar antes com um token de leitura:

```bash
echo SEU_TOKEN | docker login ghcr.io -u SEU_USUARIO_GITHUB --password-stdin
```
(token clássico com apenas `read:packages`).

**Na VPS**, copie só o arquivo `deploy/docker-compose.vps.yml` e rode:

```bash
docker compose -f docker-compose.vps.yml pull
docker compose -f docker-compose.vps.yml up -d
curl http://127.0.0.1:8080/saude      # deve responder ok
```

**Atualizar:** a VPS **não atualiza sozinha**: depois que o GitHub gera a imagem nova (aba Actions › "Gerar imagem Docker" verde), rode os mesmos dois comandos (`pull` e `up -d`) ou, pelo painel da Hostinger, reimplante o projeto `solar-inspect`. **Voltar a uma versão:** `SOLAR_TAG=<commit> docker compose -f docker-compose.vps.yml up -d`.

O resto deste guia (HTTPS e Supabase) vale igual para os dois caminhos.

---

## Alternativa: compilar na própria VPS

## Com Traefik (VPS do Solar: `www.inspect.solardoespinhaco.com.br`)

**Situação atual:** já publicado na VPS como projeto `solar-inspect` (Hostinger KVM 2, Traefik com `websecure` e `letsencrypt`). A rota nova tem prioridade 1000 sobre a rota antiga do mesmo endereço, que continua no projeto `solar-platform-web` até ser removida.

1. **DNS** (onde o domínio é gerenciado): registro **A** `www.inspect` apontando para `189.24.22.248`. Confira com `nslookup www.inspect.solardoespinhaco.com.br`.
2. Copie `deploy/docker-compose.traefik.yml` para a VPS. Se o Traefik usar nomes diferentes de rede (`traefik`), entrypoint HTTPS (`websecure`), HTTP (`web`) ou resolvedor de certificado (`letsencrypt`), crie um `.env` ao lado dele (o próprio arquivo explica como descobrir os nomes).
3. Suba:
```bash
docker compose -f docker-compose.traefik.yml pull
docker compose -f docker-compose.traefik.yml up -d
docker compose -f docker-compose.traefik.yml ps          # solar-web deve ficar "healthy"
curl https://www.inspect.solardoespinhaco.com.br/saude   # deve responder ok (o certificado pode levar um minuto)
```
4. **Supabase:** liberar `https://www.inspect.solardoespinhaco.com.br` (segredo `ALLOWED_ORIGINS` das funções e Auth › Redirect URLs), como no passo 3 abaixo. Sem isso, o login não funciona no endereço novo.

---

## 1. Primeira vez

Pré-requisitos na VPS: Docker com o plugin compose e git.

```bash
git clone https://github.com/AlvesBhz/solar-platform.git
cd solar-platform
docker compose -f deploy/docker-compose.yml up -d --build
curl http://127.0.0.1:8080/saude      # deve responder ok
```

O container escuta só em `127.0.0.1:8080`. Se o container estático antigo do Inspect já usa essa porta, pare-o antes (`docker ps` e `docker stop <nome>`) ou troque a porta em `deploy/docker-compose.yml`.

## 2. HTTPS (proxy da VPS)

O certificado fica no proxy que já atende o domínio. Exemplos, com `inspect.seudominio.com.br` como domínio:

**Caddy** (certificado automático), no `Caddyfile`:
```
inspect.seudominio.com.br {
  reverse_proxy 127.0.0.1:8080
}
```

**Nginx do sistema** + Certbot, em `/etc/nginx/sites-available/solar`:
```
server {
  server_name inspect.seudominio.com.br;
  location / { proxy_pass http://127.0.0.1:8080; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; }
}
```
Depois: `sudo certbot --nginx -d inspect.seudominio.com.br`.

O app precisa de HTTPS: câmera, GPS e o modo offline não funcionam em HTTP.

## 3. Supabase: liberar o novo endereço (obrigatório para o login)

1. **Origens das funções** (login, criar usuário, redefinir senha, reservas do site): grave o segredo `ALLOWED_ORIGINS` com o endereço novo e o atual, separados por vírgula:
   `https://inspect.seudominio.com.br,https://alvesbhz.github.io`
   (Supabase › Edge Functions › Secrets, ou `ALLOWED_ORIGINS=... solar-inspect/tools/publicar-funcoes.sh`).
2. **Auth › URL Configuration**: inclua `https://inspect.seudominio.com.br/**` em Redirect URLs.
3. **Captcha** (Turnstile, quando for ligado): inclua o domínio novo no widget.

## 4. Atualizar

```bash
cd solar-platform
git pull
docker compose -f deploy/docker-compose.yml up -d --build
docker image prune -f
```

O celular de quem já usa o app pega a versão nova na próxima abertura (HTML e service worker vão com `no-cache`).

## Detalhes

- `Dockerfile` (raiz): faz o build do Inspect com Node 22, monta o site e o guia como no GitHub Pages (sem os arquivos internos `site/database`, `site/claude` e `.docx`) e entrega tudo pelo `nginx:1.27-alpine`.
- `deploy/nginx.conf`: rotas do app caem no `index.html`, `/assets/` com cache de 1 ano (o nome do arquivo muda a cada versão), arquivos ocultos bloqueados, gzip.
- `deploy/seguranca.inc`: cabeçalhos de segurança (sem moldura, nosniff, referrer, permissões de câmera e GPS só no próprio site). A CSP de cada página vem no próprio HTML.
