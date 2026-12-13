import { describe, expect, it } from 'vitest';

import {
  CityNotFoundError,
  DailyQuotaError,
  RateLimitedError,
  UpstreamError,
  WeatherTimeoutError,
} from '../lib/errors.js';

import { describeError } from './weatherMessages.js';

describe('describeError', () => {
  it.each([
    [new CityNotFoundError('x'), 'info', 'Nenhuma cidade encontrada com esse nome.'],
    [
      new DailyQuotaError('x'),
      'error',
      'Limite diário de consultas atingido. Tente novamente amanhã.',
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
      text: 'Não foi possível carregar o clima da sua localização. Limite diário de consultas atingido. Tente novamente amanhã.',
      variant: 'error',
    });
  });
});
