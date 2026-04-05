import type { ToolDefinition } from '../types';

export const fileReadTool: ToolDefinition<{ path: string }> = {
  name: 'file_read',
  description: 'Lê arquivo real do projeto.',
  permission: 'safe',
  scope: 'files',
  inputSchema: {
    description: 'Caminho do arquivo a ler.',
    properties: {
      path: { type: 'string', description: 'Caminho relativo ou absoluto permitido', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.fileRead) {
      return { status: 'blocked', message: 'serviço fileRead não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.fileRead({ path: input.path });
    return { status: 'ok', message: 'arquivo lido', data };
  },
};

export const fileWriteTool: ToolDefinition<{ path: string; content: string }> = {
  name: 'file_write',
  description: 'Cria ou sobrescreve arquivo no projeto.',
  permission: 'project-write',
  scope: 'files',
  inputSchema: {
    description: 'Caminho e conteúdo do arquivo.',
    properties: {
      path: { type: 'string', description: 'Caminho do arquivo', required: true },
      content: { type: 'string', description: 'Conteúdo final do arquivo', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.fileWrite) {
      return { status: 'blocked', message: 'serviço fileWrite não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.fileWrite({ path: input.path, content: input.content });
    return { status: 'ok', message: 'arquivo escrito', data };
  },
};

export const fileUpdatePatchTool: ToolDefinition<{ path: string; patch: string }> = {
  name: 'file_update_patch',
  description: 'Aplica patch fino em arquivo existente.',
  permission: 'project-write',
  scope: 'files',
  inputSchema: {
    description: 'Patch textual para ajuste fino.',
    properties: {
      path: { type: 'string', description: 'Arquivo a alterar', required: true },
      patch: { type: 'string', description: 'Patch ou instrução de atualização', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.fileUpdatePatch) {
      return { status: 'blocked', message: 'serviço fileUpdatePatch não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.fileUpdatePatch({ path: input.path, patch: input.patch });
    return { status: 'ok', message: 'patch aplicado', data };
  },
};

export const fileTools = [fileReadTool, fileWriteTool, fileUpdatePatchTool];
