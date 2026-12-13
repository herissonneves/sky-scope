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
    expect(fetchMock).toHaveBeenCalledWith('/api/x');
  });

  it('explains the daily limit when the proxy answers 429', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, { status: 429 }));

    await expect(fetchOpenWeatherJson('/api/x', 'Erro')).rejects.toThrow(
      'Limite diário de consultas atingido. Tente novamente amanhã.',
    );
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
