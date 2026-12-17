export type Role =
  | 'ORGANIZATION_OWNER'
  | 'AI_BUILDER'
  | 'WORKFLOW_OPERATOR'
  | 'AUDITOR'
  | 'PLATFORM_ADMIN';

export type AgentStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
export type PromptVersionStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'ARCHIVED';
export type IngestionStatus =
  | 'UPLOADED'
  | 'VALIDATING'
  | 'EXTRACTING'
  | 'CHUNKING'
  | 'EMBEDDING'
  | 'INDEXED'
  | 'FAILED';

export type ExecutionStatus =
  | 'CREATED'
  | 'VALIDATING'
  | 'QUEUED'
  | 'RUNNING'
  | 'WAITING_FOR_APPROVAL'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMED_OUT'
  | 'LIMIT_EXCEEDED';

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type SubscriptionPlan = 'FREE_DEMO' | 'STARTER_SIM' | 'ENTERPRISE_SIM';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  isPlatformAdmin: boolean;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMemberRecord {
  id: string;
  organizationId: string;
  userId: string;
  role: Role;
  createdAt: string;
  updatedAt: string;
}

export interface InvitationRecord {
  id: string;
  organizationId: string;
  email: string;
  role: Role;
  tokenHash: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  invitedById: string;
  expiresAt: string;
  acceptedAt?: string;
  createdAt: string;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  userAgent?: string;
  ipAddress?: string;
  expiresAt: string;
  revokedAt?: string;
  replacedById?: string;
  createdAt: string;
}

export interface AgentRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  systemInstructions: string;
  modelProvider: string;
  modelIdentifier: string;
  temperature: number;
  maxOutputTokens: number;
  maxSteps: number;
  maxExecutionMs: number;
  maxTokensPerRun: number;
  requiresApproval: boolean;
  knowledgeSourceIds: string[];
  authorizedToolIds: string[];
  activePromptId?: string;
  activePromptVersion?: number;
  currentVersion: number;
  status: AgentStatus;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface AgentVersionRecord {
  id: string;
  organizationId: string;
  agentId: string;
  versionNumber: number;
  snapshot: Record<string, unknown>;
  changeNote: string;
  releaseTag?: string;
  createdAt: string;
}

export interface PromptRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  publishedVersionId?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface PromptVersionRecord {
  id: string;
  organizationId: string;
  promptId: string;
  versionNumber: number;
  content: string;
  variables: string[];
  changeDescription: string;
  status: PromptVersionStatus;
  releaseId?: string;
  authorId: string;
  approvedById?: string;
  publishedAt?: string;
  createdAt: string;
}

export interface ToolRecord {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  version: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  requiredRoles: Role[];
  timeoutMs: number;
  maxCallsPerRun: number;
  requiresApproval: boolean;
  riskLevel: RiskLevel;
  isIdempotent: boolean;
  isEnabled: boolean;
  allowedDomains: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ToolPermissionRecord {
  id: string;
  organizationId: string;
  agentId: string;
  toolId: string;
  canExecute: boolean;
  requiresApproval: boolean;
  createdAt: string;
}

export interface EncryptedSecretRecord {
  id: string;
  organizationId: string;
  name: string;
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeSourceRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  chunkSize: number;
  chunkOverlap: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface DocumentRecord {
  id: string;
  organizationId: string;
  knowledgeSourceId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  rawContent: string;
  ingestionStatus: IngestionStatus;
  chunkCount: number;
  errorMessage?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface DocumentChunkRecord {
  id: string;
  organizationId: string;
  documentId: string;
  knowledgeSourceId: string;
  filename: string;
  chunkIndex: number;
  content: string;
  tokenEstimate: number;
  vectorId?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface IngestionJobRecord {
  id: string;
  organizationId: string;
  documentId: string;
  idempotencyKey: string;
  status: IngestionStatus;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDefinitionRecord {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  currentVersion: number;
  isActive: boolean;
  steps: WorkflowStepRecord[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
}

export interface WorkflowVersionRecord {
  id: string;
  organizationId: string;
  workflowId: string;
  versionNumber: number;
  definition: Record<string, unknown>;
  changeNote: string;
  createdAt: string;
}

export interface WorkflowStepRecord {
  id: string;
  stepKey: string;
  stepType: 'agent' | 'knowledge_retrieval' | 'tool' | 'approval' | 'condition';
  name: string;
  config: Record<string, unknown>;
  dependsOn: string[];
  conditionExpr?: string;
  orderIndex: number;
}

export interface ExecutionRecord {
  id: string;
  organizationId: string;
  agentId: string;
  userId: string;
  agentVersion: number;
  promptVersionId?: string;
  idempotencyKey: string;
  correlationId: string;
  status: ExecutionStatus;
  inputPayload: Record<string, unknown>;
  outputPayload?: Record<string, unknown>;
  modelProvider: string;
  modelIdentifier: string;
  stepCount: number;
  maxSteps: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number;
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
  // Persisted resume state for approval pauses
  pendingToolCall?: {
    toolName: string;
    arguments: Record<string, unknown>;
    toolIdempotencyKey: string;
  };
  executedToolKeys: string[];
}

export interface ExecutionStepRecord {
  id: string;
  organizationId: string;
  executionId: string;
  stepIndex: number;
  stepType: string;
  status: string;
  toolName?: string;
  inputData?: unknown;
  outputData?: unknown;
  latencyMs: number;
  tokensUsed: number;
  errorMessage?: string;
  createdAt: string;
}

export interface ExecutionEventRecord {
  id: string;
  organizationId: string;
  executionId: string;
  eventType: string;
  message: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface ApprovalRequestRecord {
  id: string;
  organizationId: string;
  executionId: string;
  agentId: string;
  agentName: string;
  stepIndex: number;
  toolName: string;
  actionSummary: string;
  inputSummary: Record<string, unknown>;
  riskLevel: RiskLevel;
  status: ApprovalStatus;
  expiresAt: string;
  resolvedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalEventRecord {
  id: string;
  organizationId: string;
  approvalRequestId: string;
  actorUserId?: string;
  action: 'CREATED' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  comment?: string;
  createdAt: string;
}

export interface ModelProviderRecord {
  id: string;
  code: string;
  name: string;
  isOfflineCapable: boolean;
  requiresApiKey: boolean;
  supportedModels: string[];
  costPer1kInput: number;
  costPer1kOutput: number;
  isActive: boolean;
}

export interface ProviderConfigRecord {
  id: string;
  organizationId: string;
  providerCode: string;
  isDefault: boolean;
  fallbackProvider?: string;
  defaultModel: string;
  timeoutMs: number;
  maxRetries: number;
  secretName?: string;
  isEnabled: boolean;
  updatedAt: string;
}

export interface TokenUsageRecord {
  id: string;
  organizationId: string;
  executionId?: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number;
  isEstimated: boolean;
  createdAt: string;
}

export interface UsageQuotaRecord {
  organizationId: string;
  dailyExecutionLimit: number;
  monthlyTokenLimit: number;
  monthlySpendLimitUsd: number;
  storageLimitMb: number;
  usedExecutionsToday: number;
  usedTokensMonth: number;
  usedSpendMonthUsd: number;
  usedStorageMb: number;
  warningThresholdPct: number;
  updatedAt: string;
}

export interface SubscriptionRecord {
  organizationId: string;
  plan: SubscriptionPlan;
  status: 'ACTIVE' | 'PAUSED';
  monthlyPriceUsd: number;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  isSimulated: true;
  updatedAt: string;
}

export interface BillingRecord {
  id: string;
  organizationId: string;
  invoiceNumber: string;
  periodLabel: string;
  amountUsd: number;
  tokenCount: number;
  executionCount: number;
  status: 'SIMULATED_PAID' | 'SIMULATED_OPEN';
  isSimulated: true;
  createdAt: string;
}

export interface ApiKeyRecord {
  id: string;
  organizationId: string;
  createdById: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  lastUsedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  organizationId?: string;
  actorUserId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILED';
  ipAddress?: string;
  correlationId?: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ReleaseRecord {
  id: string;
  organizationId: string;
  releaseTag: string;
  entityType: 'PROMPT' | 'AGENT' | 'TOOL' | 'WORKFLOW';
  entityId: string;
  versionNumber: number;
  gitCommitSha?: string;
  notes: string;
  createdById: string;
  createdAt: string;
}
