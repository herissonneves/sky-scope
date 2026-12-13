/**
 * Shared fetch helper for OpenWeatherMap JSON responses (through the `/api/openweather` proxy).
 */

/** Give up on a request after this long, so the UI never stays stuck on "Buscando...". */
export const FETCH_TIMEOUT_MS = 10_000;

export async function fetchOpenWeatherJson<T>(url: string, errorLabel: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new Error('O serviço de clima demorou para responder. Tente novamente.');
    }
    throw error;
  }
  if (response.status === 429) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(
      body?.message === 'Daily API call limit reached'
        ? 'Limite diário de consultas atingido. Tente novamente amanhã.'
        : 'Muitas consultas seguidas. Aguarde um minuto e tente novamente.',
    );
  }
  if (!response.ok) {
    throw new Error(`${errorLabel}: ${response.status} ${response.statusText}`);
  }
  return (await response.json()) as T;
}
