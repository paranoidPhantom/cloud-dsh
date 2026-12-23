import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import stylesheet from "./styles.css?inline";

function Button({ children, primary = false, ...props }: {
  children: ReactNode;
  primary?: boolean;
  name?: string;
  value?: string;
}) {
  return (
    <button type="submit" className={`button ${primary ? "button-primary" : "button-outline"}`} {...props}>
      {children}
    </button>
  );
}

function page(title: string, content: ReactNode) {
  return "<!doctype html>\n" + renderToStaticMarkup(
    <html lang="en" className="dark">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <style>{stylesheet}</style>
      </head>
      <body>
        <main className="mx-auto max-w-xl space-y-5 px-6 pt-12 pb-10 sm:pt-20">
          <h1>{title}</h1>
          {content}
        </main>
      </body>
    </html>,
  );
}

// OAuth2 Proxy v7.12.0 renders these files with Go's html/template package.
const signIn = page("Sign in to your workspace", (
  <>
    <p>Use your Telegram account to open DeepSeek Harness.</p>
    <form method="get" action="{{.ProxyPrefix}}/start">
      <input type="hidden" name="rd" value="{{.Redirect}}" />
      <Button primary>Continue with {"{{.ProviderName}}"}</Button>
    </form>
  </>
));

const proxyError = page("{{.StatusCode}} {{.Title}}", (
  <>
    {"{{if .Message}}"}<p>{"{{.Message}}"}</p>{"{{end}}"}
    {"{{if .RequestID}}"}<p className="text-xs">Request ID: {"{{.RequestID}}"}</p>{"{{end}}"}
    {"{{if .Redirect}}"}
    <div className="flex flex-wrap gap-2">
      <form method="get" action="{{.Redirect}}">
        <Button>Go back</Button>
      </form>
      <form method="get" action="{{.ProxyPrefix}}/sign_in">
        <input type="hidden" name="rd" value="{{.Redirect}}" />
        <Button primary>Sign in</Button>
      </form>
    </div>
    {"{{end}}"}
  </>
));

// Preserve the controller's wake polling and original-URL reload behavior.
const wakeScript = `
  async function check() {
    try {
      const response = await fetch('/_cloud-dsh/wake', { cache: 'no-store' });
      if (response.status === 204 || response.redirected) return location.reload();
      if (response.status === 403) {
        document.querySelector('p').textContent = 'Access denied.';
        return;
      }
    } catch {}
    setTimeout(check, 1000);
  }
  check();
`;

const waking = page("Opening workspace", (
  <>
    <p role="status">Waiting for DeepSeek Harness. The workspace will open when it’s ready.</p>
    <noscript><p>JavaScript is required to open the workspace automatically. Reload this page when the workspace is ready.</p></noscript>
    <script dangerouslySetInnerHTML={{ __html: wakeScript }} />
  </>
));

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

const consent = page("Authorize MCP client", (
  <>
    <dl className="space-y-3">
      <div>
        <dt className="font-medium">Signed in with Telegram</dt>
        <dd>Verified administrator UID: <code>{"{{uid}}"}</code></dd>
      </div>
      <div>
        <dt className="font-medium">Client name (self-reported)</dt>
        <dd>{"{{clientName}}"}</dd>
      </div>
      <div>
        <dt className="font-medium">Callback host</dt>
        <dd><code>{"{{callbackHost}}"}</code></dd>
      </div>
    </dl>
    <form method="post" className="space-y-4">
      <input type="hidden" name="csrf" value="{{csrf}}" />
      <fieldset>
        <legend className="mb-3 font-medium">Requested permissions</legend>
        <div className="space-y-3">
          {permissions.map(({ scope, label, description }) => (
            <React.Fragment key={scope}>
              {`{{#${scope}}}`}
              <div className="flex items-start gap-3">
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
              {`{{/${scope}}}`}
            </React.Fragment>
          ))}
        </div>
      </fieldset>
      {"{{#admin:inference}}"}
      <p>
        <strong className="text-foreground">Inference configuration access can expose inference credentials.</strong>{" "}
        A client that can set an upstream destination and reference a credential can send that credential elsewhere.
        Only grant this permission to a client you trust with those credentials.
      </p>
      {"{{/admin:inference}}"}
      <div className="flex flex-wrap gap-2">
        <Button primary name="decision" value="approve">Authorize selected</Button>
        <Button name="decision" value="full">Authorize all requested</Button>
        <Button name="decision" value="deny">Deny</Button>
      </div>
    </form>
  </>
));

const adminError = page("{{title}}", <p>{"{{message}}"}</p>);

export const pages = {
  "auth/sign_in.html": signIn,
  "auth/error.html": proxyError,
  "controller/waking.html": waking,
  "admin/consent.html": consent,
  "admin/error.html": adminError,
};
