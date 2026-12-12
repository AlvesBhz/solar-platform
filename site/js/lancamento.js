/* Lançamento das reservas. Enquanto reservasAbertas for false, o botão Reservar abre o aviso "Em breve disponível",
   a página reserva.html mostra o mesmo aviso no lugar do formulário e nenhum valor é consultado nem exibido.
   Para lançar oficialmente: troque para true, publique e pronto (nada mais a refazer). */
var LANCAMENTO = { reservasAbertas: false };
(function () {
  var TXT = {
    pt: ['Em breve disponível', 'As reservas pelo site abrem em breve. Para falar com a nossa equipe, escreva para', 'Fechar', 'Voltar ao site'],
    en: ['Coming soon', 'Online booking opens soon. To reach our team, write to', 'Close', 'Back to the site'],
    es: ['Próximamente', 'Las reservas en el sitio abren pronto. Para hablar con nuestro equipo, escriba a', 'Cerrar', 'Volver al sitio']
  };
  var MAIL = 'reservas@solardoespinhaco.com.br';
  function t() { var l = (window.I18N && I18N.lang && I18N.lang()) || 'pt'; return TXT[l] || TXT.pt; }
  function corpo(x) {
    return '<h2>' + x[0] + '</h2><p>' + x[1] + ' <a href="mailto:' + MAIL + '">' + MAIL + '</a>.</p>';
  }
  var css = document.createElement('style');
  css.textContent = '#emBreve{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(16,26,20,.62);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}' +
    '#emBreve .eb-caixa,.eb-pagina{max-width:440px;width:100%;box-sizing:border-box;text-align:center;padding:32px 26px;border-radius:18px;background:#fff;color:#1c2a22;box-shadow:0 20px 60px rgba(0,0,0,.35)}' +
    '#emBreve h2,.eb-pagina h2{margin:0 0 10px;font:600 24px Georgia,serif}#emBreve p,.eb-pagina p{margin:0 0 20px;font:400 15px/1.55 system-ui,sans-serif}' +
    '#emBreve a,.eb-pagina a{color:#4a6b57}#emBreve button,.eb-pagina .eb-voltar{display:inline-block;border:0;border-radius:999px;padding:11px 26px;background:#2f4a3a;color:#fff;font:500 14px system-ui,sans-serif;cursor:pointer;text-decoration:none}' +
    '.eb-pagina{margin:48px auto}';
  document.head.appendChild(css);

  function fechar() { var d = document.getElementById('emBreve'); if (d) d.remove(); document.removeEventListener('keydown', esc); }
  function esc(e) { if (e.key === 'Escape') fechar(); }
  LANCAMENTO.emBreve = function () {
    fechar();
    var x = t(), d = document.createElement('div');
    d.id = 'emBreve'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', x[0]);
    d.innerHTML = '<div class="eb-caixa">' + corpo(x) + '<button type="button">' + x[2] + '</button></div>';
    d.addEventListener('click', function (e) { if (e.target === d || e.target.tagName === 'BUTTON') fechar(); });
    document.body.appendChild(d); document.addEventListener('keydown', esc);
    d.querySelector('button').focus();
  };

  /* reserva.html: troca o formulário pelo aviso (o reserva.js nem consulta valores) */
  if (!LANCAMENTO.reservasAbertas && document.getElementById('form')) {
    document.addEventListener('DOMContentLoaded', function () {
      ['h1', '.lead', '.grid'].forEach(function (s) { var el = document.querySelector(s); if (el) el.style.display = 'none'; });
      var p = document.createElement('div'); p.className = 'eb-pagina';
      function pintar() { var x = t(); p.innerHTML = corpo(x) + '<a class="eb-voltar" href="index.html">' + x[3] + '</a>'; }
      pintar(); document.querySelector('.top').insertAdjacentElement('afterend', p);
      document.querySelectorAll('.idiomas button').forEach(function (b) { b.addEventListener('click', function () { setTimeout(pintar, 0); }); });
    });
  }
})();
