import { Icon } from '@iconify/react';
import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ScreenShell, { StateIcon, btnPrimary, btnSecondary } from '../components/ScreenShell';
import { type AcessoOk, confirmarCodigoMfa, destino, iniciarCadastroMfa, sair, verificarAcesso } from '../lib/acesso';

const ERROS = {
  codigo: 'Código inválido ou vencido. Confira o app autenticador e digite o código que aparece agora.',
  muitas_tentativas: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  indisponivel: 'Não foi possível conferir o código agora. Tente de novo em instantes.',
} as const;

/** T49 — Verificação em duas etapas (ADMIN): cadastra o app autenticador na primeira vez e pede o código de 6 dígitos nos demais acessos. */
export default function T49DoisFatores() {
  const navigate = useNavigate();
  const [acesso, setAcesso] = useState<AcessoOk | null>(null);
  const [cadastro, setCadastro] = useState<{ id: string; qr: string; chave: string } | null>(null);
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let vivo = true;
    verificarAcesso().then(async (a) => {
      if (!vivo) return;
      if (a.estado === 'sem-sessao') return navigate('/login', { replace: true });
      if (a.estado === 'bloqueado') return navigate(`/acesso-indisponivel?motivo=${a.motivo}`, { replace: true });
      if (!a.mfa) return navigate(destino(a), { replace: true });
      if (a.mfa === 'cadastrar') {
        const c = await iniciarCadastroMfa();
        if (!vivo) return;
        if (c.ok) setCadastro(c); else setErro('Não foi possível iniciar o cadastro do autenticador. Tente de novo em instantes.');
      }
      setAcesso(a);
    });
    return () => { vivo = false; };
  }, [navigate]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!/^\d{6}$/.test(codigo)) return setErro('Digite os 6 números que aparecem no app autenticador.');
    setEnviando(true);
    const r = await confirmarCodigoMfa(codigo, cadastro?.id);
    setEnviando(false);
    if (!r.ok) { setCodigo(''); return setErro(ERROS[r.erro]); }
    const a = await verificarAcesso();
    if (a.estado !== 'ok') return navigate('/login', { replace: true });
    navigate(destino(a), { replace: true });
  }

  if (!acesso) return <ScreenShell><p role="status" className="text-center text-sm text-fg-2">{erro ?? 'Carregando…'}</p></ScreenShell>;

  const cadastrar = acesso.mfa === 'cadastrar';
  return (
    <ScreenShell>
      <StateIcon icon={<Icon icon="solar:shield-check-linear" width={32} aria-hidden="true" />} />
      <div className="flex flex-col gap-3">
        <span className="text-[0.6875rem] uppercase tracking-[0.32em] text-fg-3">Verificação em duas etapas</span>
        <h1 className="screen-title">{cadastrar ? 'Proteja sua conta de administrador' : 'Digite o código do autenticador'}</h1>
        <p className="text-[0.8125rem] leading-relaxed text-fg-2">
          {cadastrar
            ? 'Para entrar como administrador, além da senha é preciso um código do celular. Instale um app autenticador (Google Authenticator, Microsoft Authenticator ou 1Password), leia o QR Code abaixo e digite o código de 6 números.'
            : 'Abra o app autenticador no celular e digite o código de 6 números do Solar do Espinhaço.'}
        </p>
      </div>
      {cadastrar && cadastro && (
        <div className="flex flex-col items-center gap-3">
          <img src={cadastro.qr} alt="QR Code para cadastrar o autenticador" width={200} height={200} className="rounded-md border border-line-2 bg-white p-2" />
          <p className="text-center text-xs text-fg-3">Não consegue ler? Digite esta chave no app:</p>
          <code className="select-all break-all rounded bg-white px-3 py-2 text-center text-sm tracking-wider text-fg-1">{cadastro.chave}</code>
        </div>
      )}
      <form onSubmit={enviar} noValidate className="flex flex-col gap-5">
        <label className="flex flex-col gap-2" htmlFor="mfa-codigo">
          <span className="text-[0.8125rem] font-medium text-fg-2">Código de 6 números</span>
          <input id="mfa-codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} aria-invalid={!!erro} aria-describedby={erro ? 'mfa-erro' : undefined}
            className={`min-h-12 w-full rounded-md border bg-white px-4 py-3 text-center text-xl tracking-[0.5em] text-fg-1 shadow-sm focus:border-pine focus:outline-none ${erro ? 'border-error' : 'border-line-2'}`} />
        </label>
        {erro && (
          <p id="mfa-erro" role="alert" className="flex items-start gap-2 text-sm text-error">
            <Icon icon="solar:danger-circle-linear" width={18} className="mt-px shrink-0" aria-hidden="true" />{erro}
          </p>
        )}
        <button type="submit" className={btnPrimary} disabled={enviando || (cadastrar && !cadastro)}>{enviando ? 'Conferindo…' : 'Confirmar'}</button>
        <button type="button" className={btnSecondary} onClick={async () => { await sair(); navigate('/login', { replace: true }); }}>Sair</button>
      </form>
      {!cadastrar && <p className="text-center text-xs text-fg-3">Perdeu o celular? Peça a outro administrador ou ao suporte para liberar um novo cadastro.</p>}
    </ScreenShell>
  );
}
