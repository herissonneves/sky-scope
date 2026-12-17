/**
 * What the page tells the user. The weather client throws typed errors (`src/lib/errors.ts`);
 * this is the only place that turns them into Portuguese text.
 */

import {
  CityNotFoundError,
  ClientDailyLimitError,
  DailyQuotaError,
  RateLimitedError,
  UpstreamError,
  WeatherServiceUnavailableError,
  WeatherTimeoutError,
} from '../lib/errors.js';

export type StatusVariant = 'default' | 'info' | 'error';

export interface WeatherStatus {
  text: string;
  variant: StatusVariant;
}

export const MESSAGES = {
  locating: 'Obtendo localização...',
  locationUnavailable:
    'Não foi possível obter sua localização. Verifique se o navegador tem permissão para usá-la.',
  loadingPlaceWeather: 'Buscando previsão...',
  loadingLocalWeather: 'Buscando previsão para sua localização...',
  searching: 'Buscando cidade...',
  emptyQuery: 'Por favor, digite o nome de uma cidade.',
  noTemperature: 'Dados de temperatura não disponíveis.',
} as const;

export function chooseAmongMessage(count: number): string {
  return `Encontramos ${count} lugares com esse nome. Escolha um:`;
}

/**
 * When the proxy's daily counters start over (00:00 UTC), in the user's local time, e.g. "21:00"
 * in Brasília. Saying "amanhã" would be wrong for most of Brazil's evening.
 */
export function dailyResetTime(now: Date = new Date()): string {
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return reset.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

/** Where the failure happened, to give the user context. */
export type ErrorContext = 'search' | 'location';

function describe(error: unknown): WeatherStatus {
  if (error instanceof CityNotFoundError) {
    return { text: 'Nenhuma cidade encontrada com esse nome.', variant: 'info' };
  }
  if (error instanceof DailyQuotaError) {
    return {
      text: `O limite diário de consultas do app foi atingido. Tente novamente a partir das ${dailyResetTime()}.`,
      variant: 'error',
    };
  }
  if (error instanceof ClientDailyLimitError) {
    return {
      text: `Você atingiu o limite diário de consultas. Tente novamente a partir das ${dailyResetTime()}.`,
      variant: 'error',
    };
  }
  if (error instanceof RateLimitedError) {
    return {
      text: 'Muitas consultas seguidas. Aguarde um minuto e tente novamente.',
      variant: 'error',
    };
  }
  if (error instanceof WeatherTimeoutError) {
    return {
      text: 'O serviço de clima demorou para responder. Tente novamente.',
      variant: 'error',
    };
  }
  if (error instanceof WeatherServiceUnavailableError) {
    return {
      text: 'O serviço de clima está indisponível no momento. Tente novamente mais tarde.',
      variant: 'error',
    };
  }
  if (error instanceof UpstreamError) {
    return {
      text: `O serviço de clima respondeu com erro (HTTP ${error.status}). Tente novamente mais tarde.`,
      variant: 'error',
    };
  }
  return {
    text: 'Não foi possível falar com o serviço de clima. Verifique sua conexão.',
    variant: 'error',
  };
}

export function describeError(error: unknown, context: ErrorContext): WeatherStatus {
  const status = describe(error);
  return context === 'location'
    ? { ...status, text: `Não foi possível carregar o clima da sua localização. ${status.text}` }
    : status;
}
