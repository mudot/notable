import { describe, expect, it } from "vitest";
import { nextInstanceRule, nextRecurrenceDate, normalizeRecurrenceRule, type TaskRecurrenceRule } from "../shared/taskRecurrence";

const utc = (value: string) => new Date(`${value}T09:30:00.000Z`);
const isoDate = (value: Date | null) => value?.toISOString();

describe("task recurrence: cálculo de ocorrências", () => {
  it("calcula recorrência diária pelo intervalo e preserva hora", () => {
    expect(isoDate(nextRecurrenceDate({ frequency: "daily", interval: 2 }, utc("2026-01-05"))))
      .toBe("2026-01-07T09:30:00.000Z");
  });

  it("calcula próxima ocorrência semanal em dia selecionado", () => {
    const rule: TaskRecurrenceRule = { frequency: "weekly", interval: 1, daysOfWeek: [1, 3], anchorDueAt: utc("2026-01-05").toISOString() };
    expect(isoDate(nextRecurrenceDate(rule, utc("2026-01-05")))).toBe("2026-01-07T09:30:00.000Z");
  });

  it("respeita intervalo de semanas ancorado na primeira semana da série", () => {
    const rule: TaskRecurrenceRule = { frequency: "weekly", interval: 2, daysOfWeek: [1], anchorDueAt: utc("2026-01-05").toISOString() };
    expect(isoDate(nextRecurrenceDate(rule, utc("2026-01-12")))).toBe("2026-01-19T09:30:00.000Z");
  });

  it("limita dia 31 em fevereiro e volta ao dia 31 em março, sem date drift", () => {
    const rule: TaskRecurrenceRule = { frequency: "monthly", interval: 1, anchorDay: 31 };
    const feb = nextRecurrenceDate(rule, utc("2026-01-31"))!;
    expect(feb.toISOString()).toBe("2026-02-28T09:30:00.000Z");
    expect(nextRecurrenceDate(rule, feb)?.toISOString()).toBe("2026-03-31T09:30:00.000Z");
  });

  it("respeita ano bissexto preservando 29 de fevereiro na série anual", () => {
    const rule: TaskRecurrenceRule = { frequency: "yearly", interval: 1, anchorDay: 29, anchorMonth: 1 };
    const next = nextRecurrenceDate(rule, utc("2024-02-29"));
    expect(next?.toISOString()).toBe("2025-02-28T09:30:00.000Z");
    expect(nextRecurrenceDate(rule, next!)?.toISOString()).toBe("2026-02-28T09:30:00.000Z");
  });

  it("não gera ocorrência posterior ao endDate inclusivo", () => {
    expect(nextRecurrenceDate({ frequency: "daily", interval: 1, endDate: "2026-01-06" }, utc("2026-01-06"))).toBeNull();
    expect(nextRecurrenceDate({ frequency: "daily", interval: 1, endDate: "2026-01-06" }, utc("2026-01-05"))?.toISOString())
      .toBe("2026-01-06T09:30:00.000Z");
  });

  it("encerra ao atingir o limite de ocorrências e incrementa o índice da série", () => {
    const rule: TaskRecurrenceRule = { frequency: "daily", interval: 1, maxOccurrences: 3, occurrence: 3 };
    expect(nextRecurrenceDate(rule, utc("2026-01-05"))).toBeNull();
    expect(nextInstanceRule({ ...rule, occurrence: 2 }).occurrence).toBe(3);
  });

  it("normaliza dia e âncoras originais e exige ao menos um dia semanal", () => {
    const normalized = normalizeRecurrenceRule({ frequency: "monthly", interval: 1 }, utc("2026-01-31"));
    expect(normalized).toMatchObject({ occurrence: 1, anchorDay: 31, anchorMonth: 0, anchorDueAt: "2026-01-31T09:30:00.000Z" });
    expect(() => normalizeRecurrenceRule({ frequency: "weekly", interval: 1 }, utc("2026-01-05")))
      .toThrow("Selecione ao menos um dia da semana");
  });
});
