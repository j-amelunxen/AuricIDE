# Dynamic Providers

This directory is how you configure external command-line agent tools (Claude Code,
Gemini CLI, Codex, OpenCode, Aider, …) without recompiling AuricIDE.

> **You have to bring your own.** Only one provider, `crush`, is compiled into the
> binary. Every other provider is a JSON file you write here, and these files are
> **not tracked in git** (`.gitignore`) — they describe CLIs installed on your
> machine, not repository content. So a fresh clone, and a downloaded build, start
> with Crush only. Copy the example below to add the agent you actually use.

## Where the files are read from

At startup AuricIDE scans **five** directories, in this order, and a later one wins
over an earlier one for the same provider `id`:

1. `dynamic-providers/` (relative to the working directory)
2. `../dynamic-providers/`
3. `<app data dir>/dynamic-providers/`
4. `<bundle resource dir>/dynamic-providers/`
5. `<executable dir>/dynamic-providers/`

Running from the repo (`pnpm tauri:dev`) picks up #1/#2 — this folder. The installed
`/Applications` build does not; for that, use **Settings → Agent → Import provider**,
which validates the JSON, registers it immediately (no restart) and saves it to
`<app data dir>/dynamic-providers/`.

`crush` is a reserved `id`. Both the import path and the startup scan refuse a
config that claims it, so the built-in fallback cannot be replaced by a file.

## How to add a Custom Provider

1. Create a new `.json` file in this directory, e.g., `my-custom-agent.json`.
2. Provide the configuration schema. AuricIDE maps the AI model, permission mode (like autonomous or interactive), and task string into a CLI command.
3. Save the file. The provider appears on the next application startup — or
   immediately, if you use Settings → Agent → Import provider instead.

## When a file is rejected

Every field below is **required** unless marked optional, and the config is parsed
strictly: one missing field fails the **whole file**, so the provider simply never
appears in the picker. There is no toast for this — the reason is printed to stderr
as `Failed to parse provider config <path>: <error>`. If a provider you wrote is
missing, run from a terminal and read that line.

### Configuration Schema Example

Here is an example structure of a provider definition:

```json
{
  "id": "my-agent-id",
  "name": "My Agent CLI",
  "executable": "agent-cli",
  "arguments": [
    {
      "type": "model",
      "flag": "--use-model",
      "ignoreIfAuto": true
    },
    {
      "type": "headless",
      "flag": "--non-interactive",
      "interactiveFlag": "-i"
    },
    {
      "type": "task",
      "quote": true
    },
    {
      "type": "permission",
      "map": {
        "bypassPermissions": "--yolo",
        "acceptEdits": "--auto-accept",
        "plan": "--dry-run",
        "default": "--interactive"
      },
      "fallback": "--interactive"
    }
  ],
  "projectBinding": {
    "arguments": ["--project", "{projectRoot}", "--database={databasePath}"],
    "environment": {
      "MY_AGENT_PROJECT": "{projectRoot}",
      "MY_AGENT_DATABASE": "{databasePath}"
    }
  },
  "info": {
    "models": [
      { "value": "auto", "label": "Auto Model" },
      { "value": "model-small", "label": "Model Small", "rank": 1 },
      { "value": "model-XYZ", "label": "Model XYZ", "rank": 3 }
    ],
    "permissionModes": [
      {
        "value": "bypassPermissions",
        "label": "Autonomous",
        "description": "Skip all permission prompts",
        "unattended": true
      },
      {
        "value": "default",
        "label": "Interactive",
        "description": "Ask for every permission"
      }
    ],
    "defaultModel": "auto",
    "defaultPermissionMode": "default"
  },
  "versionCheck": {
    "command": "agent-cli",
    "args": ["--version"]
  },
  "promptTemplate": "agent-cli --use-model model-xyz -i \""
}
```

`rank` on a model is optional: an integer that orders the provider's models by
size, higher is bigger. The supervisor agent reads it to pick the smallest model
that fits a task, and Settings shows it as a size label. Only the order within
one provider matters; the shipped convention is 1 small, 2 medium, 3 large and
4 largest (Claude haiku, sonnet, opus, fable; Codex by family luna, terra, sol,
astra, whatever the version). A model without `rank` (`auto`, an untiered model)
has no known size and is never picked by default. A `rank` that is not an
integer is treated as absent rather than failing the config.

`useFor` and `relativeCost` on a model are optional too, and only the
supervisor reads them (its launch prompt and the `catalog` of its
`list_projects`). `useFor` is one sentence on the work the model is enough
for, e.g. `"The default: driving a browser, reading text, normal coding."`.
`relativeCost` is the model's price against the provider's cheapest model,
which is 1 (`3` means about three times as expensive). Like `rank`, a value of
the wrong type (a `useFor` that is not text or is blank, a `relativeCost` that
is not a positive number) is treated as absent:

```json
{
  "value": "haiku",
  "label": "Claude Haiku",
  "rank": 1,
  "useFor": "Lookups, formatting, yes/no checks.",
  "relativeCost": 1
}
```

From rank 3 on, a supervisor's spawn has to name a `modelReason`
(`docs/design-agent-control.md`, "Supervisor scope"), so ranking a model 3 or
4 also makes it an exception that needs a stated reason.

### Live model discovery (`modelsDiscovery`)

Optional. When set — or when the provider id is one AuricIDE already knows
(`antigravity`, `grok`, `codex`) — the IDE asks the CLI for its current model
list, caches it under `<app_data_dir>/model-catalog/`, and merges it with the
static `info.models` metadata:

- Discovered ids are offered (`available: true`); matching static entries keep
  their `rank` / `useFor` / `relativeCost` and label.
- Static ids the CLI no longer lists stay in the picker with `available: false`
  so Settings can mark them. User policy is never rewritten.
- A spawn that names an unavailable or unknown id is refused with a clear
  message that lists the current models.
- Codex is asked with `codex debug models` (the binary that will run the
  spawn; the output has the shape of `models_cache.json`). The shared
  `~/.codex/models_cache.json` is only the fallback, since other Codex versions
  (desktop app, daemon) overwrite it; a saved catalog counts as stale once that
  file is newer. The CLI only lists what its version and account get; upgrade Codex to
  see newer families.
- A Codex spawn that dies with `model_not_found` / `model_not_in_accessible_catalog`
  records a block (`model_not_accessible`) on that one model, so supervisors stop
  picking it.

```json
"modelsDiscovery": {
  "command": "agy",
  "args": ["models"],
  "format": "tsv-id-label",
  "cacheSeconds": 3600
}
```

Formats: `tsv-id-label` (`id\\tlabel` per line), `grok-bullet` (the
`Available models:` list from `grok models`), `codex-cache` (reads
`~/.codex/models_cache.json`, `visibility: "list"` only; `command` may be
empty). When discovery fails, a fresh cache is reused; with no cache the
static list is used as before.

`unattended` on a permission mode is optional and marks a mode in which the CLI
acts without asking. Agents started by the supervisor never run in such a mode:
the policy cannot be saved with one, and a spawn whose mode (the policy's, or
the provider's `defaultPermissionMode` when the policy names none) is unattended
is refused with `permission_mode_unattended`. Marking is the explicit way; the
check also fails closed on its own: `bypassPermissions`, and any mode whose
mapped arguments contain `--dangerously-…`, `--yolo`, `--auto`,
`--bypass-permissions` or `bypassPermissions`, count as unattended even
unmarked (`supervisor::SKIP_PERMISSION_FLAGS`). A mode that hands approvals to
the CLI's own reviewer (Codex `--approve-for-me`, Claude's `auto`,
Antigravity `--mode auto`) is not unattended: each request is still decided.
Mark a mode when its flag says something else, for example a CLI whose "auto"
is spelled `--trust-all` or `--dangerously-skip-permissions`.

`projectBinding` is optional. It declares provider-specific launch material that
is added only when the caller explicitly binds an agent to a project. Argument
templates are shell-quoted automatically; environment values are passed as raw
values. The available placeholders are `{projectRoot}` (the canonical logical
project, which may differ from the agent's worktree/cwd) and `{databasePath}`
(`<projectRoot>/.auric/project.db`). Auric also exports these fixed variables for
every bound agent: `AURIC_PROJECT_ROOT` and `AURIC_MCP_DB_PATH`.

A provider without `projectBinding` is refused when an agent is bound to a
project, because its tools could otherwise reach another project's database.
If the CLI has no per-launch way to receive an MCP config at all, set
`"allowUnboundMcp": true` to start it anyway. It then uses whatever MCP servers
the CLI discovers on its own, and the reserved `AURIC_*` variables above are
still exported. Declared `projectBinding` material always wins over this flag.

`projectBinding.format` says how the binding reaches the CLI: `"template"` (the
default) renders `arguments` and `environment` as above; `"codex-toml"` ignores
them and passes the Auric server, the approved connectors and the project's
`.mcp.json` servers as Codex `-c mcp_servers.…` overrides (streamable HTTP only,
so SSE servers are skipped). A config with the id `codex` and no `format` gets
`"codex-toml"`, as before the field existed; any other id needs to say so.
Only a template that passes `{mcpConfigPath}` in `arguments` (or as
`CRUSH_GLOBAL_CONFIG`) reads the per-agent MCP config and so receives
connectors and the project's extra servers; an environment-only bridge serves
Auric PM alone.

A CLI that reads MCP servers only from one global config (the Antigravity CLI
has no `--mcp-config` flag) binds through the environment instead:

```json
"projectBinding": { "environment": { "AURIC_MCP_CONFIG": "{mcpConfigPath}" } }
```

and its global config gets one fixed entry that points at the packaged bridge,
e.g. `agy mcp add auric-pm -- node /Applications/AuricIDE.app/Contents/Resources/auric-mcp/bridge.mjs`.
The bridge serves the `auric-pm` server of the file `AURIC_MCP_CONFIG` names —
the same per-project config other CLIs receive as a flag — and, started without
it, answers with no tools at once. It must never hang: the Antigravity CLI
blocks its whole turn on an MCP server that does not finish its handshake.

`writeSandbox` (optional, macOS) starts the agent under AuricIDE's write
sandbox: writes are allowed in its working directory, the bound project, a
worktree's shared `.git`, the temp dirs, the common package-manager caches and
the paths listed here, and nowhere else. Reads and network stay open. Modes in
`exemptPermissionModes` run unconfined; on other platforms a confined provider
is refused rather than started without it. Use it for a CLI whose own sandbox
is missing or unusable (the Antigravity CLI's `--sandbox` denies shell writes
in the workspace too):

```json
"writeSandbox": {
  "writable": ["~/.gemini"],
  "exemptPermissionModes": ["bypassPermissions", "yolo"]
}
```

`node scripts/probe-agy-headless.mjs` measures how the installed Antigravity CLI
behaves headless (timeouts, sandbox, MCP env, stdin); run it after an update.

An agent launched without a project receives neither the descriptor nor the
fixed variables. This makes provider configs reusable for general agents while
keeping an MCP-capable launch immutably tied to the project selected at spawn.

### Usage capture (`usage`)

`usage` (optional) tells AuricIDE how to read what a run of this provider
consumed, so tokens and USD can be booked on the ticket or goal it ran for
(`docs/design-agent-usage.md`). Without it the run still gets a row, with its
duration and outcome, but no tokens and no cost. The readers are compiled in;
the config only picks one. The block is parsed strictly: an unknown key or
format fails the file instead of quietly turning capture off.

```json
"usage": {
  "result": { "format": "claude-json", "headlessArgs": ["--output-format", "json"] },
  "transcript": { "format": "claude-jsonl", "sessionIdFlag": "--session-id" }
}
```

```json
"usage": {
  "transcript": { "format": "codex-rollout", "sessionIdFrom": "output" }
}
```

- `result.format` (`"claude-json"`): the CLI prints its own accounting when a
  headless run ends. Those figures are booked as the cost (`costSource: cli`).
  `headlessArgs` are appended to headless launches only. The console stays
  prose: the final JSON line is held back and shown as the answer plus one
  summary line.
- `transcript.format` (`"claude-jsonl"` or `"codex-rollout"`): the session file
  the CLI writes. It is the only source for an interactive run and the
  benchmark for a headless one; its tokens are the API's own, only the USD is
  ours (`costSource: estimated`).
- `transcript.sessionIdFlag`: AuricIDE passes `<flag> <fresh UUID v4>` on every
  spawn, so the transcript is found by an id it chose.
- `transcript.sessionIdFrom: "output"`: read the id from the CLI's output
  (`session id: <uuid>`). Without one (an interactive Codex session) the
  rollout is matched by working directory and start time and recorded as a
  guess (`match: heuristic`).

Codex is priced from `src-tauri/src/agent_usage/codex-pricing.json`, compiled
in, in the same schema as `usage-plugins/*.json`.

### Argument Types

`arguments` is an ordered list; each entry is tagged by `type` and becomes part of
the command line in that order.

| `type`       | Field             | Required | Meaning                                                                                         |
| ------------ | ----------------- | -------- | ----------------------------------------------------------------------------------------------- |
| `literal`    | `value`           | yes      | A fixed token — a sub-command or a flag that never varies (e.g. `run`)                          |
| `model`      | `flag`            | yes      | Flag carrying the model selected in the UI                                                      |
|              | `ignoreIfAuto`    | yes      | `true` = omit the flag entirely when the model is `auto`                                        |
| `task`       | `quote`           | no       | The task is always passed as one quoted argument; `quote` is still accepted but changes nothing |
| `headless`   | `flag`            | yes      | Flag used when the agent runs unattended                                                        |
|              | `interactiveFlag` | optional | Flag used instead when a terminal is attached                                                   |
| `permission` | `map`             | yes      | Permission mode → CLI flag                                                                      |
|              | `fallback`        | optional | Flag for modes missing from `map`. Without it, unmapped modes add nothing                       |

**`ignoreIfAuto` is required, not opt-in.** Writing `{ "type": "model" }`
fails the file with `missing field 'ignoreIfAuto'`.

### Permission modes

`map` is keyed by AuricIDE's permission modes. There are **six**:

`bypassPermissions` · `acceptEdits` · `plan` · `auto` · `default` · `yolo`

A mode absent from `map` falls through to `fallback`; with no `fallback`, no flag is
emitted at all — so an agent launched in, say, `yolo` against a map that only knows
four modes runs with no permission flag. Map every mode your CLI can express, or set
a `fallback`.

### Default Permission Mode

`info.defaultPermissionMode` is the single source of truth for the provider's
permission level whenever no explicit mode is chosen:

- The "Start agent" and "Import Project Spec" dialogs preselect it.
- Automated spawn paths (goal launches, the conductor, diagram generation)
  pass no mode at all — the backend resolves it from this field.

Pick a value that can run unattended (e.g. Claude Code's classifier-guarded
`auto`, or Antigravity `--mode auto`); a prompting mode like `default` will
stall agents that nobody is watching. Skip-all flags
(`--dangerously-skip-permissions`) stay unattended: a supervisor's child
cannot use them.

### Unattended runs: what a headless flag has to carry

A headless agent cannot answer anything, so a check that would ask has to be
settled in the launch itself. Codex is the worked example — `codex exec` has no
approval prompt at all (`approval: never`), it refuses instead:

```json
{
  "type": "headless",
  "flag": "-c sandbox_workspace_write.network_access=true exec --skip-git-repo-check"
}
```

- `--skip-git-repo-check`: without it `codex exec` exits at once in a folder
  that is neither a git repository nor listed as trusted in `~/.codex/config.toml`.
- `sandbox_workspace_write.network_access=true`: `workspace-write` (the
  conductor's default via `acceptEdits`) otherwise has no network, so installs
  and fetches fail. Writes stay confined to the workspace either way.

Both sit on the headless flag, so an interactive Codex session keeps its own
trust check and network default.

**Never put a `-c` after `exec`.** Codex discards every `-c` given before the
subcommand as soon as one follows it, and the auric-pm binding is exactly such
a set of root-level overrides: the server is gone for that run ("unknown MCP
server 'auric-pm'"), without the launch failing. Overrides go in front of
`exec`, as above; after it, only real flags. For the `auto` mode that means
`"auto": "--approve-for-me"` (workspace-write, approvals routed through auto
review), not `-c approval_policy=… -c approvals_reviewer=…`.
`test_local_codex_config_keeps_every_override_in_front_of_exec` checks the
local `codex.json` for it. The auric-pm tools need no entry here: the
Codex project binding (`codex_project_binding_injection`) pre-approves the
bound server with `default_tools_approval_mode="approve"`, because conductor
agents report back through its write tools and a refused call would end the
run without a word.
