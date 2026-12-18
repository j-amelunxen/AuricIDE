import { AGENT_STATUSES } from './types';
import { z } from 'zod';
import fixtures from './agentControl.fixtures.json';
import policyFixtures from '../config/supervisorPolicy.fixtures.json';
import linkFixtures from './supervisorLink.fixtures.json';
import externalFixtures from './externalAgents.fixtures.json';
import tokenFixtures from './capabilityTokens.fixtures.json';

/**
 * The agent-control socket protocol, TypeScript half (`docs/design-agent-control.md`).
 *
 * `agentControl.fixtures.json` is the single source of truth; the Rust socket
 * (`src-tauri/src/control_socket`) and this file are both tested against it.
 * The client builds its requests through `buildControlRequest` and validates
 * every answer through `parseControlResponse`, so a drift between the two
 * sides surfaces here as a `contract_violation` naming the field, not as a
 * vague failure further down.
 */

export const CONTROL_METHODS = [
  'list_agents',
  'read_output',
  'read_report',
  'raise_question',
  'send_input',
  'kill',
  'spawn',
  'list_projects',
  'await_result',
  'remove_worktree',
  'dismiss',
  'link_policy_get',
  'link_policy_propose',
  'pm_target',
  'list_quota_blocks',
  'set_quota_block',
  'clear_quota_block',
  'external_register',
  'external_stop',
  'external_list',
  'mark_waiting',
  'clear_waiting',
] as const;
export type ControlMethod = (typeof CONTROL_METHODS)[number];

/** Codes the socket itself answers with. */
export const CONTROL_ERROR_CODES = [
  'invalid_request',
  'unknown_method',
  'invalid_params',
  'unknown_agent',
  'agent_not_running',
  'headless_no_stdin',
  'provider_denied',
  'frontend_unavailable',
  'forbidden_agent_caller',
  'supervisor_denied',
  'outside_supervisor_scope',
  'unknown_project',
  'supervisor_key_invalid',
  'supervisor_key_in_use',
  'unknown_supervisor',
  'manager_archived',
  'manager_key_mismatch',
  'manager_key_foreign_folder',
  'instructions_too_large',
  'registry_unreadable',
  'token_denied',
  'internal',
] as const;
export type ControlErrorCode = (typeof CONTROL_ERROR_CODES)[number];

/**
 * Codes only the client produces: no socket to talk to, no answer in time, or
 * an answer that does not match the contract.
 */
export const CLIENT_ERROR_CODES = ['app_not_running', 'timeout', 'contract_violation'] as const;
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];

export const CONTROL_LIMITS = {
  defaultTailBytes: 16384,
  maxTailBytes: 262144,
  frontendTimeoutMs: 30000,
  defaultAwaitSeconds: 0,
  maxAwaitSeconds: 15,
  /** How much longer than `waitSeconds` the client waits before it reports `timeout`. */
  awaitClientGraceSeconds: 5,
  /** Silence after which `await_result` with `untilInput` reads an agent as waiting. */
  inputQuietSeconds: 20,
  questionsPerAgentKept: 50,
  questionMaxBytes: 4096,
  questionOptionsMax: 10,
  reportMaxBytes: 65536,
  /** `mark_waiting`: the reason's length; Rust applies the default and the cap of `until`. */
  waitingReasonMaxChars: 200,
  waitingDefaultMs: 2 * 60 * 60 * 1000,
  waitingMaxMs: 24 * 60 * 60 * 1000,
} as const;

/**
 * What an agent is to the socket. A `supervisor` may steer its own children
 * (ADR 0004); every other IDE agent is a `worker` and is refused at the socket.
 */
export const AGENT_ROLES = ['worker', 'supervisor'] as const;

/** Who started a run, as booked with its usage row (`docs/design-agent-usage.md`). */
export const RUN_SOURCES = ['ui', 'conductor', 'schedule', 'mcp', 'supervisor', 'other'] as const;

/** Where a finished run's `answer` came from. */
export const RUN_RESULT_SOURCES = [
  'cli_result',
  'transcript',
  'codex_rollout',
  'console_tail',
] as const;

/** Where a clean report came from. There is no console source, on purpose. */
export const REPORT_SOURCES = ['cli_result', 'claude_transcript', 'codex_rollout'] as const;

/** Why `read_report` has nothing to give. */
export const REPORT_MISSING_REASONS = [
  'provider_unsupported',
  'transcript_missing',
  'no_report_yet',
  'console_only',
] as const;

/**
 * The stable keys a `supervisor_denied` refusal names in `error.reason`
 * (`supervisorPolicy.fixtures.json`, `reasons.checkSpawn`,
 * `reasons.modelChoice` and `reasons.pmTarget`).
 */
export const SUPERVISOR_DENIED_REASONS = [
  ...Object.keys(policyFixtures.reasons.checkSpawn),
  ...Object.keys(policyFixtures.reasons.modelChoice),
  ...Object.keys(policyFixtures.reasons.pmTarget),
  // docs/design-external-agents.md: a key another supervisor holds, and the live entry bound.
  'external_id_in_use',
  'external_limit',
].filter((key) => key !== '_comment');

/**
 * The stable keys a `token_denied` refusal names in `error.reason`
 * (`capabilityTokens.fixtures.json`, `error.reasons`).
 */
export const TOKEN_DENIED_REASONS: readonly string[] = Object.keys(tokenFixtures.error.reasons);

/**
 * Set on every agent process the IDE spawns, and so inherited by any MCP
 * server that agent starts. `auric-mcp --control` refuses to start under it.
 */
export const IDE_AGENT_MARKER: string = fixtures.environment.ideAgentMarker;

/** The Tauri event and command names the frontend bridge speaks. */
export const CONTROL_EVENTS: Readonly<{
  controlRequest: string;
  agentInputSent: string;
  respondCommand: string;
  readyCommand: string;
}> = fixtures.events;

/**
 * How a failed spawn maps onto a code, by the sentence Rust's
 * `resolve_permitted_provider` writes. Matched in order; no match is `internal`.
 */
export const SPAWN_REFUSALS: readonly { code: ControlErrorCode; pattern: string }[] =
  fixtures.spawnRefusals.map(({ code, pattern }) => ({
    code: code as ControlErrorCode,
    pattern,
  }));

export class ControlError extends Error {
  constructor(
    readonly code: ControlErrorCode | ClientErrorCode,
    message: string,
    /** The stable reason key of a `supervisor_denied` or `token_denied` refusal. */
    readonly reason?: string,
    /** RFC 3339 expiry timestamp when `reason` is `quota_blocked`. */
    readonly expiresAt?: string
  ) {
    super(message);
    this.name = 'ControlError';
  }
}

// ── Requests ────────────────────────────────────────────────────────────────

const agentId = z.string().min(1, 'agentId must not be empty');
const offset = z.number().int().nonnegative();
/** Counted in UTF-8 bytes, as Rust counts it. */
const questionText = z
  .string()
  .refine(
    (text) => Buffer.byteLength(text, 'utf8') <= CONTROL_LIMITS.questionMaxBytes,
    `at most ${CONTROL_LIMITS.questionMaxBytes} bytes`
  );
const optionalText = z.string().nullish();

/** Rust's `WORKER_PROJECT_PATH_MESSAGE`: only a worker needs a folder to run in. */
export const WORKER_PROJECT_PATH_MESSAGE =
  'projectPath must not be empty: a worker runs in a project; only role "supervisor" starts without one';

const noParams = z.object({}).transform(() => ({}));

/**
 * `mark_waiting`: park one of your running agents on purpose. `until` is an ISO 8601
 * time or a duration (`90m`, `2h`, `1h30m`); Rust applies the 2 h default and the 24 h
 * limit, so the client only checks the shape.
 */
export const markWaitingParams = z
  .object({
    agentId,
    reason: z
      .string()
      .trim()
      .min(1, 'reason must not be empty')
      .max(CONTROL_LIMITS.waitingReasonMaxChars),
    until: z.string().trim().min(1, 'until must not be empty; leave it out for 2 h').optional(),
  })
  .strict()
  .transform((p) => ({
    agentId: p.agentId,
    reason: p.reason,
    ...(p.until ? { until: p.until } : {}),
  }));

/**
 * The address a client gives a supervisor (`supervisorLink.fixtures.json`,
 * `supervisorKeys`). Checked after the shape, so a malformed key answers
 * `supervisor_key_invalid` rather than `invalid_params`.
 */
export const SUPERVISOR_KEY_PATTERN = new RegExp(linkFixtures.supervisorKeys.pattern);

/**
 * Keys shaped like an agent id (`agent-3`) are refused: an `events.subscribe`
 * entry takes keys and agent ids alike, and one name must not point at two
 * supervisors.
 */
const RESERVED_SUPERVISOR_KEY = new RegExp(linkFixtures.supervisorKeys.reservedPattern);

export function isSupervisorKey(value: string): boolean {
  return SUPERVISOR_KEY_PATTERN.test(value) && !RESERVED_SUPERVISOR_KEY.test(value);
}

/** The key a request names, when it names one: `spawn.supervisorKey` or `send_input.supervisor`. */
function namedSupervisorKey(params: object): string | null {
  const named = params as { supervisorKey?: unknown; supervisor?: unknown };
  const key = named.supervisorKey ?? named.supervisor;
  return typeof key === 'string' ? key : null;
}

/** The changes `link_policy_propose` knows (`supervisorLink.fixtures.json`, `proposals.ops`). */
export const LINK_POLICY_OPS = linkFixtures.proposals.ops as [string, ...string[]];

const readReportParams = z.object({ agentId }).transform((p) => ({ agentId: p.agentId }));

const awaitResultParams = z
  .object({
    agentId,
    waitSeconds: offset.nullish(),
    untilInput: z.boolean().nullish(),
    sinceOffset: offset.nullish(),
    sinceQuestion: offset.nullish(),
    sinceReport: z.string().nullish(),
  })
  .transform((p) => ({
    agentId: p.agentId,
    waitSeconds: Math.min(
      p.waitSeconds ?? CONTROL_LIMITS.defaultAwaitSeconds,
      CONTROL_LIMITS.maxAwaitSeconds
    ),
    // Left out when unset, as Rust serialises them, so older requests read the same.
    ...(p.untilInput ? { untilInput: true } : {}),
    ...(p.sinceOffset !== null && p.sinceOffset !== undefined
      ? { sinceOffset: p.sinceOffset }
      : {}),
    ...(p.sinceQuestion !== null && p.sinceQuestion !== undefined
      ? { sinceQuestion: p.sinceQuestion }
      : {}),
    ...(p.sinceReport ? { sinceReport: p.sinceReport } : {}),
  }));

const raiseQuestionParams = z
  .object({
    question: questionText.refine((text) => text.trim().length > 0, 'question must not be empty'),
    context: questionText.nullish(),
    options: z.array(questionText).max(CONTROL_LIMITS.questionOptionsMax).nullish(),
  })
  .strict()
  .transform((p) => ({
    question: p.question,
    ...(p.context ? { context: p.context } : {}),
    ...(p.options?.length ? { options: p.options } : {}),
  }));

/** Left out: the first permitted, initialised project. */
const pmTargetParams = z
  .object({ project: z.string().trim().min(1, 'project must not be empty').optional() })
  .transform((p) => (p.project ? { project: p.project } : {}));

const externalPatterns = externalFixtures.patterns;
const externalKey = z
  .string()
  .regex(new RegExp(externalPatterns.externalId), 'letters, digits and ._:/- only');
const externalRunId = z
  .string()
  .regex(new RegExp(externalPatterns.runId), 'letters, digits and ._:/- only');
const externalModel = z
  .string()
  .regex(new RegExp(externalPatterns.model), 'letters, digits and ._:/[]- only');
const externalCount = (max: number) => z.number().int().min(0).max(max);
const externalTokens = externalCount(externalFixtures.ranges.tokensMax);
const externalEndReason = z.enum(
  externalFixtures.endReasons as ['completed', 'error', 'timeout', 'cancelled', 'reaped', 'lost']
);
const externalState = z.enum(
  externalFixtures.states as ['registered', 'running', 'stopped', 'failed']
);

/** A capability token as issued (`capabilityTokens.fixtures.json`, `token.pattern`). */
export const capabilityToken = z
  .string()
  .regex(new RegExp(tokenFixtures.token.pattern), 'not a capability token');

/**
 * No letter or digit right before the shape: "task-12" holds "sk-" and is no key.
 * The check is a net for an accident, not a scanner.
 */
const CREDENTIAL_SHAPE = new RegExp(
  `(?<![A-Za-z0-9])(?:${externalFixtures.credentialShapes
    .map((shape) => shape.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})`
);

const externalName = z
  .string()
  .refine((name) => name.trim().length > 0, 'name must not be empty')
  .refine((name) => !/\p{Cc}/u.test(name), 'name must be one line')
  .refine(
    (name) => [...name].length <= externalFixtures.nameMaxChars,
    `name must be at most ${externalFixtures.nameMaxChars} characters`
  )
  .refine((name) => !CREDENTIAL_SHAPE.test(name), 'name must not hold a credential');

/** Rust decides; this refuses early. Unknown keys are refused so no prompt slips in by accident. */
export const externalRegisterParams = z
  .object({
    externalId: externalKey.describe('Your name for the run, such as a box name'),
    runId: externalRunId.optional().describe('Tells runs of one externalId apart, such as a lease'),
    projectPath: z
      .string()
      .trim()
      .min(1, 'projectPath must not be empty')
      .describe('Path or name of a project from list_projects'),
    name: externalName.describe('One line for the timeline, at most 80 characters'),
    provider: z
      .string()
      .regex(new RegExp(externalPatterns.provider), 'lower-case letters, digits and ._- only')
      .describe('For the log only; no policy check, nothing is spawned'),
    model: externalModel.optional().describe('For the log only'),
    ticketId: z
      .string()
      .min(4, 'a ticket id is at least 4 characters')
      .optional()
      .describe('Full id or unique prefix in that project'),
    goalId: z
      .string()
      .min(4, 'a goal id is at least 4 characters')
      .optional()
      .describe("The same; default is the ticket's goal"),
    state: z
      .enum(['registered', 'running'])
      .describe('registered: known, not working now. running: working now'),
    startedAt: offset
      .optional()
      .describe('Unix ms; used only when the entry is created, default now'),
    tokenTtlSeconds: z
      .number()
      .int()
      .min(tokenFixtures.limits.ttlMinSeconds)
      .max(tokenFixtures.limits.ttlMaxSeconds)
      .optional()
      .describe('Lifetime of the capability token issued with it; default 72 h'),
    newToken: z
      .boolean()
      .optional()
      .describe('true: issue a further token for a run that is still live'),
  })
  .strict();

export const externalStopParams = z
  .object({
    externalId: externalKey.describe('The same key as at registration'),
    runId: externalRunId.optional().describe('The same key as at registration'),
    outcome: z.enum(['success', 'failed']).optional().describe('Default success'),
    activeSeconds: externalCount(externalFixtures.ranges.activeSecondsMax)
      .optional()
      .describe('Real runtime as reported; leave it out when unknown, never send 0 for unknown'),
    agentRuns: externalCount(externalFixtures.ranges.agentRunsMax)
      .optional()
      .describe('How often the agent was started'),
    partial: z.boolean().optional().describe('The figures were cut off'),
    inputTokens: externalTokens.optional(),
    outputTokens: externalTokens.optional(),
    cacheReadTokens: externalTokens.optional(),
    cacheWriteTokens: externalTokens.optional(),
    costUsd: z
      .number()
      .min(0)
      .max(externalFixtures.ranges.costUsdMax)
      .optional()
      .describe('As reported; left out stays unknown, never 0'),
    model: externalModel.optional().describe('Replaces the registered model'),
    finishedAt: offset.optional().describe('Unix ms; default now'),
    endReason: externalEndReason.optional().describe('Why the run ended, from a fixed list'),
    token: capabilityToken
      .optional()
      .describe("The run's capability token, for a caller that does not own the run"),
    force: z
      .boolean()
      .optional()
      .describe('Owner only: close a stale run or correct a final one; audited'),
  })
  .strict()
  .refine((p) => !(p.token !== undefined && p.force === true), {
    message: 'a token cannot force; only the owning supervisor can',
    path: ['force'],
  });

const PARAMS = {
  list_agents: noParams,
  list_projects: z
    .object({ project: z.string().nullish() })
    .refine((p) => p.project === null || p.project === undefined || p.project.trim() !== '', {
      message: 'project must not be empty; leave it out to list every project',
      path: ['project'],
    })
    .transform((p) => (p.project ? { project: p.project } : {})),
  read_output: z
    .object({
      agentId,
      tailBytes: offset.nullish(),
      sinceOffset: offset.nullish(),
    })
    .transform((p) => ({
      agentId: p.agentId,
      tailBytes: Math.min(
        p.tailBytes ?? CONTROL_LIMITS.defaultTailBytes,
        CONTROL_LIMITS.maxTailBytes
      ),
      sinceOffset: p.sinceOffset ?? null,
    })),
  /** To one agent by id, or to the live supervisor holding a key: exactly one of the two. */
  send_input: z
    .object({
      agentId: agentId.nullish(),
      supervisor: z.string().nullish(),
      text: z.string(),
      enter: z.boolean().nullish(),
    })
    .refine((p) => (p.agentId ? 1 : 0) + (typeof p.supervisor === 'string' ? 1 : 0) === 1, {
      message: 'name exactly one of agentId or supervisor',
      path: ['agentId'],
    })
    .transform((p) => ({
      ...(p.agentId ? { agentId: p.agentId } : { supervisor: p.supervisor as string }),
      text: p.text,
      enter: p.enter ?? true,
    }))
    .refine((p) => p.text !== '' || p.enter, {
      message: 'empty text with enter: false writes nothing',
      path: ['text'],
    }),
  kill: z.object({ agentId }).transform((p) => ({ agentId: p.agentId })),
  spawn: z
    .object({
      projectPath: optionalText,
      prompt: z.string().trim().min(1, 'prompt must not be empty'),
      provider: optionalText,
      model: optionalText,
      permissionMode: optionalText,
      headless: z.boolean().nullish(),
      name: optionalText,
      role: z.enum(AGENT_ROLES).nullish(),
      worktree: z.boolean().nullish(),
      modelReason: optionalText,
      supervisorKey: optionalText,
    })
    .refine((p) => !p.supervisorKey || p.role === 'supervisor', {
      message: 'only a supervisor takes a supervisor key',
      path: ['supervisorKey'],
    })
    .refine((p) => p.role === 'supervisor' || Boolean(p.projectPath?.trim()), {
      message: WORKER_PROJECT_PATH_MESSAGE,
      path: ['projectPath'],
    })
    .transform((p) => ({
      // A supervisor gets a run folder of its own; a path it names is dropped.
      ...(p.role !== 'supervisor' && p.projectPath ? { projectPath: p.projectPath } : {}),
      prompt: p.prompt,
      provider: p.provider ?? null,
      model: p.model ?? null,
      permissionMode: p.permissionMode ?? null,
      headless: p.headless ?? null,
      name: p.name ?? null,
      // A worker is what every spawn starts anyway; only a supervisor is news.
      role: p.role === 'supervisor' ? ('supervisor' as const) : null,
      worktree: p.worktree ?? null,
      // Left out when unset, as Rust serialises them.
      ...(p.modelReason ? { modelReason: p.modelReason } : {}),
      ...(p.supervisorKey ? { supervisorKey: p.supervisorKey } : {}),
    })),
  await_result: awaitResultParams,
  read_report: readReportParams,
  raise_question: raiseQuestionParams,
  remove_worktree: z.object({ agentId }).transform((p) => ({ agentId: p.agentId })),
  dismiss: z.object({ agentId }).transform((p) => ({ agentId: p.agentId })),
  link_policy_get: noParams,
  pm_target: pmTargetParams,
  external_register: externalRegisterParams,
  external_stop: externalStopParams,
  external_list: noParams,
  mark_waiting: markWaitingParams,
  clear_waiting: z.object({ agentId }).transform((p) => ({ agentId: p.agentId })),
  /**
   * Only the op is checked here; Rust checks every field against the policy
   * rules and answers `invalid_params` naming the change that broke one.
   */
  link_policy_propose: z.object({
    reason: z.string().trim().min(1, 'reason must not be empty'),
    changes: z
      .array(z.object({ op: z.enum(LINK_POLICY_OPS) }).passthrough())
      .min(1, 'changes must hold at least one change')
      .max(linkFixtures.proposals.maxChanges),
  }),
  list_quota_blocks: noParams,
  set_quota_block: z
    .object({
      provider: z.string().trim().min(1, 'provider must not be empty'),
      scope: optionalText,
      until: optionalText,
      durationMinutes: z.number().int().positive().nullish(),
      detail: optionalText,
    })
    .transform((p) => ({
      provider: p.provider,
      ...(p.scope ? { scope: p.scope } : {}),
      ...(p.until ? { until: p.until } : {}),
      ...(p.durationMinutes !== null && p.durationMinutes !== undefined
        ? { durationMinutes: p.durationMinutes }
        : {}),
      ...(p.detail ? { detail: p.detail } : {}),
    })),
  clear_quota_block: z
    .object({
      id: z.string().trim().min(1, 'id must not be empty'),
    })
    .transform((p) => ({ id: p.id })),
} satisfies Record<ControlMethod, z.ZodType>;

type ControlParamsSchemas = typeof PARAMS;
export type ControlParamsInput<M extends ControlMethod> = z.input<ControlParamsSchemas[M]>;
export type ControlParams<M extends ControlMethod> = z.output<ControlParamsSchemas[M]>;

export type ControlRequestId = string | number;

export interface ControlRequest<M extends ControlMethod = ControlMethod> {
  id: ControlRequestId;
  method: M;
  params: ControlParams<M>;
}

export type ParsedControlRequest =
  | { ok: true; request: ControlRequest }
  | { ok: false; id: ControlRequestId | null; code: ControlErrorCode; message: string };

function isControlMethod(value: string): value is ControlMethod {
  return (CONTROL_METHODS as readonly string[]).includes(value);
}

function describeIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
  return `${path}: ${issue.message}`;
}

/**
 * Reads one request as the socket does, defaults filled in. The client uses
 * it to build what it sends and the test socket to check what it receives.
 */
export function normalizeControlRequest(value: unknown): ParsedControlRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, id: null, code: 'invalid_request', message: 'request is not an object' };
  }
  const envelope = value as { id?: unknown; method?: unknown; params?: unknown };
  const id =
    typeof envelope.id === 'string' || typeof envelope.id === 'number' ? envelope.id : null;
  if (id === null) {
    return { ok: false, id, code: 'invalid_request', message: 'id must be a string or number' };
  }
  if (typeof envelope.method !== 'string') {
    return { ok: false, id, code: 'invalid_request', message: 'method must be a string' };
  }
  if (!isControlMethod(envelope.method)) {
    return {
      ok: false,
      id,
      code: 'unknown_method',
      message: `unknown method '${envelope.method}'`,
    };
  }
  try {
    const params = parseControlParams(envelope.method, envelope.params);
    return { ok: true, request: { id, method: envelope.method, params } };
  } catch (error) {
    // parseControlParams only throws socket codes: invalid_params or supervisor_key_invalid.
    const { code, message } = error as ControlError & { code: ControlErrorCode };
    return { ok: false, id, code, message };
  }
}

export function parseControlRequestLine(line: string): ParsedControlRequest {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return { ok: false, id: null, code: 'invalid_request', message: 'request is not valid JSON' };
  }
  return normalizeControlRequest(value);
}

/** The request the socket will read, or `invalid_params` before anything is sent. */
export function buildControlRequest<M extends ControlMethod>(
  id: ControlRequestId,
  method: M,
  params: ControlParamsInput<M>
): ControlRequest<M> {
  const parsed = normalizeControlRequest({ id, method, params });
  if (!parsed.ok) throw new ControlError(parsed.code, parsed.message);
  return parsed.request as ControlRequest<M>;
}

/** The params of one method with defaults filled in, or `invalid_params`. */
export function parseControlParams<M extends ControlMethod>(
  method: M,
  params: unknown
): ControlParams<M> {
  const parsed = PARAMS[method].safeParse(params ?? {});
  if (!parsed.success) {
    throw new ControlError(
      'invalid_params',
      `${method}: ${parsed.error.issues.map(describeIssue).join('; ')}`
    );
  }
  const key = namedSupervisorKey(parsed.data);
  if (key !== null && !isSupervisorKey(key)) {
    throw new ControlError(
      'supervisor_key_invalid',
      `${method}: '${key}' is not a valid supervisor key: use 1 to 48 lowercase letters, ` +
        'digits and dashes, starting with a letter or a digit, and not shaped like an agent ' +
        'id (agent-<number>)'
    );
  }
  return parsed.data as ControlParams<M>;
}

// ── Responses ───────────────────────────────────────────────────────────────

const agentStatus = z.enum(AGENT_STATUSES);

const agentSummary = z.object({
  id: z.string(),
  name: z.string(),
  model: z.string(),
  provider: z.string(),
  // A supervisor's listing also has its finished children, gone from the fleet.
  status: z.enum([...AGENT_STATUSES, 'done']),
  finishedAt: z.number().optional(),
  answerPreview: z.string().nullable().optional(),
  /** How many questions it raised; only a supervisor's listing has it, absent at zero. */
  questionCount: offset.optional(),
  currentTask: z.string().nullable(),
  startedAt: z.number(),
  lastActivityAt: z.number().nullable(),
  projectPath: z.string().nullable(),
  repoPath: z.string().nullable(),
  spawnedByTicketId: z.string().nullable(),
  spawnedByGoalId: z.string().nullable(),
  headless: z.boolean(),
  outputBytes: offset,
  idleForMs: offset.nullable().optional(),
  stalledSinceMs: offset.nullable().optional(),
  /** Set while a supervisor has parked the agent on purpose (`mark_waiting`). */
  waitingReason: z.string().optional(),
  waitingUntil: z.string().optional(),
  role: z.enum(AGENT_ROLES),
  /** Only a supervisor carries one; an IDE from before keys existed sends nothing. */
  supervisorKey: z.string().nullable().optional(),
  spawnedByAgentId: z.string().nullable(),
});

/** What a supervisor may use in one project; only a supervisor's `list_projects` carries it. */
const supervisorProjectBlock = z.object({
  providers: z.array(
    z.object({
      id: z.string(),
      /** Absent (or null from an older IDE): the provider's own default. */
      permissionMode: z.string().nullish(),
      /** `"all"`: every model the catalog lists for this provider. */
      models: z.union([z.literal('all'), z.array(z.string())]),
      /** The human's routing rule for this provider (`providerNotes`); absent when none is set. */
      note: z.string().optional(),
    })
  ),
  allowInteractive: z.boolean(),
  runningChildren: offset,
  maxRunning: offset,
  /** Load balancing (`providerWeights`), advisory; `null` when the project has none. */
  balancing: z
    .object({
      windowDays: offset,
      next: z.string().nullable(),
      providers: z.array(
        z.object({
          id: z.string(),
          weight: offset,
          spawns: offset,
          targetPercent: offset,
          actualPercent: offset.nullable(),
        })
      ),
    })
    .nullable(),
});

/** One model of a supervisor's `list_projects` catalog, described once. */
const catalogModel = z.object({
  id: z.string(),
  label: z.string(),
  rank: z.number().int().nullable(),
  useFor: z.string().optional(),
  relativeCost: z.number().positive().optional(),
  blocked: z
    .object({
      reason: z.string(),
      until: z.string(),
    })
    .optional(),
});

const quotaBlockScope = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('provider') }),
  z.object({ kind: z.literal('family'), prefix: z.string() }),
  z.object({ kind: z.literal('model'), model: z.string() }),
]);

const quotaBlockReason = z.enum([
  'quota_exhausted',
  'rate_limited',
  'silent_model_fallback',
  'model_not_accessible',
  'manual',
]);

const quotaBlockItem = z.object({
  id: z.string(),
  provider: z.string(),
  scope: quotaBlockScope,
  reason: quotaBlockReason,
  detail: z.string(),
  detectedAt: z.string(),
  expiresAt: z.string(),
  sourceAgentId: z.string().nullable().optional(),
});

/** One question an agent raised for whoever started it. */
const raisedQuestion = z.object({
  seq: offset,
  question: z.string(),
  context: z.string().optional(),
  options: z.array(z.string()).optional(),
  raisedAt: z.number(),
});

const runResult = z.object({
  agentId: z.string(),
  status: z.enum(['idle', 'error']),
  exitCode: z.number().int().nullable(),
  answer: z.string().nullable(),
  isError: z.boolean(),
  source: z.enum(RUN_RESULT_SOURCES),
  finishedAt: z.number(),
  costUsd: z.number().nullable(),
});

const linkJobLimits = z.object({ dailyLimit: offset, perProjectDailyLimit: offset.nullable() });
const linkOrigin = z.enum(['global', 'project', 'override']);

const externalReport = z.object({
  activeMs: offset.nullable(),
  agentRuns: offset.nullable(),
  partial: z.boolean().nullable(),
  inputTokens: offset.nullable(),
  outputTokens: offset.nullable(),
  cacheReadTokens: offset.nullable(),
  cacheWriteTokens: offset.nullable(),
  costUsd: z.number().nullable(),
});
/** Who ended a run other than its owner (`externalAgents.fixtures.json`, `closedBy`). */
const externalClosedBy = z.enum(['token', 'human']);

/** One tracked run; the fixture view `ExternalAgent` (`externalAgents.ts`) is this shape. */
const externalAgent = z.object({
  id: z.string(),
  externalId: z.string(),
  runId: z.string().nullable(),
  projectPath: z.string(),
  name: z.string(),
  provider: z.string(),
  model: z.string().nullable(),
  ticketId: z.string().nullable(),
  ticketName: z.string().nullable(),
  goalId: z.string().nullable(),
  state: externalState,
  stale: z.boolean(),
  registeredAt: offset,
  lastSeenAt: offset,
  finishedAt: offset.nullable(),
  onSpans: z.array(z.object({ from: offset, to: offset.nullable() })),
  ownerRunDir: z.string(),
  ownerAgentId: z.string().nullable(),
  /** null: the owning supervisor. */
  closedBy: externalClosedBy.nullable(),
  /** Absent when unset. */
  endReason: externalEndReason.optional(),
  report: externalReport.nullable(),
  booked: z.boolean(),
  /** Forced changes to a run, oldest first; absent when there are none. */
  corrections: z
    .array(
      z.object({
        at: offset,
        forcedBy: z.enum(externalFixtures.corrections.forcedBy as ['supervisor', 'human']),
        agentId: z.string().nullable(),
        wasBooked: z.boolean(),
        previous: z.object({
          state: externalState,
          finishedAt: offset.nullable(),
          closedBy: externalClosedBy.nullable(),
          endReason: externalEndReason.optional(),
          report: externalReport.nullable(),
          model: z.string().nullable(),
        }),
      })
    )
    .optional(),
});

const RESULTS = {
  list_agents: z.object({ agents: z.array(agentSummary) }),
  read_output: z.object({
    agentId: z.string(),
    status: agentStatus,
    text: z.string(),
    startOffset: offset,
    endOffset: offset,
    truncated: z.boolean(),
  }),
  send_input: z.object({ agentId: z.string(), bytesWritten: offset }),
  kill: z.object({ agentId: z.string(), killed: z.literal(true) }),
  dismiss: z.object({ agentId: z.string(), dismissed: z.literal(true) }),
  spawn: z.object({ agentId: z.string() }),
  list_projects: z.object({
    projects: z.array(
      z.object({
        path: z.string(),
        name: z.string(),
        starred: z.boolean(),
        isOpen: z.boolean(),
        initialized: z.boolean(),
        lastOpenedAt: z.number().nullable(),
        runningAgents: offset,
        description: z.string().nullable(),
        descriptionSource: z.enum(['user', 'readme', 'package', 'cargo']).nullable(),
        supervisor: supervisorProjectBlock.optional(),
      })
    ),
    /** Only a supervisor's answer carries it: provider id → the models its projects allow. */
    catalog: z.record(z.string(), z.array(catalogModel)).optional(),
  }),
  await_result: z.discriminatedUnion('done', [
    z.object({
      done: z.literal(false),
      agentId: z.string(),
      status: agentStatus,
      outputBytes: offset,
      idleForMs: offset.nullable().optional(),
      stalledSinceMs: offset.nullable().optional(),
      /** Only `untilInput` sets it; an IDE from before it existed sends nothing. */
      waitingForInput: z.boolean().default(false),
      questions: z.array(raisedQuestion).optional(),
      questionCursor: offset.optional(),
      /** The newest complete report, by id; `read_report` has the text. */
      reportId: z.string().optional(),
      reportBytes: offset.optional(),
      newReport: z.boolean().optional(),
    }),
    z.object({
      done: z.literal(true),
      result: runResult,
      questions: z.array(raisedQuestion).optional(),
      questionCursor: offset.optional(),
    }),
  ]),
  /** `available: false` says why; console text is never offered as a report. */
  read_report: z.object({
    agentId: z.string(),
    status: agentStatus,
    available: z.boolean(),
    report: z.string().optional(),
    reportId: z.string().optional(),
    source: z.enum(REPORT_SOURCES).optional(),
    at: z.string().optional(),
    truncated: z.boolean(),
    reason: z.enum(REPORT_MISSING_REASONS).optional(),
  }),
  raise_question: z.object({ agentId: z.string(), seq: offset }),
  link_policy_get: z.object({
    stored: z.object({
      defaults: z.object({ documentTypes: z.array(z.unknown()), jobKinds: z.array(z.unknown()) }),
      projects: z.record(z.string(), z.unknown()),
      jobs: linkJobLimits,
    }),
    effective: z.object({
      projects: z.record(z.string(), z.unknown()),
      origins: z.record(
        z.string(),
        z.object({
          documentTypes: z.record(z.string(), linkOrigin),
          jobKinds: z.record(z.string(), linkOrigin),
        })
      ),
      projectDailyLimits: z.record(z.string(), offset),
      jobs: linkJobLimits,
    }),
    pending: z.array(
      z.object({ id: z.string(), reason: z.string(), diff: z.array(z.string()), expiresAt: offset })
    ),
  }),
  /** The one folder a PM tool may run in, by the policy in force at this call. */
  pm_target: z.object({
    path: z.string().startsWith('/', 'path must be absolute'),
    name: z.string(),
  }),
  /** `pending` always: proposing applies nothing; a person decides in the IDE. */
  link_policy_propose: z.object({
    proposalId: z.string(),
    status: z.literal('pending'),
    expiresAt: offset,
    diff: z.array(z.string()),
  }),
  /** Safe to repeat: `changed: false` on a stopped key, which stays stopped. */
  external_register: z.object({
    agent: externalAgent,
    created: z.boolean(),
    changed: z.boolean(),
    /** Issued on creation or with `newToken`; shown once, the IDE keeps only its hash. */
    token: z
      .object({
        token: capabilityToken,
        kind: z.string(),
        resourceId: z.string(),
        actions: z.array(z.string()),
        expiresAt: offset,
      })
      .optional(),
  }),
  /** The first stop wins. `booked: false`: final, but the history write is still to be retried. */
  external_stop: z.object({
    agent: externalAgent,
    alreadyStopped: z.boolean(),
    booked: z.boolean(),
  }),
  external_list: z.object({ agents: z.array(externalAgent) }),
  mark_waiting: z.object({ agentId: z.string(), reason: z.string(), until: z.string() }),
  /** `cleared: false`: there was no mark, it may have ended by itself. */
  clear_waiting: z.object({ agentId: z.string(), cleared: z.boolean() }),
  /** `removed: false` is an answer: the worktree holds work and stays for a person. */
  remove_worktree: z.object({
    agentId: z.string(),
    path: z.string(),
    branch: z.string().nullable(),
    sourceRepo: z.string(),
    removed: z.boolean(),
    dirty: z.boolean(),
    branchAhead: z.boolean(),
  }),
  list_quota_blocks: z.object({
    blocks: z.array(quotaBlockItem),
    defaultTtlMinutes: z.number().int().positive(),
  }),
  set_quota_block: z.object({
    block: quotaBlockItem,
  }),
  clear_quota_block: z.object({
    id: z.string(),
    cleared: z.boolean(),
  }),
} satisfies Record<ControlMethod, z.ZodType>;

export type ControlResult<M extends ControlMethod> = z.output<(typeof RESULTS)[M]>;

const errorBody = z
  .object({
    code: z.enum(CONTROL_ERROR_CODES),
    message: z.string(),
    reason: z.string().optional(),
    expiresAt: z.string().optional(),
  })
  .refine(
    (body) =>
      body.code !== 'supervisor_denied' ||
      (body.reason !== undefined && SUPERVISOR_DENIED_REASONS.includes(body.reason)),
    { message: 'supervisor_denied must carry a known reason key', path: ['reason'] }
  )
  .refine(
    (body) =>
      body.code !== 'token_denied' ||
      (body.reason !== undefined && TOKEN_DENIED_REASONS.includes(body.reason)),
    { message: 'token_denied must carry a known reason key', path: ['reason'] }
  );
const responseId = z.union([z.string(), z.number()]).nullable();

interface ControlResponseError {
  code: ControlErrorCode;
  message: string;
  reason?: string;
  expiresAt?: string;
}

export type ControlResponse<M extends ControlMethod> =
  { ok: true; result: ControlResult<M> } | { ok: false; error: ControlResponseError };

function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let current = root;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

function shown(value: unknown): string {
  if (value === undefined) return 'nothing';
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function violation(method: ControlMethod, path: string, detail: string): ControlError {
  return new ControlError(
    'contract_violation',
    `AuricIDE control contract violation in '${method}' response at ${path}: ${detail}`
  );
}

/**
 * Validates one answer from the socket. Throws a `contract_violation` that
 * names the method, the field, what was expected and what arrived; a
 * well-formed error answer is returned, not thrown, so the caller decides.
 */
export function parseControlResponse<M extends ControlMethod>(
  method: M,
  value: unknown,
  expectedId?: ControlRequestId
): ControlResponse<M> {
  const envelope = z.discriminatedUnion('ok', [
    z.object({ id: responseId, ok: z.literal(true), result: RESULTS[method] }),
    z.object({ id: responseId, ok: z.literal(false), error: errorBody }),
  ]);
  const parsed = envelope.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    throw violation(method, path, `${issue.message} (got ${shown(valueAt(value, issue.path))})`);
  }
  // The union over a method-dependent schema does not narrow on `ok` by itself.
  const response = parsed.data as
    | { id: ControlRequestId | null; ok: true; result: unknown }
    | { id: ControlRequestId | null; ok: false; error: ControlResponseError };
  // An answer to a line the socket could not read carries no id to echo.
  const idMatches =
    expectedId === undefined ||
    response.id === expectedId ||
    (!response.ok && response.id === null);
  if (!idMatches) {
    throw violation(method, 'id', `expected ${shown(expectedId)} (got ${shown(response.id)})`);
  }
  return response.ok
    ? { ok: true, result: response.result as ControlResult<M> }
    : { ok: false, error: response.error };
}
