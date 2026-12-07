import { Icon } from '@iconify/react';
import { useEffect, useMemo, useState } from 'react';
import AvisoFixo from '../components/AvisoFixo';
import { Dias, Seletor } from '../components/Filtros';
import GestaoShell, { card } from '../components/GestaoShell';
import { btnPrimary, btnSecondary } from '../components/ScreenShell';
import { hoje } from '../lib/campo';
import { brl, carregarSemana, DIAS_SEMANA_PADRAO, descontoDisponivel, rotuloDias, listarDescontos, salvarSemana, salvarMaxNoites, semanaDisponivel, listarTarifas, salvarDescontos, tarifaDe, validarDescontos, type Desconto, type Semana } from '../lib/precos';
import { usePerfilPermitido } from '../lib/useAdmin';
import { useUnidades } from '../lib/usePrecos';
import { AbasPrecos, AvisoPrototipo, Carregando, Falha, SemChale, num } from './Precos';

const iguais = (a: Desconto[], b: Desconto[]) => JSON.stringify([...a].sort((x, y) => x.noites - y.noites)) === JSON.stringify([...b].sort((x, y) => x.noites - y.noites));
const pcTxt = (n: number) => String(n).replace('.', ',');

/** T47 — Desconto progressivo: "se o cliente fechar N diárias, a última tem X% de desconto". Cadastro do chalé, vale o ano todo
 *  em todas as tarifas e não mexe nos pacotes (feriados). Só o ADMIN altera. */
/** Dias de semana: política de 2 diárias; 1 diária só com acréscimo (2 ou mais noites pelo valor normal). Vale só para estadias feitas só de noites de semana; pacotes e valores fixados no ajuste do dia ficam de fora. */
function DiasDeSemana({ uid, avisar }: { uid: number; avisar: (t: string, erro?: boolean) => void }) {
  const [orig, setOrig] = useState<Semana | null>(null);
  const [dias, setDias] = useState<number[]>(DIAS_SEMANA_PADRAO);
  const [soUma, setSoUma] = useState(false);
  const [pc, setPc] = useState('0');
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { setOrig(null); carregarSemana(uid).then((v) => { setOrig(v); setSoUma(v.soUma); setPc(pcTxt(v.pc)); setDias(v.dias); }).catch(() => setOrig(null)); }, [uid]);
  const valor = num(pc) ?? 0;
  const sujo = orig !== null && (orig.soUma !== soUma || orig.pc !== valor || JSON.stringify([...orig.dias].sort()) !== JSON.stringify([...dias].sort()));
  const erro = valor < 0 || valor > 100 ? 'O acréscimo vai de 0 a 100%.' : soUma && dias.length === 0 ? 'Marque ao menos um dia de semana.' : '';
  async function salvar() {
    setOcupado(true); const r = await salvarSemana(uid, { soUma, pc: valor, dias }); setOcupado(false);
    if (!r.ok) return avisar(r.erro, true);
    setOrig({ soUma, pc: valor, dias }); avisar('Regra de dias de semana salva. Já vale no site e no Pix.');
  }
  return (
    <section className={`${card} flex max-w-3xl flex-col gap-4 p-4 sm:p-5`} aria-label="Dias de semana" data-semana>
      <div className="flex flex-col gap-1">
        <h2 className="ui-secao">Dias de semana</h2>
        <p className="text-[0.8125rem] text-fg-2">Estadia feita <strong className="font-medium text-fg-1">só de noites de semana</strong> (os dias marcados abaixo): a política é de <strong className="font-medium text-fg-1">2 diárias</strong>, mas o hóspede pode escolher <strong className="font-medium text-fg-1">só 1 diária</strong>, com acréscimo sobre o valor da noite. Com 2 ou mais noites vale o valor normal. O desconto progressivo nunca vale em noite de semana. Com 2 ou mais noites vale o valor normal.</p>
      </div>
      {!semanaDisponivel ? <p className="text-[0.8125rem] text-fg-3">Esta regra fica disponível quando o banco for atualizado.</p> : orig === null ? <Carregando /> : (<>
        <label className="flex min-h-11 items-center gap-3 text-[0.875rem] text-fg-1"><input type="checkbox" className="h-5 w-5 accent-pine" checked={soUma} onChange={(e) => setSoUma(e.target.checked)} aria-label="Permitir 1 diária em dias de semana" />Permitir 1 diária em dias de semana (com acréscimo)</label>
        <div className="flex flex-col gap-2"><span className="ui-rotulo">Quais dias valem como dia de semana ({rotuloDias(dias)})</span><Dias marcados={dias} onTrocar={(i) => setDias((d) => d.includes(i) ? d.filter((x) => x !== i) : [...d, i])} rotulo="dias de semana" /></div>
        <label className="ui-rotulo w-44">Acréscimo na diária (%)<input inputMode="decimal" className="ui-campo" value={pc} disabled={!soUma} onChange={(e) => setPc(e.target.value)} aria-label="Acréscimo da diária de semana, em porcentagem" /></label>
        {erro && <p className="text-[0.8125rem] text-warning" role="alert">{erro}</p>}
        <p className="text-[0.75rem] text-fg-3">Ordem do preço no site: 1º pacote (mesmo check-in e noites) · 2º desconto progressivo · 3º tarifas normais. Pacotes e valores fixados no ajuste do dia não recebem o acréscimo.</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className={`${btnPrimary} max-sm:flex-1 sm:!w-auto`} disabled={!sujo || !!erro || ocupado} onClick={salvar}><Icon icon="solar:diskette-linear" width={18} aria-hidden="true" />{ocupado ? 'Salvando…' : 'Salvar regra'}</button>
          {sujo && <button type="button" className={`${btnSecondary} max-sm:flex-1 sm:!w-auto`} onClick={() => { setSoUma(orig.soUma); setPc(pcTxt(orig.pc)); setDias(orig.dias); }}>Desfazer</button>}
        </div>
      </>)}
    </section>
  );
}

/** Máximo de noites por reserva: acima disso o site e o Pix recusam (o simulador também). Só o ADMIN altera. */
function MaximoNoites({ uid, atual, avisar, aoSalvar }: { uid: number; atual: number; avisar: (t: string, erro?: boolean) => void; aoSalvar: () => void }) {
  const [v, setV] = useState(String(atual));
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { setV(String(atual)); }, [atual, uid]);
  const n = Number(v);
  const erro = !Number.isInteger(n) || n < 1 || n > 60 ? 'O máximo vai de 1 a 60 noites.' : '';
  async function salvar() {
    setOcupado(true); const r = await salvarMaxNoites(uid, n); setOcupado(false);
    if (!r.ok) return avisar(r.erro, true);
    avisar('Máximo de noites salvo. Já vale no site e no Pix.'); aoSalvar();
  }
  return (
    <section className={`${card} flex max-w-3xl flex-col gap-3 p-4 sm:p-5`} aria-label="Máximo de noites" data-max-noites>
      <h2 className="ui-secao">Máximo de noites por reserva</h2>
      <p className="text-[0.8125rem] text-fg-2">Estadias acima disso são recusadas. Para vender Natal e Réveillon na mesma reserva, use ao menos 11 noites.</p>
      <label className="ui-rotulo w-44">Noites<input inputMode="numeric" className="ui-campo" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ''))} aria-label="Máximo de noites por reserva" /></label>
      {erro && <p className="text-[0.8125rem] text-warning" role="alert">{erro}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className={`${btnPrimary} max-sm:flex-1 sm:!w-auto`} disabled={n === atual || !!erro || ocupado} onClick={salvar}><Icon icon="solar:diskette-linear" width={18} aria-hidden="true" />{ocupado ? 'Salvando…' : 'Salvar máximo'}</button>
      </div>
    </section>
  );
}

export function T47Desconto() {
  const perfil = usePerfilPermitido(['ADMIN']);
  const un = useUnidades(!!perfil);
  const uid = un.atual?.id;
  const [orig, setOrig] = useState<Desconto[] | null>(null);
  const [regras, setRegras] = useState<Desconto[]>([]);
  const [, setTarifas] = useState(0);        // as tarifas alimentam só o exemplo
  const [falhou, setFalhou] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ t: string; erro?: boolean } | null>(null);
  const carregar = () => {
    if (uid === undefined) return;
    setFalhou(false);
    void listarTarifas(uid).then(() => setTarifas((n) => n + 1)).catch(() => undefined);
    listarDescontos(uid).then((l) => { setOrig(l); setRegras(l); }).catch(() => { setOrig(null); setFalhou(!descontoDisponivel ? false : true); });
  };
  useEffect(() => { setOrig(null); setAviso(null); carregar(); }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const erros = useMemo(() => validarDescontos(regras), [regras]);
  const sujo = orig !== null && !iguais(orig, regras);
  if (!perfil) return null;

  const muda = (i: number, p: Partial<Desconto>) => setRegras(regras.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const nova = () => setRegras([...regras, { noites: regras.length ? Math.min(Math.max(...regras.map((r) => r.noites)) + 1, 30) : 3, pc: regras.length ? 50 : 25 }]);
  async function salvar() {
    if (uid === undefined || erros.length) return;
    setOcupado(true); setAviso(null);
    const r = await salvarDescontos(uid, regras);
    setOcupado(false);
    if (!r.ok) return setAviso({ t: r.erro, erro: true });
    setAviso({ t: regras.length ? 'Desconto progressivo salvo. Já vale no site e no Pix.' : 'Desconto progressivo desligado.' });
    carregar();
  }

  // exemplo com a diária de fim de semana da tarifa de hoje (só para dar noção; a conta real é a do servidor)
  const t = tarifaDe(hoje());
  const diaria = t ? (t.valorFds ?? t.valorNoite) : 0;
  const ordenadas = [...regras].filter((r) => Number.isInteger(r.noites) && r.noites >= 2 && r.pc > 0 && r.pc <= 100).sort((a, b) => a.noites - b.noites);

  return (
    <GestaoShell eyebrow="Cadastros · Site" titulo="Preços">
      {aviso && <AvisoFixo texto={aviso.t} erro={aviso.erro} onFechar={() => setAviso(null)} />}
      <AbasPrecos />
      <AvisoPrototipo />
      {un.erro || falhou ? <Falha tentar={() => { un.erro ? un.tentarDeNovo() : carregar(); }} /> : !un.lista ? <Carregando /> : !un.atual ? <SemChale /> : (<>
        <div className="flex flex-wrap items-center gap-3">
          <Seletor rotulo="Chalé" valor={String(un.atual.id)} onChange={un.escolher} opcoes={un.opcoes} icone="solar:home-2-linear" className="min-w-0 sm:w-64" />
        </div>
        <section className={`${card} flex max-w-3xl flex-col gap-4 p-4 sm:p-5`} aria-label="Desconto progressivo" data-desconto>
          <div className="flex flex-col gap-1">
            <h2 className="ui-secao">Desconto progressivo</h2>
            <p className="text-[0.8125rem] text-fg-2">Quanto abater da <strong className="font-medium text-fg-1">última diária</strong> conforme o número de diárias que o cliente fechar. Vale o ano todo, em todas as tarifas, mas só quando a última diária é de fim de semana (nunca em dia de semana). Os <strong className="font-medium text-fg-1">pacotes</strong> (geralmente feriados) continuam com o preço fechado e não recebem este desconto.</p>
          </div>
          {!descontoDisponivel ? <p className="text-[0.8125rem] text-fg-3">O desconto progressivo fica disponível quando o banco for atualizado.</p> : orig === null ? <Carregando /> : (
            <>
              {regras.length === 0 && <p className="rounded-md border border-dashed border-line-2 p-4 text-[0.8125rem] text-fg-2" data-vazio>Nenhuma regra: o cliente paga todas as diárias pelo valor da tarifa. Adicione uma regra, por exemplo: se fechar 3 diárias, a última tem 25% de desconto.</p>}
              <ul className="flex flex-col gap-3">
                {regras.map((r, i) => (
                  <li key={i} className="flex flex-wrap items-end gap-3 rounded-md border border-line-1 p-3" data-regra>
                    <label className="ui-rotulo w-36">Se fechar (diárias)<input inputMode="numeric" className="ui-campo" value={r.noites || ''} aria-label={`Regra ${i + 1}: se fechar quantas diárias`}
                      onChange={(e) => muda(i, { noites: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
                    <label className="ui-rotulo w-44">A última tem desconto de (%)<input inputMode="decimal" className="ui-campo" value={r.pc ? pcTxt(r.pc) : ''} aria-label={`Regra ${i + 1}: percentual de desconto`}
                      onChange={(e) => muda(i, { pc: num(e.target.value) ?? 0 })} /></label>
                    <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-fg-3 hover:bg-cream hover:text-error" aria-label={`Remover a regra ${i + 1}`} title="Remover"
                      onClick={() => setRegras(regras.filter((_, k) => k !== i))}><Icon icon="solar:close-circle-linear" width={20} aria-hidden="true" /></button>
                    {r.noites >= 2 && r.pc > 0 && <p className="basis-full text-[0.8125rem] text-fg-2">Se o cliente fechar {r.noites} diárias{regras.some((o) => o.noites > r.noites) ? '' : ' ou mais'}, a última tem {pcTxt(r.pc)}% de desconto.</p>}
                  </li>
                ))}
              </ul>
              <button type="button" className={`${btnSecondary} w-auto self-start`} onClick={nova}><Icon icon="solar:add-circle-linear" width={18} aria-hidden="true" />Adicionar regra</button>
              {erros.length > 0 && <ul className="flex flex-col gap-1 text-[0.8125rem] text-warning" role="alert">{erros.map((x) => <li key={x} className="flex items-start gap-1.5"><Icon icon="solar:danger-circle-linear" width={16} className="mt-0.5 shrink-0" aria-hidden="true" />{x}</li>)}</ul>}
              {diaria > 0 && ordenadas.length > 0 && erros.length === 0 && (
                <div className="flex flex-col gap-1.5 rounded-md bg-cream p-3 text-[0.8125rem]" data-exemplo>
                  <p className="font-medium text-fg-1">Exemplo com a diária de {brl(diaria)}</p>
                  {ordenadas.map((r, i) => {
                    const abate = Math.round(diaria * r.pc) / 100, total = diaria * r.noites - abate, ate = ordenadas[i + 1];
                    return <p key={r.noites} className="text-fg-2">{ate ? `${r.noites}${ate.noites - 1 > r.noites ? ` a ${ate.noites - 1}` : ''}` : `${r.noites} ou mais`} diárias: a última sai por {brl(diaria - abate)} (−{brl(abate)}). Com {r.noites} diárias, {brl(total)} em vez de {brl(diaria * r.noites)}.</p>;
                  })}
                </div>
              )}
              <p className="text-[0.75rem] text-fg-3">Vale a maior regra que a estadia alcança (de N diárias em diante). Não se aplica a pacotes de data especial nem a uma última noite com valor fixado no ajuste do dia. Não soma com o desconto à vista (Pix ou dinheiro): vale o maior dos dois.</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" className={`${btnPrimary} max-sm:flex-1 sm:!w-auto`} disabled={!sujo || erros.length > 0 || ocupado} onClick={salvar}><Icon icon="solar:diskette-linear" width={18} aria-hidden="true" />{ocupado ? 'Salvando…' : 'Salvar desconto'}</button>
                {sujo && <button type="button" className={`${btnSecondary} max-sm:flex-1 sm:!w-auto`} onClick={() => setRegras(orig)}>Desfazer</button>}
              </div>
            </>
          )}
        </section>
        <DiasDeSemana uid={un.atual.id} avisar={(t, erro) => setAviso({ t, erro })} />
        <MaximoNoites uid={un.atual.id} atual={un.atual.maxNoites} avisar={(t, erro) => setAviso({ t, erro })} aoSalvar={un.tentarDeNovo} />
      </>)}
    </GestaoShell>
  );
}
