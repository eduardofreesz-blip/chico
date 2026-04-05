import type { AIProvider, EngineKind, RouteDecision, RouteIntent } from '../types/runtime';

export type LangGraphCheckpoint = {
  remoteJid: string;
  turns: number;
  lastInput: string;
  lastMode: RouteDecision['mode'];
  lastTargetEngine: string;
  updatedAt: string;
};

export type LangGraphEntityMap = Record<string, string>;

export type LangGraphAction = {
  kind: 'tool' | 'delegate' | 'respond';
  label: string;
  engine: EngineKind;
};

export type LangGraphToolResult = {
  reply: string;
  screenshotPath?: string;
  imagePath?: string;
  imageCaption?: string;
} | null;

export type LangGraphState = {
  remoteJid: string;
  text: string;
  provider: AIProvider;
  checkpoint: LangGraphCheckpoint;
  memoryContext: {
    checkpointSummary: string;
  };
  intent: RouteIntent;
  confidence: number;
  decision: RouteDecision | null;
  entities: LangGraphEntityMap;
  actions: LangGraphAction[];
  selectedTools: string[];
  toolResults: LangGraphToolResult[];
  finalResponse: string | null;
  nodeTrace: string[];
};

