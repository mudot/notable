export const TEAM_EXTENSION_CATALOG = {
  "productivity-dashboard": {
    tabLabel: "Produtividade",
    title: "Dashboard de Produtividade",
    description: "Acompanhe a distribuição das tarefas do grupo por status.",
  },
  "time-tracking": {
    tabLabel: "Controle de Tempo",
    title: "Controle de Tempo",
    description: "Registre o tempo dedicado às tarefas compartilhadas.",
  },
} as const;

export type TeamExtensionId = keyof typeof TEAM_EXTENSION_CATALOG;
export const teamExtensionIds = Object.keys(TEAM_EXTENSION_CATALOG) as TeamExtensionId[];
export function isTeamExtensionId(value: string): value is TeamExtensionId {
  return Object.prototype.hasOwnProperty.call(TEAM_EXTENSION_CATALOG, value);
}
