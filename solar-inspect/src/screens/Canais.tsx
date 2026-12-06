import { Icon } from '@iconify/react';
import { useEffect, useState } from 'react';
import AvisoFixo from '../components/AvisoFixo';
import { Seletor } from '../components/Filtros';
import GestaoShell, { card } from '../components/GestaoShell';
import { btnPrimary, btnSecondary } from '../components/ScreenShell';
import { CANAIS, MOTIVOS, disponivel, fecharDatas, janela, linkExportacao, linkValido, listarBloqueios, listarCalendarios, reabrirDatas, removerCalendario, salvarCalendario, sincronizar, type Bloqueio, type Calendario, type Canal, type Motivo } from '../lib/calendarios';
import { hoje } from '../lib/campo';
import { somar } from '../lib/precos';
import { usePerfilPermitido } from '../lib/useAdmin';
import { useUnidades } from '../lib/usePrecos';
import { AbasPrecos, AvisoPrototipo, Carregando, Falha, SemChale } from './Precos';

const br = (s: string) => s.split('-').reverse().join('/');
const quando = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'ainda não lido');
const nomeCanal = (c: Canal | null) => CANAIS.find((x) => x.id === c)?.nome ?? '';
const motivoTxt = (m: string) => MOTIVOS.find((x) => x.valor === m)?.rotulo ?? m;

function CartaoCanal({ canal, atual, unidade, avisar, recarregar }: { canal: (typeof CANAIS)[number]; atual?: Calendario; unidade: number; avisar: (t: string, erro?: boolean) => void; recarregar: () => void }) {
  const [url, setUrl] = useState(atual?.url ?? '');
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => setUrl(atual?.url ?? ''), [atual?.url]);
  const link = atual ? linkExportacao(atual.token) : '';
  const valido = url.trim() === '' || linkValido(canal.id, url);
  const executar = async (f: () => Promise<{ ok: boolean; erro?: string; mensagem?: string }>, ok: string) => {
    setOcupado(true); const r = await f(); setOcupado(false);
    avisar(r.ok ? (r.mensagem ?? ok) : (r.erro ?? 'Não foi possível concluir.'), !r.ok); recarregar();
  };
  const copiar = async () => { try { await navigator.clipboard.writeText(link); avisar('Link copiado.'); } catch { avisar('Não foi possível copiar. Selecione o link e copie.', true); } };
  return (
    <section className={`${card} flex flex-col gap-3 p-4 sm:p-5`} aria-label={canal.nome} data-canal={canal.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="ui-secao">{canal.nome}</h3>
        {atual && <span className={`rounded-full px-2.5 py-0.5 text-[0.75rem] ${atual.erro ? 'bg-cream text-warning' : 'bg-cream text-fg-2'}`} data-estado>{atual.erro ? 'Com problema' : atual.ultima ? 'Conectado' : 'Aguardando leitura'}</span>}
      </div>
      <label className="ui-rotulo">Link do calendário do {canal.nome} (iCal)
        <input className="ui-campo" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label={`Link do calendário do ${canal.nome}`} aria-invalid={!valido} />
      </label>
      <p className="text-[0.75rem] text-fg-3">{canal.onde} Copie o link de <strong className="font-medium text-fg-2">exportar</strong> e cole aqui: assim o Solar fecha as datas que o canal já vendeu.</p>
      {!valido && <p className="text-[0.8125rem] text-warning" role="alert">Link inválido: use o endereço https do {canal.nome}.</p>}
      {atual && <p className="text-[0.8125rem] text-fg-2" data-status>Última leitura: {quando(atual.ultima)} · {atual.eventos} período(s) ocupado(s).{atual.erro && <span className="block text-warning" data-erro>{atual.erro}</span>}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={`${btnPrimary} max-sm:flex-1 sm:!w-auto`} disabled={ocupado || !url.trim() || !valido || url.trim() === atual?.url} onClick={() => executar(() => salvarCalendario(unidade, canal.id, url), 'Canal salvo.')}><Icon icon="solar:diskette-linear" width={18} aria-hidden="true" />{atual ? 'Salvar link' : 'Conectar'}</button>
        {atual && <button type="button" className={`${btnSecondary} max-sm:flex-1 sm:!w-auto`} disabled={ocupado} onClick={() => executar(() => sincronizar(atual.id), 'Lido.')}><Icon icon="solar:refresh-linear" width={18} aria-hidden="true" />{ocupado ? 'Lendo…' : 'Ler agora'}</button>}
        {atual && <button type="button" className={`${btnSecondary} max-sm:flex-1 sm:!w-auto`} disabled={ocupado} onClick={() => { if (window.confirm(`Desconectar o ${canal.nome}? As datas que ele fechou voltam a ser vendidas no site.`)) void executar(() => removerCalendario(unidade, atual.id), 'Canal desconectado.'); }}><Icon icon="solar:trash-bin-minimalistic-linear" width={18} aria-hidden="true" />Desconectar</button>}
      </div>
      {atual && (
        <div className="flex flex-col gap-1.5 rounded-md bg-cream p-3">
          <p className="text-[0.8125rem] font-medium text-fg-1">Link do Solar para o {canal.nome} ler</p>
          <p className="text-[0.75rem] text-fg-3">Cole no {canal.nome} (importar calendário): ele passa a fechar as datas reservadas no site e nos outros canais. É um link secreto: não compartilhe.</p>
          <div className="flex gap-2"><input readOnly className="ui-campo min-w-0 flex-1" value={link} aria-label={`Link do Solar para o ${canal.nome}`} onFocus={(e) => e.currentTarget.select()} data-link-saida />
            <button type="button" className={`${btnSecondary} !w-auto shrink-0`} onClick={copiar}>Copiar</button></div>
        </div>
      )}
    </section>
  );
}

/** T48 — Canais e datas: liga o Booking/Airbnb (calendário iCal nos dois sentidos) e fecha datas à mão. Só o ADMIN altera. */
export function T48Canais() {
  const perfil = usePerfilPermitido(['ADMIN']);
  const un = useUnidades(!!perfil);
  const uid = un.atual?.id;
  const [cals, setCals] = useState<Calendario[] | null>(null);
  const [blq, setBlq] = useState<Bloqueio[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [aviso, setAviso] = useState<{ t: string; erro?: boolean } | null>(null);
  const [ini, setIni] = useState(''); const [fim, setFim] = useState(''); const [motivo, setMotivo] = useState<Motivo>('MANUTENCAO'); const [obs, setObs] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const carregar = () => {
    if (uid === undefined) return;
    setFalhou(false);
    const j = janela(hoje());
    listarCalendarios(uid).then(setCals).catch(() => { setCals(null); setFalhou(disponivel.calendarios); });
    listarBloqueios(uid, j.ini, j.fim).then(setBlq).catch(() => setBlq(null));
  };
  useEffect(() => { setCals(null); setBlq(null); setAviso(null); carregar(); }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!perfil) return null;
  const avisar = (t: string, erro?: boolean) => setAviso({ t, erro });
  async function fechar() {
    if (uid === undefined) return;
    setOcupado(true);
    const r = await fecharDatas(uid, ini, somar(fim, 1), motivo, obs);   // a pessoa informa a última noite; o banco guarda o dia seguinte
    setOcupado(false);
    if (!r.ok) return avisar(r.erro, true);
    avisar('Datas fechadas. Já saíram do site e do calendário dos canais.'); setIni(''); setFim(''); setObs(''); carregar();
  }
  async function reabrir(b: Bloqueio) {
    if (uid === undefined || !window.confirm(`Reabrir ${br(b.ini)} a ${br(somar(b.fim, -1))} para venda?`)) return;
    const r = await reabrirDatas(uid, b.id);
    avisar(r.ok ? 'Datas reabertas.' : r.erro, !r.ok); carregar();
  }
  const periodoOk = ini !== '' && fim !== '' && fim >= ini && ini >= hoje();

  return (
    <GestaoShell eyebrow="Cadastros · Site" titulo="Preços">
      {aviso && <AvisoFixo texto={aviso.t} erro={aviso.erro} onFechar={() => setAviso(null)} />}
      <AbasPrecos />
      <AvisoPrototipo />
      {un.erro || falhou ? <Falha tentar={() => { un.erro ? un.tentarDeNovo() : carregar(); }} /> : !un.lista ? <Carregando /> : !un.atual ? <SemChale /> : (<>
        <div className="flex flex-wrap items-center gap-3">
          <Seletor rotulo="Chalé" valor={String(un.atual.id)} onChange={un.escolher} opcoes={un.opcoes} icone="solar:home-2-linear" className="min-w-0 sm:w-64" />
        </div>
        {!disponivel.calendarios ? <p className="text-[0.8125rem] text-fg-3">Canais e datas ficam disponíveis quando o banco for atualizado.</p> : cals === null ? <Carregando /> : (<>
          <div className="flex max-w-3xl flex-col gap-1">
            <h2 className="ui-secao">Booking e Airbnb</h2>
            <p className="text-[0.8125rem] text-fg-2">Os calendários andam nos dois sentidos: o que o Booking ou o Airbnb vendem <strong className="font-medium text-fg-1">fecha no site e no outro canal</strong>, e o que o site vende fecha nos canais. A leitura é automática, a cada 15 minutos. Pode haver pequeno atraso entre uma reserva e a outra: confira antes de vender datas muito próximas.</p>
          </div>
          <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
            {CANAIS.map((c) => <CartaoCanal key={c.id} canal={c} atual={cals.find((x) => x.canal === c.id)} unidade={un.atual!.id} avisar={avisar} recarregar={carregar} />)}
          </div>
          <section className={`${card} flex max-w-3xl flex-col gap-4 p-4 sm:p-5`} aria-label="Fechar datas" data-fechar>
            <div className="flex flex-col gap-1">
              <h2 className="ui-secao">Fechar datas</h2>
              <p className="text-[0.8125rem] text-fg-2">Tira o chalé da venda no site, no Booking e no Airbnb (manutenção, uso próprio…). Não fecha datas que já têm hóspede: cancele ou remarque a reserva antes.</p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="ui-rotulo w-44">Primeira noite<input type="date" className="ui-campo" min={hoje()} value={ini} onChange={(e) => { setIni(e.target.value); if (fim && e.target.value > fim) setFim(e.target.value); }} aria-label="Primeira noite fechada" /></label>
              <label className="ui-rotulo w-44">Última noite<input type="date" className="ui-campo" min={ini || hoje()} value={fim} onChange={(e) => setFim(e.target.value)} aria-label="Última noite fechada" /></label>
              <Seletor rotulo="Motivo" valor={motivo} onChange={(v) => setMotivo(v)} opcoes={MOTIVOS.map((m) => ({ valor: m.valor, label: m.rotulo }))} className="min-w-0 sm:w-48" />
            </div>
            <label className="ui-rotulo">Observação (opcional)<input className="ui-campo" maxLength={200} value={obs} onChange={(e) => setObs(e.target.value)} aria-label="Observação" /></label>
            {periodoOk && <p className="text-[0.8125rem] text-fg-2">Fecha de {br(ini)} a {br(fim)} (check-out liberado em {br(somar(fim, 1))}).</p>}
            <button type="button" className={`${btnPrimary} max-sm:flex-1 sm:!w-auto sm:self-start`} disabled={!periodoOk || ocupado} onClick={fechar}><Icon icon="solar:lock-keyhole-linear" width={18} aria-hidden="true" />{ocupado ? 'Fechando…' : 'Fechar datas'}</button>
          </section>
          <section className={`${card} flex max-w-3xl flex-col gap-3 p-4 sm:p-5`} aria-label="Datas fechadas" data-bloqueios>
            <h2 className="ui-secao">Datas fechadas</h2>
            {blq === null ? <Carregando /> : blq.length === 0 ? <p className="text-[0.8125rem] text-fg-2" data-vazio>Nenhuma data fechada nos próximos 12 meses.</p> : (
              <ul className="flex flex-col gap-2">
                {blq.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-1 p-3" data-bloqueio>
                    <div className="min-w-0">
                      <p className="text-[0.875rem] font-medium text-fg-1">{br(b.ini)} a {br(somar(b.fim, -1))}</p>
                      <p className="text-[0.8125rem] text-fg-2">{b.canal ? `Reservado no ${nomeCanal(b.canal)}` : motivoTxt(b.motivo)}{b.obs ? ` · ${b.obs}` : ''}</p>
                    </div>
                    {b.podeReabrir ? <button type="button" className={`${btnSecondary} !w-auto`} onClick={() => reabrir(b)}><Icon icon="solar:close-circle-linear" width={18} aria-hidden="true" />Reabrir</button>
                      : <span className="text-[0.75rem] text-fg-3">{b.canal ? 'Sai sozinho quando o canal libera' : 'Resolva a ocorrência para reabrir'}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>)}
      </>)}
    </GestaoShell>
  );
}
