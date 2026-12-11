import { describe, expect, it } from "vitest";
import { themedPluginEntrypoint } from "./pluginEntrypoint";

describe("themedPluginEntrypoint", () => {
  it("preserves existing query parameters and fragments while adding the theme", () => {
    const result = themedPluginEntrypoint("https://plugins.example.test/app?lang=pt-BR#home", "dark");
    expect(result).toBe("https://plugins.example.test/app?lang=pt-BR&theme=dark#home");
  });

  it("updates an existing theme instead of duplicating it", () => {
    const result = themedPluginEntrypoint("https://plugins.example.test/app?theme=dark&mode=compact", "light");
    expect(new URL(result!).searchParams.getAll("theme")).toEqual(["light"]);
    expect(new URL(result!).searchParams.get("mode")).toBe("compact");
  });

  it.each([
    "http://plugins.example.test/app",
    "javascript:alert(1)",
    "data:text/html,unsafe",
    "https://user:secret@plugins.example.test/app",
    "not a URL",
  ])("rejects unsafe or invalid URL %s", value => {
    expect(themedPluginEntrypoint(value, "dark")).toBeNull();
  });
});
