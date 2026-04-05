import { randomUUID } from 'crypto';
import { ToolRegistry } from './tool-registry';
import type { ToolAuthorizationResult, ToolContext, ToolExecutionResult, ToolRunRecord } from './types';

type ToolRunnerOptions = {
  authorize?: (input: {
    toolName: string;
    input: Record<string, unknown>;
    context: ToolContext;
  }) => Promise<ToolAuthorizationResult | null> | ToolAuthorizationResult | null;
  onComplete?: (record: ToolRunRecord, context: ToolContext) => void | Promise<void>;
};

type ToolRunnerStats = {
  totalRuns: number;
  byStatus: Record<string, number>;
  lastRun: Pick<ToolRunRecord, 'executionId' | 'toolName' | 'status' | 'startedAt' | 'durationMs'> | null;
};

export class ToolRunner {
  private readonly registry: ToolRegistry;
  private readonly authorize?: ToolRunnerOptions['authorize'];
  private readonly onComplete?: ToolRunnerOptions['onComplete'];
  private totalRuns = 0;
  private readonly byStatus: Record<string, number> = {};
  private lastRun: ToolRunnerStats['lastRun'] = null;

  constructor(registry: ToolRegistry, options: ToolRunnerOptions = {}) {
    this.registry = registry;
    this.authorize = options.authorize;
    this.onComplete = options.onComplete;
  }

  getStats(): ToolRunnerStats {
    return {
      totalRuns: this.totalRuns,
      byStatus: { ...this.byStatus },
      lastRun: this.lastRun,
    };
  }

  async execute(name: string, input: Record<string, unknown>, context: ToolContext): Promise<ToolRunRecord> {
    const tool = this.registry.get(name);
    const startedAt = new Date().toISOString();
    const start = Date.now();

    if (!tool) {
      const missing: ToolRunRecord = {
        executionId: randomUUID(),
        toolName: name,
        permission: 'safe',
        scope: 'project',
        status: 'error',
        message: `tool não encontrada: ${name}`,
        error: 'tool_not_found',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - start,
        input,
      };
      await this.finalize(missing, context);
      return missing;
    }

    if (this.authorize) {
      const authorization = await this.authorize({
        toolName: tool.name,
        input,
        context,
      });

      if (authorization && !authorization.allowed) {
        const blocked: ToolRunRecord = {
          executionId: randomUUID(),
          toolName: tool.name,
          permission: tool.permission,
          scope: tool.scope,
          status: authorization.status,
          message: authorization.message,
          error: authorization.error,
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - start,
          input,
          data: authorization.data,
        };
        await this.finalize(blocked, context);
        return blocked;
      }
    }

    try {
      const result: ToolExecutionResult = await tool.execute(input, context);
      const record: ToolRunRecord = {
        executionId: randomUUID(),
        toolName: tool.name,
        permission: tool.permission,
        scope: tool.scope,
        status: result.status,
        message: result.message,
        error: result.error,
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - start,
        input,
        data: result.data,
      };
      await this.finalize(record, context);
      return record;
    } catch (error: any) {
      const failed: ToolRunRecord = {
        executionId: randomUUID(),
        toolName: tool.name,
        permission: tool.permission,
        scope: tool.scope,
        status: 'error',
        message: error?.message || 'erro desconhecido',
        error: error?.stack || error?.message || 'tool_runner_error',
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - start,
        input,
      };
      await this.finalize(failed, context);
      return failed;
    }
  }

  private async finalize(record: ToolRunRecord, context: ToolContext) {
    this.totalRuns += 1;
    this.byStatus[record.status] = (this.byStatus[record.status] || 0) + 1;
    this.lastRun = {
      executionId: record.executionId,
      toolName: record.toolName,
      status: record.status,
      startedAt: record.startedAt,
      durationMs: record.durationMs,
    };
    if (this.onComplete) {
      await this.onComplete(record, context);
    }
  }
}
