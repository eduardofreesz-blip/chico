import type { ToolContext, ToolDefinition, ToolExecutionResult } from './types';

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition<any>>();

  register(tool: ToolDefinition<any>) {
    this.tools.set(tool.name, tool);
    return this;
  }

  registerMany(tools: ToolDefinition<any>[]) {
    tools.forEach((tool) => this.register(tool));
    return this;
  }

  get(name: string) {
    return this.tools.get(name);
  }

  list() {
    return [...this.tools.values()];
  }

  async execute(name: string, input: Record<string, unknown>, context: ToolContext): Promise<ToolExecutionResult> {
    const tool = this.get(name);
    if (!tool) {
      return {
        status: 'error',
        message: `tool não encontrada: ${name}`,
        error: 'tool_not_found',
      };
    }

    return tool.execute(input, context);
  }
}
