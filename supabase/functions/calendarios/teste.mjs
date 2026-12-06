// Testa a função "calendarios" (handler.ts e ical.ts) contra um PostgreSQL de TESTE com todas as migrações (veja testar.sh).
// Uso (Node 22+, na pasta com `npm i pg`): PGDATABASE=calendarios_teste node --experimental-strip-types teste.mjs
// Nunca aponte para o banco de produção. O Booking e o Airbnb são simulados: nenhuma chamada sai para a internet.
import pg from 'pg';
import { criarHandler, baixar, LINK_PERMITIDO } from './handler.ts';
import { lerIcal, montarIcal } from './ical.ts';

const c = new pg.Client({ host: process.env.PGHOST ?? '/tmp', port: Number(process.env.PGPORT ?? 5550), database: process.env.PGDATABASE ?? 'calendarios_teste', user: process.env.PGUSER ?? 'postgres' });
await c.connect();
pg.types.setTypeParser(1082, (v) => v);  // datas como 'AAAA-MM-DD', igual ao PostgREST
await c.query('set search_path = "SE", extensions, public');
let falhas = 0;
const ok = (nome, cond, extra = '') => { console.log((cond ? 'ok   ' : 'FALHOU ') + nome + (extra ? ' · ' + extra : '')); if (!cond) falhas++; };
const banco = {
  async rpc(nome, args) {
    const chaves = Object.keys(args);
    const sql = `select * from "SE".${nome}(${chaves.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
    try { const r = await c.query(sql, chaves.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]))); return { data: r.rows, error: null }; }
    catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
  },
};
const iso = (d) => d.toISOString().slice(0, 10);
const hoje = new Date(); const mais = (n) => iso(new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() + n)));
const compacto = (s) => s.replace(/-/g, '');

// ── 1. leitura do iCal
const booking = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Booking.com//EN', 'BEGIN:VEVENT', 'UID:bk-1', `DTSTART;VALUE=DATE:${compacto(mais(20))}`, `DTEND;VALUE=DATE:${compacto(mais(23))}`, 'SUMMARY:CLOSED - Not available', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:bk-2', `DTSTART;VALUE=DATE:${compacto(mais(40))}`, `DTEND;VALUE=DATE:${compacto(mais(42))}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
let ev = lerIcal(booking);
ok('iCal do Booking: 2 períodos de dia inteiro', ev.length === 2 && ev[0].uid === 'bk-1' && ev[0].ini === mais(20) && ev[0].fim === mais(23) && ev[1].fim === mais(42));
const airbnb = ['BEGIN:VCALENDAR', 'PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `DTSTART;VALUE=DATE:${compacto(mais(60))}`, `DTEND;VALUE=DATE:${compacto(mais(63))}`, 'UID:6fd1a2b7e0-ab12@airbnb.com',
  'DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/HMXXXX', ' \\nPhone Number (Last 4 Digits): 1234', 'SUMMARY:Reserved', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
ev = lerIcal(airbnb);
ok('iCal do Airbnb (fim de linha \\n, descrição com linha dobrada): 1 período e o texto da descrição não atrapalha', ev.length === 1 && ev[0].uid === '6fd1a2b7e0-ab12@airbnb.com' && ev[0].ini === mais(60) && ev[0].fim === mais(63));
ev = lerIcal(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:t1\nDTSTART:${compacto(mais(10))}T150000Z\nDTEND:${compacto(mais(12))}T110000Z\nEND:VEVENT\nBEGIN:VEVENT\nUID:t2\nDTSTART;TZID=America/Sao_Paulo:${compacto(mais(30))}T150000\nEND:VEVENT\nBEGIN:VEVENT\nUID:t3\nDTSTART;VALUE=DATE:${compacto(mais(50))}\nDURATION:P3D\nEND:VEVENT\nEND:VCALENDAR`);
ok('data com hora vira só a data; sem fim = 1 noite; duração P3D = 3 noites', ev.length === 3 && ev[0].ini === mais(10) && ev[0].fim === mais(12) && ev[1].fim === mais(31) && ev[2].fim === mais(53));
ev = lerIcal(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:c1\nSTATUS:CANCELLED\nDTSTART;VALUE=DATE:${compacto(mais(10))}\nEND:VEVENT\nBEGIN:VEVENT\nUID:c2\nDTSTART;VALUE=DATE:20271340\nEND:VEVENT\nBEGIN:VEVENT\nUID:c3\nSUMMARY:sem data\nEND:VEVENT\nEND:VCALENDAR`);
ok('evento cancelado, com data impossível ou sem data é ignorado', ev.length === 0);
ev = lerIcal(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:${compacto(mais(10))}\nDTEND;VALUE=DATE:${compacto(mais(10))}\nEND:VEVENT\nEND:VCALENDAR`);
ok('sem UID e com fim igual ao início: ganha UID próprio e 1 noite', ev.length === 1 && ev[0].uid.startsWith('semuid-') && ev[0].fim === mais(11));
let erro = ''; try { lerIcal('<html>Acesso negado</html>'); } catch (e) { erro = e.message; }
ok('página que não é calendário: erro claro', erro === 'Resposta não é um calendário');
erro = ''; try { lerIcal('BEGIN:VCALENDAR\n' + Array.from({ length: 5001 }, (_, i) => `BEGIN:VEVENT\nUID:e${i}\nDTSTART;VALUE=DATE:20290101\nEND:VEVENT`).join('\n') + '\nEND:VCALENDAR'); } catch (e) { erro = e.message; }
ok('mais de 5000 eventos: recusado', erro === 'Calendário grande demais');
const saida = montarIcal([{ cd_evento: 'r1@solar', dt_ini: '2027-04-23', dt_fim: '2027-04-26' }], new Date('2026-12-06T12:00:00Z'));
ok('calendário publicado: linhas com CRLF, eventos de dia inteiro "Reservado"', saida.startsWith('BEGIN:VCALENDAR\r\n') && saida.endsWith('END:VCALENDAR\r\n') && saida.includes('DTSTART;VALUE=DATE:20270423\r\n') && saida.includes('DTEND;VALUE=DATE:20270426\r\n') && saida.includes('SUMMARY:Reservado') && saida.includes('DTSTAMP:20261206T120000Z'));
const volta = lerIcal(saida);
ok('o que publicamos o próprio leitor entende (ida e volta)', volta.length === 1 && volta[0].ini === '2027-04-23' && volta[0].fim === '2027-04-26');

// ── 2. endereços e download
for (const [u, esperado] of [['https://ical.booking.com/v1/export?t=abc', true], ['https://admin.booking.com/x.ics', true], ['https://www.airbnb.com.br/calendar/ical/1.ics?s=x', true], ['https://www.airbnb.com/calendar/ical/1.ics', true],
  ['http://ical.booking.com/x', false], ['https://booking.com.evil.com/x', false], ['https://evil.com/?https://ical.booking.com/', false], ['https://user@ical.booking.com/x', false], ['https://169.254.169.254/latest', false], ['https://localhost/x', false], ['https://ical.booking.com', false]])
  ok(`endereço ${esperado ? 'aceito' : 'recusado'}: ${u.slice(0, 48)}`, LINK_PERMITIDO.test(u) === esperado);
const resp = (corpo, status = 200, h = {}) => new Response(corpo, { status, headers: h });
const chamadas = [];
const busca = (mapa) => async (u, init) => { chamadas.push(u); const r = mapa[u]; if (r instanceof Error) throw r; return typeof r === 'function' ? r() : (r.clone ? r.clone() : r); };
erro = ''; try { await baixar('https://ical.booking.com/a', busca({ 'https://ical.booking.com/a': resp('', 302, { location: 'https://evil.example.com/roubo' }) })); } catch (e) { erro = e.message; }
ok('redirecionamento para fora do Booking/Airbnb: recusado (nada é visitado)', erro === 'Link fora do Booking/Airbnb' && !chamadas.includes('https://evil.example.com/roubo'));
const bom = await baixar('https://ical.booking.com/a', busca({ 'https://ical.booking.com/a': resp('', 301, { location: '/b' }), 'https://ical.booking.com/b': resp(booking) }));
ok('redirecionamento dentro do Booking: seguido', bom.includes('BEGIN:VCALENDAR'));
erro = ''; try { await baixar('https://ical.booking.com/l', busca({ 'https://ical.booking.com/l': resp('', 302, { location: '/l' }) })); } catch (e) { erro = e.message; }
ok('redirecionamento sem fim: para depois de 3', erro === 'Redirecionamentos demais');
erro = ''; try { await baixar('https://ical.booking.com/x', busca({ 'https://ical.booking.com/x': resp('erro', 503) })); } catch (e) { erro = e.message; }
ok('canal fora do ar: erro com o código HTTP', erro === 'O canal respondeu HTTP 503');
erro = ''; try { await baixar('https://ical.booking.com/x', busca({ 'https://ical.booking.com/x': Object.assign(new Error('t'), { name: 'TimeoutError' }) })); } catch (e) { erro = e.message; }
ok('demora demais: erro de tempo esgotado', erro === 'Tempo esgotado ao ler o link');
erro = ''; try { await baixar('https://ical.booking.com/x', busca({ 'https://ical.booking.com/x': new Error('rede') })); } catch (e) { erro = e.message; }
ok('rede fora: erro genérico, sem vazar o detalhe', erro === 'Não foi possível acessar o link');
erro = ''; try { await baixar('https://ical.booking.com/x', busca({ 'https://ical.booking.com/x': () => resp('x'.repeat(3 * 1024 * 1024)) })); } catch (e) { erro = e.message; }
ok('resposta de 3 MB: recusada (limite 2 MB)', erro === 'Calendário grande demais');

// ── 3. leitura dos canais, com o banco
const ua = (await c.query(`select "ID_UNIDADE" id from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante'`)).rows[0].id;
const urlB = 'https://ical.booking.com/v1/export?t=SEGREDO-B', urlA = 'https://www.airbnb.com.br/calendar/ical/9.ics?s=SEGREDO-A';
const cb = (await c.query(`insert into "SIT_CALENDARIO_EXTERNO" ("ID_UNIDADE", "TP_CANAL", "DS_URL_IMPORTACAO") values ($1, 'BOOKING', $2) returning "ID_CALENDARIO" id, "CD_TOKEN_EXPORTACAO" t`, [ua, urlB])).rows[0];
const ca = (await c.query(`insert into "SIT_CALENDARIO_EXTERNO" ("ID_UNIDADE", "TP_CANAL", "DS_URL_IMPORTACAO") values ($1, 'AIRBNB', $2) returning "ID_CALENDARIO" id, "CD_TOKEN_EXPORTACAO" t`, [ua, urlA])).rows[0];
let mapa = { [urlB]: resp(booking), [urlA]: resp(airbnb) };  // respostas pequenas: clonadas a cada uso
let admin = false;
const ORIGEM = 'https://www.inspect.solardoespinhaco.com.br';
const h = criarHandler(banco, { origensPermitidas: [ORIGEM], buscar: (u, i) => busca(mapa)(u, i), ehAdmin: async () => admin, agora: () => new Date('2026-12-06T12:00:00Z') });
const post = (corpo = {}, cab = {}) => h(new Request('https://x/functions/v1/calendarios', { method: 'POST', headers: { 'content-type': 'application/json', ...cab }, body: JSON.stringify(corpo) }));
const j = async (r) => ({ s: r.status, b: r.status === 204 ? null : await r.json() });
const qtdBloq = async (id) => Number((await c.query(`select count(*) n from "SIT_BLOQUEIO" where "ID_CALENDARIO" = $1`, [id])).rows[0].n);

let r = await j(await post());
ok('agendador (POST sem corpo, sem Origin): lê os dois canais', r.s === 200 && r.b.calendarios.length === 2 && r.b.calendarios.every((x) => x.ok), JSON.stringify(r.b.calendarios.map((x) => [x.canal, x.eventos])));
ok('Booking: 2 períodos e Airbnb: 1, gravados como bloqueio de canal', (await qtdBloq(cb.id)) === 2 && (await qtdBloq(ca.id)) === 1);
ok('a resposta não traz link nem código secreto', !JSON.stringify(r.b).match(/SEGREDO|https?:/i));
const quando = (await c.query(`select "DT_ULTIMA_SINCRONIZACAO" s, "QTDE_EVENTOS" q from "SIT_CALENDARIO_EXTERNO" where "ID_CALENDARIO" = $1`, [cb.id])).rows[0];
ok('sincronização e quantidade de eventos registradas', quando.s !== null && quando.q === 2);
r = await j(await post());
ok('de novo logo em seguida: nada a ler (espera 4 minutos)', r.s === 200 && r.b.calendarios.length === 0);
r = await j(await post({ forcar: true }, { authorization: 'Bearer x' }));
ok('forçar sem ser administrador: 403', r.s === 403 && r.b.erro === 'sem_permissao');
r = await j(await post({ forcar: true }));
ok('forçar sem login: 403', r.s === 403);
admin = true;
r = await j(await post({ forcar: true, id_calendario: cb.id }, { authorization: 'Bearer admin', origin: ORIGEM }));
ok('administrador força só o Booking: lê 1 canal', r.s === 200 && r.b.calendarios.length === 1 && r.b.calendarios[0].canal === 'BOOKING' && r.b.calendarios[0].inseridos === 0);
r = await j(await post({}, { origin: 'https://evil.example.com' }));
ok('navegador de outra origem: 403', r.s === 403);
r = await j(await h(new Request('https://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{quebrado' })));
ok('corpo inválido: 400', r.s === 400);
r = await h(new Request('https://x', { method: 'OPTIONS', headers: { origin: ORIGEM } }));
ok('preflight do Inspect: 204 com a origem liberada', r.status === 204 && r.headers.get('access-control-allow-origin') === ORIGEM);
r = await h(new Request('https://x', { method: 'DELETE' }));
ok('outros métodos: 405', r.status === 405);
// canal fora do ar: erro registrado, bloqueios intactos
mapa = { [urlB]: resp('Service Unavailable', 503), [urlA]: resp(airbnb) };
r = await j(await post({ forcar: true }, { authorization: 'Bearer admin' }));
const eb = r.b.calendarios.find((x) => x.canal === 'BOOKING');
ok('Booking fora do ar: erro registrado e informado', eb && !eb.ok && /HTTP 503/.test(eb.erro));
ok('…e os bloqueios do Booking continuam (falha não reabre as datas)', (await qtdBloq(cb.id)) === 2);
ok('…e o erro fica visível para o painel', /HTTP 503/.test((await c.query(`select "DS_ULTIMO_ERRO" e from "SIT_CALENDARIO_EXTERNO" where "ID_CALENDARIO" = $1`, [cb.id])).rows[0].e));
mapa = { [urlB]: resp('<html>login</html>'), [urlA]: resp(airbnb) };
r = await j(await post({ forcar: true }, { authorization: 'Bearer admin' }));
ok('página de login no lugar do calendário: erro e bloqueios intactos', r.b.calendarios.find((x) => x.canal === 'BOOKING').erro === 'Resposta não é um calendário' && (await qtdBloq(cb.id)) === 2);
mapa = { [urlB]: resp(booking.replace(/BEGIN:VEVENT\r\nUID:bk-2[\s\S]*?END:VEVENT\r\n/, '')), [urlA]: resp(airbnb) };
r = await j(await post({ forcar: true }, { authorization: 'Bearer admin' }));
ok('uma reserva cancelada no Booking: o período some e a data volta à venda', r.b.calendarios.find((x) => x.canal === 'BOOKING').removidos === 1 && (await qtdBloq(cb.id)) === 1);
mapa = { [urlB]: resp('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'), [urlA]: resp(airbnb) };
r = await j(await post({ forcar: true }, { authorization: 'Bearer admin' }));
ok('calendário válido e vazio: limpa só os bloqueios daquele canal', (await qtdBloq(cb.id)) === 0 && (await qtdBloq(ca.id)) === 1);
mapa = { [urlB]: resp(booking), [urlA]: resp(airbnb) };
await post({ forcar: true }, { authorization: 'Bearer admin' });

// ── 4. publicação para o canal
const get = (t) => h(new Request(`https://x/functions/v1/calendarios?t=${t}`, { method: 'GET' }));
await c.query(`insert into "SIT_HOSPEDE" ("NM_HOSPEDE", "DS_EMAIL", "CD_CPF", "SG_NACIONALIDADE") values ('Hóspede Sigiloso Pub', 'sigilo-pub@exemplo.invalid', '86288366757', 'BR')`);
await c.query(`insert into "SIT_RESERVA" ("ID_UNIDADE", "ID_HOSPEDE", "DT_CHECKIN", "DT_CHECKOUT", "QTDE_ADULTOS", "TP_STATUS", "VL_HOSPEDAGEM", "VL_SINAL", "NO_VERSAO_POLITICA", "DT_ACEITE_POLITICA")
  select $1, "ID_HOSPEDE", $2::date, $3::date, 2, 'CONFIRMADA', 1600, 800, 1, now() from "SIT_HOSPEDE" where "CD_CPF" = '86288366757'`, [ua, mais(80), mais(82)]);
r = await get(cb.t); let txt = await r.text();
ok('GET com o código do Booking: 200 text/calendar', r.status === 200 && /^text\/calendar/.test(r.headers.get('content-type')) && txt.startsWith('BEGIN:VCALENDAR'));
const pub = lerIcal(txt);
ok('o Booking recebe a reserva do site e as datas do Airbnb, e NÃO as dele mesmo', pub.some((x) => x.ini === mais(80)) && pub.some((x) => x.ini === mais(60)) && !pub.some((x) => x.ini === mais(20)));
ok('o calendário não tem nome, e-mail nem CPF de hóspede', !/Sigiloso|sigilo-pub|86288366757|SEGREDO/i.test(txt));
r = await get(ca.t); const pubA = lerIcal(await r.text());
ok('o Airbnb recebe as datas do Booking e NÃO as dele', pubA.some((x) => x.ini === mais(20)) && !pubA.some((x) => x.ini === mais(60)));
for (const t of ['', 'abc', 'x'.repeat(64), '0'.repeat(64), cb.t.toUpperCase(), cb.t + '0', "' or 1=1 --"]) {
  r = await get(encodeURIComponent(t)); ok(`código inválido (${t.slice(0, 12) || 'vazio'}): 404 sem pista`, r.status === 404 && !(await r.text()).includes('BEGIN:VCALENDAR'));
}
await c.query(`update "SIT_CALENDARIO_EXTERNO" set "SG_ATIVO" = false where "ID_CALENDARIO" = $1`, [ca.id]);
r = await get(ca.t); ok('canal desativado: o link deixa de responder (404)', r.status === 404);
await c.end();
console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTodos os testes passaram');
process.exit(falhas ? 1 : 0);
