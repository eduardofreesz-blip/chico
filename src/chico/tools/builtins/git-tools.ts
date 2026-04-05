import type { ToolDefinition } from '../types';

export const gitStatusTool: ToolDefinition<Record<string, never>> = {
  name: 'git_status',
  description: 'Consulta o estado atual do repositório Git.',
  permission: 'safe',
  scope: 'git',
  inputSchema: {
    description: 'Sem parâmetros.',
    properties: {},
  },
  async execute(_input, context) {
    if (!context.services?.gitStatus) {
      return { status: 'blocked', message: 'serviço gitStatus não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.gitStatus();
    return { status: 'ok', message: 'status do git consultado', data };
  },
};

export const gitCommitTool: ToolDefinition<{ message: string }> = {
  name: 'git_commit',
  description: 'Cria um commit Git com mensagem explícita.',
  permission: 'sensitive',
  scope: 'git',
  inputSchema: {
    description: 'Mensagem do commit.',
    properties: {
      message: { type: 'string', description: 'Mensagem do commit', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.gitCommit) {
      return { status: 'blocked', message: 'serviço gitCommit não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.gitCommit({ message: input.message });
    return { status: 'ok', message: 'commit git executado', data };
  },
};

export const gitDiffTool: ToolDefinition<{ staged?: boolean }> = {
  name: 'git_diff',
  description: 'Mostra diff atual do repositório Git.',
  permission: 'safe',
  scope: 'git',
  inputSchema: {
    description: 'Diff opcionalmente staged.',
    properties: {
      staged: { type: 'boolean', description: 'Se true, mostra apenas o staged' },
    },
  },
  async execute(input, context) {
    if (!context.services?.gitDiff) {
      return { status: 'blocked', message: 'serviço gitDiff não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.gitDiff({ staged: input.staged });
    return { status: 'ok', message: 'diff do git consultado', data };
  },
};

export const gitLogTool: ToolDefinition<{ limit?: number }> = {
  name: 'git_log',
  description: 'Mostra histórico recente de commits.',
  permission: 'safe',
  scope: 'git',
  inputSchema: {
    description: 'Limite opcional de commits.',
    properties: {
      limit: { type: 'number', description: 'Quantidade de commits' },
    },
  },
  async execute(input, context) {
    if (!context.services?.gitLog) {
      return { status: 'blocked', message: 'serviço gitLog não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.gitLog({ limit: input.limit });
    return { status: 'ok', message: 'log do git consultado', data };
  },
};

export const gitBranchCreateTool: ToolDefinition<{ name: string }> = {
  name: 'git_branch_create',
  description: 'Cria e troca para uma nova branch Git.',
  permission: 'sensitive',
  scope: 'git',
  inputSchema: {
    description: 'Nome da branch.',
    properties: {
      name: { type: 'string', description: 'Nome da branch', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.gitBranchCreate) {
      return { status: 'blocked', message: 'serviço gitBranchCreate não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.gitBranchCreate({ name: input.name });
    return { status: 'ok', message: 'branch git criada', data };
  },
};

export const gitPushTool: ToolDefinition<{ remote?: string; branch: string }> = {
  name: 'git_push',
  description: 'Envia branch para o remoto Git.',
  permission: 'sensitive',
  scope: 'git',
  inputSchema: {
    description: 'Remote e branch do push.',
    properties: {
      remote: { type: 'string', description: 'Remote opcional, default origin' },
      branch: { type: 'string', description: 'Branch a enviar', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.gitPush) {
      return { status: 'blocked', message: 'serviço gitPush não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.gitPush({ remote: input.remote, branch: input.branch });
    return { status: 'ok', message: 'push git executado', data };
  },
};

export const gitTools = [gitStatusTool, gitDiffTool, gitLogTool, gitCommitTool, gitBranchCreateTool, gitPushTool];
