export type OpenHandsPreview = {
  lane: 'bugfix' | 'feature' | 'automation' | 'deploy' | 'general-dev';
  actions: string[];
  status: 'integrating';
};

export type ExecuteOpenHandsTaskInput = {
  text: string;
  provider: 'chatgpt' | 'gemini';
  remoteJid: string;
  webhookUrl?: string;
  diagnostics?: {
    connectionState: string;
    pendingActions: number;
    alertsLogged: number;
    executionsLogged: number;
    interactionsLogged: number;
    users: number;
    dbStatus: string;
    authStatus: string;
    tmpStatus: string;
    n8n: {
      configured: boolean;
      flowWebhook: boolean;
      orderWebhook: boolean;
      alertWebhook: boolean;
      morningWebhook: boolean;
      nightWebhook: boolean;
      pm2Webhook: boolean;
    };
    pm2Processes?: Array<{
      name: string;
      status: string;
      restarts: number;
      pm_id: number;
    }>;
    chicoLogs?: string;
    n8nLogs?: string;
    autoChecksRan?: string[];
  };
  processWithChatGPT: (prompt: string, remoteJid: string) => Promise<string | null>;
  processWithGemini: (prompt: string, remoteJid: string) => Promise<string | null>;
};

export type ExecuteOpenHandsTaskResult = {
  ok: boolean;
  reply: string | null;
  preview: OpenHandsPreview;
};

async function executeOpenHandsWebhook(input: {
  webhookUrl: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
  remoteJid: string;
  preview: OpenHandsPreview;
  diagnostics?: ExecuteOpenHandsTaskInput['diagnostics'];
}): Promise<string | null> {
  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'chico',
      engine: 'openhands',
      remoteJid: input.remoteJid,
      provider: input.provider,
      text: input.text,
      preview: input.preview,
      diagnostics: input.diagnostics || null,
      requestedAt: new Date().toISOString(),
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenHands webhook respondeu com status ${response.status}.`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const payload = await response.json() as { reply?: unknown; message?: unknown; output?: unknown };
    return String(payload.reply || payload.message || payload.output || '').trim() || null;
  }

  const body = (await response.text()).trim();
  return body || null;
}

export function previewOpenHandsTask(input: string): OpenHandsPreview {
  const normalized = input.toLowerCase();

  if (/(bug|erro|corrige|corrigir|falha|quebrou|fix)/.test(normalized)) {
    return {
      lane: 'bugfix',
      actions: ['investigar causa', 'propor correção', 'sugerir validação'],
      status: 'integrating',
    };
  }

  if (/(deploy|vps|servidor|pm2|nginx|dom[ií]nio|ssl)/.test(normalized)) {
    return {
      lane: 'deploy',
      actions: ['planejar rollout', 'checklist infra', 'próximos comandos'],
      status: 'integrating',
    };
  }

  if (/(script|autom[aá]t|automac[aã]o|crawler|bot|integra[rç][aã]o)/.test(normalized)) {
    return {
      lane: 'automation',
      actions: ['desenhar fluxo', 'gerar código', 'definir entradas e saídas'],
      status: 'integrating',
    };
  }

  if (/(cria|criar|site|app|api|painel|dashboard|landing page|sistema)/.test(normalized)) {
    return {
      lane: 'feature',
      actions: ['definir arquitetura', 'gerar estrutura', 'sugerir implementação'],
      status: 'integrating',
    };
  }

  return {
    lane: 'general-dev',
    actions: ['analisar pedido', 'propor implementação', 'dar próximo passo técnico'],
    status: 'integrating',
  };
}

export async function executeOpenHandsTask(input: ExecuteOpenHandsTaskInput): Promise<ExecuteOpenHandsTaskResult> {
  const preview = previewOpenHandsTask(input.text);
  let reply: string | null = null;

  if (input.webhookUrl) {
    try {
      reply = await executeOpenHandsWebhook({
        webhookUrl: input.webhookUrl,
        text: input.text,
        provider: input.provider,
        remoteJid: input.remoteJid,
        preview,
        diagnostics: input.diagnostics,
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

  const prompt = [
    'Você é o modo OpenHands do Chico OS, focado em execução de desenvolvimento.',
    'Responda em português do Brasil.',
    'Atue como engenheiro de software sênior com foco em entregar solução prática.',
    `Lane atual: ${preview.lane}.`,
    `Ações esperadas: ${preview.actions.join(', ')}.`,
    'Estruture a resposta com:',
    '1. leitura técnica do pedido',
    '2. implementação sugerida',
    '3. próximos passos concretos',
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
  };
}
