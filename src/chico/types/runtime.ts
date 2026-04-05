export type AIProvider = 'chatgpt' | 'gemini';
export type AutonomyLevel = 'observer' | 'assisted' | 'semi-auto' | 'autonomous';

export type ExecutionMode =
  | 'direct'
  | 'tool'
  | 'specialist'
  | 'dev'
  | 'long-run';

export type RouteIntent =
  | 'general'
  | 'development'
  | 'research'
  | 'operations'
  | 'automation'
  | 'commerce';

export type EngineStatus =
  | 'ready'
  | 'planned'
  | 'integrating';

export type EngineKind =
  | 'native'
  | 'langgraph'
  | 'crewai'
  | 'openhands'
  | 'openclaw'
  | 'n8n';

export type RuntimeConfig = {
  aiProvider: AIProvider;
  allowExternalContacts: boolean;
  autonomyLevel: AutonomyLevel;
  availableProviders: {
    chatgpt: boolean;
    gemini: boolean;
    openrouter?: boolean;
    ollama?: boolean;
  };
  freeMode?: {
    enabled: boolean;
    order: string[];
  };
};

export type RouteDecision = {
  intent: RouteIntent;
  confidence: number;
  mode: ExecutionMode;
  engine: EngineKind;
  reason: string;
  targetEngine?: EngineKind;
  nodePath?: string[];
};
