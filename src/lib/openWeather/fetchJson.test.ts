import { beforeEach, describe, expect, it, vi } from 'vitest';

import { jsonResponse } from '../../test/fixtures.js';

import { fetchOpenWeatherJson } from './fetchJson.js';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

describe('fetchOpenWeatherJson', () => {
  it('returns the parsed JSON body', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    await expect(fetchOpenWeatherJson('/api/x', 'Erro')).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/x', { signal: expect.any(AbortSignal) });
  });

  it('explains the daily limit when the proxy answers 429 for the daily cap', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: 'Daily API call limit reached' }, { status: 429 }),
    );

    await expect(fetchOpenWeatherJson('/api/x', 'Erro')).rejects.toThrow(
      'Limite diário de consultas atingido. Tente novamente amanhã.',
    );
  });

  it('asks to wait a minute when the proxy answers 429 for this client', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: 'Too many requests from this client' }, { status: 429 }),
    );

    await expect(fetchOpenWeatherJson('/api/x', 'Erro')).rejects.toThrow(
      'Muitas consultas seguidas. Aguarde um minuto e tente novamente.',
    );
  });

  it('treats a 429 without a JSON body as a per-client limit', async () => {
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 429 }));

    await expect(fetchOpenWeatherJson('/api/x', 'Erro')).rejects.toThrow(
      'Muitas consultas seguidas.',
    );
  });

  it('explains a timeout in Portuguese', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));

    await expect(fetchOpenWeatherJson('/api/x', 'Erro')).rejects.toThrow(
      'O serviço de clima demorou para responder. Tente novamente.',
    );
  });

  it('rethrows other network errors as they are', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(fetchOpenWeatherJson('/api/x', 'Erro')).rejects.toThrow('Failed to fetch');
  });

  it('prefixes other HTTP errors with the given label', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({}, { status: 503, statusText: 'Service Unavailable' }),
    );

    await expect(fetchOpenWeatherJson('/api/x', 'Erro na requisição do clima')).rejects.toThrow(
      'Erro na requisição do clima: 503 Service Unavailable',
    );
  });
});
