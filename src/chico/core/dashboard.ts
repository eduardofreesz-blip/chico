import { createServer, IncomingMessage, ServerResponse } from 'http';
import * as fs from 'fs';

export type DashboardRole = 'viewer' | 'operator' | 'admin';

export type DashboardActor = {
  authorized: boolean;
  role: DashboardRole | 'anonymous';
  tokenLabel: string;
};

type DashboardStartArgs<TStore> = {
  port: number;
  dashboardAuth: {
    viewerToken?: string;
    operatorToken?: string;
    adminToken?: string;
    fallbackToken?: string;
  };
  webhookToken: string;
  buildDashboardPayload: () => unknown;
  renderDashboardHtml: (actor: DashboardActor) => string;
  buildRuntimeConfig: () => unknown;
  isConfigActionAllowed: (role: DashboardRole, action: string) => boolean;
  logDashboardAudit: (input: {
    actorRole: DashboardRole | 'anonymous';
    actorTokenLabel: string;
    action: string;
    targetId?: string;
    status: 'allowed' | 'denied' | 'error';
    detail: string;
  }) => void;
  loadAssistantStore: (jid: string) => TStore;
  updateAIProvider: (provider: string) => { ok: boolean; message: string };
  updateExternalContacts: (enabled: boolean) => { ok: boolean; message: string };
  updateAutonomyLevel: (level: string) => { ok: boolean; message: string };
  updateFreeMode: (enabled: boolean) => { ok: boolean; message: string };
  managePendingAction: (action: string, id: string) => Promise<{ ok: boolean; message: string }>;
  manageStateSuggestion: (action: string, id: string) => Promise<{ ok: boolean; message: string }>;
  manageOperationalCommand: (action: string, id: string) => Promise<{ ok: boolean; message: string }>;
  isExternalContactsEnabled: () => boolean;
  isFreeModeEnabled: () => boolean;
  manageWhatsApp: (action: string) => Promise<{ ok: boolean; message: string }>;
  handleWebhookPayload: (payload: any) => Promise<{ ok: boolean; message: string }>;
  qrSvgFile?: string;
};

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload, null, 2));
}

function resolveDashboardActor(
  req: IncomingMessage,
  url: URL,
  dashboardAuth: DashboardStartArgs<unknown>['dashboardAuth'],
): DashboardActor {
  const hasConfiguredToken = Boolean(
    dashboardAuth.viewerToken || dashboardAuth.operatorToken || dashboardAuth.adminToken || dashboardAuth.fallbackToken,
  );
  if (!hasConfiguredToken) {
    return { authorized: true, role: 'admin', tokenLabel: 'open-access' };
  }
  const authHeader = req.headers['authorization'];
  const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : '';
  const token = url.searchParams.get('token') || bearer;
  if (!token) return { authorized: false, role: 'anonymous', tokenLabel: 'missing' };
  if (dashboardAuth.adminToken && token === dashboardAuth.adminToken) {
    return { authorized: true, role: 'admin', tokenLabel: 'admin' };
  }
  if (dashboardAuth.operatorToken && token === dashboardAuth.operatorToken) {
    return { authorized: true, role: 'operator', tokenLabel: 'operator' };
  }
  if (dashboardAuth.viewerToken && token === dashboardAuth.viewerToken) {
    return { authorized: true, role: 'viewer', tokenLabel: 'viewer' };
  }
  if (dashboardAuth.fallbackToken && token === dashboardAuth.fallbackToken) {
    return { authorized: true, role: 'admin', tokenLabel: 'legacy-admin' };
  }
  return { authorized: false, role: 'anonymous', tokenLabel: 'invalid' };
}

function readJsonBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8');
        resolve(text ? JSON.parse(text) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

export function startDashboardServer<TStore>(args: DashboardStartArgs<TStore>) {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${args.port}`);
    const actor = resolveDashboardActor(req, url, args.dashboardAuth);
    if (!actor.authorized && !url.pathname.startsWith('/api/webhook/chico')) {
      res.statusCode = 401;
      res.end('unauthorized');
      return;
    }
    if ((url.pathname === '/api/webhook/chico' || url.pathname === '/api/webhook/chico/command') && req.method === 'POST') {
      if (!args.webhookToken || url.searchParams.get('token') !== args.webhookToken) {
        return sendJson(res, 401, { ok: false, message: 'token inválido' });
      }
      try {
        const payload = await readJsonBody(req);
        if (url.pathname === '/api/webhook/chico/command' && !payload?.action) {
          payload.action = 'command';
        }
        const result = await args.handleWebhookPayload(payload);
        return sendJson(res, result.ok ? 200 : 400, result);
      } catch (error: any) {
        return sendJson(res, 400, { ok: false, message: error?.message || 'json inválido' });
      }
    }
    if (url.pathname === '/api/summary') {
      return sendJson(res, 200, args.buildDashboardPayload());
    }
    if (url.pathname === '/api/qr.svg' && args.qrSvgFile) {
      if (!fs.existsSync(args.qrSvgFile)) {
        res.statusCode = 404;
        res.end('qr_not_available');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.end(fs.readFileSync(args.qrSvgFile, 'utf-8'));
      return;
    }
    if (url.pathname === '/api/config' && req.method === 'GET') {
      return sendJson(res, 200, args.buildRuntimeConfig());
    }
    if (url.pathname === '/api/config' && req.method === 'POST') {
      try {
        const payload = await readJsonBody(req);
        const action = String(payload?.action || '').trim().toLowerCase();
        const targetId = String(payload?.id || payload?.provider || payload?.level || payload?.command || '').trim();
        if (actor.role === 'anonymous' || !args.isConfigActionAllowed(actor.role, action)) {
          args.logDashboardAudit({
            actorRole: actor.role,
            actorTokenLabel: actor.tokenLabel,
            action,
            targetId,
            status: 'denied',
            detail: 'Ação de configuração negada pela política de acesso.',
          });
          return sendJson(res, actor.role === 'anonymous' ? 401 : 403, { ok: false, message: 'ação não permitida para este perfil' });
        }
        const finalizeConfigResponse = (result: { ok: boolean; message: string }, status: number, extra?: Record<string, unknown>) => {
          args.logDashboardAudit({
            actorRole: actor.role,
            actorTokenLabel: actor.tokenLabel,
            action,
            targetId,
            status: result.ok ? 'allowed' : 'error',
            detail: result.message,
          });
          return sendJson(res, status, extra ? { ...result, ...extra } : result);
        };
        if (action === 'set-provider') {
          const result = args.updateAIProvider(String(payload?.provider || ''));
          return finalizeConfigResponse(result, result.ok ? 200 : 400, { config: args.buildRuntimeConfig() });
        }
        if (action === 'toggle-external-contacts') {
          const result = args.updateExternalContacts(!args.isExternalContactsEnabled());
          return finalizeConfigResponse(result, 200, { config: args.buildRuntimeConfig() });
        }
        if (action === 'set-autonomy-level') {
          const result = args.updateAutonomyLevel(String(payload?.level || ''));
          return finalizeConfigResponse(result, result.ok ? 200 : 400, { config: args.buildRuntimeConfig() });
        }
        if (action === 'toggle-free-mode') {
          const result = args.updateFreeMode(!args.isFreeModeEnabled());
          return finalizeConfigResponse(result, result.ok ? 200 : 400, { config: args.buildRuntimeConfig() });
        }
        if (action === 'pending-action') {
          const result = await args.managePendingAction(String(payload?.decision || ''), String(payload?.id || ''));
          return finalizeConfigResponse(result, result.ok ? 200 : 400);
        }
        if (action === 'state-suggestion') {
          const result = await args.manageStateSuggestion(String(payload?.decision || ''), String(payload?.id || ''));
          return finalizeConfigResponse(result, result.ok ? 200 : 400);
        }
        if (action === 'operational-command') {
          const result = await args.manageOperationalCommand(String(payload?.decision || ''), String(payload?.id || ''));
          return finalizeConfigResponse(result, result.ok ? 200 : 400);
        }
        if (action === 'whatsapp-action') {
          const result = await args.manageWhatsApp(String(payload?.command || ''));
          return finalizeConfigResponse(result, result.ok ? 200 : 400);
        }
        args.logDashboardAudit({
          actorRole: actor.role,
          actorTokenLabel: actor.tokenLabel,
          action,
          targetId,
          status: 'error',
          detail: 'Ação de configuração inválida.',
        });
        return sendJson(res, 400, { ok: false, message: 'ação de configuração inválida' });
      } catch (error: any) {
        args.logDashboardAudit({
          actorRole: actor.role,
          actorTokenLabel: actor.tokenLabel,
          action: 'invalid-json',
          status: 'error',
          detail: error?.message || 'json inválido',
        });
        return sendJson(res, 400, { ok: false, message: error?.message || 'json inválido' });
      }
    }
    if (url.pathname.startsWith('/api/user/')) {
      const jid = decodeURIComponent(url.pathname.replace('/api/user/', ''));
      return sendJson(res, 200, args.loadAssistantStore(jid));
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(args.renderDashboardHtml(actor));
  });

  server.listen(args.port, '127.0.0.1', () => {
    console.log(`📊 Dashboard do Chico em http://127.0.0.1:${args.port}`);
  });

  return server;
}
