export type PluginTheme = "light" | "dark";

export function themedPluginEntrypoint(value: string, theme: PluginTheme): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    url.searchParams.set("theme", theme);
    return url.toString();
  } catch {
    return null;
  }
}
