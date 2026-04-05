# Chico OS Architecture

## Objetivo

Transformar o Chico em um assistente operacional unificado, com interface principal via WhatsApp, capaz de:

- responder como assistente geral
- executar ferramentas reais
- acionar especialistas multiagente
- executar tarefas pesadas de desenvolvimento
- manter memória, estado e controles operacionais

## Princípios

- Um rosto só para o usuário: Chico
- Um orquestrador central decide o caminho de execução
- Cada engine entra apenas quando necessária
- Estado e memória ficam fora das engines
- O bot do WhatsApp continua funcional durante a migração

## Motores

### 1. Chico Core

Responsável por:

- entrada e saída no WhatsApp
- painel
- configuração dinâmica
- memória e preferências do usuário
- autorização e limites
- registro de execuções

### 2. LangGraph Orchestrator

Usar como cérebro operacional principal.

Responsável por:

- classificar intenção
- escolher modo de execução
- controlar estado da conversa
- chamar tools
- decidir quando chamar especialistas
- decidir quando chamar o dev engine

Uso ideal no Chico:

- roteamento geral
- memória de trabalho
- workflows longos e stateful
- checkpoints e retomada

### 3. CrewAI Specialist Layer

Usar como camada opcional de especialistas.

Responsável por:

- tarefas que realmente se beneficiam de papéis distintos
- pesquisa + análise + redação + revisão
- fluxos colaborativos orientados por objetivo

Uso ideal no Chico:

- pesquisa profunda
- planejamento estratégico
- criação de conteúdo
- análise comparativa

Não usar como runtime padrão de tudo.

### 4. OpenHands-style Dev Engine

Usar como engine de desenvolvimento pesado.

Responsável por:

- código
- arquivos
- terminal
- debug
- refactor
- automações técnicas

Uso ideal no Chico:

- "modo dev extremo"
- tarefas longas de software
- manutenção de projetos

Não usar como núcleo do assistente pessoal.

## Arquitetura alvo

```text
WhatsApp / Dashboard
        |
        v
     Chico Core
        |
        v
   LangGraph Router
    |      |      |
    |      |      +--> OpenHands Dev Engine
    |      |
    |      +---------> CrewAI Specialists
    |
    +---------------> Native Tools / Memory / Store / Integrations
```

## Modos de execução

### Direct

Resposta curta sem ferramentas.

### Tool

Executa uma ou mais ferramentas e responde.

### Specialist

Aciona especialistas colaborativos.

### Dev

Aciona engine de desenvolvimento.

### Long-run

Executa tarefa mais longa, com status, checkpoints e retorno posterior.

## Fases de implementação

### Fase 1

- modularizar o projeto atual
- extrair runtime config
- criar interfaces de router, engines e tools
- manter `src/index.ts` como entrypoint

### Fase 2

- adicionar roteador interno do Chico
- criar classificação de intenção e execução por capability
- registrar execuções no painel

### Fase 3

- integrar LangGraph como orchestrator principal
- mover fluxo de decisão do Chico para graph

### Fase 4

- integrar CrewAI como specialist engine
- ativar apenas em tarefas que precisem de colaboração

### Fase 5

- integrar OpenHands-style dev engine
- expor modo dev forte com sessão e acompanhamento

## Regras de produto

- o usuário nunca precisa saber qual engine foi usada, a menos que você queira mostrar
- cada execução deve ter motivo claro
- falha de uma engine não pode derrubar o Chico
- memória e configurações não podem depender de uma engine específica

## Decisão recomendada

- Core e orquestração: LangGraph
- Especialistas: CrewAI
- Desenvolvimento pesado: OpenHands-style engine

## Próximo passo técnico

Criar módulos-base:

- `src/chico/core`
- `src/chico/runtime`
- `src/chico/router`
- `src/chico/engines`
- `src/chico/tools`
- `src/chico/types`

Sem mover toda a lógica atual de uma vez.
