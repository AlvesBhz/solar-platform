import { Icon } from '@iconify/react';
import { useEffect, useState } from 'react';
import { Dias } from '../components/Filtros';
import { card } from '../components/GestaoShell';
import { btnPrimary, btnSecondary } from '../components/ScreenShell';
import { carregarSemana, DIAS_SEMANA_PADRAO, rotuloDias, salvarSemana, salvarMaxNoites, semanaDisponivel, type Semana } from '../lib/precos';
import { Carregando, num } from './Precos';

const pcTxt = (n: number) => String(n).replace('.', ',');

/** Regras do chalé que valem junto das tarifas: dias de semana (1 diária com acréscimo) e máximo de noites por reserva. */
/** Dias de semana: política de 2 diárias; 1 diária só com acréscimo (2 ou mais noites pelo valor normal). Vale só para estadias feitas só de noites de semana; pacotes e valores fixados no ajuste do dia ficam de fora. */
export function DiasDeSemana({ uid, avisar }: { uid: number; avisar: (t: string, erro?: boolean) => void }) {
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
export function MaximoNoites({ uid, atual, avisar, aoSalvar }: { uid: number; atual: number; avisar: (t: string, erro?: boolean) => void; aoSalvar: () => void }) {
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

