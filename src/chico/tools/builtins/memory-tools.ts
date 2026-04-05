import type { ToolDefinition } from '../types';

export const memoryGetTool: ToolDefinition<{ key: string }> = {
  name: 'memory_get',
  description: 'Busca memória persistente útil do usuário ou projeto.',
  permission: 'safe',
  scope: 'memory',
  inputSchema: {
    description: 'Chave de memória a recuperar.',
    properties: {
      key: { type: 'string', description: 'Chave da memória', required: true },
    },
  },
  async execute(input, context) {
    if (!context.remoteJid) {
      return { status: 'blocked', message: 'remoteJid ausente para memory_get', error: 'missing_remote_jid' };
    }
    if (!context.services?.memoryGet) {
      return { status: 'blocked', message: 'serviço memoryGet não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.memoryGet({ remoteJid: context.remoteJid, key: input.key });
    return { status: 'ok', message: 'memória carregada', data };
  },
};

export const memorySetTool: ToolDefinition<{ key: string; value: unknown }> = {
  name: 'memory_set',
  description: 'Salva memória persistente do usuário ou projeto.',
  permission: 'safe',
  scope: 'memory',
  inputSchema: {
    description: 'Chave e valor a persistir.',
    properties: {
      key: { type: 'string', description: 'Chave da memória', required: true },
      value: { type: 'object', description: 'Valor serializável', required: true },
    },
  },
  async execute(input, context) {
    if (!context.remoteJid) {
      return { status: 'blocked', message: 'remoteJid ausente para memory_set', error: 'missing_remote_jid' };
    }
    if (!context.services?.memorySet) {
      return { status: 'blocked', message: 'serviço memorySet não configurado', error: 'service_unavailable' };
    }
    await context.services.memorySet({ remoteJid: context.remoteJid, key: input.key, value: input.value });
    return { status: 'ok', message: 'memória salva' };
  },
};

export const projectStateGetTool: ToolDefinition<Record<string, never>> = {
  name: 'project_state_get',
  description: 'Lê o estado atual do projeto em foco.',
  permission: 'safe',
  scope: 'project',
  inputSchema: {
    description: 'Sem entrada obrigatória.',
    properties: {},
  },
  async execute(_input, context) {
    if (!context.remoteJid) {
      return { status: 'blocked', message: 'remoteJid ausente para project_state_get', error: 'missing_remote_jid' };
    }
    if (!context.services?.projectStateGet) {
      return { status: 'blocked', message: 'serviço projectStateGet não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.projectStateGet({ remoteJid: context.remoteJid });
    return { status: 'ok', message: 'estado do projeto carregado', data };
  },
};

export const memoryTools = [memoryGetTool, memorySetTool, projectStateGetTool];
