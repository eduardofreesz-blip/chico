import type { ToolDefinition } from '../types';

export const repoListTool: ToolDefinition<{ root?: string }> = {
  name: 'repo_list',
  description: 'Lista a estrutura do projeto ou de uma pasta do repo.',
  permission: 'safe',
  scope: 'repo',
  inputSchema: {
    description: 'Pasta opcional relativa ao root.',
    properties: {
      root: { type: 'string', description: 'Subpasta opcional do projeto' },
    },
  },
  async execute(input, context) {
    if (!context.services?.repoList) {
      return { status: 'blocked', message: 'serviço repoList não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.repoList({ root: input.root });
    return { status: 'ok', message: 'estrutura do projeto carregada', data };
  },
};

export const repoSearchTool: ToolDefinition<{ query: string; root?: string }> = {
  name: 'repo_search',
  description: 'Busca string ou padrão dentro do projeto.',
  permission: 'safe',
  scope: 'repo',
  inputSchema: {
    description: 'Busca textual no projeto.',
    properties: {
      query: { type: 'string', description: 'Texto ou padrão da busca', required: true },
      root: { type: 'string', description: 'Subpasta opcional do projeto' },
    },
  },
  async execute(input, context) {
    if (!context.services?.repoSearch) {
      return { status: 'blocked', message: 'serviço repoSearch não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.repoSearch({ query: input.query, root: input.root });
    return { status: 'ok', message: 'busca do projeto concluída', data };
  },
};

export const repoTools = [repoListTool, repoSearchTool];
