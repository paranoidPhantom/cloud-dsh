import { createHash } from "node:crypto";
import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import stylesheet from "./styles.css?inline";

function Button({ children, primary = false }: { children: ReactNode; primary?: boolean }) {
  return (
    <button type="button" className={`button ${primary ? "button-primary" : "button-outline"}`}>
      {children}
    </button>
  );
}

function MockForm({ children, note }: { children: ReactNode; note: string }) {
  return (
    <form method="post" aria-describedby="preview-note" className="space-y-4">
      {children}
      <p id="preview-note" className="text-xs">{note}</p>
    </form>
  );
}

const permissions = [
  {
    scope: "admin:read",
    label: "Read admin data",
    description: "View admitted users, sleep policy, provider access, usage, sanitized errors and the inference catalog.",
  },
  {
    scope: "admin:users",
    label: "Manage users",
    description: "Admit and revoke users, set sleep policy and edit provider access.",
  },
  {
    scope: "admin:inference",
    label: "Manage inference configuration",
    description: "Add, edit and delete upstreams, providers and model routes.",
  },
];

function Consent() {
  return (
    <>
      <dl className="space-y-3">
        <div>
          <dt className="font-medium">Signed in with Telegram</dt>
          <dd>Verified administrator UID: <code>123</code></dd>
        </div>
        <div>
          <dt className="font-medium">Client name (self-reported)</dt>
          <dd>Example MCP Client</dd>
        </div>
        <div>
          <dt className="font-medium">Callback host</dt>
          <dd><code>client.example.com</code></dd>
        </div>
      </dl>
      <MockForm note="Preview only. These buttons do not submit or grant access.">
        <fieldset>
          <legend className="mb-3 font-medium">Requested permissions</legend>
          <div className="space-y-3">
            {permissions.map(({ scope, label, description }) => (
              <div key={scope} className="flex items-start gap-3">
                <input
                  type="checkbox"
                  id={scope}
                  name="scope"
                  value={scope}
                  defaultChecked={scope === "admin:read"}
                  aria-describedby={`${scope}-description`}
                  className="mt-1"
                />
                <div>
                  <label htmlFor={scope} className="font-medium">{label}</label>
                  <p id={`${scope}-description`}>{description}</p>
                </div>
              </div>
            ))}
          </div>
        </fieldset>
        <p>
          <strong className="text-foreground">Inference configuration access can expose inference credentials.</strong>{" "}
          A client that can set an upstream destination and reference a credential can send that credential elsewhere.
          Only grant this permission to a client you trust with those credentials.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button primary>Authorize selected</Button>
          <Button>Authorize all requested</Button>
          <Button>Deny</Button>
        </div>
      </MockForm>
    </>
  );
}

const fixtures = [
  {
    title: "Telegram sign-in and proxy errors",
    pages: [
      {
        filename: "sign-in.html",
        title: "Sign in to your workspace",
        content: (
          <>
            <p>Use your Telegram account to open DeepSeek Harness.</p>
            <MockForm note="Preview only. This button does not contact Telegram.">
              <Button primary>Continue with Telegram</Button>
            </MockForm>
          </>
        ),
      },
      {
        filename: "sign-in-failed.html",
        title: "Sign-in failed",
        content: <p>We couldn’t complete Telegram sign-in. <a href="sign-in.html">Return to sign-in</a> and try again.</p>,
      },
      {
        filename: "access-denied.html",
        title: "Access denied",
        content: <p>This Telegram account isn’t allowed to open a workspace. Contact your workspace administrator if you need access.</p>,
      },
    ],
  },
  {
    title: "Workspace lifecycle",
    pages: [
      {
        filename: "workspace.html",
        title: "Opening workspace",
        caption: "Opening workspace (start, wake or reload)",
        content: <p role="status">Waiting for DeepSeek Harness. The workspace will open when it’s ready.</p>,
      },
      {
        filename: "updating.html",
        title: "Building workspace update",
        content: <p role="status">An update for Example Plugin is building in the background. You can keep working.</p>,
      },
      {
        filename: "update-ready.html",
        title: "Workspace update ready",
        content: (
          <>
            <p>Restart to apply the update for Example Plugin. Restarting interrupts active work.</p>
            <MockForm note="Preview only. These buttons do not change the workspace.">
              <div className="flex flex-wrap gap-2">
                <Button primary>Restart</Button>
                <Button>Later</Button>
              </div>
            </MockForm>
          </>
        ),
      },
      {
        filename: "restarting.html",
        title: "Restarting workspace",
        content: <p role="status">Your browser will reconnect automatically when the workspace is ready.</p>,
      },
      {
        filename: "update-failed.html",
        title: "Plugin build failed",
        content: (
          <>
            <p>Example Plugin couldn’t be built. Your workspace is still running. Check the workspace logs for details.</p>
            <MockForm note="Preview only. This button does not dismiss a workspace notice.">
              <Button>Dismiss</Button>
            </MockForm>
          </>
        ),
      },
    ],
  },
  {
    title: "MCP consent and browser errors",
    pages: [
      { filename: "consent.html", title: "Authorize MCP client", content: <Consent /> },
      {
        filename: "consent-expired.html",
        title: "Authorization request expired",
        content: <p>Return to your MCP client and start the connection again.</p>,
      },
      {
        filename: "not-found.html",
        title: "Page not found",
        content: <p>Check the address and try again.</p>,
      },
      {
        filename: "unavailable.html",
        title: "Workspace unavailable",
        content: <p>We couldn’t reach your workspace. Try again in a moment.</p>,
      },
    ],
  },
];

const index = {
  filename: "index.html",
  title: "Cloud DSH browser preview",
  content: (
    <>
      <p>Static screens with example data. No authentication, workspace actions or access grants run here.</p>
      {fixtures.map(({ title, pages }) => (
        <section key={title} className="space-y-2">
          <h2 className="font-medium">{title}</h2>
          <ul className="space-y-1">
            {pages.map(({ filename, title, caption }) => (
              <li key={filename}><a href={filename}>{caption ?? title}</a></li>
            ))}
          </ul>
        </section>
      ))}
    </>
  ),
};

const pages = [index, ...fixtures.flatMap(group => group.pages)];
export const filenames = pages.map(page => page.filename);

const styleHash = createHash("sha256").update(stylesheet).digest("base64");
const csp = `default-src 'none'; style-src 'sha256-${styleHash}'; form-action 'none'; base-uri 'none'`;

export function renderPage(filename: string) {
  const page = pages.find(page => page.filename === filename);
  if (!page) return;

  return "<!doctype html>\n" + renderToStaticMarkup(
    <html lang="en" className="dark">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta httpEquiv="Content-Security-Policy" content={csp} />
        <title>{page.title}</title>
        <style>{stylesheet}</style>
      </head>
      <body>
        <main className="mx-auto max-w-xl space-y-5 px-6 pt-12 pb-10 sm:pt-20">
          <h1>{page.title}</h1>
          {page.content}
          {page !== index && <p className="text-xs"><a href="index.html">All preview screens</a></p>}
        </main>
      </body>
    </html>,
  );
}
