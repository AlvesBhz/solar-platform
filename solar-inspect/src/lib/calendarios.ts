// Canais (Booking e Airbnb) e datas fechadas (T48). Real: só pelas funções prc_* (ADMIN) e pela Edge Function "calendarios".
// Demonstração: dados de exemplo em memória. Ver site/database/migracao_calendarios.sql.
import { funcao, mensagem } from './admin';
import { hoje } from './campo';
import { REAL, somar, type Resultado } from './precos';
import { SUPABASE_URL, supabase } from './supabase';

export type Canal = 'BOOKING' | 'AIRBNB';
/** Canais liberados na tela. Por enquanto só o Booking; para liberar o Airbnb, tire o filtro (o banco e a função já aceitam os dois). */
const LIBERADOS: Canal[] = ['BOOKING'];
const TODOS: { id: Canal; nome: string; onde: string }[] = [
  { id: 'BOOKING', nome: 'Booking.com', onde: 'No Booking: Extranet › Tarifas e disponibilidade › Sincronizar calendários.' },
  { id: 'AIRBNB', nome: 'Airbnb', onde: 'No Airbnb: Anúncio › Disponibilidade › Sincronização de calendários.' },
];
export const CANAIS = TODOS.filter((c) => LIBERADOS.includes(c.id));
export type Calendario = { id: number; canal: Canal; url: string; ativo: boolean; ultima: string | null; tentativa: string | null; erro: string | null; eventos: number; token: string };
export type Motivo = 'MANUTENCAO' | 'USO_PROPRIO' | 'OUTRO';
export const MOTIVOS: { valor: Motivo; rotulo: string }[] = [{ valor: 'MANUTENCAO', rotulo: 'Manutenção' }, { valor: 'USO_PROPRIO', rotulo: 'Uso próprio' }, { valor: 'OUTRO', rotulo: 'Outro' }];
export type Bloqueio = { id: number; ini: string; fim: string; motivo: string; canal: Canal | null; obs: string | null; podeReabrir: boolean };

/** Link que o Booking/Airbnb lê para saber as datas ocupadas do site. */
export const linkExportacao = (token: string) => `${import.meta.env.VITE_FUNCOES_BASE ?? SUPABASE_URL + '/functions/v1'}/calendarios?t=${token}`;
/** Só aceita o link de calendário dos dois canais (o servidor confere de novo). */
export function linkValido(canal: Canal, url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return canal === 'BOOKING' ? /(^|\.)booking\.com$/.test(h) : /(^|\.)airbnb\.[a-z.]+$/.test(h);
  } catch { return false; }
}
export const disponivel = { calendarios: true };
const semFuncao = (m?: string) => /schema cache|could not find|does not exist/i.test(m ?? '');

const demo = { cal: {} as Record<number, Calendario[]>, blq: {} as Record<number, Bloqueio[]>, seq: 1 };
const espera = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), REAL ? 0 : 120));
const erro = (e: { message?: string } | null | undefined): Resultado => ({ ok: false, erro: mensagem(e?.message) });

export async function listarCalendarios(unidade: number): Promise<Calendario[]> {
  if (!REAL) return espera([...(demo.cal[unidade] ?? [])]);
  const { data, error } = await supabase!.rpc('prc_calendarios', { p_id_unidade: unidade });
  if (error) { if (semFuncao(error.message)) disponivel.calendarios = false; throw error; }
  disponivel.calendarios = true;
  return ((data ?? []) as any[]).map((r) => ({ id: Number(r.id_calendario), canal: r.tp_canal, url: r.ds_url_importacao, ativo: !!r.sg_ativo, ultima: r.dt_ultima_sincronizacao, tentativa: r.dt_ultima_tentativa, erro: r.ds_ultimo_erro, eventos: Number(r.qtde_eventos ?? 0), token: r.cd_token_exportacao }));
}
export async function salvarCalendario(unidade: number, canal: Canal, url: string, ativo = true): Promise<Resultado> {
  if (!linkValido(canal, url)) return { ok: false, erro: mensagem('link_invalido') };
  if (!REAL) {
    const l = (demo.cal[unidade] ??= []); const a = l.find((c) => c.canal === canal);
    if (a) Object.assign(a, { url: url.trim(), ativo, erro: null }); else l.push({ id: demo.seq++, canal, url: url.trim(), ativo, ultima: null, tentativa: null, erro: null, eventos: 0, token: 'demo' + canal.toLowerCase().padEnd(60, '0') });
    return espera({ ok: true });
  }
  const { error } = await supabase!.rpc('prc_salvar_calendario', { p_id_unidade: unidade, p_tp_canal: canal, p_url: url.trim(), p_sg_ativo: ativo });
  return error ? erro(error) : { ok: true };
}
export async function removerCalendario(unidade: number, id: number): Promise<Resultado> {
  if (!REAL) { demo.cal[unidade] = (demo.cal[unidade] ?? []).filter((c) => c.id !== id); demo.blq[unidade] = (demo.blq[unidade] ?? []).filter((b) => b.canal === null); return espera({ ok: true }); }
  const { error } = await supabase!.rpc('prc_remover_calendario', { p_id_calendario: id });
  return error ? erro(error) : { ok: true };
}
/** Lê agora o calendário do canal (o banco também lê sozinho a cada 15 minutos). */
export async function sincronizar(id: number): Promise<Resultado & { mensagem?: string }> {
  if (!REAL) {
    for (const l of Object.values(demo.cal)) { const c = l.find((x) => x.id === id); if (c) { c.ultima = new Date().toISOString(); c.tentativa = c.ultima; c.eventos = 2; c.erro = null; } }
    return espera({ ok: true, mensagem: 'Calendário lido (demonstração).' });
  }
  const r = await funcao('calendarios', { forcar: true, id_calendario: id });
  if (!r.ok) return r;
  const x = ((r.dados as { calendarios?: { ok: boolean; erro?: string; eventos?: number }[] })?.calendarios ?? [])[0];
  if (!x) return { ok: true, mensagem: 'Nada a ler: o canal está desativado.' };
  return x.ok ? { ok: true, mensagem: `Calendário lido: ${x.eventos ?? 0} período(s) ocupado(s).` } : { ok: false, erro: x.erro ?? 'Não foi possível ler o calendário.' };
}
export async function listarBloqueios(unidade: number, ini: string, fim: string): Promise<Bloqueio[]> {
  if (!REAL) return espera((demo.blq[unidade] ?? []).filter((b) => b.fim > ini && b.ini < fim).sort((a, b) => a.ini.localeCompare(b.ini)));
  const { data, error } = await supabase!.rpc('prc_bloqueios', { p_id_unidade: unidade, p_ini: ini, p_fim: fim });
  if (error) throw error;
  return ((data ?? []) as any[]).map((r) => ({ id: Number(r.id_bloqueio), ini: r.dt_ini, fim: r.dt_fim, motivo: r.tp_motivo, canal: r.tp_canal, obs: r.ds_observacao, podeReabrir: !!r.pode_reabrir }));
}
/** fim = dia seguinte à última noite fechada. */
export async function fecharDatas(unidade: number, ini: string, fim: string, motivo: Motivo, obs: string): Promise<Resultado> {
  if (!ini || !fim || fim <= ini) return { ok: false, erro: 'Informe a primeira e a última noite fechada.' };
  if (ini < hoje()) return { ok: false, erro: mensagem('data_passada') };
  if (!REAL) { (demo.blq[unidade] ??= []).push({ id: demo.seq++, ini, fim, motivo, canal: null, obs: obs.trim() || null, podeReabrir: true }); return espera({ ok: true }); }
  const { error } = await supabase!.rpc('prc_fechar_datas', { p_id_unidade: unidade, p_ini: ini, p_fim: fim, p_tp_motivo: motivo, p_obs: obs.trim() || null });
  return error ? erro(error) : { ok: true };
}
export async function reabrirDatas(unidade: number, id: number): Promise<Resultado> {
  if (!REAL) { demo.blq[unidade] = (demo.blq[unidade] ?? []).filter((b) => b.id !== id); return espera({ ok: true }); }
  const { error } = await supabase!.rpc('prc_reabrir_datas', { p_id_bloqueio: id });
  return error ? erro(error) : { ok: true };
}
export const janela = (hoje: string) => ({ ini: hoje, fim: somar(hoje, 366) });
