import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const template = readFileSync('/etc/cloud-dsh/sign_in.html', 'utf8');
const content = /<!-- workspace-page-content -->[\s\S]*?<!-- \/workspace-page-content -->/;
if (!content.test(template)) throw new Error('Workspace page template is missing its content markers');

const hash = text => createHash('sha256').update(text).digest('base64');

export function workspacePage(res, status, { title, body, script = '', style = '' }) {
  const html = template.replace(/<title>[^<]*<\/title>/, `<title>${title} · DeepSeek Harness</title>`)
    .replace('</style>', () => `${style}\n  </style>`)
    .replace(content, () => `<h1>${title}</h1>\n${body}${script ? `\n<script>${script}</script>` : ''}`);
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; connect-src 'self'; style-src 'sha256-${hash(css)}'; script-src ${script ? `'sha256-${hash(script)}'` : "'none'"}`,
  }).end(html);
}

export const buttonStyle = `
    a.button {
      display: grid;
      place-items: center;
      min-height: 48px;
      padding: 12px 16px;
      border-radius: 12px;
      background: #345cdb;
      color: #fff;
      font-weight: 650;
      text-decoration: none;
    }
    a.button:hover { background: #3b60dc; }
    a.button:focus-visible { outline: 3px solid #a9bfff; outline-offset: 4px; }
`;
