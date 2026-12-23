import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { STATUS_CODES } from 'node:http';
import { join } from 'node:path';
import { scopes, type AdminScope } from '../mcp/urls';

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

function render(filename: string, values: Record<string, string>, requested: readonly AdminScope[] = []) {
  const dir = process.env.ADMIN_BROWSER_TEMPLATES ?? 'browser-pages/dist/admin';
  // The files are mounted at runtime; do not copy them into the standalone build.
  let html = readFileSync(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ dir, filename), 'utf8');
  for (const scope of scopes) {
    const section = new RegExp(`\\{\\{#${scope}\\}\\}([\\s\\S]*?)\\{\\{/${scope}\\}\\}`, 'g');
    html = html.replace(section, (_match, content: string) => requested.includes(scope) ? content : '');
  }
  const stylesheet = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  if (!stylesheet) throw new Error('Missing browser page stylesheet.');
  for (const name of Object.keys(values)) {
    if (!html.includes(`{{${name}}}`)) throw new Error(`Missing browser page field: ${name}`);
  }
  html = html.replace(/\{\{([^{}]*)\}\}/g, (_match, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`Unknown browser page field: ${name}`);
    return escapeHtml(values[name]);
  });
  const hash = createHash('sha256').update(stylesheet).digest('base64');
  return { html, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${hash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  } };
}

export function consentPage(values: { uid: string; clientName: string; callbackHost: string; csrf: string }, requested: readonly AdminScope[]) {
  return render('consent.html', values, requested);
}

export function browserError(status: number, message: string) {
  return render('error.html', { title: STATUS_CODES[status] ?? 'OAuth authorization failed', message });
}
