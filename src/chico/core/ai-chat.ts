import OpenAI from 'openai';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { AIFallbackProvider } from './ai';

type ChatDeps = {
  chatgptEnabled: boolean;
  geminiEnabled: boolean;
  openRouterEnabled: boolean;
  ollamaEnabled: boolean;
  freeModeEnabled: boolean;
  chatgptModel: string;
  geminiModel: string;
  openRouterModel: string;
  openRouterBaseUrl: string;
  openRouterApiKey: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  freeModeOrder: AIFallbackProvider[];
  openaiClient: OpenAI | null;
  geminiModelClient: any;
  wait: (ms: number) => Promise<unknown>;
  loadChatHistory: (remoteJid: string) => any[];
  saveChatHistory: (remoteJid: string, history: any[]) => void;
  getDeveloperSystemPrompt: (remoteJid?: string, text?: string) => string;
  getEffectiveMode: (remoteJid: string, text?: string) => string;
  getModeInstruction: (mode: any) => string;
};

const execFileAsync = promisify(execFile);

function convertHistoryForOpenAI(history: any[]): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  return history.map((item: any) => {
    if (item.role === 'model') {
      return { role: 'assistant', content: item.parts?.[0]?.text || '' };
    }
    return { role: item.role as 'user' | 'assistant', content: item.parts?.[0]?.text || '' };
  });
}

function toOpenAIHistory(history: any[]): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  if (!history.length) return [];

  const isGeminiFormat = history[0].parts || history.some((item: any) => item.role === 'model');
  if (isGeminiFormat) {
    return convertHistoryForOpenAI(history);
  }

  return history.map((item: any) => {
    if (item.role === 'model') {
      return { ...item, role: 'assistant' };
    }
    return item;
  }) as OpenAI.Chat.Completions.ChatCompletionMessageParam[];
}

function toGeminiHistory(history: any[]): any[] {
  if (!history.length) return [];

  if (!history[0].parts) {
    return history.map((item: any) => {
      const content = typeof item.content === 'string' ? item.content : '';
      if (item.role === 'assistant') {
        return { role: 'model', parts: [{ text: content }] };
      }
      return { role: item.role, parts: [{ text: content }] };
    });
  }

  if (history.some((item: any) => item.role === 'assistant')) {
    return history.map((item: any) => {
      if (item.role === 'assistant') {
        const content = typeof item.content === 'string' ? item.content : '';
        return { role: 'model', parts: [{ text: content }] };
      }
      if (item.parts) {
        return item;
      }
      const content = typeof item.content === 'string' ? item.content : '';
      return { role: item.role, parts: [{ text: content }] };
    });
  }

  return history;
}

function toPlainTextHistory(history: any[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  return toOpenAIHistory(history)
    .filter((item) => item.role === 'user' || item.role === 'assistant')
    .map((item) => {
      const content = typeof item.content === 'string'
        ? item.content
        : Array.isArray(item.content)
          ? item.content.map((part: any) => part?.text || '').join('\n')
          : '';
      return {
        role: item.role as 'user' | 'assistant',
        content,
      };
    })
    .filter((item) => item.content.trim().length > 0);
}

function buildSystemInstruction(deps: ChatDeps, remoteJid: string, textMessage: string): string {
  const effectiveMode = deps.getEffectiveMode(remoteJid, textMessage);
  return `${deps.getDeveloperSystemPrompt(remoteJid, textMessage)} ${deps.getModeInstruction(effectiveMode)}`;
}

function persistOpenAIStyleHistory(
  deps: ChatDeps,
  remoteJid: string,
  history: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  responseText: string,
) {
  const nextHistory = [
    ...history,
    {
      role: 'assistant' as const,
      content: responseText,
    },
  ];
  deps.saveChatHistory(remoteJid, nextHistory);
}

function persistGeminiStyleHistory(
  deps: ChatDeps,
  remoteJid: string,
  history: any[],
  responseText: string,
) {
  deps.saveChatHistory(remoteJid, [
    ...history,
    {
      role: 'model',
      parts: [{ text: responseText }],
    },
  ]);
}

function isFallbackWorthyText(text: string | null): boolean {
  if (!text) return true;
  const normalized = text.toLowerCase();
  return (
    normalized.includes('api key') ||
    normalized.includes('não está disponível') ||
    normalized.includes('nao esta disponivel') ||
    normalized.includes('quota') ||
    normalized.includes('limite de requisições') ||
    normalized.includes('limite de requisicoes') ||
    normalized.includes('modelo') && normalized.includes('não foi encontrado')
  );
}

export function createAIChatHandlers(deps: ChatDeps) {
  let geminiRuntimeDisabled = false;
  let geminiRuntimeDisabledReason = '';

  function disableGeminiRuntime(reason: string) {
    if (!geminiRuntimeDisabled) {
      console.log(`⚠️ Gemini desativado no runtime: ${reason}`);
    }
    geminiRuntimeDisabled = true;
    geminiRuntimeDisabledReason = reason;
  }

  async function processWithChatGPT(textMessage: string, remoteJid: string, retryCount: number = 0): Promise<string | null> {
    if (!deps.chatgptEnabled || !deps.openaiClient) {
      return null;
    }

    const maxRetries = 2;

    try {
      let openaiHistory = toOpenAIHistory(deps.loadChatHistory(remoteJid));
      const systemMessage: OpenAI.Chat.Completions.ChatCompletionMessageParam = {
        role: 'system',
        content: buildSystemInstruction(deps, remoteJid, textMessage),
      };

      openaiHistory = openaiHistory.filter((item: any) => item.role !== 'system');
      openaiHistory.push({
        role: 'user',
        content: textMessage,
      });

      if (openaiHistory.length > 20) {
        openaiHistory = openaiHistory.slice(-20);
      }

      const modelVersionMatch = deps.chatgptModel.match(/gpt-(\d+)/);
      const modelVersion = modelVersionMatch ? parseInt(modelVersionMatch[1], 10) : 0;
      const isNewModel = modelVersion >= 4 || deps.chatgptModel.includes('o1');
      const isRestrictedModel = modelVersion >= 5 || deps.chatgptModel.includes('o1');

      const completionParams: any = {
        model: deps.chatgptModel,
        messages: [systemMessage, ...openaiHistory],
      };

      if (!isRestrictedModel) {
        completionParams.temperature = 0.7;
      }

      if (isNewModel) {
        completionParams.max_completion_tokens = 2000;
      } else {
        completionParams.max_tokens = 2000;
      }

      const completion = await deps.openaiClient.chat.completions.create(completionParams);
      const responseText = completion.choices[0]?.message?.content || null;

      if (responseText) {
        persistOpenAIStyleHistory(deps, remoteJid, openaiHistory, responseText);
        return responseText;
      }

      return null;
    } catch (error: any) {
      if (error.status === 429) {
        const retryAfter = error.headers?.['retry-after']
          ? parseInt(error.headers['retry-after'], 10) * 1000
          : 30000;

        if (retryCount < maxRetries) {
          console.log(`⏳ Quota excedida. Aguardando ${retryAfter / 1000}s antes de tentar novamente... (tentativa ${retryCount + 1}/${maxRetries})`);
          await deps.wait(retryAfter);
          return processWithChatGPT(textMessage, remoteJid, retryCount + 1);
        }
        console.error('❌ Erro ao processar com ChatGPT: Quota excedida após múltiplas tentativas');
        return `Desculpe, atingi o limite de requisições do modelo ${deps.chatgptModel}. Por favor, tente novamente em alguns minutos.`;
      }

      console.error('❌ Erro ao processar com ChatGPT:', error.message || error);

      if (error.message?.includes('quota') || error.message?.includes('Quota') || error.message?.includes('rate_limit')) {
        return `Desculpe, o modelo ${deps.chatgptModel} não está disponível no seu plano atual ou a quota foi excedida. Tente novamente mais tarde.`;
      }

      if (error.status === 404) {
        return `Desculpe, o modelo ${deps.chatgptModel} não foi encontrado ou não está disponível. Verifique se o nome do modelo está correto.`;
      }

      if (error.status === 401) {
        return 'Desculpe, a API key do ChatGPT está inválida. Verifique a configuração no arquivo .env.';
      }

      return null;
    }
  }

  async function processWithGemini(textMessage: string, remoteJid: string, retryCount: number = 0): Promise<string | null> {
    if (!deps.geminiEnabled || !deps.geminiModelClient || geminiRuntimeDisabled) {
      return null;
    }

    const maxRetries = 2;

    try {
      let chatHistory = toGeminiHistory(deps.loadChatHistory(remoteJid));

      chatHistory.push({
        role: 'user',
        parts: [{ text: textMessage }],
      });

      if (chatHistory.length > 20) {
        chatHistory = chatHistory.slice(-20);
      }

      const result = await deps.geminiModelClient.generateContent({
        systemInstruction: buildSystemInstruction(deps, remoteJid, textMessage),
        contents: chatHistory,
        generationConfig: {
          maxOutputTokens: 2000,
          temperature: 0.7,
        },
      });

      const responseText = result.response.text() || null;

      if (responseText) {
        persistGeminiStyleHistory(deps, remoteJid, chatHistory, responseText);
        return responseText;
      }

      return null;
    } catch (error: any) {
      if (error.status === 429) {
        const retryDelay = error.errorDetails?.[2]?.retryDelay
          ? parseInt(error.errorDetails[2].retryDelay.replace('s', ''), 10) * 1000
          : 30000;

        if (retryCount < maxRetries) {
          console.log(`⏳ Quota excedida. Aguardando ${retryDelay / 1000}s antes de tentar novamente... (tentativa ${retryCount + 1}/${maxRetries})`);
          await deps.wait(retryDelay);
          return processWithGemini(textMessage, remoteJid, retryCount + 1);
        }
        console.error('❌ Erro ao processar com Gemini: Quota excedida após múltiplas tentativas');
        return `Desculpe, atingi o limite de requisições do modelo ${deps.geminiModel}. Por favor, tente novamente em alguns minutos ou configure um modelo diferente no arquivo .env.`;
      }

      console.error('❌ Erro ao processar com Gemini:', error.message || error);

      const suspended =
        error?.status === 403 &&
        (
          String(error?.message || '').includes('CONSUMER_SUSPENDED') ||
          String(error?.message || '').includes('has been suspended') ||
          String(error?.message || '').includes('Permission denied')
        );

      if (suspended) {
        disableGeminiRuntime('API key suspensa ou sem permissão.');
        return deps.freeModeEnabled
          ? null
          : `Desculpe, a chave do Gemini está suspensa no momento. ${geminiRuntimeDisabledReason}`;
      }

      if (error.message?.includes('quota') || error.message?.includes('Quota')) {
        return `Desculpe, o modelo ${deps.geminiModel} não está disponível no seu plano atual. Tente usar um modelo compatível com o plano gratuito.`;
      }

      if (error.status === 404) {
        return `Desculpe, o modelo ${deps.geminiModel} não foi encontrado ou não está disponível. Verifique se o nome do modelo está correto.`;
      }

      return null;
    }
  }

  async function processWithOllamaCli(textMessage: string, remoteJid: string): Promise<string | null> {
    if (!deps.ollamaModel) {
      return null;
    }

    try {
      let history = toPlainTextHistory(deps.loadChatHistory(remoteJid));
      history.push({ role: 'user', content: textMessage });

      if (history.length > 12) {
        history = history.slice(-12);
      }

      const transcript = history
        .map((item) => `${item.role === 'assistant' ? 'Assistente' : 'Usuário'}: ${item.content}`)
        .join('\n\n');

      const prompt = [
        buildSystemInstruction(deps, remoteJid, textMessage),
        '',
        'Histórico recente:',
        transcript,
        '',
        'Responda à última mensagem do usuário.',
      ].join('\n');

      const { stdout } = await execFileAsync('ollama', ['run', deps.ollamaModel, prompt], {
        timeout: 180_000,
        maxBuffer: 1024 * 1024 * 4,
      });

      const responseText = String(stdout || '').trim() || null;
      if (responseText) {
        persistOpenAIStyleHistory(deps, remoteJid, toOpenAIHistory(history), responseText);
        return responseText;
      }

      return null;
    } catch (error: any) {
      console.error('❌ Erro ao processar com Ollama CLI:', error.message || error);
      return null;
    }
  }

  async function processWithOpenRouter(textMessage: string, remoteJid: string): Promise<string | null> {
    if (!deps.openRouterEnabled || !deps.openRouterApiKey || !deps.openRouterModel) {
      return null;
    }

    try {
      let history = toOpenAIHistory(deps.loadChatHistory(remoteJid)).filter((item: any) => item.role !== 'system');
      history.push({ role: 'user', content: textMessage });

      if (history.length > 20) {
        history = history.slice(-20);
      }

      const response = await fetch(`${deps.openRouterBaseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deps.openRouterApiKey}`,
          'HTTP-Referer': 'https://chico.local',
          'X-Title': 'Chico',
        },
        body: JSON.stringify({
          model: deps.openRouterModel,
          messages: [
            { role: 'system', content: buildSystemInstruction(deps, remoteJid, textMessage) },
            ...history,
          ],
          temperature: 0.7,
          max_tokens: 2000,
        }),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        console.error('❌ Erro ao processar com OpenRouter:', response.status, errorBody);
        return response.status === 401
          ? 'Desculpe, a API key do OpenRouter está inválida. Verifique a configuração no arquivo .env.'
          : null;
      }

      const data = await response.json() as any;
      const responseText = data?.choices?.[0]?.message?.content || null;
      if (responseText) {
        persistOpenAIStyleHistory(deps, remoteJid, history, responseText);
      }
      return responseText;
    } catch (error: any) {
      console.error('❌ Erro ao processar com OpenRouter:', error.message || error);
      return null;
    }
  }

  async function processWithOllama(textMessage: string, remoteJid: string): Promise<string | null> {
    if (!deps.ollamaEnabled || !deps.ollamaModel || !deps.ollamaBaseUrl) {
      return null;
    }

    try {
      let history = toPlainTextHistory(deps.loadChatHistory(remoteJid));
      history.push({ role: 'user', content: textMessage });

      if (history.length > 20) {
        history = history.slice(-20);
      }

      const response = await fetch(`${deps.ollamaBaseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: deps.ollamaModel,
          stream: false,
          messages: [
            { role: 'system', content: buildSystemInstruction(deps, remoteJid, textMessage) },
            ...history,
          ],
        }),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        console.error('❌ Erro ao processar com Ollama:', response.status, errorBody);
        return null;
      }

      const data = await response.json() as any;
      const responseText = data?.message?.content || data?.response || null;
      if (responseText) {
        persistOpenAIStyleHistory(deps, remoteJid, history, responseText);
      }
      return responseText;
    } catch (error: any) {
      console.error('❌ Erro ao processar com Ollama HTTP:', error.message || error);
      console.log('↪️ Tentando fallback local via ollama CLI...');
      return processWithOllamaCli(textMessage, remoteJid);
    }
  }

  async function processWithFreeMode(textMessage: string, remoteJid: string): Promise<{ reply: string | null; effectiveProvider: AIFallbackProvider | null }> {
    const handlers: Record<AIFallbackProvider, () => Promise<string | null>> = {
      ollama: () => processWithOllama(textMessage, remoteJid),
      openrouter: () => processWithOpenRouter(textMessage, remoteJid),
      gemini: () => processWithGemini(textMessage, remoteJid),
      chatgpt: () => processWithChatGPT(textMessage, remoteJid),
    };

    for (const provider of deps.freeModeOrder) {
      const responseText = await handlers[provider]();
      if (responseText && !isFallbackWorthyText(responseText)) {
        return { reply: responseText, effectiveProvider: provider };
      }
    }

    return { reply: null, effectiveProvider: null };
  }

  return {
    processWithChatGPT,
    processWithGemini,
    processWithOpenRouter,
    processWithOllama,
    processWithFreeMode,
  };
}
