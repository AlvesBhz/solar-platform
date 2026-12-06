// Leitura e escrita de calendários iCal (.ics) de hospedagem: eventos de dia inteiro (check-in até o dia do check-out).
// Só texto, sem dependências, para rodar no Supabase (Deno) e nos testes (Node).

export interface Evento { uid: string; ini: string; fim: string }   // ini = primeira noite, fim = dia seguinte à última noite (AAAA-MM-DD)
export interface Linha { cd_evento: string; dt_ini: string; dt_fim: string }
export const MAX_EVENTOS = 5000;

const dataValida = (a: number, m: number, d: number) => {
  const x = new Date(Date.UTC(a, m - 1, d));
  return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
};
const iso = (a: number, m: number, d: number) => `${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export function somarDias(data: string, n: number): string {
  const [a, m, d] = data.split("-").map(Number);
  const x = new Date(Date.UTC(a, m - 1, d + n));
  return iso(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
}
/** "20270423", "20270423T150000Z" ou "2027-04-23" → "2027-04-23" (só a data); null se não for data. */
function dia(valor: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})(?:T\d{6}Z?)?$/.exec(valor.trim());
  if (!m) return null;
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return dataValida(a, mes, d) ? iso(a, mes, d) : null;
}

/** Lê os eventos do calendário. Lança erro se o texto não for um calendário ou for grande demais. Eventos cancelados e sem data são ignorados. */
export function lerIcal(texto: string): Evento[] {
  if (!/BEGIN:VCALENDAR/i.test(texto)) throw new Error("Resposta não é um calendário");
  // linhas dobradas (continuam na seguinte, começando com espaço ou tab) voltam a ser uma só
  const linhas = texto.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const eventos: Evento[] = [];
  let atual: Record<string, string> | null = null;
  for (const l of linhas) {
    const u = l.toUpperCase();
    if (u.startsWith("BEGIN:VEVENT")) { atual = {}; continue; }
    if (u.startsWith("END:VEVENT")) {
      const e = atual; atual = null;
      if (!e || (e.STATUS ?? "").toUpperCase() === "CANCELLED") continue;
      const ini = e.DTSTART ? dia(e.DTSTART) : null;
      if (!ini) continue;
      let fim = e.DTEND ? dia(e.DTEND) : null;
      const dur = /^P(\d+)D$/i.exec((e.DURATION ?? "").trim());
      if (!fim && dur) fim = somarDias(ini, Number(dur[1]));
      if (!fim || fim <= ini) fim = somarDias(ini, 1);                      // sem fim (ou no mesmo dia): uma noite
      eventos.push({ uid: (e.UID ?? "").trim() || `semuid-${ini}-${fim}`, ini, fim });
      if (eventos.length > MAX_EVENTOS) throw new Error("Calendário grande demais");
      continue;
    }
    if (!atual) continue;
    const i = l.indexOf(":");
    if (i < 1) continue;
    const nome = l.slice(0, i).split(";")[0].toUpperCase();
    if (["DTSTART", "DTEND", "UID", "STATUS", "DURATION"].includes(nome) && !(nome in atual)) atual[nome] = l.slice(i + 1);
  }
  return eventos;
}

const comBarra = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const compacta = (d: string) => d.replace(/-/g, "");
/** Monta o calendário que o canal lê: um evento "Reservado" por período, sem nenhum dado de hóspede. */
export function montarIcal(linhas: Linha[], agora: Date = new Date()): string {
  const carimbo = agora.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Solar do Espinhaco//Calendario de datas ocupadas//PT", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${comBarra("Solar do Espinhaço")}`];
  for (const l of linhas) {
    out.push("BEGIN:VEVENT", `UID:${comBarra(l.cd_evento)}`, `DTSTAMP:${carimbo}`, `DTSTART;VALUE=DATE:${compacta(l.dt_ini)}`, `DTEND;VALUE=DATE:${compacta(l.dt_fim)}`,
      "SUMMARY:Reservado", "TRANSP:OPAQUE", "END:VEVENT");
  }
  out.push("END:VCALENDAR");
  return out.join("\r\n") + "\r\n";
}
