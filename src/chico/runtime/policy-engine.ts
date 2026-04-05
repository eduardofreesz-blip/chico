import type { AutonomyLevel } from '../types/runtime';

export type ActionCategory =
  | 'message_send'
  | 'routine_briefing'
  | 'external_webhook'
  | 'ops_restart'
  | 'session_reset'
  | 'financial_flow'
  | 'dev_execution';

export type PolicyDecisionStatus = 'allowed' | 'requires_approval' | 'blocked';

export type PolicyDecision = {
  status: PolicyDecisionStatus;
  allowed: boolean;
  requiresConfirmation: boolean;
  reason: string;
};

const autonomyRank: Record<AutonomyLevel, number> = {
  observer: 0,
  assisted: 1,
  'semi-auto': 2,
  autonomous: 3,
};

function atLeast(current: AutonomyLevel, minimum: AutonomyLevel): boolean {
  return autonomyRank[current] >= autonomyRank[minimum];
}

export function evaluatePolicy(level: AutonomyLevel, category: ActionCategory): PolicyDecision {
  switch (category) {
    case 'message_send':
    case 'routine_briefing':
      return {
        status: 'allowed',
        allowed: atLeast(level, 'observer'),
        requiresConfirmation: false,
        reason: 'Mensagens e briefings são ações básicas do assistente.',
      };
    case 'external_webhook':
      if (!atLeast(level, 'assisted')) {
        return {
          status: 'blocked',
          allowed: false,
          requiresConfirmation: false,
          reason: 'Webhooks externos exigem ao menos autonomia assistida.',
        };
      }
      return {
        status: level === 'assisted' ? 'requires_approval' : 'allowed',
        allowed: true,
        requiresConfirmation: level === 'assisted',
        reason: 'Webhooks externos exigem ao menos autonomia assistida.',
      };
    case 'ops_restart':
      if (!atLeast(level, 'semi-auto')) {
        return {
          status: 'blocked',
          allowed: false,
          requiresConfirmation: false,
          reason: 'Ações operacionais devem ficar acima do modo assistido.',
        };
      }
      return {
        status: level === 'semi-auto' ? 'requires_approval' : 'allowed',
        allowed: true,
        requiresConfirmation: level === 'semi-auto',
        reason: 'Ações operacionais devem ficar acima do modo assistido.',
      };
    case 'session_reset':
      if (!atLeast(level, 'autonomous')) {
        return {
          status: 'blocked',
          allowed: false,
          requiresConfirmation: false,
          reason: 'Reset de sessão exige autonomia máxima e confirmação explícita.',
        };
      }
      return {
        status: 'allowed',
        allowed: true,
        requiresConfirmation: false,
        reason: 'Reset de sessão fica liberado quando o Chico está em autonomia máxima.',
      };
    case 'financial_flow':
      if (!atLeast(level, 'semi-auto')) {
        return {
          status: 'blocked',
          allowed: false,
          requiresConfirmation: false,
          reason: 'Fluxos financeiros exigem pelo menos semi-autonomia.',
        };
      }
      return {
        status: level === 'autonomous' ? 'allowed' : 'requires_approval',
        allowed: true,
        requiresConfirmation: level !== 'autonomous',
        reason: 'Fluxos financeiros exigem pelo menos semi-autonomia.',
      };
    case 'dev_execution':
      if (!atLeast(level, 'semi-auto')) {
        return {
          status: 'blocked',
          allowed: false,
          requiresConfirmation: false,
          reason: 'Execução dev pesada exige nível semi-autônomo ou acima.',
        };
      }
      return {
        status: level === 'semi-auto' ? 'requires_approval' : 'allowed',
        allowed: true,
        requiresConfirmation: level === 'semi-auto',
        reason: 'Execução dev pesada exige nível semi-autônomo ou acima.',
      };
    default:
      return {
        status: 'blocked',
        allowed: false,
        requiresConfirmation: true,
        reason: 'Categoria de ação não reconhecida.',
      };
  }
}

export function getAutonomyLabel(level: AutonomyLevel): string {
  switch (level) {
    case 'observer':
      return 'Observador';
    case 'assisted':
      return 'Assistido';
    case 'semi-auto':
      return 'Semi-autônomo';
    case 'autonomous':
      return 'Autônomo';
  }
}
