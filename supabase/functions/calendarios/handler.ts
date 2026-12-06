// Função "calendarios": o elo entre o banco do Solar (Inspect e site) e o Booking/Airbnb por calendário compartilhado (iCal).
//   GET  ?t=<código>   publica o calendário de datas ocupadas de UM canal (sem dado de hóspede; o código é secreto e por canal)
//   POST {forcar?, id_calendario?}  lê os links dos canais (agendador a cada 15 min ou botão "Sincronizar agora" do Inspect, só ADMIN)
// Só usa Request/Response: roda no Supabase (Deno) e nos testes (Node).
import { lerIcal, montarIcal, type Evento, type Linha } from "./ical.ts";

export interface Banco {
  rpc(nome: string, args: Record<string, unknown>): Promise<{ data: any; error: { message: string; code?: string } | null }>;
}
export interface Ambiente {
  origensPermitidas: string[];                                               // origens do Inspect que podem chamar pelo navegador
  buscar: (url: string, init: RequestInit) => Promise<Response>;             // fetch (nos testes, um falso)
  ehAdmin: (autorizacao: string) => Promise<boolean>;                        // confere, com o login de quem chamou, se é ADMIN
  agora?: () => Date;
}

const MAX_BYTES = 2 * 1024 * 1024, MAX_REDIRECIONAMENTOS = 3, TEMPO_MS = 15_000;
// só https dos domínios do Booking e do Airbnb (a mesma regra do banco); impede usar a função para visitar outros endereços
export const LINK_PERMITIDO = /^https:\/\/([a-z0-9-]+\.)*(booking\.com|airbnb\.[a-z]{2,3}(\.[a-z]{2})?)(:443)?\/[^\s@]*$/i;

async function lerLimitado(res: Response): Promise<string> {
  const declarado = Number(res.headers.get("content-length") ?? 0);
  if (declarado > MAX_BYTES) throw new Error("Calendário grande demais");
  const leitor = res.body?.getReader();
  if (!leitor) return await res.text();
  const partes: Uint8Array[] = []; let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) { await leitor.cancel(); throw new Error("Calendário grande demais"); }
    partes.push(value);
  }
  const todo = new Uint8Array(total); let p = 0;
  for (const x of partes) { todo.set(x, p); p += x.length; }
  return new TextDecoder("utf-8").decode(todo);
}

/** Baixa o calendário de um canal, seguindo no máximo 3 redirecionamentos, todos dentro dos domínios permitidos. */
export async function baixar(url: string, buscar: Ambiente["buscar"]): Promise<string> {
  let atual = url;
  for (let salto = 0; salto <= MAX_REDIRECIONAMENTOS; salto++) {
    if (!LINK_PERMITIDO.test(atual)) throw new Error("Link fora do Booking/Airbnb");
    let res: Response;
    try {
      res = await buscar(atual, { redirect: "manual", signal: AbortSignal.timeout(TEMPO_MS), headers: { Accept: "text/calendar, text/plain, */*", "User-Agent": "SolarDoEspinhaco-Calendario/1.0" } });
    } catch (e) {
      throw new Error((e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError" ? "Tempo esgotado ao ler o link" : "Não foi possível acessar o link");
    }
    if (res.status >= 300 && res.status < 400) {
      const prox = res.headers.get("location");
      if (!prox) throw new Error("Redirecionamento sem destino");
      atual = new URL(prox, atual).toString();
      continue;
    }
    if (res.status !== 200) throw new Error(`O canal respondeu HTTP ${res.status}`);
    return await lerLimitado(res);
  }
  throw new Error("Redirecionamentos demais");
}

export function criarHandler(banco: Banco, amb: Ambiente) {
  const agora = () => (amb.agora ? amb.agora() : new Date());
  return async function handler(req: Request): Promise<Response> {
    const origem = req.headers.get("origin") ?? "";
    const permitida = origem !== "" && amb.origensPermitidas.includes(origem);
    const cors: Record<string, string> = {
      ...(permitida ? { "Access-Control-Allow-Origin": origem, Vary: "Origin" } : {}),
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type, authorization, apikey", "Access-Control-Max-Age": "86400",
    };
    const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    // ── publicar o calendário de um canal
    if (req.method === "GET") {
      const t = new URL(req.url).searchParams.get("t") ?? "";
      if (!/^[a-f0-9]{64}$/.test(t)) return json(404, { erro: "nao_encontrado" });
      const r = await banco.rpc("cal_exportar", { p_token: t });
      if (r.error) return r.error.message === "token_invalido" ? json(404, { erro: "nao_encontrado" }) : json(500, { erro: "interno" });
      const linhas: Linha[] = (r.data ?? []).map((x: any) => ({ cd_evento: String(x.cd_evento), dt_ini: String(x.dt_ini), dt_fim: String(x.dt_fim) }));
      return new Response(montarIcal(linhas, agora()), {
        status: 200, headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Disposition": 'inline; filename="solar.ics"' },
      });
    }

    // ── ler os calendários dos canais
    if (req.method !== "POST") return json(405, { erro: "metodo" });
    if (origem !== "" && !permitida) return json(403, { erro: "origem" });      // pelo navegador, só o Inspect; o agendador do banco não manda Origin
    let corpo: any = {};
    try { const txt = await req.text(); corpo = txt ? JSON.parse(txt) : {}; } catch { return json(400, { erro: "json" }); }
    const forcar = corpo?.forcar === true;
    const idBruto = Number(corpo?.id_calendario);
    const idCal = Number.isInteger(idBruto) && idBruto > 0 ? idBruto : null;
    if (forcar || idCal !== null) {
      const auth = req.headers.get("authorization") ?? "";
      if (!auth || !(await amb.ehAdmin(auth).catch(() => false))) return json(403, { erro: "sem_permissao", mensagem: "Só o administrador pode forçar a leitura." });
    }
    const lista = await banco.rpc("cal_listar_a_sincronizar", { p_forcar: forcar, p_id_calendario: idCal });
    if (lista.error) return json(500, { erro: "interno" });
    const saida: Array<Record<string, unknown>> = [];
    for (const c of (lista.data ?? []) as Array<{ id_calendario: number; tp_canal: string; url: string }>) {
      try {
        const eventos: Evento[] = lerIcal(await baixar(c.url, amb.buscar));
        const g = await banco.rpc("cal_gravar_eventos", { p_id_calendario: c.id_calendario, p_eventos: eventos, p_erro: null });
        if (g.error) throw new Error("Não foi possível gravar as datas");
        const x = Array.isArray(g.data) ? g.data[0] : g.data;
        saida.push({ id_calendario: c.id_calendario, canal: c.tp_canal, ok: true, eventos: eventos.length, inseridos: Number(x?.inseridos ?? 0), atualizados: Number(x?.atualizados ?? 0), removidos: Number(x?.removidos ?? 0) });
      } catch (e) {
        const msg = (e as Error).message.slice(0, 200);
        await banco.rpc("cal_gravar_eventos", { p_id_calendario: c.id_calendario, p_eventos: null, p_erro: msg });   // só registra: não apaga os bloqueios
        saida.push({ id_calendario: c.id_calendario, canal: c.tp_canal, ok: false, erro: msg });
      }
    }
    return json(200, { ok: true, calendarios: saida });
  };
}
