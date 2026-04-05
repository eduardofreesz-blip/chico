export type ChicoOsTemplateModule = {
  id: string;
  title: string;
  purpose: string;
  paths: string[];
};

export type ChicoOsTemplateManifest = {
  name: string;
  version: string;
  objective: string;
  runtime: string[];
  modules: ChicoOsTemplateModule[];
  deliveryFlow: string[];
};

export const CHICO_OS_TEMPLATE: ChicoOsTemplateManifest = {
  name: 'Chico OS Base Template',
  version: 'v1',
  objective: 'Servir como base operacional para assistente, execução técnica, automações e painel dentro do mesmo runtime.',
  runtime: [
    'WhatsApp como interface principal',
    'LangGraph como orquestrador principal',
    'Tool registry como camada formal de execução',
    'Painel como centro operacional e governança',
  ],
  modules: [
    {
      id: 'core',
      title: 'Chico Core',
      purpose: 'Entrada e saída do sistema, perfil do usuário, painel, memória e configuração dinâmica.',
      paths: ['src/chico/core', 'src/index.ts'],
    },
    {
      id: 'runtime',
      title: 'Runtime e Policy',
      purpose: 'Provider ativo, autonomia, permissões, auditoria e fila de aprovação.',
      paths: ['src/chico/runtime'],
    },
    {
      id: 'router',
      title: 'Router e LangGraph',
      purpose: 'Classificação de intenção, extração de entidades, planejamento e execução por nodes.',
      paths: ['src/chico/router', 'src/chico/langgraph', 'src/chico/engines/langgraph-orchestrator.ts'],
    },
    {
      id: 'tools',
      title: 'Tool Registry',
      purpose: 'Catálogo formal de tools, contratos, permissões, escopos e adaptação ao runtime real.',
      paths: ['src/chico/tools'],
    },
    {
      id: 'engines',
      title: 'Engines Incrementais',
      purpose: 'Delegação para n8n, CrewAI, OpenClaw e OpenHands em modo incremental.',
      paths: ['src/chico/engines'],
    },
    {
      id: 'ops',
      title: 'Ops e Deploy',
      purpose: 'Deploy real, workflows do n8n, targets de publicação e scripts operacionais.',
      paths: ['ops', 'docs'],
    },
  ],
  deliveryFlow: [
    'pedido entra pelo WhatsApp ou painel',
    'router/langgraph classifica intenção e ações',
    'tool registry ou engine incremental executa',
    'policy audita, bloqueia ou aprova',
    'painel exibe traces, logs e estado operacional',
  ],
};

export function buildChicoOsTemplateSummary(): string {
  return [
    `${CHICO_OS_TEMPLATE.name} (${CHICO_OS_TEMPLATE.version})`,
    CHICO_OS_TEMPLATE.objective,
    '',
    'Runtime base:',
    ...CHICO_OS_TEMPLATE.runtime.map((item) => `- ${item}`),
    '',
    'Módulos:',
    ...CHICO_OS_TEMPLATE.modules.map((module) => `- ${module.title}: ${module.purpose}`),
    '',
    'Fluxo de entrega:',
    ...CHICO_OS_TEMPLATE.deliveryFlow.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n');
}
