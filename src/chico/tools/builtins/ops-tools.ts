import type { ToolDefinition } from '../types';

export const httpRequestTool: ToolDefinition<{ method: 'GET' | 'POST'; url: string; body?: string }> = {
  name: 'http_request',
  description: 'Executa requisição HTTP controlada.',
  permission: 'external-call',
  scope: 'http',
  inputSchema: {
    description: 'Método, URL e corpo opcional.',
    properties: {
      method: { type: 'string', description: 'Método HTTP GET ou POST', required: true },
      url: { type: 'string', description: 'URL de destino', required: true },
      body: { type: 'string', description: 'Corpo JSON opcional para POST' },
    },
  },
  async execute(input, context) {
    if (!context.services?.httpRequest) {
      return { status: 'blocked', message: 'serviço httpRequest não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.httpRequest({
      method: input.method,
      url: input.url,
      body: input.body,
    });
    return { status: 'ok', message: 'requisição HTTP executada', data };
  },
};

export const webhookCallTool: ToolDefinition<{ url: string; body: string }> = {
  name: 'webhook_call',
  description: 'Dispara webhook HTTP POST controlado.',
  permission: 'external-call',
  scope: 'webhook',
  inputSchema: {
    description: 'URL e corpo JSON do webhook.',
    properties: {
      url: { type: 'string', description: 'URL do webhook', required: true },
      body: { type: 'string', description: 'Corpo JSON serializado', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.webhookCall) {
      return { status: 'blocked', message: 'serviço webhookCall não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.webhookCall({ url: input.url, body: input.body });
    return { status: 'ok', message: 'webhook disparado', data };
  },
};

export const dbTablesTool: ToolDefinition<Record<string, never>> = {
  name: 'db_tables',
  description: 'Lista tabelas disponíveis no banco local.',
  permission: 'safe',
  scope: 'database',
  inputSchema: {
    description: 'Sem parâmetros.',
    properties: {},
  },
  async execute(_input, context) {
    if (!context.services?.dbTables) {
      return { status: 'blocked', message: 'serviço dbTables não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.dbTables();
    return { status: 'ok', message: 'tabelas carregadas', data };
  },
};

export const dbSchemaTool: ToolDefinition<{ table: string }> = {
  name: 'db_schema',
  description: 'Consulta o schema de uma tabela do banco local.',
  permission: 'safe',
  scope: 'database',
  inputSchema: {
    description: 'Nome da tabela.',
    properties: {
      table: { type: 'string', description: 'Tabela a inspecionar', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.dbSchema) {
      return { status: 'blocked', message: 'serviço dbSchema não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.dbSchema({ table: input.table });
    return { status: 'ok', message: 'schema carregado', data };
  },
};

export const dbQueryTool: ToolDefinition<{ sql: string }> = {
  name: 'db_query',
  description: 'Executa query read-only no banco local.',
  permission: 'safe',
  scope: 'database',
  inputSchema: {
    description: 'SQL somente leitura.',
    properties: {
      sql: { type: 'string', description: 'Query SQL', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.dbQuery) {
      return { status: 'blocked', message: 'serviço dbQuery não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.dbQuery({ sql: input.sql });
    return { status: 'ok', message: 'query executada', data };
  },
};

export const sshExecTool: ToolDefinition<{ host: string; command: string }> = {
  name: 'ssh_exec',
  description: 'Executa comando SSH controlado em ambiente remoto.',
  permission: 'runtime-exec',
  scope: 'ssh',
  inputSchema: {
    description: 'Host/ambiente e comando seguro.',
    properties: {
      host: { type: 'string', description: 'Host ou alias de ambiente', required: true },
      command: { type: 'string', description: 'Comando remoto permitido', required: true },
    },
  },
  async execute(input, context) {
    if (!context.services?.sshExec) {
      return { status: 'blocked', message: 'serviço sshExec não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.sshExec({ host: input.host, command: input.command });
    return { status: 'ok', message: 'execução SSH concluída', data };
  },
};

export const opsTools = [
  httpRequestTool,
  webhookCallTool,
  dbTablesTool,
  dbSchemaTool,
  dbQueryTool,
  sshExecTool,
];
