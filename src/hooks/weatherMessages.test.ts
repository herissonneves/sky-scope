import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CityNotFoundError,
  ClientDailyLimitError,
  DailyQuotaError,
  RateLimitedError,
  UpstreamError,
  WeatherServiceUnavailableError,
  WeatherTimeoutError,
} from '../lib/errors.js';

import { dailyResetTime, describeError } from './weatherMessages.js';

describe('describeError', () => {
  it.each([
    [new CityNotFoundError('x'), 'info', 'Nenhuma cidade encontrada com esse nome.'],
    [
      new DailyQuotaError('x'),
      'error',
      'O limite diário de consultas do app foi atingido. Tente novamente a partir das 21:00.',
    ],
    [
      new ClientDailyLimitError('x'),
      'error',
      'Você atingiu o limite diário de consultas. Tente novamente a partir das 21:00.',
    ],
    [
      new RateLimitedError('x'),
      'error',
      'Muitas consultas seguidas. Aguarde um minuto e tente novamente.',
    ],
    [
      new WeatherTimeoutError('x'),
      'error',
      'O serviço de clima demorou para responder. Tente novamente.',
    ],
    [
      new WeatherServiceUnavailableError('x'),
      'error',
      'O serviço de clima está indisponível no momento. Tente novamente mais tarde.',
    ],
    [
      new UpstreamError(503, 'x'),
      'error',
      'O serviço de clima respondeu com erro (HTTP 503). Tente novamente mais tarde.',
    ],
    [
      new TypeError('Failed to fetch'),
      'error',
      'Não foi possível falar com o serviço de clima. Verifique sua conexão.',
    ],
    [
      'not an error',
      'error',
      'Não foi possível falar com o serviço de clima. Verifique sua conexão.',
    ],
  ])('describes %o for a search', (error, variant, text) => {
    expect(describeError(error, 'search')).toEqual({ text, variant });
  });

  it('adds context when loading the local weather fails', () => {
    expect(describeError(new DailyQuotaError('x'), 'location')).toEqual({
      text: 'Não foi possível carregar o clima da sua localização. O limite diário de consultas do app foi atingido. Tente novamente a partir das 21:00.',
      variant: 'error',
    });
  });
});

describe('dailyResetTime', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives 00:00 UTC in local time (tests run in America/Sao_Paulo)', () => {
    expect(dailyResetTime(new Date('2026-12-14T23:30:00Z'))).toBe('21:00');
    expect(dailyResetTime(new Date('2026-12-15T01:00:00Z'))).toBe('21:00');
  });

  it('uses the current time by default', () => {
    vi.useFakeTimers({ now: new Date('2026-12-14T12:00:00Z') });
    expect(dailyResetTime()).toBe('21:00');
  });
});
