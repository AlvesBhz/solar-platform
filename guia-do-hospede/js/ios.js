/* ══════════════════════════════════════════════════════════
   iOS — comportamentos de "app nativo" (aditivo; nenhum outro
   script foi alterado):
   · divisor fino na barra superior só depois de rolar;
   · voltar com chevron (padrão iOS);
   · direção da transição (avançar empurra, voltar recua);
   · folha "Instalar o guia" (iPhone/iPad: passo a passo do
     Compartilhar; Android/Chrome: botão Instalar nativo).
   Carregado antes de app.js para que os ouvintes de clique e
   popstate rodem antes da navegação.
═══════════════════════════════════════════════════════════ */
'use strict';

(() => {
  /* Ícones novos embutidos (funcionam offline). Fonte: @iconify-json/solar (CC BY 4.0). */
  const C = customElements.get('iconify-icon');
  if (C && C.addCollection) {
    C.addCollection({ prefix: 'solar', width: 24, height: 24, icons: {"alt-arrow-left-linear": {"body": "<path fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"1.5\" d=\"M15 5L9 12L15 19\"/>"}, "share-linear": {"body": "<g fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-width=\"1.5\"><path d=\"M19.5 5.5C19.5 6.88071 18.3807 8 17 8C15.6193 8 14.5 6.88071 14.5 5.5C14.5 4.11929 15.6193 3 17 3C18.3807 3 19.5 4.11929 19.5 5.5Z\"/><path d=\"M14.5 18.5C14.5 17.1193 15.6193 16 17 16C18.3807 16 19.5 17.1193 19.5 18.5C19.5 19.8807 18.3807 21 17 21C15.6193 21 14.5 19.8807 14.5 18.5Z\"/><path d=\"M4.5 12C4.5 10.6193 5.61929 9.5 7 9.5C8.38071 9.5 9.5 10.6193 9.5 12C9.5 13.3807 8.38071 14.5 7 14.5C5.61929 14.5 4.5 13.3807 4.5 12Z\"/><path d=\"M9.09668 13.3628L14.9038 17.1374\"/><path d=\"M9.09668 10.6372L14.9039 6.86258\"/></g>"}, "add-square-linear": {"body": "<g fill=\"none\" stroke=\"currentColor\" stroke-linecap=\"round\" stroke-width=\"1.5\"><path d=\"M12 22C7.28595 22 4.92893 22 3.46447 20.5355C2 19.0711 2 16.714 2 12C2 7.28595 2 4.92893 3.46447 3.46447C4.92893 2 7.28595 2 12 2C16.714 2 19.0711 2 20.5355 3.46447C22 4.92893 22 7.28595 22 12C22 16.714 22 19.0711 20.5355 20.5355C19.0711 22 16.714 22 12 22Z\"/><path d=\"M15 12L12 12M12 12L9 12M12 12L12 9M12 12L12 15\"/></g>"}} });
  }

  const body = document.body;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  body.classList.toggle('is-standalone', standalone);

  /* ── Divisor da barra superior ao rolar ─────────────────── */
  let ticking = false;
  function syncTopbar() {
    ticking = false;
    const bar = document.querySelector('.screen.active .topbar');
    if (bar) bar.classList.toggle('is-scrolled', window.scrollY > 4);
  }
  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(syncTopbar); }
  }, { passive: true });

  /* ── Direção da transição ───────────────────────────────── */
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-back], [data-screen], [data-target], [onclick*="openScreen"]');
    if (!el) return;
    body.dataset.navDir = el.hasAttribute('data-back') ? 'back' : 'forward';
    requestAnimationFrame(syncTopbar);
  }, true);
  window.addEventListener('popstate', () => {
    body.dataset.navDir = 'back';
    requestAnimationFrame(syncTopbar);
  });

  /* ── Folha "Instalar o guia" ────────────────────────────── */
  const KEY = 'solar-guia-install-dismissed';
  const ua = navigator.userAgent;
  const isIOS = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  let deferredPrompt = null;

  function recentlyDismissed() {
    try {
      const t = Number(localStorage.getItem(KEY) || 0);
      return Date.now() - t < 7 * 24 * 3600 * 1000;
    } catch (e) { return false; }
  }

  function stepRow(icon, html) {
    return '<li><span class="step-ic"><iconify-icon icon="' + icon + '"></iconify-icon></span><span>' + html + '</span></li>';
  }

  function openSheet() {
    if (document.querySelector('.ios-sheet')) return;
    const lastFocus = document.activeElement;
    const scrim = document.createElement('div');
    scrim.className = 'ios-sheet-scrim';
    const sheet = document.createElement('div');
    sheet.className = 'ios-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'iosSheetTitle');

    const steps = isIOS
      ? '<ol>' +
          stepRow('solar:share-linear', 'Toque em <strong>Compartilhar</strong> na barra do navegador.') +
          stepRow('solar:add-square-linear', 'Escolha <strong>Adicionar à Tela de Início</strong>.') +
        '</ol>'
      : '';
    const primary = (!isIOS && deferredPrompt)
      ? '<button type="button" class="sheet-btn primary" data-sheet-install>Instalar o guia</button>'
      : '';

    sheet.innerHTML =
      '<div class="grabber" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<img src="assets/icons/apple-touch-icon-180.png" alt="" />' +
        '<div><h2 id="iosSheetTitle">Leve o guia na tela de início</h2>' +
        '<p class="sheet-sub">Abre como um app, em tela cheia, e funciona mesmo sem sinal na serra.</p></div>' +
      '</div>' + steps +
      '<div class="sheet-actions">' + primary +
        '<button type="button" class="sheet-btn ' + (primary ? 'plain' : 'primary') + '" data-sheet-close>' + (primary ? 'Agora não' : 'Entendi') + '</button>' +
      '</div>';

    body.append(scrim, sheet);
    requestAnimationFrame(() => { scrim.classList.add('open'); sheet.classList.add('open'); });
    const firstBtn = sheet.querySelector('button');
    if (firstBtn) firstBtn.focus({ preventScroll: true });

    function close() {
      try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* modo privado */ }
      scrim.classList.remove('open');
      sheet.classList.remove('open');
      document.removeEventListener('keydown', onKey);
      setTimeout(() => { scrim.remove(); sheet.remove(); }, 340);
      if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    }
    function onKey(e) { if (e.key === 'Escape') close(); }

    scrim.addEventListener('click', close);
    sheet.querySelector('[data-sheet-close]').addEventListener('click', close);
    const inst = sheet.querySelector('[data-sheet-install]');
    if (inst) inst.addEventListener('click', async () => {
      const p = deferredPrompt; deferredPrompt = null;
      close();
      if (p) { p.prompt(); try { await p.userChoice; } catch (e) { /* ignorado */ } }
    });
    document.addEventListener('keydown', onKey);
  }

  function maybeOffer() {
    if (standalone || recentlyDismissed()) return;
    if (!isIOS && !deferredPrompt) return;
    // Só depois que o hóspede entrou no guia (não na capa) e com calma.
    setTimeout(() => {
      if (!body.classList.contains('on-cover') && !document.querySelector('.ios-sheet')) openSheet();
    }, 4000);
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
  });

  // Oferece uma vez, na primeira saída da capa.
  let offered = false;
  document.addEventListener('click', () => {
    if (offered) return;
    setTimeout(() => {
      if (!offered && !body.classList.contains('on-cover')) { offered = true; maybeOffer(); }
    }, 0);
  });

  window.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.btn-back iconify-icon').forEach((ic) => ic.setAttribute('icon', 'solar:alt-arrow-left-linear'));
    syncTopbar();
  });
})();
