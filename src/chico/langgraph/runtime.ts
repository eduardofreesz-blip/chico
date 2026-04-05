import type { AIProvider, RouteDecision } from '../types/runtime';
import type { TriggerN8nFlowResult } from '../engines/n8n-adapter';
import type { ExecuteOpenHandsTaskResult } from '../engines/openhands-adapter';
import type { ExecuteOpenClawTaskResult, OpenClawPersonalContext } from '../engines/openclaw-adapter';
import type { ExecuteCrewAITaskResult } from '../engines/crewai-adapter';
import {
  classifyIntentNode,
  createInitialState,
  extractEntitiesNode,
  loadMemoryNode,
  persistMemoryNode,
  planActionsNode,
  respondNode,
  runActionsNode,
} from './nodes';
import type { LangGraphCheckpoint, LangGraphState, LangGraphToolResult } from './types';

export type ExecuteLangGraphTurnInput = {
  remoteJid: string;
  text: string;
  provider: AIProvider;
  processWithPreferredAI?: (prompt: string, remoteJid: string) => Promise<string | null>;
  processWithChatGPT: (prompt: string, remoteJid: string) => Promise<string | null>;
  processWithGemini: (prompt: string, remoteJid: string) => Promise<string | null>;
  triggerN8nFlow?: (input: {
    remoteJid: string;
    text: string;
    provider: AIProvider;
  }) => Promise<TriggerN8nFlowResult>;
  executeOpenHandsTask?: (input: {
    remoteJid: string;
    text: string;
    provider: AIProvider;
  }) => Promise<ExecuteOpenHandsTaskResult>;
  executeOpenClawTask?: (input: {
    remoteJid: string;
    text: string;
    provider: AIProvider;
    personalContext: OpenClawPersonalContext;
  }) => Promise<ExecuteOpenClawTaskResult>;
  getOpenClawContext?: (remoteJid: string) => OpenClawPersonalContext;
  executeCrewAITask?: (input: {
    remoteJid: string;
    text: string;
    provider: AIProvider;
  }) => Promise<ExecuteCrewAITaskResult>;
  executeNativeTool?: (input: {
    remoteJid: string;
    text: string;
    provider: AIProvider;
    decision: RouteDecision;
  }) => Promise<LangGraphToolResult>;
  executeRegisteredTool?: (input: {
    remoteJid: string;
    text: string;
  }) => Promise<LangGraphToolResult>;
};

export type ExecuteLangGraphTurnResult = {
  reply: string | null;
  decision: RouteDecision;
  checkpoint: LangGraphCheckpoint;
  toolResult?: LangGraphToolResult;
  state: LangGraphState;
};

const checkpoints = new Map<string, LangGraphCheckpoint>();
const recentTraces: Array<{
  remoteJid: string;
  inputText: string;
  intent: string;
  mode: string;
  targetEngine: string;
  nodeTrace: string[];
  createdAt: string;
}> = [];

export function loadCheckpoint(remoteJid: string): LangGraphCheckpoint {
  return checkpoints.get(remoteJid) || {
    remoteJid,
    turns: 0,
    lastInput: '',
    lastMode: 'direct',
    lastTargetEngine: 'native',
    updatedAt: new Date(0).toISOString(),
  };
}

export function saveCheckpoint(checkpoint: LangGraphCheckpoint) {
  checkpoints.set(checkpoint.remoteJid, checkpoint);
}

function saveTrace(state: LangGraphState) {
  recentTraces.unshift({
    remoteJid: state.remoteJid,
    inputText: state.text,
    intent: state.intent,
    mode: state.decision?.mode || 'direct',
    targetEngine: state.decision?.targetEngine || state.decision?.engine || 'native',
    nodeTrace: [...state.nodeTrace],
    createdAt: new Date().toISOString(),
  });
  if (recentTraces.length > 20) {
    recentTraces.length = 20;
  }
}

export function listRecentLangGraphTraces() {
  return recentTraces.slice(0, 10);
}

export async function executeChicoLangGraphTurn(input: ExecuteLangGraphTurnInput): Promise<ExecuteLangGraphTurnResult> {
  const previous = loadCheckpoint(input.remoteJid);
  let state = createInitialState({
    remoteJid: input.remoteJid,
    text: input.text,
    provider: input.provider,
    checkpoint: previous,
  });

  state = await loadMemoryNode(state);
  state = await classifyIntentNode(state);
  state = await extractEntitiesNode(state);
  state = await planActionsNode(state);
  state = await runActionsNode(state, input);
  state = await respondNode(state, input);
  state = await persistMemoryNode(state);

  const checkpoint: LangGraphCheckpoint = {
    remoteJid: input.remoteJid,
    turns: previous.turns + 1,
    lastInput: input.text,
    lastMode: state.decision?.mode || 'direct',
    lastTargetEngine: state.decision?.targetEngine || state.decision?.engine || 'native',
    updatedAt: new Date().toISOString(),
  };

  saveCheckpoint(checkpoint);
  saveTrace(state);

  return {
    reply: state.finalResponse,
    decision: state.decision || {
      intent: state.intent,
      confidence: state.confidence,
      mode: 'direct',
      engine: 'langgraph',
      targetEngine: 'native',
      reason: 'Fallback do runtime LangGraph.',
    },
    checkpoint,
    toolResult: state.toolResults.find(Boolean) || null,
    state,
  };
}
