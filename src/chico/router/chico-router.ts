import type { RouteDecision } from '../types/runtime';

export function routeChicoRequest(input: string): RouteDecision {
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (/(^|\b)(clima|tempo|previsao|previsao do tempo|vai chover|chover hoje|chance de chuva)\b/.test(normalized)) {
    return {
      intent: 'operations',
      confidence: 0.96,
      mode: 'tool',
      engine: 'langgraph',
      targetEngine: 'native',
      nodePath: ['ingest', 'memory', 'route:weather-tool', 'execute:tool', 'fallback:native'],
      reason: 'Pedido de clima roteado para a ferramenta nativa de consulta em tempo real.',
    };
  }

  if (
    /^(db|ssh|browser|imagem|whatsapp enviar)\b/.test(normalized) ||
    /^(github|calendario|crm|ads|email|arquivo|terminal|http|webhook)\b/.test(normalized) ||
    /(logs?\s+(do|da)\s+(chico|n8n|n8n-local)|git status|git diff|git log)/.test(normalized) ||
    /(buscar\s+no\s+projeto|busque\s+no\s+projeto|listar\s+arquivos|liste\s+arquivos|status\s+do\s+painel)/.test(normalized) ||
    /((liga|ligar|acende|desliga|desligar|apaga|alterna|toggle|status).*(luz|lampada|tomada|switch|ventilador|dispositivo|bomba))/.test(normalized) ||
    /((listar|liste|mostre).*(dispositivos?).*(ewelink|ihost)?)/.test(normalized) ||
    /((ewelink|ihost).*(liga|ligar|desliga|desligar|status|listar|dispositivo|bomba))/.test(normalized) ||
    /(gera(r)?|cria(r)?).*(imagem|foto|arte)/.test(normalized) ||
    /(leia|ler|analisa|analisar|resuma).*(site|p[aá]gina|url|link|https?:\/\/)/.test(normalized) ||
    /(abra|abrir|abre|screenshot|print|captura).*(https?:\/\/)/.test(normalized) ||
    /(liste|mostre).*(tabelas).*(sqlite|banco)/.test(normalized) ||
    /(schema|estrutura).*(tabela)/.test(normalized) ||
    /(sql|consulta).*(sqlite|banco)/.test(normalized) ||
    /(envia|enviar|manda).*(mensagem).*(whatsapp)/.test(normalized) ||
    /(github|reposit[oó]rio|issues|pull request|pr #)/.test(normalized) ||
    /(calend[aá]rio|agenda de hoje|sincroniza.*calend[aá]rio)/.test(normalized) ||
    /(crm|lead|ads|campanha|email para|envia email)/.test(normalized) ||
    /(arquivo|terminal|webhook|http get|http post)/.test(normalized)
  ) {
    return {
      intent: 'operations',
      confidence: 0.93,
      mode: 'tool',
      engine: 'langgraph',
      targetEngine: 'native',
      nodePath: ['ingest', 'memory', 'route:tool-native', 'execute:tool', 'fallback:native'],
      reason: 'Pedido com perfil de tool operacional roteado para execução nativa segura.',
    };
  }

  if (/(pm2|nginx|monitoramento|incidente|rollback|produção|producao|health check|alerta automático|alerta automatico)/.test(normalized)) {
    return {
      intent: 'operations',
      confidence: 0.9,
      mode: 'dev',
      engine: 'langgraph',
      targetEngine: 'openhands',
      nodePath: ['ingest', 'memory', 'route:ops', 'delegate:openhands', 'fallback:native'],
      reason: 'Pedido operacional/infra roteado para a futura engine dev/ops.',
    };
  }

  if (/(crm|lead|proposta|follow-up|followup|conversão|conversao|objeção|objecao|fechamento|upsell|cadência de venda|cadencia de venda)/.test(normalized)) {
    return {
      intent: 'commerce',
      confidence: 0.88,
      mode: 'specialist',
      engine: 'langgraph',
      targetEngine: 'crewai',
      nodePath: ['ingest', 'memory', 'route:sales', 'delegate:crewai', 'fallback:native'],
      reason: 'Pedido comercial/CRM roteado para especialistas de vendas.',
    };
  }

  if (/(caixa|margem|lucro|cobrança|cobranca|inadimpl|recebimento|despesa|financeiro|fluxo de caixa)/.test(normalized)) {
    return {
      intent: 'operations',
      confidence: 0.86,
      mode: 'tool',
      engine: 'langgraph',
      targetEngine: 'openclaw',
      nodePath: ['ingest', 'memory', 'route:finance', 'delegate:openclaw', 'fallback:native'],
      reason: 'Pedido financeiro operacional roteado para a camada pessoal/operacional.',
    };
  }

  if (/(sintoma|dor|febre|mal estar|pressão|pressao|triagem|saúde|saude|efeito colateral)/.test(normalized)) {
    return {
      intent: 'general',
      confidence: 0.79,
      mode: 'direct',
      engine: 'langgraph',
      targetEngine: 'native',
      nodePath: ['ingest', 'memory', 'route:health-triage', 'execute:native'],
      reason: 'Pedido de triagem inicial tratado com resposta direta e prudente.',
    };
  }

  if (/(c[oó]digo|api|bug|deploy|python|node|typescript|sql|docker|server|backend|frontend)/.test(normalized)) {
    return {
      intent: 'development',
      confidence: 0.92,
      mode: 'dev',
      engine: 'langgraph',
      targetEngine: 'openhands',
      nodePath: ['ingest', 'memory', 'route:dev', 'delegate:openhands', 'fallback:native'],
      reason: 'Pedido técnico roteado pelo LangGraph para a futura engine dev.',
    };
  }

  if (/(pesquise|compare|estrat[eé]gia|planejamento|an[aá]lise profunda|pesquisa)/.test(normalized)) {
    return {
      intent: 'research',
      confidence: 0.84,
      mode: 'specialist',
      engine: 'langgraph',
      targetEngine: 'crewai',
      nodePath: ['ingest', 'memory', 'route:specialist', 'delegate:crewai', 'fallback:native'],
      reason: 'Pedido com potencial de colaboração entre especialistas via LangGraph.',
    };
  }

  if (/(tarefa|agenda|lembra|resumo|organiza|planeja meu dia|prioridade|meta|compras|financeiro)/.test(normalized)) {
    return {
      intent: 'operations',
      confidence: 0.82,
      mode: 'tool',
      engine: 'langgraph',
      targetEngine: 'openclaw',
      nodePath: ['ingest', 'memory', 'route:tool', 'delegate:openclaw', 'fallback:native'],
      reason: 'Pedido operacional/stateful roteado para a futura camada pessoal/autônoma.',
    };
  }

  if (/(webhook|integra[cç][aã]o|automatiza|automac[aã]o|cron|dispara|notifica|email|planilha|api externa|fluxo)/.test(normalized)) {
    return {
      intent: 'automation',
      confidence: 0.87,
      mode: 'long-run',
      engine: 'langgraph',
      targetEngine: 'n8n',
      nodePath: ['ingest', 'memory', 'route:automation', 'delegate:n8n', 'fallback:native'],
      reason: 'Pedido com perfil de automação ou integração roteado para a futura camada n8n.',
    };
  }

  if (/(pedido|recarga|pix|netflix|unitv|uni tv|cliente quer|venda|comprar plano)/.test(normalized)) {
    return {
      intent: 'commerce',
      confidence: 0.9,
      mode: 'long-run',
      engine: 'langgraph',
      targetEngine: 'n8n',
      nodePath: ['ingest', 'memory', 'route:order', 'delegate:n8n', 'fallback:native'],
      reason: 'Pedido comercial roteado para automação externa via n8n.',
    };
  }

  return {
    intent: 'general',
    confidence: 0.58,
    mode: 'direct',
    engine: 'langgraph',
    targetEngine: 'native',
    nodePath: ['ingest', 'memory', 'route:direct', 'execute:native'],
    reason: 'Pedido tratado pelo orquestrador principal com execução nativa.',
  };
}
