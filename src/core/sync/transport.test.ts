import { resolveServerUrl } from '@/bootstrap/server-url';

import { HttpRemoteApi } from './http-remote-api';
import { LiveConnection, type SocketHandlers } from './live-connection';

const respond =
  (body: unknown, status = 200) =>
  async () =>
    typeof body === 'string' ? new Response(body, { status }) : Response.json(body, { status });

function remoteWith(fetch: () => Promise<Response>, timeoutMs = 1_000) {
  return new HttpRemoteApi({ baseUrl: 'https://x.test/', deviceId: 'd', secret: 's', fetch, timeoutMs });
}

describe('HttpRemoteApi', () => {
  it.each([
    ['no route', () => Promise.reject(new TypeError('fetch failed')), 'OFFLINE'],
    ['429', respond({ error: { code: '429', message: 'slow down' } }, 429), 'RATE_LIMITED'],
    ['503 from a proxy', respond('<html>Bad gateway</html>', 503), 'SERVER_ERROR'],
    ['a captive portal answering 200 with a page', respond('<html>Log in to Wi-Fi</html>'), 'SERVER_ERROR'],
    ['a server that forgot this device', respond({ error: { code: '401', message: 'who?' } }, 401), 'SERVER_ERROR'],
  ])('asks the worker to retry after %s', async (_name, fetch, kind) => {
    await expect(remoteWith(fetch).pull(null, 10)).rejects.toMatchObject({ name: 'RemoteUnavailableError', kind });
  });

  it('gives up waiting after the timeout, also when the body stalls', async () => {
    const stalled = async (_url: unknown, init?: RequestInit) =>
      new Response(
        new ReadableStream({
          start: (controller) => init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted'))),
        }),
      );
    const remote = new HttpRemoteApi({
      baseUrl: 'https://x.test',
      deviceId: 'd',
      secret: 's',
      fetch: stalled as typeof fetch,
      timeoutMs: 20,
    });
    await expect(remote.fetchRates()).rejects.toMatchObject({ kind: 'TIMEOUT' });
  });

  it('does not treat an answer it cannot understand as data', async () => {
    const oldServer = respond({ changes: [{ snapshot: { entityType: 'TRIP', data: { id: 1 } } }], cursor: null });
    await expect(remoteWith(oldServer).pull(null, 10)).rejects.toThrow('does not match this app version');
    await expect(remoteWith(respond({ error: { code: '400', message: 'limit' } }, 400)).pull(null, 0)).rejects.toThrow(
      '400 limit',
    );
  });

  it('registers once per session, and again after the server forgot it', async () => {
    const calls: string[] = [];
    const answers: Record<string, () => Promise<Response>> = {
      '/v1/devices': respond({ serverId: 'srv' }),
      '/v1/rates': respond({ error: { code: '401', message: 'who?' } }, 401),
    };
    const fetch = (async (url: string) => {
      const path = new URL(url).pathname;
      calls.push(path);
      return answers[path]!();
    }) as typeof globalThis.fetch;
    const remote = new HttpRemoteApi({ baseUrl: 'https://x.test', deviceId: 'd', secret: 's', fetch });
    await remote.connect();
    await remote.connect();
    await remote.fetchRates().catch(() => undefined);
    await remote.connect();
    expect(calls).toEqual(['/v1/devices', '/v1/rates', '/v1/devices']);
  });
});

describe('LiveConnection', () => {
  function setup() {
    const sockets: { handlers: SocketHandlers; sent: string[]; closed: boolean }[] = [];
    const timers: { run: () => void; ms: number }[] = [];
    const onChange = jest.fn();
    const connection = new LiveConnection({
      url: 'wss://x.test/v1/live',
      token: 'd.s',
      onChange,
      random: () => 1,
      setTimer: (run, ms) => {
        const timer = { run, ms };
        timers.push(timer);
        return () => void timers.splice(timers.indexOf(timer), 1);
      },
      openSocket: (_url, handlers) => {
        const socket = { handlers, sent: [] as string[], closed: false };
        sockets.push(socket);
        return { send: (data) => socket.sent.push(data), close: () => (socket.closed = true) };
      },
    });
    return { connection, sockets, timers, onChange };
  }

  it('introduces itself and reports every change, ignoring frames it does not know', () => {
    const { connection, sockets, onChange } = setup();
    connection.open();
    connection.open(); // already open: no second socket
    expect(sockets).toHaveLength(1);
    sockets[0]!.handlers.onOpen();
    expect(sockets[0]!.sent).toEqual(['{"token":"d.s"}']);
    for (const frame of ['{"type":"ready"}', '{"type":"changed"}', '{"type":"ad"}', 'garbage', 7]) {
      sockets[0]!.handlers.onMessage(frame);
    }
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('reconnects with growing pauses until closed on purpose', () => {
    const { connection, sockets, timers } = setup();
    connection.open();
    sockets[0]!.handlers.onClose();
    timers.shift()!.run();
    sockets[1]!.handlers.onClose();
    expect(timers.map((t) => t.ms)).toEqual([2_000]);
    timers.shift()!.run();
    sockets[2]!.handlers.onMessage('{"type":"ready"}'); // a working connection resets the pause
    sockets[2]!.handlers.onClose();
    expect(timers.map((t) => t.ms)).toEqual([1_000]);
    connection.close();
    expect(timers).toEqual([]);
    sockets[2]!.handlers.onMessage('{"type":"changed"}');
    expect(sockets).toHaveLength(3);
  });
});

it('resolves the server address, or demo mode without one', () => {
  expect(resolveServerUrl(undefined)).toBeNull();
  expect(resolveServerUrl('  ')).toBeNull();
  expect(resolveServerUrl('https://trips.example.com/')).toBe('https://trips.example.com');
  expect(resolveServerUrl('same-origin', 'http://localhost:8787')).toBe('http://localhost:8787');
  expect(() => resolveServerUrl('same-origin', undefined)).toThrow('only works in a web build');
  expect(() => resolveServerUrl('ftp://x')).toThrow('http');
});
