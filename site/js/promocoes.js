/* ════════════════════════════════════════════════════
   PROMOÇÕES — pop-up que abre ao clicar em Reservar, antes do calendário,
   quando há pacote cadastrado no Inspect para o período:
   até o dia 14 mostra o mês corrente; a partir do dia 15, o mês seguinte.
   Mostra as condições de sempre (tarifa de semana e de fim de semana) e os
   pacotes do mês. Sem pacote, Reservar abre direto o calendário.
════════════════════════════════════════════════════ */
var Promocoes = (function () {
  var t = function (x) { return I18N.t(x); };
  var aberto = null;

  function mesAlvo() {
    var h = new Date();
    return h.getDate() >= 15 ? { ano: h.getMonth() === 11 ? h.getFullYear() + 1 : h.getFullYear(), mes0: (h.getMonth() + 1) % 12 }
                             : { ano: h.getFullYear(), mes0: h.getMonth() };
  }
  var cache = null;
  function buscar() {
    if (!cache && window.Disponibilidade && Disponibilidade.ofertas && !(window.LANCAMENTO && !LANCAMENTO.reservasAbertas)) {
      var m = mesAlvo();
      cache = Disponibilidade.ofertas(m.ano, m.mes0).then(function (o) { o.ano = m.ano; o.mes0 = m.mes0; return o; })
        .catch(function () { cache = null; return null; });
      setTimeout(function () { cache = null; }, 15000);             // mesma validade dos preços
    }
    return cache || Promise.resolve(null);
  }
  (window.requestIdleCallback || function (f) { setTimeout(f, 2000); })(function () { buscar(); }, { timeout: 5000 });

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function deIso(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function diaMes(s) {
    var d = deIso(s), loc = { pt: 'pt-BR', en: 'en-US', es: 'es-ES' }[I18N.lang()] || 'pt-BR';
    return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' }).replace('.', '').replace(' de ', ' ');
  }
  var moeda = function (v) { return Disponibilidade.moeda(v).replace(/,00$/, ''); };

  function montar(o) {
    var scrim = el('div', 'promo-scrim');
    scrim.setAttribute('role', 'dialog'); scrim.setAttribute('aria-modal', 'true'); scrim.setAttribute('aria-labelledby', 'promoTitulo');
    var card = el('div', 'promo-card');
    var fechar = el('button', 'promo-x'); fechar.type = 'button'; fechar.setAttribute('aria-label', t('Fechar'));
    fechar.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    card.appendChild(fechar);

    card.appendChild(el('p', 'promo-eyebrow', t('Ofertas') + ' · ' + I18N.months()[o.mes0] + ' ' + o.ano));
    var h = el('h2', 'promo-titulo', t('Datas especiais')); h.id = 'promoTitulo'; card.appendChild(h);
    card.appendChild(el('p', 'promo-sub', t('Pacotes com valor fechado para os dias mais disputados. Toque em uma opção para ver a disponibilidade.')));

    /* pacotes: um cartão por pacote (mesmo nome e entrada), com as opções de noites */
    var grupos = [], porChave = {};
    o.pacotes.forEach(function (p) {
      var k = p.nm_pacote + '|' + p.dt_checkin;
      if (!porChave[k]) { porChave[k] = { nome: p.nm_pacote, ci: p.dt_checkin, ops: [] }; grupos.push(porChave[k]); }
      porChave[k].ops.push(p);
    });
    var lista = el('div', 'promo-lista');
    grupos.forEach(function (g, i) {
      var c = el('article', 'promo-pac'); c.style.setProperty('--i', i);
      var topo = el('div', 'promo-pac-topo');
      topo.appendChild(el('span', 'promo-selo', t('Pacote')));
      topo.appendChild(el('span', 'promo-data', t('Entrada') + ' ' + diaMes(g.ci)));
      c.appendChild(topo);
      c.appendChild(el('h3', 'promo-nome', g.nome));
      var ops = el('div', 'promo-ops');
      g.ops.forEach(function (p) {
        var b = el('button', 'promo-op'); b.type = 'button';
        b.setAttribute('data-ci', p.dt_checkin); b.setAttribute('data-co', p.dt_checkout);
        b.appendChild(el('span', 'promo-op-n', p.qtde_noites + ' ' + t('noites')));
        b.appendChild(el('span', 'promo-op-d', diaMes(p.dt_checkin) + ' – ' + diaMes(p.dt_checkout)));
        b.appendChild(el('span', 'promo-op-v', moeda(p.vl_total)));
        b.appendChild(el('span', 'promo-op-pn', moeda(Number(p.vl_total) / p.qtde_noites) + ' / ' + t('noite')));
        ops.appendChild(b);
      });
      c.appendChild(ops);
      lista.appendChild(c);
    });
    card.appendChild(lista);

    /* condições de sempre */
    var pad = el('div', 'promo-padrao');
    pad.appendChild(el('p', 'promo-padrao-tit', t('Todos os dias')));
    var ul = el('ul', 'promo-padrao-l');
    function item(rot, val) { var li = el('li'); li.appendChild(el('span', null, rot)); li.appendChild(el('b', null, val)); ul.appendChild(li); }
    if (o.semana != null) item(t('Segunda a quinta'), t('a partir de') + ' ' + moeda(o.semana) + ' / ' + t('noite'));
    if (o.fds != null) item(t('Sexta a domingo'), t('a partir de') + ' ' + moeda(o.fds) + ' / ' + t('noite'));
    item(t('Estadia mínima'), o.minNoites + ' ' + t('noites'));
    if (o.bebe != null) item(t('Crianças até {n} anos').replace('{n}', o.bebe), t('não pagam'));
    pad.appendChild(ul);
    card.appendChild(pad);

    var cta = el('button', 'promo-cta', t('Escolher outras datas')); cta.type = 'button';
    card.appendChild(cta);
    card.appendChild(el('p', 'promo-nota', t('Valores para 2 adultos. O total final é confirmado na próxima etapa.')));
    scrim.appendChild(card);

    scrim.addEventListener('click', function (e) {
      e.stopPropagation();
      var op = e.target.closest('.promo-op');
      if (op) { fecharPop(function () { openBkPopup(); Disponibilidade.escolherDatas(op.getAttribute('data-ci'), op.getAttribute('data-co')); }); return; }
      if (e.target === scrim || e.target.closest('.promo-x')) { fecharPop(); return; }
      if (e.target.closest('.promo-cta')) fecharPop(function () { openBkPopup(); Booking.open('checkin'); });
    });
    return scrim;
  }

  function teclado(e) {
    if (!aberto) return;
    if (e.key === 'Escape') { e.stopPropagation(); fecharPop(); }
    if (e.key === 'Tab') {                                           // foco preso dentro do pop-up
      var f = aberto.querySelectorAll('button'), a = f[0], z = f[f.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  }
  function fecharPop(depois) {
    if (!aberto) return;
    var p = aberto; aberto = null;
    document.removeEventListener('keydown', teclado, true);
    p.classList.remove('is-on');
    var fim = function () { p.remove(); if (!depois) { document.body.classList.remove('promo-lock'); if (p._volta) p._volta.focus(); } };
    if (depois) { document.body.classList.remove('promo-lock'); depois(); }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) fim(); else setTimeout(fim, 320);
  }

  /* Reservar: com pacotes no período, mostra as ofertas; senão (ou se o banco demorar), abre o calendário. */
  function reservar(e) {
    if (e) e.stopPropagation();
    var volta = document.activeElement, decidiu = false;
    var tempo = setTimeout(function () { decidiu = true; openBkPopup(); }, 700);
    buscar().then(function (o) {
      if (decidiu) return; clearTimeout(tempo);
      if (!o || !o.pacotes.length) { openBkPopup(); return; }
      aberto = montar(o); aberto._volta = volta;
      document.body.appendChild(aberto);
      document.body.classList.add('promo-lock');
      document.addEventListener('keydown', teclado, true);
      requestAnimationFrame(function () { requestAnimationFrame(function () { aberto && aberto.classList.add('is-on'); }); });
      aberto.querySelector('.promo-op, .promo-cta').focus({ preventScroll: true });
    });
  }
  return { reservar: reservar };
})();
