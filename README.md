# solar-platform

Projetos digitais do Solar do Espinhaço.

| Pasta | O que é |
|---|---|
| `site/` | Site da pousada (estático, publicado no GitHub Pages), em português, inglês e espanhol |
| `site/database/` | Proposta do banco de reservas (Supabase/PostgreSQL): schema, testes, DER (`der.html`) e instruções no `README.md` |
| `guia-do-hospede/` | Guia digital do hóspede |
| `design-system/` | Componentes e padrões visuais |
| `solar-inspect/` | App de vistorias |

## Requisitos e regras do site

- **`documentacao/SITE-REQUISITOS-E-REGRAS.md`:** o que o site faz, regras de preço, pacote, desconto, sinal e Pix, segurança, publicação (GitHub, VPS e Supabase) e testes. É o documento de referência; atualize-o junto com qualquer mudança de regra.

## Banco de reservas

- **Como funciona e como testar:** `site/database/README.md`
- **Diagrama (DER):** `site/database/der.html`. Ao clicar numa tabela, mostra cada campo com explicação, exemplo, ligações e regras.
- **Dicionário de dados para validação** (documento compartilhado com o proprietário): explica cada campo em linguagem simples e lista as decisões em aberto.
