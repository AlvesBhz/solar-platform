/* Solar do Espinhaço — scripts do site (extraído dos <script> inline) */

/* ── REFRESH NO TOPO ──
   Complementa o script do <head>: garante o topo também depois que o
   navegador termina de carregar e quando a página volta do cache de
   "voltar/avançar" (iOS Safari). 'instant' evita a rolagem suave do
   html.scroll-smooth. */
(function () {
  function toTop() { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }
  toTop();
  window.addEventListener('load', toTop);
  window.addEventListener('pageshow', function (e) { if (e.persisted) toTop(); });
})();

/* ── LINKS INTERNOS (#secao) ──
   Rola até a seção sem gravar o #âncora no endereço — assim um
   refresh depois de usar o menu não pula para o meio da página. */
document.addEventListener('click', function (e) {
  var a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a || a.id === 'navLogoGroup') return;
  var id = a.getAttribute('href').slice(1);
  var target = id && document.getElementById(id);
  if (!target) return;
  e.preventDefault();
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

/* Experiências — Caderno de Campo da Serra */
/* ── EXPERIÊNCIAS · Caderno de Campo da Serra ── */
(function () {
  var track    = document.getElementById('expTrack');
  var btnPrev  = document.getElementById('expPrev');
  var btnNext  = document.getElementById('expNext');
  var counter  = document.getElementById('expCounter');
  var progress = document.getElementById('expProgress');
  if (!track || !btnPrev || !btnNext) return;

  var cards = track.querySelectorAll('.exp-card');
  var TOTAL = cards.length;
  var GAP   = 28; /* 1.75rem ≈ 28px */

  function cardWidth() {
    return cards[0] ? cards[0].offsetWidth + GAP : 300;
  }

  function currentIndex() {
    return Math.round(track.scrollLeft / cardWidth());
  }

  function updateUI() {
    var idx = currentIndex();
    var cur = String(Math.min(idx + 1, TOTAL)).padStart(2, '0');
    var tot = String(TOTAL).padStart(2, '0');
    counter.textContent = cur + ' — ' + tot;
    btnPrev.disabled = idx <= 0;
    btnNext.disabled = idx >= TOTAL - 1;
    if (progress) {
      var max = track.scrollWidth - track.clientWidth;
      var pct = max > 0 ? track.scrollLeft / max : 0;
      /* Mapeia 0→1/TOTAL até 1→1 para que o ponto de partida mostre a fatia do card 1 */
      var fill = (1 / TOTAL) + pct * ((TOTAL - 1) / TOTAL);
      progress.style.transform = 'scaleX(' + fill.toFixed(4) + ')';
    }
  }

  /* Setas */
  btnPrev.addEventListener('click', function () {
    track.scrollBy({ left: -cardWidth(), behavior: 'smooth' });
  });
  btnNext.addEventListener('click', function () {
    track.scrollBy({ left: cardWidth(), behavior: 'smooth' });
  });

  /* Teclado (quando o trilho está focado) */
  track.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { e.preventDefault(); track.scrollBy({ left:  cardWidth(), behavior: 'smooth' }); }
    if (e.key === 'ArrowLeft')  { e.preventDefault(); track.scrollBy({ left: -cardWidth(), behavior: 'smooth' }); }
  });

  /* Scroll listener */
  track.addEventListener('scroll', updateUI, { passive: true });

  /* Drag-to-scroll com inércia */
  var dragging = false, startX, startScroll, velX = 0, lastX, lastT, rafId;

  track.addEventListener('pointerdown', function (e) {
    dragging = true; startX = e.clientX; startScroll = track.scrollLeft;
    lastX = e.clientX; lastT = Date.now(); velX = 0;
    track.classList.add('is-dragging');
    track.setPointerCapture(e.pointerId);
    cancelAnimationFrame(rafId);
  });

  track.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var now = Date.now(), dt = now - lastT || 1;
    velX = (e.clientX - lastX) / dt;
    lastX = e.clientX; lastT = now;
    track.scrollLeft = startScroll - (e.clientX - startX);
  });

  function endDrag() {
    if (!dragging) return;
    dragging = false;
    track.classList.remove('is-dragging');
    (function glide() {
      if (Math.abs(velX) < 0.3) return;
      track.scrollLeft -= velX * 14;
      velX *= 0.88;
      rafId = requestAnimationFrame(glide);
    })();
  }
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);

  /* Previne click após drag */
  track.addEventListener('click', function (e) {
    if (Math.abs(track.scrollLeft - startScroll) > 6) e.stopPropagation();
  }, true);

  updateUI();
})();

/* ── ABERTURA · espera o que ela precisa para rodar lisa ──
   A coreografia (nome → frase, logo abrindo) começava no instante em
   que o script rodava. No celular isso coincide com o download da
   fonte e a decodificação da foto de tela cheia: o texto trocava de
   fonte no meio do fade e os primeiros quadros eram perdidos.
   Agora ela só começa quando fonte e foto estão prontas (ou após
   2,5 s, para nunca ficar presa numa rede ruim). */
var introReady = (function () {
  var img = document.querySelector('#hero img');
  var fonts = (document.fonts && document.fonts.ready) || Promise.resolve();
  var photo = (img && img.decode) ? img.decode().catch(function () {}) : Promise.resolve();
  var cap = new Promise(function (r) { setTimeout(r, 2500); });
  return Promise.race([Promise.all([fonts, photo]), cap]).then(function () {
    /* dois quadros de folga: deixa o navegador pintar antes de animar */
    return new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); });
  }).then(function () {
    document.documentElement.classList.add('intro-run');
  });
})();

/* ── HERO: título some, frase surge ── */
(function () {
  const title  = document.getElementById('heroTitle');
  const phrase = document.getElementById('heroPhrase');
  const scroll = document.getElementById('heroScroll');
  if (!title || !phrase) return;

  // fadeIn completa em 1.5 s (delay 0.3 + duração 1.2)
  // fade-out inicia imediatamente após
  introReady.then(function () { setTimeout(function () {

    // 1 · inicia fade-out gradual (9 s, apaga suavemente)
    title.classList.add('fade-out');
    if (scroll) scroll.style.opacity = '0';

    // 2 · texto some e frase surge aos ~4.1 s totais (2.6 s após fade-out iniciar)
    setTimeout(function () {
      title.style.display = 'none';
      phrase.classList.add('is-visible');
    }, 2600);

  }, 1500); });
})();

/* ── EXPLORAR (hero): toque/clique leva à primeira seção ── */
(function () {
  var btn = document.getElementById('heroScroll');
  var target = document.getElementById('dobra-2');
  if (!btn || !target) return;
  function go() { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  btn.addEventListener('click', go);
  btn.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
  });
})();

/* ── NAV: transparente no topo, pine glass ao rolar ── */
(function () {
  const nav = document.getElementById('siteNav');
  function onScroll() {
    nav.classList.toggle('is-scrolled', window.scrollY > 40);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll(); // estado inicial
})();

/* ── BOOKING DYNAMICS ── */
const Booking = (() => {
  const TODAY  = new Date(); TODAY.setHours(0,0,0,0);
  const MONTHS = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
                  'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const WDAYS  = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  // placeholders para evitar erros de referência das variáveis antigas
  const PT_M = MONTHS, EN_M = MONTHS, ES_M = MONTHS;
  const PT_D = WDAYS,  EN_D = WDAYS,  ES_D = WDAYS;

  /* ── Estado ── */
  let s = {
    checkin:   null,
    checkout:  null,
    adults:    2,
    children:  0,   // 5 a 8 anos
    older:     0,   // 9 a 13 anos
    babies:    0,   // até 4 anos
    active:    null,
    selecting: false,
    start:     null,
    hover:     null,
    cy: TODAY.getFullYear(),
    cm: TODAY.getMonth(),
    blocked:   [],
    aviso:     '',
  };

  /* helpers */
  const same = (a, b) => !!(a && b && a.getTime() === b.getTime());
  const fmt  = d => d ? I18N.date(d) : '';
  const nts  = () => (s.checkin && s.checkout)
    ? Math.round((s.checkout - s.checkin) / 864e5) : 0;

  /* ── Atualiza barra ── */
  function updateDisplays() {
    const ci = document.getElementById('checkinDisplay');
    const co = document.getElementById('checkoutDisplay');
    if (!ci || !co) return;
    ci.textContent = fmt(s.checkin)  || I18N.t('Selecionar data');
    co.textContent = fmt(s.checkout) || I18N.t('Selecionar data');
    const g = document.getElementById('guestsDisplay');
    if (g) {
      const parts = [`${s.adults} ${I18N.t(s.adults === 1 ? 'Adulto' : 'Adultos')}`];
      const kids = s.children + s.older + s.babies;
      if (kids) parts.push(`${kids} ${I18N.t(kids === 1 ? 'Criança' : 'Crianças')}`);
      g.textContent = parts.join(', ');
    }
    if (window.Disponibilidade) Disponibilidade.estadoMudou();
  }

  /* ── Fecha popovers ── */
  function close() {
    document.querySelectorAll('.bk-pop').forEach(p => p.remove());
    s.active    = null;
    s.selecting = false;
    s.start     = null;
    s.hover     = null;
  }

  /* ── Hover preview sem rebuild ── */
  function applyHover() {
    document.querySelectorAll('.bk-pop-cal .cal-d').forEach(cell => {
      const d = cell._date;
      cell.classList.remove('cal-prev', 'cal-prev-end');
      if (!d || !s.selecting || !s.start || !s.hover || s.hover <= s.start) return;
      if (d > s.start && d < s.hover) cell.classList.add('cal-prev');
      if (same(d, s.hover))           cell.classList.add('cal-prev', 'cal-prev-end');
    });
  }

  /* ── Seleciona data ── */
  function pickDay(date) {
    const D = window.Disponibilidade;
    if (!s.selecting) {
      if (D && D.noiteOcupada(date)) return;            // dia indisponível não vira check-in
      s.start     = date;
      s.selecting = true;
      s.checkin   = null;
      s.checkout  = null;
      s.hover     = null;
      updateDisplays();
      refresh();
    } else {
      if (date <= s.start) {
        s.start = date;
        s.hover = null;
        refresh();
      } else {
        const v = D ? D.saidaValida(s.start, date) : { ok: true };
        if (!v.ok) {
          if (v.motivo === 'min') { s.aviso = I18N.t('Mínimo de {n} noites para essas datas').replace('{n}', v.min); refresh(); }
          else if (v.motivo === 'pacote') {                 // datas de pacote: só as opções cadastradas
            const o = v.opcoes, d = o[0].dt_checkin.split('-');
            const f = o[0].dt_checkout.split('-');
            if (v.dentro) s.aviso = I18N.t('Datas de pacote: entrada em {d}').replace('{d}', d[2] + '/' + d[1]); else
            s.aviso = I18N.t('Datas de pacote: fique até {f} ou entre a partir de {d}').replace('{f}', f[2] + '/' + f[1]).replace('{d}', d[2] + '/' + d[1]);
            refresh();
          }
          else if (!D.noiteOcupada(date)) { s.start = date; s.hover = null; refresh(); }  // atravessa dia ocupado: recomeça daqui
          return;
        }
        s.checkin   = s.start;
        s.checkout  = date;
        s.selecting = false;
        s.start     = null;
        s.hover     = null;
        updateDisplays();
        refresh();
        setTimeout(close, 440);
      }
    }
  }

  /* ── Constrói calendário ── */
  function buildCal() {
    const firstWd = new Date(s.cy, s.cm, 1).getDay();
    const daysInM = new Date(s.cy, s.cm + 1, 0).getDate();
    const pop = document.createElement('div');
    pop.className = 'bk-pop bk-pop-cal';

    const hdr = document.createElement('div');
    hdr.className = 'cal-head';
    hdr.innerHTML = `
      <button class="cal-arrow" id="calPrev" type="button">
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>
      </button>
      <span class="cal-month">${I18N.months()[s.cm]} ${s.cy}</span>
      <button class="cal-arrow" id="calNext" type="button">
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg>
      </button>`;
    pop.appendChild(hdr);

    const wdRow = document.createElement('div');
    wdRow.className = 'cal-wdays';
    I18N.wdays().forEach(d => {
      const wd = document.createElement('div');
      wd.className = 'cal-wd';
      wd.textContent = d;
      wdRow.appendChild(wd);
    });
    pop.appendChild(wdRow);

    const grid = document.createElement('div');
    grid.className = 'cal-grid';

    for (let i = 0; i < firstWd; i++) {
      const e = document.createElement('div');
      e.className = 'cal-d cal-empty';
      grid.appendChild(e);
    }

    const addDay = (date, prox) => {
      const cell = document.createElement('div');
      cell.className  = 'cal-d' + (prox ? ' cal-next' : '');
      cell.textContent = date.getDate();
      if (prox && date.getDate() === 1) cell.dataset.mes = I18N.months()[date.getMonth()].slice(0, 3);
      cell._date = date;

      const isPast = date < TODAY;
      const isBlk  = s.blocked.some(b => same(b, date));

      if (isPast || isBlk) {
        cell.classList.add(isBlk ? 'cal-blocked' : 'cal-off');
      } else {
        if (same(date, TODAY)) cell.classList.add('cal-today');

        if (!s.selecting) {
          const isCi  = same(date, s.checkin);
          const isCo  = same(date, s.checkout);
          const inRng = s.checkin && s.checkout && date > s.checkin && date < s.checkout;
          if (isCi || isCo) {
            cell.classList.add('cal-sel');
            if (isCi && s.checkout) cell.classList.add('cal-rs');
            if (isCo && s.checkin)  cell.classList.add('cal-re');
          }
          if (inRng) cell.classList.add('cal-range');
        }

        if (s.selecting && same(date, s.start)) cell.classList.add('cal-sel');

        cell.addEventListener('mouseenter', () => {
          if (!s.selecting) return;
          s.hover = date;
          applyHover();
        });
        cell.addEventListener('click', e => {
          e.stopPropagation();
          pickDay(date);
        });
      }
      grid.appendChild(cell);
    };
    for (let day = 1; day <= daysInM; day++) addDay(new Date(s.cy, s.cm, day), false);
    /* Dias do mês seguinte no fim da grade: completa a última semana e, com a entrada escolhida nos últimos
       dias do mês, mostra mais uma semana para escolher a saída sem virar a página. */
    const usadas = firstWd + daysInM;
    let extra = (7 - usadas % 7) % 7;
    if (s.selecting && s.start && s.start.getFullYear() === s.cy && s.start.getMonth() === s.cm && daysInM - s.start.getDate() < 10) extra += 7;
    for (let i = 1; i <= extra; i++) addDay(new Date(s.cy, s.cm + 1, i), true);
    pop.appendChild(grid);

    pop.addEventListener('mouseleave', () => {
      if (!s.selecting) return;
      s.hover = null;
      applyHover();
    });

    const footer = document.createElement('div');
    footer.className = 'cal-footer';
    const n = nts();
    if (n > 0 && !s.selecting) {
      const ni = document.createElement('span');
      ni.className = 'cal-nights';
      ni.textContent = `${n} ${I18N.t(n === 1 ? 'noite' : 'noites')}`;
      footer.appendChild(ni);
      const cl = document.createElement('button');
      cl.className = 'cal-clear'; cl.type = 'button'; cl.textContent = I18N.t('Limpar');
      cl.addEventListener('click', e => {
        e.stopPropagation();
        s.checkin = null; s.checkout = null;
        s.selecting = false; s.start = null; s.hover = null;
        updateDisplays(); refresh();
      });
      footer.appendChild(cl);
    } else {
      const hint = document.createElement('span');
      hint.className = 'cal-hint';
      hint.textContent = s.aviso || I18N.t(s.selecting ? 'Selecione a data de saída' : 'Selecione o período desejado');
      if (s.aviso) hint.classList.add('cal-aviso');
      s.aviso = '';
      footer.appendChild(hint);
    }
    pop.appendChild(footer);
    if (window.Disponibilidade) Disponibilidade.precosNoCalendario(pop, s.cy, s.cm);
    return pop;
  }

  function refresh() {
    const old = document.querySelector('.bk-pop-cal');
    if (!old) return;
    const savedLeft = old.style.left;
    const cal = buildCal();
    if (savedLeft) cal.style.left = savedLeft;
    old.replaceWith(cal);
    attachCalNav();
  }

  function attachCalNav() {
    const p = document.getElementById('calPrev');
    const n = document.getElementById('calNext');
    if (p) p.addEventListener('click', e => {
      e.stopPropagation(); s.cm--; if (s.cm < 0) { s.cm = 11; s.cy--; } refresh();
    });
    if (n) n.addEventListener('click', e => {
      e.stopPropagation(); s.cm++; if (s.cm > 11) { s.cm = 0; s.cy++; } refresh();
    });
  }

  /* ── Hóspedes ──
     Capacidade da Casa do Mirante (mesmas regras do banco, tabela UNIDADE):
     até 2 adultos (14+ anos) e até 2 crianças somadas (sofá-cama), de qualquer idade.
     Criança paga um percentual do valor por pessoa da diária: 9 a 13 anos 100%, 5 a 8 anos 30%,
     até 4 anos não paga (mas ocupa vaga). */
  const CAPACIDADE = { adultos: 2, criancas: 2 };
  function buildGuests() {
    const pop = document.createElement('div');
    pop.className = 'bk-pop bk-pop-guests';
    const rows = {};
    const limite = {
      adults:   () => ({ min: 1, max: CAPACIDADE.adultos }),
      older:    () => ({ min: 0, max: CAPACIDADE.criancas - s.children - s.babies }),
      children: () => ({ min: 0, max: CAPACIDADE.criancas - s.older - s.babies }),
      babies:   () => ({ min: 0, max: CAPACIDADE.criancas - s.older - s.children }),
    };
    function sync() {
      Object.keys(rows).forEach(key => {
        const { min, max } = limite[key]();
        rows[key].querySelector(`#gn-${key}`).textContent = s[key];
        rows[key].querySelector(`#gm-${key}`).disabled = s[key] <= min;
        rows[key].querySelector(`#gp-${key}`).disabled = s[key] >= max;
      });
      updateDisplays();
    }
    function row(label, sub, key) {
      const r = document.createElement('div'); r.className = 'gst-row';
      r.innerHTML = `
        <div>
          <div class="gst-title">${label}</div>
          <div class="gst-sub">${sub}</div>
        </div>
        <div class="gst-ctrl">
          <button class="gst-btn" id="gm-${key}" type="button" aria-label="−">−</button>
          <span class="gst-n" id="gn-${key}">${s[key]}</span>
          <button class="gst-btn" id="gp-${key}" type="button" aria-label="+">+</button>
        </div>`;
      r.querySelector(`#gm-${key}`).addEventListener('click', e => {
        e.stopPropagation();
        if (s[key] > limite[key]().min) { s[key]--; sync(); }
      });
      r.querySelector(`#gp-${key}`).addEventListener('click', e => {
        e.stopPropagation();
        if (s[key] < limite[key]().max) { s[key]++; sync(); }
      });
      rows[key] = r;
      return r;
    }
    // faixas de idade e percentuais vêm do banco (Inspect › Tarifa); sem resposta, as de sempre
    const D = window.Disponibilidade, fx = (k, padrao) => (D && D.rotuloFaixa ? D.rotuloFaixa(k) : I18N.t(padrao));
    pop.appendChild(row(I18N.t('Adultos'),  fx('adults', '14+ anos'),  'adults'));
    pop.appendChild(row(I18N.t('Crianças'), fx('older', '9 a 13 anos · 100%'), 'older'));
    pop.appendChild(row(I18N.t('Crianças'), fx('children', '5 a 8 anos · 30%'), 'children'));
    pop.appendChild(row(I18N.t('Crianças'), fx('babies', 'até 4 anos · não paga'), 'babies'));
    const nota = document.createElement('div'); nota.className = 'gst-note';
    nota.textContent = I18N.t('Criança paga um percentual do valor por pessoa da diária. Máximo: 2 adultos e 2 crianças.');
    pop.appendChild(nota);
    sync();
    return pop;
  }

  /* ── API pública ── */
  function open(type) {
    if (s.active === type) { close(); return; }
    close();
    s.active = type;
    const anchor = document.getElementById('bookingAnchor');
    if (type === 'checkin' || type === 'checkout') {
      s.hover = null;
      if (type === 'checkout' && s.checkin) {
        s.start     = s.checkin;
        s.selecting = true;
        s.cy = s.checkin.getFullYear();
        s.cm = s.checkin.getMonth();
      } else {
        s.start     = null;
        s.selecting = false;
        s.cy = TODAY.getFullYear();
        s.cm = TODAY.getMonth();
      }
      const cal = buildCal();
      anchor.appendChild(cal);
      const field = anchor.querySelector('[data-field="' + type + '"]');
      if (field) cal.style.left = field.offsetLeft + 'px';
      attachCalNav();
    } else {
      anchor.appendChild(buildGuests());
    }
  }

  document.addEventListener('click', e => {
    if (!s.active) return;
    const pop = document.querySelector('.bk-pop');
    const bar = document.getElementById('bookingBar');
    if (pop && !pop.contains(e.target) && bar && !bar.contains(e.target)) close();
  });

  updateDisplays();
  return { open, close, updateDisplays, getState: () => s };
})();

/* ── LANGUAGE COMBO BOX ── */
window._lang = 'pt'; // padrão: português

function setLang(l) {
  // traduz todos os textos estáticos da página (js/i18n.js)
  I18N.apply(l);
  l = I18N.lang();
  window._lang = l;
  document.querySelectorAll('.lang-inline-btn').forEach(btn => {
    const on = btn.dataset.lang === l;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on);
  });
  // atualiza label do trigger
  const label = document.getElementById('langComboLabel');
  if (label) label.textContent = l.toUpperCase();
  // mostra apenas os idiomas que NÃO estão selecionados
  document.querySelectorAll('.lang-combo-option').forEach(opt => {
    opt.style.display = opt.dataset.lang === l ? 'none' : 'flex';
  });
  // textos gerados por script: fecha o calendário aberto (ele é
  // redesenhado no novo idioma ao reabrir) e refaz barra e filtro
  Booking.close();
  Booking.updateDisplays();
  if (window.refreshFilterLabel) window.refreshFilterLabel();
  if (window.Disponibilidade) Disponibilidade.idiomaMudou();
}

// inicializa no idioma escolhido na última visita (padrão: PT)
document.addEventListener('DOMContentLoaded', () => setLang(I18N.saved()));

/* hover inline do botão Reservar */
(function () {
  const btn = document.getElementById('navReserveBtn');
  if (!btn) return;
  btn.addEventListener('mouseenter', () => {
    btn.style.background    = 'rgba(255,255,255,0.18)';
    btn.style.borderColor   = 'rgba(255,255,255,0.38)';
    btn.style.transform     = 'translateY(-2px)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.background    = 'rgba(255,255,255,0.10)';
    btn.style.borderColor   = 'rgba(255,255,255,0.22)';
    btn.style.transform     = 'translateY(0)';
  });
})();

/* ── LANG INLINE · estado ativo ── */
(function () {
  const btns = document.querySelectorAll('.lang-inline-btn');
  btns.forEach(btn => btn.addEventListener('click', () => {
    btns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  }));
})();

/* ── SITE MENU (burger toggle) ── */
(function () {
  const burger = document.getElementById('menuBurger');
  const menu   = document.getElementById('siteMenu');

  function openMenu() {
    menu.classList.add('is-open');
    burger.classList.add('is-open');
    burger.setAttribute('aria-expanded', 'true');
  }
  function closeMenu() {
    menu.classList.remove('is-open');
    burger.classList.remove('is-open');
    burger.setAttribute('aria-expanded', 'false');
  }

  burger.addEventListener('click', () =>
    menu.classList.contains('is-open') ? closeMenu() : openMenu()
  );
  menu.querySelectorAll('a').forEach(l => l.addEventListener('click', closeMenu));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

  /* Fecha automaticamente ao retirar o mouse da zona do menu */
  const menuZone = document.getElementById('menuZone');
  if (menuZone) menuZone.addEventListener('mouseleave', closeMenu);
})();

/* ── SCROLL REVEAL ── */
const io = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      const delay = parseFloat(entry.target.dataset.delay || 0);
      setTimeout(() => entry.target.classList.add('visible'), delay * 1000);
      io.unobserve(entry.target);
    }
  });
}, { threshold: 0.1 });

document.querySelectorAll('.reveal, .reveal-left, .reveal-scale').forEach((el, i) => {
  el.dataset.delay = (i % 5) * 0.08;
  io.observe(el);
});

/* ── CHALÉ MOSAIC REVEAL ── */
(function () {
  const heads = document.querySelectorAll('.chale-head-reveal');
  const wraps = document.querySelectorAll('.chale-wrap');

  const io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      var delay = parseInt(entry.target.dataset.chaleDelay || '0', 10);
      setTimeout(function () {
        entry.target.classList.add('is-visible');
      }, delay);
      io.unobserve(entry.target);
    });
  }, { threshold: 0.06, rootMargin: '0px 0px -60px 0px' });

  heads.forEach(function (el) { io.observe(el); });
  wraps.forEach(function (el) { io.observe(el); });
})();

/* ── NAV LOGO INTRO ANIMATION ── */
(function () {
  const nav      = document.getElementById('siteNav');
  const disc     = document.getElementById('navLogoDisc');
  const expand   = document.getElementById('navLogoExpand');
  const wordmark = document.getElementById('navLogoWordmark');
  const menuZone = document.getElementById('menuZone');
  const navRight = document.getElementById('navRight');
  if (!disc || !expand || !menuZone || !navRight) return;

  var group = disc.parentElement;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var opened = false;

  /* Estado inicial: só o disco visível, centrado */
  disc.style.opacity = '0';
  menuZone.style.opacity = '0';
  menuZone.style.transition = 'none';
  menuZone.style.pointerEvents = 'none';
  navRight.style.opacity = '0';
  navRight.style.transition = 'none';
  navRight.style.pointerEvents = 'none';

  /* Fase 1 · 0 → 1.2s: disco + menu + direita surgem juntos.
     Espera a fonte do logo (no máx. 1,2 s): com ela a largura do nome é
     definitiva e o disco já aparece no lugar certo, sem reajuste. */
  var fontsOrCap = Promise.race([
    (document.fonts && document.fonts.ready) || Promise.resolve(),
    new Promise(function (r) { setTimeout(r, 1200); })
  ]);
  fontsOrCap.then(function () { setTimeout(function () {
    park();
    disc.style.transition = 'opacity 1.2s ease';
    disc.style.opacity = '1';
    menuZone.style.transition = 'opacity 1.2s ease';
    menuZone.style.opacity = '1';
    menuZone.style.pointerEvents = 'auto';
    navRight.style.transition = 'opacity 1.2s ease';
    navRight.style.opacity = '1';
    navRight.style.pointerEvents = 'auto';
  }, 80); });

  /* Fases 3+4 · 4.1s após o início da abertura: o disco desliza para a
     esquerda e o nome aparece ao lado.

     Antes, neste instante o script alargava o logo (mudança de layout),
     media posições e ligava transições — tudo no mesmo momento em que o
     título do hero é removido e a frase entra. No celular esses quadros
     se perdiam e o disco "pulava".

     Agora o logo já nasce na largura final, com o nome invisível, e o
     disco é só deslocado até o centro por transform. A animação não
     mexe em layout: são apenas transform e opacity, que rodam fora da
     thread principal (Web Animations API). */
  expand.style.maxWidth = '240px';            /* largura final desde o início */

  /* distância entre onde o disco fica (esquerda do grupo) e o centro do grupo */
  function centerOffset() {
    var prev = disc.style.transform;
    disc.style.transform = 'none';
    var g = group.getBoundingClientRect(), d = disc.getBoundingClientRect();
    disc.style.transform = prev;
    return (g.left + g.width / 2) - (d.left + d.width / 2);
  }
  function park() { if (!opened) disc.style.transform = 'translateX(' + centerOffset() + 'px)'; }
  park();
  window.addEventListener('resize', park);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(park);

  function openLogo() {
    var dx = centerOffset();
    opened = true;
    window.removeEventListener('resize', park);
    function settle() {
      disc.style.transform = '';
      expand.style.opacity = '1';
      if (wordmark) wordmark.style.transform = 'translateX(0)';
    }
    if (!disc.animate) { settle(); return; }

    /* "Reduzir Movimento" ligado: sem deslize — a logo some suavemente
       com o disco no centro e reaparece completa (disco + nome) */
    if (reduced) {
      var out = group.animate([{ opacity: 1 }, { opacity: 0 }],
        { duration: 450, easing: 'ease-in', fill: 'forwards' });
      out.finished.then(function () {
        settle();
        group.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 900, easing: 'ease-out' });
        out.cancel();
      });
      return;
    }
    settle();

    var ease = 'cubic-bezier(0.65, 0, 0.35, 1)';
    disc.animate(
      [{ transform: 'translateX(' + dx + 'px)' }, { transform: 'translateX(0)' }],
      { duration: 1000, easing: ease, fill: 'backwards' });
    expand.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      { duration: 800, delay: 300, easing: 'ease', fill: 'backwards' });
    if (wordmark) wordmark.animate(
      [{ transform: 'translateX(-10px)' }, { transform: 'translateX(0)' }],
      { duration: 900, delay: 300, easing: ease, fill: 'backwards' });
  }

  introReady.then(function () {
    /* +120 ms: não disputa o mesmo quadro da troca título → frase */
    setTimeout(function () { requestAnimationFrame(openLogo); }, 4220);
  });

  /* Fase 5 · 6.5s: sincroniza estado de scroll */
  setTimeout(function () {
    nav.classList.toggle('is-scrolled', window.scrollY > 40);
  }, 6500);
})();

/* ── BOOKING POPUP ── */
/* o que está atrás da barra (centro da tela) é claro? sobe até achar um fundo opaco e mede a luminância */
function fundoClaro() {
  var el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight * 0.3);
  for (; el && el !== document.documentElement; el = el.parentElement) {
    if (el.tagName === 'IMG' || el.tagName === 'VIDEO' || getComputedStyle(el).backgroundImage !== 'none') return false;
    var m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
    if (m && (m.length < 4 || +m[3] > 0.5)) return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 > 0.55;
  }
  return true;
}
function openBkPopup(e) {
  if (e) e.stopPropagation();
  var pop = document.getElementById('bkPopup');
  pop.classList.toggle('bk-claro', fundoClaro());
  pop.classList.add('is-open');
  if (!document.body.classList.contains('bk-lock')) {
    window._bkY = window.scrollY;
    document.body.style.top = '-' + window._bkY + 'px';
    document.body.classList.add('bk-lock');
  }
  Booking.updateDisplays();
}
function closeBkPopup() {
  document.getElementById('bkPopup').classList.remove('is-open');
  if (document.body.classList.contains('bk-lock')) {
    document.body.classList.remove('bk-lock');
    document.body.style.top = '';
    window.scrollTo({ top: window._bkY || 0, behavior: 'instant' });
  }
  if (window.Disponibilidade) Disponibilidade.esconder();
  Booking.close();
}
document.addEventListener('click', function(e) {
  var popup = document.getElementById('bkPopup');
  if (!popup || !popup.classList.contains('is-open')) return;
  // Se o target foi removido do DOM (ex: célula do calendário ao fechar),
  // o clique foi dentro do popup — não fechar.
  if (!e.target.isConnected) return;
  var bar = document.getElementById('bookingBar');
  var res = document.getElementById('bkResult');
  if (res && res.classList.contains('is-on')) return;   /* com resultado na tela, só fecha pelo X */
  var ag = document.getElementById('bkAgain');
  if (ag && ag.contains(e.target)) return;               /* a seta de pesquisar de novo não fecha a janela */
  if (bar && !bar.contains(e.target) && !(res && res.contains(e.target))) closeBkPopup();
});
document.addEventListener('keydown', function(e) { if (e.key === 'Escape') closeBkPopup(); });

/* ── ARRASTAR PARA O LADO nos carrosséis (dedo ou mouse) ── */
function arrastarSlides(container, prox, ant) {
  var x0 = 0, y0 = 0, ativo = false, moveu = false;
  container.style.touchAction = 'pan-y';          // rolagem vertical continua normal
  container.style.userSelect = 'none';
  container.addEventListener('dragstart', function (e) { e.preventDefault(); });   // não arrasta a imagem em si
  container.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button')) return;
    ativo = true; moveu = false; x0 = e.clientX; y0 = e.clientY;
    window.addEventListener('pointerup', fim, { once: true });
    window.addEventListener('pointercancel', cancela, { once: true });
  });
  function cancela() { ativo = false; window.removeEventListener('pointerup', fim); }
  function fim(e) {
    if (!ativo) return; ativo = false;
    window.removeEventListener('pointercancel', cancela);
    var dx = e.clientX - x0, dy = e.clientY - y0;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      moveu = true;
      if (dx < 0) prox(); else ant();
    }
  }
  // depois de arrastar, o clique que o navegador dispara não pode passar para a próxima foto
  container.addEventListener('click', function (e) {
    if (moveu) { moveu = false; e.stopPropagation(); e.preventDefault(); }
  }, true);
}

/* ── Carrosséis: só a primeira foto carrega com a página; as outras, quando o carrossel aparece e uma de cada vez ── */
function carregarSlide(sl) {
  if (!sl) return;
  sl.querySelectorAll('source[data-srcset]').forEach(function (x) { x.srcset = x.getAttribute('data-srcset'); x.removeAttribute('data-srcset'); });
  sl.querySelectorAll('img[data-src]').forEach(function (i) { i.src = i.getAttribute('data-src'); i.removeAttribute('data-src'); });
}
/** Liga o carrossel à tela: segunda foto ao chegar perto, a próxima antes de cada troca; fora da tela não avança nem baixa. */
function slidesPreguicosos(container, slides, atual) {
  var visivel = false;
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (es) {
      visivel = es[0].isIntersecting;
      if (visivel) carregarSlide(slides[(atual() + 1) % slides.length]);
    }, { rootMargin: '300px 0px' }).observe(container);
  } else { visivel = true; slides.forEach(carregarSlide); }
  return { visivel: function () { return visivel; }, preparar: function (i) { carregarSlide(slides[i]); carregarSlide(slides[(i + 1) % slides.length]); } };
}

/* ── D2 SLIDESHOWS — escopo por container (suporta múltiplas seções) ── */
(function () {
  document.querySelectorAll('.d2-slideshow').forEach(function (container) {
    var slides = container.querySelectorAll('.d2-slide');
    var dots   = container.querySelectorAll('.d2-dot');
    if (slides.length < 2) return;
    var current = 0;
    var timer;
    var lazy = slidesPreguicosos(container, slides, function () { return current; });
    function goTo(idx) {
      slides[current].classList.remove('is-active');
      if (dots[current]) dots[current].classList.remove('is-active');
      current = (idx + slides.length) % slides.length;
      lazy.preparar(current);
      slides[current].classList.add('is-active');
      if (dots[current]) dots[current].classList.add('is-active');
    }
    function startTimer() {
      clearInterval(timer);
      timer = setInterval(function () { if (lazy.visivel()) goTo(current + 1); }, 5000);
    }
    dots.forEach(function (dot, i) {
      dot.addEventListener('click', function () { goTo(i); startTimer(); });
    });
    // tocar na foto passa para a próxima (os pontinhos continuam escolhendo a foto)
    container.style.cursor = 'pointer';
    container.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      goTo(current + 1); startTimer();
    });
    arrastarSlides(container, function () { goTo(current + 1); startTimer(); }, function () { goTo(current - 1); startTimer(); });
    startTimer();
  });
})();

/* ── CHALÉ SLIDESHOWS — controlador independente por container ── */
(function () {
  document.querySelectorAll('.chale-slideshow').forEach(function (container) {
    var slides = container.querySelectorAll('.chale-slide');
    var dots   = container.querySelectorAll('.chale-dot-main');
    if (slides.length < 2) return;
    var current = 0;
    var timer;
    var lazy = slidesPreguicosos(container, slides, function () { return current; });

    function goTo(idx) {
      slides[current].classList.remove('is-active');
      if (dots[current]) dots[current].classList.remove('is-active');
      current = (idx + slides.length) % slides.length;
      lazy.preparar(current);
      slides[current].classList.add('is-active');
      if (dots[current]) dots[current].classList.add('is-active');
    }

    function startTimer() {
      clearInterval(timer);
      timer = setInterval(function () { if (lazy.visivel()) goTo(current + 1); }, 6000);
    }

    dots.forEach(function (dot, i) {
      dot.addEventListener('click', function () { goTo(i); startTimer(); });
    });
    // tocar na foto passa para a próxima (os pontinhos continuam escolhendo a foto)
    container.style.cursor = 'pointer';
    container.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      goTo(current + 1); startTimer();
    });
    arrastarSlides(container, function () { goTo(current + 1); startTimer(); }, function () { goTo(current - 1); startTimer(); });

    startTimer();
  });
})();

/* CTA final — parallax, reveals e filtro de Passeios Privativos */
/* ── Abertura: o pulso da foto só roda enquanto a abertura está na tela (economiza GPU e bateria) ── */
(function () {
  var h = document.getElementById('hero'), img = h && h.querySelector('img');
  if (!img || !('IntersectionObserver' in window)) return;
  new IntersectionObserver(function (es) { img.style.animationPlayState = es[0].isIntersecting ? 'running' : 'paused'; }, { threshold: 0 }).observe(h);
})();

/* ── Foto de fundo do fim da página: só baixa quando a seção está perto (não pesa na abertura) ── */
(function () {
  var bg = document.getElementById('ctaBg');
  if (!bg) return;
  var ligar = function () { bg.classList.add('bg-ok'); };
  if (!('IntersectionObserver' in window)) return ligar();
  var o = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { ligar(); o.disconnect(); } }, { rootMargin: '900px 0px' });
  o.observe(document.getElementById('cta-final') || bg);
})();

/* ── PARALLAX: move fundo da serra no scroll ── */
(function () {
  const bg  = document.getElementById('ctaBg');
  const sec = document.getElementById('cta-final');
  if (!bg || !sec || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // celular / tablet: sem parallax por script (ver style.css · EFEITOS FLUIDOS)
  if (window.matchMedia('(max-width: 1024px), (hover: none)').matches) return;
  let ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      const rect     = sec.getBoundingClientRect();
      const progress = -rect.top / (window.innerHeight + rect.height);
      bg.style.transform = 'scale(1.12) translateY(' + (progress * 8) + '%)';
      ticking = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();

/* ── REVEAL · Passeios Privativos ── */
(function () {
  var sec = document.getElementById('passeios-priv');
  if (!sec) return;
  var obs = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { e.target.classList.add('sv'); obs.unobserve(e.target); }
    });
  }, { threshold: 0.08 });
  ['sxEyebrow','sxHeading','sxSubtext'].forEach(function (id) {
    var el = document.getElementById(id); if (el) obs.observe(el);
  });
  sec.querySelectorAll('.sx-card__heading, .sx-card__subheading, .sx-card__excerpt, .sx-card__action-link')
     .forEach(function (el) { obs.observe(el); });
})();

/* ── FILTRO · Passeios Privativos ── */
(function () {
  var wrap = document.getElementById('sxFilterWrap');
  var btn  = document.getElementById('sxFilterBtn');
  var grid = document.getElementById('sxCardsGrid');
  if (!wrap || !btn || !grid) return;

  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    var open = wrap.classList.toggle('is-open');
    btn.setAttribute('aria-expanded', open);
  });
  document.addEventListener('click', function () {
    wrap.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
  });

  /* rótulo do botão no idioma atual — guarda o nome em português de
     cada opção para poder traduzi-lo a qualquer momento */
  wrap.querySelectorAll('.sx-filter-item').forEach(function (item) {
    item.dataset.pt = item.textContent.trim();
  });
  window.refreshFilterLabel = function () {
    var filter = wrap.dataset.filter || 'todos';
    var item = wrap.querySelector('.sx-filter-item[data-filter="' + filter + '"]');
    var pt = (filter === 'todos' || !item) ? 'Filtrar por tipo' : item.dataset.pt;
    btn.textContent = I18N.t(pt) + ' +';
  };

  wrap.querySelectorAll('.sx-filter-item').forEach(function (item) {
    item.addEventListener('click', function () {
      var filter = item.dataset.filter;
      wrap.querySelectorAll('.sx-filter-item').forEach(function (i) { i.classList.remove('is-active'); });
      item.classList.add('is-active');
      wrap.dataset.filter = filter;
      window.refreshFilterLabel();
      grid.querySelectorAll('.sx-card').forEach(function (card) {
        card.style.display = (filter === 'todos' || card.dataset.type === filter) ? '' : 'none';
      });
      wrap.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
    });
  });
})();

/* ── REVEAL EM CASCATA: eyebrow → headline → sub ── */
(function () {
  const ids = ['ctaEyebrow', 'ctaHeadline', 'ctaSub'];
  const obs = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        obs.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  ids.forEach(function (id) {
    const el = document.getElementById(id);
    if (el) obs.observe(el);
  });
})();
