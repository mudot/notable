import { describe, expect, it } from "vitest";
import { selectionActionIds, toggleSelectedId, toggleVisibleIds } from "./taskSelection";

describe("seleção de tarefas em massa", () => {
  it("alterna seleção individual sem mutar o conjunto anterior", () => {
    const before = new Set([2]);
    const selected = toggleSelectedId(before, 7);
    expect([...selected]).toEqual([2, 7]);
    expect([...toggleSelectedId(selected, 2)]).toEqual([7]);
    expect([...before]).toEqual([2]);
  });

  it("seleciona e desmarca todas as tarefas visíveis sem descartar itens ocultos", () => {
    const selected = toggleVisibleIds(new Set([99]), [1, 2, 3]);
    expect(selected).toEqual(new Set([99, 1, 2, 3]));
    expect(toggleVisibleIds(selected, [1, 2, 3])).toEqual(new Set([99]));
  });

  it("produz IDs ordenados para executar ações em massa de maneira previsível", () => {
    expect(selectionActionIds(new Set([8, 2, 5]))).toEqual([2, 5, 8]);
  });
});
