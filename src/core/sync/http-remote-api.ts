import type { z } from 'zod';

import type { SyncEntityType } from '@/core/db/enums';

import {
  type OutboundMutation,
  type PullResult,
  type PushResult,
  type RemoteApi,
  type RemoteChange,
  type RemoteRate,
  RemoteUnavailableError,
} from './contracts';
import {
  deviceToken,
  ErrorResponseSchema,
  PullResponseSchema,
  PushResponseSchema,
  RatesResponseSchema,
  RegisterResponseSchema,
  RemoteChangeSchema,
} from './wire';

const REQUEST_TIMEOUT_MS = 15_000;

export type HttpRemoteOptions = {
  /** Origin of the server, e.g. `https://trips.example.com`. */
  readonly baseUrl: string;
  readonly deviceId: string;
  readonly secret: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
};

/** An answer that retrying will not change: a bug or a version mismatch, never the network. */
export class RemoteProtocolError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RemoteProtocolError';
  }
}

/**
 * `RemoteApi` over HTTP against the server in `server/`. Maps transport failures to
 * `RemoteUnavailableError` (the worker backs off and retries) and validates every response,
 * because a proxy or a captive portal can answer 200 with a login page.
 */
export class HttpRemoteApi implements RemoteApi {
  private readonly baseUrl: string;
  private readonly fetch: typeof fetch;
  private readonly timeoutMs: number;
  /** Set once the server confirmed this device in this app session. */
  private serverId: string | null = null;

  constructor(private readonly options: HttpRemoteOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  get token(): string {
    return deviceToken(this.options.deviceId, this.options.secret);
  }

  async connect(): Promise<string> {
    if (this.serverId !== null) return this.serverId;
    const { deviceId, secret } = this.options;
    const answer = await this.request('POST', '/v1/devices', { deviceId, secret });
    this.serverId = parse(answer, RegisterResponseSchema).serverId;
    return this.serverId;
  }

  async joinTrip(tripId: string): Promise<boolean> {
    const answer = await this.request('POST', `/v1/trips/${encodeURIComponent(tripId)}/join`, {}, [404]);
    return answer.status !== 404;
  }

  async push(mutation: OutboundMutation): Promise<PushResult> {
    return parse(await this.request('POST', '/v1/mutations', mutation), PushResponseSchema);
  }

  async pull(cursor: string | null, limit: number): Promise<PullResult> {
    return parse(await this.request('POST', '/v1/changes', { cursor, limit }), PullResponseSchema);
  }

  async fetchEntity(entityType: SyncEntityType, entityId: string): Promise<RemoteChange | null> {
    const path = `/v1/entities/${entityType}/${encodeURIComponent(entityId)}`;
    const answer = await this.request('GET', path, undefined, [404]);
    return answer.status === 404 ? null : parse(answer, RemoteChangeSchema);
  }

  async fetchRates(): Promise<readonly RemoteRate[]> {
    return parse(await this.request('GET', '/v1/rates'), RatesResponseSchema).rates;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    allowedStatuses: readonly number[] = [],
  ): Promise<Answer> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.timeoutMs);
    let response: Response;
    let text: string;
    try {
      response = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: abort.signal,
      });
      text = await response.text(); // under the same deadline: a stalled body must not hang the sync
    } catch {
      throw abort.signal.aborted
        ? new RemoteUnavailableError('TIMEOUT', `No answer from the server within ${this.timeoutMs / 1000} s`)
        : new RemoteUnavailableError('OFFLINE', 'The server cannot be reached');
    } finally {
      clearTimeout(timer);
    }

    const answer = { status: response.status, body: parseJson(text) };
    if (response.ok || allowedStatuses.includes(response.status)) return answer;
    const message = describeFailure(answer);
    if (response.status === 429) throw new RemoteUnavailableError('RATE_LIMITED', message);
    if (response.status >= 500) throw new RemoteUnavailableError('SERVER_ERROR', message);
    // The server no longer knows this device (its database was replaced): register again next run.
    if (response.status === 401) {
      this.serverId = null;
      throw new RemoteUnavailableError('SERVER_ERROR', message);
    }
    throw new RemoteProtocolError(response.status, message);
  }
}

type Answer = { readonly status: number; readonly body: unknown };

/** Undefined for anything that is not JSON, e.g. a proxy's HTML error page. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parse<T extends z.ZodType>(answer: Answer, schema: T): z.output<T> {
  if (answer.body === undefined) {
    throw new RemoteUnavailableError('SERVER_ERROR', 'The server sent something that is not JSON');
  }
  const parsed = schema.safeParse(answer.body);
  if (!parsed.success) {
    throw new RemoteProtocolError(answer.status, 'The server’s answer does not match this app version');
  }
  return parsed.data;
}

function describeFailure({ status, body }: Answer): string {
  const parsed = ErrorResponseSchema.safeParse(body);
  return parsed.success ? `${status} ${parsed.data.error.message}` : `HTTP ${status}`;
}
