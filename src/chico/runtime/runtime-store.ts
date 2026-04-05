import type Database from 'better-sqlite3';
import type { AIProvider, AutonomyLevel } from '../types/runtime';

export type RuntimeStore = {
  getAIProvider: () => AIProvider;
  getProviderLabel: () => string;
  isExternalContactsEnabled: () => boolean;
  getAutonomyLevel: () => AutonomyLevel;
  isFreeModeEnabled: () => boolean;
  setAIProvider: (provider: string, isEnabled: (provider: AIProvider) => boolean) => { ok: boolean; message: string };
  setExternalContactsEnabled: (enabled: boolean) => { ok: boolean; message: string };
  setAutonomyLevel: (level: string) => { ok: boolean; message: string };
  setFreeModeEnabled: (enabled: boolean) => { ok: boolean; message: string };
};

function normalizeAIProvider(value: string): AIProvider {
  return value?.toLowerCase() === 'gemini' ? 'gemini' : 'chatgpt';
}

function getProviderLabel(provider: AIProvider): string {
  return provider === 'chatgpt' ? 'ChatGPT' : 'Gemini';
}

function normalizeAutonomyLevel(value: string): AutonomyLevel {
  if (value === 'observer' || value === 'assisted' || value === 'semi-auto' || value === 'autonomous') {
    return value;
  }
  return 'assisted';
}

export function createRuntimeStore(params: {
  sqlite: Database.Database;
  defaultAIProvider: string;
  defaultAllowExternalContacts: boolean;
  defaultAutonomyLevel?: string;
  defaultFreeModeEnabled?: boolean;
}): RuntimeStore {
  const { sqlite, defaultAIProvider, defaultAllowExternalContacts, defaultAutonomyLevel, defaultFreeModeEnabled } = params;

  function getConfigValue(key: string): string | null {
    const row = sqlite.prepare('SELECT value FROM app_config WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  function setConfigValue(key: string, value: string): void {
    sqlite.prepare(`
      INSERT INTO app_config (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `).run(key, value, new Date().toISOString());
  }

  let currentAIProvider: AIProvider = normalizeAIProvider(getConfigValue('ai_provider') || defaultAIProvider);
  let allowExternalContacts = (getConfigValue('allow_external_contacts') ?? String(defaultAllowExternalContacts)) === 'true';
  let autonomyLevel: AutonomyLevel = normalizeAutonomyLevel(getConfigValue('autonomy_level') || defaultAutonomyLevel || 'assisted');
  let freeModeEnabled = (getConfigValue('ai_free_mode') ?? String(!!defaultFreeModeEnabled)) === 'true';

  return {
    getAIProvider() {
      return currentAIProvider;
    },
    getProviderLabel() {
      return getProviderLabel(currentAIProvider);
    },
    isExternalContactsEnabled() {
      return allowExternalContacts;
    },
    getAutonomyLevel() {
      return autonomyLevel;
    },
    isFreeModeEnabled() {
      return freeModeEnabled;
    },
    setAIProvider(provider: string, isEnabled: (provider: AIProvider) => boolean) {
      const nextProvider = normalizeAIProvider(provider);
      if (!isEnabled(nextProvider)) {
        return { ok: false, message: `${nextProvider} não está habilitado no momento.` };
      }
      currentAIProvider = nextProvider;
      setConfigValue('ai_provider', nextProvider);
      return { ok: true, message: `Provider alterado para ${nextProvider}.` };
    },
    setExternalContactsEnabled(enabled: boolean) {
      allowExternalContacts = enabled;
      setConfigValue('allow_external_contacts', String(enabled));
      return {
        ok: true,
        message: enabled
          ? 'Outros contatos privados agora podem conversar com o Chico.'
          : 'O Chico voltou a responder só no seu chat próprio.',
      };
    },
    setAutonomyLevel(level: string) {
      autonomyLevel = normalizeAutonomyLevel(level);
      setConfigValue('autonomy_level', autonomyLevel);
      return { ok: true, message: `Nível de autonomia alterado para ${autonomyLevel}.` };
    },
    setFreeModeEnabled(enabled: boolean) {
      freeModeEnabled = enabled;
      setConfigValue('ai_free_mode', String(enabled));
      return {
        ok: true,
        message: enabled
          ? 'Modo gratuito ativado. O Chico prioriza Ollama/OpenRouter/Gemini antes do provider pago.'
          : 'Modo gratuito desativado. O Chico voltou a priorizar o provider principal selecionado.',
      };
    },
  };
}
