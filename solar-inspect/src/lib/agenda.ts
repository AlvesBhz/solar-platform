// Agenda da gestão: vistorias avulsas (vst_criar_vistoria) e recorrências (VST_RECORRENCIA, migracao_agenda.sql).
// As recorrências geram as vistorias AGENDADAS dos próximos 30 dias no banco; o app só cadastra e lista.
import { MODO_DEMO, supabase } from './supabase';
import { hoje, mensagemErro } from './campo';
import { somar } from './precos';

const REAL = !MODO_DEMO && !!supabase;
const db = () => supabase!;
export type Resultado = { ok: true } | { ok: false; erro: string };
export type Repeticao = 'DIARIA' | 'SEMANAL' | 'INTERVALO' | 'MENSAL';
export type ItemAgenda = {
  id: string; unidadeId: string; unidade: string; tipoCodigo: string; tipo: string; data: string; status: 'agendada' | 'em_andamento' | 'concluida' | 'cancelada';
  responsavelId?: string; responsavel?: string; reserva?: string; instrucao?: string;
};
/** Item do checklist escolhido pela gestão, com a observação do que fazer nele (opcional). */
export type ItemEscolhido = { id: number; obs: string };
const paraBanco = (l?: ItemEscolhido[]) => (l?.length ? l.map((i) => ({ id_item: i.id, ds_observacao: i.obs.trim() || null })) : null);
export type Recorrencia = {
  id?: number; unidadeId: string; unidade?: string; tipoCodigo: string; tipo?: string; responsavelId: string | null; responsavel?: string;
  repeticao: Repeticao; intervalo: number; dias: number[]; diaMes: number | null; inicio: string; fim: string | null; ativa: boolean; instrucao: string; itens: ItemEscolhido[]; proxima?: string | null;
};

const ERROS: Record<string, string> = {
  perfil_sem_permissao: 'Você não pode agendar neste chalé.',
  sem_acesso: 'Você não tem acesso a este chalé.',
  responsavel_invalido: 'Esse responsável não está ativo, não atende este chalé ou não faz esse tipo de vistoria.',
  tipo_inexistente: 'Tipo de vistoria inexistente ou desativado.',
  recorrencia_invalida: 'Confira a repetição: dias da semana, intervalo (1 a 365), dia do mês (1 a 31) e datas.',
  recorrencia_inexistente: 'Esta recorrência não existe mais.',
  instrucao_longa: 'O que deve ser feito: no máximo 1000 caracteres.',
  vistoria_nao_agendada: 'Esta vistoria já começou ou foi encerrada.',
};
const erro = (e: unknown) => { const m = String((e as { message?: string })?.message ?? e); const k = Object.keys(ERROS).find((c) => m.includes(c)); return k ? ERROS[k] : mensagemErro(e); };
async function rpc(nome: string, args: Record<string, unknown>): Promise<Resultado> {
  try { const { error } = await db().rpc(nome, args); return error ? { ok: false, erro: erro(error) } : { ok: true }; }
  catch (e) { return { ok: false, erro: erro(e) }; }
}
const faltaFuncao = (e: { code?: string; message?: string }) => e.code === 'PGRST202' || /could not find the function/i.test(e.message ?? '');

// ── demonstração (memória da aba)
const demo: { itens: ItemAgenda[]; recs: Recorrencia[] } = { itens: [], recs: [] };

/** Vistorias com data entre `de` e `ate` (inclusive), das unidades que a pessoa alcança. */
export async function listarAgenda(de: string, ate: string, unidadeId?: string, comInstrucao = true): Promise<ItemAgenda[]> {
  if (!REAL) return demo.itens.filter((i) => i.data >= de && i.data <= ate && (!unidadeId || i.unidadeId === unidadeId));
  const { data, error } = await db().rpc('vst_agenda', { p_dt_ini: de, p_dt_fim: somar(ate, 1), p_id_unidade: unidadeId ? Number(unidadeId) : null });
  if (error) throw error;
  const ids = (data ?? []).filter((v: any) => v.tp_status === 'AGENDADA' || v.tp_status === 'EM_ANDAMENTO').map((v: any) => v.id_vistoria);
  const inst = comInstrucao ? await instrucoes(ids) : new Map<string, string>();
  return (data ?? []).map((v: any): ItemAgenda => ({ instrucao: inst.get(v.id_vistoria),
    id: v.id_vistoria, unidadeId: String(v.id_unidade), unidade: v.nm_unidade, tipoCodigo: v.cd_tipo_vistoria, tipo: v.nm_tipo_vistoria, data: v.dt_agendada,
    status: String(v.tp_status).toLowerCase() as ItemAgenda['status'], responsavelId: v.id_usuario ?? undefined, responsavel: v.nm_usuario ?? undefined, reserva: v.cd_reserva ?? undefined,
  }));
}

/** O que deve ser feito em cada vistoria (coluna da agenda recorrente; banco antigo: nada). */
export async function instrucoes(ids: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  if (!REAL || !ids.length) return m;
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db().from('VST_VISTORIA').select('ID_VISTORIA, DS_INSTRUCAO').in('ID_VISTORIA', ids.slice(i, i + 100)).not('DS_INSTRUCAO', 'is', null);
    if (error) return m;
    for (const r of data ?? []) m.set(r.ID_VISTORIA, r.DS_INSTRUCAO);
  }
  return m;
}

export type GrupoItens = { ambiente: string; itens: { id: number; nome: string; critico: boolean }[] };
/** Checklist cadastrado do tipo no chalé (Administração › Ambientes e itens), por ambiente. */
export async function itensDoTipo(unidadeId: string, idTipo: number): Promise<GrupoItens[]> {
  if (!REAL) return [{ ambiente: 'Banheiro', itens: [{ id: 1, nome: 'Chuveiro', critico: true }, { id: 2, nome: 'Torneira', critico: false }] }, { ambiente: 'Quarto', itens: [{ id: 3, nome: 'Ar-condicionado', critico: false }] }];
  const { data, error } = await db().rpc('vst_checklist', { p_id_unidade: Number(unidadeId), p_id_tipo_vistoria: idTipo });
  if (error) throw error;
  const g: GrupoItens[] = [];
  for (const l of (data ?? []) as any[]) {
    let a = g.find((x) => x.ambiente === l.nm_ambiente);
    if (!a) g.push((a = { ambiente: l.nm_ambiente, itens: [] }));
    a.itens.push({ id: Number(l.id_item), nome: l.nm_item, critico: !!l.sg_critico });
  }
  return g;
}

/** Vistoria avulsa (manual): chalé, tipo, dia e, se quiser, quem vai fazer. */
export async function agendar(a: { unidadeId: string; tipoCodigo: string; data: string; responsavelId: string | null; instrucao?: string; itens?: ItemEscolhido[] }, nomes: { unidade: string; tipo: string; responsavel?: string }): Promise<Resultado> {
  if (!a.unidadeId || !a.tipoCodigo || !a.data) return { ok: false, erro: 'Escolha o chalé, o tipo e o dia.' };
  if (!a.responsavelId) return { ok: false, erro: 'Escolha quem vai fazer a vistoria.' };
  if (a.data < hoje()) return { ok: false, erro: 'O dia não pode estar no passado.' };
  if (!REAL) {
    demo.itens.push({ id: crypto.randomUUID(), unidadeId: a.unidadeId, unidade: nomes.unidade, tipoCodigo: a.tipoCodigo, tipo: nomes.tipo, data: a.data, status: 'agendada',
      responsavelId: a.responsavelId ?? undefined, responsavel: nomes.responsavel, instrucao: a.instrucao?.trim() || undefined });
    return { ok: true };
  }
  if (a.instrucao?.trim()) return rpc('vst_agendar_vistoria', { p_id_unidade: Number(a.unidadeId), p_cd_tipo_vistoria: a.tipoCodigo, p_dt_agendada: a.data, p_id_usuario: a.responsavelId, p_ds_instrucao: a.instrucao.trim(), p_itens: paraBanco(a.itens) });
  return rpc('vst_criar_vistoria', { p_id_unidade: Number(a.unidadeId), p_cd_tipo_vistoria: a.tipoCodigo, p_dt_agendada: a.data, p_id_usuario: a.responsavelId });
}

/** Cancela uma vistoria ainda agendada (de recorrência: só aquele dia; a reposição não a recria). */
export async function cancelarAgendada(id: string): Promise<Resultado> {
  if (!REAL) { const i = demo.itens.find((x) => x.id === id); if (i) i.status = 'cancelada'; return { ok: true }; }
  return rpc('vst_atualizar_agenda', { p_id_vistoria: id, p_id_usuario: null, p_dt_agendada: null, p_cancelar: true });
}

/** Recorrências das unidades que a pessoa gere; `null` quando o banco ainda não tem a agenda recorrente. */
export async function listarRecorrencias(): Promise<Recorrencia[] | null> {
  if (!REAL) return demo.recs;
  const { data, error } = await db().rpc('vst_recorrencias');
  if (error) { if (faltaFuncao(error)) return null; throw error; }
  return (data ?? []).map((r: any): Recorrencia => ({
    id: Number(r.id_recorrencia), unidadeId: String(r.id_unidade), unidade: r.nm_unidade, tipoCodigo: r.cd_tipo_vistoria, tipo: r.nm_tipo_vistoria,
    responsavelId: r.id_usuario ?? null, responsavel: r.nm_usuario ?? undefined, repeticao: r.tp_repeticao, intervalo: Number(r.qtde_intervalo ?? 1),
    dias: (r.no_dias_semana ?? []).map(Number), diaMes: r.no_dia_mes ?? null, inicio: r.dt_inicio, fim: r.dt_fim ?? null, ativa: !!r.sg_ativa, instrucao: r.ds_instrucao ?? '', itens: (r.itens ?? []).map((i: any) => ({ id: Number(i.id_item), obs: i.ds_observacao ?? '' })), proxima: r.dt_proxima ?? null,
  }));
}

/** Repõe as vistorias das recorrências (o banco também faz isso todo dia). Uma vez por sessão basta. */
let reposta = false;
export async function reporAgenda(): Promise<void> {
  if (!REAL || reposta) return;
  reposta = true;
  await db().rpc('vst_gerar_agenda', { p_dias: 30 }).then(() => undefined, () => undefined);
}

export function validarRecorrencia(r: Recorrencia): string | null {
  if (!r.unidadeId || !r.tipoCodigo) return 'Escolha o chalé e o tipo de vistoria.';
  if (!r.responsavelId) return 'Escolha quem vai fazer a vistoria.';
  if (!r.inicio) return 'Informe a data de início.';
  if (r.fim && r.fim < r.inicio) return 'A data de fim precisa ser depois do início.';
  if (r.repeticao === 'SEMANAL' && !r.dias.length) return 'Marque pelo menos um dia da semana.';
  if (r.repeticao === 'INTERVALO' && !(r.intervalo >= 1 && r.intervalo <= 365)) return 'O intervalo vai de 1 a 365 dias.';
  if (r.repeticao === 'MENSAL' && !(r.diaMes && r.diaMes >= 1 && r.diaMes <= 31)) return 'O dia do mês vai de 1 a 31.';
  if (r.instrucao.trim().length < 3) return 'Escreva o que deve ser feito.';
  if (r.instrucao.length > 1000) return 'O que deve ser feito: no máximo 1000 caracteres.';
  return null;
}

export async function salvarRecorrencia(r: Recorrencia): Promise<Resultado> {
  const v = validarRecorrencia(r);
  if (v) return { ok: false, erro: v };
  if (!REAL) {
    const i = r.id ? demo.recs.findIndex((x) => x.id === r.id) : -1;
    const novo = { ...r, id: r.id ?? Date.now(), proxima: r.ativa ? r.inicio : null };
    if (i >= 0) demo.recs[i] = novo; else demo.recs.push(novo);
    return { ok: true };
  }
  return rpc('vst_salvar_recorrencia', {
    p_id_recorrencia: r.id ?? null, p_id_unidade: Number(r.unidadeId), p_cd_tipo_vistoria: r.tipoCodigo, p_id_usuario: r.responsavelId,
    p_tp_repeticao: r.repeticao, p_qtde_intervalo: r.repeticao === 'INTERVALO' ? r.intervalo : 1, p_no_dias_semana: r.repeticao === 'SEMANAL' ? [...new Set(r.dias)].sort() : null,
    p_no_dia_mes: r.repeticao === 'MENSAL' ? r.diaMes : null, p_dt_inicio: r.inicio, p_dt_fim: r.fim || null, p_sg_ativa: r.ativa, p_ds_instrucao: r.instrucao.trim() || null, p_itens: paraBanco(r.itens),
  });
}

const NOME_DIA: Record<number, string> = { 1: 'seg', 2: 'ter', 3: 'qua', 4: 'qui', 5: 'sex', 6: 'sáb', 7: 'dom' };
/** "Toda segunda e quinta", "A cada 15 dias", "Todo dia 10"… */
export function descreverRepeticao(r: Pick<Recorrencia, 'repeticao' | 'intervalo' | 'dias' | 'diaMes'>): string {
  if (r.repeticao === 'DIARIA') return 'Todo dia';
  if (r.repeticao === 'INTERVALO') return r.intervalo === 1 ? 'Todo dia' : `A cada ${r.intervalo} dias`;
  if (r.repeticao === 'MENSAL') return `Todo dia ${r.diaMes} do mês`;
  const d = [...r.dias].sort();
  if (d.length === 7) return 'Todo dia';
  const n = d.map((x) => NOME_DIA[x]);
  return 'Toda ' + (n.length > 1 ? `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}` : n[0]);
}
