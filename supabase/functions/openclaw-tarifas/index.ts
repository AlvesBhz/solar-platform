// Servidor MCP (Streamable HTTP, sem sessão) usado pelo agente WhatsApp do OpenClaw.
// Só LÊ tarifas, mínimo de noites e disponibilidade, pelas mesmas funções públicas que o site
// usa (schema "SE": consultar_disponibilidade, consultar_precos, consultar_pacotes,
// consultar_regras_hospedes). Usa a chave pública (publishable): não lê tabelas nem grava nada.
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
    noite_a_noite: (l.ds_detalhe ?? []).map((n: any) => ({ data: n.dt_ref, dia: diaSemana(n.dt_ref), tarifa: n.nm_tarifa, valor: n.vl_noite })),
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
        serverInfo: { name: "solar-tarifas", version: "1.0.0" },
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
