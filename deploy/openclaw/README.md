# Atendimento WhatsApp com OpenClaw

Projeto Docker `solar-openclaw` no VPS da Hostinger.

- `openclaw.json`: configuração do gateway. Conversas isoladas por hóspede, WhatsApp aberto para DMs de qualquer pessoa no número de testes +55 31 98120-9792 (dmPolicy open), grupos desligados e ferramentas bloqueadas (sem shell, arquivos, web, automações ou envio para terceiros). A única ferramenta liberada é o servidor MCP `solar-tarifas` (função `openclaw-tarifas` no Supabase), que só lê tarifas, mínimo de noites e disponibilidade; `tools.gatewayPolicy` garante que o agente só chama essas três ferramentas (consultar_estadia, calendario_tarifas, propor_estadias).
- `workspace/AGENTS.md`: regras de atendimento e base de conhecimento da pousada.
- `workspace/SOUL.md`: tom de voz.
- `docker-compose.yml`: a cada start, o serviço `init` baixa esta pasta do GitHub e grava os arquivos no volume. Para mudar a base, edite os arquivos, faça push e reinicie o projeto no hPanel.

Segredos ficam só no environment do projeto no hPanel: `OPENCLAW_GATEWAY_TOKEN` (acesso ao painel) e `ANTHROPIC_API_KEY`.
