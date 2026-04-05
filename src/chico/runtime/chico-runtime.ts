import type { AIProvider, RuntimeConfig } from '../types/runtime';

export type RuntimeStateInput = {
  aiProvider: AIProvider;
  allowExternalContacts: boolean;
  autonomyLevel: RuntimeConfig['autonomyLevel'];
  chatgptEnabled: boolean;
  geminiEnabled: boolean;
};

export function buildRuntimeConfig(input: RuntimeStateInput): RuntimeConfig {
  return {
    aiProvider: input.aiProvider,
    allowExternalContacts: input.allowExternalContacts,
    autonomyLevel: input.autonomyLevel,
    availableProviders: {
      chatgpt: input.chatgptEnabled,
      gemini: input.geminiEnabled,
    },
  };
}

export function getProviderLabel(provider: AIProvider): string {
  return provider === 'chatgpt' ? 'ChatGPT' : 'Gemini';
}
