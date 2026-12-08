/** Datas de calendário (YYYY-MM-DD) no fuso de Brasília, para vencimentos e competências. */
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

export const todayBr = (now = new Date()) => fmt.format(now);

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Primeiro dia do mês de `day`. */
export const competenceOf = (day: string) => `${day.slice(0, 7)}-01`;

/** Data de vencimento numa competência (dueDay 1–28 sempre existe). */
export const dueDateIn = (competence: string, dueDay: number) => `${competence.slice(0, 7)}-${String(dueDay).padStart(2, '0')}`;

export function nextMonth(competence: string): string {
  const [y, m] = competence.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());
