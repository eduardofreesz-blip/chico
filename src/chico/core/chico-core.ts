import { listEngineAvailability } from '../engines/engine-registry';
import { routeChicoRequest } from '../router/chico-router';
import { getProviderLabel } from '../runtime/chico-runtime';
import { buildChicoOsTemplateSummary } from '../template/chico-os-template';
import type { AIProvider, AutonomyLevel, RuntimeConfig } from '../types/runtime';

type BuildCoreRuntimeInput = {
  aiProvider: AIProvider;
  allowExternalContacts: boolean;
  autonomyLevel: AutonomyLevel;
  chatgptEnabled: boolean;
  geminiEnabled: boolean;
  openRouterEnabled: boolean;
  ollamaEnabled: boolean;
  chatgptModel: string;
  geminiModel: string;
  openRouterModel: string;
  ollamaModel: string;
  freeModeEnabled: boolean;
  freeModeOrder: string[];
};

export function buildCoreRuntime(input: BuildCoreRuntimeInput) {
  return {
    aiProvider: input.aiProvider,
    aiProviderLabel: getProviderLabel(input.aiProvider),
    allowExternalContacts: input.allowExternalContacts,
    autonomyLevel: input.autonomyLevel,
    availableProviders: {
      chatgpt: input.chatgptEnabled,
      gemini: input.geminiEnabled,
      openrouter: input.openRouterEnabled,
      ollama: input.ollamaEnabled,
    },
    freeMode: {
      enabled: input.freeModeEnabled,
      order: input.freeModeOrder,
    },
    providers: {
      chatgpt: {
        enabled: input.chatgptEnabled,
        model: input.chatgptModel,
      },
      gemini: {
        enabled: input.geminiEnabled,
        model: input.geminiModel,
      },
      openrouter: {
        enabled: input.openRouterEnabled,
        model: input.openRouterModel,
      },
      ollama: {
        enabled: input.ollamaEnabled,
        model: input.ollamaModel,
      },
    },
  } satisfies RuntimeConfig & {
    aiProviderLabel: string;
    freeMode: {
      enabled: boolean;
      order: string[];
    };
    providers: {
      chatgpt: { enabled: boolean; model: string };
      gemini: { enabled: boolean; model: string };
      openrouter: { enabled: boolean; model: string };
      ollama: { enabled: boolean; model: string };
    };
  };
}

export function buildArchitectureSummary(): string {
  const engines = listEngineAvailability();
  return [
    'Arquitetura Chico OS:',
    'Core atual: WhatsApp + memória + painel + tools',
    'Orquestração alvo: LangGraph',
    'Especialistas alvo: CrewAI',
    'Camada pessoal/autônoma alvo: OpenClaw-style',
    'Dev engine alvo: OpenHands-style',
    'Automações e integrações alvo: n8n',
    '',
    'Engines registradas:',
    ...engines.map((engine) => `- ${engine.kind}: ${engine.status}${engine.enabled ? ' (ativo)' : ''} - ${engine.description}`),
    '',
    buildChicoOsTemplateSummary(),
  ].join('\n');
}

export function buildTemplateSummary(): string {
  return buildChicoOsTemplateSummary();
}

export function buildRoutePreview(text: string): string {
  const decision = routeChicoRequest(text);
  return [
    'Prévia do roteador do Chico:',
    `Entrada: ${text}`,
    `Intent: ${decision.intent}`,
    `Confiança: ${Math.round(decision.confidence * 100)}%`,
    `Modo: ${decision.mode}`,
    `Engine: ${decision.engine}`,
    `Alvo preferencial: ${decision.targetEngine || decision.engine}`,
    `Motivo: ${decision.reason}`,
    ...(decision.nodePath?.length ? [`Fluxo: ${decision.nodePath.join(' -> ')}`] : []),
  ].join('\n');
}
