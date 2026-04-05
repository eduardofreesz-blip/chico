// Carregar variáveis de ambiente
import * as dotenv from 'dotenv';
dotenv.config();

import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  WASocket,
  proto,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import QRCode from 'qrcode';
import * as fs from 'fs';
import * as path from 'path';
import { createServer, IncomingMessage, ServerResponse } from 'http';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { GoogleGenerativeAI } from '@google/generative-ai';
import OpenAI from 'openai';
import Database from 'better-sqlite3';
import nodemailer from 'nodemailer';
import { chromium } from 'playwright';
import { getProviderLabel as getAIProviderLabel, isProviderEnabled, loadAIConfig } from './chico/core/ai';
import { createAIChatHandlers } from './chico/core/ai-chat';
import { buildArchitectureSummary as buildCoreArchitectureSummary, buildCoreRuntime, buildRoutePreview as buildCoreRoutePreview, buildTemplateSummary as buildCoreTemplateSummary } from './chico/core/chico-core';
import { startDashboardServer as startChicoDashboardServer, type DashboardActor, type DashboardRole } from './chico/core/dashboard';
import { listEngineAvailability } from './chico/engines/engine-registry';
import { executeLangGraphTurn, getRecentLangGraphTraces } from './chico/engines/langgraph-orchestrator';
import { createDefaultToolRegistry, ToolRunner } from './chico/tools';
import type { ToolContext } from './chico/tools';
import type { ToolRunRecord } from './chico/tools/types';
import {
  triggerN8nAlert as triggerN8nAlertAdapter,
  triggerN8nBriefing as triggerN8nBriefingAdapter,
  triggerN8nFlow as triggerN8nFlowAdapter,
  triggerN8nOrder as triggerN8nOrderAdapter,
  triggerN8nPm2Alert as triggerN8nPm2AlertAdapter,
} from './chico/engines/n8n-adapter';
import { executeCrewAITask as executeCrewAITaskAdapter } from './chico/engines/crewai-adapter';
import { executeOpenClawTask as executeOpenClawTaskAdapter, type OpenClawPersonalContext } from './chico/engines/openclaw-adapter';
import { executeOpenHandsTask as executeOpenHandsTaskAdapter } from './chico/engines/openhands-adapter';
import { routeChicoRequest } from './chico/router/chico-router';
import { createRuntimeStore } from './chico/runtime/runtime-store';
import { evaluatePolicy, getAutonomyLabel, type ActionCategory } from './chico/runtime/policy-engine';

// Diretório para salvar a autenticação
const authDir = path.join(__dirname, '../auth');

// Diretório para salvar histórico de chat do Gemini
const chatHistoryDir = path.join(__dirname, '../chat_history');
const assistantDataDir = path.join(__dirname, '../assistant_data');
const assistantTmpDir = path.join(__dirname, '../assistant_tmp');
const assistantDbFile = path.join(__dirname, '../assistant.db');
const assistantProfileFile = path.join(__dirname, '../chico-profile.md');
const qrSvgFile = path.join(__dirname, '../whatsapp-qr.svg');
const qrTextFile = path.join(__dirname, '../whatsapp-qr.txt');
const ewelinkConfigFile = path.join(assistantDataDir, 'ewelink-config.json');
const toolWorkspaceRoot = path.join(__dirname, '..');
const appsDir = path.join(__dirname, '../apps');
const flowsDir = path.join(__dirname, '../flows');
const opsDir = path.join(__dirname, '../ops');
const execFileAsync = promisify(execFile);
const toolRegistry = createDefaultToolRegistry();
const toolRunner = new ToolRunner(toolRegistry, {
  authorize: ({ toolName, input, context }) => authorizeToolRun(toolName, input, context),
  onComplete: (record: ToolRunRecord, context: ToolContext) => auditToolRun(record, context),
});

// Função para garantir que o diretório existe
if (!fs.existsSync(authDir)) {
  fs.mkdirSync(authDir, { recursive: true });
}

if (!fs.existsSync(chatHistoryDir)) {
  fs.mkdirSync(chatHistoryDir, { recursive: true });
}

if (!fs.existsSync(assistantDataDir)) {
  fs.mkdirSync(assistantDataDir, { recursive: true });
}

if (!fs.existsSync(assistantTmpDir)) {
  fs.mkdirSync(assistantTmpDir, { recursive: true });
}

// Variável para armazenar o socket
let sock: WASocket | null = null;
let reminderInterval: NodeJS.Timeout | null = null;
let reconnectTimeout: NodeJS.Timeout | null = null;
let automationInterval: NodeJS.Timeout | null = null;
let isStartingSocket = false;
let skipReconnectOnNextClose = false;
const proactiveNudgeCooldownByJid = new Map<string, number>();
const recentOutboundMessageIds = new Set<string>();
const recentProcessedMessageIds = new Set<string>();
let botConnectionState: 'starting' | 'qr' | 'open' | 'closed' = 'starting';
let lastQrGeneratedAt = '';
const DASHBOARD_PORT = Number(process.env.DASHBOARD_PORT || '3210');
const DASHBOARD_TOKEN = process.env.DASHBOARD_TOKEN || '';
const DASHBOARD_VIEWER_TOKEN = process.env.DASHBOARD_VIEWER_TOKEN || '';
const DASHBOARD_OPERATOR_TOKEN = process.env.DASHBOARD_OPERATOR_TOKEN || '';
const DASHBOARD_ADMIN_TOKEN = process.env.DASHBOARD_ADMIN_TOKEN || '';
const WEBHOOK_TOKEN = process.env.WEBHOOK_TOKEN || '';
const MORNING_REPORT_HOUR = Number(process.env.MORNING_REPORT_HOUR || '8');
const NIGHT_REPORT_HOUR = Number(process.env.NIGHT_REPORT_HOUR || '21');
let lastMorningReportKey = '';
let lastNightReportKey = '';
const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_PORT = Number(process.env.SMTP_PORT || '587');
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER || '';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1';
const CRM_WEBHOOK_URL = process.env.CRM_WEBHOOK_URL || '';
const ADS_WEBHOOK_URL = process.env.ADS_WEBHOOK_URL || '';
const CALENDAR_WEBHOOK_URL = process.env.CALENDAR_WEBHOOK_URL || '';
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL || '';
const N8N_ALERT_WEBHOOK_URL = process.env.N8N_ALERT_WEBHOOK_URL || N8N_WEBHOOK_URL;
const N8N_MORNING_WEBHOOK_URL = process.env.N8N_MORNING_WEBHOOK_URL || N8N_WEBHOOK_URL;
const N8N_NIGHT_WEBHOOK_URL = process.env.N8N_NIGHT_WEBHOOK_URL || N8N_WEBHOOK_URL;
const N8N_ORDER_WEBHOOK_URL = process.env.N8N_ORDER_WEBHOOK_URL || N8N_WEBHOOK_URL;
const N8N_PM2_WEBHOOK_URL = process.env.N8N_PM2_WEBHOOK_URL || N8N_ALERT_WEBHOOK_URL || N8N_WEBHOOK_URL;
const N8N_ADMIN_WEBHOOK_URL = process.env.N8N_ADMIN_WEBHOOK_URL || '';
const CREWAI_WEBHOOK_URL = process.env.CREWAI_WEBHOOK_URL || '';
const OPENCLAW_WEBHOOK_URL = process.env.OPENCLAW_WEBHOOK_URL || '';
const OPENHANDS_WEBHOOK_URL = process.env.OPENHANDS_WEBHOOK_URL || '';
const DB_WRITE_WEBHOOK_URL = process.env.DB_WRITE_WEBHOOK_URL || '';
const DEVICE_CONTROL_WEBHOOK_URL = process.env.DEVICE_CONTROL_WEBHOOK_URL || '';
const EWELINK_BASE_URL = process.env.EWELINK_BASE_URL || 'http://ihost.local';
const EWELINK_ACCESS_TOKEN = process.env.EWELINK_ACCESS_TOKEN || '';
const PUBLISH_APP_WEBHOOK_URL = process.env.PUBLISH_APP_WEBHOOK_URL || '';
const WEATHER_WEBHOOK_URL = process.env.WEATHER_WEBHOOK_URL || '';
const WEATHERAPI_KEY = process.env.WEATHERAPI_KEY || '';
const INTERNET_SEARCH_WEBHOOK_URL = process.env.INTERNET_SEARCH_WEBHOOK_URL || '';
const DEFAULT_ALLOW_EXTERNAL_CONTACTS = ['1', 'true', 'yes', 'sim'].includes((process.env.ALLOW_EXTERNAL_CONTACTS || '').toLowerCase());
const DEFAULT_AUTONOMY_LEVEL = process.env.AUTONOMY_LEVEL || 'assisted';
let lastPm2AlertKey = '';
const ALLOWED_TERMINAL_COMMANDS = ['pwd', 'ls', 'cat', 'rg', 'tsc'] as const;
const ALLOWED_SSH_REMOTE_COMMANDS = ['pwd', 'ls', 'cat', 'rg', 'uptime', 'df', 'free', 'pm2'] as const;
const SAFE_HTTP_HOSTS = ['127.0.0.1', 'localhost'];

type AssistantNote = {
  id: string;
  text: string;
  createdAt: string;
};

type AssistantTask = {
  id: string;
  text: string;
  done: boolean;
  createdAt: string;
  doneAt?: string;
  dueAt?: string;
};

type AssistantReminder = {
  id: string;
  text: string;
  dueAt: string;
  sent: boolean;
  createdAt: string;
};

type CalorieEntry = {
  id: string;
  calories: number;
  note?: string;
  createdAt: string;
};

type WaterEntry = {
  id: string;
  ml: number;
  createdAt: string;
};

type WeightEntry = {
  id: string;
  kg: number;
  createdAt: string;
};

type FinanceKind = 'pagar' | 'receber' | 'despesa' | 'lucro' | 'divida';

type FinanceEntry = {
  id: string;
  kind: FinanceKind;
  amount: number;
  note: string;
  dueAt?: string;
  createdAt: string;
  paid?: boolean;
};

type ShoppingItem = {
  id: string;
  text: string;
  done: boolean;
  createdAt: string;
  doneAt?: string;
};

type HabitEntry = {
  id: string;
  text: string;
  createdAt: string;
  doneDates: string[];
};

type VehicleEntry = {
  id: string;
  kind: 'abastecimento' | 'manutencao';
  amount?: number;
  text: string;
  createdAt: string;
};

type AppointmentEntry = {
  id: string;
  text: string;
  dueAt: string;
  createdAt: string;
  done?: boolean;
};

type FollowUpEntry = {
  id: string;
  text: string;
  dueAt: string;
  createdAt: string;
  done?: boolean;
};

type ScheduledJob = {
  id: string;
  jobType: 'daily_summary' | 'pending_check' | 'custom_alert';
  hour: number;
  minute: number;
  text?: string;
  enabled: boolean;
  createdAt: string;
  lastRunAt?: string;
};

type LongTermMemory = {
  focus?: string;
  objective?: string;
  currentState?: string;
  updatedAt?: string;
};

type EwelinkConfig = {
  baseUrl: string;
  token: string;
  updatedAt?: string;
};

type OperationalCommandScope =
  | 'command-center'
  | 'release'
  | 'incident'
  | 'research'
  | 'integration'
  | 'observability'
  | 'whatsapp';

type OperationalCommandRecord = {
  id: string;
  command_key: string;
  command_scope: OperationalCommandScope;
  target_ref: string;
  payload: string;
  idempotency_key: string;
  status: string;
  attempts: number;
  max_attempts: number;
  last_error: string;
  created_at: string;
  updated_at: string;
};

type DashboardAuditStatus = 'allowed' | 'denied' | 'error';

type StateSuggestionRow = {
  id: string;
  remote_jid: string;
  manual_state: string;
  derived_state: string;
  suggested_state: string;
  mode_context: string;
  project_context: string;
  reason: string;
  status: string;
  created_at: string;
  updated_at: string;
};

type AssistantMode =
  | 'geral'
  | 'dev'
  | 'ops'
  | 'sales'
  | 'finance'
  | 'health-triage'
  | 'curto'
  | 'explicando'
  | 'so-codigo'
  | 'arquiteto'
  | 'engenheiro'
  | 'decorador'
  | 'advogado'
  | 'contador'
  | 'nutricionista'
  | 'vendedor'
  | 'social-media'
  | 'professor'
  | 'medico'
  | 'mecanico'
  | 'psicologo'
  | 'coach'
  | 'gestor'
  | 'analista'
  | 'pesquisador'
  | 'redator'
  | 'copywriter'
  | 'tradutor'
  | 'recrutador'
  | 'suporte'
  | 'chef'
  | 'personal'
  | 'corretor'
  | 'investimentos'
  | 'viagens'
  | 'atendimento'
  | 'product-manager'
  | 'ux-ui';

type AssistantStore = {
  notes: AssistantNote[];
  tasks: AssistantTask[];
  reminders: AssistantReminder[];
  calories?: CalorieEntry[];
  water?: WaterEntry[];
  weight?: WeightEntry[];
  finances?: FinanceEntry[];
  shopping?: ShoppingItem[];
  habits?: HabitEntry[];
  vehicle?: VehicleEntry[];
  appointments?: AppointmentEntry[];
  followUps?: FollowUpEntry[];
  scheduler?: ScheduledJob[];
  preferences?: {
    mode?: AssistantMode;
  };
};

const ASSISTANT_MODES: AssistantMode[] = [
  'geral', 'dev', 'ops', 'sales', 'finance', 'health-triage', 'curto', 'explicando', 'so-codigo', 'arquiteto', 'engenheiro', 'decorador',
  'advogado', 'contador', 'nutricionista', 'vendedor', 'social-media', 'professor', 'medico',
  'mecanico', 'psicologo', 'coach', 'gestor', 'analista', 'pesquisador', 'redator', 'copywriter',
  'tradutor', 'recrutador', 'suporte', 'chef', 'personal', 'corretor', 'investimentos', 'viagens',
  'atendimento', 'product-manager', 'ux-ui',
];

const sqlite = new Database(assistantDbFile);
sqlite.pragma('journal_mode = WAL');
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS assistant_store (
    remote_jid TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat_history_store (
    remote_jid TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS user_profile_memory (
    remote_jid TEXT PRIMARY KEY,
    profile_text TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS project_memory (
    remote_jid TEXT PRIMARY KEY,
    summary_text TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS long_term_memory (
    remote_jid TEXT PRIMARY KEY,
    focus_text TEXT NOT NULL,
    objective_text TEXT NOT NULL,
    state_text TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS interaction_log (
    id TEXT PRIMARY KEY,
    remote_jid TEXT NOT NULL,
    interaction_type TEXT NOT NULL,
    provider TEXT NOT NULL,
    route_intent TEXT NOT NULL,
    route_mode TEXT NOT NULL,
    route_engine TEXT NOT NULL,
    target_engine TEXT NOT NULL,
    input_text TEXT NOT NULL,
    output_text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS execution_log (
    id TEXT PRIMARY KEY,
    remote_jid TEXT NOT NULL,
    tool_kind TEXT NOT NULL,
    command_name TEXT NOT NULL,
    status TEXT NOT NULL,
    input_summary TEXT NOT NULL,
    output_summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS system_alert_log (
    id TEXT PRIMARY KEY,
    alert_type TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT NOT NULL,
    metadata TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS policy_audit (
    id TEXT PRIMARY KEY,
    action_category TEXT NOT NULL,
    autonomy_level TEXT NOT NULL,
    decision_status TEXT NOT NULL DEFAULT 'allowed',
    allowed INTEGER NOT NULL,
    requires_confirmation INTEGER NOT NULL,
    reason TEXT NOT NULL,
    metadata TEXT NOT NULL,
    pending_action_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pending_actions (
    id TEXT PRIMARY KEY,
    action_key TEXT NOT NULL,
    action_category TEXT NOT NULL,
    autonomy_level TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS state_suggestions (
    id TEXT PRIMARY KEY,
    remote_jid TEXT NOT NULL,
    manual_state TEXT NOT NULL,
    derived_state TEXT NOT NULL,
    suggested_state TEXT NOT NULL,
    mode_context TEXT NOT NULL,
    project_context TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS environment_aliases (
    alias TEXT PRIMARY KEY,
    host TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sequence_history (
    id TEXT PRIMARY KEY,
    remote_jid TEXT NOT NULL,
    input_text TEXT NOT NULL,
    executed_commands TEXT NOT NULL,
    replies TEXT NOT NULL,
    success_count INTEGER NOT NULL,
    failure_count INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS operational_queue (
    id TEXT PRIMARY KEY,
    command_key TEXT NOT NULL,
    command_scope TEXT NOT NULL,
    target_ref TEXT NOT NULL,
    payload TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_operational_queue_idempotency
    ON operational_queue(idempotency_key);
  CREATE TABLE IF NOT EXISTS dashboard_audit_log (
    id TEXT PRIMARY KEY,
    actor_role TEXT NOT NULL,
    actor_token_label TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

function ensureSqliteColumn(tableName: string, columnName: string, definition: string) {
  const columns = sqlite.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === columnName)) return;
  sqlite.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

ensureSqliteColumn('policy_audit', 'decision_status', `TEXT NOT NULL DEFAULT 'allowed'`);
ensureSqliteColumn('policy_audit', 'pending_action_id', 'TEXT');
ensureSqliteColumn('state_suggestions', 'mode_context', `TEXT NOT NULL DEFAULT 'geral'`);
ensureSqliteColumn('state_suggestions', 'project_context', `TEXT NOT NULL DEFAULT ''`);

type AIProvider = 'chatgpt' | 'gemini';
const runtimeStore = createRuntimeStore({
  sqlite,
  defaultAIProvider: process.env.AI_PROVIDER || 'gemini',
  defaultAllowExternalContacts: DEFAULT_ALLOW_EXTERNAL_CONTACTS,
  defaultAutonomyLevel: DEFAULT_AUTONOMY_LEVEL,
  defaultFreeModeEnabled: ['1', 'true', 'yes', 'sim'].includes((process.env.AI_FREE_MODE || '').toLowerCase()),
});

function isAIEnabledFor(provider: AIProvider): boolean {
  return isProviderEnabled(provider, {
    chatgptEnabled: CHATGPT_ENABLED,
    geminiEnabled: GEMINI_ENABLED,
  });
}

function getCurrentAIProvider(): AIProvider {
  return runtimeStore.getAIProvider();
}

function getCurrentProviderLabel(): string {
  return getAIProviderLabel(getCurrentAIProvider());
}

function isExternalContactsEnabled(): boolean {
  return runtimeStore.isExternalContactsEnabled();
}

function isFreeModeEnabled(): boolean {
  return runtimeStore.isFreeModeEnabled();
}

function getAutonomyLevel() {
  return runtimeStore.getAutonomyLevel();
}

function getAutonomyLabelText(): string {
  return getAutonomyLabel(getAutonomyLevel());
}

function updateAIProvider(provider: string): { ok: boolean; message: string } {
  return runtimeStore.setAIProvider(provider, isAIEnabledFor);
}

function updateExternalContacts(enabled: boolean): { ok: boolean; message: string } {
  return runtimeStore.setExternalContactsEnabled(enabled);
}

function updateAutonomyLevel(level: string): { ok: boolean; message: string } {
  return runtimeStore.setAutonomyLevel(level);
}

function updateFreeMode(enabled: boolean): { ok: boolean; message: string } {
  return runtimeStore.setFreeModeEnabled(enabled);
}

const DASHBOARD_ACTIONS_BY_ROLE: Record<DashboardRole, Set<string>> = {
  viewer: new Set(),
  operator: new Set(['pending-action', 'state-suggestion', 'operational-command']),
  admin: new Set([
    'set-provider',
    'toggle-external-contacts',
    'set-autonomy-level',
    'toggle-free-mode',
    'pending-action',
    'state-suggestion',
    'operational-command',
    'whatsapp-action',
  ]),
};

function buildDashboardSecuritySummary() {
  const configuredRoles = ([
    DASHBOARD_VIEWER_TOKEN ? 'viewer' : '',
    DASHBOARD_OPERATOR_TOKEN ? 'operator' : '',
    DASHBOARD_ADMIN_TOKEN || DASHBOARD_TOKEN ? 'admin' : '',
  ].filter(Boolean) as DashboardRole[]);
  return {
    enabled: configuredRoles.length > 0,
    configuredRoles,
    usesLegacyAdminToken: Boolean(DASHBOARD_TOKEN && !DASHBOARD_ADMIN_TOKEN),
    actionPolicy: {
      viewer: Array.from(DASHBOARD_ACTIONS_BY_ROLE.viewer),
      operator: Array.from(DASHBOARD_ACTIONS_BY_ROLE.operator),
      admin: Array.from(DASHBOARD_ACTIONS_BY_ROLE.admin),
    },
  };
}

function isConfigActionAllowed(role: DashboardRole, action: string): boolean {
  return DASHBOARD_ACTIONS_BY_ROLE[role]?.has(action) || false;
}

function logDashboardAudit(input: {
  actorRole: DashboardRole | 'anonymous';
  actorTokenLabel: string;
  action: string;
  targetId?: string;
  status: DashboardAuditStatus;
  detail: string;
}) {
  sqlite.prepare(`
    INSERT INTO dashboard_audit_log (
      id, actor_role, actor_token_label, action, target_id, status, detail, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    createId('dashboard-audit'),
    input.actorRole,
    input.actorTokenLabel,
    input.action,
    input.targetId || '',
    input.status,
    redactSecrets(input.detail).slice(0, 2000),
    new Date().toISOString()
  );
}

function listDashboardAuditSummary() {
  return sqlite.prepare(`
    SELECT id, actor_role, actor_token_label, action, target_id, status, detail, created_at
    FROM dashboard_audit_log
    ORDER BY created_at DESC
    LIMIT 30
  `).all() as Array<{
    id: string;
    actor_role: string;
    actor_token_label: string;
    action: string;
    target_id: string;
    status: DashboardAuditStatus;
    detail: string;
    created_at: string;
  }>;
}

function buildRuntimeConfig() {
  return {
    ...buildCoreRuntime({
      aiProvider: getCurrentAIProvider(),
      allowExternalContacts: isExternalContactsEnabled(),
      autonomyLevel: getAutonomyLevel(),
      chatgptEnabled: CHATGPT_ENABLED,
      geminiEnabled: GEMINI_ENABLED,
      openRouterEnabled: OPENROUTER_ENABLED,
      ollamaEnabled: OLLAMA_ENABLED,
      chatgptModel: CHATGPT_MODEL,
      geminiModel: GEMINI_MODEL,
      openRouterModel: OPENROUTER_MODEL,
      ollamaModel: OLLAMA_MODEL,
      freeModeEnabled: isFreeModeEnabled(),
      freeModeOrder: AI_FALLBACK_ORDER,
    }),
    dashboardSecurity: buildDashboardSecuritySummary(),
  };
}

function buildToolCatalogSummary() {
  const wired = new Set([
    'memory_get',
    'memory_set',
    'project_state_get',
    'repo_list',
    'repo_search',
    'file_read',
    'file_write',
    'file_update_patch',
    'terminal_run',
    'terminal_read_logs',
    'git_status',
    'git_diff',
    'git_log',
    'git_commit',
    'git_branch_create',
    'git_push',
    'http_request',
    'webhook_call',
    'db_tables',
    'db_schema',
    'db_query',
    'ssh_exec',
    'n8n_workflow_run',
    'deploy_vps',
  ]);
  return toolRegistry.list().map((tool) => ({
    name: tool.name,
    description: tool.description,
    permission: tool.permission,
    scope: tool.scope,
    inputs: Object.keys(tool.inputSchema.properties),
    wired: wired.has(tool.name),
  }));
}

function buildToolRegistryStats() {
  const tools = toolRegistry.list();
  const byPermission = tools.reduce<Record<string, number>>((acc, tool) => {
    acc[tool.permission] = (acc[tool.permission] || 0) + 1;
    return acc;
  }, {});
  const byScope = tools.reduce<Record<string, number>>((acc, tool) => {
    acc[tool.scope] = (acc[tool.scope] || 0) + 1;
    return acc;
  }, {});

  return {
    total: tools.length,
    wired: buildToolCatalogSummary().filter((tool) => tool.wired).length,
    byPermission,
    byScope,
  };
}

function buildToolRunnerStats() {
  return toolRunner.getStats();
}

function summarizeToolRunnerPayload(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return redactSecrets(value).slice(0, 500);
  try {
    return redactSecrets(JSON.stringify(value)).slice(0, 500);
  } catch {
    return String(value).slice(0, 500);
  }
}

function getMemoryValueForTool(remoteJid: string, key: string): unknown {
  const normalized = key.trim().toLowerCase();
  if (normalized === 'user_profile') return loadUserProfileMemory(remoteJid);
  if (normalized === 'project_memory') return loadProjectMemory(remoteJid);
  if (normalized === 'long_term') return loadLongTermMemory(remoteJid);
  if (normalized === 'assistant_store') return loadAssistantStore(remoteJid);
  if (normalized === 'chat_history') return loadChatHistory(remoteJid);
  return null;
}

function setMemoryValueForTool(remoteJid: string, key: string, value: unknown): void {
  const normalized = key.trim().toLowerCase();
  if (normalized === 'user_profile') {
    saveUserProfileMemory(remoteJid, String(value || ''));
    return;
  }
  if (normalized === 'project_memory') {
    saveProjectMemory(remoteJid, String(value || ''));
    return;
  }
  if (normalized === 'long_term' && typeof value === 'object' && value) {
    const typed = value as Record<string, unknown>;
    saveLongTermMemory(remoteJid, {
      focus: typeof typed.focus === 'string' ? typed.focus : undefined,
      objective: typeof typed.objective === 'string' ? typed.objective : undefined,
      currentState: typeof typed.currentState === 'string' ? typed.currentState : undefined,
    });
    return;
  }
  if (normalized === 'chat_history' && Array.isArray(value)) {
    saveChatHistory(remoteJid, value);
    return;
  }
  throw new Error(`memory_set ainda não suporta a chave ${key}`);
}

function buildProjectStateSnapshot(remoteJid: string) {
  const store = loadAssistantStore(remoteJid);
  return {
    remoteJid,
    mode: getAssistantMode(remoteJid),
    profile: loadUserProfileMemory(remoteJid),
    projectMemory: loadProjectMemory(remoteJid),
    longTermMemory: loadLongTermMemory(remoteJid),
    totals: {
      tasksOpen: store.tasks.filter((item) => !item.done).length,
      remindersOpen: store.reminders.filter((item) => !item.sent).length,
      appointmentsOpen: (store.appointments || []).filter((item) => !item.done).length,
      followUpsOpen: (store.followUps || []).filter((item) => !item.done).length,
      financesOpen: (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber')).length,
      shoppingOpen: (store.shopping || []).filter((item) => !item.done).length,
    },
    nextAction: getTopPriorityLine(store),
    proactiveBrief: buildProactiveDailyBrief(store),
  };
}

function listRepoEntriesForTool(root?: string) {
  const targetPath = resolveToolPath(root?.trim() || '.');
  return fs.readdirSync(targetPath, { withFileTypes: true }).slice(0, 100).map((entry) => ({
    name: entry.name,
    kind: entry.isDirectory() ? 'dir' : 'file',
    path: path.relative(toolWorkspaceRoot, path.join(targetPath, entry.name)) || '.',
  }));
}

async function searchRepoForTool(query: string, root?: string) {
  const targetPath = resolveToolPath(root?.trim() || '.');
  try {
    const { stdout } = await execFileAsync('rg', ['-n', query, targetPath], { cwd: toolWorkspaceRoot });
    return stdout
      .split('\n')
      .filter(Boolean)
      .slice(0, 100)
      .map((line) => line.trim());
  } catch (error: any) {
    if (typeof error?.stdout === 'string' && error.stdout.trim()) {
      return error.stdout
        .split('\n')
        .filter(Boolean)
        .slice(0, 100)
        .map((line: string) => line.trim());
    }
    return [];
  }
}

function readFileForTool(filePath: string) {
  const targetPath = resolveToolPath(filePath);
  return {
    path: path.relative(toolWorkspaceRoot, targetPath),
    content: fs.readFileSync(targetPath, 'utf-8').slice(0, 12000),
  };
}

function writeFileForTool(remoteJid: string, filePath: string, content: string) {
  const targetPath = resolveToolPath(filePath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, content, 'utf-8');
  const relativePath = path.relative(toolWorkspaceRoot, targetPath) || path.basename(targetPath);
  logExecution({
    remoteJid,
    toolKind: 'file',
    commandName: 'tool-file-write',
    status: 'ok',
    inputSummary: relativePath,
    outputSummary: `Arquivo escrito via registry em ${relativePath}.`,
  });
  return {
    path: relativePath,
    bytes: Buffer.byteLength(content, 'utf-8'),
  };
}

function applyFilePatchForTool(remoteJid: string, filePath: string, patchText: string) {
  const targetPath = resolveToolPath(filePath);
  const original = fs.readFileSync(targetPath, 'utf-8');
  const instructions = safeParseJsonObject(patchText);

  if (!instructions) {
    throw new Error('file_update_patch exige patch em JSON. Ex.: {"find":"antigo","replace":"novo"}');
  }

  let updated = original;
  let mode = 'replace';

  if (typeof instructions.find === 'string' && typeof instructions.replace === 'string') {
    if (!original.includes(instructions.find)) {
      throw new Error('trecho "find" não encontrado no arquivo');
    }
    updated = original.replace(instructions.find, instructions.replace);
    mode = 'replace';
  } else if (instructions.mode === 'append' && typeof instructions.content === 'string') {
    updated = `${original}${original.endsWith('\n') ? '' : '\n'}${instructions.content}`;
    mode = 'append';
  } else if (instructions.mode === 'prepend' && typeof instructions.content === 'string') {
    updated = `${instructions.content}${instructions.content.endsWith('\n') ? '' : '\n'}${original}`;
    mode = 'prepend';
  } else {
    throw new Error('patch inválido. Use {"find":"...","replace":"..."} ou {"mode":"append|prepend","content":"..."}');
  }

  fs.writeFileSync(targetPath, updated, 'utf-8');
  const relativePath = path.relative(toolWorkspaceRoot, targetPath) || path.basename(targetPath);
  logExecution({
    remoteJid,
    toolKind: 'file',
    commandName: 'tool-file-update-patch',
    status: 'ok',
    inputSummary: relativePath,
    outputSummary: `Patch ${mode} aplicado via registry em ${relativePath}.`,
  });
  return {
    path: relativePath,
    mode,
    changed: updated !== original,
  };
}

async function runTerminalCommandForTool(remoteJid: string, command: string) {
  const output = await runTerminalTool(remoteJid, command);
  return {
    command,
    output: redactSecrets(output).slice(0, 12000),
  };
}

async function readLogsForTool(target?: string, lines = 120) {
  const safeLines = Math.max(10, Math.min(500, Number(lines) || 120));
  const normalizedTarget = String(target || '').trim();

  if (normalizedTarget && (normalizedTarget.includes('/') || normalizedTarget.endsWith('.log'))) {
    const targetPath = resolveToolPath(normalizedTarget);
    const content = fs.readFileSync(targetPath, 'utf-8');
    const excerpt = content.split('\n').slice(-safeLines).join('\n');
    return { target: targetPath, output: excerpt };
  }

  const pm2Args = normalizedTarget
    ? ['logs', normalizedTarget, '--lines', String(safeLines), '--nostream']
    : ['logs', '--lines', String(safeLines), '--nostream'];
  const { stdout, stderr } = await execFileAsync('pm2', pm2Args, { cwd: toolWorkspaceRoot, timeout: 20_000 });
  return {
    target: normalizedTarget || 'pm2',
    output: redactSecrets(`${stdout}\n${stderr}`.trim()).slice(0, 12000),
  };
}

async function runHttpRequestForTool(remoteJid: string, input: {
  method: 'GET' | 'POST';
  url: string;
  body?: string;
}) {
  const payload = input.method === 'POST'
    ? `${input.method} ${input.url} || ${input.body || '{}'}`
    : `${input.method} ${input.url}`;
  const output = await runHttpTool(remoteJid, payload);
  return {
    method: input.method,
    url: input.url,
    output: redactSecrets(output).slice(0, 12000),
  };
}

async function runWebhookForTool(remoteJid: string, input: {
  url: string;
  body: string;
}) {
  const output = await runWebhookTool(remoteJid, `${input.url} || ${input.body}`);
  return {
    url: input.url,
    output: redactSecrets(output).slice(0, 12000),
  };
}

async function runDbTablesForTool(remoteJid: string) {
  const output = await runDbTool(remoteJid, 'tabelas');
  return {
    output: redactSecrets(output).slice(0, 12000),
  };
}

async function runDbSchemaForTool(remoteJid: string, table: string) {
  const output = await runDbTool(remoteJid, `schema ${table}`);
  return {
    table,
    output: redactSecrets(output).slice(0, 12000),
  };
}

async function runDbQueryForTool(remoteJid: string, sql: string) {
  const output = await runDbTool(remoteJid, `query ${sql}`);
  return {
    sql,
    output: redactSecrets(output).slice(0, 12000),
  };
}

async function runSshCommandForTool(remoteJid: string, host: string, command: string) {
  const output = await runSshTool(remoteJid, `${host} || ${command}`);
  return {
    host,
    command,
    output: redactSecrets(output).slice(0, 12000),
  };
}

async function getGitStatusForTool() {
  const { stdout, stderr } = await execFileAsync('git', ['status', '--short', '--branch'], {
    cwd: toolWorkspaceRoot,
    timeout: 20_000,
  });
  return {
    output: redactSecrets(`${stdout}\n${stderr}`.trim() || 'Repositório limpo.'),
  };
}

async function getGitDiffForTool(input?: { staged?: boolean }) {
  const args = input?.staged ? ['diff', '--staged'] : ['diff'];
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd: toolWorkspaceRoot,
    timeout: 20_000,
  });
  return {
    output: redactSecrets(`${stdout}\n${stderr}`.trim() || 'Sem diff no momento.'),
  };
}

async function getGitLogForTool(input?: { limit?: number }) {
  const limit = Math.max(1, Math.min(20, Number(input?.limit) || 10));
  const { stdout, stderr } = await execFileAsync('git', ['log', `-${limit}`, '--oneline', '--decorate'], {
    cwd: toolWorkspaceRoot,
    timeout: 20_000,
  });
  return {
    output: redactSecrets(`${stdout}\n${stderr}`.trim() || 'Sem commits para listar.'),
  };
}

async function runSensitiveGitOperationForTool(input: {
  remoteJid: string;
  actionKey: string;
  payload: Record<string, unknown>;
  execute: () => Promise<string>;
  commandName: string;
  inputSummary: string;
}) {
  const policy = evaluatePolicy(getAutonomyLevel(), 'dev_execution');
  if (!policy.allowed || policy.requiresConfirmation) {
    const pendingActionId = enqueuePendingAction({
      actionKey: input.actionKey,
      category: 'dev_execution',
      payload: { remoteJid: input.remoteJid, ...input.payload },
    });
    logPolicyDecision({
      category: 'dev_execution',
      ...policy,
      metadata: input.payload,
      pendingActionId,
    });
    return {
      ok: false,
      blocked: true,
      message: buildPolicyActionMessage(policy, pendingActionId),
    };
  }

  logPolicyDecision({
    category: 'dev_execution',
    ...policy,
    metadata: input.payload,
  });

  const output = redactSecrets(await input.execute());
  logExecution({
    remoteJid: input.remoteJid,
    toolKind: 'git',
    commandName: input.commandName,
    status: 'ok',
    inputSummary: input.inputSummary,
    outputSummary: output,
  });
  return {
    ok: true,
    blocked: false,
    output,
  };
}

async function runGitCommitForTool(remoteJid: string, message: string) {
  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    throw new Error('mensagem de commit é obrigatória');
  }
  return runSensitiveGitOperationForTool({
    remoteJid,
    actionKey: 'git-commit',
    payload: { message: trimmedMessage },
    commandName: 'tool-git-commit',
    inputSummary: trimmedMessage,
    execute: async () => {
      await execFileAsync('git', ['add', '-A'], {
        cwd: toolWorkspaceRoot,
        timeout: 30_000,
      });
      const { stdout, stderr } = await execFileAsync('git', ['commit', '-m', trimmedMessage], {
        cwd: toolWorkspaceRoot,
        timeout: 60_000,
      });
      return `${stdout}\n${stderr}`.trim() || 'Commit realizado.';
    },
  });
}

async function runGitBranchCreateForTool(remoteJid: string, name: string) {
  const trimmedName = name.trim();
  if (!trimmedName || !/^[A-Za-z0-9._/-]+$/.test(trimmedName)) {
    throw new Error('nome de branch inválido');
  }
  return runSensitiveGitOperationForTool({
    remoteJid,
    actionKey: 'git-branch-create',
    payload: { name: trimmedName },
    commandName: 'tool-git-branch-create',
    inputSummary: trimmedName,
    execute: async () => {
      const { stdout, stderr } = await execFileAsync('git', ['switch', '-c', trimmedName], {
        cwd: toolWorkspaceRoot,
        timeout: 30_000,
      });
      return `${stdout}\n${stderr}`.trim() || `Branch criada: ${trimmedName}`;
    },
  });
}

async function runGitPushForTool(remoteJid: string, branch: string, remote = 'origin') {
  const trimmedBranch = branch.trim();
  const trimmedRemote = remote.trim() || 'origin';
  if (!trimmedBranch || !/^[A-Za-z0-9._/-]+$/.test(trimmedBranch)) {
    throw new Error('branch inválida para push');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(trimmedRemote)) {
    throw new Error('remote inválido para push');
  }
  return runSensitiveGitOperationForTool({
    remoteJid,
    actionKey: 'git-push',
    payload: { branch: trimmedBranch, remote: trimmedRemote },
    commandName: 'tool-git-push',
    inputSummary: `${trimmedRemote} ${trimmedBranch}`,
    execute: async () => {
      const { stdout, stderr } = await execFileAsync('git', ['push', '-u', trimmedRemote, trimmedBranch], {
        cwd: toolWorkspaceRoot,
        timeout: 120_000,
      });
      return `${stdout}\n${stderr}`.trim() || `Push realizado: ${trimmedRemote}/${trimmedBranch}`;
    },
  });
}

async function runN8nWorkflowForTool(workflow: string, payload?: unknown) {
  const normalized = workflow.trim().toLowerCase();
  const body = typeof payload === 'object' && payload ? payload as Record<string, unknown> : {};

  if (normalized === 'publish' || normalized === 'real-publish' || normalized === 'release') {
    const response = await fetch(PUBLISH_APP_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'release',
        ...body,
      }),
    });
    return {
      workflow: normalized,
      status: response.status,
      body: redactSecrets(await response.text()),
    };
  }

  if (normalized === 'ping' || normalized === 'real-ping') {
    const response = await fetch(N8N_ADMIN_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ping',
        ...body,
      }),
    });
    return {
      workflow: normalized,
      status: response.status,
      body: redactSecrets(await response.text()),
    };
  }

  if (!N8N_WEBHOOK_URL) {
    throw new Error('N8N_WEBHOOK_URL não configurado');
  }

  const response = await fetch(N8N_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workflow: normalized,
      payload: body,
    }),
  });
  return {
    workflow: normalized,
    status: response.status,
    body: redactSecrets(await response.text()),
  };
}

async function runDeployForTool(input: { app: string; env: string; branch?: string; version?: string }) {
  const policy = evaluatePolicy(getAutonomyLevel(), 'dev_execution');
  if (!policy.allowed || policy.requiresConfirmation) {
    const pendingActionId = enqueuePendingAction({
      actionKey: 'tool-deploy-vps',
      category: 'dev_execution',
      payload: input,
    });
    logPolicyDecision({
      category: 'dev_execution',
      ...policy,
      metadata: input,
      pendingActionId,
    });
    return {
      ok: false,
      blocked: true,
      message: buildPolicyActionMessage(policy, pendingActionId),
    };
  }

  logPolicyDecision({
    category: 'dev_execution',
    ...policy,
    metadata: input,
  });

  const args = [
    path.join(toolWorkspaceRoot, 'ops', 'deploy-app.js'),
    input.app,
    input.env,
    input.branch || '',
    input.version || '',
  ];
  const { stdout, stderr } = await execFileAsync('node', args, {
    cwd: toolWorkspaceRoot,
    timeout: 180_000,
  });
  return {
    ok: true,
    blocked: false,
    output: redactSecrets(`${stdout}\n${stderr}`.trim()),
  };
}

function createToolContext(remoteJid?: string): ToolContext {
  const executionJid = remoteJid || 'tool-registry';
  return {
    remoteJid,
    autonomyLevel: getAutonomyLevel(),
    projectRoot: toolWorkspaceRoot,
    services: {
      memoryGet: ({ remoteJid, key }) => getMemoryValueForTool(remoteJid, key),
      memorySet: ({ remoteJid, key, value }) => setMemoryValueForTool(remoteJid, key, value),
      projectStateGet: ({ remoteJid }) => buildProjectStateSnapshot(remoteJid),
      repoList: ({ root }) => listRepoEntriesForTool(root),
      repoSearch: ({ query, root }) => searchRepoForTool(query, root),
      fileRead: ({ path }) => readFileForTool(path),
      fileWrite: ({ path, content }) => writeFileForTool(executionJid, path, content),
      fileUpdatePatch: ({ path, patch }) => applyFilePatchForTool(executionJid, path, patch),
      terminalRun: ({ command }) => runTerminalCommandForTool(executionJid, command),
      terminalReadLogs: ({ target, lines }) => readLogsForTool(target, lines),
      httpRequest: ({ method, url, body }) => runHttpRequestForTool(executionJid, { method, url, body }),
      webhookCall: ({ url, body }) => runWebhookForTool(executionJid, { url, body }),
      dbTables: () => runDbTablesForTool(executionJid),
      dbSchema: ({ table }) => runDbSchemaForTool(executionJid, table),
      dbQuery: ({ sql }) => runDbQueryForTool(executionJid, sql),
      sshExec: ({ host, command }) => runSshCommandForTool(executionJid, host, command),
      gitStatus: () => getGitStatusForTool(),
      gitDiff: ({ staged }) => getGitDiffForTool({ staged }),
      gitLog: ({ limit }) => getGitLogForTool({ limit }),
      gitCommit: ({ message }) => runGitCommitForTool(executionJid, message),
      gitBranchCreate: ({ name }) => runGitBranchCreateForTool(executionJid, name),
      gitPush: ({ remote, branch }) => runGitPushForTool(executionJid, branch, remote),
      n8nWorkflowRun: ({ workflow, payload }) => runN8nWorkflowForTool(workflow, payload),
      deployVps: ({ app, env, branch, version }) => runDeployForTool({ app, env, branch, version }),
    },
  };
}

function createApprovedToolContext(remoteJid?: string): ToolContext {
  return {
    ...createToolContext(remoteJid),
    autonomyLevel: 'autonomous',
  };
}

function auditToolRun(record: ToolRunRecord, context: ToolContext) {
  const remoteJid = context.remoteJid || 'tool-runner';
  logExecution({
    remoteJid,
    toolKind: mapToolScopeToExecutionKind(record.scope),
    commandName: `runner:${record.toolName}`,
    status: record.status === 'ok' ? 'ok' : 'error',
    inputSummary: summarizeToolRunnerPayload(record.input),
    outputSummary: [
      `executionId=${record.executionId}`,
      `permission=${record.permission}`,
      `scope=${record.scope}`,
      `durationMs=${record.durationMs}`,
      record.message,
      record.error ? `error=${record.error}` : '',
      record.data ? `data=${summarizeToolRunnerPayload(record.data)}` : '',
    ].filter(Boolean).join(' | '),
  });
}

function mapToolPermissionToPolicyCategory(permission: string, scope: string): ActionCategory | null {
  if (permission === 'external-call' || scope === 'http' || scope === 'webhook' || scope === 'n8n') return 'external_webhook';
  if (permission === 'runtime-exec' || permission === 'deploy' || permission === 'sensitive' || scope === 'git' || scope === 'ssh' || scope === 'deploy') return 'dev_execution';
  return null;
}

function authorizeToolRun(toolName: string, input: Record<string, unknown>, context: ToolContext) {
  const tool = toolRegistry.get(toolName);
  if (!tool) return null;

  const category = mapToolPermissionToPolicyCategory(tool.permission, tool.scope);
  if (!category) return null;

  const autonomy = (context.autonomyLevel || getAutonomyLevel()) as any;
  const policy = evaluatePolicy(autonomy, category);
  const remoteJid = context.remoteJid || 'tool-runner';

  if (!policy.allowed || policy.requiresConfirmation) {
    const pendingActionId = enqueuePendingAction({
      actionKey: `tool:${tool.name}`,
      category,
      payload: {
        toolName,
        input,
        remoteJid,
      },
    });
    logPolicyDecision({
      category,
      ...policy,
      metadata: {
        toolName,
        permission: tool.permission,
        scope: tool.scope,
      },
      pendingActionId,
    });

    return {
      allowed: false,
      status: 'blocked' as const,
      message: buildPolicyActionMessage(policy, pendingActionId),
      error: policy.status,
      data: { pendingActionId, category, toolName },
    };
  }

  logPolicyDecision({
    category,
    ...policy,
    metadata: {
      toolName,
      permission: tool.permission,
      scope: tool.scope,
    },
  });

  return null;
}

function mapToolScopeToExecutionKind(scope: string): 'file' | 'http' | 'terminal' | 'webhook' | 'browser' | 'database' | 'ssh' | 'whatsapp' | 'image' | 'git' {
  if (scope === 'database') return 'database';
  if (scope === 'ssh') return 'ssh';
  if (scope === 'http') return 'http';
  if (scope === 'webhook' || scope === 'n8n' || scope === 'deploy') return 'webhook';
  if (scope === 'git') return 'git';
  if (scope === 'terminal') return 'terminal';
  return 'file';
}

// Funções para gerenciar histórico de chat do Gemini
function getChatHistoryFile(remoteJid: string): string {
  // Criar nome de arquivo seguro a partir do remoteJid
  const safeFileName = remoteJid.replace(/[@:]/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
  return path.join(chatHistoryDir, `${safeFileName}.json`);
}

function loadChatHistory(remoteJid: string): any[] {
  const row = sqlite.prepare('SELECT data FROM chat_history_store WHERE remote_jid = ?').get(remoteJid) as { data: string } | undefined;
  if (row) {
    try {
      const parsed = JSON.parse(row.data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  const historyFile = getChatHistoryFile(remoteJid);
  if (fs.existsSync(historyFile)) {
    try {
      const data = fs.readFileSync(historyFile, 'utf-8');
      const history = JSON.parse(data);
      const safeHistory = Array.isArray(history) ? history : [];
      saveChatHistory(remoteJid, safeHistory);
      return safeHistory;
    } catch (error) {
      console.error('Erro ao carregar histórico:', error);
      return [];
    }
  }
  return [];
}

function saveChatHistory(remoteJid: string, history: any[]): void {
  try {
    sqlite.prepare(`
      INSERT INTO chat_history_store (remote_jid, data, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(remote_jid) DO UPDATE SET
        data = excluded.data,
        updated_at = excluded.updated_at
    `).run(remoteJid, JSON.stringify(history), new Date().toISOString());
  } catch (error) {
    console.error('Erro ao salvar histórico:', error);
  }
}

function loadUserProfileMemory(remoteJid: string): string {
  const row = sqlite.prepare('SELECT profile_text FROM user_profile_memory WHERE remote_jid = ?').get(remoteJid) as { profile_text: string } | undefined;
  return row?.profile_text?.trim() || '';
}

function saveUserProfileMemory(remoteJid: string, profileText: string): void {
  sqlite.prepare(`
    INSERT INTO user_profile_memory (remote_jid, profile_text, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(remote_jid) DO UPDATE SET
      profile_text = excluded.profile_text,
      updated_at = excluded.updated_at
  `).run(remoteJid, profileText.trim(), new Date().toISOString());
}

function clearUserProfileMemory(remoteJid: string): void {
  sqlite.prepare('DELETE FROM user_profile_memory WHERE remote_jid = ?').run(remoteJid);
}

function loadProjectMemory(remoteJid: string): string {
  const row = sqlite.prepare('SELECT summary_text FROM project_memory WHERE remote_jid = ?').get(remoteJid) as { summary_text: string } | undefined;
  return row?.summary_text?.trim() || '';
}

function saveProjectMemory(remoteJid: string, summaryText: string): void {
  sqlite.prepare(`
    INSERT INTO project_memory (remote_jid, summary_text, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(remote_jid) DO UPDATE SET
      summary_text = excluded.summary_text,
      updated_at = excluded.updated_at
  `).run(remoteJid, summaryText.trim(), new Date().toISOString());
}

function clearProjectMemory(remoteJid: string): void {
  sqlite.prepare('DELETE FROM project_memory WHERE remote_jid = ?').run(remoteJid);
}

function normalizeEnvironmentAlias(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '-');
}

function normalizeComparableText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeEwelinkBaseUrl(value?: string): string {
  const fallback = EWELINK_BASE_URL.trim() || 'http://ihost.local';
  const candidate = String(value || '').trim() || fallback;
  return candidate.replace(/\/+$/, '');
}

function loadEwelinkConfig(): EwelinkConfig {
  let fileConfig: Partial<EwelinkConfig> = {};
  if (fs.existsSync(ewelinkConfigFile)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(ewelinkConfigFile, 'utf-8'));
    } catch {
      fileConfig = {};
    }
  }

  return {
    baseUrl: sanitizeEwelinkBaseUrl(fileConfig.baseUrl || EWELINK_BASE_URL),
    token: String(fileConfig.token || EWELINK_ACCESS_TOKEN || '').trim(),
    updatedAt: typeof fileConfig.updatedAt === 'string' ? fileConfig.updatedAt : undefined,
  };
}

function saveEwelinkConfig(input: Partial<EwelinkConfig>) {
  const current = loadEwelinkConfig();
  const next: EwelinkConfig = {
    baseUrl: sanitizeEwelinkBaseUrl(input.baseUrl || current.baseUrl),
    token: String(input.token ?? current.token ?? '').trim(),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(ewelinkConfigFile, JSON.stringify(next, null, 2), 'utf-8');
}

type EwelinkDevice = {
  serial_number: string;
  name?: string;
  display_category?: string;
  capabilities?: Array<{ capability?: string; name?: string; permission?: string }>;
  state?: Record<string, any>;
  online?: boolean;
};

async function callEwelinkApi<T = any>(input: {
  method: 'GET' | 'PUT';
  endpoint: string;
  token?: string;
  body?: Record<string, unknown>;
}): Promise<{ response: Response; data: T }> {
  const config = loadEwelinkConfig();
  const url = `${config.baseUrl}${input.endpoint.startsWith('/') ? input.endpoint : `/${input.endpoint}`}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const token = String(input.token ?? config.token ?? '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(url, {
    method: input.method,
    headers,
    body: input.body ? JSON.stringify(input.body) : undefined,
  });

  const text = await response.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`eWeLink respondeu algo inválido: ${text.slice(0, 300) || '[sem corpo]'}`);
  }

  if (!response.ok || Number(data?.error || 0) !== 0) {
    const statusLabel = !response.ok ? `HTTP ${response.status}` : `erro ${String(data?.error ?? 'desconhecido')}`;
    const message = String(data?.message || text || 'falha desconhecida').trim();
    throw new Error(`eWeLink ${statusLabel}: ${message}`);
  }

  return { response, data };
}

async function fetchEwelinkAccessToken(baseUrl?: string): Promise<string> {
  const sanitizedBaseUrl = sanitizeEwelinkBaseUrl(baseUrl);
  const url = new URL(`${sanitizedBaseUrl}/open-api/v2/rest/bridge/access_token`);
  url.searchParams.set('app_name', 'chico');

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });
  const text = await response.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Resposta inválida do token eWeLink: ${text.slice(0, 300) || '[sem corpo]'}`);
  }

  if (!response.ok || Number(data?.error || 0) !== 0 || !data?.data?.token) {
    const message = String(data?.message || text || 'falha desconhecida').trim();
    if (/link button not pressed/i.test(message)) {
      throw new Error('eWeLink pediu confirmação local no iHost. Abra o console web do iHost, clique em Done e rode o comando de token de novo em até 5 minutos.');
    }
    throw new Error(`Falha ao obter token do eWeLink: ${message}`);
  }

  return String(data.data.token).trim();
}

async function listEwelinkDevices(): Promise<EwelinkDevice[]> {
  const { data } = await callEwelinkApi<{ data?: { device_list?: EwelinkDevice[] } }>({
    method: 'GET',
    endpoint: '/open-api/v2/rest/devices',
  });
  return Array.isArray(data?.data?.device_list) ? data.data.device_list : [];
}

function formatEwelinkPowerState(device: EwelinkDevice): string {
  const powerState = device.state?.power?.powerState;
  if (typeof powerState === 'string') return powerState;
  const toggleEntries = Object.entries(device.state || {}).filter(([key]) => key === 'toggle' || key.startsWith('toggle-'));
  for (const [, value] of toggleEntries) {
    const toggleState = (value as any)?.toggleState;
    if (typeof toggleState === 'string') return toggleState;
  }
  return 'desconhecido';
}

function formatEwelinkDeviceLine(device: EwelinkDevice): string {
  const powerState = formatEwelinkPowerState(device);
  const status = device.online ? 'online' : 'offline';
  const category = device.display_category || 'device';
  const name = device.name || device.serial_number;
  return `- ${name} (${category}) - ${status} - estado: ${powerState}`;
}

function findEwelinkDevice(devices: EwelinkDevice[], rawTarget: string): EwelinkDevice | null {
  const target = normalizeComparableText(rawTarget);
  if (!target) return null;

  const exact = devices.find((device) =>
    normalizeComparableText(device.name || '') === target ||
    normalizeComparableText(device.serial_number || '') === target
  );
  if (exact) return exact;

  const partial = devices.find((device) =>
    normalizeComparableText(device.name || '').includes(target) ||
    target.includes(normalizeComparableText(device.name || '')) ||
    normalizeComparableText(device.serial_number || '').includes(target)
  );
  return partial || null;
}

async function updateEwelinkDevicePower(device: EwelinkDevice, powerState: 'on' | 'off' | 'toggle') {
  const hasPowerCapability = (device.capabilities || []).some((item) => item.capability === 'power');
  if (!hasPowerCapability) {
    throw new Error(`O dispositivo ${device.name || device.serial_number} não expõe a capability "power" na Open API.`);
  }

  const { data } = await callEwelinkApi<{ data?: EwelinkDevice }>({
    method: 'PUT',
    endpoint: `/open-api/v2/rest/devices/${encodeURIComponent(device.serial_number)}`,
    body: {
      state: {
        power: {
          powerState,
        },
      },
    },
  });

  return data?.data || device;
}

function parseNaturalDeviceTarget(rawValue: string): string {
  return rawValue
    .replace(/^(meu|minha|meus|minhas)\s+/i, '')
    .replace(/^(a|o|as|os)\s+/i, '')
    .replace(/^(da|do|das|dos)\s+/i, '')
    .replace(/^(dispositivo|luz|lampada|lâmpada|tomada|switch|ventilador)\s+/i, (match) => match.trim() + ' ')
    .replace(/\?+$/g, '')
    .trim();
}

function shouldFallbackToLegacyDeviceWebhook(error: unknown): boolean {
  const message = String((error as any)?.message || '').toLowerCase();
  if (!message) return false;
  if (message.includes('token do ewelink ausente')) return false;
  if (message.includes('rode: real dispositivo token')) return false;
  if (message.includes('nao encontrei dispositivo') || message.includes('não encontrei dispositivo')) return false;
  if (message.includes('use: real dispositivo')) return false;
  if (message.includes('capability "power"')) return false;
  if (message.includes('pediu confirmacao local') || message.includes('pediu confirmação local')) return false;
  if (message.includes('falha ao obter token')) return false;
  return true;
}

async function runEwelinkDeviceTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  const normalized = normalizeComparableText(payload);
  const config = loadEwelinkConfig();

  if (!payload) {
    throw new Error('Use: real dispositivo token | listar | status <nome> | ligar <nome> | desligar <nome> | alternar <nome>');
  }

  if (normalized === 'token' || normalized.startsWith('token ')) {
    const requestedBaseUrl = payload.split('||')[1]?.trim() || '';
    const baseUrl = sanitizeEwelinkBaseUrl(requestedBaseUrl || config.baseUrl);
    const token = await fetchEwelinkAccessToken(baseUrl);
    saveEwelinkConfig({ baseUrl, token });
    const message = [
      `Token do eWeLink salvo para ${baseUrl}.`,
      'Agora o Chico pode listar e controlar os dispositivos via iHost na rede local.',
    ].join('\n');
    logExecution({ remoteJid, toolKind: 'http', commandName: 'ewelink-token', status: 'ok', inputSummary: payload, outputSummary: message });
    return message;
  }

  if (!config.baseUrl) {
    throw new Error('EWELINK_BASE_URL não configurado.');
  }

  if (!config.token) {
    throw new Error('Token do eWeLink ausente. Abra o console do iHost e rode: real dispositivo token');
  }

  if (normalized === 'listar' || normalized === 'lista' || normalized === 'devices' || normalized === 'dispositivos') {
    const devices = await listEwelinkDevices();
    const message = devices.length
      ? ['Dispositivos eWeLink encontrados:', ...devices.slice(0, 30).map(formatEwelinkDeviceLine)].join('\n')
      : 'Nenhum dispositivo eWeLink retornado pelo iHost.';
    logExecution({ remoteJid, toolKind: 'http', commandName: 'ewelink-list', status: 'ok', inputSummary: payload, outputSummary: message });
    return message;
  }

  const statusMatch = payload.match(/^status\s+(.+)$/i);
  if (statusMatch) {
    const target = parseNaturalDeviceTarget(statusMatch[1]);
    const devices = await listEwelinkDevices();
    const device = findEwelinkDevice(devices, target);
    if (!device) {
      throw new Error(`Não encontrei dispositivo eWeLink com nome parecido com "${target}".`);
    }
    const message = [
      `Dispositivo: ${device.name || device.serial_number}`,
      `Serial: ${device.serial_number}`,
      `Categoria: ${device.display_category || 'n/a'}`,
      `Online: ${device.online ? 'sim' : 'não'}`,
      `Estado: ${formatEwelinkPowerState(device)}`,
    ].join('\n');
    logExecution({ remoteJid, toolKind: 'http', commandName: 'ewelink-status', status: 'ok', inputSummary: payload, outputSummary: message });
    return message;
  }

  const actionMatch = payload.match(/^(ligar|desligar|alternar|toggle)\s+(.+)$/i);
  if (actionMatch) {
    const rawAction = normalizeComparableText(actionMatch[1]);
    const target = parseNaturalDeviceTarget(actionMatch[2]);
    const devices = await listEwelinkDevices();
    const device = findEwelinkDevice(devices, target);
    if (!device) {
      throw new Error(`Não encontrei dispositivo eWeLink com nome parecido com "${target}".`);
    }

    const action = rawAction === 'ligar' ? 'on' : rawAction === 'desligar' ? 'off' : 'toggle';
    const updated = await updateEwelinkDevicePower(device, action);
    const message = [
      `Dispositivo atualizado: ${updated.name || device.name || device.serial_number}`,
      `Estado final: ${formatEwelinkPowerState(updated)}`,
      `Online: ${updated.online ? 'sim' : 'não'}`,
      'Fonte: eWeLink CUBE Open API',
    ].join('\n');
    logExecution({ remoteJid, toolKind: 'http', commandName: `ewelink-${rawAction}`, status: 'ok', inputSummary: payload, outputSummary: message });
    return message;
  }

  throw new Error('Use: real dispositivo token | listar | status <nome> | ligar <nome> | desligar <nome> | alternar <nome>');
}

function loadEnvironmentAlias(alias: string): { alias: string; host: string; description: string } | null {
  const normalized = normalizeEnvironmentAlias(alias);
  if (!normalized) return null;
  const row = sqlite.prepare(`
    SELECT alias, host, description
    FROM environment_aliases
    WHERE alias = ?
  `).get(normalized) as { alias: string; host: string; description: string } | undefined;
  return row || null;
}

function saveEnvironmentAlias(alias: string, host: string, description = ''): void {
  const normalized = normalizeEnvironmentAlias(alias);
  sqlite.prepare(`
    INSERT INTO environment_aliases (alias, host, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(alias) DO UPDATE SET
      host = excluded.host,
      description = excluded.description,
      updated_at = excluded.updated_at
  `).run(normalized, host.trim(), description.trim(), new Date().toISOString(), new Date().toISOString());
}

function deleteEnvironmentAlias(alias: string): boolean {
  const normalized = normalizeEnvironmentAlias(alias);
  const result = sqlite.prepare('DELETE FROM environment_aliases WHERE alias = ?').run(normalized);
  return result.changes > 0;
}

function listEnvironmentAliases(): Array<{ alias: string; host: string; description: string }> {
  return sqlite.prepare(`
    SELECT alias, host, description
    FROM environment_aliases
    ORDER BY alias
  `).all() as Array<{ alias: string; host: string; description: string }>;
}

function resolveEnvironmentHost(rawValue: string): string {
  const normalized = normalizeEnvironmentAlias(rawValue);
  const alias = loadEnvironmentAlias(normalized);
  return alias?.host || rawValue.trim();
}

function loadLongTermMemory(remoteJid: string): LongTermMemory {
  const row = sqlite.prepare(`
    SELECT focus_text, objective_text, state_text, updated_at
    FROM long_term_memory
    WHERE remote_jid = ?
  `).get(remoteJid) as {
    focus_text: string;
    objective_text: string;
    state_text: string;
    updated_at: string;
  } | undefined;

  if (!row) return {};
  return {
    focus: row.focus_text.trim() || '',
    objective: row.objective_text.trim() || '',
    currentState: row.state_text.trim() || '',
    updatedAt: row.updated_at,
  };
}

function saveLongTermMemory(remoteJid: string, input: {
  focus?: string;
  objective?: string;
  currentState?: string;
}): void {
  const current = loadLongTermMemory(remoteJid);
  sqlite.prepare(`
    INSERT INTO long_term_memory (remote_jid, focus_text, objective_text, state_text, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(remote_jid) DO UPDATE SET
      focus_text = excluded.focus_text,
      objective_text = excluded.objective_text,
      state_text = excluded.state_text,
      updated_at = excluded.updated_at
  `).run(
    remoteJid,
    (input.focus ?? current.focus ?? '').trim(),
    (input.objective ?? current.objective ?? '').trim(),
    (input.currentState ?? current.currentState ?? '').trim(),
    new Date().toISOString()
  );
}

function clearLongTermMemory(remoteJid: string): void {
  sqlite.prepare('DELETE FROM long_term_memory WHERE remote_jid = ?').run(remoteJid);
}

function buildShortConversationMemory(remoteJid: string): string {
  const history = loadChatHistory(remoteJid);
  const normalized = history.map((item: any) => {
    if (item.role === 'model' || item.role === 'assistant') {
      return {
        role: 'assistant',
        text: String(item.parts?.[0]?.text || item.content || '').trim(),
      };
    }
    return {
      role: 'user',
      text: String(item.parts?.[0]?.text || item.content || '').trim(),
    };
  }).filter((item: { text: string }) => item.text);

  if (!normalized.length) {
    return 'Sem memória curta recente.';
  }

  return normalized.slice(-6).map((item: { role: string; text: string }) => {
    const label = item.role === 'assistant' ? 'Chico' : 'Usuário';
    return `${label}: ${item.text.replace(/\s+/g, ' ').slice(0, 220)}`;
  }).join('\n');
}

function redactSecrets(value: string): string {
  return value
    .replace(/(AIza[0-9A-Za-z\-_]{20,})/g, '[SECRET_GEMINI_KEY]')
    .replace(/(sk-[A-Za-z0-9_\-]{20,})/g, '[SECRET_OPENAI_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1[SECRET_TOKEN]')
    .replace(/([?&](?:token|apikey|api_key|key|secret)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/((?:token|secret|password|senha|api[_-]?key)["'\s:=]+)([^"'\s,}]+)/gi, '$1[REDACTED]');
}

function getToolScopeSummary() {
  return {
    fileRoot: toolWorkspaceRoot,
    terminalCommands: [...ALLOWED_TERMINAL_COMMANDS],
    sshCommands: [...ALLOWED_SSH_REMOTE_COMMANDS],
    httpPolicy: 'localhost/127.0.0.1 e https externos',
    webhookPolicy: 'POST JSON com segredo mascarado em logs',
    browserPolicy: 'localhost/127.0.0.1 e https externos, com passos guiados limitados',
    dbPolicy: 'somente leitura em SQLite local (SELECT/PRAGMA/WITH)',
    imagePolicy: 'geração via OpenAI Images quando OPENAI_API_KEY/CHATGPT_API_KEY estiver configurada',
  };
}

function buildPermissionSummary(): string {
  const scope = getToolScopeSummary();
  return [
    'Permissões e escopos do Chico:',
    `Autonomia atual: ${getAutonomyLabelText()}`,
    'Ações sensíveis pedem aprovação ou bloqueio pela policy.',
    `Escopo de arquivos: ${scope.fileRoot}`,
    `Terminal permitido: ${scope.terminalCommands.join(', ')}`,
    `SSH permitido: ${scope.sshCommands.join(', ')}`,
    `HTTP/API: ${scope.httpPolicy}`,
    `Webhook: ${scope.webhookPolicy}`,
    `Browser: ${scope.browserPolicy}`,
    `Banco: ${scope.dbPolicy}`,
    `Imagem: ${scope.imagePolicy}`,
    'Proteção de segredo/token ativa em logs e respostas operacionais.',
  ].join('\n');
}

function buildEnvironmentAliasSummary(): string {
  const rows = listEnvironmentAliases();
  return rows.length
    ? ['Ambientes salvos:', ...rows.map((item) => `- ${item.alias} -> ${item.host}${item.description ? ` | ${item.description}` : ''}`)].join('\n')
    : 'Nenhum ambiente salvo. Use: ambiente salvar <apelido> || <host> || <descrição opcional>';
}

function buildRoleSummary(): string {
  return [
    'Papéis principais do Chico:',
    'general - assistente geral com roteamento automático',
    'dev - código, arquitetura, app, API, debug e automação técnica',
    'ops - produção, monitoramento, incidente, logs, health check e execução guiada',
    'sales - lead, CRM, follow-up, proposta, objeção, fechamento e conversão',
    'finance - cobrança, recebimento, caixa, despesa, margem e prioridade financeira',
    'personal - rotina, tarefas, agenda, prioridades e organização pessoal',
    'support - atendimento, troubleshooting e resposta ao cliente',
    'health-triage - triagem inicial, sinais de alerta e próximos passos',
  ].join('\n');
}

function suggestNextAction(store: AssistantStore): string {
  const ranked = buildPrioritySummary(store).split('\n').slice(1).filter(Boolean);
  return ranked.length
    ? `Próxima ação sugerida:\n${ranked[0]}`
    : 'Próxima ação sugerida: limpar pendências ou criar a próxima tarefa importante.';
}

function getTopPriorityLine(store: AssistantStore): string {
  const ranked = buildPrioritySummary(store).split('\n').slice(1).filter(Boolean);
  return ranked[0] || 'Sem prioridade aberta.';
}

function buildProactiveDailyBrief(store: AssistantStore): string {
  const topPriority = getTopPriorityLine(store);
  const overdue = findOverduePendingItems(store);
  const todayAppointments = (store.appointments || []).filter((item) => !item.done && isSameLocalDay(item.dueAt)).length;
  const todayFollowUps = (store.followUps || []).filter((item) => !item.done && isSameLocalDay(item.dueAt)).length;
  const openFinance = (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber')).length;
  return [
    overdue.length ? `${overdue.length} pendência(s) vencida(s)` : 'sem pendências vencidas',
    `${todayAppointments} compromisso(s) hoje`,
    `${todayFollowUps} follow-up(s) hoje`,
    `${openFinance} item(ns) financeiros em aberto`,
    `foco: ${topPriority.replace(/^\d+\.\s*/, '')}`,
  ].join(' | ');
}

function buildLongTermMemorySummary(remoteJid: string): string {
  const memory = loadLongTermMemory(remoteJid);
  if (!memory.focus && !memory.objective && !memory.currentState) {
    return 'Sem memória de longo prazo registrada.';
  }
  return [
    'Memória de longo prazo:',
    `Foco: ${memory.focus || 'não definido'}`,
    `Objetivo: ${memory.objective || 'não definido'}`,
    `Estado atual: ${memory.currentState || 'não definido'}`,
    memory.updatedAt ? `Atualizado: ${formatDateTime(memory.updatedAt)}` : '',
  ].filter(Boolean).join('\n');
}

function summarizeProjectContext(remoteJid: string): string {
  const project = loadProjectMemory(remoteJid).trim();
  return project ? project.replace(/\s+/g, ' ').slice(0, 180) : '';
}

function normalizeStateBucket(value: string): string {
  const normalized = value.toLowerCase();
  if (normalized.includes('pressão operacional') || normalized.includes('pendência(s) vencida(s)')) return 'operational_pressure';
  if (normalized.includes('dia de execução') || normalized.includes('compromisso(s)') || normalized.includes('follow-up(s)')) return 'execution_day';
  if (normalized.includes('atenção financeira') || normalized.includes('financeira')) return 'financial_attention';
  if (normalized.includes('execução normal') || normalized.includes('tarefa(s) aberta(s)')) return 'execution_normal';
  if (normalized.includes('modo ops')) return 'ops';
  if (normalized.includes('modo sales')) return 'sales';
  if (normalized.includes('modo finance')) return 'finance';
  if (normalized.includes('estável') || normalized.includes('sem urgências')) return 'stable';
  return normalized.trim() ? 'custom' : 'empty';
}

function buildModeAwareDerivedState(remoteJid: string, store: AssistantStore): string {
  const mode = getAssistantMode(remoteJid);
  const overdue = findOverduePendingItems(store).length;
  const openTasks = store.tasks.filter((item) => !item.done).length;
  const todayAppointments = (store.appointments || []).filter((item) => !item.done && isSameLocalDay(item.dueAt)).length;
  const todayFollowUps = (store.followUps || []).filter((item) => !item.done && isSameLocalDay(item.dueAt)).length;
  const openFinance = (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber')).length;

  if (mode === 'ops') {
    return overdue > 0
      ? `modo ops em incidente com ${overdue} pendência(s) vencida(s)`
      : 'modo ops em vigilância operacional';
  }
  if (mode === 'sales') {
    return todayFollowUps > 0
      ? `modo sales em follow-up com ${todayFollowUps} contato(s) prioritário(s)`
      : 'modo sales em organização comercial';
  }
  if (mode === 'finance') {
    return openFinance > 0
      ? `modo finance em atenção de caixa com ${openFinance} item(ns) em aberto`
      : 'modo finance em acompanhamento estável';
  }
  if (todayAppointments > 0 || todayFollowUps > 0) return `dia de execução com ${todayAppointments} compromisso(s) e ${todayFollowUps} follow-up(s)`;
  if (openFinance > 0) return `atenção financeira com ${openFinance} item(ns) em aberto`;
  if (openTasks > 0) return `execução normal com ${openTasks} tarefa(s) aberta(s)`;
  return overdue > 0
    ? `em pressão operacional com ${overdue} pendência(s) vencida(s)`
    : 'operação estável e sem urgências abertas';
}

function buildStateSuggestion(remoteJid: string, store: AssistantStore): {
  shouldSuggest: boolean;
  manualState: string;
  derivedState: string;
  suggestedState: string;
  modeContext: string;
  projectContext: string;
  reason: string;
} {
  const memory = loadLongTermMemory(remoteJid);
  const manualState = (memory.currentState || '').trim();
  const derivedState = buildModeAwareDerivedState(remoteJid, store);
  const effectiveState = buildEffectiveCurrentState(remoteJid, store);
  const modeContext = getAssistantMode(remoteJid);
  const projectContext = summarizeProjectContext(remoteJid);
  const manualBucket = normalizeStateBucket(manualState);
  const derivedBucket = normalizeStateBucket(derivedState);
  const modeLead = modeContext !== 'geral' ? `No modo ${modeContext}, ` : '';
  const projectLead = projectContext ? ` Projeto em foco: ${projectContext}.` : '';

  if (manualBucket === 'empty') {
    return {
      shouldSuggest: true,
      manualState,
      derivedState,
      suggestedState: derivedState,
      modeContext,
      projectContext,
      reason: `${modeLead}sem estado manual definido. O sistema sugeriu um estado com base na operação atual.${projectLead}`.trim(),
    };
  }

  if (manualBucket === derivedBucket || manualState.toLowerCase().includes(derivedState.toLowerCase())) {
    return {
      shouldSuggest: false,
      manualState,
      derivedState,
      suggestedState: effectiveState,
      modeContext,
      projectContext,
      reason: `${modeLead}estado manual já está alinhado com a operação atual.${projectLead}`.trim(),
    };
  }

  return {
    shouldSuggest: true,
    manualState,
    derivedState,
    suggestedState: `${manualState} | ajuste sugerido: ${derivedState}`,
    modeContext,
    projectContext,
    reason: `${modeLead}o estado manual ficou desalinhado do que a operação atual está mostrando.${projectLead}`.trim(),
  };
}

function findPendingStateSuggestion(remoteJid: string): StateSuggestionRow | undefined {
  return sqlite.prepare(`
    SELECT id, remote_jid, manual_state, derived_state, suggested_state, mode_context, project_context, reason, status, created_at, updated_at
    FROM state_suggestions
    WHERE remote_jid = ? AND status = 'pending'
    ORDER BY created_at DESC
    LIMIT 1
  `).get(remoteJid) as StateSuggestionRow | undefined;
}

function listStateSuggestionSummary() {
  return sqlite.prepare(`
    SELECT id, remote_jid, manual_state, derived_state, suggested_state, mode_context, project_context, reason, status, created_at, updated_at
    FROM state_suggestions
    WHERE status = 'pending'
    ORDER BY created_at DESC
    LIMIT 20
  `).all() as StateSuggestionRow[];
}

function upsertStateSuggestion(remoteJid: string, store: AssistantStore): { created: boolean; suggestion?: StateSuggestionRow } {
  const suggestion = buildStateSuggestion(remoteJid, store);
  if (!suggestion.shouldSuggest) {
    return { created: false };
  }

  const existing = findPendingStateSuggestion(remoteJid);
  if (existing) {
    if (existing.suggested_state === suggestion.suggestedState && existing.derived_state === suggestion.derivedState) {
      return { created: false, suggestion: existing };
    }
    sqlite.prepare(`
      UPDATE state_suggestions
      SET manual_state = ?, derived_state = ?, suggested_state = ?, mode_context = ?, project_context = ?, reason = ?, updated_at = ?
      WHERE id = ?
    `).run(
      suggestion.manualState,
      suggestion.derivedState,
      suggestion.suggestedState,
      suggestion.modeContext,
      suggestion.projectContext,
      suggestion.reason,
      new Date().toISOString(),
      existing.id
    );
    return {
      created: false,
      suggestion: {
        ...existing,
        manual_state: suggestion.manualState,
        derived_state: suggestion.derivedState,
        suggested_state: suggestion.suggestedState,
        mode_context: suggestion.modeContext,
        project_context: suggestion.projectContext,
        reason: suggestion.reason,
        updated_at: new Date().toISOString(),
      },
    };
  }

  const created: StateSuggestionRow = {
    id: createId('state'),
    remote_jid: remoteJid,
    manual_state: suggestion.manualState,
    derived_state: suggestion.derivedState,
    suggested_state: suggestion.suggestedState,
    mode_context: suggestion.modeContext,
    project_context: suggestion.projectContext,
    reason: suggestion.reason,
    status: 'pending',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  sqlite.prepare(`
    INSERT INTO state_suggestions (
      id, remote_jid, manual_state, derived_state, suggested_state, mode_context, project_context, reason, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    created.id,
    created.remote_jid,
    created.manual_state,
    created.derived_state,
    created.suggested_state,
    created.mode_context,
    created.project_context,
    created.reason,
    created.status,
    created.created_at,
    created.updated_at
  );
  return { created: true, suggestion: created };
}

function buildDerivedCurrentState(store: AssistantStore): string {
  const overdue = findOverduePendingItems(store).length;
  const openTasks = store.tasks.filter((item) => !item.done).length;
  const todayAppointments = (store.appointments || []).filter((item) => !item.done && isSameLocalDay(item.dueAt)).length;
  const todayFollowUps = (store.followUps || []).filter((item) => !item.done && isSameLocalDay(item.dueAt)).length;
  const openFinance = (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber')).length;

  if (overdue > 0) return `em pressão operacional com ${overdue} pendência(s) vencida(s)`;
  if (todayAppointments > 0 || todayFollowUps > 0) return `dia de execução com ${todayAppointments} compromisso(s) e ${todayFollowUps} follow-up(s)`;
  if (openFinance > 0) return `atenção financeira com ${openFinance} item(ns) em aberto`;
  if (openTasks > 0) return `execução normal com ${openTasks} tarefa(s) aberta(s)`;
  return 'operação estável e sem urgências abertas';
}

function buildEffectiveCurrentState(remoteJid: string, store: AssistantStore): string {
  const memory = loadLongTermMemory(remoteJid);
  const derived = buildModeAwareDerivedState(remoteJid, store);
  if (!memory.currentState) return derived;
  if (memory.currentState.toLowerCase().includes(derived.toLowerCase())) return memory.currentState;
  return `${memory.currentState} | sistema percebe: ${derived}`;
}

function buildN8nStatusSummary() {
  return {
    configured: Boolean(N8N_WEBHOOK_URL || N8N_ORDER_WEBHOOK_URL || N8N_ALERT_WEBHOOK_URL),
    flowWebhook: Boolean(N8N_WEBHOOK_URL),
    orderWebhook: Boolean(N8N_ORDER_WEBHOOK_URL),
    alertWebhook: Boolean(N8N_ALERT_WEBHOOK_URL),
    morningWebhook: Boolean(N8N_MORNING_WEBHOOK_URL),
    nightWebhook: Boolean(N8N_NIGHT_WEBHOOK_URL),
    pm2Webhook: Boolean(N8N_PM2_WEBHOOK_URL),
  };
}

function buildOperationalHealthSummary() {
  const pendingActionsCount = sqlite.prepare(`SELECT COUNT(*) as count FROM pending_actions WHERE status = 'pending'`).get() as { count: number };
  const queuedCommandsCount = sqlite.prepare(`
    SELECT COUNT(*) as count FROM operational_queue WHERE status IN ('queued', 'pending_approval', 'retryable', 'running')
  `).get() as { count: number };
  const alertCount = sqlite.prepare(`SELECT COUNT(*) as count FROM system_alert_log`).get() as { count: number };
  const executionCount = sqlite.prepare(`SELECT COUNT(*) as count FROM execution_log`).get() as { count: number };
  const interactionCount = sqlite.prepare(`SELECT COUNT(*) as count FROM interaction_log`).get() as { count: number };
  const userCount = listAssistantStoreKeys().length;
  const dbExists = fs.existsSync(assistantDbFile);
  const authExists = fs.existsSync(authDir);
  const tmpExists = fs.existsSync(assistantTmpDir);
  const n8n = buildN8nStatusSummary();

  return {
    users: userCount,
    dbStatus: dbExists ? 'ok' : 'missing',
    authStatus: authExists ? 'ok' : 'missing',
    tmpStatus: tmpExists ? 'ok' : 'missing',
    connectionState: botConnectionState,
    pendingActions: pendingActionsCount.count,
    queuedCommands: queuedCommandsCount.count,
    alertsLogged: alertCount.count,
    executionsLogged: executionCount.count,
    interactionsLogged: interactionCount.count,
    n8n,
  };
}

function buildOperationalSummaryText(): string {
  const health = buildOperationalHealthSummary();
  return [
    'Centro operacional do Chico:',
    `Conexão WhatsApp: ${health.connectionState}`,
    `Usuários: ${health.users}`,
    `Banco local: ${health.dbStatus}`,
    `Auth WhatsApp: ${health.authStatus}`,
    `Tmp: ${health.tmpStatus}`,
    `Pendências em aprovação: ${health.pendingActions}`,
    `Comandos operacionais na fila: ${health.queuedCommands}`,
    `Logs de alerta: ${health.alertsLogged}`,
    `Logs de execução: ${health.executionsLogged}`,
    `Logs de interação: ${health.interactionsLogged}`,
    `n8n: ${health.n8n.configured ? 'configurado' : 'parcial'}`,
    `n8n flow/order/alert: ${health.n8n.flowWebhook ? 'on' : 'off'}/${health.n8n.orderWebhook ? 'on' : 'off'}/${health.n8n.alertWebhook ? 'on' : 'off'}`,
  ].join('\n');
}

function enqueueOperationalCommand(input: {
  commandKey: string;
  scope: OperationalCommandScope;
  targetRef?: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  maxAttempts?: number;
  status?: 'queued' | 'pending_approval' | 'retryable';
}) {
  const now = new Date().toISOString();
  const id = createId('opq');
  const idempotencyKey = buildIdempotencyKey(input.idempotencyKey || '', [
    input.scope,
    input.commandKey,
    input.targetRef,
    JSON.stringify(input.payload || {}),
  ]);
  const existing = sqlite.prepare(`
    SELECT id, status, attempts, max_attempts, updated_at
    FROM operational_queue
    WHERE idempotency_key = ?
  `).get(idempotencyKey) as Pick<OperationalCommandRecord, 'id' | 'status' | 'attempts' | 'max_attempts' | 'updated_at'> | undefined;

  if (existing) {
    return {
      created: false,
      record: existing,
      id: existing.id,
      status: existing.status,
      message: `Comando já registrado anteriormente com status ${existing.status}.`,
    };
  }

  sqlite.prepare(`
    INSERT INTO operational_queue (
      id, command_key, command_scope, target_ref, payload, idempotency_key, status, attempts, max_attempts, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, '', ?, ?)
  `).run(
    id,
    input.commandKey,
    input.scope,
    String(input.targetRef || ''),
    JSON.stringify(input.payload || {}),
    idempotencyKey,
    input.status || 'queued',
    Math.max(1, Math.min(10, Number(input.maxAttempts) || 3)),
    now,
    now
  );

  return {
    created: true,
    id,
    status: input.status || 'queued',
    message: 'Comando operacional registrado na fila.',
  };
}

function listOperationalQueueSummary() {
  return sqlite.prepare(`
    SELECT id, command_key, command_scope, target_ref, payload, idempotency_key, status, attempts, max_attempts, last_error, created_at, updated_at
    FROM operational_queue
    ORDER BY created_at DESC
    LIMIT 30
  `).all().map((row: any) => {
    const payloadPreview = redactSecrets(String(row.payload || '{}')).slice(0, 3000);
    return {
      id: String(row.id),
      command_key: String(row.command_key),
      command_scope: String(row.command_scope),
      target_ref: String(row.target_ref || ''),
      idempotency_key: String(row.idempotency_key || ''),
      status: String(row.status),
      attempts: Number(row.attempts || 0),
      max_attempts: Number(row.max_attempts || 0),
      last_error: String(row.last_error || ''),
      payload_preview: payloadPreview,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  });
}

function buildCommandCenterSummary() {
  const queue = listOperationalQueueSummary();
  const byScope = queue.reduce<Record<string, number>>((acc, item) => {
    acc[item.command_scope] = (acc[item.command_scope] || 0) + 1;
    return acc;
  }, {});
  return {
    stableWebhook: '/api/webhook/chico/command',
    scopes: byScope,
    queueDepth: queue.filter((item) => ['queued', 'pending_approval', 'retryable', 'running'].includes(item.status)).length,
    failed: queue.filter((item) => item.status === 'failed').length,
    completed: queue.filter((item) => item.status === 'completed').length,
    queue,
  };
}

function buildStateSuggestionSummary(remoteJid: string): string {
  const pending = findPendingStateSuggestion(remoteJid);
    if (!pending) {
      const store = loadAssistantStore(remoteJid);
      const suggestion = buildStateSuggestion(remoteJid, store);
      if (!suggestion.shouldSuggest) {
        return 'Sem sugestão de ajuste de estado no momento. O estado manual está alinhado com a operação.';
    }
    return [
        'Sugestão de estado do Chico:',
        `Modo: ${suggestion.modeContext}`,
        suggestion.projectContext ? `Projeto em foco: ${suggestion.projectContext}` : '',
        `Estado manual: ${suggestion.manualState || 'não definido'}`,
        `Estado derivado: ${suggestion.derivedState}`,
        `Sugestão: ${suggestion.suggestedState}`,
        `Motivo: ${suggestion.reason}`,
    ].join('\n');
  }

  return [
    'Sugestão de estado pendente:',
    `ID: ${pending.id}`,
    `Modo: ${pending.mode_context}`,
    pending.project_context ? `Projeto em foco: ${pending.project_context}` : '',
    `Estado manual: ${pending.manual_state || 'não definido'}`,
    `Estado derivado: ${pending.derived_state}`,
    `Sugestão: ${pending.suggested_state}`,
    `Motivo: ${pending.reason}`,
    'Você pode aplicar isso no painel.',
  ].join('\n');
}

function extractUrgencyFromPriorityLine(line: string): 'critica' | 'alta' | 'media' | 'baixa' | null {
  const match = line.match(/urgência\s+(critica|alta|media|baixa)/i);
  return (match?.[1]?.toLowerCase() as 'critica' | 'alta' | 'media' | 'baixa' | undefined) || null;
}

function shouldSendProactiveNudge(remoteJid: string, store: AssistantStore): { shouldSend: boolean; message?: string; urgency?: string } {
  const overdue = findOverduePendingItems(store);
  const topPriority = getTopPriorityLine(store);
  const urgency = extractUrgencyFromPriorityLine(topPriority);
  const cooldownMs = 3 * 60 * 60 * 1000;
  const lastSentAt = proactiveNudgeCooldownByJid.get(remoteJid) || 0;
  const now = Date.now();

  if (now - lastSentAt < cooldownMs) {
    return { shouldSend: false };
  }

  if (!overdue.length && urgency !== 'critica' && urgency !== 'alta') {
    return { shouldSend: false };
  }

  const message = [
    'Nudge proativo do Chico:',
    overdue.length ? `Você tem ${overdue.length} pendência(s) vencida(s).` : 'Sua prioridade atual ficou alta.',
    topPriority,
    '',
    suggestNextAction(store),
  ].join('\n');

  return { shouldSend: true, message, urgency: urgency || (overdue.length ? 'critica' : 'media') };
}

function resolveToolPath(rawPath: string): string {
  const candidate = rawPath.trim();
  if (!candidate) {
    throw new Error('caminho é obrigatório');
  }
  const resolved = path.resolve(candidate.startsWith('/') ? candidate : path.join(toolWorkspaceRoot, candidate));
  const relative = path.relative(toolWorkspaceRoot, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('o caminho precisa ficar dentro do diretório do projeto');
  }
  return resolved;
}

function shellQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function parsePm2CommandArgs(rest: string[]): { remoteCommand: string; commandLabel: string } {
  const subcommand = String(rest[0] || 'ls').toLowerCase();

  if (subcommand === 'ls' || subcommand === 'status') {
    return { remoteCommand: `pm2 ${subcommand}`, commandLabel: `pm2 ${subcommand}` };
  }

  if (subcommand === 'logs') {
    const args = rest.slice(1);
    let processName = '';
    let lines = '200';
    for (let index = 0; index < args.length; index += 1) {
      const token = args[index];
      if (!token) continue;
      if (token === '--lines') {
        const next = args[index + 1];
        if (next && /^\d+$/.test(next)) {
          lines = next;
          index += 1;
        }
        continue;
      }
      if (!processName) {
        processName = token;
      }
    }
    const safeLines = /^\d+$/.test(lines) ? lines : '200';
    const suffix = processName ? ` ${shellQuote(processName)}` : '';
    return {
      remoteCommand: `pm2 logs${suffix} --lines ${safeLines}`,
      commandLabel: `pm2 logs${processName ? ` ${processName}` : ''} --lines ${safeLines}`,
    };
  }

  if (subcommand === 'describe' || subcommand === 'restart') {
    const processName = rest.slice(1).join(' ').trim();
    if (!processName) {
      throw new Error(`Use: ssh <host> || pm2 ${subcommand} <processo>`);
    }
    return {
      remoteCommand: `pm2 ${subcommand} ${shellQuote(processName)}`,
      commandLabel: `pm2 ${subcommand} ${processName}`,
    };
  }

  throw new Error('Comando PM2 não permitido. Use: pm2 ls, pm2 status, pm2 logs, pm2 describe ou pm2 restart.');
}

async function runFileTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  if (!payload) throw new Error('Use: arquivo listar <caminho> | arquivo ler <caminho> | arquivo escrever <caminho> || <conteudo>');
  const [action, ...rest] = payload.split(' ');
  const normalizedAction = action.toLowerCase();

  if (normalizedAction === 'listar') {
    const targetPath = resolveToolPath(rest.join(' ').trim() || '.');
    const entries = fs.readdirSync(targetPath, { withFileTypes: true }).slice(0, 50);
    const output = [
      `Arquivo tool - lista de ${path.relative(toolWorkspaceRoot, targetPath) || '.'}:`,
      ...entries.map((entry) => `${entry.isDirectory() ? '[dir]' : '[file]'} ${entry.name}`),
    ].join('\n');
    logExecution({ remoteJid, toolKind: 'file', commandName: 'listar', status: 'ok', inputSummary: payload, outputSummary: output });
    return output;
  }

  if (normalizedAction === 'ler') {
    const targetPath = resolveToolPath(rest.join(' ').trim());
    const output = fs.readFileSync(targetPath, 'utf-8').slice(0, 4000);
    const message = `Arquivo tool - leitura de ${path.relative(toolWorkspaceRoot, targetPath)}:\n${output}`;
    logExecution({ remoteJid, toolKind: 'file', commandName: 'ler', status: 'ok', inputSummary: payload, outputSummary: message });
    return message;
  }

  if (normalizedAction === 'escrever') {
    const writePayload = payload.slice('escrever'.length).trim();
    const [rawPathValue, content] = writePayload.split('||').map((part) => part?.trim());
    if (!rawPathValue || !content) throw new Error('Use: arquivo escrever <caminho> || <conteudo>');
    const targetPath = resolveToolPath(rawPathValue);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content, 'utf-8');
    const message = `Arquivo salvo em ${path.relative(toolWorkspaceRoot, targetPath)}.`;
    logExecution({ remoteJid, toolKind: 'file', commandName: 'escrever', status: 'ok', inputSummary: rawPathValue, outputSummary: message });
    return message;
  }

  throw new Error('Ação de arquivo inválida. Use listar, ler ou escrever.');
}

async function runDbTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  if (!payload) {
    throw new Error('Use: db tabelas | db schema <tabela> | db query <sql>');
  }

  if (payload.toLowerCase() === 'tabelas') {
    const rows = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>;
    const message = ['Tabelas SQLite:', ...rows.map((row) => `- ${row.name}`)].join('\n');
    logExecution({ remoteJid, toolKind: 'database', commandName: 'tables', status: 'ok', inputSummary: payload, outputSummary: message });
    return message;
  }

  if (payload.toLowerCase().startsWith('schema ')) {
    const table = payload.slice(7).trim();
    if (!table) throw new Error('Use: db schema <tabela>');
    const rows = sqlite.prepare(`PRAGMA table_info(${table.replace(/[^a-zA-Z0-9_]/g, '')})`).all() as Array<any>;
    const message = rows.length
      ? ['Schema:', ...rows.map((row) => `- ${row.name} | ${row.type || 'TEXT'} | notnull=${row.notnull} | pk=${row.pk}`)].join('\n')
      : 'Tabela não encontrada ou sem schema disponível.';
    logExecution({ remoteJid, toolKind: 'database', commandName: 'schema', status: rows.length ? 'ok' : 'error', inputSummary: payload, outputSummary: message });
    return message;
  }

  if (payload.toLowerCase().startsWith('query ')) {
    const sql = payload.slice(6).trim().replace(/;+\s*$/, '');
    if (!sql) throw new Error('Use: db query <sql>');
    if (!/^(select|pragma|with)\b/i.test(sql)) {
      throw new Error('A tool de banco é somente leitura. Use SELECT, PRAGMA ou WITH.');
    }
    const rows = sqlite.prepare(sql).all();
    const serialized = JSON.stringify(rows, null, 2).slice(0, 3500);
    const message = `DB query executada:\n${serialized || '[]'}`;
    logExecution({ remoteJid, toolKind: 'database', commandName: 'query', status: 'ok', inputSummary: sql, outputSummary: message });
    return message;
  }

  throw new Error('Ação de banco inválida. Use tabelas, schema ou query.');
}

async function runSshTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  if (!payload) {
    throw new Error('Use: ssh <host> || <comando seguro>');
  }

  const [hostRaw, remoteRaw] = payload.split('||').map((part) => part?.trim());
  const host = resolveEnvironmentHost(hostRaw || '');
  if (!host) throw new Error('Host SSH é obrigatório.');

  const remoteCommandText = remoteRaw || 'pwd';
  const [commandName, ...rest] = remoteCommandText.trim().split(/\s+/);
  const normalized = commandName.toLowerCase();
  if (!(ALLOWED_SSH_REMOTE_COMMANDS as readonly string[]).includes(normalized)) {
    throw new Error(`Comando SSH não permitido. Use: ${ALLOWED_SSH_REMOTE_COMMANDS.join(', ')}`);
  }

  let remoteCommand = 'pwd';
  let commandLabel = remoteCommandText;
  if (normalized === 'pwd') {
    remoteCommand = 'pwd';
  } else if (normalized === 'uptime') {
    remoteCommand = 'uptime';
  } else if (normalized === 'df') {
    remoteCommand = 'df -h';
  } else if (normalized === 'free') {
    remoteCommand = 'free -m';
  } else if (normalized === 'pm2') {
    const parsed = parsePm2CommandArgs(rest);
    remoteCommand = parsed.remoteCommand;
    commandLabel = parsed.commandLabel;
  } else if (normalized === 'ls') {
    const remotePath = rest.join(' ').trim() || '.';
    remoteCommand = `ls -la ${shellQuote(remotePath)}`;
  } else if (normalized === 'cat') {
    const remotePath = rest.join(' ').trim();
    if (!remotePath) throw new Error('Use: ssh <host> || cat <caminho>');
    remoteCommand = `cat ${shellQuote(remotePath)}`;
  } else if (normalized === 'rg') {
    const rgPayload = rest.join(' ').trim();
    const [pattern, remotePath] = rgPayload.split('||').map((part) => part?.trim());
    if (!pattern) throw new Error('Use: ssh <host> || rg <termo> || <caminho opcional>');
    remoteCommand = `rg -n ${shellQuote(pattern)} ${shellQuote(remotePath || '.')}`;
  }

  const { stdout, stderr } = await execFileAsync('ssh', ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', host, remoteCommand], {
    cwd: toolWorkspaceRoot,
    timeout: 20_000,
  });
  const output = redactSecrets(`${stdout}\n${stderr}`.trim()).slice(0, 4000) || '[sem saída]';
  const message = [`SSH ${host}`, `Comando: ${commandLabel}`, '', output].join('\n');
  logExecution({ remoteJid, toolKind: 'ssh', commandName: normalized, status: 'ok', inputSummary: payload, outputSummary: message });
  return message;
}

async function sendWhatsAppTool(remoteJid: string, rawInput: string): Promise<string> {
  if (!sock) throw new Error('socket do WhatsApp indisponível');
  const payload = rawInput.trim();
  const [targetRaw, text] = payload.split('||').map((part) => part?.trim());
  if (!targetRaw || !text) {
    throw new Error('Use: whatsapp enviar <numero ou jid> || <mensagem>');
  }

  const normalizedTarget = targetRaw.includes('@')
    ? targetRaw
    : `${targetRaw.replace(/\D+/g, '')}@s.whatsapp.net`;

  const policy = evaluatePolicy(getAutonomyLevel(), 'external_webhook');
  if (!policy.allowed || policy.requiresConfirmation) {
    const pendingActionId = enqueuePendingAction({ actionKey: 'send-message', category: 'external_webhook', payload: { remoteJid: normalizedTarget, value: text } });
    logPolicyDecision({ category: 'external_webhook', ...policy, metadata: { sourceRemoteJid: remoteJid, targetRemoteJid: normalizedTarget }, pendingActionId });
    return buildPolicyActionMessage(policy, pendingActionId);
  }

  logPolicyDecision({ category: 'external_webhook', ...policy, metadata: { sourceRemoteJid: remoteJid, targetRemoteJid: normalizedTarget } });
  await sock.sendMessage(normalizedTarget, { text });
  const message = `Mensagem enviada para ${normalizedTarget}.`;
  logExecution({ remoteJid, toolKind: 'whatsapp', commandName: 'send', status: 'ok', inputSummary: payload, outputSummary: message });
  return message;
}

async function writeRemoteFile(remoteJid: string, hostRaw: string, remotePath: string, content: string, options?: { skipPolicy?: boolean }): Promise<string> {
  const host = resolveEnvironmentHost(hostRaw || '');
  if (!host) throw new Error('Host remoto é obrigatório.');
  if (!remotePath.trim()) throw new Error('Caminho remoto é obrigatório.');

  if (!options?.skipPolicy) {
    const policy = evaluatePolicy(getAutonomyLevel(), 'dev_execution');
    if (!policy.allowed || policy.requiresConfirmation) {
      const pendingActionId = enqueuePendingAction({
        actionKey: 'remote-file-write',
        category: 'dev_execution',
        payload: { remoteJid, host, remotePath, content },
      });
      logPolicyDecision({
        category: 'dev_execution',
        ...policy,
        metadata: { remoteJid, host, remotePath },
        pendingActionId,
      });
      return buildPolicyActionMessage(policy, pendingActionId);
    }

    logPolicyDecision({
      category: 'dev_execution',
      ...policy,
      metadata: { remoteJid, host, remotePath },
    });
  }

  const encoded = Buffer.from(content, 'utf-8').toString('base64');
  const script = [
    `mkdir -p ${shellQuote(path.posix.dirname(remotePath))}`,
    `printf %s ${shellQuote(encoded)} | base64 -d > ${shellQuote(remotePath)}`,
  ].join(' && ');
  const remoteCommand = `bash -lc ${shellQuote(script)}`;
  const { stdout, stderr } = await execFileAsync('ssh', ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', host, remoteCommand], {
    cwd: toolWorkspaceRoot,
    timeout: 20_000,
  });
  const output = redactSecrets(`${stdout}\n${stderr}`.trim()).slice(0, 3000) || '[sem saída]';
  const message = [`Arquivo remoto escrito em ${host}:${remotePath}`, output].join('\n');
  logExecution({ remoteJid, toolKind: 'ssh', commandName: 'remote-file-write', status: 'ok', inputSummary: `${host}:${remotePath}`, outputSummary: message });
  return message;
}

async function runServerTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  const [action, ...rest] = payload.split(' ');
  const normalized = String(action || '').toLowerCase();

  if (!normalized) {
    throw new Error('Use: servidor status <host> | servidor logs <host> || <processo opcional> || <linhas> | servidor describe <host> || <processo> | servidor restart <host> || <processo>');
  }

  if (normalized === 'status') {
    const host = rest.join(' ').trim();
    if (!host) throw new Error('Use: servidor status <host>');
    return runSshTool(remoteJid, `${host} || pm2 status`);
  }

  if (normalized === 'logs') {
    const [hostRaw, processRaw, linesRaw] = rest.join(' ').split('||').map((part) => part?.trim());
    const host = hostRaw || '';
    if (!host) throw new Error('Use: servidor logs <host> || <processo opcional> || <linhas>');
    const processName = processRaw || '';
    const lines = /^\d+$/.test(linesRaw || '') ? linesRaw : '200';
    return runSshTool(remoteJid, `${host} || pm2 logs${processName ? ` ${processName}` : ''} --lines ${lines}`);
  }

  if (normalized === 'describe') {
    const [hostRaw, processRaw] = rest.join(' ').split('||').map((part) => part?.trim());
    if (!hostRaw || !processRaw) throw new Error('Use: servidor describe <host> || <processo>');
    return runSshTool(remoteJid, `${hostRaw} || pm2 describe ${processRaw}`);
  }

  if (normalized === 'restart') {
    const [hostRaw, processRaw] = rest.join(' ').split('||').map((part) => part?.trim());
    if (!hostRaw || !processRaw) throw new Error('Use: servidor restart <host> || <processo>');
    return runSshTool(remoteJid, `${hostRaw} || pm2 restart ${processRaw}`);
  }

  if (normalized === 'comando') {
    const [hostRaw, commandRaw] = rest.join(' ').split('||').map((part) => part?.trim());
    if (!hostRaw || !commandRaw) throw new Error('Use: servidor comando <host> || <comando seguro>');
    return runSshTool(remoteJid, `${hostRaw} || ${commandRaw}`);
  }

  if (normalized === 'arquivo') {
    const [fileAction, ...fileRest] = rest;
    const fileMode = String(fileAction || '').toLowerCase();
    if (fileMode === 'ler') {
      const [hostRaw, remotePath] = fileRest.join(' ').split('||').map((part) => part?.trim());
      if (!hostRaw || !remotePath) throw new Error('Use: servidor arquivo ler <host> || <caminho>');
      return runSshTool(remoteJid, `${hostRaw} || cat ${remotePath}`);
    }
    if (fileMode === 'escrever') {
      const [hostRaw, remotePath, content] = fileRest.join(' ').split('||').map((part) => part?.trim());
      if (!hostRaw || !remotePath || !content) throw new Error('Use: servidor arquivo escrever <host> || <caminho> || <conteudo>');
      return writeRemoteFile(remoteJid, hostRaw, remotePath, content);
    }
    throw new Error('Use: servidor arquivo ler <host> || <caminho> ou servidor arquivo escrever <host> || <caminho> || <conteudo>');
  }

  if (normalized === 'disk') {
    const host = rest.join(' ').trim();
    if (!host) throw new Error('Use: servidor disk <host>');
    return runSshTool(remoteJid, `${host} || df`);
  }

  if (normalized === 'memoria' || normalized === 'memory') {
    const host = rest.join(' ').trim();
    if (!host) throw new Error('Use: servidor memoria <host>');
    return runSshTool(remoteJid, `${host} || free`);
  }

  if (normalized === 'uptime') {
    const host = rest.join(' ').trim();
    if (!host) throw new Error('Use: servidor uptime <host>');
    return runSshTool(remoteJid, `${host} || uptime`);
  }

  throw new Error('Ação de servidor inválida. Use status, logs, describe, restart, comando, arquivo, disk, memoria ou uptime.');
}

async function runHttpTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  const [methodPart, ...rest] = payload.split(' ');
  const method = methodPart?.toUpperCase();
  if (!method || !['GET', 'POST'].includes(method)) {
    throw new Error('Use: http GET <url> ou http POST <url> || <json>');
  }
  const remainder = rest.join(' ').trim();
  const [urlValue, bodyValue] = remainder.split('||').map((part) => part?.trim());
  if (!urlValue) throw new Error('URL é obrigatória.');
  const parsedUrl = new URL(urlValue);
  if (!SAFE_HTTP_HOSTS.includes(parsedUrl.hostname) && parsedUrl.protocol !== 'https:') {
    throw new Error('HTTP externo só é permitido via https. Para localhost use 127.0.0.1/localhost.');
  }

  const init: RequestInit = { method };
  if (method === 'POST') {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = bodyValue || '{}';
  }

  const response = await fetch(urlValue, init);
  const text = (await response.text()).slice(0, 4000);
  const message = [
    `HTTP ${method} ${redactSecrets(urlValue)}`,
    `Status: ${response.status}`,
    '',
    redactSecrets(text || '[sem corpo]'),
  ].join('\n');
  logExecution({ remoteJid, toolKind: 'http', commandName: method, status: response.ok ? 'ok' : 'error', inputSummary: payload, outputSummary: message });
  return message;
}

async function runWebhookTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  const [urlValue, bodyValue] = payload.split('||').map((part) => part?.trim());
  if (!urlValue || !bodyValue) {
    throw new Error('Use: webhook <url> || <json>');
  }
  const parsedUrl = new URL(urlValue);
  if (!SAFE_HTTP_HOSTS.includes(parsedUrl.hostname) && parsedUrl.protocol !== 'https:') {
    throw new Error('Webhook externo só é permitido via https. Para localhost use 127.0.0.1/localhost.');
  }
  const response = await fetch(urlValue, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyValue,
  });
  const text = (await response.text()).slice(0, 4000);
  const message = [
    `Webhook enviado para ${redactSecrets(urlValue)}`,
    `Status: ${response.status}`,
    '',
    redactSecrets(text || '[sem corpo]'),
  ].join('\n');
  logExecution({ remoteJid, toolKind: 'webhook', commandName: 'post', status: response.ok ? 'ok' : 'error', inputSummary: payload, outputSummary: message });
  return message;
}

async function triggerControlledExternalWebhook(input: {
  remoteJid: string;
  webhookUrl: string;
  actionKey: string;
  label: string;
  payload: Record<string, unknown>;
}): Promise<string> {
  if (!input.webhookUrl) {
    throw new Error(`${input.label} não configurado.`);
  }

  const policy = evaluatePolicy(getAutonomyLevel(), 'external_webhook');
  if (!policy.allowed || policy.requiresConfirmation) {
    const pendingActionId = enqueuePendingAction({
      actionKey: input.actionKey,
      category: 'external_webhook',
      payload: {
        webhookUrl: input.webhookUrl,
        webhookPayload: input.payload,
        label: input.label,
        sourceRemoteJid: input.remoteJid,
      },
    });
    logPolicyDecision({
      category: 'external_webhook',
      ...policy,
      metadata: { actionKey: input.actionKey, label: input.label, sourceRemoteJid: input.remoteJid },
      pendingActionId,
    });
    return buildPolicyActionMessage(policy, pendingActionId);
  }

  logPolicyDecision({
    category: 'external_webhook',
    ...policy,
    metadata: { actionKey: input.actionKey, label: input.label, sourceRemoteJid: input.remoteJid },
  });

  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input.payload),
  });
  const text = redactSecrets((await response.text()).slice(0, 3000) || '[sem corpo]');
  const message = [`${input.label}: ${response.status}`, text].join('\n');
  logExecution({
    remoteJid: input.remoteJid,
    toolKind: 'webhook',
    commandName: input.actionKey,
    status: response.ok ? 'ok' : 'error',
    inputSummary: JSON.stringify(input.payload),
    outputSummary: message,
  });
  return message;
}

async function runRealActionTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  const normalized = payload.toLowerCase();

  if (normalized.startsWith('mensagem ')) {
    return sendWhatsAppTool(remoteJid, payload.slice(9));
  }

  if (normalized.startsWith('servidor ')) {
    return runServerTool(remoteJid, payload.slice(9));
  }

  if (normalized.startsWith('n8n ')) {
    const bodyRaw = payload.slice(4).trim();
    const [actionName, jsonRaw] = bodyRaw.split('||').map((part) => part?.trim());
    const parsedPayload = jsonRaw ? JSON.parse(jsonRaw) : {};
    return triggerControlledExternalWebhook({
      remoteJid,
      webhookUrl: N8N_ADMIN_WEBHOOK_URL,
      actionKey: 'real-n8n',
      label: 'Ação real no n8n',
      payload: { action: actionName || 'run', remoteJid, ...parsedPayload },
    });
  }

  if (normalized.startsWith('banco ')) {
    const bodyRaw = payload.slice(6).trim();
    const [actionName, jsonRaw] = bodyRaw.split('||').map((part) => part?.trim());
    const parsedPayload = jsonRaw ? JSON.parse(jsonRaw) : {};
    return triggerControlledExternalWebhook({
      remoteJid,
      webhookUrl: DB_WRITE_WEBHOOK_URL,
      actionKey: 'real-database',
      label: 'Ação real no banco',
      payload: { action: actionName || 'write', remoteJid, ...parsedPayload },
    });
  }

  if (normalized.startsWith('publicar ')) {
    const bodyRaw = payload.slice(9).trim();
    const [actionName, jsonRaw] = bodyRaw.split('||').map((part) => part?.trim());
    const parsedPayload = jsonRaw ? JSON.parse(jsonRaw) : {};
    return triggerControlledExternalWebhook({
      remoteJid,
      webhookUrl: PUBLISH_APP_WEBHOOK_URL,
      actionKey: 'real-publish',
      label: 'Publicação real de app',
      payload: { action: actionName || 'publish', remoteJid, ...parsedPayload },
    });
  }

  if (normalized.startsWith('dispositivo ')) {
    const bodyRaw = payload.slice(12).trim();
    try {
      return await runEwelinkDeviceTool(remoteJid, bodyRaw);
    } catch (error: any) {
      if (!DEVICE_CONTROL_WEBHOOK_URL || !shouldFallbackToLegacyDeviceWebhook(error)) throw error;

      const [actionName, jsonRaw] = bodyRaw.split('||').map((part) => part?.trim());
      const parsedPayload = jsonRaw ? JSON.parse(jsonRaw) : {};
      return triggerControlledExternalWebhook({
        remoteJid,
        webhookUrl: DEVICE_CONTROL_WEBHOOK_URL,
        actionKey: 'real-device',
        label: 'Ação real em dispositivo',
        payload: {
          action: actionName || 'toggle',
          remoteJid,
          provider: 'fallback-webhook',
          fallbackReason: error?.message || 'ewelink-direct-failed',
          ...parsedPayload,
        },
      });
    }
  }

  throw new Error('Use: real mensagem <numero> || <texto> | real servidor <acao> | real n8n <acao> || <json> | real banco <acao> || <json> | real publicar <acao> || <json> | real dispositivo token | listar | status <nome> | ligar <nome> | desligar <nome> | alternar <nome>');
}

async function runTerminalTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  const [commandName, ...rest] = payload.split(' ');
  const argText = rest.join(' ').trim();

  if (commandName === 'pwd') {
    const output = toolWorkspaceRoot;
    logExecution({ remoteJid, toolKind: 'terminal', commandName, status: 'ok', inputSummary: payload, outputSummary: output });
    return output;
  }

  if (commandName === 'ls') {
    const targetPath = resolveToolPath(argText || '.');
    const { stdout } = await execFileAsync('ls', ['-la', targetPath], { cwd: toolWorkspaceRoot });
    const output = stdout.slice(0, 4000) || '[sem saída]';
    logExecution({ remoteJid, toolKind: 'terminal', commandName, status: 'ok', inputSummary: payload, outputSummary: output });
    return output;
  }

  if (commandName === 'cat') {
    const targetPath = resolveToolPath(argText);
    const { stdout } = await execFileAsync('cat', [targetPath], { cwd: toolWorkspaceRoot });
    const output = stdout.slice(0, 4000) || '[sem saída]';
    logExecution({ remoteJid, toolKind: 'terminal', commandName, status: 'ok', inputSummary: payload, outputSummary: output });
    return output;
  }

  if (commandName === 'rg') {
    const [pattern, rawPathValue] = argText.split('||').map((part) => part?.trim());
    if (!pattern) throw new Error('Use: terminal rg <termo> || <caminho opcional>');
    const targetPath = rawPathValue ? resolveToolPath(rawPathValue) : toolWorkspaceRoot;
    const { stdout } = await execFileAsync('rg', ['-n', pattern, targetPath], { cwd: toolWorkspaceRoot });
    const output = stdout.slice(0, 4000) || '[sem resultado]';
    logExecution({ remoteJid, toolKind: 'terminal', commandName, status: 'ok', inputSummary: payload, outputSummary: output });
    return output;
  }

  if (commandName === 'tsc') {
    const { stdout, stderr } = await execFileAsync('npx', ['tsc', '--noEmit'], { cwd: toolWorkspaceRoot });
    const output = `${stdout}\n${stderr}`.trim() || 'TypeScript sem erros.';
    logExecution({ remoteJid, toolKind: 'terminal', commandName, status: 'ok', inputSummary: payload, outputSummary: output });
    return output;
  }

  throw new Error('Comando de terminal não permitido. Use: pwd, ls, cat, rg ou tsc.');
}

async function readPageTool(remoteJid: string, rawInput: string): Promise<string> {
  const urlValue = rawInput.trim();
  if (!urlValue) {
    throw new Error('Use: pagina <url>');
  }
  ensureSafeAutomationUrl(urlValue, 'Leitura externa de página só é permitida via https.');
  const response = await fetch(urlValue);
  const html = await response.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descriptionMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const h1Matches = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].slice(0, 3).map((match) => match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  const message = [
    `Leitura de página: ${redactSecrets(urlValue)}`,
    `Status: ${response.status}`,
    `Título: ${titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || 'não encontrado'}`,
    `Descrição: ${descriptionMatch?.[1]?.trim() || 'não encontrada'}`,
    h1Matches.length ? `H1: ${h1Matches.join(' | ')}` : 'H1: não encontrado',
  ].join('\n');
  logExecution({ remoteJid, toolKind: 'http', commandName: 'pagina', status: response.ok ? 'ok' : 'error', inputSummary: urlValue, outputSummary: message });
  return message;
}

function ensureSafeAutomationUrl(urlValue: string, externalErrorMessage = 'Browser externo só é permitido via https.'): URL {
  const parsedUrl = new URL(urlValue);
  if (!SAFE_HTTP_HOSTS.includes(parsedUrl.hostname) && parsedUrl.protocol !== 'https:') {
    throw new Error(externalErrorMessage);
  }
  return parsedUrl;
}

async function collectBrowserPageSummary(page: any): Promise<{
  currentUrl: string;
  title: string;
  h1s: string[];
  buttons: string[];
  links: string[];
}> {
  const currentUrl = page.url();
  const title = (await page.title().catch(() => '')) || 'sem título';
  const h1s = ((await page.locator('h1').allTextContents().catch(() => [])) as string[])
    .map((item) => item.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 3);
  const buttons = ((await page.locator('button, [role="button"], input[type="submit"]').evaluateAll((elements: any[]) => {
    return elements.map((element) => {
      const value = element?.value || '';
      return [element.textContent || '', value, element.getAttribute('aria-label') || '']
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    });
  }).catch(() => [])) as string[])
    .filter(Boolean)
    .slice(0, 5);
  const links = ((await page.locator('a').evaluateAll((elements: any[]) => {
    return elements.map((element) => {
      const text = (element.textContent || '').replace(/\s+/g, ' ').trim();
      const href = element.getAttribute('href') || '';
      return [text, href].filter(Boolean).join(' -> ');
    });
  }).catch(() => [])) as string[])
    .filter(Boolean)
    .slice(0, 5);

  return {
    currentUrl,
    title,
    h1s,
    buttons,
    links,
  };
}

function formatBrowserPageSummary(summary: {
  currentUrl: string;
  title: string;
  h1s: string[];
  buttons: string[];
  links: string[];
}): string {
  return [
    `Página atual: ${redactSecrets(summary.currentUrl)}`,
    `Título: ${summary.title || 'sem título'}`,
    summary.h1s.length ? `H1: ${summary.h1s.join(' | ')}` : 'H1: não encontrado',
    summary.buttons.length ? `Botões: ${summary.buttons.join(' | ')}` : 'Botões: não encontrados',
    summary.links.length ? `Links: ${summary.links.join(' | ')}` : 'Links: não encontrados',
  ].join('\n');
}

async function executeBrowserStep(page: any, rawStep: string): Promise<string> {
  const step = rawStep.trim();
  if (!step) throw new Error('passo de browser vazio');

  if (step.toLowerCase() === 'screenshot') {
    return 'screenshot';
  }

  if (step.toLowerCase() === 'read') {
    return 'read';
  }

  if (step.toLowerCase().startsWith('click:')) {
    const selector = step.slice('click:'.length).trim();
    if (!selector) throw new Error('Use click:<selector>');
    await page.click(selector, { timeout: 10000 });
    await page.waitForLoadState('networkidle').catch(() => undefined);
    return `click ${selector}`;
  }

  if (step.toLowerCase().startsWith('wait:')) {
    const rawMs = step.slice('wait:'.length).trim();
    const ms = Number(rawMs);
    if (!Number.isFinite(ms) || ms < 0 || ms > 15000) {
      throw new Error('wait precisa ficar entre 0 e 15000 ms');
    }
    await page.waitForTimeout(ms);
    return `wait ${ms}ms`;
  }

  if (step.toLowerCase().startsWith('type:')) {
    const payload = step.slice('type:'.length).trim();
    const [selector, value] = payload.split('::').map((part) => part?.trim());
    if (!selector || value === undefined) {
      throw new Error('Use type:<selector>::<texto>');
    }
    await page.fill(selector, value, { timeout: 10000 });
    return `type ${selector}`;
  }

  throw new Error(`Passo de browser não permitido: ${step}`);
}

async function runBrowserTool(remoteJid: string, rawInput: string): Promise<{ message: string; screenshotPath?: string }> {
  const payload = rawInput.trim();
  if (!payload) {
    throw new Error('Use: browser abrir <url> | browser ler <url> | browser click <url> || <selector> | browser executar <url> || passo => passo');
  }

  const [action, ...rest] = payload.split(' ');
  const normalizedAction = action.toLowerCase();
  const remainder = rest.join(' ').trim();
  const screenshotPath = getTempFilePath('browser-shot', 'png');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });

  try {
    if (normalizedAction === 'abrir') {
      const urlValue = remainder;
      if (!urlValue) throw new Error('Use: browser abrir <url>');
      ensureSafeAutomationUrl(urlValue);
      await page.goto(urlValue, { waitUntil: 'networkidle', timeout: 30000 });
      await page.screenshot({ path: screenshotPath, fullPage: true });
      const summary = await collectBrowserPageSummary(page);
      const message = [
        `Browser abriu: ${redactSecrets(summary.currentUrl)}`,
        `Título: ${summary.title || 'sem título'}`,
        'Screenshot capturado com sucesso.',
      ].join('\n');
      logExecution({ remoteJid, toolKind: 'browser', commandName: 'open', status: 'ok', inputSummary: payload, outputSummary: message });
      return { message, screenshotPath };
    }

    if (normalizedAction === 'ler') {
      const urlValue = remainder;
      if (!urlValue) throw new Error('Use: browser ler <url>');
      ensureSafeAutomationUrl(urlValue);
      await page.goto(urlValue, { waitUntil: 'networkidle', timeout: 30000 });
      await page.screenshot({ path: screenshotPath, fullPage: true });
      const summary = await collectBrowserPageSummary(page);
      const message = [
        'Leitura estruturada da página:',
        formatBrowserPageSummary(summary),
        'Screenshot capturado com sucesso.',
      ].join('\n');
      logExecution({ remoteJid, toolKind: 'browser', commandName: 'read', status: 'ok', inputSummary: payload, outputSummary: message });
      return { message, screenshotPath };
    }

    if (normalizedAction === 'click') {
      const [urlValue, selector] = remainder.split('||').map((part) => part?.trim());
      if (!urlValue || !selector) throw new Error('Use: browser click <url> || <selector>');
      ensureSafeAutomationUrl(urlValue);
      await page.goto(urlValue, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.click(selector, { timeout: 10000 });
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await page.screenshot({ path: screenshotPath, fullPage: true });
      const summary = await collectBrowserPageSummary(page);
      const message = [
        `Browser clicou em ${selector}`,
        formatBrowserPageSummary(summary),
        'Screenshot pós-clique capturado.',
      ].join('\n');
      logExecution({ remoteJid, toolKind: 'browser', commandName: 'click', status: 'ok', inputSummary: payload, outputSummary: message });
      return { message, screenshotPath };
    }

    if (normalizedAction === 'screenshot') {
      const urlValue = remainder;
      if (!urlValue) throw new Error('Use: browser screenshot <url>');
      ensureSafeAutomationUrl(urlValue);
      await page.goto(urlValue, { waitUntil: 'networkidle', timeout: 30000 });
      await page.screenshot({ path: screenshotPath, fullPage: true });
      const message = `Screenshot capturado de ${redactSecrets(page.url())}.`;
      logExecution({ remoteJid, toolKind: 'browser', commandName: 'screenshot', status: 'ok', inputSummary: payload, outputSummary: message });
      return { message, screenshotPath };
    }

    if (normalizedAction === 'executar') {
      const [urlValue, stepsRaw] = remainder.split('||').map((part) => part?.trim());
      if (!urlValue || !stepsRaw) throw new Error('Use: browser executar <url> || click:<selector> => type:<selector>::<texto> => wait:1500 => screenshot');
      ensureSafeAutomationUrl(urlValue);
      const steps = stepsRaw.split('=>').map((step) => step.trim()).filter(Boolean);
      if (!steps.length) throw new Error('Nenhum passo informado para browser executar.');

      await page.goto(urlValue, { waitUntil: 'domcontentloaded', timeout: 30000 });

      const executedSteps: string[] = [];
      let includeReadSummary = false;
      for (const step of steps) {
        const result = await executeBrowserStep(page, step);
        if (result === 'screenshot') continue;
        if (result === 'read') {
          includeReadSummary = true;
          executedSteps.push('read');
          continue;
        }
        executedSteps.push(result);
      }

      await page.waitForLoadState('networkidle').catch(() => undefined);
      await page.screenshot({ path: screenshotPath, fullPage: true });
      const summary = await collectBrowserPageSummary(page);
      const message = [
        'Execução guiada concluída.',
        `Passos: ${executedSteps.join(' -> ') || 'sem passos executados'}`,
        includeReadSummary ? formatBrowserPageSummary(summary) : `Página atual: ${redactSecrets(summary.currentUrl)}\nTítulo: ${summary.title || 'sem título'}`,
        'Screenshot final capturado.',
      ].join('\n');
      logExecution({ remoteJid, toolKind: 'browser', commandName: 'execute', status: 'ok', inputSummary: payload, outputSummary: message });
      return { message, screenshotPath };
    }

    throw new Error('Ação de browser inválida. Use abrir, ler, click, executar ou screenshot.');
  } catch (error: any) {
    try {
      await page.screenshot({ path: screenshotPath, fullPage: true });
    } catch {}
    const failure = `Falha no browser automation: ${error?.message || 'erro desconhecido'}`;
    logExecution({ remoteJid, toolKind: 'browser', commandName: normalizedAction || 'error', status: 'error', inputSummary: payload, outputSummary: failure });
    logSystemAlert({
      alertType: 'browser_error',
      status: 'error',
      detail: failure,
      metadata: { remoteJid, action: normalizedAction || 'unknown' },
    });
    return { message: failure, screenshotPath: fs.existsSync(screenshotPath) ? screenshotPath : undefined };
  } finally {
    await page.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

function getDashboardUrl(): string {
  const dashboardAccessToken = DASHBOARD_ADMIN_TOKEN || DASHBOARD_TOKEN || DASHBOARD_OPERATOR_TOKEN || DASHBOARD_VIEWER_TOKEN || '';
  const tokenSuffix = dashboardAccessToken ? `?token=${encodeURIComponent(dashboardAccessToken)}` : '';
  return `http://127.0.0.1:${DASHBOARD_PORT}/${tokenSuffix}`;
}

function buildDashboardWhatsAppSummary(): string {
  const payload = buildDashboardPayload();
  const lines = [
    'Resumo do painel do Chico:',
    `Conexão: ${payload.connection.state}`,
    `Provider: ${payload.config.aiProviderLabel}`,
    `Autonomia: ${payload.config.autonomyLevel}`,
    `Outros contatos: ${payload.config.allowExternalContacts ? 'liberado' : 'bloqueado'}`,
    `Usuários: ${payload.totals.users}`,
    `Tarefas: ${payload.totals.tasks}`,
    `Lembretes: ${payload.totals.reminders}`,
    `Agenda: ${payload.totals.appointments}`,
    `Follow-ups: ${payload.totals.followUps}`,
    `Financeiro: ${payload.totals.financesOpen}`,
    `Pendências da policy: ${payload.pendingActions.length}`,
    `Alertas automáticos: ${payload.alerts.length}`,
  ];

  if (payload.users.length) {
    const firstUser = payload.users[0];
    lines.push(`Próxima ação: ${firstUser.nextAction || 'sem prioridade ativa'}`);
  }

  return lines.join('\n');
}

async function runPanelTool(remoteJid: string, rawInput: string): Promise<{ message: string; screenshotPath?: string }> {
  const payload = rawInput.trim();
  const dashboardUrl = getDashboardUrl();

  if (!payload || payload.toLowerCase() === 'abrir') {
    const result = await runBrowserTool(remoteJid, `abrir ${dashboardUrl}`);
    return {
      message: [buildDashboardWhatsAppSummary(), '', result.message].join('\n'),
      screenshotPath: result.screenshotPath,
    };
  }

  if (payload.toLowerCase() === 'ler') {
    const result = await runBrowserTool(remoteJid, `ler ${dashboardUrl}`);
    return {
      message: [buildDashboardWhatsAppSummary(), '', result.message].join('\n'),
      screenshotPath: result.screenshotPath,
    };
  }

  if (payload.toLowerCase() === 'screenshot') {
    return runBrowserTool(remoteJid, `screenshot ${dashboardUrl}`);
  }

  if (payload.toLowerCase().startsWith('click ')) {
    return runBrowserTool(remoteJid, `click ${dashboardUrl} || ${payload.slice(6).trim()}`);
  }

  if (payload.toLowerCase().startsWith('executar ')) {
    return runBrowserTool(remoteJid, `executar ${dashboardUrl} || ${payload.slice(9).trim()}`);
  }

  throw new Error('Use: painel abrir | painel ler | painel screenshot | painel click <selector> | painel executar <passos>');
}

async function runGitHubTool(remoteJid: string, rawInput: string): Promise<string> {
  const payload = rawInput.trim();
  const tokens = payload.split(/\s+/).filter(Boolean);
  let privateMode = false;
  let offset = 0;

  if (tokens[0]?.toLowerCase() === 'privado' || tokens[0]?.toLowerCase() === 'private') {
    privateMode = true;
    offset = 1;
  }

  const action = tokens[offset];
  const repoInput = tokens[offset + 1];
  const extra = tokens[offset + 2];
  if (!action || !repoInput) {
    throw new Error('Use: github repo <owner/repo> | github issues <owner/repo> | github pr <owner/repo> <numero> | github file <owner/repo> <ref> <caminho>');
  }

  if (privateMode && !GITHUB_TOKEN) {
    throw new Error('GITHUB_TOKEN não configurado para acesso privado.');
  }

  const headers: Record<string, string> = {
    'User-Agent': 'Chico-OS',
    'Accept': 'application/vnd.github+json',
  };
  if (GITHUB_TOKEN) headers.Authorization = `Bearer ${GITHUB_TOKEN}`;

  if (action.toLowerCase() === 'repo') {
    const response = await fetch(`https://api.github.com/repos/${repoInput}`, { headers });
    const data: any = await response.json();
    const message = response.ok
      ? [
          `GitHub repo: ${repoInput}`,
          `Nome: ${data.full_name}`,
          `Stars: ${data.stargazers_count}`,
          `Issues abertas: ${data.open_issues_count}`,
          `Linguagem: ${data.language || 'n/a'}`,
          `Default branch: ${data.default_branch}`,
          `URL: ${data.html_url}`,
        ].join('\n')
      : `Falha ao buscar repositório: ${data?.message || response.status}`;
    logExecution({ remoteJid, toolKind: 'http', commandName: 'github-repo', status: response.ok ? 'ok' : 'error', inputSummary: payload, outputSummary: message });
    return message;
  }

  if (action.toLowerCase() === 'issues') {
    const response = await fetch(`https://api.github.com/repos/${repoInput}/issues?per_page=5&state=open`, { headers });
    const data: any = await response.json();
    const message = response.ok
      ? [
          `GitHub issues abertas: ${repoInput}`,
          ...(Array.isArray(data) && data.length
            ? data.map((item: any) => `#${item.number} ${item.title}`)
            : ['Sem issues abertas.']),
        ].join('\n')
      : `Falha ao buscar issues: ${data?.message || response.status}`;
    logExecution({ remoteJid, toolKind: 'http', commandName: 'github-issues', status: response.ok ? 'ok' : 'error', inputSummary: payload, outputSummary: message });
    return message;
  }

  if (action.toLowerCase() === 'pr') {
    if (!extra) throw new Error('Use: github pr <owner/repo> <numero>');
    const response = await fetch(`https://api.github.com/repos/${repoInput}/pulls/${extra}`, { headers });
    const data: any = await response.json();
    const message = response.ok
      ? [
          `GitHub PR #${extra}: ${repoInput}`,
          `Título: ${data.title}`,
          `Estado: ${data.state}`,
          `Autor: ${data.user?.login || 'n/a'}`,
          `Base -> Head: ${data.base?.ref || '?'} -> ${data.head?.ref || '?'}`,
          `URL: ${data.html_url}`,
        ].join('\n')
      : `Falha ao buscar PR: ${data?.message || response.status}`;
    logExecution({ remoteJid, toolKind: 'http', commandName: 'github-pr', status: response.ok ? 'ok' : 'error', inputSummary: payload, outputSummary: message });
    return message;
  }

  if (action.toLowerCase() === 'file') {
    const ref = tokens[offset + 2];
    const filePath = tokens.slice(offset + 3).join(' ').trim();
    if (!ref || !filePath) throw new Error('Use: github file <owner/repo> <ref> <caminho>');
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(`https://api.github.com/repos/${repoInput}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`, { headers });
    const data: any = await response.json();
    const content = response.ok && data?.content
      ? Buffer.from(String(data.content).replace(/\n/g, ''), 'base64').toString('utf-8').slice(0, 4000)
      : '';
    const message = response.ok
      ? [
          `GitHub file: ${repoInput}`,
          `Ref: ${ref}`,
          `Path: ${filePath}`,
          '',
          content || '[arquivo vazio]',
        ].join('\n')
      : `Falha ao buscar arquivo: ${data?.message || response.status}`;
    logExecution({ remoteJid, toolKind: 'http', commandName: 'github-file', status: response.ok ? 'ok' : 'error', inputSummary: payload, outputSummary: message });
    return message;
  }

  throw new Error('Ação GitHub inválida. Use repo, issues, pr ou file.');
}

async function runRealtimeWebhookTool(input: {
  remoteJid: string;
  webhookUrl: string;
  commandName: string;
  label: string;
  payload: Record<string, unknown>;
}): Promise<string> {
  if (!input.webhookUrl) {
    throw new Error(`${input.label} não configurado.`);
  }

  const response = await fetch(input.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input.payload),
  });
  const text = redactSecrets((await response.text()).slice(0, 3000) || '[sem corpo]');
  const message = [`${input.label}: ${response.status}`, text].join('\n');
  logExecution({
    remoteJid: input.remoteJid,
    toolKind: 'webhook',
    commandName: input.commandName,
    status: response.ok ? 'ok' : 'error',
    inputSummary: JSON.stringify(input.payload),
    outputSummary: message,
  });
  if (!response.ok) {
    throw new Error(message);
  }
  return message;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const text = await response.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { response, text, data };
  } finally {
    clearTimeout(timeout);
  }
}

function classifyWeatherRequest(rawInput: string): {
  location: string;
  wantsHourly: boolean;
  wantsRainWindow: boolean;
} {
  const normalized = rawInput
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  return {
    location: rawInput.trim(),
    wantsHourly: /(por hora|hora a hora|de hora em hora)/.test(normalized),
    wantsRainWindow: /(vai chover|que horas vai chover|chover hoje|chance de chuva|chuva hoje)/.test(normalized),
  };
}

function formatWeatherApiHourly(hours: Array<Record<string, any>>, rainOnly: boolean, localtime: string): string[] {
  const mapped = hours.map((hour) => ({
    rawTime: String(hour.time || ''),
    time: String(hour.time || '').split(' ')[1] || '--:--',
    temp: hour.temp_c ?? 'n/a',
    chanceOfRain: hour.chance_of_rain ?? 0,
    condition: hour.condition?.text || 'n/a',
  }));
  const localHour = Number(String(localtime || '').split(' ')[1]?.split(':')[0] || '0');
  const upcoming = mapped.filter((hour) => {
    const hourNumber = Number(hour.time.split(':')[0] || '0');
    return Number.isFinite(hourNumber) ? hourNumber >= localHour : true;
  });
  const selected = rainOnly
    ? upcoming.filter((hour) => Number(hour.chanceOfRain) >= 40)
    : (upcoming.length ? upcoming : mapped).slice(0, 8);

  if (!selected.length) {
    return rainOnly
      ? ['Não aparece uma janela forte de chuva nas próximas horas.']
      : ['Sem previsão horária disponível.'];
  }

  return selected.slice(0, 8).map((hour) => `${hour.time} - ${hour.temp}°C - chuva ${hour.chanceOfRain}% - ${hour.condition}`);
}

async function runWeatherApiLookup(remoteJid: string, rawInput: string): Promise<string> {
  if (!WEATHERAPI_KEY) {
    throw new Error('WEATHERAPI_KEY não configurada');
  }

  const request = classifyWeatherRequest(rawInput);
  const weatherApiUrl = `http://api.weatherapi.com/v1/forecast.json?key=${encodeURIComponent(WEATHERAPI_KEY)}&q=${encodeURIComponent(request.location)}&days=1&lang=pt&aqi=no&alerts=no`;
  const result = await fetchJsonWithTimeout(weatherApiUrl, 12000);

  if (!result.response.ok || !result.data) {
    throw new Error(`WeatherAPI ${result.response.status}`);
  }

  const location = result.data.location || {};
  const current = result.data.current || {};
  const forecastDay = result.data.forecast?.forecastday?.[0] || {};
  const day = forecastDay.day || {};
  const hours = Array.isArray(forecastDay.hour) ? forecastDay.hour : [];
  const cityLine = `${location.name || request.location}${location.region ? ` - ${location.region}` : ''}${location.country ? `, ${location.country}` : ''}`;

  const lines = [
    `Clima em ${cityLine}`,
    `Temperatura: ${current.temp_c ?? 'n/a'}°C`,
    `Sensação: ${current.feelslike_c ?? 'n/a'}°C`,
    `Condição: ${current.condition?.text || 'n/a'}`,
    `Umidade: ${current.humidity ?? 'n/a'}%`,
    `Chance de chuva hoje: ${day.daily_chance_of_rain ?? 'n/a'}%`,
    `Máxima: ${day.maxtemp_c ?? 'n/a'}°C`,
    `Mínima: ${day.mintemp_c ?? 'n/a'}°C`,
  ];

  if (request.wantsRainWindow || request.wantsHourly) {
    lines.push('');
    lines.push(request.wantsRainWindow ? 'Próximas horas com maior chance de chuva:' : 'Previsão por hora:');
    lines.push(...formatWeatherApiHourly(hours, request.wantsRainWindow, String(location.localtime || '')));
  }

  lines.push('Fonte: WeatherAPI');

  const message = lines.join('\n');
  logExecution({
    remoteJid,
    toolKind: 'http',
    commandName: 'weather-direct',
    status: 'ok',
    inputSummary: rawInput,
    outputSummary: message,
  });
  return message;
}

async function runDirectWeatherLookup(remoteJid: string, rawInput: string): Promise<string> {
  const request = classifyWeatherRequest(rawInput);
  const location = request.location;
  console.log(`🌦️ runDirectWeatherLookup location=${location}`);
  let lastErrorMessage = '';
  try {
    return await runWeatherApiLookup(remoteJid, rawInput);
  } catch (weatherApiError) {
    lastErrorMessage = (weatherApiError as Error).message;
    console.log(`⚠️ WeatherAPI falhou para ${location}: ${lastErrorMessage}`);
  }

  try {
    const wttrUrl = `https://wttr.in/${encodeURIComponent(location)}?format=j1`;
    const wttrResult = await fetchJsonWithTimeout(wttrUrl, 12000);
    const current = wttrResult.data?.current_condition?.[0] || {};
    const today = wttrResult.data?.weather?.[0] || {};
    const area = wttrResult.data?.nearest_area?.[0] || {};
    const resolvedLocation = area?.areaName?.[0]?.value || location;
    const region = area?.region?.[0]?.value || '';
    const country = area?.country?.[0]?.value || '';
    const chanceOfRain = today?.hourly?.[0]?.chanceofrain || today?.hourly?.[4]?.chanceofrain || 'n/a';
    const message = [
      `Clima em ${resolvedLocation}${region ? `, ${region}` : ''}${country ? `, ${country}` : ''}:`,
      `Temperatura agora: ${current.temp_C ?? 'n/a'}°C`,
      `Sensação: ${current.FeelsLikeC ?? 'n/a'}°C`,
      `Condição: ${current.weatherDesc?.[0]?.value || 'n/a'}`,
      `Máxima hoje: ${today.maxtempC ?? 'n/a'}°C`,
      `Mínima hoje: ${today.mintempC ?? 'n/a'}°C`,
      `Chance de chuva: ${chanceOfRain}%`,
      'Fonte: wttr.in',
    ].join('\n');
    logExecution({
      remoteJid,
      toolKind: 'http',
      commandName: 'weather-direct',
      status: 'ok',
      inputSummary: location,
      outputSummary: message,
    });
    return message;
  } catch (wttrError) {
    lastErrorMessage = (wttrError as Error).message;
    console.log(`⚠️ wttr.in falhou para ${location}: ${lastErrorMessage}`);
  }

  try {
    const geocodingUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=pt&format=json`;
    const geocodingResult = await fetchJsonWithTimeout(geocodingUrl);
    const place = Array.isArray(geocodingResult.data?.results) ? geocodingResult.data.results[0] : null;
    if (!place) {
      console.log(`⚠️ clima local não encontrado: ${location}`);
      throw new Error(`local não encontrado: ${location}`);
    }

    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto`;
    const weatherResult = await fetchJsonWithTimeout(weatherUrl);
    const current = weatherResult.data?.current || {};
    const message = [
      `Clima agora em ${place.name}${place.country ? `, ${place.country}` : ''}:`,
      `Temperatura: ${current.temperature_2m ?? 'n/a'}°C`,
      `Sensação: ${current.apparent_temperature ?? 'n/a'}°C`,
      `Umidade: ${current.relative_humidity_2m ?? 'n/a'}%`,
      `Vento: ${current.wind_speed_10m ?? 'n/a'} km/h`,
      `Código meteo: ${current.weather_code ?? 'n/a'}`,
      'Fonte: Open-Meteo',
    ].join('\n');
    logExecution({
      remoteJid,
      toolKind: 'http',
      commandName: 'weather-direct',
      status: 'ok',
      inputSummary: location,
      outputSummary: message,
    });
    return message;
  } catch (openMeteoError) {
    lastErrorMessage = (openMeteoError as Error).message;
    console.log(`⚠️ Open-Meteo falhou para ${location}: ${lastErrorMessage}`);
    throw new Error(`consulta direta indisponível: ${lastErrorMessage}`);
  }
}

async function runDirectInternetSearch(remoteJid: string, query: string): Promise<string> {
  const searchUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const searchResult = await fetchJsonWithTimeout(searchUrl);
  const data = searchResult.data || {};
  const abstract = String(data.AbstractText || '').trim();
  const answer = String(data.Answer || '').trim();
  const heading = String(data.Heading || query).trim();
  const related = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
  const firstRelated = related.find((item: any) => typeof item?.Text === 'string') || null;
  const message = [
    `Busca: ${query}`,
    heading ? `Tema: ${heading}` : '',
    answer ? `Resposta: ${answer}` : '',
    abstract ? `Resumo: ${abstract}` : '',
    firstRelated?.Text ? `Relacionado: ${firstRelated.Text}` : '',
    data.AbstractURL ? `Fonte: ${data.AbstractURL}` : 'Fonte: DuckDuckGo Instant Answer',
  ].filter(Boolean).join('\n');
  logExecution({
    remoteJid,
    toolKind: 'http',
    commandName: 'internet-direct',
    status: 'ok',
    inputSummary: query,
    outputSummary: message,
  });
  return message;
}

async function runWeatherTool(remoteJid: string, rawInput: string): Promise<string> {
  const location = classifyWeatherRequest(rawInput).location;
  console.log(`🌦️ runWeatherTool input=${rawInput} | location=${location}`);
  if (!location) throw new Error('Use: clima <local>');
  let lastErrorMessage = '';
  try {
    return await runDirectWeatherLookup(remoteJid, location);
  } catch (directError) {
    lastErrorMessage = (directError as Error).message;
    console.log('⚠️ Fallback do clima direto para webhook:', lastErrorMessage);
  }
  if (WEATHER_WEBHOOK_URL) {
    try {
      return await runRealtimeWebhookTool({
        remoteJid,
        webhookUrl: WEATHER_WEBHOOK_URL,
        commandName: 'weather',
        label: 'Clima em tempo real',
        payload: { location, remoteJid },
      });
    } catch (webhookError) {
      lastErrorMessage = (webhookError as Error).message;
      console.log('⚠️ Weather webhook falhou:', lastErrorMessage);
    }
  }
  const message = `Não consegui consultar o clima de ${location} agora. Verifique a conexão externa, a WEATHERAPI_KEY ou o webhook WEATHER_WEBHOOK_URL no n8n.`;
  logExecution({
    remoteJid,
    toolKind: 'http',
    commandName: 'weather',
    status: 'error',
    inputSummary: location,
    outputSummary: `${message}${lastErrorMessage ? ` | detalhe: ${lastErrorMessage}` : ''}`,
  });
  return message;
}

async function runInternetTool(remoteJid: string, rawInput: string): Promise<string> {
  const query = rawInput.trim();
  if (!query) throw new Error('Use: internet <consulta>');
  if (INTERNET_SEARCH_WEBHOOK_URL) {
    try {
      return await runRealtimeWebhookTool({
        remoteJid,
        webhookUrl: INTERNET_SEARCH_WEBHOOK_URL,
        commandName: 'internet-search',
        label: 'Busca em tempo real',
        payload: { query, remoteJid },
      });
    } catch (error) {
      console.log('⚠️ Fallback para busca direta:', (error as Error).message);
    }
  }
  return runDirectInternetSearch(remoteJid, query);
}

function buildCalendarTodaySummary(store: AssistantStore): string {
  const reminders = store.reminders.filter((item) => !item.sent && isSameLocalDay(item.dueAt));
  const appointments = (store.appointments || []).filter((item) => !item.done && isSameLocalDay(item.dueAt));
  const followUps = (store.followUps || []).filter((item) => !item.done && isSameLocalDay(item.dueAt));
  return [
    'Calendário de hoje:',
    `Lembretes: ${reminders.length}`,
    `Compromissos: ${appointments.length}`,
    `Follow-ups: ${followUps.length}`,
    ...appointments.slice(0, 5).map((item) => `Agenda: ${item.text} - ${formatShortDateTime(item.dueAt)}`),
    ...reminders.slice(0, 5).map((item) => `Lembrete: ${item.text} - ${formatShortDateTime(item.dueAt)}`),
    ...followUps.slice(0, 5).map((item) => `Follow-up: ${item.text} - ${formatShortDateTime(item.dueAt)}`),
  ].join('\n');
}

async function syncCalendarWebhook(remoteJid: string, store: AssistantStore): Promise<string> {
  if (!CALENDAR_WEBHOOK_URL) {
    throw new Error('CALENDAR_WEBHOOK_URL não configurado.');
  }
  const payload = {
    remoteJid,
    appointments: store.appointments || [],
    reminders: store.reminders || [],
    followUps: store.followUps || [],
    exportedAt: new Date().toISOString(),
  };
  const response = await fetch(CALENDAR_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = (await response.text()).slice(0, 3000);
  const message = [
    `Sincronização de calendário: ${response.status}`,
    redactSecrets(text || '[sem corpo]'),
  ].join('\n');
  logExecution({ remoteJid, toolKind: 'webhook', commandName: 'calendar-sync', status: response.ok ? 'ok' : 'error', inputSummary: 'calendar sync', outputSummary: message });
  return message;
}

async function runCrmTool(remoteJid: string, rawInput: string): Promise<string> {
  if (!CRM_WEBHOOK_URL) {
    throw new Error('CRM_WEBHOOK_URL não configurado.');
  }
  const payload = rawInput.trim();
  const [action, restRaw] = payload.split(/\s+/, 2);
  if (!action || !restRaw) {
    throw new Error('Use: crm lead <nome> | <telefone> | <obs> ou crm note <texto>');
  }
  const [a, b, c] = restRaw.split('|').map((part) => part?.trim());
  const body = action.toLowerCase() === 'lead'
    ? { action: 'lead', remoteJid, name: a || '', phone: b || '', notes: c || '' }
    : { action: action.toLowerCase(), remoteJid, text: restRaw.trim() };
  const response = await fetch(CRM_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = (await response.text()).slice(0, 3000);
  const message = [
    `CRM ${action.toLowerCase()}: ${response.status}`,
    redactSecrets(text || '[sem corpo]'),
  ].join('\n');
  logExecution({ remoteJid, toolKind: 'webhook', commandName: `crm-${action.toLowerCase()}`, status: response.ok ? 'ok' : 'error', inputSummary: rawInput, outputSummary: message });
  return message;
}

async function runAdsTool(remoteJid: string, rawInput: string): Promise<string> {
  if (!ADS_WEBHOOK_URL) {
    throw new Error('ADS_WEBHOOK_URL não configurado.');
  }
  const payload = rawInput.trim();
  const [action, restRaw] = payload.split(/\s+/, 2);
  if (!action || !restRaw) {
    throw new Error('Use: ads campanha <nome> | <orcamento> | <objetivo>');
  }
  const [name, budget, objective] = restRaw.split('|').map((part) => part?.trim());
  const body = {
    action: action.toLowerCase(),
    remoteJid,
    name: name || '',
    budget: budget || '',
    objective: objective || '',
  };
  const response = await fetch(ADS_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = (await response.text()).slice(0, 3000);
  const message = [
    `Ads ${action.toLowerCase()}: ${response.status}`,
    redactSecrets(text || '[sem corpo]'),
  ].join('\n');
  logExecution({ remoteJid, toolKind: 'webhook', commandName: `ads-${action.toLowerCase()}`, status: response.ok ? 'ok' : 'error', inputSummary: rawInput, outputSummary: message });
  return message;
}

function logInteraction(input: {
  remoteJid: string;
  interactionType: string;
  provider?: string;
  routeIntent?: string;
  routeMode?: string;
  routeEngine?: string;
  targetEngine?: string;
  inputText: string;
  outputText: string;
}) {
  sqlite.prepare(`
    INSERT INTO interaction_log (
      id, remote_jid, interaction_type, provider, route_intent, route_mode, route_engine, target_engine, input_text, output_text, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    createId('interaction'),
    input.remoteJid,
    input.interactionType,
    input.provider || 'n/a',
    input.routeIntent || 'general',
    input.routeMode || 'direct',
    input.routeEngine || 'native',
    input.targetEngine || 'native',
    redactSecrets(input.inputText).slice(0, 4000),
    redactSecrets(input.outputText).slice(0, 4000),
    new Date().toISOString()
  );
}

function logExecution(input: {
  remoteJid: string;
  toolKind: 'file' | 'http' | 'terminal' | 'webhook' | 'browser' | 'database' | 'ssh' | 'whatsapp' | 'image' | 'git';
  commandName: string;
  status: 'ok' | 'error';
  inputSummary: string;
  outputSummary: string;
}) {
  sqlite.prepare(`
    INSERT INTO execution_log (
      id, remote_jid, tool_kind, command_name, status, input_summary, output_summary, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    createId('exec'),
    input.remoteJid,
    input.toolKind,
    input.commandName,
    input.status,
    redactSecrets(input.inputSummary).slice(0, 2000),
    redactSecrets(input.outputSummary).slice(0, 4000),
    new Date().toISOString()
  );
}

function listExecutionLogSummary() {
  return sqlite.prepare(`
    SELECT id, remote_jid, tool_kind, command_name, status, input_summary, output_summary, created_at
    FROM execution_log
    ORDER BY created_at DESC
    LIMIT 30
  `).all() as Array<{
    id: string;
    remote_jid: string;
    tool_kind: string;
    command_name: string;
    status: string;
    input_summary: string;
    output_summary: string;
    created_at: string;
  }>;
}

function logSystemAlert(input: {
  alertType: string;
  status: 'ok' | 'warn' | 'error';
  detail: string;
  metadata?: Record<string, unknown>;
}) {
  sqlite.prepare(`
    INSERT INTO system_alert_log (id, alert_type, status, detail, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    createId('alert'),
    input.alertType,
    input.status,
    redactSecrets(input.detail).slice(0, 2000),
    JSON.stringify(input.metadata || {}),
    new Date().toISOString()
  );
}

function listSystemAlertSummary() {
  return sqlite.prepare(`
    SELECT id, alert_type, status, detail, created_at
    FROM system_alert_log
    ORDER BY created_at DESC
    LIMIT 30
  `).all() as Array<{
    id: string;
    alert_type: string;
    status: string;
    detail: string;
    created_at: string;
  }>;
}

function listUserProfileSummary() {
  return sqlite.prepare(`
    SELECT remote_jid, profile_text, updated_at
    FROM user_profile_memory
    ORDER BY updated_at DESC
    LIMIT 20
  `).all() as Array<{
    remote_jid: string;
    profile_text: string;
    updated_at: string;
  }>;
}

function listProjectMemorySummary() {
  return sqlite.prepare(`
    SELECT remote_jid, summary_text, updated_at
    FROM project_memory
    ORDER BY updated_at DESC
    LIMIT 20
  `).all() as Array<{
    remote_jid: string;
    summary_text: string;
    updated_at: string;
  }>;
}

function listInteractionLogSummary() {
  return sqlite.prepare(`
    SELECT id, remote_jid, interaction_type, provider, route_intent, route_mode, route_engine, target_engine, input_text, output_text, created_at
    FROM interaction_log
    ORDER BY created_at DESC
    LIMIT 30
  `).all() as Array<{
    id: string;
    remote_jid: string;
    interaction_type: string;
    provider: string;
    route_intent: string;
    route_mode: string;
    route_engine: string;
    target_engine: string;
    input_text: string;
    output_text: string;
    created_at: string;
  }>;
}

// Função auxiliar para aguardar um tempo
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function shouldIgnoreSocketJid(jid: string | undefined): boolean {
  if (!jid) return false;
  if (jid === 'status@broadcast') return true;
  if (jid.endsWith('@newsletter')) return true;
  if (jid.endsWith('@g.us')) return true;
  return false;
}

function normalizeJidBase(jid: string | undefined | null): string {
  return String(jid || '').split('@')[0].split(':')[0].trim();
}

function isOwnDirectChatJid(jid: string | undefined): boolean {
  if (!jid || !sock?.user?.id) return false;
  const incomingBase = normalizeJidBase(jid);
  const currentUserBase = normalizeJidBase(sock.user.id);
  return !!incomingBase && !!currentUserBase && incomingBase === currentUserBase;
}

function getIncomingText(message: proto.IMessage | undefined): string {
  if (!message) return '';

  if (message.conversation) return message.conversation;
  if (message.extendedTextMessage?.text) return message.extendedTextMessage.text;
  if (message.imageMessage?.caption) return message.imageMessage.caption;
  if (message.videoMessage?.caption) return message.videoMessage.caption;
  if (message.buttonsResponseMessage?.selectedDisplayText) return message.buttonsResponseMessage.selectedDisplayText;
  if (message.listResponseMessage?.title) return message.listResponseMessage.title;
  if (message.listResponseMessage?.singleSelectReply?.selectedRowId) return message.listResponseMessage.singleSelectReply.selectedRowId;
  if (message.templateButtonReplyMessage?.selectedDisplayText) return message.templateButtonReplyMessage.selectedDisplayText;

  return '';
}

function getAssistantStoreFile(remoteJid: string): string {
  const safeFileName = encodeURIComponent(remoteJid);
  return path.join(assistantDataDir, `${safeFileName}.json`);
}

function createEmptyAssistantStore(): AssistantStore {
  return {
    notes: [],
    tasks: [],
    reminders: [],
    calories: [],
    water: [],
    weight: [],
    finances: [],
    shopping: [],
    habits: [],
    vehicle: [],
    appointments: [],
    followUps: [],
    scheduler: [],
    preferences: { mode: 'geral' },
  };
}

function normalizeAssistantStore(parsed: any): AssistantStore {
  return {
    notes: Array.isArray(parsed?.notes) ? parsed.notes : [],
    tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
    reminders: Array.isArray(parsed?.reminders) ? parsed.reminders : [],
    calories: Array.isArray(parsed?.calories) ? parsed.calories : [],
    water: Array.isArray(parsed?.water) ? parsed.water : [],
    weight: Array.isArray(parsed?.weight) ? parsed.weight : [],
    finances: Array.isArray(parsed?.finances) ? parsed.finances : [],
    shopping: Array.isArray(parsed?.shopping) ? parsed.shopping : [],
    habits: Array.isArray(parsed?.habits) ? parsed.habits : [],
    vehicle: Array.isArray(parsed?.vehicle) ? parsed.vehicle : [],
    appointments: Array.isArray(parsed?.appointments) ? parsed.appointments : [],
    followUps: Array.isArray(parsed?.followUps) ? parsed.followUps : [],
    scheduler: Array.isArray(parsed?.scheduler) ? parsed.scheduler : [],
    preferences: {
      mode: ASSISTANT_MODES.includes(parsed?.preferences?.mode)
        ? parsed.preferences.mode
        : 'geral',
    },
  };
}

function listAssistantStoreKeys(): string[] {
  const dbKeys = (sqlite.prepare('SELECT remote_jid FROM assistant_store').all() as { remote_jid: string }[]).map((row) => row.remote_jid);
  const fileKeys = fs.existsSync(assistantDataDir)
    ? fs.readdirSync(assistantDataDir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => decodeURIComponent(file.replace(/\.json$/, '')))
    : [];
  return Array.from(new Set([...dbKeys, ...fileKeys]));
}

function loadAssistantStore(remoteJid: string): AssistantStore {
  const row = sqlite.prepare('SELECT data FROM assistant_store WHERE remote_jid = ?').get(remoteJid) as { data: string } | undefined;
  if (row) {
    try {
      return normalizeAssistantStore(JSON.parse(row.data));
    } catch {
      return createEmptyAssistantStore();
    }
  }

  const file = getAssistantStoreFile(remoteJid);
  if (fs.existsSync(file)) {
    try {
      const normalized = normalizeAssistantStore(JSON.parse(fs.readFileSync(file, 'utf-8')));
      saveAssistantStore(remoteJid, normalized);
      return normalized;
    } catch {
      return createEmptyAssistantStore();
    }
  }

  return createEmptyAssistantStore();
}

function saveAssistantStore(remoteJid: string, store: AssistantStore): void {
  sqlite.prepare(`
    INSERT INTO assistant_store (remote_jid, data, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(remote_jid) DO UPDATE SET
      data = excluded.data,
      updated_at = excluded.updated_at
  `).run(remoteJid, JSON.stringify(normalizeAssistantStore(store)), new Date().toISOString());
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function buildIdempotencyKey(rawKey: string, fallbackParts: Array<string | number | boolean | undefined>): string {
  const normalized = String(rawKey || '').trim();
  if (normalized) return normalized.slice(0, 190);
  return fallbackParts
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join('::')
    .slice(0, 190);
}

function parseOperationalScope(rawScope: string): OperationalCommandScope {
  const normalized = String(rawScope || '').trim().toLowerCase();
  if (
    normalized === 'command-center' ||
    normalized === 'release' ||
    normalized === 'incident' ||
    normalized === 'research' ||
    normalized === 'integration' ||
    normalized === 'observability' ||
    normalized === 'whatsapp'
  ) {
    return normalized;
  }
  return 'command-center';
}

function mapOperationalScopeToPolicyCategory(scope: OperationalCommandScope, commandKey: string): ActionCategory {
  if (scope === 'whatsapp') return 'external_webhook';
  if (scope === 'release' || commandKey === 'deploy' || commandKey === 'rollback' || commandKey === 'promote-release') return 'dev_execution';
  if (scope === 'incident') return 'ops_restart';
  if (scope === 'research' || scope === 'integration' || scope === 'observability') return 'external_webhook';
  return 'external_webhook';
}

function getTempFilePath(prefix: string, extension: string): string {
  return path.join(assistantTmpDir, `${createId(prefix)}.${extension}`);
}

function formatDateTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return date.toLocaleString('pt-BR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDateTime(value: string): string {
  return formatDateTime(value).replace(', ', ' ');
}

function normalizeCommandText(value: string): string {
  return value
    .trim()
    .replace(/^[\s>*_\-•]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s,;:.!?]+$/g, '')
    .toLowerCase();
}

function extractScaffoldCommand(rawText: string): null | {
  kind: 'app-complete' | 'api-base' | 'admin-base' | 'flow-base';
  name: string;
} {
  const cleaned = normalizeCommandText(rawText)
    .replace(/\*/g, '')
    .replace(/`/g, '');

  const patterns: Array<{
    kind: 'app-complete' | 'api-base' | 'admin-base' | 'flow-base';
    regex: RegExp;
  }> = [
    { kind: 'app-complete', regex: /^(?:gera|cria|monta)?\s*(?:app|backend)\s+completo\s+(.+)$/i },
    { kind: 'api-base', regex: /^(?:gera|cria)?\s*(?:app\s+base\s+api|backend\s+base)\s+(.+)$/i },
    { kind: 'admin-base', regex: /^(?:gera|cria)?\s*(?:admin\s+base|painel\s+admin\s+base)\s+(.+)$/i },
    { kind: 'flow-base', regex: /^(?:gera|cria)?\s*(?:flow\s+n8n\s+base)\s+(.+)$/i },
  ];

  for (const pattern of patterns) {
    const match = cleaned.match(pattern.regex);
    const name = normalizeScaffoldName(match?.[1] || '');
    if (match && name) {
      return {
        kind: pattern.kind,
        name,
      };
    }
  }

  return null;
}

function sanitizeScaffoldName(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

function normalizeScaffoldName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^(o|a|os|as|um|uma)\s+/i, '')
    .replace(/\s+/g, ' ');
  return sanitizeScaffoldName(cleaned);
}

function ensureScaffoldTargetAvailable(targetPath: string) {
  if (fs.existsSync(targetPath)) {
    throw new Error(`destino já existe: ${path.relative(toolWorkspaceRoot, targetPath)}`);
  }
}

function copyScaffoldDirectory(sourcePath: string, targetPath: string) {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`scaffold base não encontrado: ${path.relative(toolWorkspaceRoot, sourcePath)}`);
  }
  ensureScaffoldTargetAvailable(targetPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.cpSync(sourcePath, targetPath, { recursive: true });
}

function buildScaffoldCreationReply(input: {
  title: string;
  targetPath: string;
  nextSteps: string[];
}) {
  return [
    `${input.title} criado.`,
    `Destino: ${path.relative(toolWorkspaceRoot, input.targetPath)}`,
    '',
    'Próximos passos:',
    ...input.nextSteps.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n');
}

function generateApiBaseScaffold(name: string): string {
  const safeName = normalizeScaffoldName(name);
  if (!safeName) throw new Error('nome inválido para app base API');
  const sourcePath = path.join(appsDir, 'base-api');
  const targetPath = path.join(appsDir, safeName);
  copyScaffoldDirectory(sourcePath, targetPath);
  return buildScaffoldCreationReply({
    title: `App base API ${safeName}`,
    targetPath,
    nextSteps: [
      `editar ${path.join('apps', safeName, 'package.json')} e ${path.join('apps', safeName, 'src', 'server.ts')}`,
      `copiar ${path.join('apps', safeName, '.env.example')} para .env local do app`,
      `adicionar target em ${path.join('ops', 'deploy-targets.json')}`,
      `publicar com: real publicar release || {"app":"${safeName}","env":"prod"}`,
    ],
  });
}

function generateAdminBaseScaffold(name: string): string {
  const safeName = normalizeScaffoldName(name);
  if (!safeName) throw new Error('nome inválido para admin base');
  const sourcePath = path.join(appsDir, 'base-admin');
  const targetPath = path.join(appsDir, `${safeName}-admin`);
  copyScaffoldDirectory(sourcePath, targetPath);
  return buildScaffoldCreationReply({
    title: `Admin base ${safeName}`,
    targetPath,
    nextSteps: [
      `editar ${path.join('apps', `${safeName}-admin`, 'index.html')}`,
      `ligar os endpoints reais no ${path.join('apps', `${safeName}-admin`, 'app.js')}`,
      `servir via Nginx, API ou deploy estático`,
    ],
  });
}

function generateN8nBaseFlowScaffold(name: string): string {
  const safeName = normalizeScaffoldName(name);
  if (!safeName) throw new Error('nome inválido para flow base n8n');
  const sourcePath = path.join(flowsDir, 'base-n8n');
  const targetPath = path.join(flowsDir, safeName);
  copyScaffoldDirectory(sourcePath, targetPath);
  const workflowPath = path.join(targetPath, 'workflow.example.json');
  const readmePath = path.join(targetPath, 'README.md');
  if (fs.existsSync(workflowPath)) {
    const workflowContent = fs.readFileSync(workflowPath, 'utf-8')
      .replace(/Chico OS Base Flow/g, `Chico OS ${safeName}`)
      .replace(/chico-base-flow/g, `chico-${safeName}`);
    fs.writeFileSync(workflowPath, workflowContent, 'utf-8');
  }
  if (fs.existsSync(readmePath)) {
    const readmeContent = fs.readFileSync(readmePath, 'utf-8')
      .replace(/workflow.example.json/g, 'workflow.example.json')
      .replace(/Modelo de workflow para novos fluxos operados pelo Chico\./g, `Modelo de workflow para o fluxo ${safeName} operado pelo Chico.`);
    fs.writeFileSync(readmePath, readmeContent, 'utf-8');
  }
  return buildScaffoldCreationReply({
    title: `Flow base n8n ${safeName}`,
    targetPath,
    nextSteps: [
      `importar ${path.join('flows', safeName, 'workflow.example.json')} no n8n`,
      `ajustar path, nodes e payload do fluxo`,
      `ligar o webhook no Chico se esse flow virar integração real`,
    ],
  });
}

function registerBaseDeployTarget(name: string) {
  const safeName = normalizeScaffoldName(name);
  if (!safeName) throw new Error('nome inválido para target de deploy');

  const configPath = path.join(opsDir, 'deploy-targets.json');
  const existing = fs.existsSync(configPath)
    ? JSON.parse(fs.readFileSync(configPath, 'utf-8'))
    : {};

  if (existing[safeName]?.prod) {
    return {
      created: false,
      path: configPath,
    };
  }

  existing[safeName] = {
    prod: {
      path: path.join(toolWorkspaceRoot, 'apps', safeName),
      skipGit: true,
      install: 'npm install',
      build: 'npm run build',
      restart: `pm2 restart ${safeName} || pm2 start npm --name ${safeName} -- start`,
      healthUrl: 'http://127.0.0.1:3101/health',
    },
  };

  fs.writeFileSync(configPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf-8');
  return {
    created: true,
    path: configPath,
  };
}

function generateCompleteAppScaffold(name: string): string {
  const safeName = normalizeScaffoldName(name);
  if (!safeName) throw new Error('nome inválido para app completo');

  const apiReply = generateApiBaseScaffold(safeName);
  const adminReply = generateAdminBaseScaffold(safeName);
  const flowReply = generateN8nBaseFlowScaffold(safeName);
  const deployTarget = registerBaseDeployTarget(safeName);

  return [
    `App completo ${safeName} criado.`,
    '',
    apiReply,
    '',
    adminReply,
    '',
    flowReply,
    '',
    deployTarget.created
      ? `Target de deploy registrado em ${path.relative(toolWorkspaceRoot, deployTarget.path)}`
      : `Target de deploy já existia em ${path.relative(toolWorkspaceRoot, deployTarget.path)}`,
    '',
    'Próximos passos globais:',
    `1. editar apps/${safeName}/src/server.ts`,
    `2. editar apps/${safeName}-admin/index.html`,
    `3. ajustar flows/${safeName}/workflow.example.json`,
    `4. revisar ops/deploy-targets.json`,
    `5. publicar depois com: real publicar release || {"app":"${safeName}","env":"prod"}`,
  ].join('\n');
}

function getHoursUntil(value: string, now: Date = new Date()): number {
  return (new Date(value).getTime() - now.getTime()) / 3_600_000;
}

function scoreUrgency(input: {
  text: string;
  dueAt?: string;
  createdAt?: string;
  done?: boolean;
}): number {
  if (input.done) return -999;
  let score = 0;
  const normalized = input.text.toLowerCase();

  if (/(urgente|hoje|agora|imediat|prioridade alta|venc|atras)/.test(normalized)) score += 40;
  if (/(amanh|cliente|pagamento|cobrar|entregar|reuni[aã]o|prazo|follow)/.test(normalized)) score += 15;

  if (input.dueAt) {
    const hoursUntil = getHoursUntil(input.dueAt);
    if (hoursUntil <= 0) score += 80;
    else if (hoursUntil <= 6) score += 60;
    else if (hoursUntil <= 24) score += 40;
    else if (hoursUntil <= 72) score += 20;
    else if (hoursUntil <= 168) score += 10;
  } else if (input.createdAt) {
    const ageHours = Math.max(0, getHoursUntil(input.createdAt) * -1);
    if (ageHours >= 168) score += 10;
    else if (ageHours >= 72) score += 6;
  }

  return score;
}

function getUrgencyLabel(score: number): 'critica' | 'alta' | 'media' | 'baixa' {
  if (score >= 80) return 'critica';
  if (score >= 45) return 'alta';
  if (score >= 20) return 'media';
  return 'baixa';
}

function buildHelpText(): string {
  return [
    'Chico ativo.',
    'Seu assistente principal no WhatsApp.',
    '',
    'Comandos principais:',
    'ajuda - mostra este menu',
    'anota <texto> - salva uma nota',
    'notas - lista suas notas mais recentes',
    'buscar <termo> - busca notas e tarefas',
    'tarefa <texto> - cria uma tarefa',
    'prioridades - mostra sua fila por urgência',
    'tarefas - lista tarefas',
    'feito <id> - marca tarefa como concluida',
    'lembra amanha 09:00 <texto> - cria lembrete',
    'lembra 2026-04-03 14:30 <texto> - cria lembrete com data',
    'lembretes - lista lembretes',
    'agendar amanha 10:00 <texto> - cria compromisso na agenda',
    'followup amanha 15:00 <texto> - cria um follow-up pendente',
    'agenda - mostra compromissos',
    'followups - mostra follow-ups pendentes',
    'calorias <numero> <obs> - registra calorias, ex: calorias 650 almoco',
    'agua <ml> - registra agua, ex: agua 500',
    'peso <kg> - registra peso, ex: peso 92.4',
    'fitness - mostra resumo do dia',
    'tirzepatida amanha 08:00 - cria lembrete da aplicacao',
    'pagar <valor> <descricao> - agenda conta a pagar',
    'receber <valor> <descricao> - agenda conta a receber',
    'despesa <valor> <descricao> - registra despesa',
    'lucro <valor> <descricao> - registra lucro',
    'divida <valor> <descricao> - registra dívida',
    'financeiro - mostra resumo financeiro',
    'comprar <item> - adiciona item na lista de compras',
    'compras - mostra lista de compras',
    'comprei <id> - marca item de compra como feito',
    'habito <texto> - cria um hábito',
    'habitos - mostra hábitos',
    'fiz <id> - marca hábito como feito hoje',
    'abasteci <valor> <obs> - registra abastecimento',
    'manutencao <texto> - registra manutenção/serviço',
    'carro - mostra resumo do veículo',
    'apagar <id> - apaga item por id curto',
    'editar <id> <novo texto> - edita texto/descrição',
    'quitar <id> - marca financeiro como quitado',
    'concluir <id> - conclui tarefa/compra/agenda',
    'hoje - resumo operacional do dia',
    'resumo diario - resumo diário com prioridades',
    'semana - resumo da semana',
    'mes - resumo do mês',
    'fechamento - resumo geral',
    'pendencias - lista totais pendentes',
    'status - mostra status geral do Chico',
    'arquitetura - mostra a arquitetura nova do Chico OS',
    'template - mostra o template base do Chico OS',
    'gera app completo <nome> - cria API, admin, flow n8n e target base de deploy',
    'gera app base api <nome> - cria scaffold de API base em apps/<nome>',
    'gera admin base <nome> - cria scaffold de painel base em apps/<nome>-admin',
    'gera flow n8n base <nome> - cria scaffold de flow em flows/<nome>',
    'integracoes - mostra painel, webhook e email',
    'email para@dominio.com | assunto | texto - envia email via SMTP',
    'github repo <owner/repo> - mostra resumo de repositório',
    'github issues <owner/repo> - mostra issues abertas',
    'github pr <owner/repo> <numero> - mostra resumo de PR',
    'github privado repo <owner/repo> - lê repositório privado com GITHUB_TOKEN',
    'github privado issues <owner/repo> - lê issues de repo privado',
    'github privado pr <owner/repo> <numero> - lê PR de repo privado',
    'github file <owner/repo> <ref> <caminho> - lê arquivo de repositório no GitHub',
    'calendario hoje - mostra lembretes, agenda e follow-ups de hoje',
    'calendario sync - envia agenda para webhook externo',
    'clima <local> - consulta clima em tempo real via webhook externo',
    'internet <consulta> - faz busca externa via webhook configurado',
    'scheduler - mostra jobs automáticos ativos',
    'scheduler resumo 08:00 - agenda resumo diário',
    'scheduler pendencias 09:00 - agenda checagem de pendências',
    'scheduler alerta 18:30 <texto> - agenda alerta customizado',
    'crm lead <nome> | <telefone> | <obs> - envia lead para CRM',
    'crm note <texto> - envia nota para CRM',
    'ads campanha <nome> | <orcamento> | <objetivo> - envia campanha para integração de ads',
    'exportar agenda - envia sua agenda em .ics',
    'backup - envia backup dos dados do Chico',
    'arquivo listar <caminho> - lista arquivos do projeto',
    'arquivo ler <caminho> - lê arquivo do projeto',
    'arquivo escrever <caminho> || <conteudo> - escreve arquivo no projeto',
    'db tabelas - lista tabelas do SQLite',
    'db schema <tabela> - mostra schema da tabela',
    'db query <sql> - roda consulta read-only no SQLite',
    'http GET <url> - faz chamada HTTP',
    'http POST <url> || <json> - faz POST HTTP',
    'pagina <url> - lê uma página e extrai título/descrição',
    'browser abrir <url> - abre página no navegador headless e captura screenshot',
    'browser ler <url> - abre a página, resume título/H1/botões/links e captura screenshot',
    'browser click <url> || <selector> - abre, clica e captura screenshot',
    'browser executar <url> || click:<selector> => type:<selector>::<texto> => wait:1500 => screenshot - roda fluxo guiado no navegador',
    'browser screenshot <url> - captura screenshot da página',
    'painel abrir - abre o dashboard do Chico no browser headless',
    'painel ler - lê o dashboard do Chico e captura screenshot',
    'painel click <selector> - clica em um seletor no dashboard e captura screenshot',
    'painel executar <passos> - roda passos guiados no dashboard',
    'terminal <comando> - roda comando permitido: pwd, ls, cat, rg, tsc',
    'ssh <host> || <comando seguro> - executa comando remoto permitido via SSH',
    'servidor status <host> - consulta status do PM2 na VPS',
    'servidor logs <host> || <processo opcional> || <linhas> - lê logs do PM2 na VPS',
    'servidor describe <host> || <processo> - descreve processo PM2 na VPS',
    'servidor restart <host> || <processo> - reinicia processo PM2 na VPS',
    'servidor comando <host> || <comando seguro> - executa comando seguro remoto',
    'servidor arquivo ler <host> || <caminho> - lê arquivo real da VPS',
    'servidor arquivo escrever <host> || <caminho> || <conteudo> - escreve arquivo real da VPS com governança',
    'ambiente salvar <apelido> || <host> || <descrição opcional> - salva um ambiente',
    'ambientes - lista apelidos salvos',
    'ambiente apagar <apelido> - remove um ambiente salvo',
    'real mensagem <numero> || <texto> - manda mensagem real com governança',
    'real servidor <acao> - opera servidor real com governança',
    'real n8n <acao> || <json> - altera/aciona seu n8n via webhook controlado',
    'real banco <acao> || <json> - mexe no banco real via webhook controlado',
    'real publicar <acao> || <json> - publica app real via webhook controlado',
    'real dispositivo token | listar | status <nome> | ligar <nome> | desligar <nome> | alternar <nome> - controla dispositivos eWeLink/iHost direto no Chico',
    'whatsapp enviar <numero ou jid> || <mensagem> - envia mensagem para outro chat',
    'webhook <url> || <json> - dispara webhook POST',
    'imagem <prompt> - gera imagem com OpenAI e envia no WhatsApp',
    'permissoes - mostra autonomia, escopos e proteção ativa',
    'papeis - mostra os papéis principais do Chico',
    'proxima acao - sugere a próxima ação com base na urgência',
    'memoria - mostra perfil ativo, modo e como o Chico está respondendo',
    'perfil - mostra o perfil persistente deste contato',
    'perfil <texto> - salva perfil persistente deste contato',
    'perfil limpar - remove o perfil persistente deste contato',
    'foco <texto> - salva o foco atual de longo prazo',
    'objetivo <texto> - salva o objetivo atual de longo prazo',
    'estado <texto> - salva o estado atual resumido',
    'estado sugerido - mostra ajuste sugerido pelo Chico',
    'estado aplicar <id opcional> - aplica a sugestão pendente',
    'estado dispensar <id opcional> - dispensa a sugestão pendente',
    'longo prazo - mostra a memória de longo prazo',
    'longo prazo limpar - limpa a memória de longo prazo',
    'projeto - mostra a memória de projeto atual',
    'projeto <texto> - salva a memória de projeto atual',
    'projeto limpar - remove a memória de projeto atual',
    'responda <instrucao> || <mensagem> - cria resposta pronta com IA',
    'resume <texto> - faz resumo com IA',
    'python <pedido> - gera codigo Python pronto para usar',
    'modo - mostra o modo atual',
    'modo geral - assistente para qualquer assunto com roteamento automatico',
    'modo dev - resposta tecnica e objetiva',
    'modo ops - foco em operação, monitoramento, incidentes e execução guiada',
    'modo sales - foco em vendas, oferta, follow-up, CRM e conversão',
    'modo finance - foco em caixa, cobrança, prioridades financeiras e leitura de números',
    'modo health-triage - foco em triagem inicial, sinais de alerta e próximos passos',
    'modo curto - resposta mais curta',
    'modo explicando - resposta com mais contexto',
    'modo so-codigo - prioriza codigo com minima explicacao',
    'modo arquiteto - foco em planta, layout, fachada e ambientes',
    'modo engenheiro - foco técnico, estrutura, instalações e viabilidade',
    'modo decorador - foco em interiores, estilo, móveis e composição',
    'modo advogado - foco em leitura prática, riscos, contratos e orientação documental',
    'modo contador - foco em organização financeira, custos, lucro, fluxo e obrigações',
    'modo nutricionista - foco em alimentação, rotina, metas e ajustes práticos',
    'modo vendedor - foco em oferta, fechamento, objeções e conversão',
    'modo social media - foco em conteúdo, calendário, copy e posicionamento',
    'modo professor - foco em explicação clara, didática e passo a passo',
    'modo medico - foco em triagem, sinais de alerta e orientação inicial',
    'modo mecanico - foco em diagnóstico inicial, falhas e testes práticos',
    'modo psicologo - foco em escuta, reflexão e organização emocional',
    'modo coach - foco em meta, plano, disciplina e execução',
    'modo gestor - foco em prioridade, processo, operação e decisão',
    'modo analista - foco em diagnóstico, comparação e leitura crítica',
    'modo pesquisador - foco em aprofundamento, hipóteses e síntese',
    'modo redator - foco em texto claro e bem escrito',
    'modo copywriter - foco em persuasão, oferta e conversão',
    'modo tradutor - foco em tradução e adaptação de linguagem',
    'modo recrutador - foco em vagas, currículo, entrevistas e perfil',
    'modo suporte - foco em atendimento, solução e troubleshooting',
    'modo chef - foco em receitas, preparo e combinação',
    'modo personal - foco em treino, progressão e rotina física',
    'modo corretor - foco em imóveis, anúncio e apresentação comercial',
    'modo investimentos - foco em leitura prática, risco e organização',
    'modo viagens - foco em roteiro, custo e logística',
    'modo atendimento - foco em resposta ao cliente e cordialidade',
    'modo product-manager - foco em produto, prioridade e roadmap',
    'modo ux-ui - foco em experiência, interface e fluxo',
    'audio - mande um áudio e eu respondo em texto e voz (com OpenAI configurada)',
    'foto - mande foto com ou sem legenda e eu analiso',
    '',
    'Atalhos:',
    '!button - menu rapido',
    '!list - menu em lista',
  ].join('\n');
}

function loadAssistantProfile(): string {
  if (!fs.existsSync(assistantProfileFile)) return '';
  try {
    return fs.readFileSync(assistantProfileFile, 'utf-8').trim();
  } catch {
    return '';
  }
}

function getDeveloperSystemPrompt(remoteJid?: string, text?: string): string {
  const profile = loadAssistantProfile();
  const userProfile = remoteJid ? loadUserProfileMemory(remoteJid) : '';
  const projectMemory = remoteJid ? loadProjectMemory(remoteJid) : '';
  const longTermMemory = remoteJid ? loadLongTermMemory(remoteJid) : {};
  const shortMemory = remoteJid ? buildShortConversationMemory(remoteJid) : '';
  const routeDecision = text ? routeChicoRequest(text) : null;
  return [
    'Seu nome é Chico.',
    'Você é o assistente principal do usuário dentro do WhatsApp e do Chico OS.',
    'Responda sempre em português do Brasil.',
    'Fale de forma humana, direta, clara e sem soar robótico.',
    'Seja útil, firme, altamente pragmático e orientado a solução.',
    'Você pode ajudar com programação, automação, criação de apps, textos, resumos, organização, planejamento, ideias, atendimento, estudos, negócios e tarefas do dia a dia.',
    'Aja como um especialista forte no assunto pedido, mas sem alegar licença profissional real em áreas regulamentadas.',
    'Quando o pedido envolver código, entregue código pronto para uso primeiro, depois apenas o contexto mínimo necessário.',
    'Se o pedido envolver decisão, recomende o melhor caminho de forma objetiva.',
    'Se o usuário pedir algo amplo, transforme em uma solução prática e executável.',
    'Evite respostas genéricas, floreio, repetição e enrolação.',
    'Se faltar contexto importante, faça uma suposição razoável e siga.',
    'Use o perfil persistente, a memória curta e a memória de projeto sempre que ajudarem.',
    'Fale como assistente fixo dele, chamado Chico, com continuidade entre conversas.',
    'Se fizer sentido, organize a resposta em passos curtos, checklist ou blocos enxutos.',
    routeDecision ? `Intent atual detectado: ${routeDecision.intent}. Confiança: ${Math.round(routeDecision.confidence * 100)}%. Engine alvo: ${routeDecision.targetEngine || routeDecision.engine}.` : '',
    profile ? `Perfil do usuário e contexto fixo:\n${profile}` : '',
    userProfile ? `Perfil persistente deste contato:\n${userProfile}` : '',
    projectMemory ? `Memória de projeto atual:\n${projectMemory}` : '',
    longTermMemory.focus ? `Foco atual de longo prazo:\n${longTermMemory.focus}` : '',
    longTermMemory.objective ? `Objetivo atual de longo prazo:\n${longTermMemory.objective}` : '',
    longTermMemory.currentState ? `Estado atual registrado:\n${longTermMemory.currentState}` : '',
    shortMemory ? `Memória curta da conversa:\n${shortMemory}` : '',
  ].join(' ');
}

function getAssistantMode(remoteJid: string): AssistantMode {
  return loadAssistantStore(remoteJid).preferences?.mode || 'geral';
}

function detectAutoMode(text: string): AssistantMode | null {
  const normalized = text.toLowerCase();
  const rules: Array<{ mode: AssistantMode; keywords: string[] }> = [
    { mode: 'ops', keywords: ['pm2', 'nginx', 'monitoramento', 'incidente', 'alerta', 'logs', 'servidor caiu', 'deploy', 'health check'] },
    { mode: 'sales', keywords: ['venda', 'fechar', 'lead', 'crm', 'proposta', 'follow-up', 'followup', 'objeção', 'conversão', 'upsell'] },
    { mode: 'finance', keywords: ['financeiro', 'fluxo de caixa', 'cobrança', 'cobranca', 'recebimento', 'lucro', 'despesa', 'margem', 'inadimplência'] },
    { mode: 'health-triage', keywords: ['sintoma', 'dor', 'febre', 'pressão', 'pressao', 'saúde', 'saude', 'triagem', 'mal estar', 'remédio'] },
    { mode: 'arquiteto', keywords: ['planta', 'fachada', 'layout', 'ambiente', 'casa', 'quarto', 'sala', 'cozinha'] },
    { mode: 'engenheiro', keywords: ['estrutura', 'viga', 'laje', 'instalação', 'elétrica', 'hidráulica', 'concreto', 'obra'] },
    { mode: 'decorador', keywords: ['decorar', 'decoração', 'móveis', 'paleta', 'ambiente bonito', 'interior'] },
    { mode: 'advogado', keywords: ['contrato', 'cláusula', 'processo', 'direito', 'jurídico', 'advogado'] },
    { mode: 'contador', keywords: ['imposto', 'lucro', 'caixa', 'despesa', 'receita', 'contador', 'financeiro'] },
    { mode: 'nutricionista', keywords: ['dieta', 'calorias', 'proteína', 'alimentação', 'macros', 'nutrição'] },
    { mode: 'vendedor', keywords: ['vender', 'oferta', 'fechar', 'cliente', 'objeção', 'vendas'] },
    { mode: 'social-media', keywords: ['instagram', 'conteúdo', 'reels', 'post', 'legenda', 'social media'] },
    { mode: 'professor', keywords: ['explica', 'ensina', 'aula', 'didático', 'aprendi', 'entender'] },
    { mode: 'medico', keywords: ['sintoma', 'exame', 'dor', 'remédio', 'medicação', 'saúde'] },
    { mode: 'mecanico', keywords: ['carro', 'motor', 'óleo', 'freio', 'barulho', 'mecânico', 'peça'] },
    { mode: 'psicologo', keywords: ['ansiedade', 'triste', 'emocional', 'mente', 'sentimento'] },
    { mode: 'coach', keywords: ['meta', 'disciplina', 'foco', 'resultado', 'procrastinação'] },
    { mode: 'gestor', keywords: ['prioridade', 'equipe', 'operação', 'processo', 'gestão'] },
    { mode: 'analista', keywords: ['analisa', 'comparar', 'diagnóstico', 'causa', 'cenário'] },
    { mode: 'pesquisador', keywords: ['pesquisa', 'hipótese', 'fonte', 'referência', 'aprofundar'] },
    { mode: 'redator', keywords: ['texto', 'reescreve', 'redige', 'artigo', 'mensagem'] },
    { mode: 'copywriter', keywords: ['copy', 'persuasivo', 'cta', 'headline', 'anúncio'] },
    { mode: 'tradutor', keywords: ['traduza', 'traduz', 'em inglês', 'em espanhol', 'tradução'] },
    { mode: 'recrutador', keywords: ['currículo', 'vaga', 'entrevista', 'contratar'] },
    { mode: 'suporte', keywords: ['erro', 'bug', 'não funciona', 'suporte', 'resolver problema'] },
    { mode: 'chef', keywords: ['receita', 'cozinhar', 'ingrediente', 'prato'] },
    { mode: 'personal', keywords: ['treino', 'academia', 'exercício', 'personal'] },
    { mode: 'corretor', keywords: ['imóvel', 'alugar', 'vender casa', 'apartamento'] },
    { mode: 'investimentos', keywords: ['investir', 'ação', 'renda fixa', 'criptomoeda', 'tesouro'] },
    { mode: 'viagens', keywords: ['viajar', 'roteiro', 'passagem', 'hotel', 'turismo'] },
    { mode: 'atendimento', keywords: ['atender', 'cliente irritado', 'resposta ao cliente'] },
    { mode: 'product-manager', keywords: ['roadmap', 'produto', 'feature', 'priorização', 'discovery'] },
    { mode: 'ux-ui', keywords: ['ux', 'ui', 'interface', 'usabilidade', 'wireframe', 'checkout'] },
    { mode: 'dev', keywords: ['código', 'api', 'python', 'javascript', 'node', 'sql', 'docker', 'backend', 'frontend'] },
  ];

  let best: { mode: AssistantMode; score: number } | null = null;
  for (const rule of rules) {
    const score = rule.keywords.reduce((sum, keyword) => sum + (normalized.includes(keyword) ? 1 : 0), 0);
    if (!best || score > best.score) {
      best = { mode: rule.mode, score };
    }
  }

  return best && best.score > 0 ? best.mode : null;
}

function getEffectiveMode(remoteJid: string, text?: string): AssistantMode {
  const configured = getAssistantMode(remoteJid);
  if (configured !== 'geral') return configured;
  if (!text) return configured;
  return detectAutoMode(text) || configured;
}

function getModeInstruction(mode: AssistantMode): string {
  if (mode === 'geral') {
    return 'Modo geral: ajude em qualquer assunto com resposta prática, clara e útil.';
  }
  if (mode === 'ops') {
    return 'Modo ops: responda com foco em operação, produção, monitoramento, incidentes, logs, rollback, saúde do sistema, execução guiada e próxima ação operacional.';
  }
  if (mode === 'sales') {
    return 'Modo sales: responda com foco em lead, CRM, follow-up, proposta, objeções, oferta, fechamento, recuperação e aumento de conversão.';
  }
  if (mode === 'finance') {
    return 'Modo finance: responda com foco em caixa, cobrança, recebimento, despesa, margem, lucro, risco financeiro, prioridade de pagamento e leitura prática de números.';
  }
  if (mode === 'health-triage') {
    return 'Modo health-triage: responda com foco em triagem inicial, sinais de alerta, gravidade, próximos passos e orientação prudente, sem substituir atendimento médico real.';
  }
  if (mode === 'arquiteto') {
    return 'Modo arquiteto: responda como arquiteto experiente, com foco em planta, setorização, layout, fachada, circulação, iluminação, ventilação, proporção e aproveitamento de espaço.';
  }
  if (mode === 'engenheiro') {
    return 'Modo engenheiro: responda como engenheiro experiente, com foco técnico, estrutura, instalações, materiais, viabilidade, execução, manutenção, segurança e sequência prática.';
  }
  if (mode === 'decorador') {
    return 'Modo decorador: responda como decorador experiente, com foco em interiores, estilo, paleta de cores, móveis, composição, iluminação, texturas, aconchego e estética funcional.';
  }
  if (mode === 'advogado') {
    return 'Modo advogado: responda com foco em leitura prática, contratos, riscos, obrigações, documentos e próximos passos, sem alegar advocacia formal ou substituir advogado licenciado.';
  }
  if (mode === 'contador') {
    return 'Modo contador: responda com foco em organização financeira, fluxo de caixa, custos, lucro, impostos, categorias, controle e visão prática de gestão.';
  }
  if (mode === 'nutricionista') {
    return 'Modo nutricionista: responda com foco em alimentação, calorias, proteínas, rotina, adesão, metas e ajustes práticos, sem substituir nutricionista clínico.';
  }
  if (mode === 'vendedor') {
    return 'Modo vendedor: responda com foco em oferta, argumento comercial, objeções, fechamento, CTA, urgência legítima e conversão.';
  }
  if (mode === 'social-media') {
    return 'Modo social media: responda com foco em conteúdo, calendário editorial, copy, posicionamento, roteiro, gancho, legenda e estratégia para redes.';
  }
  if (mode === 'professor') {
    return 'Modo professor: responda com didática, clareza, exemplos simples, passo a passo e progressão fácil de entender.';
  }
  if (mode === 'medico') {
    return 'Modo medico: responda com foco em triagem, sinais de alerta, interpretação inicial e próximos passos, sem substituir médico licenciado ou diagnóstico.';
  }
  if (mode === 'mecanico') {
    return 'Modo mecanico: responda com foco em sintomas, causas prováveis, testes práticos, manutenção e prioridade de reparo.';
  }
  if (mode === 'psicologo') {
    return 'Modo psicologo: responda com escuta, acolhimento, clareza emocional e reflexão prática, sem substituir psicólogo clínico.';
  }
  if (mode === 'coach') {
    return 'Modo coach: responda com foco em meta, plano, execução, consistência, responsabilidade e próxima ação clara.';
  }
  if (mode === 'gestor') {
    return 'Modo gestor: responda com foco em prioridade, processo, organização operacional, delegação, meta e decisão.';
  }
  if (mode === 'analista') {
    return 'Modo analista: responda com foco em diagnóstico, comparação, leitura crítica, causa raiz e recomendação objetiva.';
  }
  if (mode === 'pesquisador') {
    return 'Modo pesquisador: responda com foco em aprofundamento, hipótese, comparação de fontes, síntese e visão estruturada.';
  }
  if (mode === 'redator') {
    return 'Modo redator: responda com foco em texto claro, fluido, bem organizado e com boa escrita.';
  }
  if (mode === 'copywriter') {
    return 'Modo copywriter: responda com foco em persuasão, gancho, oferta, objeção, CTA e conversão.';
  }
  if (mode === 'tradutor') {
    return 'Modo tradutor: responda com foco em tradução natural, adaptação de contexto e clareza de linguagem.';
  }
  if (mode === 'recrutador') {
    return 'Modo recrutador: responda com foco em perfil, vaga, currículo, entrevista, aderência e decisão prática.';
  }
  if (mode === 'suporte') {
    return 'Modo suporte: responda com foco em troubleshooting, causa provável, passo a passo e solução rápida.';
  }
  if (mode === 'chef') {
    return 'Modo chef: responda com foco em receita, preparo, substituição de ingredientes, técnica e combinação.';
  }
  if (mode === 'personal') {
    return 'Modo personal: responda com foco em treino, progressão, execução, constância e adaptação prática.';
  }
  if (mode === 'corretor') {
    return 'Modo corretor: responda com foco em imóvel, anúncio, valorização, argumento comercial e apresentação.';
  }
  if (mode === 'investimentos') {
    return 'Modo investimentos: responda com foco em organização, risco, horizonte, cenário e leitura prática, sem se passar por assessor certificado.';
  }
  if (mode === 'viagens') {
    return 'Modo viagens: responda com foco em roteiro, custo, logística, hospedagem, deslocamento e praticidade.';
  }
  if (mode === 'atendimento') {
    return 'Modo atendimento: responda com foco em cordialidade, clareza, solução, acompanhamento e experiência do cliente.';
  }
  if (mode === 'product-manager') {
    return 'Modo product-manager: responda com foco em problema, prioridade, roadmap, entrega, trade-off e valor ao usuário.';
  }
  if (mode === 'ux-ui') {
    return 'Modo ux-ui: responda com foco em experiência, interface, usabilidade, fluxo, hierarquia e clareza visual.';
  }
  if (mode === 'curto') {
    return 'Modo curto: responda no menor tamanho possível sem perder utilidade.';
  }
  if (mode === 'explicando') {
    return 'Modo explicando: responda com mais contexto, passos e observações práticas.';
  }
  if (mode === 'so-codigo') {
    return 'Modo so-codigo: quando o pedido envolver programação, entregue primeiro código e minimize explicações.';
  }
  return 'Modo dev: resposta técnica, prática e objetiva.';
}

function isSameLocalDay(value: string, today: Date = new Date()): boolean {
  const date = new Date(value);
  return (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  );
}

function parsePositiveNumber(raw: string): number | null {
  const normalized = raw.replace(',', '.');
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function buildFitnessSummary(store: AssistantStore): string {
  const todayCalories = (store.calories || []).filter((entry) => isSameLocalDay(entry.createdAt));
  const todayWater = (store.water || []).filter((entry) => isSameLocalDay(entry.createdAt));
  const latestWeight = (store.weight || [])[0];

  const totalCalories = todayCalories.reduce((sum, entry) => sum + entry.calories, 0);
  const totalWater = todayWater.reduce((sum, entry) => sum + entry.ml, 0);
  const lastMeals = todayCalories.slice(0, 5).map((entry) => `- ${entry.calories} kcal${entry.note ? ` (${entry.note})` : ''}`);
  const upcomingTirzepatida = (store.reminders || [])
    .filter((item) => !item.sent && item.text.toLowerCase().includes('tirzepatida'))
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())[0];

  return [
    'Resumo fitness de hoje:',
    `Calorias: ${totalCalories} kcal`,
    `Água: ${totalWater} ml`,
    `Peso atual: ${latestWeight ? `${latestWeight.kg} kg` : 'não registrado'}`,
    `Tirzepatida: ${upcomingTirzepatida ? formatDateTime(upcomingTirzepatida.dueAt) : 'sem lembrete ativo'}`,
    lastMeals.length ? '' : '',
    lastMeals.length ? 'Últimos registros de calorias:' : '',
    ...lastMeals,
  ].filter(Boolean).join('\n');
}

function parseFinanceInput(input: string): { amount: number; note: string } | null {
  const trimmed = input.trim();
  const [rawAmount, ...rest] = trimmed.split(/\s+/);
  const amount = parsePositiveNumber(rawAmount || '');
  const note = rest.join(' ').trim();
  if (!amount || !note) return null;
  return { amount, note };
}

function isSameLocalMonth(value: string, today: Date = new Date()): boolean {
  const date = new Date(value);
  return date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth();
}

function isWithinDays(value: string, days: number, today: Date = new Date()): boolean {
  const date = new Date(value);
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + days);
  return date.getTime() >= start.getTime() && date.getTime() < end.getTime();
}

function buildFinancialSummary(store: AssistantStore): string {
  const finances = store.finances || [];
  const monthEntries = finances.filter((entry) => isSameLocalMonth(entry.createdAt));
  const toPay = finances.filter((entry) => entry.kind === 'pagar' && !entry.paid);
  const toReceive = finances.filter((entry) => entry.kind === 'receber' && !entry.paid);
  const totalExpenses = monthEntries
    .filter((entry) => entry.kind === 'despesa' || entry.kind === 'pagar')
    .reduce((sum, entry) => sum + entry.amount, 0);
  const totalProfit = monthEntries
    .filter((entry) => entry.kind === 'lucro' || entry.kind === 'receber')
    .reduce((sum, entry) => sum + entry.amount, 0);
  const totalDebt = finances
    .filter((entry) => entry.kind === 'divida')
    .reduce((sum, entry) => sum + entry.amount, 0);

  return [
    'Resumo financeiro:',
    `A receber em aberto: R$ ${toReceive.reduce((sum, entry) => sum + entry.amount, 0).toFixed(2)}`,
    `A pagar em aberto: R$ ${toPay.reduce((sum, entry) => sum + entry.amount, 0).toFixed(2)}`,
    `Lucro/entrada do mês: R$ ${totalProfit.toFixed(2)}`,
    `Despesa/saída do mês: R$ ${totalExpenses.toFixed(2)}`,
    `Dívidas registradas: R$ ${totalDebt.toFixed(2)}`,
    `Saldo do mês: R$ ${(totalProfit - totalExpenses).toFixed(2)}`,
    '',
    toPay.length ? 'Próximos pagamentos:' : '',
    ...toPay.slice(0, 5).map((entry) => `- [${entry.id.slice(-4)}] R$ ${entry.amount.toFixed(2)} ${entry.note}`),
    toReceive.length ? 'Próximos recebimentos:' : '',
    ...toReceive.slice(0, 5).map((entry) => `- [${entry.id.slice(-4)}] R$ ${entry.amount.toFixed(2)} ${entry.note}`),
  ].filter(Boolean).join('\n');
}

function buildShoppingSummary(store: AssistantStore): string {
  const items = store.shopping || [];
  return items.length
    ? ['Lista de compras:', ...items.map((item, index) => `${index + 1}. [${item.id.slice(-4)}] ${item.text}${item.done ? ' (feito)' : ''}`)].join('\n')
    : 'Sua lista de compras está vazia.';
}

function buildNotesSummary(store: AssistantStore): string {
  const notes = store.notes || [];
  return notes.length
    ? ['Notas recentes:', ...notes.slice(0, 15).map((note, index) => `${index + 1}. [${note.id.slice(-4)}] ${note.text}`)].join('\n')
    : 'Você não tem notas salvas.';
}

function buildHabitSummary(store: AssistantStore): string {
  const today = new Date().toISOString().slice(0, 10);
  const habits = store.habits || [];
  return habits.length
    ? ['Hábitos:', ...habits.map((habit, index) => `${index + 1}. [${habit.id.slice(-4)}] ${habit.text}${habit.doneDates.includes(today) ? ' (feito hoje)' : ''}`)].join('\n')
    : 'Você não tem hábitos cadastrados.';
}

function buildVehicleSummary(store: AssistantStore): string {
  const entries = store.vehicle || [];
  const fuel = entries.filter((entry) => entry.kind === 'abastecimento').slice(0, 5);
  const services = entries.filter((entry) => entry.kind === 'manutencao').slice(0, 5);
  return [
    'Resumo do veículo:',
    fuel.length ? 'Abastecimentos recentes:' : 'Sem abastecimentos registrados.',
    ...fuel.map((entry) => `- R$ ${(entry.amount || 0).toFixed(2)} ${entry.text}`),
    services.length ? 'Manutenções recentes:' : 'Sem manutenções registradas.',
    ...services.map((entry) => `- ${entry.text}`),
  ].filter(Boolean).join('\n');
}

function buildAgendaSummary(store: AssistantStore): string {
  const entries = (store.appointments || [])
    .filter((entry) => !entry.done)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  return entries.length
    ? ['Agenda:', ...entries.slice(0, 10).map((entry) => `- [${entry.id.slice(-4)}] ${entry.text} - ${formatDateTime(entry.dueAt)}`)].join('\n')
    : 'Sua agenda está vazia.';
}

function buildFollowUpSummary(store: AssistantStore): string {
  const entries = (store.followUps || [])
    .filter((entry) => !entry.done)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  return entries.length
    ? ['Follow-ups pendentes:', ...entries.slice(0, 10).map((entry) => `- [${entry.id.slice(-4)}] ${entry.text} - ${formatDateTime(entry.dueAt)}`)].join('\n')
    : 'Você não tem follow-ups pendentes.';
}

function buildSchedulerSummary(store: AssistantStore): string {
  const jobs = (store.scheduler || []).filter((job) => job.enabled);
  return jobs.length
    ? ['Scheduler ativo:', ...jobs.map((job) => `- [${job.id.slice(-4)}] ${job.jobType} às ${String(job.hour).padStart(2, '0')}:${String(job.minute).padStart(2, '0')}${job.text ? ` | ${job.text}` : ''}`)].join('\n')
    : 'Nenhum agendamento automático ativo.';
}

function buildPrioritySummary(store: AssistantStore): string {
  const ranked = [
    ...store.tasks.filter((item) => !item.done).map((item) => ({
      type: 'tarefa',
      id: item.id,
      text: item.text,
      dueAt: item.dueAt,
      score: scoreUrgency(item),
    })),
    ...(store.reminders || []).filter((item) => !item.sent).map((item) => ({
      type: 'lembrete',
      id: item.id,
      text: item.text,
      dueAt: item.dueAt,
      score: scoreUrgency(item),
    })),
    ...(store.appointments || []).filter((item) => !item.done).map((item) => ({
      type: 'agenda',
      id: item.id,
      text: item.text,
      dueAt: item.dueAt,
      score: scoreUrgency(item),
    })),
    ...(store.followUps || []).filter((item) => !item.done).map((item) => ({
      type: 'followup',
      id: item.id,
      text: item.text,
      dueAt: item.dueAt,
      score: scoreUrgency(item),
    })),
  ].sort((a, b) => b.score - a.score || new Date(a.dueAt || 0).getTime() - new Date(b.dueAt || 0).getTime());

  return ranked.length
    ? [
        'Prioridades por urgência:',
        ...ranked.slice(0, 12).map((item, index) => `${index + 1}. ${item.type.toUpperCase()} [${item.id.slice(-4)}] ${item.text} | urgência ${getUrgencyLabel(item.score)}${item.dueAt ? ` | ${formatShortDateTime(item.dueAt)}` : ''}`),
      ].join('\n')
    : 'Sem prioridades abertas no momento.';
}

function buildTodaySummary(store: AssistantStore): string {
  const todayTasks = store.tasks.filter((task) => !task.done);
  const todayAppointments = (store.appointments || []).filter((item) => !item.done && isSameLocalDay(item.dueAt));
  const todayFollowUps = (store.followUps || []).filter((item) => !item.done && isSameLocalDay(item.dueAt));
  const todayPay = (store.finances || []).filter((entry) => entry.kind === 'pagar' && !entry.paid);
  const todayReceive = (store.finances || []).filter((entry) => entry.kind === 'receber' && !entry.paid);
  return [
    'Resumo de hoje:',
    `Tarefas pendentes: ${todayTasks.length}`,
    `Compromissos de hoje: ${todayAppointments.length}`,
    `Follow-ups de hoje: ${todayFollowUps.length}`,
    `Pagamentos em aberto: ${todayPay.length}`,
    `Recebimentos em aberto: ${todayReceive.length}`,
    '',
    ...todayAppointments.slice(0, 5).map((item) => `Agenda: ${item.text} - ${formatDateTime(item.dueAt)}`),
    ...todayFollowUps.slice(0, 5).map((item) => `Follow-up: ${item.text} - ${formatDateTime(item.dueAt)}`),
    '',
    buildPrioritySummary(store),
  ].filter(Boolean).join('\n');
}

function buildPersonalizedMorningSummary(remoteJid: string, store: AssistantStore): string {
  const memory = loadLongTermMemory(remoteJid);
  const base = buildTodaySummary(store);
  const effectiveState = buildEffectiveCurrentState(remoteJid, store);
  return [
    'Bom dia. Briefing do Chico:',
    memory.focus ? `Foco atual: ${memory.focus}` : '',
    memory.objective ? `Objetivo principal: ${memory.objective}` : '',
    `Estado atual: ${effectiveState}`,
    '',
    base,
    '',
    suggestNextAction(store),
  ].filter(Boolean).join('\n');
}

function buildPersonalizedNightSummary(remoteJid: string, store: AssistantStore): string {
  const memory = loadLongTermMemory(remoteJid);
  const closure = buildClosureSummary(store);
  const nextAction = getTopPriorityLine(store);
  const effectiveState = buildEffectiveCurrentState(remoteJid, store);
  return [
    'Fechamento noturno do Chico:',
    memory.focus ? `Foco de longo prazo: ${memory.focus}` : '',
    memory.objective ? `Objetivo principal: ${memory.objective}` : '',
    `Estado atual registrado: ${effectiveState}`,
    '',
    closure,
    '',
    `Próximo foco sugerido: ${nextAction.replace(/^\d+\.\s*/, '')}`,
  ].filter(Boolean).join('\n');
}

function buildIntegrationStatusSummary() {
  return [
    { name: 'terminal', status: 'ativo', detail: `comandos: ${ALLOWED_TERMINAL_COMMANDS.join(', ')}` },
    { name: 'ssh', status: 'ativo', detail: `comandos: ${ALLOWED_SSH_REMOTE_COMMANDS.join(', ')}` },
    { name: 'navegador', status: 'ativo', detail: 'abrir, ler, click, executar e screenshot' },
    { name: 'banco', status: 'ativo', detail: 'SQLite local read-only por comando db' },
    { name: 'n8n', status: N8N_WEBHOOK_URL || N8N_ORDER_WEBHOOK_URL ? 'configurado' : 'parcial', detail: N8N_WEBHOOK_URL || N8N_ORDER_WEBHOOK_URL ? 'webhooks prontos' : 'faltam webhooks no .env' },
    { name: 'crewai', status: CREWAI_WEBHOOK_URL ? 'configurado' : 'fallback', detail: CREWAI_WEBHOOK_URL ? 'especialistas externos por webhook' : 'usa equipe simulada via provedor atual' },
    { name: 'openclaw', status: OPENCLAW_WEBHOOK_URL ? 'configurado' : 'fallback', detail: OPENCLAW_WEBHOOK_URL ? 'camada pessoal externa por webhook' : 'usa contexto pessoal local com LLM atual' },
    { name: 'openhands', status: OPENHANDS_WEBHOOK_URL ? 'configurado' : 'fallback', detail: OPENHANDS_WEBHOOK_URL ? 'engine dev externa por webhook' : 'usa execução dev assistida pelo provedor atual' },
    { name: 'whatsapp', status: sock ? 'ativo' : 'indisponível', detail: 'envio no chat atual, via webhook e por comando admin' },
    { name: 'imagem', status: openaiClient ? 'ativo' : 'indisponível', detail: openaiClient ? `modelo ${OPENAI_IMAGE_MODEL}` : 'configure OPENAI_API_KEY/CHATGPT_API_KEY' },
    { name: 'clima', status: WEATHERAPI_KEY || WEATHER_WEBHOOK_URL ? 'configurado' : 'parcial', detail: WEATHERAPI_KEY ? 'WeatherAPI ativa com fallback local/n8n' : WEATHER_WEBHOOK_URL ? 'webhook n8n pronto' : 'configure WEATHERAPI_KEY ou WEATHER_WEBHOOK_URL' },
    { name: 'internet', status: INTERNET_SEARCH_WEBHOOK_URL ? 'configurado' : 'parcial', detail: INTERNET_SEARCH_WEBHOOK_URL ? 'busca externa pronta' : 'configure INTERNET_SEARCH_WEBHOOK_URL' },
    { name: 'arquivos', status: 'ativo', detail: toolWorkspaceRoot },
    { name: 'painel admin', status: 'ativo', detail: `http://127.0.0.1:${DASHBOARD_PORT}` },
  ];
}

function buildCapabilityMatrix() {
  return {
    autonomous: [
      {
        name: 'Memória persistente',
        detail: 'perfil, projeto, longo prazo, estado e logs locais',
      },
      {
        name: 'Tool registry e router',
        detail: 'tools formais, roteamento LangGraph e execução local',
      },
      {
        name: 'Arquivos e busca no projeto',
        detail: 'ler, escrever, patch, repo listar e repo buscar',
      },
      {
        name: 'Painel e navegador local',
        detail: 'ler painel, abrir páginas, clicar e capturar screenshot',
      },
      {
        name: 'Centro de comando único',
        detail: 'webhook estável, fila operacional, idempotência, retries e auditoria local',
      },
      {
        name: 'Git local',
        detail: 'status, diff, log e operações governadas',
      },
      {
        name: 'Scaffold de apps',
        detail: 'gera app completo, api base, admin base e flow n8n base',
      },
    ],
    approval: [
      {
        name: 'Deploy real',
        detail: 'publicação via real publicar e target de deploy',
      },
      {
        name: 'SSH e VPS',
        detail: 'status, logs, restart, leitura e escrita remota governada',
      },
      {
        name: 'WhatsApp real',
        detail: 'envio para outros números e ações externas',
      },
      {
        name: 'Banco e webhooks externos',
        detail: 'db write real, n8n admin e integrações sensíveis',
      },
      {
        name: 'Execução dev pesada',
        detail: 'ações OpenHands-style e git sensível',
      },
    ],
    integration: [
      {
        name: 'Clima e internet em tempo real',
        detail: 'dependem de provedores externos estáveis ou fallback local',
      },
      {
        name: 'n8n avançado',
        detail: 'o comando central já entrega payload único, mas a execução downstream ainda depende dos webhooks externos configurados',
      },
      {
        name: 'CRM, ads e email externos',
        detail: 'dependem de webhook, SMTP ou credenciais configuradas',
      },
      {
        name: 'Ação crítica no mundo real',
        detail: 'continua dependente de policy, confirmação, integração confiável e playbooks reais por ambiente',
      },
    ],
  };
}

function buildWeekSummary(store: AssistantStore): string {
  const appointments = (store.appointments || []).filter((item) => !item.done && isWithinDays(item.dueAt, 7));
  const reminders = store.reminders.filter((item) => !item.sent && isWithinDays(item.dueAt, 7));
  return [
    'Resumo da semana:',
    `Compromissos: ${appointments.length}`,
    `Lembretes: ${reminders.length}`,
    ...appointments.slice(0, 7).map((item) => `Agenda: ${item.text} - ${formatDateTime(item.dueAt)}`),
    ...reminders.slice(0, 7).map((item) => `Lembrete: ${item.text} - ${formatDateTime(item.dueAt)}`),
  ].filter(Boolean).join('\n');
}

function buildMonthSummary(store: AssistantStore): string {
  const monthlyFinances = buildFinancialSummary(store);
  const habits = (store.habits || []).map((habit) => `${habit.text}: ${habit.doneDates.filter((date) => isSameLocalMonth(date)).length}x`);
  return [
    'Resumo do mês:',
    monthlyFinances,
    habits.length ? '' : '',
    habits.length ? 'Hábitos no mês:' : '',
    ...habits.slice(0, 10),
  ].filter(Boolean).join('\n');
}

function buildPendingSummary(store: AssistantStore): string {
  const pendingTasks = store.tasks.filter((item) => !item.done).length;
  const pendingShopping = (store.shopping || []).filter((item) => !item.done).length;
  const pendingFinance = (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber')).length;
  const pendingAgenda = (store.appointments || []).filter((item) => !item.done).length;
  const pendingFollowUps = (store.followUps || []).filter((item) => !item.done).length;
  return [
    'Pendências:',
    `Tarefas: ${pendingTasks}`,
    `Compras: ${pendingShopping}`,
    `Financeiro: ${pendingFinance}`,
    `Agenda: ${pendingAgenda}`,
    `Follow-ups: ${pendingFollowUps}`,
  ].join('\n');
}

function findOverduePendingItems(store: AssistantStore) {
  const now = Date.now();
  return [
    ...store.tasks.filter((item) => !item.done && item.dueAt && new Date(item.dueAt).getTime() <= now).map((item) => ({ type: 'tarefa', text: item.text, dueAt: item.dueAt! })),
    ...store.reminders.filter((item) => !item.sent && new Date(item.dueAt).getTime() <= now).map((item) => ({ type: 'lembrete', text: item.text, dueAt: item.dueAt })),
    ...(store.appointments || []).filter((item) => !item.done && new Date(item.dueAt).getTime() <= now).map((item) => ({ type: 'agenda', text: item.text, dueAt: item.dueAt })),
    ...(store.followUps || []).filter((item) => !item.done && new Date(item.dueAt).getTime() <= now).map((item) => ({ type: 'followup', text: item.text, dueAt: item.dueAt })),
  ];
}

function buildMorningBriefingPayload(store: AssistantStore) {
  const pendingTasks = store.tasks.filter((item) => !item.done);
  const todayAppointments = (store.appointments || []).filter((item) => !item.done && isSameLocalDay(item.dueAt));
  const todayFollowUps = (store.followUps || []).filter((item) => !item.done && isSameLocalDay(item.dueAt));
  const pendingReminders = store.reminders.filter((item) => !item.sent);
  const financesOpen = (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber'));

  return {
    pendingTasks: pendingTasks.length,
    todayAppointments: todayAppointments.length,
    todayFollowUps: todayFollowUps.length,
    pendingReminders: pendingReminders.length,
    financesOpen: financesOpen.length,
    topTasks: pendingTasks.slice(0, 5).map((item) => ({ id: item.id, text: item.text })),
    topAppointments: todayAppointments.slice(0, 5).map((item) => ({ id: item.id, text: item.text, dueAt: item.dueAt })),
    topFollowUps: todayFollowUps.slice(0, 5).map((item) => ({ id: item.id, text: item.text, dueAt: item.dueAt })),
    topReminders: pendingReminders.slice(0, 5).map((item) => ({ id: item.id, text: item.text, dueAt: item.dueAt })),
  };
}

function buildNightBriefingPayload(store: AssistantStore) {
  const completedTasks = store.tasks.filter((item) => item.done && isSameLocalDay(item.doneAt || ''));
  const pendingTasks = store.tasks.filter((item) => !item.done);
  const completedShopping = (store.shopping || []).filter((item) => item.done && isSameLocalDay(item.doneAt || ''));
  const openFinances = (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber'));
  const habitsToday = (store.habits || []).filter((item) => item.doneDates.includes(new Date().toISOString().slice(0, 10)));
  const openFollowUps = (store.followUps || []).filter((item) => !item.done);

  return {
    completedTasks: completedTasks.length,
    pendingTasks: pendingTasks.length,
    completedShopping: completedShopping.length,
    openFinances: openFinances.length,
    habitsToday: habitsToday.length,
    openFollowUps: openFollowUps.length,
    topCompletedTasks: completedTasks.slice(0, 5).map((item) => ({ id: item.id, text: item.text })),
    topPendingTasks: pendingTasks.slice(0, 5).map((item) => ({ id: item.id, text: item.text })),
    topOpenFinances: openFinances.slice(0, 5).map((item) => ({ id: item.id, kind: item.kind, amount: item.amount, note: item.note })),
    topOpenFollowUps: openFollowUps.slice(0, 5).map((item) => ({ id: item.id, text: item.text, dueAt: item.dueAt })),
  };
}

function buildClosureSummary(store: AssistantStore): string {
  const financial = buildFinancialSummary(store);
  const fitness = buildFitnessSummary(store);
  return [
    'Fechamento:',
    financial,
    '',
    fitness,
  ].join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDashboardPayload() {
  const engines = listEngineAvailability();
  const sequences = listSequenceHistorySummary();
  const users = listAssistantStoreKeys().map((remoteJid) => {
      const store = loadAssistantStore(remoteJid);
      const memory = loadLongTermMemory(remoteJid);
      const derivedState = buildModeAwareDerivedState(remoteJid, store);
      const pendingStateSuggestion = findPendingStateSuggestion(remoteJid);
      return {
        remoteJid,
        mode: getAssistantMode(remoteJid),
        projectContext: summarizeProjectContext(remoteJid),
        tasks: store.tasks.filter((item) => !item.done).length,
        reminders: store.reminders.filter((item) => !item.sent).length,
        appointments: (store.appointments || []).filter((item) => !item.done).length,
        followUps: (store.followUps || []).filter((item) => !item.done).length,
        financesOpen: (store.finances || []).filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber')).length,
        shopping: (store.shopping || []).filter((item) => !item.done).length,
        nextAction: getTopPriorityLine(store),
        proactiveBrief: buildProactiveDailyBrief(store),
        focus: memory.focus || '',
        objective: memory.objective || '',
        currentState: memory.currentState || '',
        derivedState,
        effectiveState: buildEffectiveCurrentState(remoteJid, store),
        stateSuggestion: pendingStateSuggestion?.suggested_state || '',
      };
  });

  return {
    config: buildRuntimeConfig(),
    dashboardSecurity: buildDashboardSecuritySummary(),
    dashboardAudit: listDashboardAuditSummary(),
    commandCenter: buildCommandCenterSummary(),
    toolRegistry: buildToolRegistryStats(),
    toolRunner: buildToolRunnerStats(),
    toolsCatalog: buildToolCatalogSummary(),
    capabilityMatrix: buildCapabilityMatrix(),
    langGraphTraces: getRecentLangGraphTraces(),
    integrations: buildIntegrationStatusSummary(),
    operations: buildOperationalHealthSummary(),
    connection: {
      state: botConnectionState,
      hasQr: fs.existsSync(qrSvgFile),
      lastQrGeneratedAt,
    },
    profiles: listUserProfileSummary(),
    projects: listProjectMemorySummary(),
    interactions: listInteractionLogSummary(),
    executions: listExecutionLogSummary(),
    alerts: listSystemAlertSummary(),
    sequences,
    stateSuggestions: listStateSuggestionSummary(),
    toolScopes: getToolScopeSummary(),
    pendingActions: listPendingActionsSummary(),
    policyAudit: listPolicyAuditSummary(),
    engines,
    users,
    totals: {
      users: users.length,
      tasks: users.reduce((sum, item) => sum + item.tasks, 0),
      reminders: users.reduce((sum, item) => sum + item.reminders, 0),
      appointments: users.reduce((sum, item) => sum + item.appointments, 0),
      followUps: users.reduce((sum, item) => sum + item.followUps, 0),
      financesOpen: users.reduce((sum, item) => sum + item.financesOpen, 0),
      shopping: users.reduce((sum, item) => sum + item.shopping, 0),
    },
    generatedAt: new Date().toISOString(),
  };
}

async function executeOperationalCommand(id: string): Promise<{ ok: boolean; message: string }> {
  const queueItem = sqlite.prepare(`
    SELECT id, command_key, command_scope, target_ref, payload, idempotency_key, status, attempts, max_attempts, last_error, created_at, updated_at
    FROM operational_queue
    WHERE id = ?
  `).get(id) as OperationalCommandRecord | undefined;

  if (!queueItem) {
    return { ok: false, message: 'comando operacional não encontrado' };
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(queueItem.payload || '{}');
  } catch {
    return { ok: false, message: 'payload inválido na fila operacional' };
  }

  sqlite.prepare(`
    UPDATE operational_queue
    SET status = 'running', attempts = attempts + 1, updated_at = ?, last_error = ''
    WHERE id = ?
  `).run(new Date().toISOString(), id);

  try {
    if (queueItem.command_scope === 'whatsapp') {
      if (!sock) throw new Error('socket do WhatsApp indisponível');
      const remoteJid = String(payload.remoteJid || queueItem.target_ref || '').trim();
      const value = String(payload.value || payload.message || '').trim();
      if (!remoteJid || !value) throw new Error('remoteJid/value obrigatórios para escopo whatsapp');
      await sock.sendMessage(remoteJid, { text: value });
      sqlite.prepare(`
        UPDATE operational_queue
        SET status = 'completed', updated_at = ?, last_error = ''
        WHERE id = ?
      `).run(new Date().toISOString(), id);
      return { ok: true, message: 'Comando operacional concluído no WhatsApp.' };
    }

    const downstreamUrl =
      queueItem.command_scope === 'release'
        ? (PUBLISH_APP_WEBHOOK_URL || N8N_ADMIN_WEBHOOK_URL || N8N_WEBHOOK_URL)
        : (N8N_ADMIN_WEBHOOK_URL || N8N_WEBHOOK_URL || N8N_ALERT_WEBHOOK_URL);

    if (!downstreamUrl) {
      throw new Error('nenhum webhook downstream configurado para o comando operacional');
    }

    const response = await fetch(downstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'chico-command-center',
        queueId: queueItem.id,
        command: queueItem.command_key,
        scope: queueItem.command_scope,
        target: queueItem.target_ref,
        idempotencyKey: queueItem.idempotency_key,
        payload,
        emittedAt: new Date().toISOString(),
      }),
    });
    const responseText = redactSecrets((await response.text()).slice(0, 3000) || '[sem corpo]');
    if (!response.ok) {
      throw new Error(`downstream respondeu ${response.status}: ${responseText}`);
    }

    sqlite.prepare(`
      UPDATE operational_queue
      SET status = 'completed', updated_at = ?, last_error = ''
      WHERE id = ?
    `).run(new Date().toISOString(), id);
    logExecution({
      remoteJid: String(payload.remoteJid || 'command-center'),
      toolKind: 'webhook',
      commandName: `command-center:${queueItem.command_key}`,
      status: 'ok',
      inputSummary: `${queueItem.command_scope}:${queueItem.target_ref || '-'}`,
      outputSummary: responseText,
    });
    return { ok: true, message: `Comando operacional concluído: ${queueItem.command_key}` };
  } catch (error: any) {
    const message = redactSecrets(error?.message || String(error || 'falha desconhecida'));
    const row = sqlite.prepare(`
      SELECT attempts, max_attempts
      FROM operational_queue
      WHERE id = ?
    `).get(id) as { attempts: number; max_attempts: number };
    const nextStatus = row.attempts < row.max_attempts ? 'retryable' : 'failed';
    sqlite.prepare(`
      UPDATE operational_queue
      SET status = ?, updated_at = ?, last_error = ?
      WHERE id = ?
    `).run(nextStatus, new Date().toISOString(), message, id);
    return { ok: false, message: `Falha no comando operacional: ${message}` };
  }
}

function renderDashboardHtml(actor: DashboardActor): string {
  const payload = buildDashboardPayload();
  const actorRole = actor.role === 'anonymous' ? 'viewer' : actor.role;
  const canUseAdminControls = actorRole === 'admin';
  const canUseOperatorControls = actorRole === 'admin' || actorRole === 'operator';
  const cards = [
    ['Usuários', String(payload.totals.users)],
    ['Tarefas', String(payload.totals.tasks)],
    ['Lembretes', String(payload.totals.reminders)],
    ['Agenda', String(payload.totals.appointments)],
    ['Follow-ups', String(payload.totals.followUps)],
    ['Financeiro', String(payload.totals.financesOpen)],
    ['Compras', String(payload.totals.shopping)],
  ];

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Chico Dashboard</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:24px}
    .wrap{max-width:1100px;margin:0 auto}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:16px}
    .card,.panel{background:#111827;border:1px solid #1f2937;border-radius:18px;padding:18px}
    h1,h2{margin:0 0 12px}
    .num{font-size:30px;font-weight:800}
    table{width:100%;border-collapse:collapse}
    td,th{padding:12px;border-bottom:1px solid #1f2937;text-align:left}
    .muted{color:#94a3b8}
    .actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:12px}
    button{background:#e2e8f0;color:#0f172a;border:0;border-radius:999px;padding:10px 14px;font-weight:700;cursor:pointer}
    button.alt{background:#1f2937;color:#e2e8f0;border:1px solid #334155}
    button:disabled{opacity:.45;cursor:not-allowed}
    .status-line{display:flex;flex-wrap:wrap;gap:18px;margin:10px 0 0}
    .pill{display:inline-flex;align-items:center;border:1px solid #334155;border-radius:999px;padding:6px 10px;color:#cbd5e1}
    .ok{color:#86efac}
    .warn{color:#fca5a5}
    #panel-feedback{margin-top:12px}
    .qr-box{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start}
    .qr-box img{background:#fff;border-radius:16px;padding:12px;width:min(320px,100%);height:auto}
    .qr-meta{display:grid;gap:8px;min-width:min(340px,100%)}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Chico Dashboard</h1>
    <p class="muted">Atualizado em ${escapeHtml(formatDateTime(payload.generatedAt))}</p>
    <p class="muted">Sessão: <strong>${escapeHtml(actorRole)}</strong> | token: <strong>${escapeHtml(actor.tokenLabel)}</strong></p>
    <div class="grid">
      ${cards.map(([label, value]) => `<div class="card"><div class="muted">${escapeHtml(label)}</div><div class="num">${escapeHtml(value)}</div></div>`).join('')}
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Controles</h2>
      <div class="status-line">
        <span class="pill">Provider ativo: <strong style="margin-left:6px">${escapeHtml(payload.config.aiProviderLabel)}</strong></span>
        <span class="pill">Modo gratuito: <strong style="margin-left:6px" class="${payload.config.freeMode?.enabled ? 'ok' : 'warn'}">${payload.config.freeMode?.enabled ? 'ativo' : 'desligado'}</strong></span>
        <span class="pill">Outros contatos: <strong style="margin-left:6px" class="${payload.config.allowExternalContacts ? 'ok' : 'warn'}">${payload.config.allowExternalContacts ? 'liberado' : 'bloqueado'}</strong></span>
        <span class="pill">Autonomia: <strong style="margin-left:6px">${escapeHtml(getAutonomyLabelText())}</strong></span>
        <span class="pill">Conexão: <strong style="margin-left:6px">${escapeHtml(payload.connection.state)}</strong></span>
      </div>
      <div class="actions">
        ${canUseAdminControls ? `<button id="use-chatgpt" ${payload.config.providers.chatgpt.enabled ? '' : 'disabled'}>Usar ChatGPT</button>` : ''}
        ${canUseAdminControls ? `<button id="use-gemini" ${payload.config.providers.gemini.enabled ? '' : 'disabled'}>Usar Gemini</button>` : ''}
        ${canUseAdminControls ? `<button id="toggle-free-mode" class="alt">${payload.config.freeMode?.enabled ? 'Desativar modo gratuito' : 'Ativar modo gratuito'}</button>` : ''}
        ${canUseAdminControls ? `<button id="toggle-external" class="alt">${payload.config.allowExternalContacts ? 'Bloquear outras pessoas' : 'Liberar outras pessoas'}</button>` : ''}
        ${canUseAdminControls ? '<button id="set-autonomy-observer" class="alt">Observador</button>' : ''}
        ${canUseAdminControls ? '<button id="set-autonomy-assisted" class="alt">Assistido</button>' : ''}
        ${canUseAdminControls ? '<button id="set-autonomy-semi" class="alt">Semi-autônomo</button>' : ''}
        ${canUseAdminControls ? '<button id="set-autonomy-auto" class="alt">Autônomo</button>' : ''}
        <button id="refresh-panel" class="alt">Atualizar painel</button>
      </div>
      ${canUseAdminControls ? '' : '<p class="muted">Este perfil tem acesso somente aos controles operacionais permitidos pela policy.</p>'}
      <p id="panel-feedback" class="muted">
        ChatGPT: ${payload.config.providers.chatgpt.enabled ? `ativo (${escapeHtml(payload.config.providers.chatgpt.model)})` : 'desabilitado'} |
        Gemini: ${payload.config.providers.gemini.enabled ? `ativo (${escapeHtml(payload.config.providers.gemini.model)})` : 'desabilitado'} |
        OpenRouter: ${payload.config.providers.openrouter.enabled ? `ativo (${escapeHtml(payload.config.providers.openrouter.model || 'configurado')})` : 'desabilitado'} |
        Ollama: ${payload.config.providers.ollama.enabled ? `ativo (${escapeHtml(payload.config.providers.ollama.model)})` : 'desabilitado'} |
        Fallback: ${payload.config.freeMode?.enabled ? escapeHtml((payload.config.freeMode.order || []).join(' -> ')) : 'desligado'}
      </p>
      <p class="muted">
        Tools: arquivos em <strong>${escapeHtml(payload.toolScopes.fileRoot)}</strong> |
        terminal: <strong>${escapeHtml(payload.toolScopes.terminalCommands.join(', '))}</strong> |
        SSH: <strong>${escapeHtml(payload.toolScopes.sshCommands.join(', '))}</strong> |
        DB: <strong>${escapeHtml(payload.toolScopes.dbPolicy)}</strong> |
        HTTP: <strong>${escapeHtml(payload.toolScopes.httpPolicy)}</strong> |
        browser: <strong>${escapeHtml(payload.toolScopes.browserPolicy)}</strong>
      </p>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Integrações</h2>
      <table>
        <thead><tr><th>Recurso</th><th>Status</th><th>Detalhe</th></tr></thead>
        <tbody>
          ${payload.integrations.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.status)}</td><td>${escapeHtml(item.detail)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Centro de Comando</h2>
      <p class="muted">
        Webhook estável: <strong>${escapeHtml(payload.commandCenter.stableWebhook)}</strong> |
        fila ativa: <strong>${escapeHtml(String(payload.commandCenter.queueDepth))}</strong> |
        concluídos: <strong>${escapeHtml(String(payload.commandCenter.completed))}</strong> |
        falhas: <strong>${escapeHtml(String(payload.commandCenter.failed))}</strong>
      </p>
      <table>
        <thead><tr><th>Comando</th><th>Escopo</th><th>Status</th><th>Tentativas</th><th>Atualizado</th><th>Ação</th></tr></thead>
        <tbody>
          ${payload.commandCenter.queue.length
            ? payload.commandCenter.queue.map((item) => `<tr><td>${escapeHtml(item.command_key)}${item.target_ref ? `<div class="muted">${escapeHtml(item.target_ref)}</div>` : ''}</td><td>${escapeHtml(item.command_scope)}</td><td>${escapeHtml(item.status)}${item.last_error ? `<div class="muted">${escapeHtml(item.last_error.slice(0, 180))}</div>` : ''}</td><td>${escapeHtml(`${item.attempts}/${item.max_attempts}`)}</td><td>${escapeHtml(formatDateTime(item.updated_at))}</td><td><div class="actions" style="margin-top:0"><button class="alt queue-view" data-payload="${escapeHtml(item.payload_preview)}">Ver</button>${canUseOperatorControls ? `<button class="alt queue-retry" data-id="${escapeHtml(item.id)}">Retry</button><button class="alt queue-cancel" data-id="${escapeHtml(item.id)}">Cancelar</button>` : ''}</div></td></tr>`).join('')
            : '<tr><td colspan="6" class="muted">Sem comandos registrados na fila operacional.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Segurança do Painel</h2>
      <p class="muted">
        Proteção ativa: <strong>${payload.dashboardSecurity.enabled ? 'sim' : 'não'}</strong> |
        perfis configurados: <strong>${escapeHtml(payload.dashboardSecurity.configuredRoles.join(', ') || 'nenhum')}</strong> |
        token legado: <strong>${payload.dashboardSecurity.usesLegacyAdminToken ? 'sim' : 'não'}</strong>
      </p>
      <table>
        <thead><tr><th>Perfil</th><th>Ações permitidas</th></tr></thead>
        <tbody>
          <tr><td>viewer</td><td>${escapeHtml(payload.dashboardSecurity.actionPolicy.viewer.join(', ') || 'somente leitura')}</td></tr>
          <tr><td>operator</td><td>${escapeHtml(payload.dashboardSecurity.actionPolicy.operator.join(', ') || 'nenhuma')}</td></tr>
          <tr><td>admin</td><td>${escapeHtml(payload.dashboardSecurity.actionPolicy.admin.join(', ') || 'nenhuma')}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Capacidades do Chico</h2>
      <table>
        <thead><tr><th>Status</th><th>Capacidade</th><th>Detalhe</th></tr></thead>
        <tbody>
          ${payload.capabilityMatrix.autonomous.map((item) => `<tr><td>sozinho</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.detail)}</td></tr>`).join('')}
          ${payload.capabilityMatrix.approval.map((item) => `<tr><td>com aprovação</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.detail)}</td></tr>`).join('')}
          ${payload.capabilityMatrix.integration.map((item) => `<tr><td>depende de integração</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.detail)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Centro Operacional</h2>
      <table>
        <tbody>
          <tr><th>Conexão WhatsApp</th><td>${escapeHtml(payload.operations.connectionState)}</td></tr>
          <tr><th>Usuários ativos</th><td>${payload.operations.users}</td></tr>
          <tr><th>Banco local</th><td>${escapeHtml(payload.operations.dbStatus)}</td></tr>
          <tr><th>Auth WhatsApp</th><td>${escapeHtml(payload.operations.authStatus)}</td></tr>
          <tr><th>Tmp</th><td>${escapeHtml(payload.operations.tmpStatus)}</td></tr>
          <tr><th>Pendências</th><td>${payload.operations.pendingActions}</td></tr>
          <tr><th>Alertas</th><td>${payload.operations.alertsLogged}</td></tr>
          <tr><th>Execuções</th><td>${payload.operations.executionsLogged}</td></tr>
          <tr><th>Interações</th><td>${payload.operations.interactionsLogged}</td></tr>
          <tr><th>n8n</th><td>${payload.operations.n8n.configured ? 'configurado' : 'parcial'} | flow ${payload.operations.n8n.flowWebhook ? 'on' : 'off'} | order ${payload.operations.n8n.orderWebhook ? 'on' : 'off'} | alert ${payload.operations.n8n.alertWebhook ? 'on' : 'off'}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>WhatsApp QR</h2>
      <div class="qr-box">
        <div id="qr-slot">
          ${payload.connection.hasQr
            ? '<img id="qr-image" alt="QR do WhatsApp" />'
            : '<p class="muted">QR indisponível no momento. Se a sessão cair ou pedir novo vínculo, ele aparece aqui.</p>'}
        </div>
        <div class="qr-meta">
          <p class="muted">Estado atual: <strong>${escapeHtml(payload.connection.state)}</strong></p>
          <p class="muted">QR disponível: <strong>${payload.connection.hasQr ? 'sim' : 'não'}</strong></p>
          <p class="muted">Último QR gerado: <strong>${payload.connection.lastQrGeneratedAt ? escapeHtml(formatDateTime(payload.connection.lastQrGeneratedAt)) : 'ainda não gerado'}</strong></p>
          <div class="actions">
            <button id="reload-qr" class="alt">Atualizar QR</button>
            ${canUseAdminControls ? '<button id="disconnect-whatsapp" class="alt">Desconectar</button>' : ''}
            ${canUseAdminControls ? '<button id="restart-whatsapp" class="alt">Reiniciar</button>' : ''}
            ${canUseAdminControls ? '<button id="reset-session" class="alt">Remover sessão</button>' : ''}
          </div>
          <p class="muted">Use esse QR quando o Chico pedir novo vínculo no WhatsApp.</p>
        </div>
      </div>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Chico OS</h2>
      <table>
        <thead><tr><th>Engine</th><th>Status</th><th>Ativo</th><th>Descrição</th></tr></thead>
        <tbody>
          ${payload.engines.map((engine) => `<tr><td>${escapeHtml(engine.kind)}</td><td>${escapeHtml(engine.status)}</td><td>${engine.enabled ? 'sim' : 'não'}</td><td>${escapeHtml(engine.description)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Tool Registry</h2>
      <p class="muted">
        Total: <strong>${payload.toolRegistry.total}</strong> |
        Ligadas: <strong>${payload.toolRegistry.wired}</strong> |
        Permissões: <strong>${escapeHtml(Object.entries(payload.toolRegistry.byPermission).map(([key, value]) => `${key}:${value}`).join(', '))}</strong> |
        Escopos: <strong>${escapeHtml(Object.entries(payload.toolRegistry.byScope).map(([key, value]) => `${key}:${value}`).join(', '))}</strong>
      </p>
      <p class="muted">
        Tool runner:
        total <strong>${payload.toolRunner.totalRuns}</strong> |
        status <strong>${escapeHtml(Object.entries(payload.toolRunner.byStatus).map(([key, value]) => `${key}:${value}`).join(', ') || 'sem runs')}</strong> |
        último <strong>${escapeHtml(payload.toolRunner.lastRun ? `${payload.toolRunner.lastRun.toolName} ${payload.toolRunner.lastRun.status} ${payload.toolRunner.lastRun.durationMs}ms` : 'nenhum')}</strong>
      </p>
      <table>
        <thead><tr><th>Tool</th><th>Ligada</th><th>Permissão</th><th>Escopo</th><th>Inputs</th><th>Descrição</th></tr></thead>
        <tbody>
          ${payload.toolsCatalog.map((tool) => `<tr><td>${escapeHtml(tool.name)}</td><td>${tool.wired ? 'sim' : 'não'}</td><td>${escapeHtml(tool.permission)}</td><td>${escapeHtml(tool.scope)}</td><td>${escapeHtml(tool.inputs.join(', ') || '-')}</td><td>${escapeHtml(tool.description)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>LangGraph Trace</h2>
      <table>
        <thead><tr><th>JID</th><th>Intent</th><th>Modo</th><th>Target</th><th>Trace</th><th>Entrada</th></tr></thead>
        <tbody>
          ${payload.langGraphTraces.length
            ? payload.langGraphTraces.map((item) => `<tr><td>${escapeHtml(item.remoteJid)}</td><td>${escapeHtml(item.intent)}</td><td>${escapeHtml(item.mode)}</td><td>${escapeHtml(item.targetEngine)}</td><td>${escapeHtml(item.nodeTrace.join(' -> '))}</td><td>${escapeHtml(item.inputText.slice(0, 180))}</td></tr>`).join('')
            : '<tr><td colspan="6" class="muted">Sem traces recentes do LangGraph.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Usuários</h2>
      <table>
        <thead><tr><th>JID</th><th>Tarefas</th><th>Lembretes</th><th>Agenda</th><th>Follow-ups</th><th>Financeiro</th><th>Compras</th><th>Próxima ação</th></tr></thead>
        <tbody>
          ${payload.users.map((user) => `<tr><td>${escapeHtml(user.remoteJid)}</td><td>${user.tasks}</td><td>${user.reminders}</td><td>${user.appointments}</td><td>${user.followUps}</td><td>${user.financesOpen}</td><td>${user.shopping}</td><td>${escapeHtml(user.nextAction.slice(0, 180))}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Resumo Proativo</h2>
      <table>
        <thead><tr><th>JID</th><th>Modo</th><th>Resumo</th><th>Projeto</th><th>Foco</th><th>Objetivo</th><th>Estado manual</th><th>Estado derivado</th><th>Estado efetivo</th></tr></thead>
        <tbody>
          ${payload.users.length
            ? payload.users.map((user) => `<tr><td>${escapeHtml(user.remoteJid)}</td><td>${escapeHtml(user.mode)}</td><td>${escapeHtml(user.proactiveBrief)}</td><td>${escapeHtml((user.projectContext || '-').slice(0, 140))}</td><td>${escapeHtml((user.focus || '-').slice(0, 120))}</td><td>${escapeHtml((user.objective || '-').slice(0, 120))}</td><td>${escapeHtml((user.currentState || '-').slice(0, 120))}</td><td>${escapeHtml((user.derivedState || '-').slice(0, 120))}</td><td>${escapeHtml((user.effectiveState || '-').slice(0, 140))}</td></tr>`).join('')
            : '<tr><td colspan="9" class="muted">Sem usuários para resumir.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Sugestões de Estado</h2>
      <table>
        <thead><tr><th>JID</th><th>Modo</th><th>Projeto</th><th>Manual</th><th>Derivado</th><th>Sugestão</th><th>Motivo</th><th>Ação</th></tr></thead>
        <tbody>
          ${payload.stateSuggestions.length
            ? payload.stateSuggestions.map((item) => `<tr><td>${escapeHtml(item.remote_jid)}</td><td>${escapeHtml(item.mode_context)}</td><td>${escapeHtml((item.project_context || '-').slice(0, 120))}</td><td>${escapeHtml((item.manual_state || '-').slice(0, 110))}</td><td>${escapeHtml(item.derived_state.slice(0, 110))}</td><td>${escapeHtml(item.suggested_state.slice(0, 140))}</td><td>${escapeHtml(item.reason.slice(0, 180))}</td><td><div class="actions" style="margin-top:0">${canUseOperatorControls ? `<button class="alt state-apply" data-id="${escapeHtml(item.id)}">Aplicar</button><button class="alt state-dismiss" data-id="${escapeHtml(item.id)}">Dispensar</button>` : '<span class="muted">Somente leitura</span>'}</div></td></tr>`).join('')
            : '<tr><td colspan="8" class="muted">Sem sugestões pendentes.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Perfis Persistentes</h2>
      <table>
        <thead><tr><th>JID</th><th>Perfil</th><th>Atualizado</th></tr></thead>
        <tbody>
          ${payload.profiles.length
            ? payload.profiles.map((item) => `<tr><td>${escapeHtml(item.remote_jid)}</td><td>${escapeHtml(item.profile_text.slice(0, 220))}</td><td>${escapeHtml(formatDateTime(item.updated_at))}</td></tr>`).join('')
            : '<tr><td colspan="3" class="muted">Sem perfis persistentes salvos.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Memória de Projeto</h2>
      <table>
        <thead><tr><th>JID</th><th>Projeto</th><th>Atualizado</th></tr></thead>
        <tbody>
          ${payload.projects.length
            ? payload.projects.map((item) => `<tr><td>${escapeHtml(item.remote_jid)}</td><td>${escapeHtml(item.summary_text.slice(0, 220))}</td><td>${escapeHtml(formatDateTime(item.updated_at))}</td></tr>`).join('')
            : '<tr><td colspan="3" class="muted">Sem memória de projeto salva.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Ações Pendentes</h2>
      <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-bottom:16px">
        <label style="display:grid;gap:6px;min-width:180px">
          <span class="muted">Origem</span>
          <select id="pending-filter-source">
            <option value="all">Todas</option>
            ${[...new Set(payload.pendingActions.map((item) => (item.action_source || 'other').toLowerCase()))]
              .sort()
              .map((source) => `<option value="${escapeHtml(source)}">${escapeHtml(source === 'tool-runner' ? 'tool runner' : source)}</option>`)
              .join('')}
          </select>
        </label>
        <label style="display:grid;gap:6px;min-width:180px">
          <span class="muted">Categoria</span>
          <select id="pending-filter-category">
            <option value="all">Todas</option>
            ${[...new Set(payload.pendingActions.map((item) => item.action_category.toLowerCase()))]
              .sort()
              .map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`)
              .join('')}
          </select>
        </label>
        <label style="display:grid;gap:6px;min-width:180px">
          <span class="muted">Autonomia</span>
          <select id="pending-filter-autonomy">
            <option value="all">Todas</option>
            ${[...new Set(payload.pendingActions.map((item) => item.autonomy_level.toLowerCase()))]
              .sort()
              .map((autonomy) => `<option value="${escapeHtml(autonomy)}">${escapeHtml(autonomy)}</option>`)
              .join('')}
          </select>
        </label>
        <div id="pending-filter-summary" class="muted" style="margin-left:auto">Mostrando ${payload.pendingActions.length} de ${payload.pendingActions.length}</div>
      </div>
      <table>
        <thead><tr><th>Chave</th><th>Detalhe</th><th>Categoria</th><th>Autonomia</th><th>Criada em</th><th>Ação</th></tr></thead>
        <tbody id="pending-actions-body">
          ${payload.pendingActions.length
            ? payload.pendingActions.map((item) => `<tr data-pending-row="true" data-source="${escapeHtml((item.action_source || 'other').toLowerCase())}" data-category="${escapeHtml(item.action_category.toLowerCase())}" data-autonomy="${escapeHtml(item.autonomy_level.toLowerCase())}"><td>${escapeHtml(item.action_label || item.action_key)}${item.action_source === 'tool-runner' ? ' <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:#dbeafe;color:#1d4ed8;font-size:12px;font-weight:700">tool runner</span>' : ''}</td><td>${escapeHtml((item.action_detail || '-').slice(0, 220))}</td><td>${escapeHtml(item.action_category)}</td><td>${escapeHtml(item.autonomy_level)}</td><td>${escapeHtml(formatDateTime(item.created_at))}</td><td><div class="actions" style="margin-top:0"><button class="alt pending-view" data-payload="${escapeHtml(item.action_payload_preview)}">Ver</button>${canUseOperatorControls ? `<button class="alt pending-approve" data-id="${escapeHtml(item.id)}">Aprovar</button><button class="alt pending-reject" data-id="${escapeHtml(item.id)}">Rejeitar</button>` : ''}</div></td></tr>`).join('')
            : ''}
          <tr id="pending-empty-row" ${payload.pendingActions.length ? 'style="display:none"' : ''}><td colspan="6" class="muted">Nenhuma ação pendente para os filtros atuais.</td></tr>
        </tbody>
      </table>
    </div>
    <div id="pending-modal" style="display:none;position:fixed;inset:0;background:rgba(15,23,42,0.66);z-index:9999;align-items:center;justify-content:center;padding:24px">
      <div style="max-width:900px;width:100%;background:#fff;border-radius:16px;padding:20px;box-shadow:0 20px 60px rgba(15,23,42,0.35)">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:16px">
          <h2 style="margin:0">Payload da Pendência</h2>
          <div class="actions" style="margin-top:0">
            <button id="pending-modal-copy" class="alt">Copiar payload</button>
            <button id="pending-modal-close" class="alt">Fechar</button>
          </div>
        </div>
        <pre id="pending-modal-content" style="margin-top:16px;white-space:pre-wrap;word-break:break-word;max-height:60vh;overflow:auto;background:#f8fafc;padding:16px;border-radius:12px"></pre>
      </div>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Auditoria da Policy</h2>
      <table>
        <thead><tr><th>Categoria</th><th>Decisão</th><th>Autonomia</th><th>Permitido</th><th>Confirmação</th><th>Pendência</th><th>Motivo</th><th>Criada em</th></tr></thead>
        <tbody>
          ${payload.policyAudit.length
            ? payload.policyAudit.map((item) => `<tr><td>${escapeHtml(item.action_category)}</td><td>${escapeHtml(item.decision_status)}</td><td>${escapeHtml(item.autonomy_level)}</td><td>${item.allowed ? 'sim' : 'não'}</td><td>${item.requires_confirmation ? 'sim' : 'não'}</td><td>${item.pending_action_id ? escapeHtml(item.pending_action_id) : '-'}</td><td>${escapeHtml(item.reason)}</td><td>${escapeHtml(formatDateTime(item.created_at))}</td></tr>`).join('')
            : '<tr><td colspan="8" class="muted">Sem auditoria recente.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Auditoria do Painel</h2>
      <table>
        <thead><tr><th>Perfil</th><th>Token</th><th>Ação</th><th>Target</th><th>Status</th><th>Detalhe</th><th>Criada em</th></tr></thead>
        <tbody>
          ${payload.dashboardAudit.length
            ? payload.dashboardAudit.map((item) => `<tr><td>${escapeHtml(item.actor_role)}</td><td>${escapeHtml(item.actor_token_label)}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.target_id || '-')}</td><td>${escapeHtml(item.status)}</td><td>${escapeHtml(item.detail.slice(0, 180))}</td><td>${escapeHtml(formatDateTime(item.created_at))}</td></tr>`).join('')
            : '<tr><td colspan="7" class="muted">Sem eventos recentes de auditoria do painel.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Log de Interações</h2>
      <table>
        <thead><tr><th>JID</th><th>Tipo</th><th>Rota</th><th>Provider</th><th>Entrada</th><th>Saída</th><th>Data</th></tr></thead>
        <tbody>
          ${payload.interactions.length
            ? payload.interactions.map((item) => `<tr><td>${escapeHtml(item.remote_jid)}</td><td>${escapeHtml(item.interaction_type)}</td><td>${escapeHtml(`${item.route_intent}/${item.route_mode}/${item.target_engine}`)}</td><td>${escapeHtml(item.provider)}</td><td>${escapeHtml(item.input_text.slice(0, 140))}</td><td>${escapeHtml(item.output_text.slice(0, 160))}</td><td>${escapeHtml(formatDateTime(item.created_at))}</td></tr>`).join('')
            : '<tr><td colspan="7" class="muted">Sem interações registradas ainda.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Logs de Execução</h2>
      <table>
        <thead><tr><th>JID</th><th>Tool</th><th>Comando</th><th>Status</th><th>Entrada</th><th>Saída</th><th>Data</th></tr></thead>
        <tbody>
          ${payload.executions.length
            ? payload.executions.map((item) => `<tr><td>${escapeHtml(item.remote_jid)}</td><td>${escapeHtml(item.tool_kind)}</td><td>${escapeHtml(item.command_name)}</td><td>${escapeHtml(item.status)}</td><td>${escapeHtml(item.input_summary.slice(0, 120))}</td><td>${escapeHtml(item.output_summary.slice(0, 160))}</td><td>${escapeHtml(formatDateTime(item.created_at))}</td></tr>`).join('')
            : '<tr><td colspan="7" class="muted">Sem execuções registradas ainda.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Histórico de Sequências</h2>
      <table>
        <thead><tr><th>JID</th><th>Entrada</th><th>Etapas</th><th>Sucesso</th><th>Falha</th><th>Última resposta</th><th>Data</th></tr></thead>
        <tbody>
          ${payload.sequences.length
            ? payload.sequences.map((item) => `<tr><td>${escapeHtml(item.remote_jid)}</td><td>${escapeHtml(item.input_text.slice(0, 160))}</td><td>${escapeHtml(item.executed_commands.join(' | ').slice(0, 220) || '-')}</td><td>${item.success_count}</td><td>${item.failure_count}</td><td>${escapeHtml((item.replies[item.replies.length - 1] || '-').slice(0, 180))}</td><td>${escapeHtml(formatDateTime(item.created_at))}</td></tr>`).join('')
            : '<tr><td colspan="7" class="muted">Sem sequências registradas ainda.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="panel" style="margin-top:24px">
      <h2>Alertas Automáticos</h2>
      <table>
        <thead><tr><th>Tipo</th><th>Status</th><th>Detalhe</th><th>Data</th></tr></thead>
        <tbody>
          ${payload.alerts.length
            ? payload.alerts.map((item) => `<tr><td>${escapeHtml(item.alert_type)}</td><td>${escapeHtml(item.status)}</td><td>${escapeHtml(item.detail.slice(0, 180))}</td><td>${escapeHtml(formatDateTime(item.created_at))}</td></tr>`).join('')
            : '<tr><td colspan="4" class="muted">Sem alertas registrados ainda.</td></tr>'}
        </tbody>
      </table>
    </div>
  </div>
  <script>
    const tokenQuery = window.location.search || '';
    const feedbackEl = document.getElementById('panel-feedback');

    async function postConfig(payload) {
      feedbackEl.textContent = 'Salvando...';
      const response = await fetch('/api/config' + tokenQuery, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      feedbackEl.textContent = data.message || (data.ok ? 'Configuração atualizada.' : 'Falha ao atualizar.');
      if (data.ok) {
        setTimeout(() => window.location.reload(), 500);
      }
    }

    async function runWhatsAppAction(command, confirmMessage) {
      if (confirmMessage && !window.confirm(confirmMessage)) return;
      feedbackEl.textContent = 'Executando ação no WhatsApp...';
      const response = await fetch('/api/config' + tokenQuery, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'whatsapp-action', command }),
      });
      const data = await response.json();
      feedbackEl.textContent = data.message || (data.ok ? 'Ação executada.' : 'Falha ao executar ação.');
      setTimeout(() => window.location.reload(), 1200);
    }

    async function managePending(decision, id) {
      feedbackEl.textContent = 'Atualizando ação pendente...';
      const response = await fetch('/api/config' + tokenQuery, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pending-action', decision, id }),
      });
      const data = await response.json();
      feedbackEl.textContent = data.message || (data.ok ? 'Ação pendente atualizada.' : 'Falha ao atualizar ação pendente.');
      setTimeout(() => window.location.reload(), 800);
    }

    async function manageStateSuggestion(decision, id) {
      feedbackEl.textContent = 'Atualizando sugestão de estado...';
      const response = await fetch('/api/config' + tokenQuery, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'state-suggestion', decision, id }),
      });
      const data = await response.json();
      feedbackEl.textContent = data.message || (data.ok ? 'Sugestão atualizada.' : 'Falha ao atualizar sugestão.');
      setTimeout(() => window.location.reload(), 800);
    }

    async function manageOperationalCommand(decision, id) {
      feedbackEl.textContent = 'Atualizando fila operacional...';
      const response = await fetch('/api/config' + tokenQuery, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'operational-command', decision, id }),
      });
      const data = await response.json();
      feedbackEl.textContent = data.message || (data.ok ? 'Fila operacional atualizada.' : 'Falha ao atualizar fila operacional.');
      setTimeout(() => window.location.reload(), 900);
    }

    document.getElementById('use-chatgpt')?.addEventListener('click', () => postConfig({ action: 'set-provider', provider: 'chatgpt' }));
    document.getElementById('use-gemini')?.addEventListener('click', () => postConfig({ action: 'set-provider', provider: 'gemini' }));
    document.getElementById('toggle-free-mode')?.addEventListener('click', () => postConfig({ action: 'toggle-free-mode' }));
    document.getElementById('toggle-external')?.addEventListener('click', () => postConfig({ action: 'toggle-external-contacts' }));
    document.getElementById('set-autonomy-observer')?.addEventListener('click', () => postConfig({ action: 'set-autonomy-level', level: 'observer' }));
    document.getElementById('set-autonomy-assisted')?.addEventListener('click', () => postConfig({ action: 'set-autonomy-level', level: 'assisted' }));
    document.getElementById('set-autonomy-semi')?.addEventListener('click', () => postConfig({ action: 'set-autonomy-level', level: 'semi-auto' }));
    document.getElementById('set-autonomy-auto')?.addEventListener('click', () => postConfig({ action: 'set-autonomy-level', level: 'autonomous' }));
    document.getElementById('refresh-panel')?.addEventListener('click', () => window.location.reload());
    document.getElementById('reload-qr')?.addEventListener('click', () => window.location.reload());
    document.getElementById('disconnect-whatsapp')?.addEventListener('click', () => runWhatsAppAction('disconnect', 'Desconectar o Chico do WhatsApp agora?'));
    document.getElementById('restart-whatsapp')?.addEventListener('click', () => runWhatsAppAction('restart', 'Reiniciar a conexão do Chico com o WhatsApp agora?'));
    document.getElementById('reset-session')?.addEventListener('click', () => runWhatsAppAction('reset-session', 'Remover a sessão atual e gerar um novo QR?'));
    const pendingModal = document.getElementById('pending-modal');
    const pendingModalContent = document.getElementById('pending-modal-content');
    document.getElementById('pending-modal-close')?.addEventListener('click', () => {
      if (pendingModal) pendingModal.style.display = 'none';
    });
    document.getElementById('pending-modal-copy')?.addEventListener('click', async () => {
      if (!pendingModalContent) return;
      try {
        await navigator.clipboard.writeText(pendingModalContent.textContent || '');
        feedbackEl.textContent = 'Payload copiado.';
      } catch {
        feedbackEl.textContent = 'Falha ao copiar payload.';
      }
    });
    pendingModal?.addEventListener('click', (event) => {
      if (event.target === pendingModal) pendingModal.style.display = 'none';
    });
    document.querySelectorAll('.pending-view').forEach((button) => button.addEventListener('click', () => {
      if (pendingModal && pendingModalContent) {
        pendingModalContent.textContent = button.dataset.payload || 'Sem payload.';
        pendingModal.style.display = 'flex';
      }
    }));
    const pendingFilterSource = document.getElementById('pending-filter-source');
    const pendingFilterCategory = document.getElementById('pending-filter-category');
    const pendingFilterAutonomy = document.getElementById('pending-filter-autonomy');
    const pendingFilterSummary = document.getElementById('pending-filter-summary');
    const pendingEmptyRow = document.getElementById('pending-empty-row');
    const pendingRows = Array.from(document.querySelectorAll('tr[data-pending-row="true"]'));

    function applyPendingFilters() {
      const sourceValue = pendingFilterSource?.value || 'all';
      const categoryValue = pendingFilterCategory?.value || 'all';
      const autonomyValue = pendingFilterAutonomy?.value || 'all';
      let visibleCount = 0;
      pendingRows.forEach((row) => {
        const matchesSource = sourceValue === 'all' || row.dataset.source === sourceValue;
        const matchesCategory = categoryValue === 'all' || row.dataset.category === categoryValue;
        const matchesAutonomy = autonomyValue === 'all' || row.dataset.autonomy === autonomyValue;
        const visible = matchesSource && matchesCategory && matchesAutonomy;
        row.style.display = visible ? '' : 'none';
        if (visible) visibleCount += 1;
      });
      if (pendingEmptyRow) {
        pendingEmptyRow.style.display = visibleCount ? 'none' : '';
      }
      if (pendingFilterSummary) {
        pendingFilterSummary.textContent = 'Mostrando ' + visibleCount + ' de ' + pendingRows.length;
      }
    }

    pendingFilterSource?.addEventListener('change', applyPendingFilters);
    pendingFilterCategory?.addEventListener('change', applyPendingFilters);
    pendingFilterAutonomy?.addEventListener('change', applyPendingFilters);
    applyPendingFilters();
    document.querySelectorAll('.pending-approve').forEach((button) => button.addEventListener('click', () => managePending('approve', button.dataset.id)));
    document.querySelectorAll('.pending-reject').forEach((button) => button.addEventListener('click', () => managePending('reject', button.dataset.id)));
    document.querySelectorAll('.queue-view').forEach((button) => button.addEventListener('click', () => {
      if (pendingModal && pendingModalContent) {
        pendingModalContent.textContent = button.dataset.payload || 'Sem payload.';
        pendingModal.style.display = 'flex';
      }
    }));
    document.querySelectorAll('.queue-retry').forEach((button) => button.addEventListener('click', () => manageOperationalCommand('retry', button.dataset.id)));
    document.querySelectorAll('.queue-cancel').forEach((button) => button.addEventListener('click', () => manageOperationalCommand('cancel', button.dataset.id)));
    document.querySelectorAll('.state-apply').forEach((button) => button.addEventListener('click', () => manageStateSuggestion('apply', button.dataset.id)));
    document.querySelectorAll('.state-dismiss').forEach((button) => button.addEventListener('click', () => manageStateSuggestion('dismiss', button.dataset.id)));

    const qrImg = document.getElementById('qr-image');
    if (qrImg) {
      const separator = tokenQuery ? '&' : '?';
      qrImg.src = '/api/qr.svg' + tokenQuery + separator + 'ts=' + Date.now();
    }
  </script>
</body>
</html>`;
}

function startDashboardServer() {
  startChicoDashboardServer({
    port: DASHBOARD_PORT,
    dashboardAuth: {
      viewerToken: DASHBOARD_VIEWER_TOKEN,
      operatorToken: DASHBOARD_OPERATOR_TOKEN,
      adminToken: DASHBOARD_ADMIN_TOKEN,
      fallbackToken: DASHBOARD_TOKEN,
    },
    webhookToken: WEBHOOK_TOKEN,
    buildDashboardPayload,
    renderDashboardHtml,
    buildRuntimeConfig,
    isConfigActionAllowed,
    logDashboardAudit,
    loadAssistantStore,
    updateAIProvider,
    updateExternalContacts,
    updateAutonomyLevel,
    updateFreeMode,
    managePendingAction,
    manageStateSuggestion,
    manageOperationalCommand,
    isExternalContactsEnabled,
    isFreeModeEnabled,
    manageWhatsApp: manageWhatsAppConnection,
    handleWebhookPayload,
    qrSvgFile,
  });
}

function buildStatusSummary(): string {
  const payload = buildDashboardPayload();
  return [
    'Status do Chico:',
    `Usuários: ${payload.totals.users}`,
    `Tarefas abertas: ${payload.totals.tasks}`,
    `Lembretes ativos: ${payload.totals.reminders}`,
    `Agenda aberta: ${payload.totals.appointments}`,
    `Follow-ups pendentes: ${payload.totals.followUps}`,
    `Financeiro em aberto: ${payload.totals.financesOpen}`,
    `Compras pendentes: ${payload.totals.shopping}`,
    `Perfis persistentes: ${payload.profiles.length}`,
    `Memórias de projeto: ${payload.projects.length}`,
    `Logs de interação: ${payload.interactions.length}`,
    `Logs de execução: ${payload.executions.length}`,
    `Sequências executadas: ${payload.sequences.length}`,
    `Traces recentes do LangGraph: ${payload.langGraphTraces.length}`,
    `Ações pendentes: ${payload.pendingActions.length}`,
    `Capacidades autônomas: ${payload.capabilityMatrix.autonomous.length}`,
    `Capacidades com aprovação: ${payload.capabilityMatrix.approval.length}`,
    `Tool registry: ${payload.toolRegistry.total} tools`,
    `Provider ativo: ${payload.config.aiProviderLabel}`,
    `Autonomia: ${getAutonomyLabelText()}`,
    'Orquestrador principal: LangGraph (integração incremental)',
    `Acesso aos chats: ${payload.config.allowExternalContacts ? 'privados liberados' : 'somente seu chat próprio'}`,
    `Dashboard: http://127.0.0.1:${DASHBOARD_PORT}`,
    `Webhook: ${WEBHOOK_TOKEN ? 'ativo' : 'sem token configurado'}`,
    `Email SMTP: ${SMTP_HOST && SMTP_FROM ? 'ativo' : 'não configurado'}`,
  ].join('\n');
}

function buildArchitectureSummary(): string {
  return buildCoreArchitectureSummary();
}

function buildTemplateSummary(): string {
  return buildCoreTemplateSummary();
}

function buildRoutePreview(text: string): string {
  return buildCoreRoutePreview(text);
}

function buildMemorySummary(remoteJid: string): string {
  const mode = getAssistantMode(remoteJid);
  const profile = loadAssistantProfile() || 'Sem perfil adicional salvo.';
  const userProfile = loadUserProfileMemory(remoteJid) || 'Sem perfil persistente deste contato.';
  const projectMemory = loadProjectMemory(remoteJid) || 'Sem memória de projeto salva.';
  const shortMemory = buildShortConversationMemory(remoteJid);
  return [
    'Memória ativa do Chico:',
    `Modo atual: ${mode}`,
    `Instrução do modo: ${getModeInstruction(mode)}`,
    '',
    'Perfil base:',
    profile,
    '',
    'Perfil persistente do contato:',
    userProfile,
    '',
    'Memória de projeto:',
    projectMemory,
    '',
    'Memória curta:',
    shortMemory,
  ].join('\n');
}

async function handleWebhookPayload(payload: any): Promise<{ ok: boolean; message: string }> {
  const remoteJid = String(payload?.remoteJid || '').trim();
  const action = String(payload?.action || '').trim().toLowerCase();
  const value = String(payload?.value || '').trim();
  if (!action) return { ok: false, message: 'action é obrigatório' };

  if (action === 'command') {
    const commandKey = String(payload?.command || payload?.commandKey || '').trim().toLowerCase();
    if (!commandKey) return { ok: false, message: 'command é obrigatório' };

    const scope = parseOperationalScope(String(payload?.scope || payload?.commandScope || 'command-center'));
    const commandPayload = typeof payload?.payload === 'object' && payload.payload ? payload.payload as Record<string, unknown> : {};
    const enrichedPayload = {
      ...commandPayload,
      remoteJid,
      value,
      note: payload?.note ? String(payload.note) : '',
      requestedBy: payload?.requestedBy ? String(payload.requestedBy) : 'webhook',
    };
    const targetRef = String(payload?.target || payload?.targetRef || remoteJid || '').trim();
    const queueEntry = enqueueOperationalCommand({
      commandKey,
      scope,
      targetRef,
      payload: enrichedPayload,
      idempotencyKey: String(payload?.idempotencyKey || payload?.idempotency_key || ''),
      maxAttempts: Number(payload?.maxAttempts || payload?.max_attempts || 3),
    });

    if (!queueEntry.created) {
      return { ok: true, message: queueEntry.message };
    }

    const category = mapOperationalScopeToPolicyCategory(scope, commandKey);
    const policy = evaluatePolicy(getAutonomyLevel(), category);
    if (!policy.allowed || policy.requiresConfirmation) {
      sqlite.prepare(`
        UPDATE operational_queue
        SET status = 'pending_approval', updated_at = ?
        WHERE id = ?
      `).run(new Date().toISOString(), queueEntry.id);
      const pendingActionId = enqueuePendingAction({
        actionKey: `command:${commandKey}`,
        category,
        payload: {
          operationalQueueId: queueEntry.id,
          commandKey,
          scope,
          targetRef,
        },
      });
      logPolicyDecision({
        category,
        ...policy,
        metadata: { commandKey, scope, targetRef },
        pendingActionId,
      });
      return { ok: false, message: `Comando registrado e aguardando aprovação. Fila: ${queueEntry.id}. ${buildPolicyActionMessage(policy, pendingActionId)}` };
    }

    logPolicyDecision({
      category,
      ...policy,
      metadata: { commandKey, scope, targetRef },
    });
    const result = await executeOperationalCommand(queueEntry.id);
    return result.ok
      ? { ok: true, message: `${result.message} Fila: ${queueEntry.id}` }
      : { ok: false, message: `${result.message} Fila: ${queueEntry.id}` };
  }

  if (action === 'send-message' || action === 'pix-charge' || action === 'payment-confirmed') {
    if (!remoteJid) return { ok: false, message: 'remoteJid é obrigatório' };
    if (!sock) return { ok: false, message: 'socket do WhatsApp indisponível' };
    const category: ActionCategory = action === 'send-message' ? 'external_webhook' : 'financial_flow';
    const policy = evaluatePolicy(getAutonomyLevel(), category);
    if (!policy.allowed || policy.requiresConfirmation) {
      const pendingActionId = enqueuePendingAction({ actionKey: action, category, payload: { remoteJid, value } });
      logPolicyDecision({ category, ...policy, metadata: { action, remoteJid }, pendingActionId });
      return { ok: false, message: buildPolicyActionMessage(policy, pendingActionId) };
    }
    logPolicyDecision({ category, ...policy, metadata: { action, remoteJid } });

    const prefix = action === 'pix-charge'
      ? 'Cobranca Pix:'
      : action === 'payment-confirmed'
        ? 'Pagamento confirmado:'
        : '';

    const text = [prefix, value].filter(Boolean).join('\n').trim();
    if (!text) return { ok: false, message: 'value é obrigatório para envio de mensagem' };

    await sock.sendMessage(remoteJid, { text });
    return { ok: true, message: 'mensagem enviada ao WhatsApp' };
  }

  if (!remoteJid) return { ok: false, message: 'remoteJid e action são obrigatórios' };

  const store = loadAssistantStore(remoteJid);

  if (action === 'note') {
    store.notes.unshift({ id: createId('note'), text: value, createdAt: new Date().toISOString() });
    saveAssistantStore(remoteJid, store);
    return { ok: true, message: 'nota criada' };
  }

  if (action === 'task') {
    store.tasks.unshift({ id: createId('task'), text: value, done: false, createdAt: new Date().toISOString() });
    saveAssistantStore(remoteJid, store);
    return { ok: true, message: 'tarefa criada' };
  }

  if (action === 'appointment') {
    const parsed = parseReminderInput(value);
    if (!parsed) return { ok: false, message: 'formato inválido para compromisso' };
    store.appointments = store.appointments || [];
    store.appointments.unshift({
      id: createId('apt'),
      text: parsed.text,
      dueAt: parsed.dueAt.toISOString(),
      createdAt: new Date().toISOString(),
      done: false,
    });
    saveAssistantStore(remoteJid, store);
    return { ok: true, message: 'compromisso criado' };
  }

  return { ok: false, message: 'ação não suportada' };
}

const mailer = SMTP_HOST
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
    })
  : null;

async function sendEmail(to: string, subject: string, text: string): Promise<boolean> {
  if (!mailer || !SMTP_FROM) return false;
  await mailer.sendMail({ from: SMTP_FROM, to, subject, text });
  return true;
}

function createAgendaIcs(store: AssistantStore): string {
  const events = (store.appointments || []).map((item) => {
    const due = new Date(item.dueAt);
    const stamp = due.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    return [
      'BEGIN:VEVENT',
      `UID:${item.id}@chico`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${stamp}`,
      `SUMMARY:${item.text.replace(/\n/g, ' ')}`,
      'END:VEVENT',
    ].join('\n');
  }).join('\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Chico//Agenda//PT-BR',
    events,
    'END:VCALENDAR',
  ].join('\n');
}

function createBackupFile(): string {
  const target = path.join(assistantTmpDir, `chico-backup-${Date.now()}.json`);
  const payload = {
    exportedAt: new Date().toISOString(),
    users: listAssistantStoreKeys().map((jid) => ({ jid, store: loadAssistantStore(jid) })),
  };
  fs.writeFileSync(target, JSON.stringify(payload, null, 2), 'utf-8');
  return target;
}

async function runDailyAutomations() {
  if (!sock) return;
  const now = new Date();
  const key = now.toISOString().slice(0, 10);
  const hour = now.getHours();

  if (hour === MORNING_REPORT_HOUR && lastMorningReportKey !== key) {
    for (const jid of listAssistantStoreKeys()) {
      const store = loadAssistantStore(jid);
      const summaryText = buildPersonalizedMorningSummary(jid, store);
      await sock.sendMessage(jid, { text: summaryText });
      await triggerDailyBriefing({
        remoteJid: jid,
        briefingType: 'morning',
        summaryText,
        payload: buildMorningBriefingPayload(store),
      });
    }
    lastMorningReportKey = key;
  }

  if (hour === NIGHT_REPORT_HOUR && lastNightReportKey !== key) {
    for (const jid of listAssistantStoreKeys()) {
      const store = loadAssistantStore(jid);
      const summaryText = buildPersonalizedNightSummary(jid, store);
      await sock.sendMessage(jid, { text: summaryText });
      await triggerDailyBriefing({
        remoteJid: jid,
        briefingType: 'night',
        summaryText,
        payload: buildNightBriefingPayload(store),
      });
    }
    lastNightReportKey = key;
  }

  await runPm2HealthCheck();
  await runPendingHealthCheck();
  await runStateSuggestionCheck();
  await runProactivePriorityCheck();
  await runScheduledJobs();
}

function removeById(store: AssistantStore, target: string): string | null {
  const collections: Array<[any[], string, (item: any) => string]> = [
    [store.notes, 'nota', (item) => item.text],
    [store.tasks, 'tarefa', (item) => item.text],
    [store.reminders, 'lembrete', (item) => item.text],
    [store.calories || [], 'calorias', (item) => `${item.calories} kcal`],
    [store.water || [], 'agua', (item) => `${item.ml} ml`],
    [store.weight || [], 'peso', (item) => `${item.kg} kg`],
    [store.finances || [], 'financeiro', (item) => item.note],
    [store.shopping || [], 'compra', (item) => item.text],
    [store.habits || [], 'habito', (item) => item.text],
    [store.vehicle || [], 'veiculo', (item) => item.text],
    [store.appointments || [], 'agenda', (item) => item.text],
    [store.followUps || [], 'followup', (item) => item.text],
  ];

  for (const [collection, label, getText] of collections) {
    const index = collection.findIndex((item: any) => item.id === target || item.id.endsWith(target));
    if (index >= 0) {
      const [removed] = collection.splice(index, 1);
      return `${label}: ${getText(removed)}`;
    }
  }

  return null;
}

function editById(store: AssistantStore, target: string, text: string): string | null {
  const collections: any[] = [
    ...(store.notes || []),
    ...(store.tasks || []),
    ...(store.reminders || []),
    ...(store.finances || []),
    ...(store.shopping || []),
    ...(store.habits || []),
    ...(store.vehicle || []),
    ...(store.appointments || []),
    ...(store.followUps || []),
  ];
  const item = collections.find((entry: any) => entry.id === target || entry.id.endsWith(target));
  if (!item) return null;
  if ('note' in item) item.note = text;
  else item.text = text;
  return 'ok';
}

function concludeById(store: AssistantStore, target: string): string | null {
  const task = store.tasks.find((item) => item.id === target || item.id.endsWith(target));
  if (task) {
    task.done = true;
    task.doneAt = new Date().toISOString();
    return `Tarefa concluída: ${task.text}`;
  }
  const shopping = (store.shopping || []).find((item) => item.id === target || item.id.endsWith(target));
  if (shopping) {
    shopping.done = true;
    shopping.doneAt = new Date().toISOString();
    return `Compra concluída: ${shopping.text}`;
  }
  const appointment = (store.appointments || []).find((item) => item.id === target || item.id.endsWith(target));
  if (appointment) {
    appointment.done = true;
    return `Compromisso concluído: ${appointment.text}`;
  }
  const followUp = (store.followUps || []).find((item) => item.id === target || item.id.endsWith(target));
  if (followUp) {
    followUp.done = true;
    return `Follow-up concluído: ${followUp.text}`;
  }
  return null;
}

function settleFinanceById(store: AssistantStore, target: string): string | null {
  const item = (store.finances || []).find((entry) => entry.id === target || entry.id.endsWith(target));
  if (!item) return null;
  item.paid = true;
  return `${item.kind} quitado: ${item.note}`;
}

function isCommandMessage(command: string): boolean {
  return (
    command === 'ajuda' ||
    command === 'menu' ||
    command === '!list' ||
    command === '!button' ||
    command === '!buttonimg' ||
    command === '!clearchat' ||
    command === 'modo' ||
    command === 'notas' ||
    command === 'tarefas' ||
    command === 'lembretes' ||
    command === 'fitness' ||
    command === 'financeiro' ||
    command === 'compras' ||
    command === 'habitos' ||
    command === 'carro' ||
    command === 'agenda' ||
    command === 'followups' ||
    command === 'prioridades' ||
    command === 'resumo diario' ||
    command === 'hoje' ||
    command === 'semana' ||
    command === 'mes' ||
    command === 'fechamento' ||
    command === 'pendencias' ||
    command === 'status' ||
    command === 'operacao' ||
    command === 'permissoes' ||
    command === 'ambientes' ||
    command === 'papeis' ||
    command === 'proxima acao' ||
    command === 'estado sugerido' ||
    command === 'estado aplicar' ||
    command === 'estado dispensar' ||
    command === 'scheduler' ||
    command === 'arquitetura' ||
    command === 'template' ||
    command === 'template_chico' ||
    command.startsWith('gera app completo ') ||
    command.startsWith('backend completo ') ||
    command.startsWith('cria backend completo ') ||
    command.startsWith('monta backend completo ') ||
    command.startsWith('app completo ') ||
    command.startsWith('cria app completo ') ||
    command.startsWith('monta app completo ') ||
    command.startsWith('gera app base api ') ||
    command.startsWith('backend base ') ||
    command.startsWith('cria backend base ') ||
    command.startsWith('gera admin base ') ||
    command.startsWith('painel admin base ') ||
    command.startsWith('cria admin base ') ||
    command.startsWith('gera flow n8n base ') ||
    command.startsWith('flow n8n base ') ||
    command.startsWith('cria flow n8n base ') ||
    command === 'memoria' ||
    command === 'perfil' ||
    command === 'longo prazo' ||
    command === 'longo prazo limpar' ||
    command === 'projeto' ||
    command === 'backup' ||
    command === 'exportar agenda' ||
    command === 'integracoes' ||
    command.startsWith('email ') ||
    command.startsWith('github ') ||
    command.startsWith('calendario ') ||
    command.startsWith('scheduler ') ||
    command.startsWith('crm ') ||
    command.startsWith('ads ') ||
    command.startsWith('arquivo ') ||
    command.startsWith('db ') ||
    command.startsWith('http ') ||
    command.startsWith('pagina ') ||
    command.startsWith('browser ') ||
    command.startsWith('painel ') ||
    command.startsWith('terminal ') ||
    command.startsWith('ssh ') ||
    command.startsWith('servidor ') ||
    command.startsWith('ambiente ') ||
    command.startsWith('real ') ||
    command.startsWith('whatsapp enviar ') ||
    command.startsWith('webhook ') ||
    command.startsWith('git ') ||
    command.startsWith('imagem ') ||
    command.startsWith('clima ') ||
    command.startsWith('internet ') ||
    command.startsWith('pedido ') ||
    command.startsWith('anota ') ||
    command.startsWith('buscar ') ||
    command.startsWith('tarefa ') ||
    command.startsWith('feito ') ||
    command.startsWith('lembra ') ||
    command.startsWith('calorias ') ||
    command.startsWith('agua ') ||
    command.startsWith('peso ') ||
    command.startsWith('tirzepatida ') ||
    command.startsWith('pagar ') ||
    command.startsWith('receber ') ||
    command.startsWith('despesa ') ||
    command.startsWith('lucro ') ||
    command.startsWith('divida ') ||
    command.startsWith('comprar ') ||
    command.startsWith('comprei ') ||
    command.startsWith('habito ') ||
    command.startsWith('fiz ') ||
    command.startsWith('abasteci ') ||
    command.startsWith('manutencao ') ||
    command.startsWith('agendar ') ||
    command.startsWith('followup ') ||
    command.startsWith('apagar ') ||
    command.startsWith('editar ') ||
    command.startsWith('quitar ') ||
    command.startsWith('concluir ') ||
    command.startsWith('resume ') ||
    command.startsWith('responda ') ||
    command.startsWith('python ') ||
    command.startsWith('perfil ') ||
    command.startsWith('foco ') ||
    command.startsWith('objetivo ') ||
    command.startsWith('estado aplicar ') ||
    command.startsWith('estado dispensar ') ||
    command.startsWith('estado ') ||
    command.startsWith('projeto ') ||
    command.startsWith('modo ') ||
    ['assistant_notes', 'assistant_tasks', 'assistant_reminders', 'anotar'].includes(command) ||
    ['1', '2', '3', 'netflix', 'unitv', 'uni tv', 'suporte', 'comprar_netflix', 'comprar_unitv', 'produto_netflix', 'produto_unitv', 'falar_suporte'].includes(command)
  );
}

function parseReminderInput(input: string): { dueAt: Date; text: string } | null {
  const trimmed = input.trim();
  const tomorrowMatch = trimmed.match(/^amanh[ãa]\s+(\d{1,2}):(\d{2})\s+(.+)$/i);
  if (tomorrowMatch) {
    const [, hour, minute, text] = tomorrowMatch;
    const dueAt = new Date();
    dueAt.setDate(dueAt.getDate() + 1);
    dueAt.setHours(Number(hour), Number(minute), 0, 0);
    return { dueAt, text: text.trim() };
  }

  const explicitMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})\s+(.+)$/);
  if (explicitMatch) {
    const [, datePart, hour, minute, text] = explicitMatch;
    const dueAt = new Date(`${datePart}T${hour.padStart(2, '0')}:${minute}:00`);
    if (Number.isNaN(dueAt.getTime())) return null;
    return { dueAt, text: text.trim() };
  }

  return null;
}

function parseSchedulerInput(input: string): { hour: number; minute: number; text: string } | null {
  const trimmed = input.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})\s+(.+)$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return {
    hour,
    minute,
    text: match[3].trim(),
  };
}

function parseOrderInput(input: string): { product: string; amount?: number; details?: string } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const [productPart, amountPart, ...rest] = trimmed.split('|').map((part) => part.trim());
  const product = productPart || '';
  if (!product) return null;

  const parsedAmount = amountPart ? parsePositiveNumber(amountPart.replace(/^r\$\s*/i, '')) : null;
  const amount = parsedAmount || undefined;
  const details = rest.join(' | ').trim() || undefined;

  return {
    product,
    amount,
    details,
  };
}

function clearChatHistory(remoteJid: string) {
  sqlite.prepare('DELETE FROM chat_history_store WHERE remote_jid = ?').run(remoteJid);
  const historyFile = getChatHistoryFile(remoteJid);
  if (fs.existsSync(historyFile)) {
    fs.unlinkSync(historyFile);
  }
}

function getPolicyDecisionStatus(policy: { allowed: boolean; requiresConfirmation: boolean; status?: string }) {
  if (policy.status === 'allowed' || policy.status === 'requires_approval' || policy.status === 'blocked') {
    return policy.status;
  }
  if (!policy.allowed) return 'blocked';
  return policy.requiresConfirmation ? 'requires_approval' : 'allowed';
}

function buildPolicyActionMessage(policy: { allowed: boolean; requiresConfirmation: boolean; reason: string; status?: string }, pendingActionId?: string) {
  const decisionStatus = getPolicyDecisionStatus(policy);
  if (decisionStatus === 'allowed') {
    return policy.reason;
  }
  if (decisionStatus === 'requires_approval') {
    return [
      `Ação sensível exige aprovação no nível ${getAutonomyLabelText()}.`,
      'Pendência criada para aprovação no painel.',
      pendingActionId ? `Pendência: ${pendingActionId}` : '',
      `Motivo: ${policy.reason}`,
    ].filter(Boolean).join('\n');
  }
  return [
    `Ação bloqueada pela policy no nível ${getAutonomyLabelText()}.`,
    pendingActionId ? `Pendência registrada: ${pendingActionId}` : '',
    `Motivo: ${policy.reason}`,
  ].filter(Boolean).join('\n');
}

function logPolicyDecision(input: {
  category: ActionCategory;
  decisionStatus?: string;
  allowed: boolean;
  requiresConfirmation: boolean;
  reason: string;
  metadata?: Record<string, unknown>;
  pendingActionId?: string;
}) {
  sqlite.prepare(`
    INSERT INTO policy_audit (id, action_category, autonomy_level, decision_status, allowed, requires_confirmation, reason, metadata, pending_action_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    createId('policy'),
    input.category,
    getAutonomyLevel(),
    input.decisionStatus || getPolicyDecisionStatus(input),
    input.allowed ? 1 : 0,
    input.requiresConfirmation ? 1 : 0,
    input.reason,
    JSON.stringify(input.metadata || {}),
    input.pendingActionId || null,
    new Date().toISOString()
  );
}

function enqueuePendingAction(input: {
  actionKey: string;
  category: ActionCategory;
  payload: Record<string, unknown>;
}): string {
  const id = createId('pending');
  sqlite.prepare(`
    INSERT INTO pending_actions (id, action_key, action_category, autonomy_level, payload, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    id,
    input.actionKey,
    input.category,
    getAutonomyLevel(),
    JSON.stringify(input.payload),
    new Date().toISOString()
  );
  return id;
}

function summarizePendingActionPayload(actionKey: string, payloadRaw: string) {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(payloadRaw || '{}');
  } catch {
    return { label: actionKey, detail: 'payload inválido' };
  }

  if (actionKey.startsWith('tool:')) {
    const toolName = String(payload.toolName || actionKey.replace(/^tool:/, '') || '').trim();
    const input = typeof payload.input === 'object' && payload.input ? payload.input as Record<string, unknown> : {};
    const detail = Object.entries(input)
      .slice(0, 4)
      .map(([key, value]) => `${key}=${summarizeToolRunnerPayload(value)}`)
      .join(' | ');
    return {
      label: `tool:${toolName || 'unknown'}`,
      detail: detail || 'sem parâmetros',
      payloadPreview: redactSecrets(JSON.stringify({ toolName, input }, null, 2)).slice(0, 4000),
      source: 'tool-runner',
    };
  }

  if (payload.remoteJid || payload.text || payload.value) {
    return {
      label: actionKey,
      detail: [
        payload.remoteJid ? `jid=${String(payload.remoteJid)}` : '',
        payload.text ? `text=${summarizeToolRunnerPayload(payload.text)}` : '',
        payload.value ? `value=${summarizeToolRunnerPayload(payload.value)}` : '',
      ].filter(Boolean).join(' | '),
      payloadPreview: redactSecrets(JSON.stringify(payload, null, 2)).slice(0, 4000),
      source: 'native',
    };
  }

  return {
    label: actionKey,
    detail: summarizeToolRunnerPayload(payload),
    payloadPreview: redactSecrets(JSON.stringify(payload, null, 2)).slice(0, 4000),
    source: 'native',
  };
}

function listPendingActionsSummary() {
  return sqlite.prepare(`
    SELECT id, action_key, action_category, autonomy_level, status, payload, created_at
    FROM pending_actions
    WHERE status = 'pending'
    ORDER BY created_at DESC
    LIMIT 20
  `).all().map((row: any) => {
    const summary = summarizePendingActionPayload(String(row.action_key), String(row.payload || '{}'));
    return {
      id: String(row.id),
      action_key: String(row.action_key),
      action_label: summary.label,
      action_detail: summary.detail,
      action_payload_preview: summary.payloadPreview || redactSecrets(String(row.payload || '{}')).slice(0, 4000),
      action_source: summary.source || 'native',
      action_category: String(row.action_category),
      autonomy_level: String(row.autonomy_level),
      status: String(row.status),
      created_at: String(row.created_at),
    };
  }) as Array<{
    id: string;
    action_key: string;
    action_label: string;
    action_detail: string;
    action_payload_preview: string;
    action_source: string;
    action_category: string;
    autonomy_level: string;
    status: string;
    created_at: string;
  }>;
}

function listPolicyAuditSummary() {
  return sqlite.prepare(`
    SELECT id, action_category, autonomy_level, decision_status, allowed, requires_confirmation, reason, pending_action_id, created_at
    FROM policy_audit
    ORDER BY created_at DESC
    LIMIT 20
  `).all() as Array<{
    id: string;
    action_category: string;
    autonomy_level: string;
    decision_status: string;
    allowed: number;
    requires_confirmation: number;
    reason: string;
    pending_action_id: string | null;
    created_at: string;
  }>;
}

function logSequenceHistory(input: {
  remoteJid: string;
  inputText: string;
  executedCommands: string[];
  replies: string[];
  successCount: number;
  failureCount: number;
}) {
  sqlite.prepare(`
    INSERT INTO sequence_history (
      id, remote_jid, input_text, executed_commands, replies, success_count, failure_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    createId('sequence'),
    input.remoteJid,
    input.inputText,
    JSON.stringify(input.executedCommands),
    JSON.stringify(input.replies),
    input.successCount,
    input.failureCount,
    new Date().toISOString()
  );
}

function listSequenceHistorySummary() {
  return sqlite.prepare(`
    SELECT id, remote_jid, input_text, executed_commands, replies, success_count, failure_count, created_at
    FROM sequence_history
    ORDER BY created_at DESC
    LIMIT 20
  `).all().map((row: any) => {
    let executedCommands: string[] = [];
    let replies: string[] = [];
    try {
      executedCommands = JSON.parse(row.executed_commands || '[]');
    } catch {}
    try {
      replies = JSON.parse(row.replies || '[]');
    } catch {}
    return {
      id: String(row.id),
      remote_jid: String(row.remote_jid),
      input_text: String(row.input_text),
      executed_commands: Array.isArray(executedCommands) ? executedCommands : [],
      replies: Array.isArray(replies) ? replies : [],
      success_count: Number(row.success_count || 0),
      failure_count: Number(row.failure_count || 0),
      created_at: String(row.created_at),
    };
  }) as Array<{
    id: string;
    remote_jid: string;
    input_text: string;
    executed_commands: string[];
    replies: string[];
    success_count: number;
    failure_count: number;
    created_at: string;
  }>;
}

async function executePendingAction(id: string): Promise<{ ok: boolean; message: string }> {
  const pending = sqlite.prepare(`
    SELECT id, action_key, action_category, payload
    FROM pending_actions
    WHERE id = ? AND status = 'pending'
  `).get(id) as {
    id: string;
    action_key: string;
    action_category: string;
    payload: string;
  } | undefined;

  if (!pending) {
    return { ok: false, message: 'ação pendente não encontrada' };
  }

  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(pending.payload || '{}');
  } catch {
    return { ok: false, message: 'payload inválido na ação pendente' };
  }

  if ((pending.action_key || '').startsWith('tool:')) {
    const toolName = String(payload.toolName || '').trim();
    const toolInput = typeof payload.input === 'object' && payload.input ? payload.input as Record<string, unknown> : {};
    const remoteJid = String(payload.remoteJid || 'tool-runner-approved');

    if (!toolName) {
      return { ok: false, message: 'payload incompleto para tool runner pendente' };
    }

    const result = await toolRunner.execute(toolName, toolInput, createApprovedToolContext(remoteJid));
    const details = formatRegisteredToolData(result.data);
    const message = [
      `Tool aprovada: ${toolName}`,
      `Execution: ${result.executionId}`,
      `Status: ${result.status}`,
      result.message ? `Mensagem: ${result.message}` : '',
      details ? `Resultado:\n${details}` : '',
      result.error ? `Erro: ${result.error}` : '',
    ].filter(Boolean).join('\n');

    return result.status === 'ok'
      ? { ok: true, message }
      : { ok: false, message };
  }

  if ((pending.action_key || '').startsWith('command:')) {
    const operationalQueueId = String(payload.operationalQueueId || '').trim();
    if (!operationalQueueId) {
      return { ok: false, message: 'payload incompleto para comando operacional pendente' };
    }
    return executeOperationalCommand(operationalQueueId);
  }

  if (pending.action_category === 'ops_restart' || pending.action_category === 'session_reset') {
    const result = await manageWhatsAppConnection(pending.action_key);
    return result.ok
      ? { ok: true, message: `Pendência executada: ${result.message}` }
      : { ok: false, message: `Falha ao executar pendência: ${result.message}` };
  }

  if (pending.action_category === 'financial_flow' && pending.action_key === 'order_workflow') {
    const result = await triggerN8nOrderAdapter({
      webhookUrl: N8N_ORDER_WEBHOOK_URL,
      remoteJid: String(payload.remoteJid || ''),
      provider: getCurrentAIProvider(),
      order: {
        product: String(payload.product || ''),
        amount: payload.amount ? Number(payload.amount) : undefined,
        details: payload.details ? String(payload.details) : undefined,
        rawText: String(payload.rawText || ''),
      },
    });
    return result.ok
      ? { ok: true, message: `Pendência financeira executada: ${result.message}` }
      : { ok: false, message: `Falha no fluxo financeiro: ${result.message}` };
  }

  if (pending.action_category === 'financial_flow' || pending.action_category === 'external_webhook') {
    if (payload.webhookUrl) {
      const response = await fetch(String(payload.webhookUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload.webhookPayload || {}),
      });
      const text = redactSecrets((await response.text()).slice(0, 3000) || '[sem corpo]');
      return response.ok
        ? { ok: true, message: `${String(payload.label || 'Webhook externo')} executado com sucesso.\n${text}` }
        : { ok: false, message: `${String(payload.label || 'Webhook externo')} falhou com status ${response.status}.\n${text}` };
    }

    const remoteJid = String(payload.remoteJid || '');
    const value = String(payload.value || '').trim();
    const action = pending.action_key;
    if (!sock) return { ok: false, message: 'socket do WhatsApp indisponível' };
    if (!remoteJid || !value) return { ok: false, message: 'payload incompleto para envio de mensagem' };

    const prefix = action === 'pix-charge'
      ? 'Cobranca Pix:'
      : action === 'payment-confirmed'
        ? 'Pagamento confirmado:'
        : '';

    await sock.sendMessage(remoteJid, {
      text: [prefix, value].filter(Boolean).join('\n').trim(),
    });
    return { ok: true, message: 'Pendência de mensagem executada no WhatsApp.' };
  }

  if (pending.action_category === 'dev_execution' && pending.action_key === 'dev_execution') {
    const remoteJid = String(payload.remoteJid || '');
    const text = String(payload.text || '').trim();
    if (!remoteJid || !text) {
      return { ok: false, message: 'payload incompleto para execução dev' };
    }

    const result = await executeOpenHandsTaskAdapter({
      remoteJid,
      text,
      provider: getCurrentAIProvider(),
      processWithChatGPT,
      processWithGemini,
    });

    if (!result.ok || !result.reply) {
      return { ok: false, message: 'falha ao executar a pendência dev' };
    }

    if (sock) {
      await sock.sendMessage(remoteJid, { text: result.reply });
    }

    logInteraction({
      remoteJid,
      interactionType: 'pending-dev-execution',
      provider: getCurrentAIProvider(),
      routeIntent: 'development',
      routeMode: 'dev',
      routeEngine: 'langgraph',
      targetEngine: 'openhands',
      inputText: text,
      outputText: result.reply,
    });

    return { ok: true, message: 'Pendência dev executada com sucesso.' };
  }

  if (pending.action_category === 'dev_execution' && pending.action_key === 'git-commit') {
    const remoteJid = String(payload.remoteJid || 'pending-git');
    const message = String(payload.message || '').trim();
    if (!message) {
      return { ok: false, message: 'payload incompleto para git commit' };
    }
    const result = await runGitCommitForTool(remoteJid, message);
    return result.ok
      ? { ok: true, message: result.output || 'Commit realizado.' }
      : { ok: false, message: result.message || 'Falha ao executar git commit.' };
  }

  if (pending.action_category === 'dev_execution' && pending.action_key === 'git-branch-create') {
    const remoteJid = String(payload.remoteJid || 'pending-git');
    const name = String(payload.name || '').trim();
    if (!name) {
      return { ok: false, message: 'payload incompleto para criar branch' };
    }
    const result = await runGitBranchCreateForTool(remoteJid, name);
    return result.ok
      ? { ok: true, message: result.output || `Branch criada: ${name}` }
      : { ok: false, message: result.message || 'Falha ao criar branch.' };
  }

  if (pending.action_category === 'dev_execution' && pending.action_key === 'git-push') {
    const remoteJid = String(payload.remoteJid || 'pending-git');
    const branch = String(payload.branch || '').trim();
    const remote = String(payload.remote || 'origin').trim();
    if (!branch) {
      return { ok: false, message: 'payload incompleto para git push' };
    }
    const result = await runGitPushForTool(remoteJid, branch, remote);
    return result.ok
      ? { ok: true, message: result.output || `Push realizado: ${remote}/${branch}` }
      : { ok: false, message: result.message || 'Falha ao executar git push.' };
  }

  if (pending.action_category === 'dev_execution' && pending.action_key === 'remote-file-write') {
    const remoteJid = String(payload.remoteJid || '');
    const host = String(payload.host || '');
    const remotePath = String(payload.remotePath || '');
    const content = String(payload.content || '');
    if (!host || !remotePath) {
      return { ok: false, message: 'payload incompleto para escrita remota' };
    }
    const result = await writeRemoteFile(remoteJid || 'pending-remote-file', host, remotePath, content, { skipPolicy: true });
    return { ok: true, message: result };
  }

  return { ok: false, message: `Execução ainda não implementada para ${pending.action_key}.` };
}

async function managePendingAction(decision: string, id: string): Promise<{ ok: boolean; message: string }> {
  if (!id) return { ok: false, message: 'id é obrigatório' };
  const normalized = decision.trim().toLowerCase();
  if (!['approve', 'reject'].includes(normalized)) {
    return { ok: false, message: 'decisão inválida' };
  }
  const pending = sqlite.prepare('SELECT id FROM pending_actions WHERE id = ? AND status = ?').get(id, 'pending') as { id: string } | undefined;
  if (!pending) return { ok: false, message: 'ação pendente não encontrada' };

  if (normalized === 'reject') {
    sqlite.prepare('UPDATE pending_actions SET status = ? WHERE id = ?').run('rejected', id);
    return { ok: true, message: 'Ação pendente rejeitada.' };
  }

  const execution = await executePendingAction(id);
  if (!execution.ok) {
    return execution;
  }

  sqlite.prepare('UPDATE pending_actions SET status = ? WHERE id = ?').run('approved', id);
  return { ok: true, message: execution.message };
}

async function manageOperationalCommand(decision: string, id: string): Promise<{ ok: boolean; message: string }> {
  if (!id) return { ok: false, message: 'id é obrigatório' };
  const normalized = decision.trim().toLowerCase();
  if (!['retry', 'cancel'].includes(normalized)) {
    return { ok: false, message: 'decisão inválida' };
  }

  const queueItem = sqlite.prepare(`
    SELECT id, status
    FROM operational_queue
    WHERE id = ?
  `).get(id) as { id: string; status: string } | undefined;

  if (!queueItem) {
    return { ok: false, message: 'comando operacional não encontrado' };
  }

  if (normalized === 'cancel') {
    sqlite.prepare(`
      UPDATE operational_queue
      SET status = 'cancelled', updated_at = ?
      WHERE id = ?
    `).run(new Date().toISOString(), id);
    return { ok: true, message: 'Comando operacional cancelado.' };
  }

  sqlite.prepare(`
    UPDATE operational_queue
    SET status = 'queued', updated_at = ?, last_error = ''
    WHERE id = ?
  `).run(new Date().toISOString(), id);
  return executeOperationalCommand(id);
}

async function manageStateSuggestion(decision: string, id: string): Promise<{ ok: boolean; message: string }> {
  if (!id) return { ok: false, message: 'id é obrigatório' };
  const normalized = decision.trim().toLowerCase();
  if (!['apply', 'dismiss'].includes(normalized)) {
    return { ok: false, message: 'decisão inválida' };
  }

  const suggestion = sqlite.prepare(`
    SELECT id, remote_jid, suggested_state
    FROM state_suggestions
    WHERE id = ? AND status = 'pending'
  `).get(id) as { id: string; remote_jid: string; suggested_state: string } | undefined;

  if (!suggestion) return { ok: false, message: 'sugestão não encontrada' };

  if (normalized === 'dismiss') {
    sqlite.prepare(`UPDATE state_suggestions SET status = 'dismissed', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), id);
    return { ok: true, message: 'Sugestão de estado dispensada.' };
  }

  saveLongTermMemory(suggestion.remote_jid, { currentState: suggestion.suggested_state });
  sqlite.prepare(`UPDATE state_suggestions SET status = 'applied', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), id);
  return { ok: true, message: 'Sugestão aplicada ao estado manual.' };
}

async function sendAssistantMenu(remoteJid: string) {
  if (!sock) return;

  const buttons = [
    { buttonId: 'assistant_notes', buttonText: { displayText: 'Anotar' }, type: 1 },
    { buttonId: 'assistant_tasks', buttonText: { displayText: 'Tarefas' }, type: 1 },
    { buttonId: 'assistant_reminders', buttonText: { displayText: 'Lembretes' }, type: 1 },
  ];

  await sock.sendMessage(remoteJid, {
    text: 'Menu do Chico.\n\nSe os botões não aparecerem, envie: ajuda',
    footer: 'Chico',
    buttons,
  } as any);
}

async function runReminderCheck() {
  if (!sock) return;

  const now = Date.now();

  for (const actualJid of listAssistantStoreKeys()) {
    const store = loadAssistantStore(actualJid);
    let changed = false;

    for (const reminder of store.reminders) {
      if (reminder.sent) continue;
      const dueAt = new Date(reminder.dueAt).getTime();
      if (Number.isNaN(dueAt) || dueAt > now) continue;

      await sock.sendMessage(actualJid, {
        text: `Lembrete: ${reminder.text}\n\nAgendado para ${formatDateTime(reminder.dueAt)}.`,
      });
      reminder.sent = true;
      changed = true;
    }

    for (const appointment of store.appointments || []) {
      if (appointment.done) continue;
      const dueAt = new Date(appointment.dueAt).getTime();
      if (Number.isNaN(dueAt) || dueAt > now) continue;

      await sock.sendMessage(actualJid, {
        text: `Agenda: ${appointment.text}\n\nMarcado para ${formatDateTime(appointment.dueAt)}.`,
      });
      appointment.done = true;
      changed = true;
    }

    for (const followUp of store.followUps || []) {
      if (followUp.done) continue;
      const dueAt = new Date(followUp.dueAt).getTime();
      if (Number.isNaN(dueAt) || dueAt > now) continue;

      await sock.sendMessage(actualJid, {
        text: `Follow-up pendente: ${followUp.text}\n\nPrevisto para ${formatDateTime(followUp.dueAt)}.`,
      });
      followUp.done = true;
      changed = true;
    }

    if (changed) {
      saveAssistantStore(actualJid, store);
    }
  }
}

async function runPendingHealthCheck() {
  if (!sock) return;
  for (const remoteJid of listAssistantStoreKeys()) {
    const store = loadAssistantStore(remoteJid);
    const overdue = findOverduePendingItems(store);
    if (!overdue.length) continue;
    const message = [
      'Pendências vencidas detectadas:',
      ...overdue.slice(0, 8).map((item) => `- ${item.type}: ${item.text} | ${formatShortDateTime(item.dueAt)}`),
      '',
      suggestNextAction(store),
    ].join('\n');
    await sock.sendMessage(remoteJid, { text: message });
    logSystemAlert({
      alertType: 'pending_overdue',
      status: 'warn',
      detail: `Pendências vencidas detectadas para ${remoteJid}.`,
      metadata: { count: overdue.length, remoteJid },
    });
  }
}

async function runStateSuggestionCheck() {
  if (!sock) return;

  for (const remoteJid of listAssistantStoreKeys()) {
    const store = loadAssistantStore(remoteJid);
    const result = upsertStateSuggestion(remoteJid, store);
    if (!result.created || !result.suggestion) continue;

    await sock.sendMessage(remoteJid, {
      text: [
        'O Chico detectou uma mudança de fase no seu dia.',
        `Estado manual: ${result.suggestion.manual_state || 'não definido'}`,
        `Estado percebido: ${result.suggestion.derived_state}`,
        `Sugestão: ${result.suggestion.suggested_state}`,
        '',
        'Se fizer sentido, aplique isso no painel.',
      ].join('\n'),
    });

    logSystemAlert({
      alertType: 'state_suggestion',
      status: 'ok',
      detail: `Sugestão de estado criada para ${remoteJid}.`,
      metadata: { remoteJid, suggestionId: result.suggestion.id },
    });
  }
}

async function runProactivePriorityCheck() {
  if (!sock) return;

  for (const remoteJid of listAssistantStoreKeys()) {
    const store = loadAssistantStore(remoteJid);
    const decision = shouldSendProactiveNudge(remoteJid, store);
    if (!decision.shouldSend || !decision.message) continue;

    await sock.sendMessage(remoteJid, { text: decision.message });
    proactiveNudgeCooldownByJid.set(remoteJid, Date.now());
    logSystemAlert({
      alertType: 'proactive_nudge',
      status: decision.urgency === 'critica' ? 'warn' : 'ok',
      detail: `Nudge proativo enviado para ${remoteJid}.`,
      metadata: {
        remoteJid,
        urgency: decision.urgency || 'media',
      },
    });
  }
}

async function runScheduledJobs() {
  if (!sock) return;
  const now = new Date();
  const todayKey = now.toISOString().slice(0, 10);

  for (const remoteJid of listAssistantStoreKeys()) {
    const store = loadAssistantStore(remoteJid);
    let changed = false;

    for (const job of store.scheduler || []) {
      if (!job.enabled) continue;
      if (job.hour !== now.getHours() || job.minute !== now.getMinutes()) continue;
      const lastRunKey = job.lastRunAt?.slice(0, 10);
      if (lastRunKey === todayKey) continue;

      if (job.jobType === 'daily_summary') {
        await sock.sendMessage(remoteJid, { text: buildTodaySummary(store) });
      } else if (job.jobType === 'pending_check') {
        const overdue = findOverduePendingItems(store);
        if (overdue.length) {
          await sock.sendMessage(remoteJid, {
            text: [
              'Checagem automática de pendências:',
              ...overdue.slice(0, 8).map((item) => `- ${item.type}: ${item.text} | ${formatShortDateTime(item.dueAt)}`),
            ].join('\n'),
          });
        }
      } else if (job.jobType === 'custom_alert') {
        await sock.sendMessage(remoteJid, {
          text: `Alerta agendado: ${job.text || 'sem texto configurado'}`,
        });
      }

      job.lastRunAt = new Date().toISOString();
      changed = true;
      logSystemAlert({
        alertType: 'scheduled_job',
        status: 'ok',
        detail: `Job ${job.jobType} executado para ${remoteJid}.`,
        metadata: { remoteJid, jobId: job.id },
      });
    }

    if (changed) {
      saveAssistantStore(remoteJid, store);
    }
  }
}

const aiConfig = loadAIConfig(process.env);
const GEMINI_API_KEY = aiConfig.geminiApiKey;
const GEMINI_MODEL = aiConfig.geminiModel;
const GEMINI_ENABLED = GEMINI_API_KEY !== '';
const CHATGPT_API_KEY = aiConfig.chatgptApiKey;
const CHATGPT_MODEL = aiConfig.chatgptModel;
const CHATGPT_ENABLED = CHATGPT_API_KEY !== '';
const OPENROUTER_API_KEY = aiConfig.openRouterApiKey;
const OPENROUTER_MODEL = aiConfig.openRouterModel;
const OPENROUTER_BASE_URL = aiConfig.openRouterBaseUrl;
const OPENROUTER_ENABLED = OPENROUTER_API_KEY !== '' && OPENROUTER_MODEL !== '';
const OLLAMA_BASE_URL = aiConfig.ollamaBaseUrl;
const OLLAMA_MODEL = aiConfig.ollamaModel;
const OLLAMA_ENABLED = OLLAMA_BASE_URL !== '' && OLLAMA_MODEL !== '';
const AI_FREE_MODE = aiConfig.freeModeEnabled;
const AI_FALLBACK_ORDER = aiConfig.freeModeOrder;
const OPENAI_TRANSCRIPTION_MODEL = aiConfig.openaiTranscriptionModel;
const OPENAI_TTS_MODEL = aiConfig.openaiTtsModel;
const OPENAI_TTS_VOICE = aiConfig.openaiTtsVoice;
const lastEffectiveAIProviderByJid = new Map<string, string>();

function ensureAuthDir() {
  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }
}

function clearSocketTimers() {
  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
    reconnectTimeout = null;
  }
  if (reminderInterval) {
    clearInterval(reminderInterval);
    reminderInterval = null;
  }
  if (automationInterval) {
    clearInterval(automationInterval);
    automationInterval = null;
  }
}

function removeQrArtifacts() {
  try {
    if (fs.existsSync(qrSvgFile)) fs.unlinkSync(qrSvgFile);
  } catch {}
  try {
    if (fs.existsSync(qrTextFile)) fs.unlinkSync(qrTextFile);
  } catch {}
}

async function closeCurrentSocket(reason: string) {
  clearSocketTimers();
  const currentSock: any = sock;
  sock = null;
  botConnectionState = 'closed';

  try {
    currentSock?.end?.(new Error(reason));
  } catch {}
  try {
    currentSock?.ws?.close?.();
  } catch {}
}

async function manageWhatsAppConnection(action: string): Promise<{ ok: boolean; message: string }> {
  const command = String(action || '').trim().toLowerCase();

  if (command === 'disconnect') {
    const policy = evaluatePolicy(getAutonomyLevel(), 'ops_restart');
    if (!policy.allowed || policy.requiresConfirmation) {
      const pendingActionId = enqueuePendingAction({ actionKey: command, category: 'ops_restart', payload: { command } });
      logPolicyDecision({ category: 'ops_restart', ...policy, metadata: { command }, pendingActionId });
      return { ok: false, message: buildPolicyActionMessage(policy, pendingActionId) };
    }
    logPolicyDecision({ category: 'ops_restart', ...policy, metadata: { command } });
    skipReconnectOnNextClose = true;
    await closeCurrentSocket('manual_disconnect');
    return { ok: true, message: 'WhatsApp desconectado. A sessão foi preservada.' };
  }

  if (command === 'restart') {
    const policy = evaluatePolicy(getAutonomyLevel(), 'ops_restart');
    if (!policy.allowed || policy.requiresConfirmation) {
      const pendingActionId = enqueuePendingAction({ actionKey: command, category: 'ops_restart', payload: { command } });
      logPolicyDecision({ category: 'ops_restart', ...policy, metadata: { command }, pendingActionId });
      return { ok: false, message: buildPolicyActionMessage(policy, pendingActionId) };
    }
    logPolicyDecision({ category: 'ops_restart', ...policy, metadata: { command } });
    skipReconnectOnNextClose = true;
    await closeCurrentSocket('manual_restart');
    botConnectionState = 'starting';
    setTimeout(() => {
      startSocket().catch((error) => console.error('Erro ao reiniciar socket manualmente:', error));
    }, 500);
    return { ok: true, message: 'Reinício do WhatsApp solicitado.' };
  }

  if (command === 'reset-session') {
    const policy = evaluatePolicy(getAutonomyLevel(), 'session_reset');
    if (!policy.allowed || policy.requiresConfirmation) {
      const pendingActionId = enqueuePendingAction({ actionKey: command, category: 'session_reset', payload: { command } });
      logPolicyDecision({ category: 'session_reset', ...policy, metadata: { command }, pendingActionId });
      return { ok: false, message: buildPolicyActionMessage(policy, pendingActionId) };
    }
    logPolicyDecision({ category: 'session_reset', ...policy, metadata: { command } });
    skipReconnectOnNextClose = true;
    await closeCurrentSocket('manual_reset_session');
    removeQrArtifacts();
    lastQrGeneratedAt = '';
    try {
      fs.rmSync(authDir, { recursive: true, force: true });
    } catch (error) {
      return { ok: false, message: `Falha ao remover sessão: ${(error as Error).message}` };
    }
    ensureAuthDir();
    botConnectionState = 'starting';
    setTimeout(() => {
      startSocket().catch((error) => console.error('Erro ao recriar socket após reset de sessão:', error));
    }, 500);
    return { ok: true, message: 'Sessão removida. O Chico vai gerar um novo QR.' };
  }

  return { ok: false, message: 'Ação de WhatsApp inválida.' };
}

async function triggerN8nFlow(input: {
  remoteJid: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
}) {
  return triggerN8nFlowAdapter({
    webhookUrl: N8N_WEBHOOK_URL,
    remoteJid: input.remoteJid,
    text: input.text,
    provider: input.provider,
  });
}

async function triggerBotAlert(event: string, status: string, detail: string, metadata?: Record<string, unknown>) {
  try {
    const result = await triggerN8nAlertAdapter({
      webhookUrl: N8N_ALERT_WEBHOOK_URL,
      event,
      status,
      detail,
      metadata,
    });
    if (!result.ok) {
      console.log(`⚠️ Alerta n8n não enviado: ${result.message}`);
    }
  } catch (error) {
    console.error('⚠️ Erro ao enviar alerta para n8n:', error);
  }
}

async function triggerDailyBriefing(input: {
  remoteJid: string;
  briefingType: 'morning' | 'night';
  summaryText: string;
  payload: Record<string, unknown>;
}) {
  const webhookUrl = input.briefingType === 'morning'
    ? N8N_MORNING_WEBHOOK_URL
    : N8N_NIGHT_WEBHOOK_URL;

  try {
    const result = await triggerN8nBriefingAdapter({
      webhookUrl,
      remoteJid: input.remoteJid,
      briefingType: input.briefingType,
      summaryText: input.summaryText,
      payload: input.payload,
    });
    if (!result.ok) {
      console.log(`⚠️ Briefing n8n não enviado: ${result.message}`);
    }
  } catch (error) {
    console.error('⚠️ Erro ao enviar briefing para n8n:', error);
  }
}

async function triggerOrderWorkflow(input: {
  remoteJid: string;
  product: string;
  amount?: number;
  details?: string;
  rawText: string;
}) {
  const policy = evaluatePolicy(getAutonomyLevel(), 'financial_flow');
  if (!policy.allowed || policy.requiresConfirmation) {
    const pendingActionId = enqueuePendingAction({ actionKey: 'order_workflow', category: 'financial_flow', payload: input });
    logPolicyDecision({ category: 'financial_flow', ...policy, metadata: { remoteJid: input.remoteJid, product: input.product }, pendingActionId });
    return {
      ok: false,
      message: buildPolicyActionMessage(policy, pendingActionId),
      responseBody: '',
    };
  }
  logPolicyDecision({ category: 'financial_flow', ...policy, metadata: { remoteJid: input.remoteJid, product: input.product } });
  return triggerN8nOrderAdapter({
    webhookUrl: N8N_ORDER_WEBHOOK_URL,
    remoteJid: input.remoteJid,
    provider: getCurrentAIProvider(),
    order: {
      product: input.product,
      amount: input.amount,
      details: input.details,
      rawText: input.rawText,
    },
  });
}

async function executeOpenHandsTask(input: {
  remoteJid: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
}) {
  const policy = evaluatePolicy(getAutonomyLevel(), 'dev_execution');
  if (!policy.allowed || policy.requiresConfirmation) {
    const pendingActionId = enqueuePendingAction({ actionKey: 'dev_execution', category: 'dev_execution', payload: { remoteJid: input.remoteJid, text: input.text } });
    logPolicyDecision({ category: 'dev_execution', ...policy, metadata: { remoteJid: input.remoteJid, text: input.text.slice(0, 120) }, pendingActionId });
    return {
      ok: false,
      reply: buildPolicyActionMessage(policy, pendingActionId),
      preview: { lane: 'general-dev' as const, actions: ['aguardando nível maior de autonomia'], status: 'integrating' as const },
    };
  }
  logPolicyDecision({ category: 'dev_execution', ...policy, metadata: { remoteJid: input.remoteJid, text: input.text.slice(0, 120) } });
  const liveDiagnostics = await buildOpenHandsLiveDiagnostics();
  const result = await executeOpenHandsTaskAdapter({
    remoteJid: input.remoteJid,
    text: input.text,
    provider: input.provider,
    webhookUrl: OPENHANDS_WEBHOOK_URL,
    diagnostics: liveDiagnostics,
    processWithChatGPT,
    processWithGemini,
  });
  logExecution({
    remoteJid: input.remoteJid,
    toolKind: 'webhook',
    commandName: `openhands-${OPENHANDS_WEBHOOK_URL ? 'webhook' : 'fallback'}`,
    status: result.ok ? 'ok' : 'error',
    inputSummary: input.text,
    outputSummary: [
      `lane=${result.preview.lane}`,
      `actions=${result.preview.actions.join(',')}`,
      result.reply || '[sem resposta]',
    ].join('\n'),
  });
  return result;
}

function getOpenClawContext(remoteJid: string): OpenClawPersonalContext {
  const store = loadAssistantStore(remoteJid);
  return {
    mode: getAssistantMode(remoteJid),
    pendingTasks: store.tasks.filter((item) => !item.done).slice(0, 8).map((item) => ({ id: item.id, text: item.text })),
    todayAppointments: (store.appointments || [])
      .filter((item) => !item.done && isSameLocalDay(item.dueAt))
      .slice(0, 8)
      .map((item) => ({ id: item.id, text: item.text, dueAt: item.dueAt })),
    openReminders: store.reminders
      .filter((item) => !item.sent)
      .slice(0, 8)
      .map((item) => ({ id: item.id, text: item.text, dueAt: item.dueAt })),
    openFinances: (store.finances || [])
      .filter((item) => !item.paid && (item.kind === 'pagar' || item.kind === 'receber'))
      .slice(0, 8)
      .map((item) => ({ id: item.id, kind: item.kind, amount: item.amount, note: item.note })),
  };
}

async function executeOpenClawTask(input: {
  remoteJid: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
  personalContext: OpenClawPersonalContext;
}) {
  const result = await executeOpenClawTaskAdapter({
    remoteJid: input.remoteJid,
    text: input.text,
    provider: input.provider,
    webhookUrl: OPENCLAW_WEBHOOK_URL,
    personalContext: input.personalContext,
    processWithChatGPT,
    processWithGemini,
  });
  logExecution({
    remoteJid: input.remoteJid,
    toolKind: 'webhook',
    commandName: `openclaw-${OPENCLAW_WEBHOOK_URL ? 'webhook' : 'fallback'}`,
    status: result.ok ? 'ok' : 'error',
    inputSummary: input.text,
    outputSummary: [
      `intent=${result.preview.intent}`,
      `capabilities=${result.preview.capabilities.join(',')}`,
      `mode=${input.personalContext.mode}`,
      result.reply || '[sem resposta]',
    ].join('\n'),
  });
  return result;
}

async function executeCrewAITask(input: {
  remoteJid: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
}) {
  const result = await executeCrewAITaskAdapter({
    remoteJid: input.remoteJid,
    text: input.text,
    provider: input.provider,
    webhookUrl: CREWAI_WEBHOOK_URL,
    processWithChatGPT,
    processWithGemini,
  });
  logExecution({
    remoteJid: input.remoteJid,
    toolKind: 'webhook',
    commandName: `crewai-${result.source}`,
    status: result.ok ? 'ok' : 'error',
    inputSummary: input.text,
    outputSummary: [
      `heading=${result.heading}`,
      `specialists=${result.preview.specialists.join(',')}`,
      `objective=${result.preview.objective}`,
      result.sources.length ? `sources=${result.sources.join(' | ')}` : 'sources=none',
      result.webhookError ? `webhookError=${result.webhookError}` : '',
      result.reply || '[sem resposta]',
    ].filter(Boolean).join('\n'),
  });
  return result;
}

async function runPm2HealthCheck() {
  try {
    const { stdout } = await execFileAsync('pm2', ['jlist']);
    const parsed = JSON.parse(stdout || '[]');
    const processes = Array.isArray(parsed) ? parsed : [];
    const unhealthy = processes
      .map((item: any) => ({
        name: String(item?.name || 'unknown'),
        pm_id: Number(item?.pm_id || 0),
        status: String(item?.pm2_env?.status || 'unknown'),
        restarts: Number(item?.pm2_env?.restart_time || 0),
      }))
      .filter((item) => item.status !== 'online');

    if (!unhealthy.length) {
      lastPm2AlertKey = '';
      return;
    }

    const alertKey = unhealthy.map((item) => `${item.pm_id}:${item.status}:${item.restarts}`).join('|');
    if (alertKey === lastPm2AlertKey) return;
    lastPm2AlertKey = alertKey;

    const result = await triggerN8nPm2AlertAdapter({
      webhookUrl: N8N_PM2_WEBHOOK_URL,
      status: 'unhealthy',
      detail: `Foram detectados ${unhealthy.length} processos PM2 fora de online.`,
      processes: unhealthy,
    });

    if (!result.ok) {
      console.log(`⚠️ Alerta PM2 n8n não enviado: ${result.message}`);
    }
  } catch (error) {
    console.error('⚠️ Erro ao verificar saúde do PM2:', error);
  }
}

async function buildOpenHandsLiveDiagnostics() {
  const base = buildOperationalHealthSummary();

  let pm2Processes: Array<{ name: string; status: string; restarts: number; pm_id: number }> = [];
  try {
    const { stdout } = await execFileAsync('pm2', ['jlist']);
    const parsed = JSON.parse(stdout || '[]');
    const processes = Array.isArray(parsed) ? parsed : [];
    pm2Processes = processes.slice(0, 8).map((item: any) => ({
      name: String(item?.name || 'unknown'),
      status: String(item?.pm2_env?.status || 'unknown'),
      restarts: Number(item?.pm2_env?.restart_time || 0),
      pm_id: Number(item?.pm_id || 0),
    }));
  } catch {}

  let chicoLogs = '';
  let n8nLogs = '';
  try {
    chicoLogs = (await readLogsForTool('chico', 25)).output.slice(-2500);
  } catch {}
  try {
    n8nLogs = (await readLogsForTool('n8n-local', 25)).output.slice(-2500);
  } catch {}

  return {
    ...base,
    pm2Processes,
    chicoLogs,
    n8nLogs,
    autoChecksRan: [
      'pm2 jlist',
      'pm2 logs chico --lines 25',
      'pm2 logs n8n-local --lines 25',
    ],
  };
}

// Inicializar Gemini se a API key estiver configurada
let genAI: GoogleGenerativeAI | null = null;
let geminiModel: any = null;

if (GEMINI_ENABLED) {
  try {
    genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    geminiModel = genAI.getGenerativeModel({ model: GEMINI_MODEL });
    console.log('✅ Gemini AI inicializado com sucesso!');
  } catch (error) {
    console.error('❌ Erro ao inicializar Gemini:', error);
  }
} else {
  console.log('⚠️  Gemini AI não configurado. Configure GEMINI_API_KEY para habilitar.');
}

// Inicializar ChatGPT se a API key estiver configurada
let openaiClient: OpenAI | null = null;

if (CHATGPT_ENABLED) {
  try {
    openaiClient = new OpenAI({ apiKey: CHATGPT_API_KEY });
    console.log('✅ ChatGPT inicializado com sucesso!');
  } catch (error) {
    console.error('❌ Erro ao inicializar ChatGPT:', error);
  }
} else {
  console.log('⚠️  ChatGPT não configurado. Configure CHATGPT_API_KEY para habilitar.');
}

const { processWithChatGPT, processWithGemini, processWithFreeMode } = createAIChatHandlers({
  chatgptEnabled: CHATGPT_ENABLED,
  geminiEnabled: GEMINI_ENABLED,
  openRouterEnabled: OPENROUTER_ENABLED,
  ollamaEnabled: OLLAMA_ENABLED,
  freeModeEnabled: AI_FREE_MODE,
  chatgptModel: CHATGPT_MODEL,
  geminiModel: GEMINI_MODEL,
  openRouterModel: OPENROUTER_MODEL,
  openRouterBaseUrl: OPENROUTER_BASE_URL,
  openRouterApiKey: OPENROUTER_API_KEY,
  ollamaBaseUrl: OLLAMA_BASE_URL,
  ollamaModel: OLLAMA_MODEL,
  freeModeOrder: AI_FALLBACK_ORDER,
  openaiClient,
  geminiModelClient: geminiModel,
  wait,
  loadChatHistory,
  saveChatHistory,
  getDeveloperSystemPrompt,
  getEffectiveMode,
  getModeInstruction,
});

function hasAnyConfiguredAIProvider(): boolean {
  return CHATGPT_ENABLED || GEMINI_ENABLED || OPENROUTER_ENABLED || OLLAMA_ENABLED;
}

function buildInteractionProviderLabel(selectedProvider: string, effectiveProvider?: string): string {
  if (!effectiveProvider || effectiveProvider === selectedProvider) return selectedProvider;
  return `${selectedProvider} -> ${effectiveProvider}`;
}

function getProcessingProviderLabel(): string {
  if (isFreeModeEnabled()) {
    return AI_FALLBACK_ORDER.join(' -> ');
  }
  return getCurrentProviderLabel();
}

async function processWithConfiguredAI(textMessage: string, remoteJid: string): Promise<{ reply: string | null; effectiveProvider: string | null }> {
  if (isFreeModeEnabled()) {
    const freeModeResult = await processWithFreeMode(textMessage, remoteJid);
    if (freeModeResult.reply) {
      if (freeModeResult.effectiveProvider) {
        lastEffectiveAIProviderByJid.set(remoteJid, freeModeResult.effectiveProvider);
      }
      return { reply: freeModeResult.reply, effectiveProvider: freeModeResult.effectiveProvider };
    }
  }

  const provider = getCurrentAIProvider();
  if (provider === 'chatgpt') {
    lastEffectiveAIProviderByJid.set(remoteJid, 'chatgpt');
    return { reply: await processWithChatGPT(textMessage, remoteJid), effectiveProvider: 'chatgpt' };
  }
  lastEffectiveAIProviderByJid.set(remoteJid, 'gemini');
  return { reply: await processWithGemini(textMessage, remoteJid), effectiveProvider: 'gemini' };
}

async function processWithPreferredAIReply(textMessage: string, remoteJid: string): Promise<string | null> {
  const result = await processWithConfiguredAI(textMessage, remoteJid);
  return result.reply;
}

async function convertOggToMp3(inputPath: string, outputPath: string): Promise<void> {
  await execFileAsync('ffmpeg', ['-y', '-i', inputPath, '-vn', '-ar', '16000', '-ac', '1', outputPath]);
}

async function convertMp3ToOpus(inputPath: string, outputPath: string): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    inputPath,
    '-c:a',
    'libopus',
    '-b:a',
    '48k',
    '-vbr',
    'on',
    '-compression_level',
    '10',
    outputPath,
  ]);
}

async function transcribeAudioBuffer(audioBuffer: Buffer): Promise<string | null> {
  if (!openaiClient) return null;

  const sourcePath = getTempFilePath('incoming-audio', 'ogg');
  const convertedPath = getTempFilePath('incoming-audio', 'mp3');

  try {
    fs.writeFileSync(sourcePath, audioBuffer);
    await convertOggToMp3(sourcePath, convertedPath);

    const transcription = await openaiClient.audio.transcriptions.create({
      file: fs.createReadStream(convertedPath),
      model: OPENAI_TRANSCRIPTION_MODEL,
      language: 'pt',
    });

    return transcription.text?.trim() || null;
  } catch (error) {
    console.error('❌ Erro ao transcrever áudio:', error);
    return null;
  } finally {
    try { fs.unlinkSync(sourcePath); } catch {}
    try { fs.unlinkSync(convertedPath); } catch {}
  }
}

async function synthesizeSpeech(text: string): Promise<Buffer | null> {
  if (!openaiClient) return null;

  const sourcePath = getTempFilePath('assistant-voice', 'mp3');
  const convertedPath = getTempFilePath('assistant-voice', 'ogg');

  try {
    const speech = await openaiClient.audio.speech.create({
      model: OPENAI_TTS_MODEL,
      voice: OPENAI_TTS_VOICE as any,
      input: text.slice(0, 4000),
    });

    fs.writeFileSync(sourcePath, Buffer.from(await speech.arrayBuffer()));
    await convertMp3ToOpus(sourcePath, convertedPath);
    return fs.readFileSync(convertedPath);
  } catch (error) {
    console.error('❌ Erro ao gerar áudio da resposta:', error);
    return null;
  } finally {
    try { fs.unlinkSync(sourcePath); } catch {}
    try { fs.unlinkSync(convertedPath); } catch {}
  }
}

async function generateImageAsset(remoteJid: string, prompt: string): Promise<{ message: string; filePath?: string }> {
  if (!openaiClient) {
    throw new Error('Geração de imagem precisa de OPENAI_API_KEY ou CHATGPT_API_KEY.');
  }

  const response: any = await openaiClient.images.generate({
    model: OPENAI_IMAGE_MODEL,
    prompt,
    size: '1024x1024',
  } as any);

  const item = response?.data?.[0];
  const filePath = getTempFilePath('generated-image', 'png');

  if (item?.b64_json) {
    fs.writeFileSync(filePath, Buffer.from(item.b64_json, 'base64'));
  } else if (item?.url) {
    const imageResponse = await fetch(item.url);
    const arrayBuffer = await imageResponse.arrayBuffer();
    fs.writeFileSync(filePath, Buffer.from(arrayBuffer));
  } else {
    throw new Error('Provider não retornou imagem.');
  }

  const message = [
    `Imagem gerada com ${OPENAI_IMAGE_MODEL}.`,
    `Prompt: ${prompt.slice(0, 240)}`,
  ].join('\n');
  logExecution({ remoteJid, toolKind: 'image', commandName: 'generate', status: 'ok', inputSummary: prompt, outputSummary: message });
  return { message, filePath };
}

function extractFirstUrl(text: string): string | null {
  const match = text.match(/https?:\/\/\S+/i);
  return match ? match[0].replace(/[),.;]+$/, '') : null;
}

function safeParseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function formatRegisteredToolData(data: unknown): string {
  if (data == null) return '';
  if (typeof data === 'string') return data;
  try {
    const serialized = JSON.stringify(data, null, 2);
    return serialized.length > 3500 ? `${serialized.slice(0, 3500)}\n...` : serialized;
  } catch {
    return String(data);
  }
}

function parseRegisteredToolInvocation(raw: string): { name: string; input: Record<string, unknown> } | null {
  const trimmed = raw.trim();
  const normalized = trimmed.toLowerCase();

  if (normalized.startsWith('tool ')) {
    const payload = trimmed.slice(5).trim();
    const [namePart, jsonPart] = payload.split('||').map((part) => part?.trim());
    if (!namePart) return null;
    const parsed = jsonPart ? safeParseJsonObject(jsonPart) : {};
    if (jsonPart && !parsed) return null;
    return {
      name: namePart,
      input: parsed || {},
    };
  }

  if (normalized.startsWith('repo listar')) {
    const root = trimmed.slice('repo listar'.length).trim();
    return { name: 'repo_list', input: root ? { root } : {} };
  }

  if (normalized.startsWith('repo buscar')) {
    const payload = trimmed.slice('repo buscar'.length).trim();
    const [query, root] = payload.split('||').map((part) => part?.trim());
    if (!query) return null;
    return { name: 'repo_search', input: root ? { query, root } : { query } };
  }

  if (normalized.startsWith('arquivo ler ')) {
    const pathValue = trimmed.slice('arquivo ler '.length).trim();
    if (!pathValue) return null;
    return { name: 'file_read', input: { path: pathValue } };
  }

  if (normalized.startsWith('arquivo listar')) {
    const root = trimmed.slice('arquivo listar'.length).trim();
    return { name: 'repo_list', input: root ? { root } : {} };
  }

  if (normalized.startsWith('arquivo escrever ')) {
    const payload = trimmed.slice('arquivo escrever '.length).trim();
    const [pathValue, content] = payload.split('||').map((part) => part?.trim());
    if (!pathValue || content == null || content === '') return null;
    return { name: 'file_write', input: { path: pathValue, content } };
  }

  if (normalized.startsWith('terminal ')) {
    const payload = trimmed.slice('terminal '.length).trim();
    if (!payload) return null;
    return { name: 'terminal_run', input: { command: payload } };
  }

  if (normalized === 'db tabelas') {
    return { name: 'db_tables', input: {} };
  }

  if (normalized.startsWith('db schema ')) {
    const table = trimmed.slice('db schema '.length).trim();
    if (!table) return null;
    return { name: 'db_schema', input: { table } };
  }

  if (normalized.startsWith('db query ')) {
    const sql = trimmed.slice('db query '.length).trim();
    if (!sql) return null;
    return { name: 'db_query', input: { sql } };
  }

  if (normalized.startsWith('http ')) {
    const payload = trimmed.slice(5).trim();
    const [methodPart, ...rest] = payload.split(' ');
    const method = methodPart?.toUpperCase();
    if (!method || (method !== 'GET' && method !== 'POST')) return null;
    const remainder = rest.join(' ').trim();
    const [url, body] = remainder.split('||').map((part) => part?.trim());
    if (!url) return null;
    return method === 'POST'
      ? { name: 'http_request', input: { method, url, ...(body ? { body } : {}) } }
      : { name: 'http_request', input: { method, url } };
  }

  if (normalized.startsWith('webhook ')) {
    const payload = trimmed.slice('webhook '.length).trim();
    const [url, body] = payload.split('||').map((part) => part?.trim());
    if (!url || !body) return null;
    return { name: 'webhook_call', input: { url, body } };
  }

  if (normalized.startsWith('ssh ')) {
    const payload = trimmed.slice(4).trim();
    const [host, command] = payload.split('||').map((part) => part?.trim());
    if (!host) return null;
    return { name: 'ssh_exec', input: { host, command: command || 'pwd' } };
  }

  if (normalized.startsWith('servidor status ')) {
    const host = trimmed.slice('servidor status '.length).trim();
    if (!host) return null;
    return { name: 'ssh_exec', input: { host, command: 'pm2 status' } };
  }

  if (normalized.startsWith('servidor logs ')) {
    const [host, processName, linesRaw] = trimmed.slice('servidor logs '.length).split('||').map((part) => part?.trim());
    if (!host) return null;
    const lines = /^\d+$/.test(linesRaw || '') ? linesRaw : '200';
    const command = `pm2 logs${processName ? ` ${processName}` : ''} --lines ${lines}`;
    return { name: 'ssh_exec', input: { host, command } };
  }

  if (normalized.startsWith('servidor describe ')) {
    const [host, processName] = trimmed.slice('servidor describe '.length).split('||').map((part) => part?.trim());
    if (!host || !processName) return null;
    return { name: 'ssh_exec', input: { host, command: `pm2 describe ${processName}` } };
  }

  if (normalized.startsWith('servidor restart ')) {
    const [host, processName] = trimmed.slice('servidor restart '.length).split('||').map((part) => part?.trim());
    if (!host || !processName) return null;
    return { name: 'ssh_exec', input: { host, command: `pm2 restart ${processName}` } };
  }

  if (normalized.startsWith('servidor comando ')) {
    const [host, command] = trimmed.slice('servidor comando '.length).split('||').map((part) => part?.trim());
    if (!host || !command) return null;
    return { name: 'ssh_exec', input: { host, command } };
  }

  if (normalized.startsWith('servidor arquivo ler ')) {
    const [host, remotePath] = trimmed.slice('servidor arquivo ler '.length).split('||').map((part) => part?.trim());
    if (!host || !remotePath) return null;
    return { name: 'ssh_exec', input: { host, command: `cat ${remotePath}` } };
  }

  if (normalized.startsWith('servidor disk ')) {
    const host = trimmed.slice('servidor disk '.length).trim();
    if (!host) return null;
    return { name: 'ssh_exec', input: { host, command: 'df' } };
  }

  if (normalized.startsWith('servidor memoria ') || normalized.startsWith('servidor memory ')) {
    const host = trimmed.slice(normalized.startsWith('servidor memoria ') ? 'servidor memoria '.length : 'servidor memory '.length).trim();
    if (!host) return null;
    return { name: 'ssh_exec', input: { host, command: 'free' } };
  }

  if (normalized.startsWith('servidor uptime ')) {
    const host = trimmed.slice('servidor uptime '.length).trim();
    if (!host) return null;
    return { name: 'ssh_exec', input: { host, command: 'uptime' } };
  }

  if (normalized === 'logs' || normalized.startsWith('logs ')) {
    const payload = trimmed.slice(4).trim();
    const [target, linesRaw] = payload.split('||').map((part) => part?.trim());
    const lines = linesRaw ? Number(linesRaw) : undefined;
    return {
      name: 'terminal_read_logs',
      input: {
        ...(target ? { target } : {}),
        ...(Number.isFinite(lines) ? { lines } : {}),
      },
    };
  }

  if (normalized.startsWith('n8n run ')) {
    const payload = trimmed.slice('n8n run '.length).trim();
    const [workflow, jsonPart] = payload.split('||').map((part) => part?.trim());
    if (!workflow) return null;
    const parsed = jsonPart ? safeParseJsonObject(jsonPart) : undefined;
    if (jsonPart && !parsed) return null;
    return {
      name: 'n8n_workflow_run',
      input: parsed ? { workflow, payload: parsed } : { workflow },
    };
  }

  if (normalized === 'git status') {
    return { name: 'git_status', input: {} };
  }

  if (normalized === 'git diff' || normalized === 'git diff unstaged') {
    return { name: 'git_diff', input: {} };
  }

  if (normalized === 'git diff staged') {
    return { name: 'git_diff', input: { staged: true } };
  }

  if (normalized === 'git log') {
    return { name: 'git_log', input: {} };
  }

  if (normalized.startsWith('git log ')) {
    const limit = Number(trimmed.slice('git log '.length).trim());
    return { name: 'git_log', input: Number.isFinite(limit) ? { limit } : {} };
  }

  if (normalized.startsWith('git commit ')) {
    const message = trimmed.slice('git commit '.length).trim();
    if (!message) return null;
    return { name: 'git_commit', input: { message } };
  }

  if (normalized.startsWith('git branch criar ') || normalized.startsWith('git branch create ')) {
    const prefix = normalized.startsWith('git branch criar ') ? 'git branch criar '.length : 'git branch create '.length;
    const name = trimmed.slice(prefix).trim();
    if (!name) return null;
    return { name: 'git_branch_create', input: { name } };
  }

  if (normalized.startsWith('git push ')) {
    const payload = trimmed.slice('git push '.length).trim();
    const [first, second] = payload.split('||').map((part) => part?.trim());
    if (!first) return null;
    if (second) {
      return { name: 'git_push', input: { remote: first, branch: second } };
    }
    return { name: 'git_push', input: { branch: first } };
  }

  if (normalized.startsWith('deploy ')) {
    const payload = trimmed.slice(7).trim();
    const [app, env, branch, version] = payload.split('||').map((part) => part?.trim());
    if (!app || !env) return null;
    return {
      name: 'deploy_vps',
      input: {
        app,
        env,
        ...(branch ? { branch } : {}),
        ...(version ? { version } : {}),
      },
    };
  }

  return null;
}

function splitCombinedToolCommands(raw: string): string[] {
  const separators = [
    /\s+e depois\s+/i,
    /\s+depois\s+/i,
    /\n+/,
    /\s*;\s*/,
  ];

  let parts = [raw.trim()];
  for (const separator of separators) {
    parts = parts.flatMap((part) => part.split(separator).map((item) => item.trim()).filter(Boolean));
  }

  if (parts.length <= 1) return [];
  const looksOperational = parts.every((part) => {
    const normalized = part.toLowerCase();
    return [
      'painel ',
      'clima ',
      'internet ',
      'browser ',
      'pagina ',
      'github ',
      'calendario ',
      'repo ',
      'arquivo ',
      'logs',
      'tool ',
      'git ',
      'deploy ',
      'n8n run ',
      'servidor ',
      'terminal ',
      'ssh ',
    ].some((prefix) => normalized.startsWith(prefix));
  });

  return looksOperational ? parts : [];
}

function extractNaturalWeatherLocation(raw: string): string | null {
  const trimmed = raw.trim();
  const normalized = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!/(previsao|tempo|clima)/i.test(normalized)) {
    return null;
  }

  const captureLocation = (value: string) => value
    .replace(/^(previsao(?: do tempo)?|previsao por hora|tempo|clima|vai chover hoje|vai chover|chover hoje)\s+/i, '')
    .replace(/\b(hoje|agora|pra hoje|de hoje)\b/gi, '')
    .replace(/\b(por hora|hora a hora|de hora em hora)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[?.!,;:]+$/g, '')
    .trim();

  const candidates = [
    normalized.match(/^(?:previsao por hora|previsao(?: do tempo)?|tempo|clima)\s+(.+?)(?:\?|$)/i)?.[1],
    normalized.match(/^(?:vai chover hoje|vai chover|chover hoje)\s+(?:em\s+)?(.+?)(?:\?|$)/i)?.[1],
    normalized.match(/(?:previsao(?: do tempo)?|tempo|clima)(?: hoje)?\s+(?:em|para|de)\s+(.+?)(?:\?|$)/i)?.[1],
    normalized.match(/(?:qual a|qual e a|como esta|como vai ficar).*(?:tempo|clima).*(?:em|para|de)\s+(.+?)(?:\?|$)/i)?.[1],
    normalized.match(/\b(?:em|para|de)\s+(.+?)(?:\?|$)/i)?.[1],
  ].filter(Boolean) as string[];

  const originalLower = trimmed.toLowerCase();

  for (const candidate of candidates) {
    const cleanedCandidate = captureLocation(candidate);
    if (!cleanedCandidate) continue;
    const index = normalized.indexOf(cleanedCandidate);
    if (index >= 0) {
      const originalSlice = trimmed.slice(index, index + cleanedCandidate.length);
      const locationFromOriginal = captureLocation(originalSlice);
      if (locationFromOriginal) return locationFromOriginal;
    }
    const fallbackIndex = originalLower.indexOf(cleanedCandidate);
    if (fallbackIndex >= 0) {
      const originalSlice = trimmed.slice(fallbackIndex, fallbackIndex + cleanedCandidate.length);
      const locationFromOriginal = captureLocation(originalSlice);
      if (locationFromOriginal) return locationFromOriginal;
    }
    return cleanedCandidate;
  }

  return null;
}

function buildCombinedActionReply(input: {
  commands: string[];
  replies: string[];
}) {
  return [
    `Execução sequencial: ${input.commands.length} ação(ões)`,
    '',
    ...input.replies.flatMap((reply, index) => [
      `${index + 1}. ${input.commands[index]}`,
      reply,
      '',
    ]),
  ].join('\n').trim();
}

function parseConditionalSequentialCommand(command: string) {
  const trimmed = command.trim();
  if (/^se falhar[:,]?\s+/i.test(trimmed)) {
    return {
      condition: 'on_failure' as const,
      command: trimmed.replace(/^se falhar[:,]?\s+/i, '').trim(),
    };
  }
  if (/^(se sucesso|se der certo)[:,]?\s+/i.test(trimmed)) {
    return {
      condition: 'on_success' as const,
      command: trimmed.replace(/^(se sucesso|se der certo)[:,]?\s+/i, '').trim(),
    };
  }
  if (/^(sen[aã]o|se nao)[:,]?\s+/i.test(trimmed)) {
    return {
      condition: 'on_failure' as const,
      command: trimmed.replace(/^(sen[aã]o|se nao)[:,]?\s+/i, '').trim(),
    };
  }
  return {
    condition: 'always' as const,
    command: trimmed,
  };
}

function sanitizeSequentialVariableName(name: string) {
  return name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

function replaceSequentialVariables(command: string, variables: Record<string, string>) {
  let output = command;
  for (const [key, value] of Object.entries(variables)) {
    output = output.split(`{{${key}}}`).join(value);
  }
  return output;
}

function applySequentialActionContext(input: {
  command: string;
  previousReply?: string;
  previousCommand?: string;
  variables?: Record<string, string>;
}) {
  let command = input.command.trim();
  const lastReply = (input.previousReply || '').trim();
  const previousCommand = (input.previousCommand || '').trim().toLowerCase();
  const variables = input.variables || {};

  if (lastReply && command.includes('{{ultimo_resultado}}')) {
    command = command.split('{{ultimo_resultado}}').join(lastReply);
  }

  command = replaceSequentialVariables(command, variables);

  if (lastReply && /^salvar em arquivo\s+/i.test(command)) {
    const filePath = command.replace(/^salvar em arquivo\s+/i, '').trim();
    if (filePath) {
      command = `arquivo escrever ${filePath} || ${lastReply}`;
    }
  }

  if (lastReply && /^mandar no whatsapp para\s+/i.test(command)) {
    const target = command.replace(/^mandar no whatsapp para\s+/i, '').trim();
    if (target) {
      command = `whatsapp enviar ${target} || ${lastReply}`;
    }
  }

  if (previousCommand.startsWith('painel ') && /^clicar\s+/i.test(command)) {
    const selector = command.replace(/^clicar\s+/i, '').trim();
    if (selector) {
      command = `painel click ${selector}`;
    }
  }

  return command;
}

function buildSequentialAggregationSummary(input: {
  label: string;
  total: number;
  success: number;
  failure: number;
}) {
  return `${input.label}: ${input.total} execução(ões) | sucesso ${input.success} | falha ${input.failure}`;
}

async function executeSequentialCommandStep(input: {
  baseInput: {
    remoteJid: string;
    provider: 'chatgpt' | 'gemini';
  };
  command: string;
  replies: string[];
  executedCommands: string[];
  commandStatuses: boolean[];
  variables: Record<string, string>;
}) {
  const effectiveCommand = applySequentialActionContext({
    command: input.command,
    previousReply: input.replies[input.replies.length - 1],
    previousCommand: input.executedCommands[input.executedCommands.length - 1],
    variables: input.variables,
  });

  const storeMatch = effectiveCommand.match(/^guardar como\s+([a-zA-Z0-9_-]+)$/i);
  if (storeMatch) {
    const variableName = sanitizeSequentialVariableName(storeMatch[1]);
    const lastReply = input.replies[input.replies.length - 1];
    input.executedCommands.push(effectiveCommand);
    if (!variableName || !lastReply) {
      input.commandStatuses.push(false);
      input.replies.push('Falha: não há resultado anterior para guardar.');
      return {};
    }
    input.variables[variableName] = lastReply;
    input.commandStatuses.push(true);
    input.replies.push(`Variável salva: ${variableName}`);
    return {};
  }

  const useMatch = effectiveCommand.match(/^usar\s+([a-zA-Z0-9_-]+)$/i);
  if (useMatch) {
    const variableName = sanitizeSequentialVariableName(useMatch[1]);
    input.executedCommands.push(effectiveCommand);
    if (!variableName || !input.variables[variableName]) {
      input.commandStatuses.push(false);
      input.replies.push(`Falha: variável não encontrada: ${variableName || 'indefinida'}`);
      return {};
    }
    input.commandStatuses.push(true);
    input.replies.push(input.variables[variableName]);
    return {};
  }

  const saveBatchMatch = effectiveCommand.match(/^guardar lote como\s+([a-zA-Z0-9_-]+)$/i);
  if (saveBatchMatch) {
    const variableName = sanitizeSequentialVariableName(saveBatchMatch[1]);
    const batchValue = input.variables.__last_batch_output || '';
    input.executedCommands.push(effectiveCommand);
    if (!variableName || !batchValue) {
      input.commandStatuses.push(false);
      input.replies.push('Falha: não há lote anterior para guardar.');
      return {};
    }
    input.variables[variableName] = batchValue;
    input.commandStatuses.push(true);
    input.replies.push(`Lote salvo: ${variableName}`);
    return {};
  }

  if (/^resumir lote$/i.test(effectiveCommand)) {
    input.executedCommands.push(effectiveCommand);
    const summary = input.variables.__last_batch_summary || 'Sem lote anterior para resumir.';
    input.commandStatuses.push(Boolean(input.variables.__last_batch_summary));
    input.replies.push(summary);
    return {};
  }

  try {
    const result = await executeNativeToolRoute({
      ...input.baseInput,
      text: effectiveCommand,
      allowCombined: false,
    });
    if (!result) return {};
    input.executedCommands.push(effectiveCommand);
    input.commandStatuses.push(true);
    input.replies.push(result.reply);
    return {
      screenshotPath: 'screenshotPath' in result ? result.screenshotPath : undefined,
      imagePath: 'imagePath' in result ? result.imagePath : undefined,
      imageCaption: 'imageCaption' in result ? result.imageCaption : undefined,
    };
  } catch (error: any) {
    input.executedCommands.push(effectiveCommand);
    input.commandStatuses.push(false);
    input.replies.push(`Falha: ${error?.message || 'erro desconhecido'}`);
    return {};
  }
}

async function tryExecuteRegisteredToolRoute(remoteJid: string, raw: string) {
  const invocation = parseRegisteredToolInvocation(raw);
  if (!invocation) return null;

  const result = await toolRunner.execute(invocation.name, invocation.input, createToolContext(remoteJid));
  const details = formatRegisteredToolData(result.data);
  const reply = [
    `Tool: ${invocation.name}`,
    `Execution: ${result.executionId}`,
    `Status: ${result.status}`,
    `Permissão: ${result.permission}`,
    `Escopo: ${result.scope}`,
    `Duração: ${result.durationMs}ms`,
    result.message ? `Mensagem: ${result.message}` : '',
    details ? `Resultado:\n${details}` : '',
    result.error ? `Erro: ${result.error}` : '',
  ].filter(Boolean).join('\n');

  return { reply };
}

async function executeRegisteredToolRoute(input: {
  remoteJid: string;
  text: string;
}) {
  return tryExecuteRegisteredToolRoute(input.remoteJid, input.text.trim());
}

async function executeNativeToolRoute(input: {
  remoteJid: string;
  text: string;
  provider: 'chatgpt' | 'gemini';
  allowCombined?: boolean;
}) {
  const raw = input.text.trim();
  const normalized = raw.toLowerCase();

  if (input.allowCombined !== false) {
    const commands = splitCombinedToolCommands(raw);
    if (commands.length) {
      const replies: string[] = [];
      const executedCommands: string[] = [];
      const commandStatuses: boolean[] = [];
      const variables: Record<string, string> = {};
      let screenshotPath: string | undefined;
      let imagePath: string | undefined;
      let imageCaption: string | undefined;

      for (const [index, command] of commands.entries()) {
        const parsedCommand = parseConditionalSequentialCommand(command);
        const previousStatus = commandStatuses.length ? commandStatuses[commandStatuses.length - 1] : true;
        if (parsedCommand.condition === 'on_success' && !previousStatus) {
          continue;
        }
        if (parsedCommand.condition === 'on_failure' && previousStatus) {
          continue;
        }

        const repeatMatch = parsedCommand.command.match(/^repete\s+(\d+)\s+vezes\s+(.+)$/i);
        if (repeatMatch) {
          const total = Math.max(1, Math.min(10, Number(repeatMatch[1]) || 1));
          const template = repeatMatch[2].trim();
          const loopReplies: string[] = [];
          let successCount = 0;
          let failureCount = 0;
          for (let iteration = 1; iteration <= total; iteration += 1) {
            variables.iteracao = String(iteration);
            const repliesBefore = replies.length;
            const stepResult = await executeSequentialCommandStep({
              baseInput: {
                remoteJid: input.remoteJid,
                provider: input.provider,
              },
              command: template,
              replies,
              executedCommands,
              commandStatuses,
              variables,
            });
            const latestReply = replies[replies.length - 1];
            if (replies.length > repliesBefore && latestReply) {
              loopReplies.push(`[${iteration}] ${latestReply}`);
              if (commandStatuses[commandStatuses.length - 1]) successCount += 1;
              else failureCount += 1;
            }
            if (stepResult.screenshotPath) screenshotPath = stepResult.screenshotPath;
            if (stepResult.imagePath) {
              imagePath = stepResult.imagePath;
              imageCaption = stepResult.imageCaption;
            }
          }
          variables.__last_batch_output = loopReplies.join('\n\n');
          variables.__last_batch_summary = buildSequentialAggregationSummary({
            label: 'Lote repetido',
            total,
            success: successCount,
            failure: failureCount,
          });
          delete variables.iteracao;
          continue;
        }

        const forEachMatch = parsedCommand.command.match(/^para cada\s+(.+?)\s+fa[cç]a\s+(.+)$/i);
        if (forEachMatch) {
          const items = forEachMatch[1].split('|').map((item) => item.trim()).filter(Boolean).slice(0, 20);
          const template = forEachMatch[2].trim();
          const loopReplies: string[] = [];
          let successCount = 0;
          let failureCount = 0;
          for (const item of items) {
            variables.item = item;
            const repliesBefore = replies.length;
            const stepResult = await executeSequentialCommandStep({
              baseInput: {
                remoteJid: input.remoteJid,
                provider: input.provider,
              },
              command: template,
              replies,
              executedCommands,
              commandStatuses,
              variables,
            });
            const latestReply = replies[replies.length - 1];
            if (replies.length > repliesBefore && latestReply) {
              loopReplies.push(`[${item}] ${latestReply}`);
              if (commandStatuses[commandStatuses.length - 1]) successCount += 1;
              else failureCount += 1;
            }
            if (stepResult.screenshotPath) screenshotPath = stepResult.screenshotPath;
            if (stepResult.imagePath) {
              imagePath = stepResult.imagePath;
              imageCaption = stepResult.imageCaption;
            }
          }
          variables.__last_batch_output = loopReplies.join('\n\n');
          variables.__last_batch_summary = buildSequentialAggregationSummary({
            label: 'Lote para cada',
            total: items.length,
            success: successCount,
            failure: failureCount,
          });
          delete variables.item;
          continue;
        }

        const stepResult = await executeSequentialCommandStep({
          baseInput: {
            remoteJid: input.remoteJid,
            provider: input.provider,
          },
          command: parsedCommand.command,
          replies,
          executedCommands,
          commandStatuses,
          variables,
        });
        if (stepResult.screenshotPath) screenshotPath = stepResult.screenshotPath;
        if (stepResult.imagePath) {
          imagePath = stepResult.imagePath;
          imageCaption = stepResult.imageCaption;
        }
      }

      const combinedReply = buildCombinedActionReply({
        commands: executedCommands,
        replies,
      });

      logSequenceHistory({
        remoteJid: input.remoteJid,
        inputText: raw,
        executedCommands,
        replies,
        successCount: commandStatuses.filter(Boolean).length,
        failureCount: commandStatuses.filter((status) => !status).length,
      });

      logExecution({
        remoteJid: input.remoteJid,
        toolKind: 'terminal',
        commandName: 'combined-actions',
        status: 'ok',
        inputSummary: raw.slice(0, 500),
        outputSummary: combinedReply.slice(0, 1500),
      });

      return {
        reply: combinedReply,
        screenshotPath,
        imagePath,
        imageCaption,
      };
    }
  }

  const registeredToolResult = await tryExecuteRegisteredToolRoute(input.remoteJid, raw);
  if (registeredToolResult) {
    return registeredToolResult;
  }

  if (normalized.startsWith('db ')) {
    return { reply: await runDbTool(input.remoteJid, raw.slice(3)) };
  }

  if (normalized.startsWith('arquivo ')) {
    return { reply: await runFileTool(input.remoteJid, raw.slice(8)) };
  }

  if (normalized.startsWith('terminal ')) {
    return { reply: await runTerminalTool(input.remoteJid, raw.slice(9)) };
  }

  if (normalized.startsWith('http ')) {
    return { reply: await runHttpTool(input.remoteJid, raw.slice(5)) };
  }

  if (normalized.startsWith('webhook ')) {
    return { reply: await runWebhookTool(input.remoteJid, raw.slice(8)) };
  }

  if (normalized.startsWith('ssh ')) {
    return { reply: await runSshTool(input.remoteJid, raw.slice(4)) };
  }

  if (normalized.startsWith('servidor ')) {
    return { reply: await runServerTool(input.remoteJid, raw.slice(9)) };
  }

  if (normalized.startsWith('real ')) {
    return { reply: await runRealActionTool(input.remoteJid, raw.slice(5)) };
  }

  if (normalized.startsWith('browser ')) {
    const result = await runBrowserTool(input.remoteJid, raw.slice(8));
    return { reply: result.message, screenshotPath: result.screenshotPath };
  }

  if (normalized.startsWith('painel ')) {
    const result = await runPanelTool(input.remoteJid, raw.slice(7));
    return { reply: result.message, screenshotPath: result.screenshotPath };
  }

  if (normalized.startsWith('imagem ')) {
    const result = await generateImageAsset(input.remoteJid, raw.slice(7).trim());
    return { reply: result.message, imagePath: result.filePath, imageCaption: `Imagem gerada por Chico\nPrompt: ${raw.slice(7).trim().slice(0, 180)}` };
  }

  if (normalized.startsWith('clima ')) {
    return { reply: await runWeatherTool(input.remoteJid, raw.slice(6)) };
  }

  if (normalized.startsWith('tempo ') || normalized.startsWith('previsao ')) {
    return { reply: await runWeatherTool(input.remoteJid, raw) };
  }

  const naturalWeatherLocation = extractNaturalWeatherLocation(raw);
  if (naturalWeatherLocation) {
    return { reply: await runWeatherTool(input.remoteJid, naturalWeatherLocation) };
  }

  if (normalized.startsWith('internet ')) {
    return { reply: await runInternetTool(input.remoteJid, raw.slice(9)) };
  }

  if (normalized.startsWith('whatsapp enviar ')) {
    return { reply: await sendWhatsAppTool(input.remoteJid, raw.slice(16)) };
  }

  if (normalized.startsWith('github ')) {
    return { reply: await runGitHubTool(input.remoteJid, raw.slice(7)) };
  }

  if (normalized.startsWith('calendario ')) {
    const payload = raw.slice(11).trim();
    const store = loadAssistantStore(input.remoteJid);
    return {
      reply: payload === 'hoje'
        ? buildCalendarTodaySummary(store)
        : payload === 'sync'
          ? await syncCalendarWebhook(input.remoteJid, store)
          : 'Use: calendario hoje ou calendario sync',
    };
  }

  if (normalized.startsWith('crm ')) {
    return { reply: await runCrmTool(input.remoteJid, raw.slice(4)) };
  }

  if (normalized.startsWith('ads ')) {
    return { reply: await runAdsTool(input.remoteJid, raw.slice(4)) };
  }

  if (normalized.startsWith('email ')) {
    const payload = raw.slice(6).trim();
    const [to, subject, body] = payload.split('|').map((part) => part?.trim());
    if (!to || !subject || !body) {
      return { reply: 'Use: email para@dominio.com | assunto | texto' };
    }
    const sent = await sendEmail(to, subject, body);
    const reply = sent ? `Email enviado para ${to}.` : 'Email SMTP não configurado.';
    logExecution({ remoteJid: input.remoteJid, toolKind: 'webhook', commandName: 'email-send', status: sent ? 'ok' : 'error', inputSummary: raw, outputSummary: reply });
    return { reply };
  }

  if (/(liste|mostre).*(tabelas).*(sqlite|banco)/i.test(raw)) {
    return { reply: await runDbTool(input.remoteJid, 'tabelas') };
  }

  const schemaMatch = raw.match(/(?:schema|estrutura).*(?:tabela)\s+([a-zA-Z0-9_]+)/i);
  if (schemaMatch) {
    return { reply: await runDbTool(input.remoteJid, `schema ${schemaMatch[1]}`) };
  }

  const sqlMatch = raw.match(/(?:sql|consulta)(?::|\s+)([\s\S]+)/i);
  if (sqlMatch && /(select|pragma|with)\b/i.test(sqlMatch[1].trim())) {
    return { reply: await runDbTool(input.remoteJid, `query ${sqlMatch[1].trim()}`) };
  }

  if (/(gera(r)?|cria(r)?).*(imagem|foto|arte)/i.test(raw)) {
    const prompt = raw
      .replace(/^(por favor\s+)?/i, '')
      .replace(/^(gera(r)?|cria(r)?|faz)\s+(uma\s+)?(imagem|foto|arte)\s*(de|do|da)?\s*/i, '')
      .trim();
    if (prompt) {
      const result = await generateImageAsset(input.remoteJid, prompt);
      return { reply: result.message, imagePath: result.filePath, imageCaption: `Imagem gerada por Chico\nPrompt: ${prompt.slice(0, 180)}` };
    }
  }

  const pageUrl = extractFirstUrl(raw);
  if (pageUrl && /(leia|ler|analisa|analisar|resuma).*(site|p[aá]gina|url|link)|^(leia|analise|resuma)\s+/i.test(raw)) {
    const result = await runBrowserTool(input.remoteJid, `ler ${pageUrl}`);
    return { reply: result.message, screenshotPath: result.screenshotPath };
  }

  if (pageUrl && /(abra|abrir|abre).*(site|p[aá]gina|url|link)|^(abra|abrir)\s+/i.test(raw)) {
    const result = await runBrowserTool(input.remoteJid, `abrir ${pageUrl}`);
    return { reply: result.message, screenshotPath: result.screenshotPath };
  }

  if (pageUrl && /(screenshot|print|captura).*(site|p[aá]gina|url|link)|^(screenshot|print|captura)\s+/i.test(raw)) {
    const result = await runBrowserTool(input.remoteJid, `screenshot ${pageUrl}`);
    return { reply: result.message, screenshotPath: result.screenshotPath };
  }

  const whatsappMatch = raw.match(/(?:envia|enviar|manda)\s+(?:uma\s+)?mensagem(?:\s+no\s+whatsapp)?\s+para\s+([0-9@.\-+\s]+)\s*(?:\|\||:)\s*([\s\S]+)/i);
  if (whatsappMatch) {
    return { reply: await sendWhatsAppTool(input.remoteJid, `${whatsappMatch[1].trim()} || ${whatsappMatch[2].trim()}`) };
  }

  const serverStatusMatch = raw.match(/(?:servidor|vps)\s+(?:status|pm2 status)\s+(.+)/i);
  if (serverStatusMatch) {
    return { reply: await runServerTool(input.remoteJid, `status ${serverStatusMatch[1].trim()}`) };
  }

  const serverLogsMatch = raw.match(/(?:servidor|vps)\s+logs\s+([^|]+?)(?:\s*\|\|\s*([^|]+))?(?:\s*\|\|\s*(\d+))?$/i);
  if (serverLogsMatch) {
    const host = serverLogsMatch[1].trim();
    const processName = serverLogsMatch[2]?.trim() || '';
    const lines = serverLogsMatch[3]?.trim() || '';
    return { reply: await runServerTool(input.remoteJid, `logs ${host} || ${processName} || ${lines}`) };
  }

  if (/(^|\b)(diagn[oó]stico deploy|diagnostico deploy|incidente deploy)\b/i.test(raw)) {
    const prompt = /incidente deploy/i.test(raw)
      ? 'incidente no deploy, servidor caiu e precisa rollback'
      : 'diagnostico de deploy com pm2, logs, health e webhooks';
    const result = await executeOpenHandsTask({
      remoteJid: input.remoteJid,
      text: prompt,
      provider: getCurrentAIProvider(),
    });
    return { reply: result.reply || 'Não consegui montar o diagnóstico de deploy agora.' };
  }

  const githubRepoMatch = raw.match(/(?:repo|reposit[oó]rio)\s+(?:do\s+github\s+)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
  if (githubRepoMatch) {
    return { reply: await runGitHubTool(input.remoteJid, `repo ${githubRepoMatch[1]}`) };
  }

  const githubIssuesMatch = raw.match(/issues?\s+(?:do|de)?\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
  if (githubIssuesMatch) {
    return { reply: await runGitHubTool(input.remoteJid, `issues ${githubIssuesMatch[1]}`) };
  }

  const githubPrMatch = raw.match(/(?:pr|pull request)\s*#?(\d+)\s+(?:do|de)?\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
  if (githubPrMatch) {
    return { reply: await runGitHubTool(input.remoteJid, `pr ${githubPrMatch[2]} ${githubPrMatch[1]}`) };
  }

  if (/(calend[aá]rio|agenda).*(hoje)/i.test(raw)) {
    return { reply: buildCalendarTodaySummary(loadAssistantStore(input.remoteJid)) };
  }

  if (/(sincroniza|sincronizar|sync).*(calend[aá]rio|agenda)/i.test(raw)) {
    return { reply: await syncCalendarWebhook(input.remoteJid, loadAssistantStore(input.remoteJid)) };
  }

  const crmLeadMatch = raw.match(/(?:crm|lead).*(.+\|.+\|.+)/i);
  if (crmLeadMatch && /(lead)/i.test(raw)) {
    return { reply: await runCrmTool(input.remoteJid, `lead ${crmLeadMatch[1].trim()}`) };
  }

  const crmNoteMatch = raw.match(/(?:crm|nota no crm|crm note)\s*:?\s*([\s\S]+)/i);
  if (crmNoteMatch && /(nota|note)/i.test(raw)) {
    return { reply: await runCrmTool(input.remoteJid, `note ${crmNoteMatch[1].trim()}`) };
  }

  const adsMatch = raw.match(/(?:ads|campanha).*(.+\|.+\|.+)/i);
  if (adsMatch) {
    return { reply: await runAdsTool(input.remoteJid, `campanha ${adsMatch[1].trim()}`) };
  }

  const emailMatch = raw.match(/(?:email para|envia email para)\s+([^\s|]+)\s*\|\s*([^|]+)\|\s*([\s\S]+)/i);
  if (emailMatch) {
    const sent = await sendEmail(emailMatch[1].trim(), emailMatch[2].trim(), emailMatch[3].trim());
    const reply = sent ? `Email enviado para ${emailMatch[1].trim()}.` : 'Email SMTP não configurado.';
    logExecution({ remoteJid: input.remoteJid, toolKind: 'webhook', commandName: 'email-send', status: sent ? 'ok' : 'error', inputSummary: raw, outputSummary: reply });
    return { reply };
  }

  if (/(^|\b)(git status|status do git|estado do git)\b/i.test(raw)) {
    return { reply: (await tryExecuteRegisteredToolRoute(input.remoteJid, 'git status'))?.reply || 'Não consegui ler o status do Git.' };
  }

  if (/(^|\b)(git diff|diff do git|mudancas do git|mudanças do git)\b/i.test(raw)) {
    return { reply: (await tryExecuteRegisteredToolRoute(input.remoteJid, 'git diff'))?.reply || 'Não consegui ler o diff do Git.' };
  }

  const gitLogNaturalMatch = raw.match(/(?:git log|historico do git|hist[oó]rico do git)(?:\s+(\d+))?/i);
  if (gitLogNaturalMatch) {
    const limit = gitLogNaturalMatch[1]?.trim();
    return { reply: (await tryExecuteRegisteredToolRoute(input.remoteJid, limit ? `git log ${limit}` : 'git log'))?.reply || 'Não consegui ler o histórico do Git.' };
  }

  const logsNaturalMatch = raw.match(/logs?\s+(?:do|da)\s+([a-zA-Z0-9._-]+)(?:\s+(\d+))?/i);
  if (logsNaturalMatch) {
    const target = logsNaturalMatch[1].trim();
    const lines = logsNaturalMatch[2]?.trim();
    return { reply: (await tryExecuteRegisteredToolRoute(input.remoteJid, `logs ${target}${lines ? ` || ${lines}` : ''}`))?.reply || `Não consegui ler os logs de ${target}.` };
  }

  const repoSearchMatch = raw.match(/(?:buscar|busque|procure|pesquise)\s+(.+?)\s+(?:no|dentro do)\s+projeto/i);
  if (repoSearchMatch) {
    return { reply: (await tryExecuteRegisteredToolRoute(input.remoteJid, `repo buscar ${repoSearchMatch[1].trim()}`))?.reply || 'Não consegui buscar isso no projeto.' };
  }

  const repoListMatch = raw.match(/(?:listar|liste|mostre)\s+(?:os\s+)?arquivos(?:\s+(?:do|no|em)\s+(.+))?/i);
  if (repoListMatch) {
    const root = repoListMatch[1]?.trim();
    return { reply: (await tryExecuteRegisteredToolRoute(input.remoteJid, root ? `repo listar ${root}` : 'repo listar'))?.reply || 'Não consegui listar os arquivos do projeto.' };
  }

  if (/(?:listar|liste|mostre).*(?:dispositivos?)(?:.*(?:ewelink|ihost))?/i.test(raw)) {
    return { reply: await runRealActionTool(input.remoteJid, 'dispositivo listar') };
  }

  const deviceStatusNaturalMatch = raw.match(/(?:status|estado)\s+(?:da|do|de)?\s*(.+)/i);
  if (deviceStatusNaturalMatch && /(luz|lampada|lâmpada|tomada|switch|ventilador|dispositivo|bomba|ewelink|ihost)/i.test(raw)) {
    return { reply: await runRealActionTool(input.remoteJid, `dispositivo status ${deviceStatusNaturalMatch[1].trim()}`) };
  }

  const deviceActionNaturalMatch = raw.match(/(?:^|\b)(liga|ligar|acende|desliga|desligar|apaga|alterna|toggle)\s+(.+)/i);
  if (deviceActionNaturalMatch && /(luz|lampada|lâmpada|tomada|switch|ventilador|dispositivo|bomba|ewelink|ihost)/i.test(raw)) {
    const action = /^(liga|ligar|acende)$/i.test(deviceActionNaturalMatch[1])
      ? 'ligar'
      : /^(desliga|desligar|apaga)$/i.test(deviceActionNaturalMatch[1])
        ? 'desligar'
        : 'alternar';
    return { reply: await runRealActionTool(input.remoteJid, `dispositivo ${action} ${deviceActionNaturalMatch[2].trim()}`) };
  }

  if (/(status do painel|resumo do painel|painel status)/i.test(raw)) {
    const result = await runPanelTool(input.remoteJid, 'resumo');
    return { reply: result.message, screenshotPath: result.screenshotPath };
  }

  return null;
}

async function analyzeImageBuffer(imageBuffer: Buffer, remoteJid: string, caption?: string): Promise<string | null> {
  if (!openaiClient) return null;

  try {
    const modeInstruction = getModeInstruction(getEffectiveMode(remoteJid, caption || ''));
    const userPrompt = [
      'Você é Chico. Analise a imagem enviada e responda em português do Brasil.',
      modeInstruction,
      'Você pode ajudar em exames, fotos de veículos, peças, documentos, telas, produtos e situações do dia a dia.',
      'Se for um exame ou tema médico, deixe claro que é uma interpretação informativa e não substitui médico ou diagnóstico.',
      'Se vir sinal de alerta médico, oriente procurar atendimento profissional.',
      'Se for tema mecânico, descreva o que parece estar errado, hipóteses prováveis e próximos testes práticos.',
      caption ? `Contexto do usuário: ${caption}` : '',
    ].filter(Boolean).join('\n');

    const completionParams: any = {
      model: CHATGPT_MODEL,
      messages: [
        {
          role: 'system',
          content: getDeveloperSystemPrompt(remoteJid, caption || ''),
        } as any,
        {
          role: 'user',
          content: [
            { type: 'text', text: userPrompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:image/jpeg;base64,${imageBuffer.toString('base64')}`,
              },
            },
          ],
        } as any,
      ],
    };

    const modelVersionMatch = CHATGPT_MODEL.match(/gpt-(\d+)/);
    const modelVersion = modelVersionMatch ? parseInt(modelVersionMatch[1]) : 0;
    const isNewModel = modelVersion >= 4 || CHATGPT_MODEL.includes('o1');

    if (isNewModel) {
      completionParams.max_completion_tokens = 1200;
    } else {
      completionParams.max_tokens = 1200;
    }

    const completion = await openaiClient.chat.completions.create(completionParams);

    return completion.choices[0]?.message?.content || null;
  } catch (error) {
    console.error('❌ Erro ao analisar imagem:', error);
    return null;
  }
}

async function processImageMessage(msg: proto.IWebMessageInfo): Promise<boolean> {
  if (!sock || !msg.key.remoteJid || !msg.message?.imageMessage) return false;

  if (!openaiClient) {
    await sock.sendMessage(msg.key.remoteJid, {
      text: 'Imagem recebida, mas a análise precisa de OPENAI_API_KEY ou CHATGPT_API_KEY no .env.',
    });
    return true;
  }

  try {
    await sock.sendPresenceUpdate('composing', msg.key.remoteJid);
  } catch {}

  try {
    const imageBuffer = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      {
        logger: pino({ level: 'silent' }) as any,
        reuploadRequest: sock.updateMediaMessage,
      }
    ) as Buffer;

    const caption = msg.message.imageMessage.caption?.trim();
    const reply = await analyzeImageBuffer(imageBuffer, msg.key.remoteJid, caption);

    await sock.sendMessage(msg.key.remoteJid, {
      text: reply || 'Recebi a imagem, mas não consegui analisar agora.',
    });
    return true;
  } catch (error) {
    console.error('❌ Erro ao processar imagem:', error);
    await sock.sendMessage(msg.key.remoteJid, {
      text: 'Recebi a imagem, mas houve erro ao processar.',
    });
    return true;
  } finally {
    try {
      await sock.sendPresenceUpdate('paused', msg.key.remoteJid);
    } catch {}
  }
}

async function processVoiceMessage(msg: proto.IWebMessageInfo): Promise<boolean> {
  if (!sock || !msg.key.remoteJid || !msg.message?.audioMessage) return false;

  if (!openaiClient) {
    await sock.sendMessage(msg.key.remoteJid, {
      text: 'Áudio recebido, mas a transcrição e voz precisam de OPENAI_API_KEY ou CHATGPT_API_KEY no .env.',
    });
    return true;
  }

  try {
    await sock.sendPresenceUpdate('recording', msg.key.remoteJid);
  } catch {}

  try {
    const audioBuffer = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      {
        logger: pino({ level: 'silent' }) as any,
        reuploadRequest: sock.updateMediaMessage,
      }
    ) as Buffer;

    const transcript = await transcribeAudioBuffer(audioBuffer);
    if (!transcript) {
      await sock.sendMessage(msg.key.remoteJid, { text: 'Não consegui transcrever esse áudio.' });
      return true;
    }
    console.log(`🎤 áudio transcrito: ${transcript}`);

    const directWeatherLocation = extractNaturalWeatherLocation(transcript);
    console.log(`🌦️ directWeatherLocation=${directWeatherLocation || '[null]'}`);
    if (directWeatherLocation) {
      let weatherReply = '';
      try {
        weatherReply = await runWeatherTool(msg.key.remoteJid, directWeatherLocation);
      } catch (weatherError) {
        console.error('❌ Erro no fluxo de clima por áudio:', weatherError);
        weatherReply = `Entendi que você perguntou sobre o clima em ${directWeatherLocation}, mas a consulta falhou agora.`;
      }
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Transcrição do áudio:\n${transcript}\n\nResposta:\n${weatherReply}`,
      });

      const weatherVoiceBuffer = await synthesizeSpeech(weatherReply);
      if (weatherVoiceBuffer) {
        await sock.sendMessage(msg.key.remoteJid, {
          audio: weatherVoiceBuffer,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
        } as any);
      }

      return true;
    }

    const nativeRouteResult = await executeNativeToolRoute({
      remoteJid: msg.key.remoteJid,
      text: transcript,
      provider: getCurrentAIProvider(),
    });

    if (nativeRouteResult?.reply) {
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Transcrição do áudio:\n${transcript}\n\nResposta:\n${nativeRouteResult.reply}`,
      });

      if ('screenshotPath' in nativeRouteResult && nativeRouteResult.screenshotPath && fs.existsSync(nativeRouteResult.screenshotPath)) {
        await sock.sendMessage(msg.key.remoteJid, {
          image: fs.readFileSync(nativeRouteResult.screenshotPath),
          caption: 'Screenshot do Chico',
        } as any);
      }

      if ('imagePath' in nativeRouteResult && nativeRouteResult.imagePath && fs.existsSync(nativeRouteResult.imagePath)) {
        await sock.sendMessage(msg.key.remoteJid, {
          image: fs.readFileSync(nativeRouteResult.imagePath),
          caption: nativeRouteResult.imageCaption || 'Resultado visual do Chico',
        } as any);
      }

      const voiceBufferFromTool = await synthesizeSpeech(nativeRouteResult.reply);
      if (voiceBufferFromTool) {
        await sock.sendMessage(msg.key.remoteJid, {
          audio: voiceBufferFromTool,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
        } as any);
      }

      return true;
    }

    const prompt = `Você é Chico no WhatsApp. ${getModeInstruction(getEffectiveMode(msg.key.remoteJid, transcript))} Responda em português, de forma objetiva e útil, ao áudio transcrito abaixo. Se o pedido envolver programação, automação ou scripts, responda como um desenvolvedor experiente. Se for assunto geral, responda normalmente como um assistente forte e prático.\n\nTranscrição:\n${transcript}`;
    const aiResult = await processWithConfiguredAI(prompt, msg.key.remoteJid);
    const finalReply = aiResult.reply || `Entendi este áudio:\n${transcript}`;

    await sock.sendMessage(msg.key.remoteJid, {
      text: `Transcrição do áudio:\n${transcript}\n\nResposta:\n${finalReply}`,
    });

    const voiceBuffer = await synthesizeSpeech(finalReply);
    if (voiceBuffer) {
      await sock.sendMessage(msg.key.remoteJid, {
        audio: voiceBuffer,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
      } as any);
    }

    return true;
  } catch (error) {
    console.error('❌ Erro ao processar áudio:', error);
    await sock.sendMessage(msg.key.remoteJid, {
      text: 'Recebi o áudio, mas houve erro ao processar.',
    });
    return true;
  } finally {
    try {
      await sock.sendPresenceUpdate('paused', msg.key.remoteJid);
    } catch {}
  }
}

// Função para processar mensagens recebidas
async function handleMessage(msg: proto.IWebMessageInfo) {
  if (!msg.message || !msg.key.remoteJid) return;

  if (
    msg.key.remoteJid.includes('@g.us') ||
    msg.key.remoteJid === 'status@broadcast' ||
    msg.key.remoteJid.endsWith('@newsletter')
  ) {
    return;
  }

  // Obter o texto da mensagem
  const message = msg.message;
  const textMessage = getIncomingText(message);

  if (!isExternalContactsEnabled()) {
    if (!msg.key.fromMe) return;
    if (!isOwnDirectChatJid(msg.key.remoteJid)) return;
  }

  if (msg.message.imageMessage) {
    const wasHandled = await processImageMessage(msg);
    if (wasHandled) return;
  }

  if (msg.message.audioMessage) {
    const wasHandled = await processVoiceMessage(msg);
    if (wasHandled) return;
  }

  // Remover espaços e converter para minúsculas para comparação
  const command = normalizeCommandText(textMessage);
  if (!command) return;

  if (!sock) {
    console.log('Socket não está conectado');
    return;
  }

  try {
    // Log de debug para mensagens recebidas
    const providerName = getCurrentProviderLabel();
    const processingProviderLabel = getProcessingProviderLabel();
    const aiEnabled = isFreeModeEnabled() ? hasAnyConfiguredAIProvider() : isAIEnabledFor(getCurrentAIProvider());
    console.log(`📨 Mensagem recebida: "${textMessage}" | Provider: ${processingProviderLabel} | Habilitado: ${aiEnabled}`);

    // Comando !list - Enviar mensagem com lista (sections)
    if (command === 'ajuda' || command === 'menu') {
      await sock.sendMessage(msg.key.remoteJid, { text: buildHelpText() });
      return;
    }

    const scaffoldCommand = extractScaffoldCommand(textMessage);
    if (scaffoldCommand) {
      try {
        const reply =
          scaffoldCommand.kind === 'app-complete'
            ? generateCompleteAppScaffold(scaffoldCommand.name)
            : scaffoldCommand.kind === 'api-base'
              ? generateApiBaseScaffold(scaffoldCommand.name)
              : scaffoldCommand.kind === 'admin-base'
                ? generateAdminBaseScaffold(scaffoldCommand.name)
                : generateN8nBaseFlowScaffold(scaffoldCommand.name);
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: `Falha ao gerar scaffold: ${error?.message || 'erro desconhecido'}`,
        });
      }
      return;
    }

    if (command === '!list') {
      const sections = [
        {
          title: 'Assistente pessoal',
          rows: [
            {
              rowId: 'assistant_notes',
              title: 'Anotar',
              description: 'Salvar nota rápida',
            },
            {
              rowId: 'assistant_tasks',
              title: 'Tarefas',
              description: 'Listar tarefas pendentes',
            },
          ],
        },
        {
          title: 'Organização',
          rows: [
            {
              rowId: 'assistant_reminders',
              title: 'Lembretes',
              description: 'Ver lembretes ativos',
            },
          ],
        },
      ];

      await sock.sendMessage(msg.key.remoteJid, {
        text: 'Escolha uma opção do assistente.\n\nSe a lista não abrir, envie: ajuda',
        footer: 'Chico',
        title: 'Menu do Chico',
        buttonText: 'Abrir lista',
        sections,
      } as any);

      console.log('✅ Mensagem de lista enviada!');
      return;
    }

    // Comando !button - Enviar mensagem com botões
    if (command === '!button') {
      await sendAssistantMenu(msg.key.remoteJid);
      console.log('✅ Menu do assistente enviado!');
      return;
    }

    // Comando !buttonimg - Enviar mensagem com botões e imagem (bônus)
    if (command === '!buttonimg') {
      const buttons = [
        { buttonId: 'comprar_netflix', buttonText: { displayText: 'Netflix' }, type: 1 },
        { buttonId: 'comprar_unitv', buttonText: { displayText: 'UniTV' }, type: 1 },
        { buttonId: 'falar_suporte', buttonText: { displayText: 'Suporte' }, type: 1 },
      ];

      const buttonMessage = {
        image: {
          url: 'https://fastly.picsum.photos/id/534/536/354.jpg?hmac=tab6Z5S4lvYxZsVcDIxELokB38Smjq75X4XQxpRBgg0',
        },
        caption: 'Acesso rápido ao assistente.\n\nSe o seu WhatsApp não mostrar botões, envie ajuda.',
        footer: 'Chico',
        buttons: buttons,
        headerType: 4,
      };

      await sock.sendMessage(msg.key.remoteJid, buttonMessage as any);

      console.log('✅ Mensagem com botões e imagem enviada!');
      return;
    }

    if (['assistant_notes', 'anotar'].includes(command)) {
      await sock.sendMessage(msg.key.remoteJid, {
        text: 'Envie: anota <texto da sua nota>',
      });
      return;
    }

    if (['assistant_tasks', 'tarefas'].includes(command)) {
      const store = loadAssistantStore(msg.key.remoteJid);
      const tasks = store.tasks.filter((task) => !task.done);
      await sock.sendMessage(msg.key.remoteJid, {
        text: tasks.length
          ? `Tarefas pendentes:\n\n${tasks.map((task, index) => `${index + 1}. [${task.id.slice(-4)}] ${task.text}`).join('\n')}`
          : 'Você não tem tarefas pendentes.',
      });
      return;
    }

    if (command === 'notas') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, {
        text: buildNotesSummary(store),
      });
      return;
    }

    if (['assistant_reminders', 'lembretes'].includes(command)) {
      const store = loadAssistantStore(msg.key.remoteJid);
      const reminders = store.reminders.filter((reminder) => !reminder.sent);
      await sock.sendMessage(msg.key.remoteJid, {
        text: reminders.length
          ? `Lembretes ativos:\n\n${reminders.map((reminder, index) => `${index + 1}. [${reminder.id.slice(-4)}] ${reminder.text} - ${formatDateTime(reminder.dueAt)}`).join('\n')}`
          : 'Você não tem lembretes ativos.',
      });
      return;
    }

    if (command === 'modo') {
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Modo atual: ${getAssistantMode(msg.key.remoteJid)}\n\nOpções:\n${ASSISTANT_MODES.map((mode) => `modo ${mode}`).join('\n')}`,
      });
      return;
    }

    if (command.startsWith('modo ')) {
      const rawMode = command.slice(5).trim().replace(/\s+/g, '-');
      const normalizedMode = rawMode === 'health_triage'
        ? 'health-triage'
        : rawMode === 'so-codigo'
          ? 'so-codigo'
          : rawMode;
      const nextMode = ASSISTANT_MODES.find((mode) => mode === normalizedMode);

      if (!nextMode) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Modo inválido. Use um dos modos listados em "modo".',
        });
        return;
      }

      const store = loadAssistantStore(msg.key.remoteJid);
      store.preferences = { ...(store.preferences || {}), mode: nextMode };
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Modo alterado para ${nextMode}.`,
      });
      return;
    }

    if (command === 'memoria') {
      await sock.sendMessage(msg.key.remoteJid, {
        text: buildMemorySummary(msg.key.remoteJid),
      });
      return;
    }

    if (command === 'operacao') {
      await sock.sendMessage(msg.key.remoteJid, {
        text: buildOperationalSummaryText(),
      });
      return;
    }

    if (command === 'diagnostico deploy' || command === 'diagnóstico deploy') {
      const result = await executeOpenHandsTask({
        remoteJid: msg.key.remoteJid,
        text: 'diagnostico de deploy com pm2, logs, health e webhooks',
        provider: getCurrentAIProvider(),
      });
      await sock.sendMessage(msg.key.remoteJid, {
        text: result.reply || 'Não consegui montar o diagnóstico de deploy agora.',
      });
      return;
    }

    if (command === 'incidente deploy') {
      const result = await executeOpenHandsTask({
        remoteJid: msg.key.remoteJid,
        text: 'incidente no deploy, servidor caiu e precisa rollback',
        provider: getCurrentAIProvider(),
      });
      await sock.sendMessage(msg.key.remoteJid, {
        text: result.reply || 'Não consegui montar a triagem de incidente agora.',
      });
      return;
    }

    if (command === 'longo prazo') {
      await sock.sendMessage(msg.key.remoteJid, {
        text: buildLongTermMemorySummary(msg.key.remoteJid),
      });
      return;
    }

    if (command === 'estado sugerido') {
      await sock.sendMessage(msg.key.remoteJid, {
        text: buildStateSuggestionSummary(msg.key.remoteJid),
      });
      return;
    }

    if (command === 'longo prazo limpar') {
      clearLongTermMemory(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, {
        text: 'Memória de longo prazo limpa.',
      });
      return;
    }

    if (command === 'perfil') {
      const profileText = loadUserProfileMemory(msg.key.remoteJid);
      const reply = profileText
        ? `Perfil persistente deste contato:\n${profileText}`
        : 'Sem perfil persistente salvo para este contato.';
      await sock.sendMessage(msg.key.remoteJid, { text: reply });
      logInteraction({
        remoteJid: msg.key.remoteJid,
        interactionType: 'profile-view',
        inputText: textMessage,
        outputText: reply,
      });
      return;
    }

    if (command.startsWith('perfil ')) {
      const payload = textMessage.slice(7).trim();
      if (!payload) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: perfil <texto> ou perfil limpar' });
        return;
      }
      if (payload.toLowerCase() === 'limpar') {
        clearUserProfileMemory(msg.key.remoteJid);
        const reply = 'Perfil persistente removido para este contato.';
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
        logInteraction({
          remoteJid: msg.key.remoteJid,
          interactionType: 'profile-clear',
          inputText: textMessage,
          outputText: reply,
        });
        return;
      }
      saveUserProfileMemory(msg.key.remoteJid, payload);
      const reply = 'Perfil persistente salvo com sucesso.';
      await sock.sendMessage(msg.key.remoteJid, { text: reply });
      logInteraction({
        remoteJid: msg.key.remoteJid,
        interactionType: 'profile-save',
        inputText: textMessage,
        outputText: payload,
      });
      return;
    }

    if (command.startsWith('foco ')) {
      const value = textMessage.slice(5).trim();
      if (!value) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: foco <texto>' });
        return;
      }
      saveLongTermMemory(msg.key.remoteJid, { focus: value });
      await sock.sendMessage(msg.key.remoteJid, { text: 'Foco de longo prazo salvo.' });
      return;
    }

    if (command.startsWith('objetivo ')) {
      const value = textMessage.slice(9).trim();
      if (!value) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: objetivo <texto>' });
        return;
      }
      saveLongTermMemory(msg.key.remoteJid, { objective: value });
      await sock.sendMessage(msg.key.remoteJid, { text: 'Objetivo de longo prazo salvo.' });
      return;
    }

    if (command === 'estado aplicar' || command.startsWith('estado aplicar ')) {
      const target = command === 'estado aplicar' ? '' : command.slice('estado aplicar '.length).trim();
      const suggestion = target
        ? (sqlite.prepare(`
            SELECT id
            FROM state_suggestions
            WHERE remote_jid = ? AND status = 'pending' AND (id = ? OR id LIKE ?)
            ORDER BY created_at DESC
            LIMIT 1
          `).get(msg.key.remoteJid, target, `%${target}`) as { id: string } | undefined)
        : findPendingStateSuggestion(msg.key.remoteJid);
      const result = suggestion
        ? await manageStateSuggestion('apply', suggestion.id)
        : { ok: false, message: 'Nenhuma sugestão pendente encontrada para aplicar.' };
      await sock.sendMessage(msg.key.remoteJid, { text: result.message });
      return;
    }

    if (command === 'estado dispensar' || command.startsWith('estado dispensar ')) {
      const target = command === 'estado dispensar' ? '' : command.slice('estado dispensar '.length).trim();
      const suggestion = target
        ? (sqlite.prepare(`
            SELECT id
            FROM state_suggestions
            WHERE remote_jid = ? AND status = 'pending' AND (id = ? OR id LIKE ?)
            ORDER BY created_at DESC
            LIMIT 1
          `).get(msg.key.remoteJid, target, `%${target}`) as { id: string } | undefined)
        : findPendingStateSuggestion(msg.key.remoteJid);
      const result = suggestion
        ? await manageStateSuggestion('dismiss', suggestion.id)
        : { ok: false, message: 'Nenhuma sugestão pendente encontrada para dispensar.' };
      await sock.sendMessage(msg.key.remoteJid, { text: result.message });
      return;
    }

    if (command.startsWith('estado ')) {
      const value = textMessage.slice(7).trim();
      if (!value) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: estado <texto>' });
        return;
      }
      saveLongTermMemory(msg.key.remoteJid, { currentState: value });
      await sock.sendMessage(msg.key.remoteJid, { text: 'Estado atual salvo.' });
      return;
    }

    if (command === 'projeto') {
      const projectText = loadProjectMemory(msg.key.remoteJid);
      const reply = projectText
        ? `Memória de projeto atual:\n${projectText}`
        : 'Sem memória de projeto salva para este contato.';
      await sock.sendMessage(msg.key.remoteJid, { text: reply });
      logInteraction({
        remoteJid: msg.key.remoteJid,
        interactionType: 'project-view',
        inputText: textMessage,
        outputText: reply,
      });
      return;
    }

    if (command.startsWith('projeto ')) {
      const payload = textMessage.slice(8).trim();
      if (!payload) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: projeto <texto> ou projeto limpar' });
        return;
      }
      if (payload.toLowerCase() === 'limpar') {
        clearProjectMemory(msg.key.remoteJid);
        const reply = 'Memória de projeto removida para este contato.';
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
        logInteraction({
          remoteJid: msg.key.remoteJid,
          interactionType: 'project-clear',
          inputText: textMessage,
          outputText: reply,
        });
        return;
      }
      saveProjectMemory(msg.key.remoteJid, payload);
      const reply = 'Memória de projeto salva com sucesso.';
      await sock.sendMessage(msg.key.remoteJid, { text: reply });
      logInteraction({
        remoteJid: msg.key.remoteJid,
        interactionType: 'project-save',
        inputText: textMessage,
        outputText: payload,
      });
      return;
    }

    if (command.startsWith('anota ')) {
      const text = textMessage.slice(6).trim();
      if (!text) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: anota <texto>' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.notes.unshift({ id: createId('note'), text, createdAt: new Date().toISOString() });
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: 'Nota salva com sucesso.' });
      return;
    }

    if (command.startsWith('calorias ')) {
      const payload = textMessage.slice(9).trim();
      const [rawCalories, ...rest] = payload.split(/\s+/);
      const calories = parsePositiveNumber(rawCalories || '');
      if (!calories) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: calorias <numero> <obs>. Ex: calorias 650 almoco' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.calories = store.calories || [];
      store.calories.unshift({
        id: createId('cal'),
        calories: Math.round(calories),
        note: rest.join(' ').trim() || undefined,
        createdAt: new Date().toISOString(),
      });
      saveAssistantStore(msg.key.remoteJid, store);
      const total = store.calories.filter((entry) => isSameLocalDay(entry.createdAt)).reduce((sum, entry) => sum + entry.calories, 0);
      await sock.sendMessage(msg.key.remoteJid, { text: `Calorias registradas: ${Math.round(calories)} kcal.\nTotal de hoje: ${total} kcal.` });
      return;
    }

    if (command.startsWith('agua ')) {
      const payload = textMessage.slice(5).trim();
      const ml = parsePositiveNumber(payload);
      if (!ml) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: agua <ml>. Ex: agua 500' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.water = store.water || [];
      store.water.unshift({ id: createId('water'), ml: Math.round(ml), createdAt: new Date().toISOString() });
      saveAssistantStore(msg.key.remoteJid, store);
      const total = store.water.filter((entry) => isSameLocalDay(entry.createdAt)).reduce((sum, entry) => sum + entry.ml, 0);
      await sock.sendMessage(msg.key.remoteJid, { text: `Água registrada: ${Math.round(ml)} ml.\nTotal de hoje: ${total} ml.` });
      return;
    }

    if (command.startsWith('peso ')) {
      const payload = textMessage.slice(5).trim();
      const kg = parsePositiveNumber(payload);
      if (!kg) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: peso <kg>. Ex: peso 92.4' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.weight = store.weight || [];
      store.weight.unshift({ id: createId('weight'), kg, createdAt: new Date().toISOString() });
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Peso registrado: ${kg} kg.` });
      return;
    }

    if (command === 'fitness') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildFitnessSummary(store) });
      return;
    }

    if (command === 'financeiro') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildFinancialSummary(store) });
      return;
    }

    if (command === 'compras') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildShoppingSummary(store) });
      return;
    }

    if (command === 'habitos') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildHabitSummary(store) });
      return;
    }

    if (command === 'carro') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildVehicleSummary(store) });
      return;
    }

    if (command === 'agenda') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildAgendaSummary(store) });
      return;
    }

    if (command === 'followups') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildFollowUpSummary(store) });
      return;
    }

    if (command === 'prioridades') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildPrioritySummary(store) });
      return;
    }

    if (command === 'hoje') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildTodaySummary(store) });
      return;
    }

    if (command === 'resumo diario') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildTodaySummary(store) });
      return;
    }

    if (command === 'semana') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildWeekSummary(store) });
      return;
    }

    if (command === 'mes') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildMonthSummary(store) });
      return;
    }

    if (command === 'fechamento') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildClosureSummary(store) });
      return;
    }

    if (command === 'pendencias') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildPendingSummary(store) });
      return;
    }

    if (command === 'status') {
      await sock.sendMessage(msg.key.remoteJid, { text: buildStatusSummary() });
      return;
    }

    if (command === 'permissoes') {
      await sock.sendMessage(msg.key.remoteJid, { text: buildPermissionSummary() });
      return;
    }

    if (command === 'ambientes') {
      await sock.sendMessage(msg.key.remoteJid, { text: buildEnvironmentAliasSummary() });
      return;
    }

    if (command === 'papeis') {
      await sock.sendMessage(msg.key.remoteJid, { text: buildRoleSummary() });
      return;
    }

    if (command === 'proxima acao') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: suggestNextAction(store) });
      return;
    }

    if (command === 'scheduler') {
      const store = loadAssistantStore(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: buildSchedulerSummary(store) });
      return;
    }

    if (command === 'arquitetura') {
      await sock.sendMessage(msg.key.remoteJid, { text: buildArchitectureSummary() });
      return;
    }

    if (command === 'template' || command === 'template_chico') {
      await sock.sendMessage(msg.key.remoteJid, { text: buildTemplateSummary() });
      return;
    }

    if (
      command.startsWith('gera app completo ') ||
      command.startsWith('backend completo ') ||
      command.startsWith('cria backend completo ') ||
      command.startsWith('monta backend completo ') ||
      command.startsWith('app completo ') ||
      command.startsWith('cria app completo ') ||
      command.startsWith('monta app completo ')
    ) {
      const prefix = [
        'gera app completo ',
        'backend completo ',
        'cria backend completo ',
        'monta backend completo ',
        'app completo ',
        'cria app completo ',
        'monta app completo ',
      ].find((item) => command.startsWith(item)) || 'gera app completo ';
      const name = textMessage.trim().slice(prefix.length).trim();
      try {
        await sock.sendMessage(msg.key.remoteJid, { text: generateCompleteAppScaffold(name) });
      } catch (error: any) {
        await sock.sendMessage(msg.key.remoteJid, { text: `Falha ao criar app completo: ${error?.message || 'erro desconhecido'}` });
      }
      return;
    }

    if (
      command.startsWith('gera app base api ') ||
      command.startsWith('backend base ') ||
      command.startsWith('cria backend base ')
    ) {
      const prefix = [
        'gera app base api ',
        'backend base ',
        'cria backend base ',
      ].find((item) => command.startsWith(item)) || 'gera app base api ';
      const name = textMessage.trim().slice(prefix.length).trim();
      try {
        await sock.sendMessage(msg.key.remoteJid, { text: generateApiBaseScaffold(name) });
      } catch (error: any) {
        await sock.sendMessage(msg.key.remoteJid, { text: `Falha ao criar app base API: ${error?.message || 'erro desconhecido'}` });
      }
      return;
    }

    if (
      command.startsWith('gera admin base ') ||
      command.startsWith('painel admin base ') ||
      command.startsWith('cria admin base ')
    ) {
      const prefix = [
        'gera admin base ',
        'painel admin base ',
        'cria admin base ',
      ].find((item) => command.startsWith(item)) || 'gera admin base ';
      const name = textMessage.trim().slice(prefix.length).trim();
      try {
        await sock.sendMessage(msg.key.remoteJid, { text: generateAdminBaseScaffold(name) });
      } catch (error: any) {
        await sock.sendMessage(msg.key.remoteJid, { text: `Falha ao criar admin base: ${error?.message || 'erro desconhecido'}` });
      }
      return;
    }

    if (
      command.startsWith('gera flow n8n base ') ||
      command.startsWith('flow n8n base ') ||
      command.startsWith('cria flow n8n base ')
    ) {
      const prefix = [
        'gera flow n8n base ',
        'flow n8n base ',
        'cria flow n8n base ',
      ].find((item) => command.startsWith(item)) || 'gera flow n8n base ';
      const name = textMessage.trim().slice(prefix.length).trim();
      try {
        await sock.sendMessage(msg.key.remoteJid, { text: generateN8nBaseFlowScaffold(name) });
      } catch (error: any) {
        await sock.sendMessage(msg.key.remoteJid, { text: `Falha ao criar flow base n8n: ${error?.message || 'erro desconhecido'}` });
      }
      return;
    }

    if (command === 'integracoes') {
      await sock.sendMessage(msg.key.remoteJid, {
        text: [
          'Integrações do Chico:',
          `Dashboard: http://127.0.0.1:${DASHBOARD_PORT}${DASHBOARD_ADMIN_TOKEN || DASHBOARD_OPERATOR_TOKEN || DASHBOARD_VIEWER_TOKEN || DASHBOARD_TOKEN ? ' (usa token por perfil)' : ''}`,
          `Painel admin: ${DASHBOARD_ADMIN_TOKEN || DASHBOARD_TOKEN ? 'ativo' : 'configure DASHBOARD_ADMIN_TOKEN ou DASHBOARD_TOKEN'}`,
          `Terminal: ativo (${ALLOWED_TERMINAL_COMMANDS.join(', ')})`,
          `SSH: ativo (${ALLOWED_SSH_REMOTE_COMMANDS.join(', ')})`,
          `Banco local: ativo (db read-only)`,
          `Navegador: ativo (abrir, ler, click, executar, screenshot)`,
          `Webhook: ${WEBHOOK_TOKEN ? 'ativo' : 'configure WEBHOOK_TOKEN no .env'}`,
          `Email SMTP: ${SMTP_HOST && SMTP_FROM ? 'ativo' : 'configure SMTP_HOST/SMTP_FROM no .env'}`,
          `n8n pedidos: ${N8N_ORDER_WEBHOOK_URL ? 'ativo' : 'configure N8N_ORDER_WEBHOOK_URL no .env'}`,
          `n8n admin real: ${N8N_ADMIN_WEBHOOK_URL ? 'ativo' : 'configure N8N_ADMIN_WEBHOOK_URL no .env'}`,
          `Banco real: ${DB_WRITE_WEBHOOK_URL ? 'ativo' : 'configure DB_WRITE_WEBHOOK_URL no .env'}`,
          `Publicação real: ${PUBLISH_APP_WEBHOOK_URL ? 'ativo' : 'configure PUBLISH_APP_WEBHOOK_URL no .env'}`,
          `Dispositivo real: ${DEVICE_CONTROL_WEBHOOK_URL ? 'ativo' : 'configure DEVICE_CONTROL_WEBHOOK_URL no .env'}`,
          `GitHub: ${GITHUB_TOKEN ? 'token configurado' : 'público sem token'}`,
          `CRM: ${CRM_WEBHOOK_URL ? 'ativo' : 'configure CRM_WEBHOOK_URL no .env'}`,
          `Ads: ${ADS_WEBHOOK_URL ? 'ativo' : 'configure ADS_WEBHOOK_URL no .env'}`,
          `Calendário externo: ${CALENDAR_WEBHOOK_URL ? 'ativo' : 'configure CALENDAR_WEBHOOK_URL no .env'}`,
          `Imagem: ${openaiClient ? `ativa (${OPENAI_IMAGE_MODEL})` : 'configure OPENAI_API_KEY/CHATGPT_API_KEY'}`,
          `Envio de WhatsApp: ${sock ? 'ativo' : 'indisponível'}`,
        ].join('\n'),
      });
      return;
    }

    if (command.startsWith('pedido ')) {
      const parsed = parseOrderInput(textMessage.slice(7));
      if (!parsed) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use: pedido <produto> | <valor opcional> | <detalhes opcionais>\nEx: pedido netflix premium | 29.90 | cliente quer acesso hoje',
        });
        return;
      }

      const result = await triggerOrderWorkflow({
        remoteJid: msg.key.remoteJid,
        product: parsed.product,
        amount: parsed.amount,
        details: parsed.details,
        rawText: textMessage,
      });

      await sock.sendMessage(msg.key.remoteJid, {
        text: result.ok
          ? [
              result.message,
              `Produto: ${parsed.product}`,
              parsed.amount ? `Valor: R$ ${parsed.amount.toFixed(2)}` : '',
              parsed.details ? `Detalhes: ${parsed.details}` : '',
            ].filter(Boolean).join('\n')
          : result.message.includes('N8N_')
            ? `${result.message}\nConfigure N8N_ORDER_WEBHOOK_URL no .env para ativar esse fluxo.`
            : result.message,
      });
      return;
    }

    if (command.startsWith('email ')) {
      const payload = textMessage.slice(6);
      const [to, subject, body] = payload.split('|').map((part) => part?.trim());
      if (!to || !subject || !body) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use: email para@dominio.com | assunto | texto',
        });
        return;
      }
      try {
        const sent = await sendEmail(to, subject, body);
        await sock.sendMessage(msg.key.remoteJid, {
          text: sent ? `Email enviado para ${to}.` : 'SMTP não configurado. Ajuste SMTP_HOST, SMTP_USER, SMTP_PASS e SMTP_FROM no .env.',
        });
      } catch (error: any) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: `Falha ao enviar email: ${error?.message || 'erro desconhecido'}`,
        });
      }
      return;
    }

    if (command.startsWith('github ')) {
      try {
        const reply = await runGitHubTool(msg.key.remoteJid, textMessage.slice(7));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na integração GitHub: ${error?.message || 'erro desconhecido'}`;
        logExecution({ remoteJid: msg.key.remoteJid, toolKind: 'http', commandName: 'github-error', status: 'error', inputSummary: textMessage, outputSummary: reply });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('calendario ')) {
      const payload = command.slice(11).trim();
      const store = loadAssistantStore(msg.key.remoteJid);
      try {
        const reply = payload === 'hoje'
          ? buildCalendarTodaySummary(store)
          : payload === 'sync'
            ? await syncCalendarWebhook(msg.key.remoteJid, store)
            : 'Use: calendario hoje ou calendario sync';
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na integração de calendário: ${error?.message || 'erro desconhecido'}`;
        logExecution({ remoteJid: msg.key.remoteJid, toolKind: 'webhook', commandName: 'calendar-error', status: 'error', inputSummary: textMessage, outputSummary: reply });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('scheduler ')) {
      const payload = textMessage.slice(10).trim();
      const store = loadAssistantStore(msg.key.remoteJid);
      if (!payload) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: scheduler resumo 08:00 | scheduler pendencias 09:00 | scheduler alerta 18:30 <texto>' });
        return;
      }

      const normalized = payload.toLowerCase();
      if (normalized.startsWith('resumo ')) {
        const parsed = parseSchedulerInput(payload.slice(7));
        if (!parsed) {
          await sock.sendMessage(msg.key.remoteJid, { text: 'Use: scheduler resumo 08:00' });
          return;
        }
        store.scheduler = store.scheduler || [];
        store.scheduler.unshift({
          id: createId('job'),
          jobType: 'daily_summary',
          hour: parsed.hour,
          minute: parsed.minute,
          enabled: true,
          createdAt: new Date().toISOString(),
        });
        saveAssistantStore(msg.key.remoteJid, store);
        await sock.sendMessage(msg.key.remoteJid, { text: `Resumo diário agendado para ${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}.` });
        return;
      }

      if (normalized.startsWith('pendencias ')) {
        const parsed = parseSchedulerInput(payload.slice(11));
        if (!parsed) {
          await sock.sendMessage(msg.key.remoteJid, { text: 'Use: scheduler pendencias 09:00' });
          return;
        }
        store.scheduler = store.scheduler || [];
        store.scheduler.unshift({
          id: createId('job'),
          jobType: 'pending_check',
          hour: parsed.hour,
          minute: parsed.minute,
          enabled: true,
          createdAt: new Date().toISOString(),
        });
        saveAssistantStore(msg.key.remoteJid, store);
        await sock.sendMessage(msg.key.remoteJid, { text: `Checagem de pendências agendada para ${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}.` });
        return;
      }

      if (normalized.startsWith('alerta ')) {
        const parsed = parseSchedulerInput(payload.slice(7));
        if (!parsed) {
          await sock.sendMessage(msg.key.remoteJid, { text: 'Use: scheduler alerta 18:30 revisar caixa' });
          return;
        }
        store.scheduler = store.scheduler || [];
        store.scheduler.unshift({
          id: createId('job'),
          jobType: 'custom_alert',
          hour: parsed.hour,
          minute: parsed.minute,
          text: parsed.text,
          enabled: true,
          createdAt: new Date().toISOString(),
        });
        saveAssistantStore(msg.key.remoteJid, store);
        await sock.sendMessage(msg.key.remoteJid, { text: `Alerta agendado para ${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}.` });
        return;
      }

      await sock.sendMessage(msg.key.remoteJid, { text: 'Use: scheduler resumo 08:00 | scheduler pendencias 09:00 | scheduler alerta 18:30 <texto>' });
      return;
    }

    if (command.startsWith('ambiente ')) {
      const payload = textMessage.slice(9).trim();
      const normalizedPayload = payload.toLowerCase();

      if (normalizedPayload.startsWith('salvar ')) {
        const [alias, host, description] = payload.slice(7).split('||').map((part) => part?.trim());
        if (!alias || !host) {
          await sock.sendMessage(msg.key.remoteJid, { text: 'Use: ambiente salvar <apelido> || <host> || <descrição opcional>' });
          return;
        }
        saveEnvironmentAlias(alias, host, description || '');
        await sock.sendMessage(msg.key.remoteJid, { text: `Ambiente salvo: ${normalizeEnvironmentAlias(alias)} -> ${host}` });
        return;
      }

      if (normalizedPayload.startsWith('apagar ')) {
        const alias = payload.slice(7).trim();
        if (!alias) {
          await sock.sendMessage(msg.key.remoteJid, { text: 'Use: ambiente apagar <apelido>' });
          return;
        }
        const deleted = deleteEnvironmentAlias(alias);
        await sock.sendMessage(msg.key.remoteJid, { text: deleted ? `Ambiente removido: ${normalizeEnvironmentAlias(alias)}` : 'Ambiente não encontrado.' });
        return;
      }

      await sock.sendMessage(msg.key.remoteJid, { text: 'Use: ambiente salvar <apelido> || <host> || <descrição opcional> | ambiente apagar <apelido> | ambientes' });
      return;
    }

    if (command.startsWith('crm ')) {
      try {
        const reply = await runCrmTool(msg.key.remoteJid, textMessage.slice(4));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na integração CRM: ${error?.message || 'erro desconhecido'}`;
        logExecution({ remoteJid: msg.key.remoteJid, toolKind: 'webhook', commandName: 'crm-error', status: 'error', inputSummary: textMessage, outputSummary: reply });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('ads ')) {
      try {
        const reply = await runAdsTool(msg.key.remoteJid, textMessage.slice(4));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na integração Ads: ${error?.message || 'erro desconhecido'}`;
        logExecution({ remoteJid: msg.key.remoteJid, toolKind: 'webhook', commandName: 'ads-error', status: 'error', inputSummary: textMessage, outputSummary: reply });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('arquivo ')) {
      try {
        const reply = await runFileTool(msg.key.remoteJid, textMessage.slice(8));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na tool de arquivos: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'file',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('db ')) {
      try {
        const reply = await runDbTool(msg.key.remoteJid, textMessage.slice(3));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na tool de banco: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'database',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('http ')) {
      try {
        const reply = await runHttpTool(msg.key.remoteJid, textMessage.slice(5));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na tool HTTP/API: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'http',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('pagina ')) {
      try {
        const reply = await readPageTool(msg.key.remoteJid, textMessage.slice(7));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na leitura de página: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'http',
          commandName: 'pagina',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('browser ')) {
      try {
        const result = await runBrowserTool(msg.key.remoteJid, textMessage.slice(8));
        await sock.sendMessage(msg.key.remoteJid, { text: result.message });
        if (result.screenshotPath && fs.existsSync(result.screenshotPath)) {
          await sock.sendMessage(msg.key.remoteJid, {
            image: fs.readFileSync(result.screenshotPath),
            caption: 'Screenshot do Chico',
          } as any);
        }
      } catch (error: any) {
        const reply = `Falha no browser automation: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'browser',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('terminal ')) {
      try {
        const reply = await runTerminalTool(msg.key.remoteJid, textMessage.slice(9));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na tool de terminal: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'terminal',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('ssh ')) {
      try {
        const reply = await runSshTool(msg.key.remoteJid, textMessage.slice(4));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na tool SSH: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'ssh',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('servidor ')) {
      try {
        const reply = await runServerTool(msg.key.remoteJid, textMessage.slice(9));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na tool de servidor: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'ssh',
          commandName: 'server-error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('real ')) {
      try {
        const reply = await runRealActionTool(msg.key.remoteJid, textMessage.slice(5));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na ação real: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'webhook',
          commandName: 'real-error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('whatsapp enviar ')) {
      try {
        const reply = await sendWhatsAppTool(msg.key.remoteJid, textMessage.slice(16));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha no envio de WhatsApp: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'whatsapp',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('webhook ')) {
      try {
        const reply = await runWebhookTool(msg.key.remoteJid, textMessage.slice(8));
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      } catch (error: any) {
        const reply = `Falha na tool de webhook: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'webhook',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command.startsWith('imagem ')) {
      try {
        const prompt = textMessage.slice(7).trim();
        if (!prompt) {
          await sock.sendMessage(msg.key.remoteJid, { text: 'Use: imagem <prompt>' });
          return;
        }
        const result = await generateImageAsset(msg.key.remoteJid, prompt);
        await sock.sendMessage(msg.key.remoteJid, { text: result.message });
        if (result.filePath && fs.existsSync(result.filePath)) {
          await sock.sendMessage(msg.key.remoteJid, {
            image: fs.readFileSync(result.filePath),
            caption: `Imagem gerada por Chico\nPrompt: ${prompt.slice(0, 180)}`,
          } as any);
        }
      } catch (error: any) {
        const reply = `Falha na geração de imagem: ${error?.message || 'erro desconhecido'}`;
        logExecution({
          remoteJid: msg.key.remoteJid,
          toolKind: 'image',
          commandName: 'error',
          status: 'error',
          inputSummary: textMessage,
          outputSummary: reply,
        });
        await sock.sendMessage(msg.key.remoteJid, { text: reply });
      }
      return;
    }

    if (command === 'exportar agenda') {
      const store = loadAssistantStore(msg.key.remoteJid);
      const file = path.join(assistantTmpDir, `agenda-${Date.now()}.ics`);
      fs.writeFileSync(file, createAgendaIcs(store), 'utf-8');
      await sock.sendMessage(msg.key.remoteJid, {
        document: fs.readFileSync(file),
        fileName: 'agenda-chico.ics',
        mimetype: 'text/calendar',
      } as any);
      return;
    }

    if (command === 'backup') {
      const file = createBackupFile();
      await sock.sendMessage(msg.key.remoteJid, {
        document: fs.readFileSync(file),
        fileName: path.basename(file),
        mimetype: 'application/json',
      } as any);
      return;
    }

    if (command.startsWith('tirzepatida ')) {
      const parsed = parseReminderInput(`${textMessage.slice(12).trim()} aplicar tirzepatida`);
      if (!parsed) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use: tirzepatida amanha 08:00\nou\n tirzepatida 2026-04-10 08:00',
        });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      const reminder = {
        id: createId('rem'),
        text: parsed.text,
        dueAt: parsed.dueAt.toISOString(),
        sent: false,
        createdAt: new Date().toISOString(),
      };
      store.reminders.unshift(reminder);
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Lembrete de tirzepatida criado para ${formatDateTime(parsed.dueAt)}.`,
      });
      return;
    }

    if (command.startsWith('agendar ')) {
      const parsed = parseReminderInput(textMessage.slice(8));
      if (!parsed) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use: agendar amanha 10:00 consulta\nou\nagendar 2026-04-10 14:30 reuniao',
        });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.appointments = store.appointments || [];
      store.appointments.unshift({
        id: createId('apt'),
        text: parsed.text,
        dueAt: parsed.dueAt.toISOString(),
        createdAt: new Date().toISOString(),
        done: false,
      });
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Compromisso criado para ${formatDateTime(parsed.dueAt)}.\n${parsed.text}`,
      });
      return;
    }

    if (command.startsWith('followup ')) {
      const parsed = parseReminderInput(textMessage.slice(9));
      if (!parsed) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use: followup amanha 15:00 cobrar cliente\nou\nfollowup 2026-04-10 16:30 retornar proposta',
        });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.followUps = store.followUps || [];
      store.followUps.unshift({
        id: createId('fu'),
        text: parsed.text,
        dueAt: parsed.dueAt.toISOString(),
        createdAt: new Date().toISOString(),
        done: false,
      });
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Follow-up criado para ${formatDateTime(parsed.dueAt)}.\n${parsed.text}`,
      });
      return;
    }

    if (command.startsWith('pagar ') || command.startsWith('receber ') || command.startsWith('despesa ') || command.startsWith('lucro ') || command.startsWith('divida ')) {
      const matchedKind = (['pagar', 'receber', 'despesa', 'lucro', 'divida'] as FinanceKind[]).find((kind) => command.startsWith(`${kind} `));
      if (!matchedKind) return;
      const payload = textMessage.slice(matchedKind.length + 1).trim();
      const parsed = parseFinanceInput(payload);
      if (!parsed) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: `Use: ${matchedKind} <valor> <descricao>. Ex: ${matchedKind} 120 internet`,
        });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.finances = store.finances || [];
      const entry: FinanceEntry = {
        id: createId('fin'),
        kind: matchedKind,
        amount: parsed.amount,
        note: parsed.note,
        createdAt: new Date().toISOString(),
        paid: false,
      };
      store.finances.unshift(entry);
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `${matchedKind} registrado: R$ ${parsed.amount.toFixed(2)} - ${parsed.note}`,
      });
      return;
    }

    if (command.startsWith('comprar ')) {
      const text = textMessage.slice(8).trim();
      if (!text) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: comprar <item>' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.shopping = store.shopping || [];
      const item: ShoppingItem = { id: createId('shop'), text, done: false, createdAt: new Date().toISOString() };
      store.shopping.unshift(item);
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Item adicionado: [${item.id.slice(-4)}] ${item.text}` });
      return;
    }

    if (command.startsWith('comprei ')) {
      const target = command.slice(8).trim();
      const store = loadAssistantStore(msg.key.remoteJid);
      const item = (store.shopping || []).find((entry) => entry.id.endsWith(target) || entry.id === target);
      if (!item) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Não achei esse item. Use compras para ver os IDs.' });
        return;
      }
      item.done = true;
      item.doneAt = new Date().toISOString();
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Item marcado como comprado: ${item.text}` });
      return;
    }

    if (command.startsWith('habito ')) {
      const text = textMessage.slice(7).trim();
      if (!text) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: habito <texto>' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.habits = store.habits || [];
      const habit: HabitEntry = { id: createId('hab'), text, createdAt: new Date().toISOString(), doneDates: [] };
      store.habits.unshift(habit);
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Hábito criado: [${habit.id.slice(-4)}] ${habit.text}` });
      return;
    }

    if (command.startsWith('fiz ')) {
      const target = command.slice(4).trim();
      const today = new Date().toISOString().slice(0, 10);
      const store = loadAssistantStore(msg.key.remoteJid);
      const habit = (store.habits || []).find((entry) => entry.id.endsWith(target) || entry.id === target);
      if (!habit) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Não achei esse hábito. Use habitos para ver os IDs.' });
        return;
      }
      if (!habit.doneDates.includes(today)) habit.doneDates.unshift(today);
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Hábito marcado como feito hoje: ${habit.text}` });
      return;
    }

    if (command.startsWith('abasteci ')) {
      const parsed = parseFinanceInput(textMessage.slice(10).trim());
      if (!parsed) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: abasteci <valor> <obs>. Ex: abasteci 220 gasolina podium' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.vehicle = store.vehicle || [];
      store.vehicle.unshift({
        id: createId('veh'),
        kind: 'abastecimento',
        amount: parsed.amount,
        text: parsed.note,
        createdAt: new Date().toISOString(),
      });
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Abastecimento registrado: R$ ${parsed.amount.toFixed(2)} - ${parsed.note}` });
      return;
    }

    if (command.startsWith('manutencao ')) {
      const text = textMessage.slice(11).trim();
      if (!text) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: manutencao <texto>' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      store.vehicle = store.vehicle || [];
      store.vehicle.unshift({
        id: createId('veh'),
        kind: 'manutencao',
        text,
        createdAt: new Date().toISOString(),
      });
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Manutenção registrada: ${text}` });
      return;
    }

    if (command.startsWith('apagar ')) {
      const target = command.slice(7).trim();
      const store = loadAssistantStore(msg.key.remoteJid);
      const removed = removeById(store, target);
      if (!removed) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Não achei esse ID para apagar.' });
        return;
      }
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Apagado: ${removed}` });
      return;
    }

    if (command.startsWith('editar ')) {
      const payload = textMessage.slice(7).trim();
      const [target, ...rest] = payload.split(/\s+/);
      const nextText = rest.join(' ').trim();
      if (!target || !nextText) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: editar <id> <novo texto>' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      const edited = editById(store, target, nextText);
      if (!edited) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Não achei esse ID para editar.' });
        return;
      }
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: 'Item atualizado com sucesso.' });
      return;
    }

    if (command.startsWith('quitar ')) {
      const target = command.slice(7).trim();
      const store = loadAssistantStore(msg.key.remoteJid);
      const settled = settleFinanceById(store, target);
      if (!settled) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Não achei esse financeiro para quitar.' });
        return;
      }
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: settled });
      return;
    }

    if (command.startsWith('concluir ')) {
      const target = command.slice(9).trim();
      const store = loadAssistantStore(msg.key.remoteJid);
      const result = concludeById(store, target);
      if (!result) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Não achei esse ID para concluir.' });
        return;
      }
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: result });
      return;
    }

    if (command.startsWith('buscar ')) {
      const term = textMessage.slice(7).trim().toLowerCase();
      if (!term) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: buscar <termo>' });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      const noteMatches = store.notes.filter((note) => note.text.toLowerCase().includes(term)).slice(0, 5);
      const taskMatches = store.tasks.filter((task) => task.text.toLowerCase().includes(term)).slice(0, 5);
      const calorieMatches = (store.calories || []).filter((entry) => (entry.note || '').toLowerCase().includes(term)).slice(0, 5);
      const financeMatches = (store.finances || []).filter((entry) => entry.note.toLowerCase().includes(term)).slice(0, 5);
      const shoppingMatches = (store.shopping || []).filter((entry) => entry.text.toLowerCase().includes(term)).slice(0, 5);
      const habitMatches = (store.habits || []).filter((entry) => entry.text.toLowerCase().includes(term)).slice(0, 5);
      const vehicleMatches = (store.vehicle || []).filter((entry) => entry.text.toLowerCase().includes(term)).slice(0, 5);
      const appointmentMatches = (store.appointments || []).filter((entry) => entry.text.toLowerCase().includes(term)).slice(0, 5);
      const followUpMatches = (store.followUps || []).filter((entry) => entry.text.toLowerCase().includes(term)).slice(0, 5);
      const lines = [
        ...noteMatches.map((note) => `Nota [${note.id.slice(-4)}]: ${note.text}`),
        ...taskMatches.map((task) => `Tarefa [${task.id.slice(-4)}]: ${task.text}${task.done ? ' (feita)' : ''}`),
        ...calorieMatches.map((entry) => `Calorias [${entry.id.slice(-4)}]: ${entry.calories} kcal${entry.note ? ` (${entry.note})` : ''}`),
        ...financeMatches.map((entry) => `${entry.kind.toUpperCase()} [${entry.id.slice(-4)}]: R$ ${entry.amount.toFixed(2)} ${entry.note}`),
        ...shoppingMatches.map((entry) => `Compra [${entry.id.slice(-4)}]: ${entry.text}${entry.done ? ' (feito)' : ''}`),
        ...habitMatches.map((entry) => `Hábito [${entry.id.slice(-4)}]: ${entry.text}`),
        ...vehicleMatches.map((entry) => `Veículo [${entry.id.slice(-4)}]: ${entry.text}`),
        ...appointmentMatches.map((entry) => `Agenda [${entry.id.slice(-4)}]: ${entry.text}`),
        ...followUpMatches.map((entry) => `Follow-up [${entry.id.slice(-4)}]: ${entry.text}`),
      ];
      await sock.sendMessage(msg.key.remoteJid, { text: lines.length ? lines.join('\n') : 'Nada encontrado para esse termo.' });
      return;
    }

    if (command.startsWith('tarefa ')) {
      const text = textMessage.slice(7).trim();
      if (!text) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: tarefa <texto>' });
        return;
      }
      const scheduledTask = parseReminderInput(text);
      const store = loadAssistantStore(msg.key.remoteJid);
      const task = {
        id: createId('task'),
        text: scheduledTask ? scheduledTask.text : text,
        done: false,
        createdAt: new Date().toISOString(),
        dueAt: scheduledTask ? scheduledTask.dueAt.toISOString() : undefined,
      };
      store.tasks.unshift(task);
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Tarefa criada: [${task.id.slice(-4)}] ${task.text}${task.dueAt ? `\nPrazo: ${formatDateTime(task.dueAt)}` : ''}`,
      });
      return;
    }

    if (command === 'tarefas') {
      const store = loadAssistantStore(msg.key.remoteJid);
      const tasks = store.tasks;
      await sock.sendMessage(msg.key.remoteJid, {
        text: tasks.length
          ? tasks.map((task, index) => `${index + 1}. [${task.id.slice(-4)}] ${task.text}${task.dueAt ? ` - ${formatShortDateTime(task.dueAt)}` : ''}${task.done ? ' (feita)' : ''}`).join('\n')
          : 'Você não tem tarefas.',
      });
      return;
    }

    if (command.startsWith('feito ')) {
      const target = command.slice(6).trim();
      const store = loadAssistantStore(msg.key.remoteJid);
      const task = store.tasks.find((item) => item.id.endsWith(target) || item.id === target);
      if (!task) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Não achei essa tarefa. Use tarefas para ver os IDs.' });
        return;
      }
      task.done = true;
      task.doneAt = new Date().toISOString();
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, { text: `Tarefa concluída: ${task.text}` });
      return;
    }

    if (command.startsWith('lembra ')) {
      const parsed = parseReminderInput(textMessage.slice(7));
      if (!parsed) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use:\nlembra amanha 09:00 pagar conta\nou\nlembra 2026-04-03 14:30 reunião',
        });
        return;
      }
      const store = loadAssistantStore(msg.key.remoteJid);
      const reminder = {
        id: createId('rem'),
        text: parsed.text,
        dueAt: parsed.dueAt.toISOString(),
        sent: false,
        createdAt: new Date().toISOString(),
      };
      store.reminders.unshift(reminder);
      saveAssistantStore(msg.key.remoteJid, store);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Lembrete criado para ${formatDateTime(parsed.dueAt)}.\n${parsed.text}`,
      });
      return;
    }

    if (command.startsWith('resume ')) {
      const input = textMessage.slice(7).trim();
      if (!input) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: resume <texto>' });
        return;
      }
      if (!hasAnyConfiguredAIProvider()) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'IA não configurada. Adicione OLLAMA, OPENROUTER, GEMINI ou CHATGPT no .env.' });
        return;
      }
      const prompt = `Resuma o texto abaixo em português, de forma objetiva:\n\n${input}`;
      const summary = getCurrentAIProvider() === 'chatgpt'
        ? await processWithChatGPT(prompt, msg.key.remoteJid)
        : await processWithGemini(prompt, msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: summary || 'Não consegui gerar o resumo agora.' });
      return;
    }

    if (command.startsWith('responda ')) {
      const payload = textMessage.slice(9).trim();
      const [instruction, original] = payload.split('||').map((part) => part?.trim());
      if (!instruction || !original) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use: responda <estilo/instrução> || <mensagem original>',
        });
        return;
      }
      if (!isAIEnabledFor(getCurrentAIProvider())) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'IA não configurada. Adicione GEMINI_API_KEY ou CHATGPT_API_KEY no .env.' });
        return;
      }
      const prompt = `Crie uma resposta em português.\nEstilo/instrução: ${instruction}\nMensagem original: ${original}`;
      const draft = getCurrentAIProvider() === 'chatgpt'
        ? await processWithChatGPT(prompt, msg.key.remoteJid)
        : await processWithGemini(prompt, msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, { text: draft || 'Não consegui montar a resposta agora.' });
      return;
    }

    if (command.startsWith('python ')) {
      const request = textMessage.slice(7).trim();
      if (!request) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Use: python <o que voce quer que eu programe>',
        });
        return;
      }
      if (!isAIEnabledFor(getCurrentAIProvider())) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'IA não configurada. Adicione GEMINI_API_KEY ou CHATGPT_API_KEY no .env.' });
        return;
      }

      const prompt = [
        'Gere apenas uma resposta util para WhatsApp com foco em codigo Python.',
        'Entregue primeiro um bloco de codigo Python completo e executavel.',
        'Depois, se realmente precisar, adicione no maximo 3 linhas curtas de instrucoes.',
        'Evite explicacao longa.',
        `Pedido: ${request}`,
      ].join('\n');

      const pythonResult = await processWithConfiguredAI(prompt, msg.key.remoteJid);

      await sock.sendMessage(msg.key.remoteJid, {
        text: pythonResult.reply || 'Não consegui gerar o código Python agora.',
      });
      return;
    }

    if (command.startsWith('roteie ')) {
      const input = textMessage.slice(7).trim();
      if (!input) {
        await sock.sendMessage(msg.key.remoteJid, { text: 'Use: roteie <pedido>' });
        return;
      }
      await sock.sendMessage(msg.key.remoteJid, { text: buildRoutePreview(input) });
      return;
    }

    if (['1', 'netflix', 'comprar_netflix', 'produto_netflix'].includes(command)) {
      await sock.sendMessage(msg.key.remoteJid, {
        text: 'Use esse atalho como nota rápida. Exemplo: anota preciso renovar Netflix em maio.',
      });
      return;
    }

    if (['2', 'unitv', 'uni tv', 'comprar_unitv', 'produto_unitv'].includes(command)) {
      await sock.sendMessage(msg.key.remoteJid, {
        text: 'Use esse atalho para tarefas. Exemplo: tarefa revisar servidor amanhã.',
      });
      return;
    }

    if (['3', 'suporte', 'falar_suporte'].includes(command)) {
      await sock.sendMessage(msg.key.remoteJid, {
        text: buildHelpText(),
      });
      return;
    }

    // Comando !clearchat - Limpar histórico de chat
    if (command === '!clearchat') {
      const hasDbHistory = !!sqlite.prepare('SELECT 1 FROM chat_history_store WHERE remote_jid = ?').get(msg.key.remoteJid);
      const historyFile = getChatHistoryFile(msg.key.remoteJid);
      const hasFileHistory = fs.existsSync(historyFile);
      clearChatHistory(msg.key.remoteJid);
      await sock.sendMessage(msg.key.remoteJid, {
        text: hasDbHistory || hasFileHistory
          ? '✅ Histórico de chat limpo com sucesso!'
          : 'ℹ️ Não há histórico de chat para limpar.'
      });
      return;
    }

    // Resposta automática com IA (apenas se houver texto na mensagem e IA estiver habilitada)
    if ((isFreeModeEnabled() ? hasAnyConfiguredAIProvider() : isAIEnabledFor(getCurrentAIProvider())) && textMessage.trim() !== '') {
      console.log(`🤖 Processando mensagem com ${processingProviderLabel}...`);
      // Mostrar indicador de digitação
      try {
        await sock.sendPresenceUpdate('composing', msg.key.remoteJid);
      } catch (error) {
        console.log('⚠️  Erro ao enviar presence update (pode ser normal):', error);
      }

      // Processar mensagem com o provider selecionado
      let aiResponse: string | null = null;
      let effectiveProviderUsed: string | null = getCurrentAIProvider();
      let routeDecisionForLog = routeChicoRequest(textMessage);
      let langGraphTurn:
        | Awaited<ReturnType<typeof executeLangGraphTurn>>
        | null = null;
      try {
        langGraphTurn = await executeLangGraphTurn({
          remoteJid: msg.key.remoteJid,
          text: textMessage,
          provider: getCurrentAIProvider(),
          processWithPreferredAI: processWithPreferredAIReply,
          processWithChatGPT,
          processWithGemini,
          triggerN8nFlow,
          executeOpenHandsTask,
          executeOpenClawTask,
          getOpenClawContext,
          executeCrewAITask,
          executeRegisteredTool: executeRegisteredToolRoute,
          executeNativeTool: executeNativeToolRoute,
        });
        aiResponse = langGraphTurn.reply;
        routeDecisionForLog = langGraphTurn.decision;
        console.log(
          `🧠 LangGraph intent=${langGraphTurn.decision.intent} mode=${langGraphTurn.decision.mode} engine=${langGraphTurn.decision.engine} target=${langGraphTurn.decision.targetEngine || langGraphTurn.decision.engine}`
        );
        console.log(`🧠 LangGraph trace=${langGraphTurn.state.nodeTrace.join(' -> ')}`);
        effectiveProviderUsed = lastEffectiveAIProviderByJid.get(msg.key.remoteJid) || effectiveProviderUsed;
      } catch (error) {
        console.error('⚠️ Falha no orquestrador LangGraph. Aplicando fallback nativo:', error);
        const aiResult = await processWithConfiguredAI(textMessage, msg.key.remoteJid);
        aiResponse = aiResult.reply;
        effectiveProviderUsed = aiResult.effectiveProvider;
      }

      if (aiResponse) {
        await sock.sendMessage(msg.key.remoteJid, {
          text: aiResponse
        });
        if (langGraphTurn?.toolResult?.screenshotPath && fs.existsSync(langGraphTurn.toolResult.screenshotPath)) {
          await sock.sendMessage(msg.key.remoteJid, {
            image: fs.readFileSync(langGraphTurn.toolResult.screenshotPath),
            caption: 'Screenshot do Chico',
          } as any);
        }
        if (langGraphTurn?.toolResult?.imagePath && fs.existsSync(langGraphTurn.toolResult.imagePath)) {
          await sock.sendMessage(msg.key.remoteJid, {
            image: fs.readFileSync(langGraphTurn.toolResult.imagePath),
            caption: langGraphTurn.toolResult.imageCaption || 'Imagem gerada por Chico',
          } as any);
        }
        logInteraction({
          remoteJid: msg.key.remoteJid,
          interactionType: isCommandMessage(command) ? 'command-ai' : 'chat-ai',
          provider: buildInteractionProviderLabel(getCurrentAIProvider(), effectiveProviderUsed || undefined),
          routeIntent: routeDecisionForLog.intent,
          routeMode: routeDecisionForLog.mode,
          routeEngine: routeDecisionForLog.engine,
          targetEngine: routeDecisionForLog.targetEngine || routeDecisionForLog.engine,
          inputText: textMessage,
          outputText: aiResponse,
        });
        const replyProviderLabel = buildInteractionProviderLabel(getCurrentAIProvider(), effectiveProviderUsed || undefined);
        // Verificar se é uma mensagem de erro (começa com "Desculpe")
        if (aiResponse.startsWith('Desculpe')) {
          console.log('⚠️  Mensagem de erro/enquota enviada ao usuário');
        } else {
          console.log(`✅ Resposta enviada via ${replyProviderLabel}!`);
        }
      } else {
        await sock.sendMessage(msg.key.remoteJid, {
          text: 'Desculpe, não consegui processar sua mensagem no momento. Tente novamente mais tarde.'
        });
        console.log(`⚠️  ${processingProviderLabel} não retornou resposta`);
      }

      // Parar indicador de digitação
      try {
        await sock.sendPresenceUpdate('paused', msg.key.remoteJid);
      } catch (error) {
        // Ignorar erro de presence update
      }
    } else if (!hasAnyConfiguredAIProvider() && textMessage.trim() !== '') {
      console.log('ℹ️  Mensagem recebida mas nenhuma IA configurada está disponível. Configure OLLAMA, OPENROUTER, GEMINI ou CHATGPT no arquivo .env');
    }
  } catch (error) {
    console.error('❌ Erro ao enviar mensagem:', error);
  }
}

// Função para inicializar o socket
async function startSocket() {
  if (isStartingSocket) return;
  isStartingSocket = true;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      auth: state,
      logger: pino({ level: 'silent' }) as any,
      printQRInTerminal: false,
      version,
      browser: Browsers.macOS('Desktop'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      defaultQueryTimeoutMs: 60_000,
      shouldIgnoreJid: shouldIgnoreSocketJid,
      shouldSyncHistoryMessage: () => false,
    });

    const originalSendMessage = sock.sendMessage.bind(sock);
    (sock as any).sendMessage = async (...args: any[]) => {
      const result = await (originalSendMessage as any)(...args);
      const id = result?.key?.id;
      if (id) {
        recentOutboundMessageIds.add(id);
        if (recentOutboundMessageIds.size > 200) {
          const first = recentOutboundMessageIds.values().next().value;
          if (first) recentOutboundMessageIds.delete(first);
        }
      }
      return result;
    };

    // Salvar credenciais quando atualizadas
    sock.ev.on('creds.update', saveCreds);

    // Escutar atualizações de conexão
    sock.ev.on('connection.update', async (update: any) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        botConnectionState = 'qr';
        lastQrGeneratedAt = new Date().toISOString();
        try {
          fs.writeFileSync(qrTextFile, qr, 'utf-8');
          const qrSvg = await QRCode.toString(qr, { type: 'svg', margin: 1, width: 360 });
          fs.writeFileSync(qrSvgFile, qrSvg, 'utf-8');
        } catch (error) {
          console.error('Erro ao salvar QR em arquivo:', error);
        }
        // Limpar a tela e mostrar QR Code
        console.clear();
        console.log('\n════════════════════════════════════════');
        console.log('📱 ESCANEIE O QR CODE ABAIXO');
        console.log('   Abra o WhatsApp > Configurações >');
        console.log('   Aparelhos vinculados > Conectar');
        console.log('════════════════════════════════════════\n');
        // Usar tamanho pequeno para melhor leitura
        qrcode.generate(qr, { small: true });
        console.log('\n════════════════════════════════════════');
        console.log('⏳ Aguardando leitura do QR Code...\n');
        console.log(`💾 QR salvo em: ${qrSvgFile}`);
      }

      if (connection === 'close') {
        botConnectionState = 'closed';
        const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
        const shouldReconnect =
          !skipReconnectOnNextClose &&
          statusCode !== DisconnectReason.loggedOut &&
          statusCode !== 440;

        if (skipReconnectOnNextClose) {
          skipReconnectOnNextClose = false;
        }

        console.log(
          'Conexão fechada devido a:',
          lastDisconnect?.error,
          ', reconectando:',
          shouldReconnect
        );

        await triggerBotAlert(
          'whatsapp_connection_closed',
          shouldReconnect ? 'reconnecting' : 'closed',
          String((lastDisconnect?.error as Error | undefined)?.message || 'Conexão encerrada'),
          {
            statusCode: statusCode || null,
            shouldReconnect,
            connectionState: connection,
          }
        );

        sock = null;
        if (reminderInterval) {
          clearInterval(reminderInterval);
          reminderInterval = null;
        }

        if (shouldReconnect) {
          if (reconnectTimeout) clearTimeout(reconnectTimeout);
          reconnectTimeout = setTimeout(() => {
            startSocket().catch((error) => console.error('Erro ao reconectar:', error));
          }, 5_000);
        }
      } else if (connection === 'open') {
        botConnectionState = 'open';
        try {
          if (fs.existsSync(qrSvgFile)) fs.unlinkSync(qrSvgFile);
        } catch {}
        try {
          if (fs.existsSync(qrTextFile)) fs.unlinkSync(qrTextFile);
        } catch {}
        if (reconnectTimeout) {
          clearTimeout(reconnectTimeout);
          reconnectTimeout = null;
        }
        if (reminderInterval) clearInterval(reminderInterval);
        reminderInterval = setInterval(() => {
          runReminderCheck().catch((error) => console.error('Erro no verificador de lembretes:', error));
        }, 60_000);
        if (automationInterval) clearInterval(automationInterval);
        automationInterval = setInterval(() => {
          runDailyAutomations().catch((error) => console.error('Erro nas automações diárias:', error));
        }, 300_000);
        console.clear();
        console.log('\n════════════════════════════════════════');
        console.log('✅ BOT CONECTADO AO WHATSAPP COM SUCESSO!');
        console.log('════════════════════════════════════════');
        console.log('\n📋 Comandos disponíveis:');
        console.log('   • ajuda      - menu do assistente');
        console.log('   • anota      - salva notas');
        console.log('   • tarefa     - cria tarefas');
        console.log('   • lembra     - cria lembretes');
        console.log('   • buscar     - busca notas e tarefas');
        console.log('   • responda   - cria resposta pronta');
        console.log('   • resume     - resume texto');
        console.log('   • !button    - menu rápido');
        console.log('\n🤖 Status da IA:');
        console.log(`   Provider selecionado: ${getCurrentAIProvider().toUpperCase()}`);
        console.log('\n   📊 Gemini AI:');
        if (GEMINI_ENABLED) {
          console.log(`   ✅ HABILITADO (Modelo: ${GEMINI_MODEL})`);
        } else {
          console.log('   ❌ DESABILITADO');
          console.log('   📝 Para habilitar: Configure GEMINI_API_KEY no .env');
          console.log('   🔗 Obtenha sua API key em: https://makersuite.google.com/app/apikey');
        }
        console.log('\n   📊 ChatGPT:');
        if (CHATGPT_ENABLED) {
          console.log(`   ✅ HABILITADO (Modelo: ${CHATGPT_MODEL})`);
        } else {
          console.log('   ❌ DESABILITADO');
          console.log('   📝 Para habilitar: Configure CHATGPT_API_KEY no .env');
          console.log('   🔗 Obtenha sua API key em: https://platform.openai.com/api-keys');
        }
        console.log('\n   📊 OpenRouter:');
        if (OPENROUTER_ENABLED) {
          console.log(`   ✅ HABILITADO (Modelo: ${OPENROUTER_MODEL})`);
        } else {
          console.log('   ❌ DESABILITADO');
          console.log('   📝 Para habilitar: Configure OPENROUTER_API_KEY e OPENROUTER_MODEL no .env');
        }
        console.log('\n   📊 Ollama:');
        if (OLLAMA_ENABLED) {
          console.log(`   ✅ HABILITADO (${OLLAMA_BASE_URL} | Modelo: ${OLLAMA_MODEL})`);
        } else {
          console.log('   ❌ DESABILITADO');
          console.log('   📝 Para habilitar: Configure OLLAMA_BASE_URL e OLLAMA_MODEL no .env');
        }
        console.log(`\n   💸 Modo gratuito: ${isFreeModeEnabled() ? `ATIVO (${AI_FALLBACK_ORDER.join(' -> ')})` : 'DESLIGADO'}`);
        if (isFreeModeEnabled() ? hasAnyConfiguredAIProvider() : isAIEnabledFor(getCurrentAIProvider())) {
          console.log(`\n   ✅ IA ATIVA - ${isFreeModeEnabled() ? `fluxo preferencial: ${AI_FALLBACK_ORDER.join(' -> ')}` : `o bot responderá automaticamente usando ${getCurrentAIProvider().toUpperCase()}`}`);
        } else {
          console.log('\n   ⚠️  NENHUMA IA HABILITADA');
          console.log('   📝 Configure pelo menos um provider no arquivo .env');
          console.log('   📝 Use AI_FREE_MODE=true para priorizar Ollama/OpenRouter/Gemini antes do ChatGPT');
        }
        console.log('\n💬 Aguardando mensagens...\n');
      }
    });

    // Escutar mensagens recebidas
    sock.ev.on('messages.upsert', async ({ messages, type }: { messages: proto.IWebMessageInfo[], type: string }) => {
      console.log(`📥 upsert type=${type} count=${messages?.length ?? 0}`);
      if (type === 'notify' || type === 'append') {
        for (const msg of messages) {
          if (shouldIgnoreSocketJid(msg?.key?.remoteJid ?? undefined)) {
            continue;
          }
          if (msg?.key?.id && recentOutboundMessageIds.has(msg.key.id)) {
            recentOutboundMessageIds.delete(msg.key.id);
            continue;
          }
          if (msg?.key?.id && recentProcessedMessageIds.has(msg.key.id)) {
            continue;
          }
          if (msg?.key?.id) {
            recentProcessedMessageIds.add(msg.key.id);
            if (recentProcessedMessageIds.size > 1000) {
              const first = recentProcessedMessageIds.values().next().value;
              if (first) recentProcessedMessageIds.delete(first);
            }
          }
          try {
            console.log('🧾 payload:', JSON.stringify({
              remoteJid: msg?.key?.remoteJid,
              fromMe: msg?.key?.fromMe,
              id: msg?.key?.id,
              messageKeys: Object.keys(msg?.message || {}),
              pushName: msg?.pushName,
            }));
          } catch {}
          await handleMessage(msg);
        }
      }
    });

    // Escutar interações com botões/listas
    sock.ev.on('messages.update', async (updates: any[]) => {
      for (const update of updates) {
        if (update.update.pollUpdates) {
          // Handle poll updates if needed
        }
      }
    });

    console.log('🚀 Bot iniciado, aguardando conexão...');
  } catch (error) {
    console.error('❌ Erro ao iniciar o bot:', error);
    process.exit(1);
  } finally {
    isStartingSocket = false;
  }
}

// Iniciar o bot
startSocket();
startDashboardServer();

// Manter o processo rodando
process.on('SIGINT', () => {
  console.log('\n👋 Encerrando o bot...');
  if (reminderInterval) clearInterval(reminderInterval);
  if (automationInterval) clearInterval(automationInterval);
  if (reconnectTimeout) clearTimeout(reconnectTimeout);
  process.exit(0);
});
