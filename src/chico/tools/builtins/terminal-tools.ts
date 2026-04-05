import type { ToolDefinition } from '../types';

export const terminalRunTool: ToolDefinition<{ command: string }> = {
  name: 'terminal_run',
  description: 'Executa comando shell controlado.',
  permission: 'runtime-exec',
  scope: 'terminal',
  inputSchema: {
    description: 'Comando shell controlado.',
    properties: {
      command: { type: 'string', description: 'Comando permitido para execução', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.terminalRun) {
      return { status: 'blocked', message: 'serviço terminalRun não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.terminalRun({ command: input.command });
    return { status: 'ok', message: 'comando executado', data };
  },
};

export const terminalReadLogsTool: ToolDefinition<{ target?: string; lines?: number }> = {
  name: 'terminal_read_logs',
  description: 'Lê logs recentes de um alvo operacional.',
  permission: 'safe',
  scope: 'terminal',
  inputSchema: {
    description: 'Leitura de logs recentes.',
    properties: {
      target: { type: 'string', description: 'Processo, arquivo ou alvo de logs' },
      lines: { type: 'number', description: 'Quantidade de linhas desejada' },
    },
  },
  async execute(input, context) {
    if (!context.services?.terminalReadLogs) {
      return { status: 'blocked', message: 'serviço terminalReadLogs não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.terminalReadLogs({ target: input.target, lines: input.lines });
    return { status: 'ok', message: 'logs carregados', data };
  },
};

export const terminalTools = [terminalRunTool, terminalReadLogsTool];
