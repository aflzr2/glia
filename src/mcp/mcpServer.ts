import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { ZodRawShape } from 'zod';
import type { OwnerDmSender } from '../account/ownerDmSender.js';
import type { ServerActions } from '../account/serverActions.js';
import type { MemoryRepository } from '../db/memoryRepository.js';
import type { TaskRepository } from '../db/taskRepository.js';
import type { TaskEntityRef, TaskExecutionContext } from '../types/phase1.js';
import {
  ApprovalRequiredError,
  GLIA_MCP_SERVER_NAME,
  MAX_COLLECTED_ENTITY_REFS,
  McpSessionError,
  redactSecrets,
  sanitizeErrorWithSecrets,
  type McpToolGateCategory,
  type TaskApprovalGateState,
} from '../types/phase3.js';
import { registerContextTools } from './tools/contextTools.js';
import { registerMemoryTools } from './tools/memoryTools.js';
import { registerOwnerTools } from './tools/ownerTools.js';
import { registerServerTools } from './tools/serverTools.js';

export class TaskApprovalGate {
  private currentState: TaskApprovalGateState;

  constructor(needApproval: boolean) {
    this.currentState = needApproval ? 'required' : 'not_required';
  }

  get state(): TaskApprovalGateState {
    return this.currentState;
  }

  assertMutationAllowed(toolName: string): void {
    if (this.currentState === 'required' || this.currentState === 'blocked') {
      throw new ApprovalRequiredError(toolName, this.currentState);
    }
  }

  recordApprovalGranted(): void {
    if (this.currentState === 'required') {
      this.currentState = 'approved';
    }
  }

  recordApprovalBlocked(): void {
    if (this.currentState === 'required' || this.currentState === 'approved') {
      this.currentState = 'blocked';
    }
  }
}

export class EntityRefCollector {
  private readonly maxRefs: number;
  private readonly refs: TaskEntityRef[] = [];
  private readonly seen = new Set<string>();

  constructor(maxRefs = MAX_COLLECTED_ENTITY_REFS) {
    this.maxRefs = maxRefs;
  }

  add(ref: TaskEntityRef): void {
    if (this.refs.length >= this.maxRefs) {
      return;
    }
    const key = `${ref.type}:${ref.id}`;
    if (this.seen.has(key)) {
      return;
    }
    const label = ref.label.trim().slice(0, 120) || ref.id;
    const normalized: TaskEntityRef =
      ref.type === 'message' && ref.channelId
        ? { type: 'message', id: ref.id, label, channelId: ref.channelId }
        : { type: ref.type, id: ref.id, label };
    this.seen.add(key);
    this.refs.push(normalized);
  }

  addMany(refs: readonly TaskEntityRef[] | undefined): void {
    if (!refs) return;
    for (const ref of refs) {
      this.add(ref);
    }
  }

  toArray(): readonly TaskEntityRef[] {
    return Object.freeze([...this.refs]);
  }
}

export interface ActiveSessionContext {
  readonly sessionId: string;
  readonly executionContext: TaskExecutionContext;
  readonly approvalGate: TaskApprovalGate;
  readonly entityRefs: EntityRefCollector;
  readonly onOwnerWaitStart?: () => void;
  readonly onOwnerWaitEnd?: () => void;
  readonly closed: boolean;
  markOwnerNotified(): void;
}

export interface McpToolHandlerResult {
  readonly data: unknown;
  readonly entityRefs?: readonly TaskEntityRef[];
}

export interface McpToolDefinition {
  readonly name: string;
  readonly category: McpToolGateCategory;
  readonly description: string;
  readonly inputSchema: ZodRawShape;
  readonly handler: (
    args: Record<string, unknown>,
    session: ActiveSessionContext,
  ) => Promise<McpToolHandlerResult>;
}

export interface McpToolRegistrar {
  register(def: McpToolDefinition): void;
}

export interface GliaMcpServerDependencies {
  readonly targetGuildId: string;
  readonly ownerUserId: string;
  readonly serverActions: ServerActions;
  readonly ownerDmSender: OwnerDmSender;
  readonly memoryRepository: MemoryRepository;
  readonly taskRepository: TaskRepository;
  readonly secretsToRedact?: readonly string[];
}

export interface BindTaskSessionInput {
  readonly executionContext: TaskExecutionContext;
  readonly onOwnerWaitStart?: () => void;
  readonly onOwnerWaitEnd?: () => void;
}

export interface ActiveMcpSessionHandle {
  readonly sessionId: string;
  readonly taskId: number;
  getOutcomeSnapshot(): {
    readonly entityRefs: readonly TaskEntityRef[];
    readonly ownerNotified: boolean;
    readonly approvalState: TaskApprovalGateState;
  };
  close(): void;
}

export interface LocalHttpBridgeHandle {
  readonly url: string;
  readonly sessionHeaderName: 'X-Glia-Session';
  readonly sessionToken: string;
  readonly port: number;
  close(): Promise<void>;
}

function timingSafeTokenMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export class GliaMcpServer {
  private readonly deps: GliaMcpServerDependencies;
  private readonly secretsToRedact: readonly string[];
  private readonly toolDefinitions: McpToolDefinition[] = [];
  private activeSession:
    | (ActiveSessionContext & {
        isClosed: boolean;
        ownerNotified: boolean;
      })
    | null = null;
  private readonly trackedServers = new Set<McpServer>();
  private readonly trackedBridges = new Set<LocalHttpBridgeHandle>();

  constructor(deps: GliaMcpServerDependencies) {
    this.deps = deps;
    this.secretsToRedact = deps.secretsToRedact ?? [];

    const registrar: McpToolRegistrar = {
      register: (def) => {
        this.toolDefinitions.push(def);
      },
    };

    registerServerTools(registrar, deps.serverActions, deps.targetGuildId);
    registerOwnerTools(registrar, deps.ownerDmSender, deps.ownerUserId);
    registerMemoryTools(registrar, deps.memoryRepository);
    registerContextTools(registrar, deps.taskRepository);
  }

  getToolNames(): readonly string[] {
    return this.toolDefinitions.map((t) => t.name);
  }

  bindSession(input: BindTaskSessionInput): ActiveMcpSessionHandle {
    if (this.activeSession && !this.activeSession.isClosed) {
      throw new McpSessionError('session_already_active');
    }

    const sessionId = crypto.randomBytes(16).toString('hex');
    const approvalGate = new TaskApprovalGate(input.executionContext.task.needApproval);
    const entityRefs = new EntityRefCollector(MAX_COLLECTED_ENTITY_REFS);

    const state = {
      sessionId,
      executionContext: input.executionContext,
      approvalGate,
      entityRefs,
      onOwnerWaitStart: input.onOwnerWaitStart,
      onOwnerWaitEnd: input.onOwnerWaitEnd,
      isClosed: false,
      ownerNotified: false,
      get closed(): boolean {
        return state.isClosed;
      },
      markOwnerNotified(): void {
        state.ownerNotified = true;
      },
    };

    this.activeSession = state;

    return {
      sessionId,
      taskId: input.executionContext.task.id,
      getOutcomeSnapshot: () => ({
        entityRefs: state.entityRefs.toArray(),
        ownerNotified: state.ownerNotified,
        approvalState: state.approvalGate.state,
      }),
      close: () => {
        state.isClosed = true;
        if (this.activeSession === state) {
          this.activeSession = null;
        }
      },
    };
  }

  async connectTransport(transport: Transport): Promise<void> {
    const server = this.createSdkServer();
    this.trackedServers.add(server);
    await server.connect(transport);
  }

  async startLocalHttpBridge(): Promise<LocalHttpBridgeHandle> {
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const activeTransports = new Set<StreamableHTTPServerTransport>();

    const httpServer = http.createServer(async (req, res) => {
      try {
        const reqPath = (req.url ?? '').split('?')[0];
        if (reqPath !== '/mcp') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not Found' }));
          return;
        }

        const headerVal = req.headers['x-glia-session'];
        const tokenStr = Array.isArray(headerVal) ? headerVal[0] : headerVal;
        if (
          typeof tokenStr !== 'string' ||
          !timingSafeTokenMatch(sessionToken, tokenStr)
        ) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized' }));
          return;
        }

        if (!this.activeSession || this.activeSession.isClosed) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No active task session bound' }));
          return;
        }

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        const sdkServer = this.createSdkServer();
        activeTransports.add(transport);
        this.trackedServers.add(sdkServer);

        res.on('close', () => {
          activeTransports.delete(transport);
          this.trackedServers.delete(sdkServer);
          void transport.close().catch(() => {});
          void sdkServer.close().catch(() => {});
        });

        await sdkServer.connect(transport);
        await transport.handleRequest(req, res);
      } catch (error) {
        if (!res.headersSent) {
          const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: clean.message }));
        }
      }
    });

    await new Promise<void>((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, '127.0.0.1', () => {
        httpServer.off('error', reject);
        resolve();
      });
    });

    const address = httpServer.address() as AddressInfo;
    const port = address.port;
    let closed = false;

    const handle: LocalHttpBridgeHandle = {
      url: `http://127.0.0.1:${port}/mcp`,
      sessionHeaderName: 'X-Glia-Session',
      sessionToken,
      port,
      close: async () => {
        if (closed) return;
        closed = true;
        this.trackedBridges.delete(handle);
        for (const t of activeTransports) {
          await t.close().catch(() => {});
        }
        activeTransports.clear();
        await new Promise<void>((resolve) => {
          httpServer.close(() => resolve());
        });
      },
    };

    this.trackedBridges.add(handle);
    return handle;
  }

  async close(): Promise<void> {
    if (this.activeSession) {
      this.activeSession.isClosed = true;
      this.activeSession = null;
    }

    const bridges = Array.from(this.trackedBridges);
    for (const bridge of bridges) {
      await bridge.close().catch(() => {});
    }
    this.trackedBridges.clear();

    const servers = Array.from(this.trackedServers);
    for (const srv of servers) {
      await srv.close().catch(() => {});
    }
    this.trackedServers.clear();
  }

  private createSdkServer(): McpServer {
    const server = new McpServer({
      name: GLIA_MCP_SERVER_NAME,
      version: '1.0.0',
    });

    for (const def of this.toolDefinitions) {
      server.registerTool(
        def.name,
        {
          description: def.description,
          inputSchema: def.inputSchema,
        },
        async (args) =>
          this.executeTool(def, (args ?? {}) as Record<string, unknown>),
      );
    }

    return server;
  }

  private async executeTool(
    def: McpToolDefinition,
    args: Record<string, unknown>,
  ): Promise<{
    content: Array<{ type: 'text'; text: string }>;
    isError: boolean;
  }> {
    try {
      const session = this.activeSession;
      if (!session) {
        throw new McpSessionError('no_active_session');
      }
      if (session.isClosed) {
        throw new McpSessionError('session_closed');
      }

      if (def.category === 'server_mutating') {
        if (session.executionContext.signal.aborted) {
          throw new McpSessionError('task_cancelled');
        }
        session.approvalGate.assertMutationAllowed(def.name);
      }

      const result = await def.handler(args, session);
      if (result.entityRefs && result.entityRefs.length > 0) {
        session.entityRefs.addMany(result.entityRefs);
      }

      const serialized = redactSecrets(
        JSON.stringify({ ok: true, data: result.data }),
        this.secretsToRedact,
      );
      return {
        content: [{ type: 'text', text: serialized }],
        isError: false,
      };
    } catch (error) {
      const clean = sanitizeErrorWithSecrets(error, this.secretsToRedact);
      const code =
        typeof (error as { code?: unknown })?.code === 'string'
          ? (error as { code: string }).code
          : undefined;

      const payload = redactSecrets(
        JSON.stringify({
          ok: false,
          error: {
            name: clean.name,
            ...(code ? { code } : {}),
            message: clean.message,
          },
        }),
        this.secretsToRedact,
      );
      return {
        content: [{ type: 'text', text: payload }],
        isError: true,
      };
    }
  }
}
