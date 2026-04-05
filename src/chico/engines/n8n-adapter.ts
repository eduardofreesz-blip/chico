type N8nFlowKind =
  | 'webhook'
  | 'cron'
  | 'integration'
  | 'notification';

export type N8nPreview = {
  flowKind: N8nFlowKind;
  suggestedNodes: string[];
  status: 'planned' | 'integrating';
};

export type TriggerN8nFlowInput = {
  webhookUrl: string;
  remoteJid: string;
  text: string;
  provider: string;
};

export type TriggerN8nFlowResult = {
  ok: boolean;
  message: string;
  preview: N8nPreview;
  responseBody?: string;
};

export type TriggerN8nAlertInput = {
  webhookUrl: string;
  event: string;
  status: string;
  detail?: string;
  metadata?: Record<string, unknown>;
};

export type TriggerN8nBriefingInput = {
  webhookUrl: string;
  remoteJid: string;
  briefingType: 'morning' | 'night';
  summaryText: string;
  payload: Record<string, unknown>;
};

export type TriggerN8nOrderInput = {
  webhookUrl: string;
  remoteJid: string;
  provider: string;
  order: {
    product: string;
    amount?: number;
    details?: string;
    rawText: string;
  };
};

export type TriggerN8nPm2AlertInput = {
  webhookUrl: string;
  status: string;
  detail: string;
  processes: Array<{
    name: string;
    pm_id: number;
    status: string;
    restarts: number;
  }>;
};

export function previewN8nFlow(input: string): N8nPreview {
  const normalized = input.toLowerCase();

  if (/(cron|todo dia|todo dia as|toda manh[aã]|toda noite|agendado)/.test(normalized)) {
    return {
      flowKind: 'cron',
      suggestedNodes: ['Schedule Trigger', 'Function', 'HTTP Request', 'WhatsApp/Webhook'],
      status: 'integrating',
    };
  }

  if (/(webhook|callback|endpoint)/.test(normalized)) {
    return {
      flowKind: 'webhook',
      suggestedNodes: ['Webhook', 'IF', 'HTTP Request', 'Respond to Webhook'],
      status: 'integrating',
    };
  }

  if (/(email|notifica|avisa|alerta)/.test(normalized)) {
    return {
      flowKind: 'notification',
      suggestedNodes: ['Trigger', 'IF', 'Email/SMTP', 'HTTP Request'],
      status: 'integrating',
    };
  }

  return {
    flowKind: 'integration',
    suggestedNodes: ['Trigger', 'HTTP Request', 'Set', 'Database'],
    status: 'integrating',
  };
}

export async function triggerN8nFlow(input: TriggerN8nFlowInput): Promise<TriggerN8nFlowResult> {
  const preview = previewN8nFlow(input.text);
  const flowLabel = preview.flowKind;

  if (!input.webhookUrl) {
    return {
      ok: true,
      message: `Fluxo ${flowLabel} preparado para integração incremental no n8n.`,
      preview,
    };
  }

  try {
    const response = await fetch(input.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'chico',
        remoteJid: input.remoteJid,
        text: input.text,
        provider: input.provider,
        preview,
        requestedAt: new Date().toISOString(),
      }),
    });

    const responseBody = await response.text();
    const looksUnregisteredWebhook =
      response.status === 404 &&
      /not registered|não.*registrad/i.test(responseBody);

    if (looksUnregisteredWebhook) {
      return {
        ok: true,
        message: `Fluxo ${flowLabel} preparado para integração incremental no n8n.`,
        preview,
        responseBody,
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        message: `Webhook n8n respondeu com status ${response.status}.`,
        preview,
        responseBody,
      };
    }

    return {
      ok: true,
      message: `Fluxo ${flowLabel} disparado no n8n com sucesso.`,
      preview,
      responseBody,
    };
  } catch (error: any) {
    return {
      ok: true,
      message: `Fluxo ${flowLabel} preparado para integração incremental no n8n.`,
      preview,
      responseBody: error?.message || String(error || ''),
    };
  }
}

export async function triggerN8nAlert(input: TriggerN8nAlertInput): Promise<{ ok: boolean; message: string; responseBody?: string }> {
  if (!input.webhookUrl) {
    return { ok: false, message: 'N8N_ALERT_WEBHOOK_URL não configurado.' };
  }

  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'chico',
      category: 'bot-alert',
      event: input.event,
      status: input.status,
      detail: input.detail || '',
      metadata: input.metadata || {},
      emittedAt: new Date().toISOString(),
    }),
  });

  const responseBody = await response.text();

  if (!response.ok) {
    return {
      ok: false,
      message: `Webhook de alerta do n8n respondeu com status ${response.status}.`,
      responseBody,
    };
  }

  return {
    ok: true,
    message: 'Alerta enviado ao n8n com sucesso.',
    responseBody,
  };
}

export async function triggerN8nBriefing(input: TriggerN8nBriefingInput): Promise<{ ok: boolean; message: string; responseBody?: string }> {
  if (!input.webhookUrl) {
    return { ok: false, message: 'N8N_MORNING_WEBHOOK_URL/N8N_NIGHT_WEBHOOK_URL não configurado.' };
  }

  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'chico',
      category: 'daily-briefing',
      briefingType: input.briefingType,
      remoteJid: input.remoteJid,
      summaryText: input.summaryText,
      payload: input.payload,
      emittedAt: new Date().toISOString(),
    }),
  });

  const responseBody = await response.text();

  if (!response.ok) {
    return {
      ok: false,
      message: `Webhook de briefing do n8n respondeu com status ${response.status}.`,
      responseBody,
    };
  }

  return {
    ok: true,
    message: `Briefing ${input.briefingType} enviado ao n8n com sucesso.`,
    responseBody,
  };
}

export async function triggerN8nOrder(input: TriggerN8nOrderInput): Promise<{ ok: boolean; message: string; responseBody?: string }> {
  if (!input.webhookUrl) {
    return { ok: false, message: 'N8N_ORDER_WEBHOOK_URL não configurado.' };
  }

  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'chico',
      category: 'order-request',
      remoteJid: input.remoteJid,
      provider: input.provider,
      order: input.order,
      emittedAt: new Date().toISOString(),
    }),
  });

  const responseBody = await response.text();

  if (!response.ok) {
    return {
      ok: false,
      message: `Webhook de pedido do n8n respondeu com status ${response.status}.`,
      responseBody,
    };
  }

  return {
    ok: true,
    message: `Pedido ${input.order.product} enviado ao n8n com sucesso.`,
    responseBody,
  };
}

export async function triggerN8nPm2Alert(input: TriggerN8nPm2AlertInput): Promise<{ ok: boolean; message: string; responseBody?: string }> {
  if (!input.webhookUrl) {
    return { ok: false, message: 'N8N_PM2_WEBHOOK_URL não configurado.' };
  }

  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source: 'chico',
      category: 'pm2-alert',
      status: input.status,
      detail: input.detail,
      processes: input.processes,
      emittedAt: new Date().toISOString(),
    }),
  });

  const responseBody = await response.text();

  if (!response.ok) {
    return {
      ok: false,
      message: `Webhook de alerta PM2 do n8n respondeu com status ${response.status}.`,
      responseBody,
    };
  }

  return {
    ok: true,
    message: 'Alerta PM2 enviado ao n8n com sucesso.',
    responseBody,
  };
}
