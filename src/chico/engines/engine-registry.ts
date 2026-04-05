import type { EngineKind, EngineStatus } from '../types/runtime';

export type EngineAvailability = {
  kind: EngineKind;
  enabled: boolean;
  status: EngineStatus;
  description: string;
};

export function listEngineAvailability(): EngineAvailability[] {
  const crewaiReady = !!process.env.CREWAI_WEBHOOK_URL;
  const openclawReady = !!process.env.OPENCLAW_WEBHOOK_URL;
  const openhandsReady = !!process.env.OPENHANDS_WEBHOOK_URL;
  const n8nReady = !!(process.env.N8N_WEBHOOK_URL || process.env.N8N_ORDER_WEBHOOK_URL || process.env.N8N_ALERT_WEBHOOK_URL);

  return [
    {
      kind: 'native',
      enabled: true,
      status: 'ready',
      description: 'Engine nativa do Chico atual.',
    },
    {
      kind: 'langgraph',
      enabled: true,
      status: 'ready',
      description: 'Orquestrador principal stateful ativo no roteamento e na delegação entre engines.',
    },
    {
      kind: 'crewai',
      enabled: true,
      status: crewaiReady ? 'ready' : 'integrating',
      description: crewaiReady ? 'Camada de especialistas colaborativos ativa por webhook.' : 'Camada de especialistas colaborativos em integração incremental.',
    },
    {
      kind: 'openclaw',
      enabled: true,
      status: openclawReady ? 'ready' : 'integrating',
      description: openclawReady ? 'Camada agentic pessoal/operacional ativa por webhook.' : 'Camada agentic pessoal/operacional em integração incremental.',
    },
    {
      kind: 'openhands',
      enabled: true,
      status: openhandsReady ? 'ready' : 'integrating',
      description: openhandsReady ? 'Engine de desenvolvimento pesada ativa por webhook.' : 'Engine de desenvolvimento pesado em integração incremental.',
    },
    {
      kind: 'n8n',
      enabled: true,
      status: n8nReady ? 'ready' : 'integrating',
      description: n8nReady ? 'Camada de automações, webhooks e integrações ativa.' : 'Camada de automações, webhooks e integrações em integração incremental.',
    },
  ];
}
