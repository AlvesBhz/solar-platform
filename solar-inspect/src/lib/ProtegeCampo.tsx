import { type ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MODO_DEMO, type AcessoOk, type Perfil, verificarAcesso } from './acesso';

// Conferência do acesso reaproveitada por 5 min entre as telas de campo (evita ida ao servidor a cada toque).
let ultima: { em: number; a: Awaited<ReturnType<typeof verificarAcesso>> } | null = null;
export const esquecerAcessoCampo = () => { ultima = null; };

/** Telas de campo (/app/*): sem sessão → login; bloqueado → T04; senha provisória → T35; sem aceite de localização → T03.
 *  Com `perfis` (gestão): outro perfil → T04 sem permissão; o aceite de localização não se aplica. */
export default function ProtegeCampo({ children, perfis }: { children: ReactNode; perfis?: Perfil[] }) {
  const navigate = useNavigate();
  const [ok, setOk] = useState<AcessoOk | null>(null);
  useEffect(() => {
    if (MODO_DEMO) { setOk({ estado: 'ok', nome: '', perfil: 'ASSESSOR', aceiteLocalizacao: true, offline: false }); return; }
    let vivo = true;
    try { if (!localStorage.getItem('inspect.sessao')) ultima = null; } catch { ultima = null; }   // saiu: confere de novo
    const conferir = ultima && Date.now() - ultima.em < 300_000 ? Promise.resolve(ultima.a) : verificarAcesso();
    conferir.then((a) => {
      if (!vivo) return;
      ultima = null;   // só guarda quando libera: um desvio (T03, T35, T04) tem de ser conferido de novo na volta
      if (a.estado === 'sem-sessao') navigate('/login', { replace: true });
      else if (a.estado === 'bloqueado') navigate(`/acesso-indisponivel?motivo=${a.motivo}`, { replace: true });
      else if (a.mfa) navigate('/conta/2fa', { replace: true });
      else if (a.trocarSenha) navigate('/conta/senha', { replace: true });
      else if (perfis && !perfis.includes(a.perfil)) navigate('/acesso-indisponivel?motivo=sem-permissao', { replace: true });
      else if (!perfis && !a.aceiteLocalizacao) navigate(`/permissao-localizacao?volta=${encodeURIComponent(location.pathname.replace(import.meta.env.BASE_URL.replace(/\/$/, ''), '') || '/app/unidades')}`, { replace: true });
      else { ultima = { em: Date.now(), a }; setOk(a); }
    });
    return () => { vivo = false; };
  }, [navigate]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ok) return <div className="screen bg-cream" aria-busy="true" />;
  return <>{children}</>;
}
