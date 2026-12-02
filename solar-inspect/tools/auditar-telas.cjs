// Navega pelo app (versão de demonstração, sem banco) em celular e desktop e mede o que costuma estragar a tela:
// rolagem lateral, campos da mesma linha desalinhados, alvos de toque pequenos, texto cortado e erros de JavaScript.
// Uso: npx vite build --mode artifact --outDir /tmp/demo --emptyOutDir && npx vite preview --mode artifact --outDir /tmp/demo --port 4180 &
//      node tools/auditar-telas.cjs [perfil=admin|gestor] [url=http://localhost:4180]
const { chromium } = require('playwright');
const PERFIL = process.argv[2] || 'admin', BASE = process.argv[3] || 'http://localhost:4180';
const ROTAS = ['/gestao', '/gestao/painel', '/gestao/unidades', '/gestao/vistorias', '/gestao/agenda', '/gestao/ocorrencias', '/admin', '/admin/propriedades', '/admin/checklists',
  '/admin/tipos', '/admin/presenca', '/admin/usuarios', '/admin/auditoria', '/admin/precos', '/admin/tarifas', '/admin/simulador', '/admin/pacotes', '/admin/site', '/app/unidades', '/app/historico', '/app/ocorrencias', '/conta/senha'];
const titulo = () => (document.querySelector("h1") || {}).textContent;
const medir = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[aria-hidden="true"]') && !e.closest('.sr-only'); };
  const out = { lateral: document.documentElement.scrollWidth - innerWidth, desalinhados: [], pequenos: [], cortados: [] };
  const campos = [...document.querySelectorAll('main input:not([type=checkbox]):not([type=radio]), main select, main textarea, main button[aria-haspopup="listbox"]')].filter(vis);
  const rects = campos.map((e) => ({ e, r: e.getBoundingClientRect() }));
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i].r, b = rects[j].r;
    const mesmaLinha = Math.abs((a.top + a.height / 2) - (b.top + b.height / 2)) < 30 && (a.right <= b.left + 1 || b.right <= a.left + 1);
    if (mesmaLinha && (Math.abs(a.top - b.top) > 2 || Math.abs(a.height - b.height) > 2) && a.height > 30 && b.height > 30 && a.height < 80 && b.height < 80)
      out.desalinhados.push(`${(rects[i].e.getAttribute('aria-label') || rects[i].e.textContent || rects[i].e.name || rects[i].e.type || '').trim().slice(0, 24)} (${Math.round(a.top)}) × ${(rects[j].e.getAttribute('aria-label') || rects[j].e.textContent || rects[j].e.name || rects[j].e.type || '').trim().slice(0, 24)} (${Math.round(b.top)})`);
  }
  for (const e of document.querySelectorAll('main button, main a, main [role=button], nav a, nav button')) {
    if (!vis(e)) continue; const r = e.getBoundingClientRect();
    if ((r.height < 36 || r.width < 36) && !(e.tagName === 'A' && getComputedStyle(e).display === 'inline' )) out.pequenos.push(`${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  for (const e of document.querySelectorAll('main *')) {
    if (!vis(e) || e.children.length > 0 && e.tagName !== 'BUTTON') continue;
    const s = getComputedStyle(e);
    if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && (s.overflowX === 'hidden' || s.textOverflow === 'ellipsis') && s.overflowX !== 'auto' && (e.textContent || '').trim().length > 3) out.cortados.push((e.textContent || '').trim().slice(0, 40));
  }
  return out;
};
(async () => {
  const b = await chromium.launch(); const erros = []; let ruim = 0; const vistas = new Set();
  for (const [w, h, nome] of [[390, 800, 'celular'], [1280, 800, 'desktop']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } }), p = await ctx.newPage();
    p.on('pageerror', (e) => erros.push(`${nome}: ${e.message.slice(0, 120)}`));
    await p.goto(BASE + '/login'); await p.waitForTimeout(600);
    await p.locator('input').first().fill(PERFIL); const pw = p.locator('input[type=password]'); if (await pw.count()) await pw.fill('qualquer123');
    await p.locator('button[type=submit]').click(); await p.waitForURL(/gestao|app/, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(800);
    for (const rota of ROTAS) {
      const ir = async (r) => { const l = p.locator(`a[href="${r}"]:visible`).first(); if (await l.count()) { await l.click(); return true; } return false; };
      if (!(await ir(rota))) { const raiz = '/' + rota.split('/')[1]; if (!(await ir(raiz))) await ir('/gestao'); await p.waitForTimeout(500); if (!(await ir(rota))) { console.log(`[${nome}] ${rota}\n   sem link para chegar aqui`); continue; } }
      await p.waitForTimeout(700);
      const o = await p.evaluate(medir), problemas = []; vistas.add(await p.evaluate(titulo));
      if (o.lateral > 0) problemas.push(`rolagem lateral ${o.lateral}px`);
      if (o.desalinhados.length) problemas.push('desalinhados: ' + [...new Set(o.desalinhados)].slice(0, 3).join(' | '));
      if (o.pequenos.length) problemas.push(`${o.pequenos.length} alvo(s) pequeno(s): ` + [...new Set(o.pequenos)].slice(0, 4).join(', '));
      if (o.cortados.length) problemas.push('texto cortado: ' + [...new Set(o.cortados)].slice(0, 3).join(' | '));
      if (problemas.length) { ruim++; console.log(`[${nome}] ${rota}\n   ${problemas.join('\n   ')}`); }
    }
    await ctx.close();
  }
  console.log(`telas distintas vistas: ${vistas.size}`);
  console.log(erros.length ? 'ERROS JS:\n' + [...new Set(erros)].join('\n') : 'sem erros de JavaScript');
  console.log(ruim ? `${ruim} tela(s) com algo a revisar` : 'nenhum problema encontrado');
  await b.close();
})();
