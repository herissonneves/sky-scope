// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

interface VercelConfig {
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as VercelConfig;
const indexHtml = readFileSync('index.html', 'utf8');

function headersFor(source: string): Record<string, string> {
  const rule = vercel.headers.find((r) => r.source === source);
  return Object.fromEntries((rule?.headers ?? []).map((h) => [h.key, h.value]));
}

function cspDirectives(): Record<string, string> {
  const csp = headersFor('/(.*)')['Content-Security-Policy'] ?? '';
  return Object.fromEntries(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .map(([name, ...values]) => [name, values.join(' ')]),
  );
}

describe('security headers (vercel.json)', () => {
  it('sends the baseline headers on every route', () => {
    expect(headersFor('/(.*)')).toMatchObject({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    expect(headersFor('/(.*)')['Strict-Transport-Security']).toMatch(/^max-age=\d+/);
  });

  it('only lets this site ask for the location', () => {
    expect(headersFor('/(.*)')['Permissions-Policy']).toContain('geolocation=(self)');
  });

  it('allows scripts, styles, fonts and requests from this origin only', () => {
    const csp = cspDirectives();
    for (const directive of ['default-src', 'script-src', 'style-src', 'font-src', 'connect-src']) {
      expect(csp[directive], directive).toBe("'self'");
    }
    expect(csp['frame-ancestors']).toBe("'none'");
    expect(csp['object-src']).toBe("'none'");
  });

  it('sends CSP violations to /api/csp-report, with both report-to and report-uri', () => {
    const csp = cspDirectives();
    expect(csp['report-to']).toBe('csp-endpoint');
    expect(csp['report-uri']).toBe('/api/csp-report');
    expect(headersFor('/(.*)')['Reporting-Endpoints']).toBe('csp-endpoint="/api/csp-report"');
  });

  it('caches hashed build assets for a year', () => {
    expect(headersFor('/assets/(.*)')['Cache-Control']).toBe('public, max-age=31536000, immutable');
  });
});

describe('index.html under that CSP', () => {
  it('has no inline scripts (script-src does not allow them)', () => {
    const scripts = [...indexHtml.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attributes, body] of scripts) {
      expect(attributes).toMatch(/\ssrc="/);
      expect(body?.trim()).toBe('');
    }
  });

  it('loads nothing from other origins', () => {
    expect(indexHtml).not.toMatch(/(src|href)="(https?:)?\/\//);
  });
});
