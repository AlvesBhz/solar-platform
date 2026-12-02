import { Icon } from '@iconify/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import AvisoFixo from '../components/AvisoFixo';
import { Chips, Dias, Seletor } from '../components/Filtros';
import GestaoShell, { card } from '../components/GestaoShell';
import { btnPrimary, btnSecondary } from '../components/ScreenShell';
import { listarTipos, listarUsuarios, rotuloPerfil, type Tipo, type Usuario } from '../lib/admin';
import { agendar, itensDoTipo, type GrupoItens, type ItemEscolhido, cancelarAgendada, descreverRepeticao, listarAgenda, listarRecorrencias, reporAgenda, salvarRecorrencia,
  type ItemAgenda, type Recorrencia, type Repeticao } from '../lib/agenda';
import { hoje, type UnidadeCampo } from '../lib/campo';
import { unidadesGestao } from '../lib/gestao';
import { somar } from '../lib/precos';

type Dados = { us: UnidadeCampo[]; tipos: Tipo[]; equipe: Usuario[]; recs: Recorrencia[] | null; itens: ItemAgenda[] };
const REPETICOES: { valor: Repeticao; label: string }[] = [
  { valor: 'SEMANAL', label: 'Dias da semana' }, { valor: 'INTERVALO', label: 'A cada N dias' }, { valor: 'MENSAL', label: 'Todo mês' }, { valor: 'DIARIA', label: 'Todo dia' },
];
const fimDeSemana = (s: string) => [0, 6].includes(new Date(s + 'T12:00').getDay());
const diaLongo = (s: string) => new Date(s + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
const novaRec = (unidadeId = ''): Recorrencia => ({ unidadeId, tipoCodigo: '', responsavelId: null, repeticao: 'SEMANAL', intervalo: 7, dias: [1], diaMes: 1, inicio: hoje(), fim: null, ativa: true, instrucao: '', itens: [] });

/** Quem pode receber a vistoria: ativo, atende o chalé e faz esse tipo (o banco confere de novo). */
function equipeDo(equipe: Usuario[], u: UnidadeCampo | undefined, t: Tipo | undefined, us: UnidadeCampo[]) {
  if (!u) return [];
  const daPousada = new Set(us.filter((x) => x.idPropriedade === u.idPropriedade).map((x) => Number(x.id)));
  return equipe.filter((x) => x.ativo && (x.perfil === 'ADMIN' || (u.idPropriedade !== undefined && x.props.includes(u.idPropriedade)
    && (!x.unidades.some((id) => daPousada.has(id)) || x.unidades.includes(Number(u.id)))))
    && (!t || x.perfil === 'GESTOR' || x.perfil === 'ADMIN' || t.perfis.includes(x.perfil)));
}

/** T45 — Agenda: vistorias avulsas (marcadas à mão) e recorrentes (manutenção preventiva, limpeza, rotina…). */
export function T45Agenda() {
  const [d, setD] = useState<Dados | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [filtro, setFiltro] = useState('');
  const [form, setForm] = useState<null | 'avulsa' | 'rec'>(null);
  const [aviso, setAviso] = useState<{ t: string; erro?: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [av, setAv] = useState({ unidadeId: '', tipoCodigo: '', data: hoje(), responsavelId: '', instrucao: '', itens: [] as ItemEscolhido[] });
  const [itensOk, setItensOk] = useState(true);
  const [rec, setRec] = useState<Recorrencia>(novaRec());
  const formRef = useRef<HTMLDivElement>(null);

  async function carregar() {
    setFalhou(false);
    try {
      const [us, tipos, equipe] = await Promise.all([unidadesGestao(), listarTipos(), listarUsuarios().catch(() => [] as Usuario[])]);
      await reporAgenda();
      const [recs, itens] = await Promise.all([listarRecorrencias(), listarAgenda(somar(hoje(), -30), somar(hoje(), 30))]);
      setD({ us, tipos: tipos.filter((t) => t.ativo), equipe, recs, itens });
    } catch { setFalhou(true); }
  }
  useEffect(() => { carregar(); }, []);
  useEffect(() => { if (form) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [form, rec.id]);

  const opUnidades = (d?.us ?? []).map((u) => ({ valor: u.id, label: u.nome }));
  const opTipos = (d?.tipos ?? []).map((t) => ({ valor: t.codigo, label: t.nome }));
  const opResp = (unidadeId: string, tipo: string) => [
    ...equipeDo(d?.equipe ?? [], d?.us.find((u) => u.id === unidadeId), d?.tipos.find((t) => t.codigo === tipo), d?.us ?? [])
      .map((x) => ({ valor: x.id, label: `${x.nome} · ${rotuloPerfil(x.perfil)}` }))];
  const visiveis = useMemo(() => (d?.itens ?? []).filter((i) => (!filtro || i.unidadeId === filtro) && (i.status === 'agendada' || i.status === 'em_andamento')), [d, filtro]);
  const atrasadas = visiveis.filter((i) => i.status === 'agendada' && i.data < hoje());
  const proximas = visiveis.filter((i) => i.data >= hoje());
  const porDia = proximas.reduce<Record<string, ItemAgenda[]>>((m, i) => ((m[i.data] ??= []).push(i), m), {});
  const recs = (d?.recs ?? []).filter((r) => !filtro || r.unidadeId === filtro);

  async function fazer(f: () => Promise<{ ok: boolean; erro?: string }>, ok: string, fechar = true) {
    setOcupado(true);
    const r = await f();
    setOcupado(false);
    if (!r.ok) return setAviso({ t: r.erro ?? 'Não foi possível salvar.', erro: true });
    setAviso({ t: ok });
    if (fechar) setForm(null);
    carregar();
  }
  const abrirAvulsa = () => { setAv({ unidadeId: filtro, tipoCodigo: '', data: hoje(), responsavelId: '', instrucao: '', itens: [] }); setItensOk(true); setForm('avulsa'); };
  const abrirRec = (r?: Recorrencia) => { setRec(r ? { ...r } : novaRec(filtro)); setItensOk(true); setForm('rec'); };
  const campoResp = ({ unidadeId, tipo, valor, onChange }: { unidadeId: string; tipo: string; valor: string; onChange: (v: string) => void }) => {
    const op = opResp(unidadeId, tipo), pronto = !!unidadeId && !!tipo;
    return (
      <div className="ui-rotulo"><span>Responsável <span className="ui-ajuda">(quem vai fazer)</span></span>
        <Seletor rotulo="Responsável" valor={valor} onChange={onChange} opcoes={op} desabilitado={!pronto || !op.length}
          placeholder={!pronto ? 'Escolha o chalé e o tipo antes' : op.length ? 'Escolha o funcionário' : 'Ninguém disponível'} />
        {pronto && !op.length && <span className="ui-ajuda !text-error">Nenhum funcionário ativo faz {nome(opTipos, tipo).toLowerCase()} neste chalé. Cadastre ou ajuste em Administração › Usuários.</span>}
      </div>
    );
  };
  const campoInstrucao = (valor: string, onChange: (v: string) => void) => (
    <label className="ui-rotulo">O que deve ser feito
      <textarea rows={3} maxLength={1000} className="ui-campo min-h-[5.5rem] py-2.5 leading-snug" value={valor} onChange={(e) => onChange(e.target.value)}
        placeholder="Ex.: limpar o filtro do ar-condicionado, testar o disjuntor do chuveiro e conferir vazamentos na pia." />
      <span className="ui-ajuda">O responsável vê este texto antes de começar a vistoria.{valor.length > 800 ? ` ${1000 - valor.length} caracteres restantes.` : ''}</span>
    </label>
  );
  const idTipo = (cd: string) => d?.tipos.find((t) => t.codigo === cd)?.id;
  const comInstrucao = d?.recs !== null;          // banco já com a agenda recorrente
  const nome = (l: { valor: string; label: string }[], v: string) => l.find((o) => o.valor === v)?.label ?? '';

  return (
    <GestaoShell eyebrow="Gestão" titulo="Agenda">
      {aviso && <AvisoFixo texto={aviso.t} erro={aviso.erro} onFechar={() => setAviso(null)} />}
      {falhou ? (
        <div role="alert" className={`${card} flex flex-col items-start gap-3 p-4 text-[0.8125rem] text-error`}>
          Não foi possível carregar a agenda. Verifique a conexão.
          <button type="button" className={`${btnSecondary} w-auto`} onClick={carregar}>Tentar de novo</button>
        </div>
      ) : !d ? <div className={`${card} h-40 animate-pulse`} aria-busy="true" /> : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Seletor rotulo="Chalé" icone="solar:home-2-linear" valor={filtro} onChange={setFiltro} className="sm:max-w-xs sm:flex-1"
              opcoes={[{ valor: '', label: 'Todos os chalés' }, ...opUnidades]} />
            <div className="grid grid-cols-2 gap-2 sm:ml-auto sm:flex">
              <button type="button" className={`${btnPrimary} sm:w-auto`} onClick={abrirAvulsa}><Icon icon="solar:add-circle-linear" width={18} aria-hidden="true" /><span className="sm:hidden">Agendar</span><span className="hidden sm:inline">Agendar vistoria</span></button>
              {d.recs && <button type="button" className={`${btnSecondary} sm:w-auto`} onClick={() => abrirRec()}><Icon icon="solar:refresh-linear" width={18} aria-hidden="true" /><span className="sm:hidden">Recorrência</span><span className="hidden sm:inline">Nova recorrência</span></button>}
            </div>
          </div>

          {form === 'avulsa' && (
            <div ref={formRef} className={`${card} flex scroll-mt-24 flex-col gap-3 p-4`} data-form="avulsa">
              <h2 className="ui-secao">Agendar vistoria</h2>
              <p className="ui-ajuda">Uma vistoria só, no dia escolhido. Ela aparece para a equipe em Minhas unidades.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="ui-rotulo">Chalé<Seletor rotulo="Chalé" valor={av.unidadeId} onChange={(v) => { setAv({ ...av, unidadeId: v, responsavelId: '', itens: [] }); setItensOk(true); }} opcoes={opUnidades} /></div>
                <div className="ui-rotulo">Tipo de vistoria<Seletor rotulo="Tipo de vistoria" valor={av.tipoCodigo} onChange={(v) => { setAv({ ...av, tipoCodigo: v, responsavelId: '', itens: [] }); setItensOk(true); }} opcoes={opTipos} /></div>
                {campoResp({ unidadeId: av.unidadeId, tipo: av.tipoCodigo, valor: av.responsavelId, onChange: (v) => setAv({ ...av, responsavelId: v }) })}
                <label className="ui-rotulo">Dia<input type="date" className="ui-campo" min={hoje()} value={av.data} onChange={(e) => setAv({ ...av, data: e.target.value })} /></label>
              </div>
              {comInstrucao && av.unidadeId && idTipo(av.tipoCodigo) && (
                <ItensChecklist key={`a${av.unidadeId}.${av.tipoCodigo}`} unidadeId={av.unidadeId} idTipo={idTipo(av.tipoCodigo)!} inicial={[]}
                  onChange={(itens, ok) => { setAv((x) => ({ ...x, itens })); setItensOk(ok); }} />
              )}
              {comInstrucao && campoInstrucao(av.instrucao, (v) => setAv({ ...av, instrucao: v }))}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" className={`${btnSecondary} sm:w-auto`} onClick={() => setForm(null)}>Cancelar</button>
                <button type="button" className={`${btnPrimary} sm:w-auto`} disabled={ocupado || !av.unidadeId || !av.tipoCodigo || !av.responsavelId || !av.data || (comInstrucao && (av.instrucao.trim().length < 3 || !itensOk))}
                  onClick={() => fazer(() => agendar({ ...av, responsavelId: av.responsavelId || null, instrucao: comInstrucao ? av.instrucao : undefined, itens: comInstrucao ? av.itens : undefined },
                    { unidade: nome(opUnidades, av.unidadeId), tipo: nome(opTipos, av.tipoCodigo), responsavel: av.responsavelId ? nome(opResp(av.unidadeId, av.tipoCodigo), av.responsavelId).split(' · ')[0] : undefined }),
                    `Vistoria agendada para ${diaLongo(av.data)}.`)}>Agendar</button>
              </div>
            </div>
          )}

          {form === 'rec' && (
            <div ref={formRef} className={`${card} flex scroll-mt-24 flex-col gap-3 p-4`} data-form="recorrencia">
              <h2 className="ui-secao">{rec.id ? 'Editar recorrência' : 'Nova recorrência'}</h2>
              <p className="ui-ajuda">As vistorias dos próximos 30 dias são criadas na hora e repostas todo dia. Ao mudar a regra, as futuras ainda não iniciadas são refeitas.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="ui-rotulo">Chalé<Seletor rotulo="Chalé" valor={rec.unidadeId} onChange={(v) => { setRec({ ...rec, unidadeId: v, responsavelId: null, itens: [] }); setItensOk(true); }} opcoes={opUnidades} /></div>
                <div className="ui-rotulo">Tipo de vistoria<Seletor rotulo="Tipo de vistoria" valor={rec.tipoCodigo} onChange={(v) => { setRec({ ...rec, tipoCodigo: v, responsavelId: null, itens: [] }); setItensOk(true); }} opcoes={opTipos} /></div>
                {campoResp({ unidadeId: rec.unidadeId, tipo: rec.tipoCodigo, valor: rec.responsavelId ?? '', onChange: (v) => setRec({ ...rec, responsavelId: v || null }) })}
              </div>
              {rec.unidadeId && idTipo(rec.tipoCodigo) && (
                <ItensChecklist key={`r${rec.id ?? 'n'}.${rec.unidadeId}.${rec.tipoCodigo}`} unidadeId={rec.unidadeId} idTipo={idTipo(rec.tipoCodigo)!}
                  inicial={rec.itens}
                  onChange={(itens, ok) => { setRec((x) => ({ ...x, itens })); setItensOk(ok); }} />
              )}
              {campoInstrucao(rec.instrucao, (v) => setRec({ ...rec, instrucao: v }))}
              <Chips rotulo="Repetição" valor={rec.repeticao} onChange={(v) => setRec({ ...rec, repeticao: v })} opcoes={REPETICOES} />
              {rec.repeticao === 'SEMANAL' && (
                <Dias rotulo="Dias da semana" marcados={rec.dias} onTrocar={(iso) => setRec({ ...rec, dias: rec.dias.includes(iso) ? rec.dias.filter((x) => x !== iso) : [...rec.dias, iso] })} />
              )}
              {rec.repeticao === 'INTERVALO' && (
                <label className="ui-rotulo max-w-[12rem]">A cada quantos dias
                  <input type="number" inputMode="numeric" min={1} max={365} className="ui-campo" value={rec.intervalo} onChange={(e) => setRec({ ...rec, intervalo: Number(e.target.value) })} />
                </label>
              )}
              {rec.repeticao === 'MENSAL' && (
                <label className="ui-rotulo max-w-[12rem]">Dia do mês
                  <input type="number" inputMode="numeric" min={1} max={31} className="ui-campo" value={rec.diaMes ?? ''} onChange={(e) => setRec({ ...rec, diaMes: Number(e.target.value) || null })} />
                  <span className="ui-ajuda">Nos meses mais curtos, cai no último dia.</span>
                </label>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="ui-rotulo">Data início<input type="date" className="ui-campo" value={rec.inicio} onChange={(e) => setRec({ ...rec, inicio: e.target.value })} /></label>
                <label className="ui-rotulo"><span>Data fim <span className="ui-ajuda">(opcional)</span></span><input type="date" className="ui-campo" min={rec.inicio} value={rec.fim ?? ''} onChange={(e) => setRec({ ...rec, fim: e.target.value || null })} /></label>
              </div>
              {rec.id && <label className="ui-marcar"><input type="checkbox" className="ui-caixa" checked={rec.ativa} onChange={(e) => setRec({ ...rec, ativa: e.target.checked })} /> Ativa (desmarque para pausar)</label>}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" className={`${btnSecondary} sm:w-auto`} onClick={() => setForm(null)}>Cancelar</button>
                <button type="button" className={`${btnPrimary} sm:w-auto`} disabled={ocupado || !rec.responsavelId || rec.instrucao.trim().length < 3 || !itensOk} onClick={() => fazer(() => salvarRecorrencia(rec), rec.id ? 'Recorrência salva; agenda refeita.' : 'Recorrência criada; vistorias dos próximos 30 dias agendadas.')}>Salvar</button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <section className="flex flex-col gap-3" aria-label="Próximas vistorias">
              {atrasadas.length > 0 && (
                <>
                  <h2 className="ui-secao text-error">Atrasadas</h2>
                  <ul className={`${card} divide-y divide-line-1`}>{atrasadas.map((i) => <Linha key={i.id} i={i} atrasada ocupado={ocupado} onCancelar={() => fazer(() => cancelarAgendada(i.id), 'Vistoria cancelada.', false)} />)}</ul>
                </>
              )}
              <h2 className="ui-secao">Próximos 30 dias</h2>
              {!proximas.length ? <p className={`${card} p-4 text-[0.8125rem] text-fg-3`}>Nenhuma vistoria agendada. Use “Agendar vistoria” ou crie uma recorrência.</p> : (
                <div className={`${card} overflow-hidden`}>
                  {Object.entries(porDia).map(([dia, l]) => (
                    <div key={dia} className="border-t border-line-1 first:border-t-0">
                      <h3 className="flex items-center justify-between gap-2 bg-cream px-4 py-2 text-[0.75rem] font-medium text-fg-2">
                        <span className="first-letter:uppercase">{dia === hoje() ? `Hoje · ${diaLongo(dia)}` : diaLongo(dia)}</span>
                        {fimDeSemana(dia) && <span className="inline-flex items-center gap-1 text-warning"><Icon icon="solar:danger-triangle-linear" width={14} aria-hidden="true" />Fim de semana</span>}
                      </h3>
                      <ul className="divide-y divide-line-1">{l.map((i) => <Linha key={i.id} i={i} ocupado={ocupado} onCancelar={() => fazer(() => cancelarAgendada(i.id), 'Vistoria cancelada.', false)} />)}</ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="flex flex-col gap-3" aria-label="Recorrências">
              <h2 className="ui-secao">Recorrências</h2>
              {d.recs === null ? (
                <p className={`${card} p-4 text-[0.8125rem] text-fg-3`}>As recorrências (manutenção preventiva, limpeza, rotina) ficam disponíveis assim que o banco for atualizado.</p>
              ) : !recs.length ? (
                <p className={`${card} p-4 text-[0.8125rem] text-fg-3`}>Nenhuma recorrência. Ex.: manutenção do ar-condicionado todo dia 10, limpeza toda segunda e quinta.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {recs.map((r) => (
                    <li key={r.id} className={`${card} flex items-start gap-3 p-4 ${r.ativa ? '' : 'opacity-60'}`} data-recorrencia={r.id}>
                      <Icon icon="solar:refresh-linear" width={20} className="mt-0.5 shrink-0 text-fg-2" aria-hidden="true" />
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <p className="text-[0.875rem] font-medium text-fg-1">{r.tipo} · {r.unidade}</p>
                        <p className="text-[0.8125rem] text-fg-2">{descreverRepeticao(r)}{r.fim ? ` até ${diaLongo(r.fim)}` : ''} · {r.itens.length ? `${r.itens.length} ${r.itens.length === 1 ? 'item escolhido' : 'itens escolhidos'}${r.itens.some((i) => i.obs) ? ' com observação' : ''}` : 'checklist completo'}</p>
                        <p className="text-[0.75rem] text-fg-3 [overflow-wrap:anywhere]">
                          {r.ativa ? (r.proxima ? `Próxima: ${diaLongo(r.proxima)}` : 'Sem próxima data') : 'Pausada'} · {r.responsavel ?? <span className="text-warning">Sem responsável</span>}
                        </p>
                        {r.instrucao && <p className="mt-1 whitespace-pre-line rounded-md bg-cream px-3 py-2 text-[0.8125rem] text-fg-1 [overflow-wrap:anywhere]">{r.instrucao}</p>}
                      </div>
                      <button type="button" className="-m-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-fg-2 hover:bg-cream" aria-label={`Editar recorrência ${r.tipo} · ${r.unidade}`} title="Editar" onClick={() => abrirRec(r)}>
                        <Icon icon="solar:pen-linear" width={18} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </GestaoShell>
  );
}

function Linha({ i, atrasada, ocupado, onCancelar }: { i: ItemAgenda; atrasada?: boolean; ocupado: boolean; onCancelar: () => void }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3" data-vistoria={i.id}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-[0.8125rem] font-medium text-fg-1">{i.tipo} · {i.unidade}</p>
        <p className="text-[0.75rem] text-fg-3 [overflow-wrap:anywhere]">
          {atrasada ? <span className="font-medium text-error">{diaLongo(i.data)} · </span> : null}
          {i.status === 'em_andamento' ? 'Em andamento · ' : ''}{i.responsavel ?? <span className="text-warning">Sem responsável</span>}{i.reserva ? ` · reserva ${i.reserva}` : ''}
        </p>
        {i.instrucao && <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-[0.75rem] text-fg-2 [overflow-wrap:anywhere]" title={i.instrucao}>{i.instrucao}</p>}
      </div>
      {i.status === 'agendada' && (
        <button type="button" disabled={ocupado} className="-m-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-fg-3 hover:bg-cream hover:text-error disabled:opacity-40"
          aria-label={`Cancelar ${i.tipo} · ${i.unidade} em ${diaLongo(i.data)}`} title="Cancelar esta vistoria"
          onClick={() => { if (confirm(`Cancelar a vistoria de ${i.tipo.toLowerCase()} em ${i.unidade} (${diaLongo(i.data)})?`)) onCancelar(); }}>
          <Icon icon="solar:close-circle-linear" width={20} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

/** Itens cadastrados para o tipo no chalé: a gestão marca o que deve ser conferido e, se quiser, deixa uma observação por item.
 *  Todos marcados e sem observação = checklist completo (envia lista vazia; um item cadastrado depois também entra). */
function ItensChecklist({ unidadeId, idTipo, inicial, onChange }: { unidadeId: string; idTipo: number; inicial: ItemEscolhido[]; onChange: (itens: ItemEscolhido[], ok: boolean) => void }) {
  const [grupos, setGrupos] = useState<GrupoItens[] | null>(null);
  const [falha, setFalha] = useState(false);
  const [sel, setSel] = useState<Set<number> | null>(null);
  const [obs, setObs] = useState<Map<number, string>>(() => new Map(inicial.filter((i) => i.obs).map((i) => [i.id, i.obs])));
  const [abertas, setAbertas] = useState<Set<number>>(() => new Set(inicial.filter((i) => i.obs).map((i) => i.id)));
  useEffect(() => {
    itensDoTipo(unidadeId, idTipo).then((g) => {
      const todos = g.flatMap((x) => x.itens.map((i) => i.id));
      const ini = inicial.map((i) => i.id).filter((i) => todos.includes(i));
      setGrupos(g); setSel(new Set(ini.length ? ini : todos));
    }).catch(() => setFalha(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const todos = (grupos ?? []).flatMap((x) => x.itens.map((i) => i.id));
  const avisar = (s: Set<number>, o: Map<number, string>) => {
    const comObs = [...s].some((id) => (o.get(id) ?? '').trim());
    const lista = s.size === todos.length && !comObs ? [] : [...s].sort((a, b) => a - b).map((id) => ({ id, obs: o.get(id) ?? '' }));
    onChange(lista, s.size > 0 && [...o.values()].every((t) => t.length <= 300));
  };
  const trocar = (novo: Set<number>) => { setSel(novo); avisar(novo, obs); };
  const escrever = (id: number, t: string) => { const n = new Map(obs); n.set(id, t); setObs(n); avisar(sel!, n); };
  if (falha) return <p role="alert" className="ui-ajuda !text-error">Não foi possível carregar os itens do checklist.</p>;
  if (!grupos || !sel) return <div className="h-24 animate-pulse rounded-md bg-cream" aria-busy="true" />;
  if (!todos.length) return <p className="ui-ajuda !text-error" data-itens>Este tipo não tem itens cadastrados neste chalé. Cadastre em Administração › Ambientes e itens.</p>;
  return (
    <fieldset className="flex flex-col gap-2" data-itens>
      <legend className="ui-rotulo mb-1 w-full">
        <span className="flex items-baseline justify-between gap-3">Itens a conferir
          <span className="ui-ajuda">{sel.size === todos.length ? `Todos (${todos.length})` : `${sel.size} de ${todos.length}`}</span>
        </span>
      </legend>
      <label className="ui-marcar border-b border-line-1 pb-2 font-medium">
        <input type="checkbox" className="ui-caixa" checked={sel.size === todos.length} onChange={(e) => trocar(new Set(e.target.checked ? todos : []))} /> Todos os itens
      </label>
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {grupos.map((g) => (
          <div key={g.ambiente} className="flex flex-col">
            <span className="ui-secao pb-1 pt-1">{g.ambiente}</span>
            {g.itens.map((i) => {
              const marcado = sel.has(i.id), aberta = marcado && abertas.has(i.id), texto = obs.get(i.id) ?? '';
              return (
                <div key={i.id} className="flex flex-col">
                  <div className="flex items-center gap-1">
                    <label className="ui-marcar min-w-0 flex-1">
                      <input type="checkbox" className="ui-caixa" checked={marcado}
                        onChange={() => { const n = new Set(sel); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); trocar(n); }} />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{i.nome}{i.critico && <span className="ml-1.5 text-[0.75rem] text-error">crítico</span>}</span>
                    </label>
                    {marcado && (
                      <button type="button" className={`flex h-11 shrink-0 items-center gap-1 rounded-md px-2 text-[0.75rem] ${texto.trim() ? 'text-pine' : 'text-fg-3'} hover:bg-cream`}
                        aria-expanded={aberta} aria-label={`Observação do item ${i.nome}`} title="Observação para este item"
                        onClick={() => { const n = new Set(abertas); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); setAbertas(n); }}>
                        <Icon icon="solar:pen-linear" width={16} aria-hidden="true" />{texto.trim() ? 'Observação' : 'Obs.'}
                      </button>
                    )}
                  </div>
                  {aberta && (
                    <input className="ui-campo mb-1 ml-7 w-auto" maxLength={300} value={texto} onChange={(e) => escrever(i.id, e.target.value)}
                      aria-label={`Observação para ${i.nome}`} placeholder="Ex.: trocar a resistência; verificar o disjuntor" />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {sel.size === 0 && <span className="ui-ajuda !text-error">Marque pelo menos um item.</span>}
    </fieldset>
  );
}
