// Servidor MCP (Streamable HTTP, sem sessão) usado pelo agente WhatsApp do OpenClaw.
// Só LÊ tarifas, mínimo de noites, disponibilidade e as políticas da casa, pelas mesmas funções públicas que o site
// usa (schema "SE": consultar_disponibilidade, consultar_precos, consultar_pacotes,
// consultar_regras_hospedes, consultar_dados_propriedade). Tarifas pela chave pública (publishable); políticas por leitura fixa de colunas de SIT_PROPRIEDADE/SIT_UNIDADE. Não grava nada.
// Por isso não exige JWT: devolve apenas o que o site já mostra a qualquer visitante.

const URL_BASE = Deno.env.get("SUPABASE_URL") ?? "https://tnjpyjbqcjrowzjfnuln.supabase.co";
const CHAVE = "sb_publishable_VJqLlw2XZu8v5GSAWWfOfw_qUYdyXDF";
const UNIDADE = "casa-do-mirante";
const FUSO = "America/Sao_Paulo";

async function rpc(nome: string, args: Record<string, unknown>) {
  const r = await fetch(`${URL_BASE}/rest/v1/rpc/${nome}`, {
    method: "POST",
    headers: { apikey: CHAVE, "Content-Type": "application/json", "Content-Profile": "SE", "Accept-Profile": "SE" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`banco respondeu ${r.status}`);
  return await r.json();
}

// Políticas da casa (horários, sinal, prazos, capacidade) ficam em SIT_PROPRIEDADE / SIT_UNIDADE, que a chave
// pública não lê. Leitura fixa e só destas colunas, com a service role que o Supabase injeta na função.
const CHAVE_SERVICO = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
async function tabela(nome: string, colunas: string, filtro = "") {
  if (!CHAVE_SERVICO) throw new Error("políticas indisponíveis");
  const r = await fetch(`${URL_BASE}/rest/v1/${nome}?select=${colunas}${filtro}`, {
    headers: { apikey: CHAVE_SERVICO, Authorization: `Bearer ${CHAVE_SERVICO}`, "Accept-Profile": "SE" },
  });
  if (!r.ok) throw new Error(`banco respondeu ${r.status}`);
  return await r.json() as any[];
}

const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date());
const DATA = /^\d{4}-\d{2}-\d{2}$/;
function data(v: unknown, campo: string): string {
  if (typeof v !== "string" || !DATA.test(v) || isNaN(Date.parse(v + "T00:00:00Z"))) throw new Error(`${campo} deve ser uma data AAAA-MM-DD`);
  return v;
}
function inteiro(v: unknown, campo: string, padrao: number, min: number, max: number): number {
  if (v === undefined || v === null || v === "") return padrao;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${campo} deve ser um inteiro entre ${min} e ${max}`);
  return n;
}
const dias = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const diaSemana = (d: string) => ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][new Date(d + "T12:00:00Z").getUTCDay()];

const MOTIVOS: Record<string, string> = {
  datas_invalidas: "Datas inválidas: o check-out precisa ser depois do check-in.",
  data_passada: "O check-in já passou.",
  estadia_longa: "Estadia mais longa que o máximo aceito online; encaminhar ao anfitrião.",
  unidade_inativa: "Chalé indisponível para venda.",
  capacidade: "Quantidade de hóspedes acima da capacidade do chalé.",
  sem_tarifa: "A venda ainda não foi aberta para alguma dessas noites; encaminhar ao anfitrião.",
  fechado: "O chalé está fechado em alguma dessas noites.",
  sem_chegada: "Não há check-in nessa data.",
  sem_saida: "Não há check-out nessa data.",
  min_noites: "A estadia tem menos noites que o mínimo exigido para essas datas.",
  pacote: "Essas datas usam noites de um pacote: a estadia precisa conter o pacote completo (ou ser exatamente ele) e não pode começar no meio dele. Ofereça o pacote ou datas que o contenham inteiro.",
  ocupado: "As datas já estão reservadas ou bloqueadas.",
};

const HOSPEDES = {
  adultos: { type: "integer", minimum: 1, maximum: 10, description: "Adultos (padrão 2)" },
  criancas_5_8: { type: "integer", minimum: 0, maximum: 10, description: "Crianças de 5 a 8 anos (padrão 0)" },
  criancas_9_13: { type: "integer", minimum: 0, maximum: 10, description: "Crianças de 9 a 13 anos (padrão 0)" },
  bebes_0_4: { type: "integer", minimum: 0, maximum: 10, description: "Bebês até 4 anos (padrão 0)" },
};

const FERRAMENTAS = [
  {
    name: "consultar_estadia",
    description:
      "Calcula o valor exato de uma estadia no chalé do Solar do Espinhaço e diz se as datas estão disponíveis, " +
      "aplicando tarifa do dia (semana, fim de semana, feriados), mínimo de noites, dias fechados e reservas. " +
      "Use sempre que o hóspede perguntar preço, valor, diária, disponibilidade ou mínimo de noites para datas específicas.",
    inputSchema: {
      type: "object",
      properties: {
        checkin: { type: "string", description: "Data de check-in, AAAA-MM-DD" },
        checkout: { type: "string", description: "Data de check-out, AAAA-MM-DD (dia da saída)" },
        ...HOSPEDES,
      },
      required: ["checkin", "checkout"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "calendario_tarifas",
    description:
      "Lista, noite a noite, o valor da diária, se a noite está livre e o mínimo de noites de uma estadia que passe por ela, " +
      "num intervalo de até 62 dias, além de pacotes especiais (ex.: Réveillon). Use quando o hóspede ainda não tem datas " +
      "fechadas (\"quanto custa em janeiro?\", \"qual o mínimo no Carnaval?\").",
    inputSchema: {
      type: "object",
      properties: {
        inicio: { type: "string", description: "Primeira noite, AAAA-MM-DD" },
        fim: { type: "string", description: "Dia seguinte à última noite, AAAA-MM-DD (até 62 dias depois do início)" },
        ...HOSPEDES,
      },
      required: ["inicio", "fim"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "propor_estadias",
    description:
      "Para pedidos vagos sobre um feriado ou data especial (\"pacote de Réveillon\", \"Carnaval\", \"feriado de Tiradentes\") sem datas exatas: " +
      "encontra sozinho o período especial dentro da janela (noites com o maior mínimo de noites), e devolve propostas prontas com valor total: " +
      "primeiro estadias de 4 noites, depois com o mínimo de noites, e o feriado completo até o domingo. Também verifica a capacidade para os hóspedes informados.",
    inputSchema: {
      type: "object",
      properties: {
        janela_inicio: { type: "string", description: "Início da busca, AAAA-MM-DD (uns 5 dias antes do feriado)" },
        janela_fim: { type: "string", description: "Fim da busca, AAAA-MM-DD (uns 5 dias depois do feriado; até 62 dias após o início)" },
        data_chave: { type: "string", description: "Opcional: uma noite que certamente faz parte do feriado (ex.: 2026-12-31 no Réveillon), AAAA-MM-DD" },
        ...HOSPEDES,
      },
      required: ["janela_inicio", "janela_fim"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "politicas_hospedagem",
    description:
      "Regras da casa cadastradas no banco do Solar do Espinhaço: horário de check-in e check-out, capacidade do chalé, " +
      "faixas de idade de bebês e crianças, máximo de noites por reserva online, percentual do sinal, tempo para pagar o sinal, " +
      "taxa de limpeza, regra de uma diária em dia de semana, descontos cadastrados (progressivo e à vista), prazo de arrependimento e regras de remarcação. Use quando perguntarem sobre horários, quantas pessoas cabem, " +
      "idade das crianças, sinal, cancelamento, desistência ou remarcação.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "dados_solar",
    description:
      "Dados cadastrados no banco do Solar do Espinhaço, os mesmos do site: nome, endereço, link do mapa, site, WhatsApp de atendimento, " +
      "e-mail, Instagram, telefone do anfitrião para emergência e a chave Pix para o sinal (chave, titular e cidade). " +
      "Use sempre que for citar qualquer um desses dados; nunca os escreva de memória.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

function hospedes(a: Record<string, unknown>) {
  return {
    p_adultos: inteiro(a.adultos, "adultos", 2, 1, 10),
    p_criancas: inteiro(a.criancas_5_8, "criancas_5_8", 0, 0, 10),
    p_criancas_maiores: inteiro(a.criancas_9_13, "criancas_9_13", 0, 0, 10),
    p_bebes: inteiro(a.bebes_0_4, "bebes_0_4", 0, 0, 10),
  };
}

async function consultarEstadia(a: Record<string, unknown>) {
  const checkin = data(a.checkin, "checkin"), checkout = data(a.checkout, "checkout");
  const h = hospedes(a);
  const [linhas, regras] = await Promise.all([
    rpc("consultar_disponibilidade", { p_checkin: checkin, p_checkout: checkout, ...h }),
    rpc("consultar_regras_hospedes", { p_cd_unidade: UNIDADE }).catch(() => []),
  ]);
  const l = (linhas as any[]).find((x) => x.cd_unidade === UNIDADE) ?? (linhas as any[])[0];
  if (!l) return { hoje: hoje(), erro: "Nenhuma unidade encontrada; encaminhar ao anfitrião." };
  return {
    hoje: hoje(),
    checkin, checkout, hospedes: h,
    disponivel: l.disponivel,
    motivo: l.motivo ? (MOTIVOS[l.motivo] ?? l.motivo) : null,
    noites: l.qtde_noites,
    minimo_noites: l.qtde_min_noites,
    valor_hospedagem: l.vl_hospedagem,
    taxa_limpeza: l.vl_taxa_limpeza,
    valor_total: l.vl_total,
    media_por_noite: l.vl_medio_noite,
    sinal_para_reservar: l.vl_sinal,
    noite_a_noite: (l.ds_detalhe ?? []).map((n: any) => ({ data: n.dt_ref, dia: diaSemana(n.dt_ref), tarifa: n.nm_tarifa, valor: n.vl_noite,
      ...(n.nm_pacote ? { pacote: n.nm_pacote } : {}),
      ...(Number(n.vl_acrescimo) > 0 ? { acrescimo_uma_diaria: n.vl_acrescimo, acrescimo_percentual: n.pc_acrescimo } : {}),
      ...(Number(n.vl_desconto) > 0 ? { desconto: n.vl_desconto, desconto_percentual: n.pc_desconto } : {}) })),
    ...resumoDescontos(l),
    regras_idade: (regras as any[])[0] ?? null,
    moeda: "BRL",
  };
}

async function calendarioTarifas(a: Record<string, unknown>) {
  const inicio = data(a.inicio, "inicio"), fim = data(a.fim, "fim");
  const n = dias(inicio, fim);
  if (n < 1 || n > 62) throw new Error("o intervalo deve ter de 1 a 62 noites");
  const h = hospedes(a);
  const [noites, pacotes] = await Promise.all([
    rpc("consultar_precos", { p_inicio: inicio, p_fim: fim, ...h, p_cd_unidade: UNIDADE }),
    rpc("consultar_pacotes", { p_inicio: inicio, p_fim: fim, p_cd_unidade: UNIDADE }).catch(() => []),
  ]);
  return {
    hoje: hoje(),
    hospedes: h,
    observacao: "Valor por noite para esses hóspedes, sem taxa de limpeza. Noite sem valor = venda não aberta ou fechada. " +
      "Para o total exato de uma estadia use consultar_estadia.",
    noites: (noites as any[]).map((x) => ({ data: x.dt_ref, dia: diaSemana(x.dt_ref), valor: x.vl_noite, livre: x.livre, minimo_noites: x.min_noites })),
    pacotes: (pacotes as any[]).map((p) => ({ nome: p.nm_pacote, checkin: p.dt_checkin, checkout: p.dt_checkout, noites: p.qtde_noites, valor_total: p.vl_total })),
    moeda: "BRL",
  };
}

// descontos cadastrados no banco, sempre lidos de consultar_disponibilidade (mesma conta do site e do Inspect):
// · progressivo (SIT_DESCONTO_PROGRESSIVO): % na última noite, se ela for de fim de semana, já abatido do valor_total;
// · à vista, Pix ou dinheiro (SIT_PROPRIEDADE.VL_PERCENTUAL_DESCONTO_AVISTA): % sobre o total, vale no sinal e no saldo;
//   não soma com o progressivo (vale o maior). Sem a migração aplicada, os campos vêm ausentes = sem desconto à vista.
function resumoDescontos(l: any) {
  const det = l?.ds_detalhe ?? [];
  const itens = det.filter((n: any) => Number(n.vl_desconto) > 0)
    .map((n: any) => ({ data: n.dt_ref, percentual: n.pc_desconto, valor: n.vl_desconto, regra: "desconto progressivo (aplicado na última noite)" }));
  const pacote = det.find((n: any) => n.nm_pacote)?.nm_pacote ?? null;
  const pcAvista = Number(l?.pc_avista ?? 0);
  const valeAvista = l?.tp_desconto === "AVISTA" && Number(l?.vl_desconto_avista) > 0;
  const a_vista = valeAvista
    ? { percentual: pcAvista, valor_total_pix_ou_dinheiro: l.vl_total_avista, economia: l.vl_desconto_avista,
        regra: "desconto à vista (Pix ou dinheiro) sobre o total, no sinal e no saldo; substitui o desconto progressivo, que não soma" }
    : null;
  if (l && l.disponivel === false) return { pacote, descontos: [], valor_total_descontos: 0, a_vista: null,
    nota: "Datas indisponíveis: sem cálculo de valor nem de desconto. Para os descontos cadastrados, veja politicas_hospedagem." };
  return {
    pacote,
    descontos: itens,
    valor_total_descontos: itens.reduce((t: number, i: any) => t + Number(i.valor), 0),
    a_vista,
    nota: [
      itens.length ? (valeAvista ? "Desconto progressivo já abatido do valor_total (pagamento no cartão)." : "Desconto progressivo já abatido do valor_total.") : "",
      valeAvista ? `Pagando em Pix ou dinheiro, vale o desconto à vista de ${pcAvista}%: total ${l.vl_total_avista} (sinal já calculado sobre esse total).`
        : pcAvista > 0 ? `Há desconto à vista de ${pcAvista}% cadastrado, mas nesta estadia o desconto progressivo é maior e é o que vale.`
        : "Não há desconto à vista (Pix ou dinheiro) cadastrado no momento.",
      !itens.length && !valeAvista ? "Nenhum desconto cadastrado se aplica a esta estadia." : "",
    ].filter(Boolean).join(" "),
  };
}

const hora = (t: string | null) => (t ? t.slice(0, 5).replace(/^0/, "").replace(":00", "h").replace(":", "h") : null);

async function politicasHospedagem() {
  const [props, unids, regras, progressivo] = await Promise.all([
    tabela("SIT_PROPRIEDADE", "HR_CHECKIN,HR_CHECKOUT,NO_IDADE_MAX_BEBE,NO_IDADE_MAX_CRIANCA_MENOR,NO_IDADE_MAX_CRIANCA," +
      "QTDE_MAX_NOITES,VL_PERCENTUAL_SINAL,QTDE_MINUTOS_PRE_RESERVA,QTDE_DIAS_LIMITE_REMARCACAO,QTDE_MESES_VALIDADE_CREDITO,QTDE_DIAS_ARREPENDIMENTO,VL_PERCENTUAL_DESCONTO_AVISTA", "&ID_PROPRIEDADE=eq.1"),
    tabela("SIT_UNIDADE", "ID_UNIDADE,NM_UNIDADE,QTDE_MAX_HOSPEDES,QTDE_MAX_ADULTOS,QTDE_MAX_CRIANCAS,VL_TAXA_LIMPEZA,SG_SEMANA_UMA_DIARIA,PC_ACRESCIMO_SEMANA,NO_DIAS_SEMANA", `&CD_UNIDADE=eq.${UNIDADE}`),
    rpc("consultar_regras_hospedes", { p_cd_unidade: UNIDADE }).catch(() => []),
    tabela("SIT_DESCONTO_PROGRESSIVO", "ID_UNIDADE,QTDE_NOITES,PC_DESCONTO", "&order=QTDE_NOITES").catch(() => []),
  ]);
  const p = props[0], u = unids[0];
  if (!p || !u) return { erro: "Políticas não encontradas; encaminhar ao anfitrião." };
  return {
    horarios: { checkin_a_partir_de: hora(p.HR_CHECKIN), checkout_ate: hora(p.HR_CHECKOUT),
      observacao: "Chegada antecipada ou saída tardia: sujeitas à disponibilidade, confirmar com o anfitrião." },
    capacidade: { chale: u.NM_UNIDADE, max_hospedes: u.QTDE_MAX_HOSPEDES, max_adultos: u.QTDE_MAX_ADULTOS, max_criancas: u.QTDE_MAX_CRIANCAS,
      observacao: "Acima disso, ou um adulto a mais, só com o anfitrião." },
    idades: { bebe_ate: p.NO_IDADE_MAX_BEBE, crianca_menor_ate: p.NO_IDADE_MAX_CRIANCA_MENOR, crianca_ate: p.NO_IDADE_MAX_CRIANCA,
      acima_disso: "conta como adulto", cobranca: (regras as any[])[0] ?? null },
    reserva: { max_noites_online: p.QTDE_MAX_NOITES, sinal_percentual: Number(p.VL_PERCENTUAL_SINAL),
      minutos_para_pagar_sinal: p.QTDE_MINUTOS_PRE_RESERVA, taxa_limpeza: Number(u.VL_TAXA_LIMPEZA),
      observacao: "O sinal garante as datas; o saldo e a forma de pagamento são combinados com o anfitrião. Estadia mais longa: anfitrião." },
    dias_de_semana: { dias: (u.NO_DIAS_SEMANA ?? []).map((d: number) => ["", "seg", "ter", "qua", "qui", "sex", "sáb", "dom"][d]),
      regra: u.SG_SEMANA_UMA_DIARIA
        ? `A política é de 2 diárias. Uma diária só nesses dias de semana, com acréscimo de ${Number(u.PC_ACRESCIMO_SEMANA)}% sobre a noite (não vale em pacote nem em noite de valor fixado). Duas ou mais noites de semana pelo valor normal.`
        : "Sem regra especial de uma diária em dia de semana." },
    descontos: {
      progressivo: progressivo.filter((d: any) => d.ID_UNIDADE === u.ID_UNIDADE).map((d: any) => ({ a_partir_de_noites: d.QTDE_NOITES, percentual_na_ultima_noite: Number(d.PC_DESCONTO) })),
      progressivo_regra: "Percentual só na última noite, e só se ela for de fim de semana; não vale em pacote nem em noite de valor fixado.",
      a_vista_percentual: Number(p.VL_PERCENTUAL_DESCONTO_AVISTA ?? 0),
      a_vista_regra: "Pix ou dinheiro, sobre o total. Não soma com o progressivo: vale o maior. O valor exato de cada estadia sai de consultar_estadia.",
    },
    desistencia: { dias_arrependimento: p.QTDE_DIAS_ARREPENDIMENTO,
      regra: `Desistência em até ${p.QTDE_DIAS_ARREPENDIMENTO} dias após a reserva, com reembolso integral (direito de arrependimento, CDC art. 49).` },
    remarcacao: { ate_dias_antes_do_checkin: p.QTDE_DIAS_LIMITE_REMARCACAO, credito_valido_meses: p.QTDE_MESES_VALIDADE_CREDITO,
      situacao: "proposta ainda não aprovada pelo Solar: não prometa; diga que remarcação e cancelamento fora do prazo de arrependimento são tratados pelo anfitrião." },
    moeda: "BRL",
  };
}

// Contato, endereço e chave Pix: SIT_PROPRIEDADE pela função pública consultar_dados_propriedade (a mesma do site).
const telefone = (n: string | null) => {
  const d = (n ?? "").replace(/\D/g, "");
  const m = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : (d ? `+${d}` : null);
};
async function dadosSolar() {
  const l = await rpc("consultar_dados_propriedade", {}) as any[];
  const x = l?.[0];
  if (!x) return { erro: "Dados não encontrados no banco; encaminhar ao anfitrião." };
  return {
    nome: x.nm_propriedade,
    endereco: x.ds_endereco, mapa: x.ds_link_mapa, site: x.ds_site,
    whatsapp_atendimento: telefone(x.nr_whatsapp),
    whatsapp_link: x.nr_whatsapp ? `https://wa.me/${String(x.nr_whatsapp).replace(/\D/g, "")}` : null,
    email: x.ds_email, instagram: x.ds_instagram ? `@${x.ds_instagram}` : null,
    telefone_anfitriao_emergencia: telefone(x.nr_telefone_anfitriao),
    pix: x.ds_chave_pix ? { chave: x.ds_chave_pix, titular: x.nm_titular_pix, cidade: x.nm_cidade_pix,
      uso: "Só para o sinal ou saldo de uma estadia já cotada; o valor sai de consultar_estadia. O anfitrião confere o comprovante e confirma a reserva." } : null,
  };
}

const MAX_NOITES = 7; // SIT_PROPRIEDADE.QTDE_MAX_NOITES
const NOITES_SUGERIDAS = 4; // premissa do Solar: em feriado, oferecer primeiro 4 noites
const somaDias = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

async function cotar(checkin: string, checkout: string, h: Record<string, number>) {
  const linhas = await rpc("consultar_disponibilidade", { p_checkin: checkin, p_checkout: checkout, ...h }) as any[];
  const l = linhas.find((x) => x.cd_unidade === UNIDADE) ?? linhas[0];
  return l;
}

async function proporEstadias(a: Record<string, unknown>) {
  const ini = data(a.janela_inicio, "janela_inicio"), fim = data(a.janela_fim, "janela_fim");
  const chave = a.data_chave ? data(a.data_chave, "data_chave") : null;
  const n = dias(ini, fim);
  if (n < 1 || n > 62) throw new Error("a janela deve ter de 1 a 62 noites");
  const pedido = hospedes(a);

  // capacidade: se os hóspedes pedidos não cabem, descobre o máximo de adultos aceito online
  let h = { ...pedido };
  let capacidade: any = { cabe: true };
  const teste = await rpc("consultar_precos", { p_inicio: ini, p_fim: fim, ...h, p_cd_unidade: UNIDADE }) as any[];
  let noites = teste;
  if (teste.length === 0) {
    let max = 0;
    for (let ad = h.p_adultos - 1; ad >= 1; ad--) {
      const r = await rpc("consultar_precos", { p_inicio: ini, p_fim: fim, ...h, p_adultos: ad, p_cd_unidade: UNIDADE }) as any[];
      if (r.length) { max = ad; noites = r; break; }
    }
    capacidade = {
      cabe: false,
      pedido_adultos: pedido.p_adultos,
      max_adultos_online: max || null,
      aviso: max
        ? `O chalé aceita online até ${max} adulto(s) com essas crianças. Os valores abaixo são para ${max} adulto(s), só como referência: hóspede extra é com o anfitrião, que confirma se é possível e o valor.`
        : "A combinação de hóspedes excede a capacidade do chalé; encaminhar ao anfitrião.",
    };
    if (max) h = { ...h, p_adultos: max };
  }
  const pacotes = (await rpc("consultar_pacotes", { p_inicio: ini, p_fim: fim, p_cd_unidade: UNIDADE }).catch(() => [])) as any[];
  const listaPacotes = pacotes.map((p) => ({ nome: p.nm_pacote, checkin: p.dt_checkin, checkout: p.dt_checkout, noites: p.qtde_noites, valor_total: p.vl_total }));
  const base = { hoje: hoje(), hospedes_pedidos: pedido, hospedes_cotados: h, capacidade, pacotes: listaPacotes, moeda: "BRL" };
  if (!noites.length) return { ...base, periodo_especial: null, propostas: [], observacao: "Sem tarifas para essa janela; encaminhar ao anfitrião." };

  // período especial: sequências de noites com o maior mínimo de noites da janela
  const comValor = noites.filter((x: any) => x.vl_noite !== null);
  const minimos = comValor.map((x: any) => x.min_noites as number);
  const maiorMin = Math.max(...minimos), menorMin = Math.min(...minimos);
  const blocos: string[][] = [];
  let atual: string[] = [];
  for (const x of noites as any[]) {
    if (x.vl_noite !== null && x.min_noites === maiorMin && maiorMin > menorMin) {
      if (atual.length && dias(atual[atual.length - 1], x.dt_ref) !== 1) { blocos.push(atual); atual = []; }
      atual.push(x.dt_ref);
    } else if (atual.length) { blocos.push(atual); atual = []; }
  }
  if (atual.length) blocos.push(atual);
  if (!blocos.length) {
    return { ...base, periodo_especial: null, propostas: [],
      noites: noites.map((x: any) => ({ data: x.dt_ref, dia: diaSemana(x.dt_ref), valor: x.vl_noite, livre: x.livre, minimo_noites: x.min_noites })),
      observacao: "Não há período com mínimo de noites diferenciado nessa janela; use as noites acima ou pergunte as datas." };
  }
  const bloco = (chave && blocos.find((b) => b.includes(chave))) || blocos.reduce((m, b) => (b.length > m.length ? b : m));
  const bIni = bloco[0], bSaida = somaDias(bloco[bloco.length - 1], 1); // dia de saída após a última noite especial
  const valorNoite = new Map((noites as any[]).map((x) => [x.dt_ref, x]));

  // candidatos, na ordem em que o agente deve oferecer (premissa do Solar):
  // 1º estadias de 4 noites (ou o mínimo, se for maior), 2º estadias com o mínimo de noites, 3º o feriado até o domingo
  const sugeridas = Math.max(NOITES_SUGERIDAS, maiorMin);
  const candidatos: { tipo: string; checkin: string; checkout: string }[] = [];
  const ja = (ci: string, co: string) => candidatos.some((c) => c.checkin === ci && c.checkout === co);
  const dentro = (len: number) => {
    const r: { checkin: string; checkout: string }[] = [];
    for (let d = bIni; dias(d, bSaida) >= len; d = somaDias(d, 1)) r.push({ checkin: d, checkout: somaDias(d, len) });
    if (!r.length) r.push({ checkin: bIni, checkout: somaDias(bIni, len) }); // período especial menor que a estadia: começa nele
    return r;
  };
  for (const c of dentro(sugeridas).slice(0, 3)) if (!ja(c.checkin, c.checkout)) candidatos.push({ tipo: `sugerida_${sugeridas}_noites`, ...c });
  if (maiorMin < sugeridas) for (const c of dentro(maiorMin).slice(0, 3)) if (!ja(c.checkin, c.checkout)) candidatos.push({ tipo: `minimo_${maiorMin}_noites`, ...c });
  let domingo = bSaida;
  while (new Date(domingo + "T12:00:00Z").getUTCDay() !== 0 && dias(bIni, domingo) > maiorMin) domingo = somaDias(domingo, -1);
  if (new Date(domingo + "T12:00:00Z").getUTCDay() !== 0) domingo = bSaida; // sem domingo no período: sai no fim dele
  let longaSaida = domingo;
  if (dias(bIni, longaSaida) > MAX_NOITES) longaSaida = somaDias(bIni, MAX_NOITES);
  if (!ja(bIni, longaSaida)) candidatos.push({ tipo: "feriado_completo_ate_domingo", checkin: bIni, checkout: longaSaida });

  const cotacoes = await Promise.all(candidatos.slice(0, 8).map((c) => cotar(c.checkin, c.checkout, h).catch(() => null)));
  const propostas = [];
  for (const [i, c] of candidatos.slice(0, 8).entries()) {
    const l = cotacoes[i];
    propostas.push({
      tipo: c.tipo, checkin: c.checkin, checkout: c.checkout,
      checkin_dia: diaSemana(c.checkin), checkout_dia: diaSemana(c.checkout),
      noites: dias(c.checkin, c.checkout),
      disponivel: l?.disponivel ?? false,
      motivo: l?.motivo ? (MOTIVOS[l.motivo] ?? l.motivo) : null,
      valor_total: l?.vl_total ?? null,
      ...(l?.disponivel ? (({ pacote, valor_total_descontos, a_vista }) => ({ pacote, valor_total_descontos, a_vista }))(resumoDescontos(l)) : {}),
      sinal_para_reservar: l?.vl_sinal ?? null,
    });
  }
  return {
    ...base,
    periodo_especial: {
      primeira_noite: bIni, ultima_noite: bloco[bloco.length - 1], dia_de_saida: bSaida,
      minimo_noites: maiorMin,
      noites: bloco.map((d) => ({ data: d, dia: diaSemana(d), valor: valorNoite.get(d)?.vl_noite, livre: valorNoite.get(d)?.livre })),
    },
    propostas,
    observacao: "Propostas na ordem de oferta: primeiro as de " + sugeridas + " noites, depois as com o mínimo de noites, por fim o feriado completo até o domingo. " +
      "Valores totais para hospedes_cotados.",
  };
}

const INSTRUCOES = "Tarifas oficiais do Solar do Espinhaço, lidas do mesmo banco do site. Nunca informe preço que não venha destas ferramentas.";

async function tratar(msg: any): Promise<any | null> {
  const id = msg?.id;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const erro = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return erro(-32600, "Invalid Request");
  if (id === undefined) return null; // notificação (ex.: notifications/initialized)
  switch (msg.method) {
    case "initialize":
      return ok({
        protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "solar-tarifas", version: "1.3.0" },
        instructions: INSTRUCOES,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: FERRAMENTAS });
    case "tools/call": {
      const nome = msg.params?.name, args = msg.params?.arguments ?? {};
      try {
        let r;
        if (nome === "consultar_estadia") r = await consultarEstadia(args);
        else if (nome === "calendario_tarifas") r = await calendarioTarifas(args);
        else if (nome === "propor_estadias") r = await proporEstadias(args);
        else if (nome === "politicas_hospedagem") r = await politicasHospedagem();
        else if (nome === "dados_solar") r = await dadosSolar();
        else return erro(-32602, `ferramenta desconhecida: ${nome}`);
        return ok({ content: [{ type: "text", text: JSON.stringify(r) }], structuredContent: r });
      } catch (e) {
        return ok({ content: [{ type: "text", text: `Erro: ${(e as Error).message}. Se persistir, encaminhe ao anfitrião.` }], isError: true });
      }
    }
    default:
      return erro(-32601, "Method not found");
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  let corpo: any;
  try { corpo = await req.json(); } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const lote = Array.isArray(corpo);
  const respostas = (await Promise.all((lote ? corpo : [corpo]).slice(0, 20).map(tratar))).filter((r) => r !== null);
  if (respostas.length === 0) return new Response(null, { status: 202 });
  return Response.json(lote ? respostas : respostas[0]);
});
