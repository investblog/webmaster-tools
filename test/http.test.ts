import { describe, expect, it } from 'vitest';
import { HttpError, TransientError } from '@/background/errors';
import { form, requestJson } from '@/background/http';

const URL_ = 'https://api.example.com/v1/thing';

function fetchReturning(status: number, body: string, headers: Record<string, string> = {}): typeof fetch {
  return (async () => new Response(body || null, { status, headers })) as typeof fetch;
}

describe('requestJson', () => {
  it('parses a 2xx JSON body; an empty body is null', async () => {
    expect(await requestJson(URL_, {}, fetchReturning(200, '{"a":1}'))).toEqual({ a: 1 });
    expect(await requestJson(URL_, {}, fetchReturning(204, ''))).toBeNull();
  });

  it('429 and 5xx are transient; Retry-After seconds are kept', async () => {
    await expect(requestJson(URL_, {}, fetchReturning(429, 'slow down', { 'Retry-After': '7' }))).rejects.toMatchObject(
      { name: 'TransientError', retryAfterMs: 7000 },
    );
    await expect(requestJson(URL_, {}, fetchReturning(503, 'oops'))).rejects.toBeInstanceOf(TransientError);
    await expect(requestJson(URL_, {}, fetchReturning(408, 'timeout'))).rejects.toBeInstanceOf(TransientError);
  });

  it('other non-2xx is an HttpError carrying status and raw body', async () => {
    const err = await requestJson(URL_, {}, fetchReturning(403, '{"error":"forbidden"}')).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 403, body: '{"error":"forbidden"}' });
  });

  it('a network failure, or one while reading the body, is transient', async () => {
    const down = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    await expect(requestJson(URL_, {}, down)).rejects.toBeInstanceOf(TransientError);
    const brokenBody = (async () =>
      ({
        status: 200,
        ok: true,
        headers: new Headers(),
        text: async () => {
          throw new DOMException('The operation timed out.', 'TimeoutError');
        },
      }) as unknown as Response) as typeof fetch;
    await expect(requestJson(URL_, {}, brokenBody)).rejects.toBeInstanceOf(TransientError);
  });

  it('sends a timeout signal', async () => {
    let signal: AbortSignal | null | undefined;
    const spy = (async (_u: unknown, init?: RequestInit) => {
      signal = init?.signal;
      return new Response('{}');
    }) as typeof fetch;
    await requestJson(URL_, {}, spy);
    expect(signal).toBeInstanceOf(AbortSignal);
  });
});

describe('form', () => {
  it('drops undefined and empty values', () => {
    expect(form({ a: '1', b: undefined, c: '' }).toString()).toBe('a=1');
  });
});
