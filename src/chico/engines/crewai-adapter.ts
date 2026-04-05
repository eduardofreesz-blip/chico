export type CrewAISpecialist =
  | 'researcher'
  | 'strategist'
  | 'writer'
  | 'analyst';

export type CrewAIPreview = {
  specialists: CrewAISpecialist[];
  objective: string;
  status: 'integrating' | 'ready';
};

export type ExecuteCrewAITaskInput = {
  text: string;
  provider: 'chatgpt' | 'gemini';
  remoteJid: string;
  webhookUrl?: string;
  processWithChatGPT: (prompt: string, remoteJid: string) => Promise<string | null>;
  processWithGemini: (prompt: string, remoteJid: string) => Promise<string | null>;
};

export type ExecuteCrewAITaskResult = {
  ok: boolean;
  reply: string | null;
  preview: CrewAIPreview;
  source: 'webhook' | 'fallback';
  heading: string;
  sources: string[];
  webhookError?: string;
};

async function executeCrewAIWebhook(input: {
  webhookUrl: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
  remoteJid: string;
  preview: CrewAIPreview;
}): Promise<{ reply: string | null; heading: string; sources: string[] }> {
  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'chico',
      engine: 'crewai',
      remoteJid: input.remoteJid,
      provider: input.provider,
      text: input.text,
      preview: input.preview,
      requestedAt: new Date().toISOString(),
    }),
  });

  if (!response.ok) {
    throw new Error(`CrewAI webhook respondeu com status ${response.status}.`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const payload = await response.json() as {
      reply?: unknown;
      message?: unknown;
      output?: unknown;
      heading?: unknown;
      sources?: unknown;
    };
    return {
      reply: String(payload.reply || payload.message || payload.output || '').trim() || null,
      heading: String(payload.heading || input.text).trim() || input.text,
      sources: Array.isArray(payload.sources) ? payload.sources.map((item) => String(item)).filter(Boolean) : [],
    };
  }

  const body = (await response.text()).trim();
  return {
    reply: body || null,
    heading: input.text,
    sources: [],
  };
}

export function previewCrewAITask(input: string): CrewAIPreview {
  const normalized = input.toLowerCase();

  if (/(pesquise|compare|pesquisa|an[aá]lise profunda)/.test(normalized)) {
    return {
      specialists: ['researcher', 'analyst'],
      objective: 'investigar e comparar com profundidade',
      status: 'integrating',
    };
  }

  if (/(estrat[eé]gia|planejamento|crescimento|oferta|posicionamento)/.test(normalized)) {
    return {
      specialists: ['strategist', 'analyst', 'writer'],
      objective: 'definir estratégia com recomendação acionável',
      status: 'integrating',
    };
  }

  return {
    specialists: ['researcher', 'writer'],
    objective: 'produzir síntese colaborativa',
    status: 'integrating',
  };
}

export async function executeCrewAITask(input: ExecuteCrewAITaskInput): Promise<ExecuteCrewAITaskResult> {
  const preview = {
    ...previewCrewAITask(input.text),
    status: input.webhookUrl ? 'ready' as const : 'integrating' as const,
  };
  let reply: string | null = null;
  let heading = input.text;
  let sources: string[] = [];
  let webhookError = '';

  if (input.webhookUrl) {
    try {
      const webhookResult = await executeCrewAIWebhook({
        webhookUrl: input.webhookUrl,
        text: input.text,
        provider: input.provider,
        remoteJid: input.remoteJid,
        preview,
      });
      reply = webhookResult.reply;
      heading = webhookResult.heading;
      sources = webhookResult.sources;
    } catch (error: any) {
      webhookError = error?.message || 'webhook crewai indisponível';
      reply = null;
    }
  }

  if (reply) {
    return {
      ok: true,
      reply,
      preview,
      source: 'webhook',
      heading,
      sources,
    };
  }

  const prompt = [
    'Você é o modo CrewAI do Chico OS.',
    'Atue como uma equipe coordenada de especialistas.',
    'Responda em português do Brasil.',
    `Especialistas simulados: ${preview.specialists.join(', ')}.`,
    `Objetivo da equipe: ${preview.objective}.`,
    '',
    'Estruture a resposta em três partes curtas:',
    '1. leitura dos especialistas',
    '2. recomendação consolidada',
    '3. próximo passo prático',
    '',
    `Pedido do usuário: ${input.text}`,
  ].join('\n');

  reply = input.provider === 'chatgpt'
    ? await input.processWithChatGPT(prompt, input.remoteJid)
    : await input.processWithGemini(prompt, input.remoteJid);

  return {
    ok: !!reply,
    reply,
    preview,
    source: 'fallback',
    heading: input.text,
    sources: [],
    webhookError: webhookError || undefined,
  };
}
