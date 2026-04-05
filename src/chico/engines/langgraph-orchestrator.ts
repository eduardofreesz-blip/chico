import { executeChicoLangGraphTurn, listRecentLangGraphTraces, loadCheckpoint } from '../langgraph/runtime';
import type { ExecuteLangGraphTurnInput, ExecuteLangGraphTurnResult } from '../langgraph/runtime';
import type { LangGraphCheckpoint } from '../langgraph/types';

export type {
  ExecuteLangGraphTurnInput,
  ExecuteLangGraphTurnResult,
} from '../langgraph/runtime';
export type { LangGraphCheckpoint } from '../langgraph/types';

export async function executeLangGraphTurn(input: ExecuteLangGraphTurnInput): Promise<ExecuteLangGraphTurnResult> {
  return executeChicoLangGraphTurn(input);
}

export function getLangGraphCheckpoint(remoteJid: string): LangGraphCheckpoint {
  return loadCheckpoint(remoteJid);
}

export function getRecentLangGraphTraces() {
  return listRecentLangGraphTraces();
}
