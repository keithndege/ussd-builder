import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { callBackend, targetFor } from './backend-client.js';
import { connectionInfo, loadConnections } from './connections.js';

const env = (values: Record<string, string>) => (key: string) => values[key];
const quiet = new Logger('test');
vi.spyOn(quiet, 'log').mockImplementation(() => undefined);
vi.spyOn(quiet, 'warn').mockImplementation(() => undefined);

describe('API connections', () => {
  it('always has the agent connection, read from the AGENT_ settings', () => {
    const c = loadConnections(env({ AGENT_TEST_URL: 'http://test', AGENT_API_KEY: 'k' }));
    expect(c.get('agent')).toMatchObject({ testUrl: 'http://test', keyHeader: 'ussd-api-key', sendsEncryptedHeader: true });
    expect(targetFor(c.get('agent'), 'test')?.baseUrl).toBe('http://test');
    expect(targetFor(c.get('agent'), 'production')).toBeNull();
  });

  it('adds named connections from API_CONNECTIONS, with limits on timeout and retries', () => {
    const c = loadConnections(
      env({
        API_CONNECTIONS: 'crm, Bad Name, agent',
        API_CRM_TEST_URL: 'http://crm-test',
        API_CRM_KEY: 'x',
        API_CRM_TIMEOUT_MS: '999999',
        API_CRM_READ_RETRIES: '9',
      }),
    );
    expect([...c.keys()]).toEqual(['agent', 'crm']);
    expect(c.get('crm')).toMatchObject({ keyHeader: 'x-api-key', timeoutMs: 15000, readRetries: 2, sendsEncryptedHeader: false });
  });

  it('tells the browser only names and whether each is set up', () => {
    const info = connectionInfo(loadConnections(env({ AGENT_TEST_URL: 'http://secret-address', AGENT_API_KEY: 'k' })));
    expect(info).toEqual([{ name: 'agent', test: true, production: false }]);
    expect(JSON.stringify(info)).not.toContain('secret-address');
  });
});

describe('retries', () => {
  afterEach(() => vi.unstubAllGlobals());

  function failingThenOk(failures: number) {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls <= failures) throw new Error('timeout');
      return new Response(JSON.stringify({ headers: { status: true, status_code: 200 }, body: { ok: 1 } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  const target = { baseUrl: 'http://b', apiKey: 'k', readRetries: 2 };

  it('tries a read again when it fails', async () => {
    const fetchMock = failingThenOk(2);
    const result = await callBackend(target, 'GET', '/x', undefined, {}, quiet);
    expect(result.outcome).toBe('success');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never tries a save (POST) again', async () => {
    const fetchMock = failingThenOk(1);
    const result = await callBackend(target, 'POST', '/x', {}, {}, quiet);
    expect(result.outcome).toBe('error');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends the key in the connection header, and is_encrypted only to the agent backend', async () => {
    const fetchMock = failingThenOk(0);
    await callBackend({ ...target, keyHeader: 'x-api-key', sendsEncryptedHeader: false }, 'GET', '/x', undefined, {}, quiet);
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('k');
    expect(headers.is_encrypted).toBeUndefined();
  });
});
