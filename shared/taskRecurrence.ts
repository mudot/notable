export type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";

export type TaskRecurrenceRule = {
  frequency: RecurrenceFrequency;
  interval: number;
  daysOfWeek?: number[];
  endDate?: string;
  maxOccurrences?: number;
  /** Estado de série propagado pelo servidor; clientes não precisam defini-lo. */
  occurrence?: number;
  anchorDay?: number;
  anchorMonth?: number;
  anchorDueAt?: string;
};

const utcDateOnly = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const daysInMonth = (year: number, monthIndex: number) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

export function normalizeRecurrenceRule(rule: TaskRecurrenceRule, dueAt: Date): TaskRecurrenceRule {
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 366) throw new Error("O intervalo da recorrência deve ser de 1 a 366.");
  if (rule.frequency === "weekly" && (!rule.daysOfWeek?.length || rule.daysOfWeek.some(day => !Number.isInteger(day) || day < 0 || day > 6))) {
    throw new Error("Selecione ao menos um dia da semana para a recorrência semanal.");
  }
  return {
    ...rule,
    daysOfWeek: rule.frequency === "weekly" ? [...new Set(rule.daysOfWeek)].sort((a, b) => a - b) : undefined,
    occurrence: 1,
    anchorDay: dueAt.getUTCDate(),
    anchorMonth: dueAt.getUTCMonth(),
    anchorDueAt: dueAt.toISOString(),
  };
}

/** Retorna a próxima ocorrência alinhada à série; null significa fim da série. */
export function nextRecurrenceDate(rule: TaskRecurrenceRule, currentDueAt: Date): Date | null {
  if (!Number.isFinite(currentDueAt.getTime())) return null;
  const current = new Date(currentDueAt);
  let next: Date;
  if (rule.frequency === "daily") {
    next = new Date(current);
    next.setUTCDate(next.getUTCDate() + rule.interval);
  } else if (rule.frequency === "weekly") {
    const weekdays = rule.daysOfWeek?.length ? rule.daysOfWeek : [current.getUTCDay()];
    const anchor = rule.anchorDueAt ? new Date(rule.anchorDueAt) : current;
    const anchorMonday = utcDateOnly(anchor);
    anchorMonday.setUTCDate(anchorMonday.getUTCDate() - ((anchorMonday.getUTCDay() + 6) % 7));
    next = new Date(current);
    next.setUTCDate(next.getUTCDate() + 1);
    const searchLimit = rule.interval * 7 + 7;
    let found = false;
    for (let offset = 0; offset <= searchLimit; offset += 1) {
      const date = new Date(next);
      date.setUTCDate(date.getUTCDate() + offset);
      const monday = utcDateOnly(date);
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
      const weekNumber = Math.floor((monday.getTime() - anchorMonday.getTime()) / (7 * 86_400_000));
      if (weekNumber >= 0 && weekNumber % rule.interval === 0 && weekdays.includes(date.getUTCDay())) {
        next = date;
        found = true;
        break;
      }
    }
    if (!found) return null;
  } else if (rule.frequency === "monthly") {
    const targetMonth = current.getUTCMonth() + rule.interval;
    const year = current.getUTCFullYear() + Math.floor(targetMonth / 12);
    const month = ((targetMonth % 12) + 12) % 12;
    const anchorDay = rule.anchorDay ?? current.getUTCDate();
    // Mantém o dia pretendido da série; fevereiro é limitado temporariamente e o mês seguinte volta ao dia âncora.
    next = new Date(current);
    next.setUTCFullYear(year, month, Math.min(anchorDay, daysInMonth(year, month)));
  } else {
    const year = current.getUTCFullYear() + rule.interval;
    const month = rule.anchorMonth ?? current.getUTCMonth();
    const anchorDay = rule.anchorDay ?? current.getUTCDate();
    next = new Date(current);
    next.setUTCFullYear(year, month, Math.min(anchorDay, daysInMonth(year, month)));
  }
  if (rule.endDate) {
    const [year, month, day] = rule.endDate.split("-").map(Number);
    const end = Date.UTC(year, month - 1, day, 23, 59, 59, 999);
    if (next.getTime() > end) return null;
  }
  if (rule.maxOccurrences && (rule.occurrence ?? 1) >= rule.maxOccurrences) return null;
  return next;
}

export function nextInstanceRule(rule: TaskRecurrenceRule): TaskRecurrenceRule {
  return { ...rule, occurrence: (rule.occurrence ?? 1) + 1 };
}
