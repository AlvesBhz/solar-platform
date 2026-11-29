import { Icon } from '@iconify/react';
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import BottomBar from '../components/BottomBar';
import { btnPrimary } from '../components/ScreenShell';
import { REAL, hoje, listarTipos, motivoIndisponivel, obterUnidade, type TipoVistoria, type Unidade } from '../lib/campo';
import { ehGestao, perfilAtual, uidAtual } from '../lib/acesso';
import { descartarRascunho, lerRascunho, novoRascunho, rascunhoAtual } from '../mocks/vistoria';

const ICONES: Record<string, string> = {
  entrada: 'solar:login-3-linear',
  saida: 'solar:logout-3-linear',
  preventiva: 'solar:settings-linear',
};

/** T07 — Tipo de vistoria: mostra só os tipos ativos e aplicáveis à unidade. Segue para a T08. */
export default function T07TipoVistoria() {
  const { unidadeId = '' } = useParams();
  const [u, setU] = useState<Unidade | null | undefined>(null);
  const [tipos, setTipos] = useState<TipoVistoria[] | null>(null);
  const navigate = useNavigate();
  const [sel, setSel] = useState<string | null>(() => lerRascunho(unidadeId)?.tipoId ?? null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    obterUnidade(unidadeId).then(setU);
    listarTipos(unidadeId).then(setTipos).catch(() => { setErro(true); setTipos([]); });
  }, [unidadeId]);

  // Escolhe o tipo: retoma o rascunho do mesmo tipo; senão usa a vistoria agendada pelo site ou cria uma avulsa (UUID do aparelho).
  function seguir() {
    const t = tipos!.find((x) => x.id === sel)!;
    const atual = rascunhoAtual();
    const mesmo = atual && atual.unidadeId === unidadeId && atual.tipoId === t.id && (!atual.uid || atual.uid === uidAtual());
    if (!mesmo) {
      if (atual && (atual.inicio || Object.keys(atual.respostas).length) &&
          !window.confirm('Há uma vistoria em andamento não enviada. Começar outra descarta a anterior. Continuar?')) return;
      descartarRascunho();
      const comum = { uid: uidAtual(), idTipo: t.idTipo, cdTipo: t.cd, nomeTipo: t.nome, comportamento: t.comportamento, exigeAssinatura: t.exigeAssinatura };
      novoRascunho(unidadeId, t.id, t.idVistoria
        ? { ...comum, id: t.idVistoria, avulsa: false, dtAgendada: t.dtAgendada, iniciada: t.statusVistoria === 'EM_ANDAMENTO' }
        : { ...comum, avulsa: REAL, dtAgendada: hoje() });
    }
    navigate(`/app/vistorias/nova/${unidadeId}/presenca`);
  }

  if (u === undefined) return <Navigate to="/acesso-indisponivel?motivo=sem-permissao" replace />;

  const indisponivel = (t: TipoVistoria) => motivoIndisponivel(t, u);
  const gestao = (() => { const p = perfilAtual(); return !!p && ehGestao(p); })();

  return (
    <div className="screen flex flex-col bg-cream">
      <AppHeader back={`/app/unidades/${unidadeId}`} eyebrow={u?.nome ?? 'Nova vistoria'} title="Tipo de vistoria" />

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
        <div className="flex flex-col gap-2">
          <span className="text-[0.6875rem] uppercase tracking-[0.32em] text-fg-3">Nova vistoria</span>
          <h1 className="screen-title">Qual vistoria você vai fazer?</h1>
        </div>

        {!tipos || !u ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            {[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-xl border border-line-1 bg-white" />)}
          </div>
        ) : tipos.length === 0 ? (
          <p role={erro ? 'alert' : 'status'} className="rounded-xl border border-dashed border-line-2 p-4 text-sm text-fg-2">
            {erro ? 'Não foi possível carregar os tipos de vistoria. Verifique a conexão e tente de novo.' : 'Nenhum tipo de vistoria disponível para o seu perfil nesta unidade.'}
          </p>
        ) : (
          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">Tipos de vistoria disponíveis</legend>
            {tipos.map((t) => {
              const motivo = indisponivel(t);
              const marcado = sel === t.id;
              return (
                <label
                  key={t.id}
                  className={`relative flex gap-4 rounded-xl border bg-white p-4 transition duration-fast ${
                    motivo ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-fg-3'
                  } ${marcado ? 'border-pine shadow-md ring-1 ring-pine' : 'border-line-1 shadow-sm'} has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-pine`}
                >
                  <input
                    type="radio"
                    name="tipo"
                    value={t.id}
                    checked={marcado}
                    disabled={!!motivo}
                    onChange={() => setSel(t.id)}
                    className="sr-only"
                  />
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${marcado ? 'bg-pine text-white' : 'bg-cream text-pine'}`}>
                    <Icon icon={ICONES[t.id] ?? 'solar:clipboard-list-linear'} width={22} aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="flex items-center justify-between gap-3">
                      <span className="text-[0.9375rem] font-medium text-fg-1">{t.nome}</span>
                      <Icon
                        icon={marcado ? 'solar:check-circle-linear' : 'solar:alt-arrow-right-linear'}
                        width={20}
                        className={`shrink-0 ${marcado ? 'text-pine' : 'text-fg-4'}`}
                        aria-hidden="true"
                      />
                    </span>
                    <span className="text-[0.8125rem] leading-relaxed text-fg-2">{t.descricao}</span>
                    {t.instrucao && (
                      <span className="mt-1 flex flex-col gap-0.5 rounded-md border-l-2 border-pine bg-cream px-3 py-2" data-instrucao>
                        <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.12em] text-fg-3">O que deve ser feito</span>
                        <span className="whitespace-pre-line text-[0.8125rem] leading-relaxed text-fg-1 [overflow-wrap:anywhere]">{t.instrucao}</span>
                      </span>
                    )}
                    {motivo ? (
                      <span className="mt-1 flex items-start gap-1.5 text-xs text-fg-2">
                        <Icon icon="solar:info-circle-linear" width={16} className="shrink-0" aria-hidden="true" />
                        {t.itens === 0 && REAL && gestao ? (
                          <span>Nenhum item deste tipo no checklist desta unidade. <Link to="/admin/checklists" className="font-medium text-pine underline underline-offset-4">Cadastrar o checklist</Link></span>
                        ) : motivo}
                      </span>
                    ) : (
                      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
                        <span className="font-mono">{t.itens} itens</span>
                        <span>{t.respostas.join(' / ')}</span>
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
      </main>

      <BottomBar>
        <button type="button" className={btnPrimary} disabled={!sel || !tipos?.some((t) => t.id === sel && !indisponivel(t))} onClick={seguir}>
          Validar presença <Icon icon="solar:arrow-right-linear" width={18} aria-hidden="true" />
        </button>
      </BottomBar>
    </div>
  );
}
