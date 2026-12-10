export const PLUGIN_CATALOG = [
  {
    id: "finance",
    name: "Finanças",
    description: "Organize suas finanças e acompanhe informações importantes em um só lugar.",
    route: "/apps/finance",
    category: "Produtividade",
  },
  {
    id: "spreadsheet",
    name: "Planilhas",
    description: "Acesse um espaço para trabalhar com dados e planilhas dentro do Notable Tasks.",
    route: "/apps/spreadsheet",
    category: "Produtividade",
  },
] as const;

export type PluginId = (typeof PLUGIN_CATALOG)[number]["id"];
export const PLUGIN_IDS = PLUGIN_CATALOG.map(plugin => plugin.id) as [PluginId, ...PluginId[]];

export function isPluginId(value: string): value is PluginId {
  return PLUGIN_CATALOG.some(plugin => plugin.id === value);
}
