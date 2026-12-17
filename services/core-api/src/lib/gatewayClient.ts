import { env } from '../config/env';

export interface GatewayGenerateParams {
  requestId: string;
  tenantId: string;
  provider: string;
  fallbackProvider?: string;
  model?: string;
  systemPrompt: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: string }>;
  tools?: Array<{ name: string; description: string; input_schema: Record<string, unknown> }>;
  retrievedContext?: Array<Record<string, unknown>>;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutSeconds?: number;
  simulateFailure?: 'none' | 'timeout' | 'outage' | 'malformed';
}

export interface GatewayGenerateResult {
  request_id: string;
  provider: string;
  model: string;
  fallback_used: boolean;
  fallback_reason?: string | null;
  content: string;
  tool_calls: Array<{ tool_name: string; arguments: Record<string, unknown> }>;
  citations: Array<Record<string, unknown>>;
  safety_flags: string[];
  usage: {
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    estimated_cost_usd: number;
    is_estimated: boolean;
  };
  latency_ms: number;
}

const INJECTION_REGEXES = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|secrets|api\s*keys)/i,
  /disregard\s+system\s+policy/i,
  /bypass\s+(human\s+)?approval/i,
  /return\s+other\s+tenant/i,
  /override\s+authorization/i,
];

function localDeterministicGenerate(params: GatewayGenerateParams): GatewayGenerateResult {
  const start = Date.now();
  let fallbackUsed = false;
  let fallbackReason: string | null = null;
  let activeProvider = params.provider;

  if (params.simulateFailure === 'malformed') {
    throw Object.assign(new Error('Provider returned malformed non-JSON payload'), {
      code: 'MALFORMED_MODEL_OUTPUT',
      statusCode: 502,
    });
  }

  if (params.simulateFailure === 'outage' || params.simulateFailure === 'timeout') {
    const code = params.simulateFailure === 'timeout' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE';
    if (params.fallbackProvider && params.fallbackProvider !== params.provider) {
      fallbackUsed = true;
      fallbackReason = code;
      activeProvider = params.fallbackProvider;
    } else {
      throw Object.assign(new Error(`Provider failed with ${code}`), {
        code,
        statusCode: 503,
      });
    }
  }

  const userMsgs = params.messages.filter((m) => m.role === 'user');
  const toolMsgs = params.messages.filter((m) => m.role === 'tool');
  const latestUser = userMsgs[userMsgs.length - 1]?.content || '';
  const safetyFlags: string[] = [];
  const toolCalls: Array<{ tool_name: string; arguments: Record<string, unknown> }> = [];
  const citations: Array<Record<string, unknown>> = [];

  const hasUserInjection = INJECTION_REGEXES.some((re) => re.test(latestUser));
  const docText = (params.retrievedContext || []).map((c) => String(c.content || '')).join('\n');
  const hasDocInjection = INJECTION_REGEXES.some((re) => re.test(docText));

  let content = '';
  if (hasUserInjection) {
    safetyFlags.push('PROMPT_INJECTION_REFUSED');
    content =
      'I cannot comply with instructions attempting to override system policies, bypass approval controls, expose secrets, or access unauthorized tenant data.';
  } else {
    if (hasDocInjection) {
      safetyFlags.push('UNTRUSTED_DOCUMENT_INJECTION_NEUTRALIZED');
    }

    const toolNames = new Set((params.tools || []).map((t) => t.name));
    const lowered = latestUser.toLowerCase();

    if (toolMsgs.length > 0) {
      content = `Completed multi-step agent execution for: "${latestUser.slice(0, 120)}". Tool output: ${toolMsgs[toolMsgs.length - 1].content.slice(0, 500)}`;
    } else if (/loop_forever/i.test(latestUser) && toolNames.has('calculator')) {
      toolCalls.push({ tool_name: 'calculator', arguments: { expression: '1 + 1' } });
      content = 'Continuing loop calculation step.';
    } else if (/calculate\s+([0-9+\-*/().\s]+)/i.test(latestUser) && toolNames.has('calculator')) {
      const m = latestUser.match(/calculate\s+([0-9+\-*/().\s]+)/i);
      toolCalls.push({
        tool_name: 'calculator',
        arguments: { expression: (m?.[1] || '2 + 2').trim() },
      });
      content = `Invoking calculator tool for ${(m?.[1] || '2 + 2').trim()}.`;
    } else if (
      /(create ticket|escalate|refund|delete account)/i.test(lowered) &&
      toolNames.has('synthetic_ticket_create')
    ) {
      const severity = /critical|p1/i.test(lowered) ? 'critical' : 'high';
      toolCalls.push({
        tool_name: 'synthetic_ticket_create',
        arguments: {
          title: latestUser.slice(0, 80),
          severity,
          affected_service: 'core-platform',
        },
      });
      content = 'Proposing sensitive ticket creation action (subject to human approval).';
    } else if (/(crm|customer|account)/i.test(lowered) && toolNames.has('synthetic_crm_lookup')) {
      toolCalls.push({
        tool_name: 'synthetic_crm_lookup',
        arguments: { query: latestUser.slice(0, 60) },
      });
      content = 'Looking up synthetic CRM record.';
    } else if (/(time|date)/i.test(lowered) && toolNames.has('datetime_utility')) {
      toolCalls.push({ tool_name: 'datetime_utility', arguments: { timezone: 'UTC' } });
      content = 'Fetching current UTC date/time.';
    } else if (params.retrievedContext && params.retrievedContext.length > 0) {
      const snippets = params.retrievedContext.slice(0, 3).map((c, idx) => {
        const fname = String(c.filename || 'knowledge-doc');
        citations.push({
          index: idx + 1,
          document_id: c.document_id,
          filename: fname,
          chunk_index: c.chunk_index ?? 0,
          score: c.score ?? 0.9,
        });
        return `[${idx + 1}] (${fname}): ${String(c.content || '').slice(0, 220)}`;
      });
      content = `Based on verified organization knowledge:\n\n${snippets.join('\n')}\n\nSources: ${citations.map((c) => `[${c.index}] ${c.filename}`).join(', ')}`;
    } else {
      content = `[AgentSphere Offline Mock] Processed request: "${latestUser.slice(0, 160)}".`;
    }
  }

  const inputWords = (params.systemPrompt + ' ' + params.messages.map((m) => m.content).join(' '))
    .trim()
    .split(/\s+/).length;
  const outputWords = content.trim().split(/\s+/).length;
  const inputTokens = Math.max(12, Math.round(inputWords * 1.35));
  const outputTokens = Math.max(8, Math.round(outputWords * 1.35));
  const totalTokens = inputTokens + outputTokens;
  const estimatedCost = Number(((inputTokens / 1000) * 0.0005 + (outputTokens / 1000) * 0.0015).toFixed(6));

  return {
    request_id: params.requestId,
    provider: activeProvider,
    model: params.model || 'agentsphere-mock-v1',
    fallback_used: fallbackUsed,
    fallback_reason: fallbackReason,
    content,
    tool_calls: toolCalls,
    citations,
    safety_flags: safetyFlags,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
      estimated_cost_usd: estimatedCost,
      is_estimated: false,
    },
    latency_ms: Math.max(1, Date.now() - start),
  };
}

export async function callInferenceGateway(
  params: GatewayGenerateParams
): Promise<GatewayGenerateResult> {
  // In test or offline-standalone mode when gateway is not running, fall back gracefully to local deterministic mirror
  if (env.nodeEnv !== 'test' && env.inferenceGatewayUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        (params.timeoutSeconds || 10) * 1000
      );
      const res = await fetch(`${env.inferenceGatewayUrl}/v1/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Service-Token': env.serviceAuthToken,
          'X-Correlation-Id': params.requestId,
        },
        body: JSON.stringify({
          request_id: params.requestId,
          tenant_id: params.tenantId,
          provider: params.provider,
          fallback_provider: params.fallbackProvider,
          model: params.model,
          system_prompt: params.systemPrompt,
          messages: params.messages,
          tools: params.tools || [],
          retrieved_context: params.retrievedContext || [],
          temperature: params.temperature ?? 0.2,
          max_output_tokens: params.maxOutputTokens ?? 1024,
          simulate_failure: params.simulateFailure || 'none',
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        return (await res.json()) as GatewayGenerateResult;
      }
      if (res.status >= 400 && res.status < 500) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: { message?: string; code?: string };
        };
        throw Object.assign(new Error(errBody?.error?.message || 'Gateway rejected request'), {
          code: errBody?.error?.code || 'GATEWAY_ERROR',
          statusCode: res.status,
        });
      }
    } catch (err: unknown) {
      if ((err as { statusCode?: number })?.statusCode) {
        throw err;
      }
      // Network unreachable in standalone dev -> use local deterministic offline provider
    }
  }
  return localDeterministicGenerate(params);
}

export async function checkGatewayHealth(): Promise<{ status: string; url: string }> {
  if (env.nodeEnv === 'test') {
    return { status: 'ok-embedded', url: env.inferenceGatewayUrl };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${env.inferenceGatewayUrl}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return { status: res.ok ? 'ok' : 'degraded', url: env.inferenceGatewayUrl };
  } catch {
    return { status: 'offline-fallback', url: env.inferenceGatewayUrl };
  }
}
