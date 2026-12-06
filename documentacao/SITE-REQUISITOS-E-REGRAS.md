# Site de reservas do Solar do Espinhaço — requisitos e regras

Atualizado em 06/12/2026. Descreve o que o site faz, as regras de negócio que valem no site, no banco e no Inspect, a segurança, a publicação e os testes. Os detalhes do banco estão em `site/database/README.md`; a publicação da VPS, em `deploy/README.md`.

## 1. Produtos e endereços

| Produto | Endereço | Onde roda |
|---|---|---|
| Site de reservas | `www.solardoespinhaco.com.br` | VPS (projeto Docker `solar-platform-web`, pasta `site/`) e GitHub Pages (`/solar-platform/site/`) |
| Inspect (gestão) | `www.inspect.solardoespinhaco.com.br` | VPS (projeto `solar-inspect`, imagem `ghcr.io/alvesbhz/solar-web`) |
| Guia do Hóspede | `www.ghospede.solardoespinhaco.com.br` | VPS (`solar-platform-web`, pasta `guia-do-hospede/`) |
| Banco e funções | Supabase `tnjpyjbqcjrowzjfnuln`, schema `"SE"` | Supabase |

O **Inspect é o lugar onde se cadastra tudo** (tarifas, ajustes por dia, pacotes, descontos, faixas de idade, bloqueios, calendários). O site só lê e vende.

## 2. Requisitos funcionais do site

1. **Idiomas:** português, inglês e espanhol (`js/i18n.js`, `js/i18n-reserva.js`). Nome da pousada, cidade e nomes de locais não são traduzidos.
2. **Consultar disponibilidade:** o hóspede escolhe check-in, check-out e hóspedes; o site mostra disponível/indisponível, o motivo, o valor noite a noite, o total e o sinal.
3. **Calendário:**
   - mostra o valor da noite em cada dia livre, dias ocupados riscados e dias de pacote sublinhados;
   - a última semana do mês é completada com os primeiros dias do mês seguinte, também com valor; com a entrada escolhida nos últimos 10 dias do mês, aparece mais uma semana do mês seguinte, para escolher a saída sem virar a página;
   - dia ocupado não vira check-in; a saída precisa cumprir o mínimo de noites e não atravessar dia ocupado.
4. **Pop-up de ofertas (botão Reservar):** quando há pacote cadastrado no período, abre antes do calendário. Até o dia 14 mostra o mês corrente; **a partir do dia 15, o mês seguinte**. Mostra os pacotes (entrada, noites, valor total e por noite) e as condições de sempre (semana, fim de semana, estadia mínima, crianças que não pagam). Tocar num pacote já seleciona as datas. Sem pacote, ou se o banco demorar mais de 0,7 s, abre direto o calendário.
5. **Reserva (`reserva.html`):** titular (nome, e-mail, telefone com +55, nascimento, CPF ou passaporte), aceite dos termos e envio. A página mostra o código da reserva, o **QR Code e o Pix copia e cola do sinal** e um botão para avisar a pousada pelo WhatsApp. Acompanhantes e documentos são pedidos depois do pagamento do sinal.
6. **Páginas legais:** Política de Privacidade e Termos de Uso (`politica-de-privacidade.html`, `termos-de-uso.html`), abertas em nova aba pelo rodapé. São minutas com trechos `[PREENCHER]` até a empresa ser aberta.
7. **Contato:** WhatsApp e telefone **(31) 98120-9792**; e-mail `reservas@solardoespinhaco.com.br`.

## 3. Regras de negócio

### 3.1 Estadia e preço (uma única conta: `calcular_estadia`, usada pelo site, pela pré-reserva e pelo Pix)

- A estadia são as **noites** de check-in até a véspera do check-out; a noite do dia de saída não é cobrada nem ocupada.
- **Preço da noite:** o ajuste do dia, se houver; senão a tarifa de maior prioridade que cobre a noite. Cada tarifa define quais dias da semana usam o segundo valor (padrão: sexta a domingo).
- **Hóspedes:** o valor da noite cobre os adultos inclusos (o casal). Capacidade: **2 adultos e 2 crianças** (todas as idades somadas). Criança paga um percentual do valor por pessoa da noite; as faixas de idade e os percentuais são definidos por pousada no Inspect (padrão: até 4 anos não paga, 5 a 8 anos 30%, 9 a 13 anos 100%).
- **Total:** soma das noites mais a taxa de limpeza (uma vez por estadia). **Máximo de 7 noites.**
- **Mínimo de noites:** vale o maior mínimo entre as noites da estadia (tarifa ou ajuste do dia).
- **Pacotes (Natal, Réveillon…):** estadia com o mesmo check-in e as mesmas noites de um pacote ativo paga o valor fechado do pacote. **O pacote é uma opção, não obrigação:** outras combinações que toquem o período (por exemplo, 3 noites no Réveillon) valem pela tarifa e pelos ajustes de cada dia, sem desconto de permanência.
- **Desconto por permanência** (cadastro do chalé): "a partir de N diárias, X% de desconto na última". Vale a maior regra alcançada. Não vale em pacote, nem quando a última noite tem valor fixado no ajuste do dia.
- **Desconto à vista** (Pix ou dinheiro, percentual por pousada, máximo 50%): incide sobre o total, vale no sinal e no saldo, não soma com o desconto por permanência (vale só o maior) e vale em qualquer estadia, inclusive pacote.
- **Motivos de indisponibilidade:** `datas_invalidas`, `data_passada`, `estadia_longa`, `capacidade`, `sem_tarifa`, `fechado`, `sem_chegada`, `sem_saida`, `min_noites`, `ocupado` (e `pendente_em_aberto` na reserva).

### 3.2 Reserva, sinal e pagamento

- Ao concluir o formulário, as datas ficam seguradas por **30 minutos** (pré-reserva `PENDENTE`).
- **Sinal: 50% do total** por Pix, com o desconto à vista já aplicado. O saldo (50%) é pago no check-in, em Pix, dinheiro ou cartão.
- A reserva só vira `CONFIRMADA` quando a equipe **confere o Pix no extrato do banco** e roda `confirmar_sinal` (exige valor pago maior ou igual ao sinal, código da transação com 6 ou mais caracteres e o nome de quem conferiu; um comprovante não pode ser reaproveitado). **Nunca confirmar só pelo comprovante enviado.**
- Sem o sinal em 30 minutos a pré-reserva vence sozinha e as datas voltam à venda. Pagamento feito depois do prazo só confirma se as datas continuarem livres.
- **Chave Pix:** `solardoespinhaco@gmail.com`, recebedor `SOLAR DO ESPINHACO`, cidade `LAPINHA SERRA` (`site/js/reserva.js`, BR Code estático com CRC16).

### 3.3 Preço sempre atual (06/12/2026)

- O cache de preços do calendário e do pop-up é de **15 segundos**: um preço alterado no Inspect aparece em até 15 s.
- O site envia à função `reservar` o **total que o hóspede viu**. Se a tarifa mudou, o servidor **recusa** (`409 preco_mudou`), **não segura as datas** e devolve o valor atual; a página recarrega o resumo e o hóspede confirma de novo. Assim nunca se honra um preço que não existe mais.

### 3.4 Calendários externos (Booking e Airbnb)

Integração por calendário compartilhado (iCal), com o Inspect como painel (`migracao_calendarios.sql`): lê o link de cada canal a cada 15 minutos (ou em "Sincronizar agora") e grava as datas como bloqueio; publica um calendário com as reservas e pré-reservas do site (sem dados de hóspede) e os fechamentos manuais. Falha de leitura nunca apaga bloqueios. O iCal tem atraso de minutos a horas: a venda dupla só some com um channel manager. O calendário do Booking traz datas e código da reserva, não nome nem valor.

## 4. Segurança

- **Banco:** RLS em todas as tabelas sem política para visitante. O visitante (anon) só executa `consultar_disponibilidade`, `consultar_precos`, `consultar_pacotes`, `consultar_regras_hospedes` e `cpf_valido`. As funções `prc_*` do Inspect exigem perfil ADMIN (`perfil_sem_permissao`). `criar_pre_reserva` e `confirmar_sinal` só o `service_role`.
- **Preço e Pix não são alteráveis por fora:** o preço é sempre calculado no servidor; tabelas de tarifa, reserva, pagamento e bloqueio não têm acesso direto. 27 simulações de ataque rodam em `site/database/testes_ataques.sql` (`testar-ataques.sh`).
- **Função `reservar`:** só aceita as origens de `ALLOWED_ORIGINS`; limite de 6 tentativas por hora por IP; campo isca contra robôs; Turnstile opcional (hoje desligado); **um IP e um hóspede só seguram uma pré-reserva sem sinal por vez**; fotos de documento conferidas pelo conteúdo, até 5 MB, em bucket privado.
- **Site:** CSP com `script-src 'self'` — **nada de `onclick=` nem `<script>` embutido** em código novo (use `data-acao` em `js/acoes.js`). Conteúdo vindo do banco é escapado antes de ir para o HTML.
- **Inspect:** login com limite por IP e por usuário. Pendências: MFA nos ADMIN, login previsível, proteção contra senhas vazadas no Supabase.
- **Repositório público:** proteja a `main` e ligue o 2FA no GitHub; quem publica na `main` altera o site (inclusive a chave Pix).

## 5. Publicação

1. **Código:** PR para a `main`. A publicação do GitHub Pages e a imagem Docker do Inspect rodam sozinhas.
2. **Site principal e Guia (VPS):** no hPanel, VPS › Gerenciador Docker › `solar-platform-web` › **Reiniciar** (baixa a `main` e publica; a cópia apaga os arquivos antigos e remove `database/` e arquivos de cópia).
3. **Inspect (VPS):** projeto `solar-inspect` › atualizar (baixa a imagem nova).
4. **Supabase:** migrações de `site/database/` na ordem de `testar-cadeia.sh`; função `reservar` publicada com `index.ts` e `handler.ts` (verify_jwt desligado). Banco e função precisam estar na mesma versão (a função usa `p_chave_ip`, `consultar_disponibilidade` para o `service_role`).
5. **Cache dos arquivos:** troque o `?v=` do script ou da folha alterada em `index.html`/`reserva.html`; o service worker do Guia muda de versão (`guia-hospede-vN`).

## 6. Testes

- Banco: `PGUSER=<superusuário> site/database/testar-cadeia.sh` (monta o banco de teste com todas as migrações, aplica cada uma duas vezes e roda 271 verificações de preço, pacote, desconto, anti-sequestro e permissão). Nunca roda em produção.
- Função `reservar`: `supabase/functions/reservar/teste.mjs` contra um PostgreSQL de teste (inclui a recusa de valor desatualizado).
- Ataques: `site/database/testar-ataques.sh`.

## 7. Pendências conhecidas

- Turnstile (captcha) desligado: datas podem ser seguradas por robôs, limitadas a uma pré-reserva por IP.
- HSTS ausente no nginx; senha do Wi-Fi pública no `guide.json`.
- Integração por API com o Booking exige channel manager; hoje é por iCal.
- Preencher os `[PREENCHER]` das páginas legais (nome completo, CNPJ do MEI, e-mail).
