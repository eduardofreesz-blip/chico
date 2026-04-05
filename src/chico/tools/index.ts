import { ToolRegistry } from './tool-registry';
import { fileTools } from './builtins/file-tools';
import { gitTools } from './builtins/git-tools';
import { integrationTools } from './builtins/integration-tools';
import { memoryTools } from './builtins/memory-tools';
import { opsTools } from './builtins/ops-tools';
import { repoTools } from './builtins/repo-tools';
import { terminalTools } from './builtins/terminal-tools';

export * from './types';
export * from './tool-registry';
export * from './tool-runner';

export function createDefaultToolRegistry() {
  const registry = new ToolRegistry();
  registry.registerMany([
    ...memoryTools,
    ...repoTools,
    ...fileTools,
    ...gitTools,
    ...terminalTools,
    ...opsTools,
    ...integrationTools,
  ]);
  return registry;
}
