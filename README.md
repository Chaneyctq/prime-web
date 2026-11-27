# Prime Web

A local browser workbench for [Prime Agent](https://www.primeintellect.ai/). The visual system and interaction model are adapted directly from the MIT-licensed [agegr/pi-web](https://github.com/agegr/pi-web); see [UPSTREAM.md](./UPSTREAM.md) for attribution.

Prime Web keeps execution in the Prime Agent daemon. The browser talks only to local Next.js API routes, while the server attaches to durable sessions through `DaemonClient` and `DaemonAgentConnection`.

## MVP features

- Browse, attach, resume, rename, branch, and delete Prime Agent sessions.
- Prompt streaming over SSE with durable snapshot recovery after refresh or reconnect.
- Model and thinking-level controls, abort, steer, follow-up, compaction, bash and Python/tool rendering with readable structured edit diffs.
- Project-scoped file browser, safe file previews, Git status/diff, and worktree navigation.
- Prime status shelf for Persistent Goal, Autonomous activity, RLM subagents, heartbeats and schedules.
- Daemon credentials and socket details remain server-side; default binding is loopback-only.

## Requirements

- Node.js 22.19 or newer.
- Prime Agent installed and authenticated. Prime Web uses the `prime-agent` Node package from the same installation.
- A running Prime Agent daemon is preferred; Prime Web can start `prime-agent --mode daemon` when necessary.

## Quick start

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:30142](http://127.0.0.1:30142). Port `30142` intentionally differs from pi-web's `30141` default. The server listens only on `127.0.0.1` unless explicitly configured otherwise.

For a nonstandard Prime Agent installation, set `PRIME_AGENT_BIN` and optionally `PRIME_AGENT_DAEMON_SOCKET`.

## Configuration

For port and hostname, command-line options override the corresponding environment variables. Either `--no-open` or `PRIME_WEB_NO_OPEN=1` disables automatic browser opening.

| Option or environment variable | Purpose | Default |
| --- | --- | --- |
| `--port <port>`, `-p <port>`, or `PORT` | Server port | `30142` |
| `--hostname <host>`, `-H <host>`, or `PRIME_WEB_HOSTNAME` | Bind hostname | `127.0.0.1` |
| `--no-open` or `PRIME_WEB_NO_OPEN=1` | Do not open a browser automatically | Browser opens |
| `PRIME_WEB_ALLOWED_HOSTS` | Additional exact proxy or custom hostnames, comma-separated | Unset |
| `PRIME_WEB_PASSWORD` | Enable HTTP Basic Auth; the username is always `pi` | Authentication disabled |

For example:

```bash
prime-web -p 8080 -H 0.0.0.0 --no-open
```

### Remote Access

Binding to a non-loopback address exposes an agent that can execute high-privilege actions. On a trusted LAN, require a long random password:

```bash
PRIME_WEB_PASSWORD='a-long-random-password' prime-web --hostname 0.0.0.0
```

Basic Auth does not encrypt the password in transit. Do not expose Prime Web over plain HTTP to the internet; use HTTPS through a trusted reverse proxy or a trusted VPN. If a reverse proxy sends an external hostname, add that exact name to `PRIME_WEB_ALLOWED_HOSTS`. This allow-list does not change the address Prime Web binds to.

### HTTP Proxy

Server-side model and API requests honor the standard `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` environment variables.

On macOS or Linux:

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npx @agegr/prime-web@latest
```

On Windows PowerShell:

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7890"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
$env:NO_PROXY = "localhost,127.0.0.1"
npx @agegr/prime-web@latest
```

## Notes

- **Agent data:** sessions and lifecycle remain owned by the Prime Agent daemon and `~/.prime/agent`; Prime Web does not execute agents in the browser or Next.js process.
- **Filesystem boundary:** file APIs are limited to known session/project roots and roots explicitly supplied via `PRIME_WEB_ALLOWED_ROOTS`.
- **Credentials:** provider keys, auth files and daemon socket paths are never returned to browser code.
- **Upstream:** the UI started from pi-web v0.8.8 and retains its MIT license and attribution.

## Development

```bash
npm install
npm run dev
```

The Prime Web development server runs at [http://127.0.0.1:30142](http://127.0.0.1:30142). Run the common checks with:

```bash
npm test
node_modules/.bin/tsc --noEmit
npm run lint
```

Do not run `next build` or `npm run build` during normal development. It writes to `.next/` and can interfere with the Prime Web development server; leave builds for release work.

Contributor guides: [Internationalization](./docs/i18n.md) and [Release process](./docs/release.md).

## Repository Layout

```text
app/             Next.js UI and API routes
components/      React UI components
hooks/           Client state and interaction hooks
lib/             Session, agent, model, file, Git, and security logic
public/          Static assets and PWA files
bin/             npm CLI entrypoint and launch option parsing
docs/            Focused user and contributor guides
```

See [AGENTS.md](./AGENTS.md) for the architecture notes and detailed file map.

## License

[MIT](./LICENSE)
