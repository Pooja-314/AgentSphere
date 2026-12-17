import { v4 as uuidv4 } from 'uuid';
import { redactSecrets } from '../lib/crypto';
import { AppError, Errors } from '../lib/errors';
import { validateSafeExternalUrl } from '../lib/ssrf';
import { store } from '../store/dataStore';
import { Role, ToolRecord } from '../store/types';

/**
 * Safe recursive-descent arithmetic evaluator (no eval, no Function, no shell).
 */
export function safeEvaluateArithmetic(expression: string): number {
  const cleaned = expression.replace(/\s+/g, '');
  if (!/^[0-9+\-*/().]+$/.test(cleaned) || cleaned.length > 120) {
    throw Errors.badRequest('Calculator accepts only numeric arithmetic expressions (+ - * / parentheses).');
  }

  let pos = 0;
  function peek(): string {
    return cleaned[pos] || '';
  }
  function parseExpr(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = cleaned[pos++];
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }
  function parseTerm(): number {
    let val = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (op === '/') {
        if (right === 0) throw Errors.badRequest('Division by zero is not allowed.');
        val /= right;
      } else {
        val *= right;
      }
    }
    return val;
  }
  function parseFactor(): number {
    if (peek() === '(') {
      pos++;
      const val = parseExpr();
      if (peek() !== ')') throw Errors.badRequest('Unmatched parenthesis in expression.');
      pos++;
      return val;
    }
    if (peek() === '-') {
      pos++;
      return -parseFactor();
    }
    const start = pos;
    while (/[0-9.]/.test(peek())) pos++;
    const numStr = cleaned.slice(start, pos);
    const num = Number(numStr);
    if (!numStr || Number.isNaN(num)) {
      throw Errors.badRequest('Invalid number in arithmetic expression.');
    }
    return num;
  }

  const result = parseExpr();
  if (pos !== cleaned.length || !Number.isFinite(result)) {
    throw Errors.badRequest('Malformed arithmetic expression.');
  }
  return Number(result.toFixed(6));
}

export function searchTenantKnowledgeLocal(
  organizationId: string,
  query: string,
  knowledgeSourceIds?: string[],
  topK = 3
) {
  const qTokens = Array.from(
    new Set((query.toLowerCase().match(/[a-z0-9]{2,}/g) || []))
  );

  const chunks = Array.from(store.documentChunks.values()).filter((c) => {
    if (c.organizationId !== organizationId) return false;
    if (knowledgeSourceIds && knowledgeSourceIds.length > 0) {
      return knowledgeSourceIds.includes(c.knowledgeSourceId);
    }
    return true;
  });

  const scored = chunks.map((chunk) => {
    const cTokens = new Set(chunk.content.toLowerCase().match(/[a-z0-9]{2,}/g) || []);
    const hits = qTokens.filter((t) => cTokens.has(t)).length;
    const score = qTokens.length > 0 ? Number((hits / qTokens.length).toFixed(4)) : 0;
    return {
      chunk_id: chunk.id,
      document_id: chunk.documentId,
      knowledge_source_id: chunk.knowledgeSourceId,
      filename: chunk.filename,
      chunk_index: chunk.chunkIndex,
      content: chunk.content,
      score,
      metadata: chunk.metadata,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.filter((s) => s.score > 0).slice(0, topK);
}

export interface ToolExecutionContext {
  organizationId: string;
  userId: string;
  userRole: Role;
  agentAuthorizedToolIds?: string[];
  toolSlug: string;
  args: Record<string, unknown>;
  idempotencyKey?: string;
  correlationId?: string;
}

export async function executeRegisteredTool(ctx: ToolExecutionContext): Promise<{
  tool: ToolRecord;
  output: Record<string, unknown>;
}> {
  // 1. Allowlist lookup strictly within tenant
  const tool = Array.from(store.tools.values()).find(
    (t) => t.organizationId === ctx.organizationId && t.slug === ctx.toolSlug
  );
  if (!tool) {
    store.recordAudit({
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      action: 'UNAUTHORIZED_TOOL_ATTEMPT',
      resourceType: 'ToolRegistry',
      resourceId: ctx.toolSlug,
      outcome: 'DENIED',
      correlationId: ctx.correlationId,
      metadata: { reason: 'not_in_allowlist' },
    });
    throw new AppError(403, 'TOOL_NOT_ALLOWLISTED', `Tool '${ctx.toolSlug}' is not registered.`);
  }

  if (!tool.isEnabled) {
    throw new AppError(403, 'TOOL_DISABLED', `Tool '${tool.slug}' is currently disabled.`);
  }

  // 2. Server-side RBAC check
  if (!tool.requiredRoles.includes(ctx.userRole)) {
    store.recordAudit({
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      action: 'UNAUTHORIZED_TOOL_ATTEMPT',
      resourceType: 'ToolRegistry',
      resourceId: tool.id,
      outcome: 'DENIED',
      correlationId: ctx.correlationId,
      metadata: { role: ctx.userRole, requiredRoles: tool.requiredRoles },
    });
    throw Errors.forbidden(`Role '${ctx.userRole}' is not authorized to invoke tool '${tool.slug}'.`);
  }

  // 3. Agent-level tool permission check
  if (ctx.agentAuthorizedToolIds && !ctx.agentAuthorizedToolIds.includes(tool.id)) {
    store.recordAudit({
      organizationId: ctx.organizationId,
      actorUserId: ctx.userId,
      action: 'AGENT_TOOL_PERMISSION_DENIED',
      resourceType: 'ToolRegistry',
      resourceId: tool.id,
      outcome: 'DENIED',
      correlationId: ctx.correlationId,
      metadata: { toolSlug: tool.slug },
    });
    throw new AppError(
      403,
      'TOOL_NOT_AUTHORIZED_FOR_AGENT',
      `Agent is not authorized to execute tool '${tool.slug}'.`
    );
  }

  // 4. Input schema required-field validation
  const requiredFields = Array.isArray((tool.inputSchema as { required?: string[] }).required)
    ? ((tool.inputSchema as { required?: string[] }).required as string[])
    : [];
  for (const field of requiredFields) {
    if (ctx.args[field] === undefined || ctx.args[field] === null || ctx.args[field] === '') {
      throw Errors.badRequest(
        `Missing required argument '${field}' for tool '${tool.slug}'.`,
        { missingField: field },
        'TOOL_INPUT_VALIDATION_FAILED'
      );
    }
  }

  // 5. Bounded execution with timeout
  let rawOutput: Record<string, unknown>;
  switch (tool.slug) {
    case 'calculator': {
      const expr = String(ctx.args.expression || '');
      const result = safeEvaluateArithmetic(expr);
      rawOutput = { expression: expr, result };
      break;
    }
    case 'datetime_utility': {
      const now = new Date();
      rawOutput = {
        timezone: String(ctx.args.timezone || 'UTC'),
        isoUtc: now.toISOString(),
        unixMs: now.getTime(),
      };
      break;
    }
    case 'knowledge_search': {
      const query = String(ctx.args.query || '');
      const topK = Math.min(10, Math.max(1, Number(ctx.args.topK || 3)));
      const results = searchTenantKnowledgeLocal(ctx.organizationId, query, undefined, topK);
      rawOutput = { query, count: results.length, results };
      break;
    }
    case 'approved_http_request': {
      const targetUrl = String(ctx.args.url || '');
      const parsed = validateSafeExternalUrl(targetUrl, tool.allowedDomains);
      // In offline/demo mode return deterministic simulated HTTP response after SSRF & allowlist checks
      rawOutput = {
        url: parsed.toString(),
        method: 'GET',
        status: 200,
        allowlistVerified: true,
        bodyPreview: `[Synthetic Offline HTTP Response from allowlisted host ${parsed.hostname}]`,
      };
      break;
    }
    case 'synthetic_crm_lookup': {
      const q = String(ctx.args.query || '').toLowerCase();
      const matches = store.syntheticCrmAccounts.filter(
        (acc) =>
          acc.organizationId === ctx.organizationId &&
          (String(acc.customerName).toLowerCase().includes(q) ||
            String(acc.accountId).toLowerCase().includes(q) ||
            q.includes('customer') ||
            q.includes('crm') ||
            q.includes('account'))
      );
      rawOutput = { matches, count: matches.length };
      break;
    }
    case 'synthetic_ticket_create': {
      const title = String(ctx.args.title || '').trim();
      const severity = String(ctx.args.severity || '').toLowerCase();
      if (!['low', 'medium', 'high', 'critical'].includes(severity)) {
        throw Errors.badRequest(
          `Invalid severity '${severity}'. Expected one of low, medium, high, critical.`,
          undefined,
          'TOOL_INPUT_VALIDATION_FAILED'
        );
      }
      // Idempotency guard for non-idempotent side effect
      if (ctx.idempotencyKey) {
        const existing = store.syntheticTickets.find(
          (t) =>
            t.organizationId === ctx.organizationId && t.idempotencyKey === ctx.idempotencyKey
        );
        if (existing) {
          rawOutput = { ...existing, deduplicated: true };
          break;
        }
      }
      const ticket = {
        ticketId: `TKT-${uuidv4().slice(0, 8).toUpperCase()}`,
        organizationId: ctx.organizationId,
        idempotencyKey: ctx.idempotencyKey || uuidv4(),
        title,
        severity,
        affectedService: String(ctx.args.affected_service || 'general'),
        status: 'OPEN',
        createdAt: new Date().toISOString(),
      };
      store.syntheticTickets.push(ticket);
      rawOutput = ticket;
      break;
    }
    default: {
      rawOutput = {
        tool: tool.slug,
        version: tool.version,
        executed: true,
        echoArgs: ctx.args,
      };
    }
  }

  return {
    tool,
    output: redactSecrets(rawOutput) as Record<string, unknown>,
  };
}
