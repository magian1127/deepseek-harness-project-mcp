# deepseek-harness-project-mcp

[中文](README.md) · [English](README.en.md)

**Let a project's root `.mcp.json` decide which MCP servers its sessions enable — and make every
unapproved server never connect and never spawn a process.**

DSH configures MCP at profile (process) scope: a server declared in a profile patch connects and
spawns its child process at DSH startup, long before any session exists. This plugin moves the
project-specific part into the repository itself — the config travels with the project, and you
approve it per project.

## Features

| Capability | Description |
| --- | --- |
| Project-level config | A `.mcp.json` at the project root (Claude Code convention) declares the MCP servers specific to that project |
| No approval, no connection | Unapproved servers spawn no process and open no connection; cloning an unknown repository and opening it executes nothing from it |
| Config-hash binding | Approval is bound to **each server's current configuration**, so a `git pull` only forces re-approval for the servers it changed |
| A repository cannot approve itself | Approval records live only in `${DSH_HOME:-~/.dsh}`; the project has no writable approval channel |
| Approve from the UI | A composer button plus a popup: pressing [Start] approves and hands the mount to a background task (asynchronous), with no restart |
| Two transports | `stdio` and `streamable-http` (`http` is an alias) |
| On-demand HTTP server startup | An HTTP entry can declare `serve`: how to start the server when it is not running. If the health check fails, the plugin starts it and waits for readiness before connecting (the wait runs in the background and never blocks opening a session) |
| Variable expansion | `command` / `args` / `env` / `url` / `headers` / `serve.*` support `${VAR}` and `${VAR:-default}` |
| Global name-collision guard | A project server sharing a name with a global profile MCP row is not mounted twice |
| No double mount for subagents | A subagent session (`origin === 'subagent'`) shares its parent's workspace, so no extra connection or child process is created; a forked session is an independent conversation and is mounted normally |
| Tool Debug tab | A conversation view that browses the host's global tool surface, calls a tool by form or raw JSON, shows results and history, lists the skills visible to the current session, and lists prompt sections read-only. It is unrelated to project-level MCP; it simply rides this plugin's host half |
| Non-intrusive | With no `.mcp.json` the plugin stays completely silent, and it **never writes into the system prompt**; needing action only shows as a state label on the button |

## Requirements

- **DeepSeek Harness `>=0.4.0-alpha.1 <0.5.0-0`** (the `engines.dsh` field in `package.json`, enforced by the host on install, on bundle load at profile startup and on patch-row admission; older runtimes refuse to install or load this plugin)
- Every adaptation to a newer DSH raises that lower bound, so an older DSH can never install or load the newer plugin; if the plugin "disappears" after an upgrade, check the host startup output for `skipping profile bundle`
- Verified baseline: DSH 0.4.0-alpha.1 (`@deepseek-ai/dsh-mcp-client` and `@deepseek-ai/dsh-atomic-write` are both `0.4.0-alpha.1`)
- Node.js `^22.19.0 || >=24.0.0`
- A host half plus a minimal client half (the composer button with its popup, and the Tool Debug tab); no web settings form, and no model tools of its own

## Install

```powershell
dsh plugin --profile web add "link:<path-to-this-repo>"
```

Replace `<path-to-this-repo>` with this plugin's source directory. Build once first:

```powershell
npm install
npm run build
```

`--profile web` is the profile used by the Web GUI; substitute the profile you actually run (the
desktop app uses `desktop`). With a `link:` install, re-run `npm run build` after source changes.

Afterwards the profile's bundle list should contain `deepseek-harness-project-mcp` and the Loader
should show a `dsh-project-mcp` row:

```powershell
dsh plugin --profile web list
```

The Host half has no settings form; the Client half is only the composer button and its popup.
Getting a new build into a long-running process needs **no restart**: remove and reinstall the
bundle from the Plugins page (measured). The Client half hot-reloads on its own, without a page
refresh. Only the very **first** supply of the Client half needs one DSH restart, because the
host's module table caches "not a client package" per process.

## `.mcp.json` format

Place it at the **project root** (the first ancestor of the session workspace containing `.git`;
if no `.git` is found all the way up, the workspace directory itself):

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" }
    },
    "docs": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${DOCS_TOKEN:-}" }
    }
  }
}
```

| Field | Meaning |
| --- | --- |
| Key (`github` / `docs`) | Server name. Legal characters are `[A-Za-z0-9_-]`, length 1–32; anything else is normalized and renamed |
| `command` + `args` + `env` | stdio server. `env` holds extra environment variables; `cwd` is the session workspace |
| `type: "http"` or `"streamable-http"` + `url` + `headers` | HTTP server |
| `serve` (optional on HTTP entries) | How to start the server when it is not running — see below |
| `type: "sse"` / `"ws"` / `"sdk"` | **Unsupported** — skipped with a reason (DSH's transport factory only has stdio and streamable-http branches) |
| `url` without `type` | **Skipped** — the transport cannot be determined |

A server's tools appear as `mcp__<serverName>__<toolName>`; for a renamed server the tool names use
the normalized name. Full semantics, skip reasons, and boundaries live in the
[behavior contract](docs/behavior.md).

**Omitting the top-level `mcpServers` wrapper is tolerated, but write the wrapper as shown above**:
without it, the plugin treats every top-level object whose value contains `command`, `url`, or
`type` as a server and logs one line reminding you to add the wrapper; when nothing looks like a
server, the file still counts as declaring no servers. The wrapper form is the safer one — the
top-level key space is reserved for future metadata (`$schema`, `version`, …).

### On-demand HTTP server startup (`serve`)

In HTTP mode DSH **spawns no child process** — it only sends requests to `url`, so the server must
already be running. If it is not, DSH cannot connect and the tools are unavailable. `serve` lets
the plugin **start the server** in that case and wait for readiness before connecting:

```json
{
  "mcpServers": {
    "mudblazor": {
      "type": "http",
      "url": "http://127.0.0.1:19701/mcp",
      "serve": {
        "command": "dotnet",
        "args": ["<path-to-MudBlazor.Mcp.dll>", "--version", "9.10.0"],
        "env": { "ASPNETCORE_URLS": "http://127.0.0.1:19701" },
        "health": "http://127.0.0.1:19701/health/ready",
        "readyTimeoutMs": 120000
      }
    }
  }
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `command` | ✅ | Executable (or absolute path). Same semantics as the stdio `command`, and **not** interpreted by a shell |
| `args` | ❌ | Argument array, default `[]` |
| `env` | ❌ | **Extra** environment variables (layered on top of the host environment) |
| `health` | ❌ | Readiness URL (only `http://` / `https://`). When omitted, the `url`'s origin + `/health/ready` |
| `readyTimeoutMs` | ❌ | Readiness deadline in milliseconds, default `120000` |

Behavior:

- **A running server is never touched**: one health check (2 s timeout) runs first; on success the
  entry is handed straight to DSH with no extra action.
- **The server is started only when that check fails**, then `health` is polled every 250 ms and the
  entry is handed over once ready.
- **Your first message never waits for readiness** (since 2026-10-29): the session is created
  immediately and `serve`'s readiness wait runs inside a **background mount task**. The entry shows
  as `starting` in the popup and is mounted once ready — the cost is that its tools may appear one
  turn later instead of stalling the whole conversation. The wait affects **only that entry**; other
  servers in the same session are mounted immediately.
- **A timeout still connects**: one log line is written and DSH retries on its own (tools register
  but stay unavailable for a while).
- **A started server outlives DSH**: it inherits no pipes and the reference is dropped immediately.
  On POSIX it also gets its own process group. On Windows it depends on the command: PowerShell gets
  no `detached` (there `detached` means `DETACHED_PROCESS`, and PowerShell then exits without running
  a single line), while everything else keeps it — otherwise the server stays attached to the host
  console and dies together with DSH. The plugin never kills, monitors, or restarts it — several
  DSH instances (or a DSH restart) share one server, and the server decides when to exit. To stop
  it, end the process yourself.
- **Two sessions mounting the same `url` start it only once** (deduplicated by `url`).
- **A malformed `serve` does not break anything**: only `serve` is dropped, one log line is written,
  and the server is mounted as usual.

Full semantics: [behavior contract §3.2](docs/behavior.md#32-servehttp-条目的按需拉起可选).
Diagnosing "the server was not started" and "why is it taking so long":
[troubleshooting](docs/troubleshooting.md).

## Trust and approval

1. Open a session in a project that has a `.mcp.json`. A plug icon appears in the composer tool row,
   with a state label that follows the status（"Detecting" / "N pending" / "MCP ready"）. With no `.mcp.json` the button is not rendered at all.
2. Click it to open the popup, read each server's state and reason, and press **[Start]**:

| Action | Behavior |
| --- | --- |
| [Start] | Approves **that server's current configuration** and hands it to a background mount immediately |
| [Retry] | Mounts a failed server again (without rewriting the approval when the config is unchanged) |
| [Revoke] | Deletes that server's approval record and unmounts it from the current session |

[Start] is an **asynchronous action**: once the approval write completes the request returns
`accepted` and the mount continues in the background. The popup row goes from `starting` to
`mounted` (or `failed`) without reopening the session.

Approving needs no session restart. Changing a server's configuration invalidates **its** hash and
forces re-approval — that is exactly the protection when a `git pull` brings in a new server, and
servers you did not touch keep their approval.

**Approval is persistent, not per-session.** The record lives in
`${DSH_HOME:-~/.dsh}/project-mcp-trust.json`, so once a project is approved every later session mounts
directly without asking. Only two situations require approving again:

- the project's **first** use;
- a server's configuration changed (for example a `git pull` rewrote it).

Diagnostics (why each server was skipped, which name was normalized, "this file has no usable
server") live in the popup. **The plugin never writes anything into the system prompt** — anything
that needs your attention shows up on the button.

On profiles without a Web UI (headless / SDK) there is no console and therefore **no way to approve**;
only Host logs remain there.

## Tool Debug tab

The conversation view row (next to "Chat" and "Trajectory") gains a **Tool Debug** page. It browses
the host's **global** tool surface — built-in tools, tools registered by other plugins, and the
`mcp__<name>__*` tools this plugin mounts. It has no semantic relation to project-level MCP; it
rides this plugin only because that is where a long-lived host half already exists.

| Column | Purpose |
| --- | --- |
| Left | Search plus a grouped tool tree (one group per MCP server, `Built-in`, `Other tools`) |
| Middle | Parameter form for the selected tool (or raw JSON mode), [Run] / [Cancel] |
| Right | Result of the latest call (images render), history of the last 50 calls on this machine, the skills visible to the current session (bodies load on expand), and a read-only list of the current `systemPrompt` sections |

Behavior notes:

- The form is generated from the **top level** of the tool's JSON Schema (scalars, booleans, enums);
  objects and arrays fall back to a JSON field. Leaving a required field empty reports an error in
  place and sends nothing. The form does **not** validate against the schema — the tool does that.
- Results prefer the tool's **raw content blocks**, so images are visible instead of being reduced
  to placeholder text.
- When the tool name or its arguments contain `unsafe`, a confirmation dialog **always** appears
  ("skip confirms this session" does not apply to it).
- The **Skills** sub-page reads the host `skills` service and lists skills visible to the **current
  session's scope**, so skills an agent preset declares through `customSkillDirs` show up too. It is
  read-only and never sends a skill file's local path to the browser.
- The debug console **never** writes into the system prompt and registers **no** model tools, so the
  model cannot see it.
- Deployments without a `tools` service do not mount it; profiles without `webServer` (headless /
  SDK) have no such tab either.

> This is a manual debugging entry point that executes tools from the global host view (no session
> scope), so session-level tool restrictions do **not** apply to it. Only a same-origin page can
> trigger it (loopback peer + `Host` allowlist + `sec-fetch-site` / `Origin`).

## Data boundaries

| Data | Location | Contents |
| --- | --- | --- |
| Trust record | `${DSH_HOME:-~/.dsh}/project-mcp-trust.json` (mode `0600`) | Version, project root paths, and per-server approval timestamps plus configuration hashes (`sha256:<hex>`) |

- The trust file contains **no** `.mcp.json` contents and **no** expanded environment values.
- `.mcp.json` is read-only: this plugin never writes or manages it.
- Expanded variable values are used in memory to launch servers only; they never reach logs, error
  messages, session records, or disk.
- When a variable is undefined with no default, that server is skipped and the diagnostic names the
  **variable**, never its value.
- The plugin collects no telemetry and keeps no persistent data beyond the trust file.
- **Network requests**: the plugin issues exactly one kind of request of its own — a readiness probe
  against `serve`'s `health` (or the `/health/ready` derived from `url`), and only over
  `http://` / `https://`. Every other connection is made by DSH's own MCP client (to the `url` you
  approved).
- **Process startup**: the plugin starts a process only when `serve` is declared and the health
  check failed, and only ever starts `serve.command` — with no shell interpretation, so `&&`,
  pipes, redirection, and globs do not apply. Without approval it neither spawns nor connects.
- **Tool Debug data**: the call history lives only in your browser's `localStorage` (key
  `dsh-project-mcp-tool-debug-history`, at most 50 entries). It is never reported anywhere and never
  written to the host; tool results travel only in that HTTP response to the current page, and the
  host keeps no call log.
- **Admission to the console routes**: the MCP console's `/project-mcp/status` / `start` / `revoke`
  and the Tool Debug tab's `/project-mcp/debug/*` use the **same** same-origin fence — the peer must
  be a loopback address, `Host` must be a local authority, `sec-fetch-site` may only be
  `same-origin` / `none`, and an `Origin` (when present) must match `Host`. **Desktop and Web behave
  identically**, and neither depends on injecting anything into the page.
  > These routes do **not** use a nonce: nonces depend on `tapIndex` injecting a meta tag into the
  > page. That made the debug console return 403 for every request on 2026-10-24 (its tool surface
  > was always empty), and it made the console button disappear entirely on the 2026-10-28 desktop
  > build (the desktop page is served straight from the packaged bundle by the Electron shell, never
  > through the host renderer, so `tapIndex` never runs there). The fence already blocks cross-site
  > requests and DNS rebinding; a nonce would not keep anyone extra out.
  > The debug console can execute any registered tool, so it is meant for the loopback GUI only.

## Known behavior changes (2026-10-29)

| Change | Before | Now |
| --- | --- | --- |
| Opening a session no longer waits for an HTTP server | An entry with `serve` could block **session creation** for up to `readyTimeoutMs` (120 s default) while its server started; opening several subagents stalled the whole conversation | The session is created immediately; `serve`'s readiness wait runs in the background, the entry shows `starting`, and it is mounted once ready |
| [Start] is an asynchronous action | Clicking waited for the mount to finish (up to two minutes for an HTTP entry), holding one browser connection per click | The request returns `accepted` right after the approval write; the mount continues in the background and the poll reports `starting` → `mounted` / `failed` |
| Console polling is bounded | One request every 1.5 s, with no single-flight, no timeout, no backoff, and polling in background tabs | Single-flight + per-request timeout + exponential backoff (capped) + paused while the page is hidden; the server side caches its view for a short TTL |

All three are the same problem: the old implementation put "wait for an external service" on the
**session-creation** and **HTTP-response** paths that everyone shares. Moving it to the background
leaves only one cost — that entry's tools show up a little later.

## Known limitations

| Limitation | Detail |
| --- | --- |
| Per-session connections | A project server under N sessions means N connections and child processes (a global profile row has one). A stdio server gets `--project-mcp-session <session id>` appended after the `args` from `.mcp.json`, so you can tell which session owns a process — the rest of the command line is byte-identical across sessions for the same `.mcp.json`. The marker carries the session id only, never any configuration content, and servers ignore unknown arguments, so it does not affect runtime |
| First message may miss the tools | Mounting does not wait for the MCP connection; instant sessions cost the first message's tool visibility, which returns on the next turn. An HTTP entry with `serve` may take one more turn (its background mount is still waiting for readiness) and shows as `starting` in the popup |
| Unsupported transports | `sse` / `ws` / `sdk` are always skipped; SSE is deprecated in the MCP spec and mainstream servers offer `streamable-http` |
| Disabled global rows still claim the name | The collision check looks only at a row's module name and `serverName`, not at `disabled: true`; a disabled row therefore makes a same-named project server skip as "already provided globally" while the global side never connects |
| Global rows are out of scope | MCP rows in profile patches still connect at DSH startup; this plugin detects them (the name list feeds the collision check only) but **does not warn**, and cannot prevent them. Editing the profile patch is the only remedy and lies outside this plugin's scope, so it does not interrupt startup over something you cannot act on |
| Exact module-name match | Global-row detection requires the row's module name to be **exactly** `@deepseek-ai/dsh-mcp-client`; subpath or relative forms are missed |
| `.mcp.json` capped at 1 MiB | Anything larger is **refused unread** (never loaded into memory), with an "oversized" diagnostic. Reading happens on the synchronous session-creation path, and no cap would let an oversized file in an unfamiliar repo stall it; a real `.mcp.json` is far under 100 KiB |
| Profiles without a Web UI | This plugin injects only `loader`, so it still activates on headless / SDK profiles; but with no `webServer` there is no console and therefore **no way to approve** — only Host logs remain |
| Mounting happens only at session creation or on this session's own approval | After another session approves, this session's plan already reads "approved" but the servers are not mounted into it automatically; the console lists them as `not mounted here` and counts them in the button label, and pressing [Start] mounts them |
| `serve` does not manage the server's lifetime | A started server outlives DSH: the plugin never kills, monitors, or restarts it. That is what lets several instances share one server; the cost is that a mistyped `serve` leaves a resident process you must end yourself |
| On Windows, "outlives DSH" also depends on how the server is launched | When `serve.command` is PowerShell the plugin does not use `detached` (with it, PowerShell would not run a single line). Whether the server then outlives DSH depends on how that script creates it: a process created by `Start-Process -WindowStyle Hidden` has no console and survives, while one running in the script's foreground dies with the host console. Any other command keeps `detached` and survives independently |
| `serve` does not check port ownership | If the port is taken by something else, one log line is written; nothing is preempted or retried, and the entry is handed to DSH as usual (it may connect to that other instance) |
| `serve`'s wait is bounded | Default 120 s (configurable, hard-capped at 30 min). After a timeout the entry is still mounted, the tools stay unavailable for a while, and DSH retries on its own. The cap only bounds the **background** wait — it never affects session creation |
| Console state lags at most one poll | State is polled and the server-side view is cached for a short TTL; approving, revoking, and a settled mount invalidate it immediately, so it lags by at most one poll interval |
| The debug console ignores session scope | It lists and executes tools from the global host view (`schemas()` / `execute()` carry no agent scope), so session-level tool deny patches do **not** apply to it. This is deliberate: the console's whole value is seeing the real tool surface, and only someone holding the page can trigger it |
| The debug form does not validate against the schema | It generates controls from the top level of the JSON Schema and does not validate before submitting; the tool decides whether the arguments are valid (the same path a model call takes). For deeply nested schemas, use raw JSON mode |

## Uninstall

```powershell
dsh plugin --profile web remove deepseek-harness-project-mcp
```

Uninstalling reclaims the project-level MCP mounts and every console registration it created in
live sessions (routes, listeners), and never deletes DSH session data. `${DSH_HOME:-~/.dsh}/project-mcp-trust.json` is kept, so
approvals survive a reinstall. To remove it too, delete that file yourself once no other project
still needs the record.

## Documentation

- [Behavior contract](docs/behavior.md): `.mcp.json` field semantics, transport matrix, name normalization, trust model, console (button and popup), failure modes
- [Design](docs/design.md): goals, architectural rationale, trade-offs
- [Development](docs/development.md): source map, dependency policy, build and test
- [Troubleshooting](docs/troubleshooting.md): diagnose by symptom

## License

[MIT](LICENSE)
