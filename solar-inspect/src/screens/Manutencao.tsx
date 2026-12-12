import { Icon } from '@iconify/react';
import { useEffect, useRef, useState } from 'react';
import AvisoFixo from '../components/AvisoFixo';
import { Chips, Seletor } from '../components/Filtros';
import GestaoShell, { card } from '../components/GestaoShell';
import { btnPrimary, btnSecondary } from '../components/ScreenShell';
import { listarUsuarios, rotuloPerfil, type Usuario } from '../lib/admin';
import { hoje, type UnidadeCampo } from '../lib/campo';
import { unidadesGestao } from '../lib/gestao';
import { ativa, atualizarManutencao, cancelarManutencao, concluirManutencao, conflitos, criarManutencao, listarManutencoes, ROTULO_STATUS, ultimaNoite,
  type Conflito, type EntradaManutencao, type Manutencao } from '../lib/manutencao';
import { somar } from '../lib/precos';

const DIAS = 30;
const dia = (s: string) => new Date(s + 'T12:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
const COR: Record<Manutencao['status'], string> = { EM_ANDAMENTO: 'bg-error', PLANEJADA: 'bg-amber-400', CONCLUIDA: 'bg-line-2', CANCELADA: 'bg-line-2' };
const nova = (unidadeId = ''): EntradaManutencao => ({ unidadeId, titulo: '', descricao: '', inicio: hoje(), fim: null, bloqueia: true, responsavelId: null });
const periodo = (m: Manutencao) => (m.fim ? `${dia(m.inicio)} a ${dia(ultimaNoite(m.fim)!)}` : `desde ${dia(m.inicio)}, sem previsão de fim`);

/** T50 — Manutenção: período com início e fim (diferente da vistoria, que é um dia só). Fecha as datas no site sozinha. */
export function T50Manutencao() {
  const [d, setD] = useState<{ us: UnidadeCampo[]; equipe: Usuario[]; itens: Manutencao[] | null } | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [filtro, setFiltro] = useState('');
  const [form, setForm] = useState<null | { id?: string; m: EntradaManutencao }>(null);
  const [aviso, setAviso] = useState<{ t: string; erro?: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [reservas, setReservas] = useState<Conflito[] | null>(null);   // aguardando confirmação
  const [fechando, setFechando] = useState<string | null>(null);        // manutenção em conclusão
  const [conferir, setConferir] = useState(true);
  const formRef = useRef<HTMLDivElement>(null);

  async function carregar() {
    setFalhou(false);
    try {
      const [us, equipe] = await Promise.all([unidadesGestao(), listarUsuarios().catch(() => [] as Usuario[])]);
      const itens = await listarManutencoes(somar(hoje(), -DIAS), somar(hoje(), 365));
      setD({ us, equipe, itens });
    } catch { setFalhou(true); }
  }
  useEffect(() => { carregar(); }, []);
  useEffect(() => { if (form) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [form?.id, !!form]);

  const opUnidades = (d?.us ?? []).map((u) => ({ valor: u.id, label: u.nome }));
  const nomeU = (id: string) => d?.us.find((u) => u.id === id)?.nome ?? '';
  const equipeDe = (unidadeId: string) => {
    const u = d?.us.find((x) => x.id === unidadeId);
    return (d?.equipe ?? []).filter((x) => x.ativo && (x.perfil === 'ADMIN' || (u?.idPropriedade !== undefined && x.props.includes(u.idPropriedade))));
  };
  const lista = (d?.itens ?? []).filter((m) => !filtro || m.unidadeId === filtro);
  const emCurso = lista.filter(ativa).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const encerradas = lista.filter((m) => !ativa(m)).sort((a, b) => b.inicio.localeCompare(a.inicio)).slice(0, 10);

  async function salvar(confirmar: boolean) {
    if (!form) return;
    setOcupado(true);
    const r = form.id ? await atualizarManutencao(form.id, form.m, confirmar) : await criarManutencao(form.m, nomeU(form.m.unidadeId), confirmar);
    setOcupado(false);
    if (!r.ok) {
      if (r.haReserva) { setReservas(await conflitos(form.m.unidadeId, form.m.inicio, form.m.fim)); return; }
      return setAviso({ t: r.erro, erro: true });
    }
    setAviso({ t: form.id ? 'Manutenção atualizada.' : 'Manutenção cadastrada.' + (form.m.bloqueia ? ' As datas já estão fechadas no site.' : '') });
    setForm(null); setReservas(null); carregar();
  }
  async function agir(f: () => Promise<{ ok: boolean; erro?: string }>, ok: string) {
    setOcupado(true); const r = await f(); setOcupado(false);
    if (!r.ok) return setAviso({ t: r.erro ?? 'Não foi possível concluir.', erro: true });
    setAviso({ t: ok }); setFechando(null); carregar();
  }
  const abrir = (m: EntradaManutencao, id?: string) => { setReservas(null); setForm({ id, m }); };
  const f = form?.m;
  const set = (p: Partial<EntradaManutencao>) => { setReservas(null); setForm((x) => x && { ...x, m: { ...x.m, ...p } }); };

  return (
    <GestaoShell eyebrow="Gestão" titulo="Manutenção">
      {aviso && <AvisoFixo texto={aviso.t} erro={aviso.erro} onFechar={() => setAviso(null)} />}
      {falhou ? (
        <div role="alert" className={`${card} flex flex-col items-start gap-3 p-4 text-[0.8125rem] text-error`}>
          Não foi possível carregar as manutenções. Verifique a conexão.
          <button type="button" className={`${btnSecondary} w-auto`} onClick={carregar}>Tentar de novo</button>
        </div>
      ) : !d ? <div className={`${card} h-40 animate-pulse`} aria-busy="true" /> : d.itens === null ? (
        <div className={`${card} p-4 text-[0.8125rem]`}>O banco ainda não recebeu a migração da manutenção (<code>migracao_manutencao.sql</code>).</div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Seletor rotulo="Chalé" icone="solar:home-2-linear" valor={filtro} onChange={setFiltro} className="sm:max-w-xs sm:flex-1" opcoes={[{ valor: '', label: 'Todos os chalés' }, ...opUnidades]} />
            <button type="button" className={`${btnPrimary} sm:ml-auto sm:w-auto`} onClick={() => abrir(nova(filtro))}>
              <Icon icon="solar:add-circle-linear" width={18} aria-hidden="true" />Nova manutenção
            </button>
          </div>

          {form && f && (
            <div ref={formRef} className={`${card} flex scroll-mt-24 flex-col gap-3 p-4`} data-form="manutencao">
              <h2 className="ui-secao">{form.id ? 'Editar manutenção' : 'Nova manutenção'}</h2>
              <p className="ui-ajuda">Um período, com início e fim. Ao salvar, as noites ficam fechadas no site; ao concluir ou cancelar, voltam à venda.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="ui-rotulo">Chalé<Seletor rotulo="Chalé" valor={f.unidadeId} desabilitado={!!form.id} onChange={(v) => set({ unidadeId: v, responsavelId: null })} opcoes={opUnidades} /></div>
                <label className="ui-rotulo">Título<input className="ui-campo" maxLength={120} placeholder="Ex.: Trocar o telhado do quarto" value={f.titulo} onChange={(e) => set({ titulo: e.target.value })} /></label>
                <label className="ui-rotulo">Início<input type="date" className="ui-campo" value={f.inicio} onChange={(e) => set({ inicio: e.target.value })} /></label>
                <label className="ui-rotulo"><span>Último dia <span className="ui-ajuda">(opcional)</span></span>
                  <input type="date" className="ui-campo" min={f.inicio} value={f.fim ? ultimaNoite(f.fim)! : ''} onChange={(e) => set({ fim: e.target.value ? somar(e.target.value, 1) : null })} />
                  <span className="ui-ajuda">{f.fim ? 'Esse dia ainda fica fechado; o chalé volta a vender no dia seguinte.' : 'Sem data: fica fechado até você concluir.'}</span>
                </label>
                <div className="ui-rotulo">Responsável<Seletor rotulo="Responsável" valor={f.responsavelId ?? ''} onChange={(v) => set({ responsavelId: v || null })}
                  opcoes={[{ valor: '', label: 'Sem responsável' }, ...equipeDe(f.unidadeId).map((x) => ({ valor: x.id, label: `${x.nome} · ${rotuloPerfil(x.perfil)}` }))]} /></div>
                <Chips rotulo="Fechar as datas no site" valor={f.bloqueia ? 'sim' : 'nao'} onChange={(v) => set({ bloqueia: v === 'sim' })} opcoes={[{ valor: 'sim', label: 'Fechar' }, { valor: 'nao', label: 'Só registrar' }]} />
              </div>
              <label className="ui-rotulo">O que será feito <span className="ui-ajuda">(opcional)</span>
                <textarea className="ui-campo min-h-20" maxLength={1000} value={f.descricao} onChange={(e) => set({ descricao: e.target.value })} />
              </label>
              {reservas && (
                <div role="alert" className="flex flex-col gap-2 rounded-lg border border-error/40 bg-error/5 p-3 text-[0.8125rem]">
                  <p className="flex items-center gap-2 font-medium text-error"><Icon icon="solar:danger-triangle-linear" width={18} aria-hidden="true" />Há reserva nesse período</p>
                  <ul className="list-disc pl-5">{reservas.map((r) => <li key={r.reserva}>{r.reserva}: {dia(r.checkin)} a {dia(r.checkout)} ({r.status === 'PENDENTE' ? 'pré-reserva' : 'confirmada'})</li>)}</ul>
                  <p>A manutenção não cancela a reserva. Fechar as datas só impede novas vendas. Você decide o que fazer com o hóspede.</p>
                </div>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" className={`${btnSecondary} sm:w-auto`} onClick={() => { setForm(null); setReservas(null); }}>Cancelar</button>
                <button type="button" className={`${btnPrimary} sm:w-auto`} disabled={ocupado || !f.unidadeId || f.titulo.trim().length < 3 || !f.inicio} onClick={() => salvar(!!reservas)}>
                  {reservas ? 'Salvar mesmo assim' : 'Salvar'}
                </button>
              </div>
            </div>
          )}

          <section aria-label="Próximos 30 dias" className={`${card} flex flex-col gap-3 p-4`}>
            <h2 className="ui-secao">Próximos {DIAS} dias</h2>
            {(d.us.filter((u) => !filtro || u.id === filtro)).map((u) => (
              <div key={u.id} className="flex flex-col gap-1">
                <span className="text-[0.8125rem] font-medium">{u.nome}</span>
                <div className="flex h-5 overflow-hidden rounded bg-surface-2" role="img" aria-label={`Linha do tempo de ${u.nome}`}>
                  {Array.from({ length: DIAS }, (_, i) => {
                    const s = somar(hoje(), i);
                    const m = emCurso.find((x) => x.unidadeId === u.id && x.inicio <= s && (!x.fim || x.fim > s));
                    return <span key={s} data-dia={s} title={m ? `${dia(s)} · ${m.titulo}` : dia(s)} className={`h-full flex-1 border-r border-white/60 ${m ? COR[m.status] : ''}`} />;
                  })}
                </div>
              </div>
            ))}
            <p className="ui-ajuda flex items-center gap-3"><span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-error" />Em andamento</span><span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-amber-400" />Planejada</span></p>
          </section>

          <section className="flex flex-col gap-3">
            <h2 className="ui-secao">Em curso e planejadas</h2>
            {emCurso.length === 0 && <p className={`${card} p-4 text-[0.8125rem] text-ink-3`}>Nenhuma manutenção em curso.</p>}
            {emCurso.map((m) => (
              <article key={m.id} className={`${card} flex flex-col gap-2 p-4`} data-manutencao={m.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-[0.9375rem] font-medium">{m.titulo}</h3>
                    <p className="text-[0.8125rem] text-ink-3">{m.unidade} · {periodo(m)}</p>
                  </div>
                  <span className="rounded-full border border-line-1 px-2 py-0.5 text-[0.75rem]">{ROTULO_STATUS[m.status]}</span>
                </div>
                {m.descricao && <p className="text-[0.8125rem]">{m.descricao}</p>}
                <p className="ui-ajuda">{m.responsavel ? `Responsável: ${m.responsavel}` : 'Sem responsável'} · {m.temBloqueio ? 'Datas fechadas no site' : 'Só registro (site liberado)'}{m.ocorrenciaId ? ' · Veio de uma ocorrência' : ''}</p>
                {fechando === m.id ? (
                  <div className="flex flex-col gap-2 rounded-lg bg-surface-2 p-3 text-[0.8125rem]">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={conferir} onChange={(e) => setConferir(e.target.checked)} />Pedir vistoria de conferência hoje</label>
                    <p className="ui-ajuda">As datas voltam à venda a partir de amanhã.</p>
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      <button type="button" className={`${btnSecondary} sm:w-auto`} onClick={() => setFechando(null)}>Voltar</button>
                      <button type="button" className={`${btnPrimary} sm:w-auto`} disabled={ocupado} onClick={() => agir(() => concluirManutencao(m.id, conferir), 'Manutenção concluída.')}>Concluir</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={`${btnSecondary} w-auto`} onClick={() => abrir({ unidadeId: m.unidadeId, titulo: m.titulo, descricao: m.descricao, inicio: m.inicio, fim: m.fim, bloqueia: m.bloqueia, responsavelId: m.responsavelId }, m.id)}><Icon icon="solar:pen-linear" width={16} aria-hidden="true" />Editar</button>
                    {m.inicio <= hoje() && <button type="button" className={`${btnSecondary} w-auto`} onClick={() => { setConferir(true); setFechando(m.id); }}><Icon icon="solar:check-circle-linear" width={16} aria-hidden="true" />Concluir</button>}
                    <button type="button" className={`${btnSecondary} w-auto`} disabled={ocupado} onClick={() => agir(() => cancelarManutencao(m.id), 'Manutenção cancelada. As datas voltaram à venda.')}><Icon icon="solar:close-circle-linear" width={16} aria-hidden="true" />Cancelar</button>
                  </div>
                )}
              </article>
            ))}
          </section>

          {encerradas.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="ui-secao">Encerradas recentemente</h2>
              {encerradas.map((m) => (
                <p key={m.id} className={`${card} p-3 text-[0.8125rem]`}><span className="font-medium">{m.titulo}</span> · {m.unidade} · {periodo(m)} · {ROTULO_STATUS[m.status]}</p>
              ))}
            </section>
          )}
        </div>
      )}
    </GestaoShell>
  );
}
