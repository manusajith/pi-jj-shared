# pi-jj-shared

Shared config, path, and doctor utilities for the `pi-jj-suite` family of packages.

## What this package does today

- initializes the shared `jj-suite` storage root under `~/.pi/agent/jj-suite`
- resolves global and nearest project config
- provides a doctor tool for checking local prerequisites
- exposes simple commands for path inspection and environment verification

This package is intended to become the shared substrate for:
- `pi-jj-workspaces`
- `pi-jj-agents`
- `pi-jj-review`
- `pi-jj-dashboard`

## Install

From this repo directory:

```bash
pi install .
```

After publishing:

```bash
pi install npm:pi-jj-shared
```

## Commands

### `/jj-suite-paths`
Show the current shared storage paths and insert them into the editor.

### `/jj-suite-doctor`
Ask the main agent to run the `jj_suite_doctor` tool and summarize any missing prerequisites.

## Tool

### `jj_suite_doctor`
Checks:
- `pi` availability
- `jj` availability
- shared storage directories
- shared event log file
- nearest project config discovery

## Config

### Global config

Path:

```text
~/.pi/agent/jj-suite/config.json
```

Example:

```json
{
  "defaultBase": "main",
  "dashboardEnabled": true,
  "workspaceRoot": "~/workspaces"
}
```

### Project config

Path:

```text
.pi/jj-suite.json
```

Nearest project config is discovered by walking upward from the current working directory.

## Development

```bash
npm run check
npm run pack:dry-run
```

## Notes

- This package intentionally focuses on shared infrastructure, not workspace or review UX.
- The long-term source of truth for suite state should live in the shared `jj-suite` store, not in per-package ad hoc files.
