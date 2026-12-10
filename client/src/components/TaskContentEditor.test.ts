import { describe, expect, it } from "vitest";
import { legacyTextToTaskContent, textToImprove } from "./TaskContentEditor";

describe("texto enviado para melhorar com IA", () => {
  it("prioriza o texto selecionado no editor", () => {
    const content = legacyTextToTaskContent("Texto completo do conteúdo.");
    expect(textToImprove(" trecho selecionado ", content)).toBe("trecho selecionado");
  });

  it("usa todo o conteúdo quando não há seleção", () => {
    const content = legacyTextToTaskContent("Primeiro parágrafo.\nSegundo parágrafo.");
    expect(textToImprove("  ", content)).toBe("Primeiro parágrafo.\nSegundo parágrafo.");
  });
});
