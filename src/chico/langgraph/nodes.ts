import { routeChicoRequest } from '../router/chico-router';
import type { AIProvider, RouteDecision } from '../types/runtime';
import type { ExecuteLangGraphTurnInput } from './runtime';
import type {
  LangGraphAction,
  LangGraphCheckpoint,
  LangGraphEntityMap,
  LangGraphState,
} from './types';

function buildCheckpointSummary(checkpoint: LangGraphCheckpoint): string {
  if (!checkpoint.turns) {
    return 'Sem contexto anterior salvo no grafo.';
  }

  return [
    `Turnos anteriores: ${checkpoint.turns}.`,
    `Última entrada: ${checkpoint.lastInput || 'n/a'}.`,
    `Último modo: ${checkpoint.lastMode}.`,
    `Último alvo: ${checkpoint.lastTargetEngine}.`,
  ].join(' ');
}

function extractEntities(text: string): LangGraphEntityMap {
  const entities: LangGraphEntityMap = {};
  const urlMatch = text.match(/https?:\/\/\S+/i);
  const quotedMatch = text.match(/"([^"]+)"/);
  const weatherMatch = text.match(/(?:clima|tempo|previs[aã]o do tempo).*(?:em|para)\s+(.+)$/i);

  if (urlMatch) entities.url = urlMatch[0];
  if (quotedMatch) entities.quoted_text = quotedMatch[1];
  if (weatherMatch?.[1]) entities.location = weatherMatch[1].trim();

  const toolNameMatch = text.match(/^tool\s+([a-z0-9_]+)/i);
  if (toolNameMatch?.[1]) entities.tool = toolNameMatch[1];

  return entities;
}

function planActions(decision: RouteDecision): LangGraphAction[] {
  if (decision.mode === 'tool') {
    return [{ kind: 'tool', label: 'execute-native-tool', engine: 'native' }];
  }

  if (decision.targetEngine && decision.targetEngine !== 'native') {
    return [{ kind: 'delegate', label: `delegate-${decision.targetEngine}`, engine: decision.targetEngine }];
  }

  return [{ kind: 'respond', label: 'respond-llm', engine: 'native' }];
}

export function createInitialState(input: {
  remoteJid: string;
  text: string;
  provider: AIProvider;
  checkpoint: LangGraphCheckpoint;
}): LangGraphState {
  return {
    remoteJid: input.remoteJid,
    text: input.text,
    provider: input.provider,
    checkpoint: input.checkpoint,
    memoryContext: {
      checkpointSummary: '',
    },
    intent: 'general',
    confidence: 0,
    decision: null,
    entities: {},
    actions: [],
    selectedTools: [],
    toolResults: [],
    finalResponse: null,
    nodeTrace: ['init'],
  };
}

export async function loadMemoryNode(state: LangGraphState): Promise<LangGraphState> {
  state.memoryContext.checkpointSummary = buildCheckpointSummary(state.checkpoint);
  state.nodeTrace.push('load_memory');
  return state;
}

export async function classifyIntentNode(state: LangGraphState): Promise<LangGraphState> {
  const decision = routeChicoRequest(state.text);
  state.decision = decision;
  state.intent = decision.intent;
  state.confidence = decision.confidence;
  state.nodeTrace.push('classify_intent');
  return state;
}

export async function extractEntitiesNode(state: LangGraphState): Promise<LangGraphState> {
  state.entities = extractEntities(state.text);
  state.nodeTrace.push('extract_entities');
  return state;
}

export async function planActionsNode(state: LangGraphState): Promise<LangGraphState> {
  if (state.decision) {
    state.actions = planActions(state.decision);
    state.selectedTools = state.actions
      .filter((action) => action.kind === 'tool')
      .map((action) => action.label);
  }
  state.nodeTrace.push('plan_actions');
  return state;
}

function buildExecutionPrompt(state: LangGraphState): string {
  const decision = state.decision;
  const shared = [
    'Você é Chico, operando dentro do orquestrador LangGraph do Chico OS.',
    'Responda em português do Brasil.',
    'Seja objetivo, forte e útil.',
    `Intent detectado: ${decision?.intent || state.intent}.`,
    `Confiança do roteador: ${Math.round((decision?.confidence || state.confidence) * 100)}%.`,
    `Modo do grafo: ${decision?.mode || 'direct'}.`,
    `Engine de execução atual: ${decision?.engine || 'langgraph'}.`,
    `Alvo preferencial: ${decision?.targetEngine || 'native'}.`,
    `Razão do roteamento: ${decision?.reason || 'n/a'}.`,
    `Memória do checkpoint: ${state.memoryContext.checkpointSummary}`,
  ];

  if (Object.keys(state.entities).length) {
    shared.push(`Entidades detectadas: ${JSON.stringify(state.entities)}.`);
  }

  shared.push('', `Pedido do usuário: ${state.text}`);
  return shared.join('\n');
}

export async function runActionsNode(
  state: LangGraphState,
  input: ExecuteLangGraphTurnInput
): Promise<LangGraphState> {
  const decision = state.decision;
  if (!decision) {
    state.nodeTrace.push('run_actions:skip-no-decision');
    return state;
  }

  if (decision.mode === 'tool' && input.executeNativeTool) {
    const registryToolResult = input.executeRegisteredTool
      ? await input.executeRegisteredTool({
          remoteJid: input.remoteJid,
          text: input.text,
        })
      : null;
    if (registryToolResult) {
      state.toolResults.push(registryToolResult);
      state.finalResponse = registryToolResult.reply || null;
      state.nodeTrace.push('delegate_tool_registry');
      return state;
    }

    const toolResult = await input.executeNativeTool({
      remoteJid: input.remoteJid,
      text: input.text,
      provider: input.provider,
      decision,
    });
    state.toolResults.push(toolResult);
    state.finalResponse = toolResult?.reply || null;
    state.nodeTrace.push('delegate_native_tool');
    return state;
  }

  if (decision.targetEngine === 'n8n' && input.triggerN8nFlow) {
    const n8nResult = await input.triggerN8nFlow({
      remoteJid: input.remoteJid,
      text: input.text,
      provider: input.provider,
    });
    state.finalResponse = n8nResult.ok
      ? `${n8nResult.message}\nNós sugeridos: ${n8nResult.preview.suggestedNodes.join(', ')}`
      : `${n8nResult.message}\nFluxo sugerido: ${n8nResult.preview.flowKind}`;
    state.nodeTrace.push('delegate_n8n');
    return state;
  }

  if (decision.targetEngine === 'openhands' && input.executeOpenHandsTask) {
    const openhandsResult = await input.executeOpenHandsTask({
      remoteJid: input.remoteJid,
      text: input.text,
      provider: input.provider,
    });
    state.finalResponse = openhandsResult.reply;
    state.nodeTrace.push('delegate_openhands');
    return state;
  }

  if (decision.targetEngine === 'openclaw' && input.executeOpenClawTask && input.getOpenClawContext) {
    const openclawResult = await input.executeOpenClawTask({
      remoteJid: input.remoteJid,
      text: input.text,
      provider: input.provider,
      personalContext: input.getOpenClawContext(input.remoteJid),
    });
    state.finalResponse = openclawResult.reply;
    state.nodeTrace.push('delegate_openclaw');
    return state;
  }

  if (decision.targetEngine === 'crewai' && input.executeCrewAITask) {
    const crewaiResult = await input.executeCrewAITask({
      remoteJid: input.remoteJid,
      text: input.text,
      provider: input.provider,
    });
    state.finalResponse = crewaiResult.reply;
    state.nodeTrace.push('delegate_crewai');
    return state;
  }

  state.nodeTrace.push('run_actions:defer-llm');
  return state;
}

export async function respondNode(
  state: LangGraphState,
  input: ExecuteLangGraphTurnInput
): Promise<LangGraphState> {
  if (state.finalResponse) {
    state.nodeTrace.push('respond:skip-has-final');
    return state;
  }

  const prompt = buildExecutionPrompt(state);
  state.finalResponse = input.processWithPreferredAI
    ? await input.processWithPreferredAI(prompt, input.remoteJid)
    : input.provider === 'chatgpt'
      ? await input.processWithChatGPT(prompt, input.remoteJid)
      : await input.processWithGemini(prompt, input.remoteJid);
  state.nodeTrace.push('respond:llm');
  return state;
}

export async function persistMemoryNode(state: LangGraphState): Promise<LangGraphState> {
  state.nodeTrace.push('persist_memory');
  return state;
}
