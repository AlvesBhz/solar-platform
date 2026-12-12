// Manutenção da gestão (VST_MANUTENCAO, migracao_manutencao.sql): período com início e fim, separado da vistoria (data única).
// O banco cria, estende, encurta e libera sozinho o bloqueio das datas no site; o app só cadastra e lista.
import { MODO_DEMO, supabase } from './supabase';
import { hoje, mensagemErro } from './campo';
import { somar } from './precos';

const REAL = !MODO_DEMO && !!supabase;
const db = () => supabase!;
export type StatusManutencao = 'PLANEJADA' | 'EM_ANDAMENTO' | 'CONCLUIDA' | 'CANCELADA';
export type Manutencao = {
  id: string; unidadeId: string; unidade: string; titulo: string; descricao: string; inicio: string; fim: string | null; status: StatusManutencao;
  bloqueia: boolean; responsavelId: string | null; responsavel?: string; ocorrenciaId?: string; conferenciaId?: string; concluidaEm?: string; temBloqueio: boolean;
};
export type EntradaManutencao = { unidadeId: string; titulo: string; descricao: string; inicio: string; fim: string | null; bloqueia: boolean; responsavelId: string | null };
export type Conflito = { reserva: string; checkin: string; checkout: string; status: string };
export type Resultado = { ok: true; vistoriaId?: string } | { ok: false; erro: string; haReserva?: boolean };

export const ROTULO_STATUS: Record<StatusManutencao, string> = { PLANEJADA: 'Planejada', EM_ANDAMENTO: 'Em andamento', CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada' };
const ERROS: Record<string, string> = {
  perfil_sem_permissao: 'Você não pode cuidar de manutenção neste chalé.',
  titulo_invalido: 'Dê um título de 3 a 120 caracteres.',
  descricao_longa: 'A descrição aceita no máximo 1000 caracteres.',
  periodo_invalido: 'Confira o período: o fim vem depois do início e dura no máximo 366 dias.',
  data_passada: 'O início não pode ser mais de 30 dias atrás.',
  responsavel_invalido: 'Esse responsável não está ativo ou não atende este chalé.',
  ocorrencia_invalida: 'Esta ocorrência não existe.',
  manutencao_inexistente: 'Esta manutenção não existe mais.',
  manutencao_encerrada: 'Esta manutenção já foi concluída ou cancelada.',
  manutencao_nao_iniciada: 'Esta manutenção ainda não começou: cancele-a ou ajuste a data de início.',
};
const erro = (e: unknown) => { const m = String((e as { message?: string })?.message ?? e); const k = Object.keys(ERROS).find((c) => m.includes(c)); return k ? ERROS[k] : mensagemErro(e); };
const faltaFuncao = (e: { code?: string; message?: string }) => e.code === 'PGRST202' || /could not find the function/i.test(e.message ?? '');

/** Validação local, igual à do banco (o banco repete). */
export function validarManutencao(m: EntradaManutencao): string | null {
  const t = m.titulo.trim();
  if (t.length < 3 || t.length > 120) return ERROS.titulo_invalido;
  if (m.descricao.length > 1000) return ERROS.descricao_longa;
  if (!m.inicio) return 'Informe o início.';
  if (m.fim && (m.fim <= m.inicio || m.fim > somar(m.inicio, 366))) return ERROS.periodo_invalido;
  if (m.inicio < somar(hoje(), -30)) return ERROS.data_passada;
  return null;
}
/** Última noite fechada (o fim gravado é o dia seguinte). */
export const ultimaNoite = (fim: string | null) => (fim ? somar(fim, -1) : null);
export const ativa = (m: Pick<Manutencao, 'status'>) => m.status === 'PLANEJADA' || m.status === 'EM_ANDAMENTO';

// ── demonstração (memória da aba)
const demo: Manutencao[] = [];
let seq = 1;
const nomeDemo = (id: string) => (id === '2' ? 'Chalé B' : 'Casa do Mirante');

export async function listarManutencoes(de: string, ate: string, unidadeId?: string): Promise<Manutencao[] | null> {
  if (!REAL) return demo.filter((m) => (m.fim ?? '9999') > de && m.inicio <= ate && (!unidadeId || m.unidadeId === unidadeId));
  const { data, error } = await db().rpc('vst_manutencoes', { p_dt_ini: de, p_dt_fim: ate, p_id_unidade: unidadeId ? Number(unidadeId) : null });
  if (error) { if (faltaFuncao(error)) return null; throw error; }
  return (data ?? []).map((v: any): Manutencao => ({
    id: String(v.id_manutencao), unidadeId: String(v.id_unidade), unidade: v.nm_unidade, titulo: v.nm_titulo, descricao: v.ds_descricao ?? '', inicio: v.dt_ini, fim: v.dt_fim ?? null,
    status: v.tp_status, bloqueia: !!v.sg_bloqueia_venda, responsavelId: v.id_responsavel ?? null, responsavel: v.nm_responsavel ?? undefined,
    ocorrenciaId: v.id_ocorrencia ? String(v.id_ocorrencia) : undefined, conferenciaId: v.id_vistoria_conferencia ?? undefined, concluidaEm: v.dt_conclusao ?? undefined, temBloqueio: !!v.tem_bloqueio,
  }));
}

/** Reservas que já ocupam o período (avisa a gestão antes de fechar as datas). */
export async function conflitos(unidadeId: string, inicio: string, fim: string | null): Promise<Conflito[]> {
  if (!REAL) return [];
  const { data, error } = await db().rpc('vst_mnt_conflitos', { p_id_unidade: Number(unidadeId), p_dt_ini: inicio, p_dt_fim: fim ?? somar(inicio, 365) });
  if (error) return [];
  return (data ?? []).map((c: any) => ({ reserva: c.cd_reserva, checkin: c.dt_checkin, checkout: c.dt_checkout, status: c.tp_status }));
}

const args = (m: EntradaManutencao, confirmar: boolean) => ({
  p_nm_titulo: m.titulo.trim(), p_ds_descricao: m.descricao.trim() || null, p_dt_ini: m.inicio, p_dt_fim: m.fim, p_sg_bloqueia: m.bloqueia,
  p_id_responsavel: m.responsavelId, p_confirmar_conflito: confirmar,
});
async function chamar(nome: string, a: Record<string, unknown>): Promise<Resultado> {
  try {
    const { data, error } = await db().rpc(nome, a);
    if (error) return { ok: false, erro: erro(error), haReserva: String(error.message ?? '').includes('ha_reserva') };
    return { ok: true, vistoriaId: typeof data === 'string' ? data : undefined };
  } catch (e) { return { ok: false, erro: erro(e) }; }
}

export async function criarManutencao(m: EntradaManutencao, nomeUnidade: string, confirmar = false, ocorrenciaId?: string): Promise<Resultado> {
  const v = validarManutencao(m); if (v) return { ok: false, erro: v };
  if (!REAL) {
    demo.push({ id: String(seq++), unidadeId: m.unidadeId, unidade: nomeUnidade || nomeDemo(m.unidadeId), titulo: m.titulo.trim(), descricao: m.descricao.trim(), inicio: m.inicio, fim: m.fim,
      status: m.inicio <= hoje() ? 'EM_ANDAMENTO' : 'PLANEJADA', bloqueia: m.bloqueia, responsavelId: m.responsavelId, ocorrenciaId, temBloqueio: m.bloqueia });
    return { ok: true };
  }
  const r = await chamar('vst_criar_manutencao', { p_id_unidade: Number(m.unidadeId), ...args(m, confirmar), p_id_ocorrencia: ocorrenciaId ? Number(ocorrenciaId) : null });
  return r.ok ? { ok: true } : r;
}
export async function atualizarManutencao(id: string, m: EntradaManutencao, confirmar = false): Promise<Resultado> {
  const v = validarManutencao(m); if (v) return { ok: false, erro: v };
  if (!REAL) {
    const x = demo.find((d) => d.id === id); if (!x || !ativa(x)) return { ok: false, erro: ERROS.manutencao_encerrada };
    Object.assign(x, { titulo: m.titulo.trim(), descricao: m.descricao.trim(), inicio: m.inicio, fim: m.fim, bloqueia: m.bloqueia, responsavelId: m.responsavelId, temBloqueio: m.bloqueia });
    return { ok: true };
  }
  return chamar('vst_atualizar_manutencao', { p_id: Number(id), ...args(m, confirmar) });
}
export async function concluirManutencao(id: string, conferencia: boolean): Promise<Resultado> {
  if (!REAL) {
    const x = demo.find((d) => d.id === id); if (!x || !ativa(x)) return { ok: false, erro: ERROS.manutencao_encerrada };
    if (x.inicio > hoje()) return { ok: false, erro: ERROS.manutencao_nao_iniciada };
    Object.assign(x, { status: 'CONCLUIDA', concluidaEm: hoje(), fim: x.fim && x.fim < somar(hoje(), 1) ? x.fim : somar(hoje(), 1) });
    return { ok: true };
  }
  return chamar('vst_concluir_manutencao', { p_id: Number(id), p_pedir_conferencia: conferencia });
}
export async function cancelarManutencao(id: string): Promise<Resultado> {
  if (!REAL) {
    const x = demo.find((d) => d.id === id); if (!x || !ativa(x)) return { ok: false, erro: ERROS.manutencao_encerrada };
    x.status = 'CANCELADA'; x.temBloqueio = false; return { ok: true };
  }
  return chamar('vst_cancelar_manutencao', { p_id: Number(id) });
}
