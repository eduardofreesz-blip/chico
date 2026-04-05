import type { AIProvider } from '../types/runtime';

export type AIFallbackProvider = 'ollama' | 'openrouter' | 'gemini' | 'chatgpt';

export type AIConfig = {
  geminiApiKey: string;
  geminiModel: string;
  chatgptApiKey: string;
  chatgptModel: string;
  openRouterApiKey: string;
  openRouterModel: string;
  openRouterBaseUrl: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  freeModeEnabled: boolean;
  freeModeOrder: AIFallbackProvider[];
  openaiTranscriptionModel: string;
  openaiTtsModel: string;
  openaiTtsVoice: string;
};

function normalizeFreeModeOrder(value: string | undefined): AIFallbackProvider[] {
  const allowed: AIFallbackProvider[] = ['ollama', 'openrouter', 'gemini', 'chatgpt'];
  const parsed = String(value || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item): item is AIFallbackProvider => allowed.includes(item as AIFallbackProvider));

  return parsed.length ? parsed : ['ollama', 'openrouter', 'gemini', 'chatgpt'];
}

export function loadAIConfig(env: NodeJS.ProcessEnv): AIConfig {
  return {
    geminiApiKey: env.GEMINI_API_KEY || '',
    geminiModel: env.GEMINI_MODEL || 'gemini-2.5-flash-lite',
    chatgptApiKey: env.CHATGPT_API_KEY || env.OPENAI_API_KEY || '',
    chatgptModel: env.CHATGPT_MODEL || 'gpt-5.4',
    openRouterApiKey: env.OPENROUTER_API_KEY || '',
    openRouterModel: env.OPENROUTER_MODEL || '',
    openRouterBaseUrl: env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
    ollamaBaseUrl: env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    ollamaModel: env.OLLAMA_MODEL || 'qwen2.5:7b-instruct',
    freeModeEnabled: ['1', 'true', 'yes', 'sim'].includes((env.AI_FREE_MODE || '').toLowerCase()),
    freeModeOrder: normalizeFreeModeOrder(env.AI_FALLBACK_ORDER),
    openaiTranscriptionModel: env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-4o-mini-transcribe',
    openaiTtsModel: env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts',
    openaiTtsVoice: env.OPENAI_TTS_VOICE || 'alloy',
  };
}

export function isProviderEnabled(provider: AIProvider, flags: { chatgptEnabled: boolean; geminiEnabled: boolean }): boolean {
  return provider === 'gemini' ? flags.geminiEnabled : flags.chatgptEnabled;
}

export function getProviderLabel(provider: AIProvider): string {
  return provider === 'chatgpt' ? 'ChatGPT' : 'Gemini';
}
