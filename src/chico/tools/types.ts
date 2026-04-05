export type ToolPermission =
  | 'safe'
  | 'project-write'
  | 'runtime-exec'
  | 'external-call'
  | 'deploy'
  | 'sensitive';

export type ToolScope =
  | 'memory'
  | 'project'
  | 'files'
  | 'repo'
  | 'git'
  | 'terminal'
  | 'http'
  | 'webhook'
  | 'database'
  | 'ssh'
  | 'n8n'
  | 'deploy';

export type ToolSchemaProperty = {
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  description: string;
  required?: boolean;
};

export type ToolSchema = {
  description: string;
  properties: Record<string, ToolSchemaProperty>;
};

export type ToolExecutionStatus = 'ok' | 'error' | 'blocked';

export type ToolExecutionResult = {
  status: ToolExecutionStatus;
  message: string;
  data?: unknown;
  error?: string;
};

export type ToolRunRecord = {
  executionId: string;
  toolName: string;
  permission: ToolPermission;
  scope: ToolScope;
  status: ToolExecutionStatus;
  message: string;
  error?: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  input: Record<string, unknown>;
  data?: unknown;
};

export type ToolAuthorizationResult = {
  allowed: boolean;
  status: ToolExecutionStatus;
  message: string;
  error?: string;
  data?: unknown;
};

export type ToolContext = {
  remoteJid?: string;
  autonomyLevel?: string;
  projectRoot: string;
  services?: {
    memoryGet?: (input: { remoteJid: string; key: string }) => Promise<unknown> | unknown;
    memorySet?: (input: { remoteJid: string; key: string; value: unknown }) => Promise<void> | void;
    projectStateGet?: (input: { remoteJid: string }) => Promise<unknown> | unknown;
    repoList?: (input: { root?: string }) => Promise<unknown> | unknown;
    repoSearch?: (input: { query: string; root?: string }) => Promise<unknown> | unknown;
    fileRead?: (input: { path: string }) => Promise<unknown> | unknown;
    fileWrite?: (input: { path: string; content: string }) => Promise<unknown> | unknown;
    fileUpdatePatch?: (input: { path: string; patch: string }) => Promise<unknown> | unknown;
    terminalRun?: (input: { command: string }) => Promise<unknown> | unknown;
    terminalReadLogs?: (input: { target?: string; lines?: number }) => Promise<unknown> | unknown;
    httpRequest?: (input: { method: 'GET' | 'POST'; url: string; body?: string }) => Promise<unknown> | unknown;
    webhookCall?: (input: { url: string; body: string }) => Promise<unknown> | unknown;
    dbTables?: () => Promise<unknown> | unknown;
    dbSchema?: (input: { table: string }) => Promise<unknown> | unknown;
    dbQuery?: (input: { sql: string }) => Promise<unknown> | unknown;
    sshExec?: (input: { host: string; command: string }) => Promise<unknown> | unknown;
    gitStatus?: () => Promise<unknown> | unknown;
    gitDiff?: (input: { staged?: boolean }) => Promise<unknown> | unknown;
    gitLog?: (input: { limit?: number }) => Promise<unknown> | unknown;
    gitCommit?: (input: { message: string }) => Promise<unknown> | unknown;
    gitBranchCreate?: (input: { name: string }) => Promise<unknown> | unknown;
    gitPush?: (input: { remote?: string; branch: string }) => Promise<unknown> | unknown;
    n8nWorkflowRun?: (input: { workflow: string; payload?: unknown }) => Promise<unknown> | unknown;
    deployVps?: (input: { app: string; env: string; branch?: string; version?: string }) => Promise<unknown> | unknown;
  };
};

export type ToolDefinition<Input = Record<string, unknown>> = {
  name: string;
  description: string;
  permission: ToolPermission;
  scope: ToolScope;
  inputSchema: ToolSchema;
  execute: (input: Input, context: ToolContext) => Promise<ToolExecutionResult>;
};
