type OpenClawIntent =
  | 'personal-ops'
  | 'daily-routine'
  | 'memory'
  | 'general';

export type OpenClawPreview = {
  intent: OpenClawIntent;
  capabilities: string[];
  status: 'integrating';
};

export type OpenClawPersonalContext = {
  mode: string;
  pendingTasks: Array<{ id: string; text: string }>;
  todayAppointments: Array<{ id: string; text: string; dueAt: string }>;
  openReminders: Array<{ id: string; text: string; dueAt: string }>;
  openFinances: Array<{ id: string; kind: string; amount: number; note: string }>;
};

export type ExecuteOpenClawTaskInput = {
  text: string;
  provider: 'chatgpt' | 'gemini';
  remoteJid: string;
  webhookUrl?: string;
  personalContext: OpenClawPersonalContext;
  processWithChatGPT: (prompt: string, remoteJid: string) => Promise<string | null>;
  processWithGemini: (prompt: string, remoteJid: string) => Promise<string | null>;
};

export type ExecuteOpenClawTaskResult = {
  ok: boolean;
  reply: string | null;
  preview: OpenClawPreview;
};

async function executeOpenClawWebhook(input: {
  webhookUrl: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
  remoteJid: string;
  context: OpenClawPersonalContext;
  preview: OpenClawPreview;
}): Promise<string | null> {
  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'chico',
      engine: 'openclaw',
      remoteJid: input.remoteJid,
      provider: input.provider,
      text: input.text,
      personalContext: input.context,
      preview: input.preview,
      requestedAt: new Date().toISOString(),
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenClaw webhook respondeu com status ${response.status}.`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const payload = await response.json() as { reply?: unknown; message?: unknown; output?: unknown };
    return String(payload.reply || payload.message || payload.output || '').trim() || null;
  }

  const body = (await response.text()).trim();
  return body || null;
}

export function previewOpenClawIntent(input: string): OpenClawPreview {
  const normalized = input.toLowerCase();

  if (/(agenda|rotina|lembre|tarefas|prioridade|meu dia|compras|h[aá]bito|habito|financeiro)/.test(normalized)) {
    return {
      intent: 'personal-ops',
      capabilities: ['memória contextual', 'rotina', 'priorização', 'assistência pessoal'],
      status: 'integrating',
    };
  }

  if (/(bom dia|boa noite|resumo do dia|resumo da noite|acordar|dormir)/.test(normalized)) {
    return {
      intent: 'daily-routine',
      capabilities: ['briefing proativo', 'resumos', 'alertas', 'acompanhamento diário'],
      status: 'integrating',
    };
  }

  if (/(memoria|lembra de mim|perfil|prefer[êe]ncia)/.test(normalized)) {
    return {
      intent: 'memory',
      capabilities: ['perfil persistente', 'preferências', 'contexto pessoal'],
      status: 'integrating',
    };
  }

  return {
    intent: 'general',
    capabilities: ['assistência pessoal', 'contexto contínuo'],
    status: 'integrating',
  };
}

function buildOpenClawPrompt(input: {
  text: string;
  preview: OpenClawPreview;
  context: OpenClawPersonalContext;
}) {
  const { text, preview, context } = input;

  return [
    'Você é o modo OpenClaw do Chico OS.',
    'Atue como um assistente pessoal/autônomo forte, prático e contínuo.',
    'Responda em português do Brasil.',
    `Intenção detectada: ${preview.intent}.`,
    `Modo atual do usuário: ${context.mode}.`,
    `Tarefas pendentes: ${context.pendingTasks.length}.`,
    `Compromissos de hoje: ${context.todayAppointments.length}.`,
    `Lembretes abertos: ${context.openReminders.length}.`,
    `Itens financeiros abertos: ${context.openFinances.length}.`,
    '',
    'Quando fizer sentido, priorize:',
    '- o que vence hoje',
    '- o que destrava o dia',
    '- o que reduz risco ou atraso',
    '',
    'Se a pessoa pedir organização, entregue ordem de prioridade.',
    'Se pedir rotina, entregue plano claro e curto.',
    'Se pedir ajuda pessoal, responda como operador do dia a dia, não como coach genérico.',
    '',
    'Contexto imediato:',
    ...context.pendingTasks.slice(0, 5).map((item) => `Tarefa: ${item.text}`),
    ...context.todayAppointments.slice(0, 5).map((item) => `Agenda: ${item.text} - ${item.dueAt}`),
    ...context.openReminders.slice(0, 5).map((item) => `Lembrete: ${item.text} - ${item.dueAt}`),
    ...context.openFinances.slice(0, 5).map((item) => `Financeiro: ${item.kind} R$ ${item.amount.toFixed(2)} - ${item.note}`),
    '',
    `Pedido do usuário: ${text}`,
  ].join('\n');
}

export async function executeOpenClawTask(input: ExecuteOpenClawTaskInput): Promise<ExecuteOpenClawTaskResult> {
  const preview = previewOpenClawIntent(input.text);
  let reply: string | null = null;

  if (input.webhookUrl) {
    try {
      reply = await executeOpenClawWebhook({
        webhookUrl: input.webhookUrl,
        text: input.text,
        provider: input.provider,
        remoteJid: input.remoteJid,
        context: input.personalContext,
        preview,
      });
    } catch {
      reply = null;
    }
  }

  if (reply) {
    return {
      ok: true,
      reply,
      preview,
    };
  }

  const prompt = buildOpenClawPrompt({
    text: input.text,
    preview,
    context: input.personalContext,
  });

  reply = input.provider === 'chatgpt'
    ? await input.processWithChatGPT(prompt, input.remoteJid)
    : await input.processWithGemini(prompt, input.remoteJid);

  return {
    ok: !!reply,
    reply,
    preview,
  };
}
