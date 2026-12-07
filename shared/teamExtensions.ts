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
  "pdf-reports": {
    tabLabel: null,
    title: "Relatórios em PDF",
    description: "Exporte um resumo das tarefas do grupo em PDF.",
  },
  "custom-kanban": {
    tabLabel: null,
    title: "Quadro Kanban",
    description: "Alterne a lista de tarefas para um quadro com colunas por status.",
  },
  "team-calendar": {
    tabLabel: "Calendário da Equipe",
    title: "Calendário da Equipe",
    description: "Visualize as tarefas do grupo organizadas por vencimento.",
  },
  "urgent-webhooks": {
    tabLabel: "Alertas Webhook",
    title: "Automação de Webhooks",
    description: "Envie alertas para Slack ou Discord quando uma tarefa se tornar urgente.",
  },
  "jira-integration": {
    tabLabel: "Jira",
    title: "Integração com Jira",
    description: "Conecte o Jira Cloud, importe issues e publique tarefas do grupo.",
  },
} as const;

export type TeamExtensionId = keyof typeof TEAM_EXTENSION_CATALOG;
export const teamExtensionIds = Object.keys(TEAM_EXTENSION_CATALOG) as TeamExtensionId[];
export function isTeamExtensionId(value: string): value is TeamExtensionId {
  return Object.prototype.hasOwnProperty.call(TEAM_EXTENSION_CATALOG, value);
}
