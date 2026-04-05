import type { ToolDefinition } from '../types';

export const n8nWorkflowRunTool: ToolDefinition<{ workflow: string; payload?: unknown }> = {
  name: 'n8n_workflow_run',
  description: 'Dispara workflow controlado no n8n.',
  permission: 'external-call',
  scope: 'n8n',
  inputSchema: {
    description: 'Workflow e payload a disparar.',
    properties: {
      workflow: { type: 'string', description: 'Nome lógico do workflow', required: true },
      payload: { type: 'object', description: 'Payload opcional do workflow' },
    },
  },
  async execute(input, context) {
    if (!context.services?.n8nWorkflowRun) {
      return { status: 'blocked', message: 'serviço n8nWorkflowRun não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.n8nWorkflowRun({ workflow: input.workflow, payload: input.payload });
    return { status: 'ok', message: 'workflow n8n disparado', data };
  },
};

export const deployVpsTool: ToolDefinition<{ app: string; env: string; branch?: string; version?: string }> = {
  name: 'deploy_vps',
  description: 'Executa rotina controlada de deploy em alvo configurado.',
  permission: 'deploy',
  scope: 'deploy',
  inputSchema: {
    description: 'App e ambiente a publicar.',
    properties: {
      app: { type: 'string', description: 'Nome do app configurado', required: true },
      env: { type: 'string', description: 'Ambiente do app', required: true },
      branch: { type: 'string', description: 'Branch opcional do deploy' },
      version: { type: 'string', description: 'Versão opcional a registrar' },
    },
  },
  async execute(input, context) {
    if (!context.services?.deployVps) {
      return { status: 'blocked', message: 'serviço deployVps não configurado', error: 'service_unavailable' };
    }
    const data = await context.services.deployVps({
      app: input.app,
      env: input.env,
      branch: input.branch,
      version: input.version,
    });
    return { status: 'ok', message: 'deploy disparado', data };
  },
};

export const integrationTools = [n8nWorkflowRunTool, deployVpsTool];
