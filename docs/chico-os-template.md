# Chico OS Base Template

## Objetivo

Ter uma base única para o `Chico OS` crescer como:

- assistente pessoal
- operador técnico
- arquiteto de solução
- executor de automações
- runtime de produto

Sem depender de um único arquivo monolítico.

## Estrutura base

### 1. Core

- `src/chico/core`
- `src/index.ts`

Responsável por:

- WhatsApp
- painel
- contexto do usuário
- memória operacional
- integração com runtime

### 2. Runtime e governança

- `src/chico/runtime`

Responsável por:

- provider ativo
- autonomia
- política de permissão
- auditoria
- pendências

### 3. Router e LangGraph

- `src/chico/router`
- `src/chico/langgraph`
- `src/chico/engines/langgraph-orchestrator.ts`

Responsável por:

- classificar intenção
- extrair entidades
- planejar ações
- decidir tool vs engine
- gerar trace por node

### 4. Tool Registry

- `src/chico/tools`

Responsável por:

- contratos formais das tools
- escopo
- permissão
- execução real
- catálogo operacional no painel

### 5. Engines incrementais

- `src/chico/engines`

Responsável por:

- `n8n`
- `CrewAI`
- `OpenClaw`
- `OpenHands`

## Fluxo operacional

1. pedido entra
2. LangGraph classifica
3. actions são planejadas
4. registry ou engine executa
5. policy audita
6. painel mostra traces, logs e pendências
7. resposta volta ao WhatsApp

## Casos de uso que esse template cobre

- criar backend
- estruturar VPS
- montar app base
- organizar fluxo no n8n
- desenhar arquitetura do produto
- operar deploy
- responder com execução real

## Próxima expansão

- mover mais rotas manuais do `src/index.ts` para o registry
- persistir mais estado do LangGraph
- adicionar sessões longas por tarefa
- separar melhor transporte, execução e memória
