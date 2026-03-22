# pi-jj-shared

Shared registry, storage, config, and doctor utilities for the `pi-jj-suite` family of packages.

## What this package does today

- creates and initializes the shared `jj-suite` storage root under `~/.pi/agent/jj-suite`
- maintains an append-only event log and materialized snapshots
- exposes shared record types for repos, workspaces, work items, runs, review summaries, and activity
- provides mutation and query APIs through the shared library export
- provides doctor, summary, path inspection, and rebuild commands/tools

This package is the canonical substrate for:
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
Ask the main agent to run the `jj_suite_doctor` tool and summarize missing prerequisites or setup issues.

### `/jj-suite-summary`
Ask the main agent to inspect the current shared registry and summarize attention-worthy items.

### `/jj-suite-repo-add [name]`
Register the current `jj` repo in the shared registry.

### `/jj-suite-repos`
List registered repos from the shared registry.

### `/jj-suite-rebuild`
Rebuild all snapshots from the append-only event log.

## Tools

### `jj_suite_doctor`
Checks:
- `pi` availability
- `jj` availability
- shared storage directories
- metadata/event log presence
- nearest project config discovery
- current registry counts

### `jj_suite_registry_summary`
Summarizes:
- registry counts
- attention items
- recent activity

## Shared storage layout

```text
~/.pi/agent/jj-suite/
  config.json
  state/
    metadata.json
    event-log.jsonl
    snapshots/
      repos.json
      work-items.json
      workspaces.json
      agent-runs.json
      review-links.json
      activity.json
      indices.json
  runtime/
    pids/
    heartbeats/
    sessions/
  locks/
  logs/
```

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
  "workspaceRoot": "~/workspaces",
  "preferSideBySide": true,
  "minSideBySideWidth": 140
}
```

### Project config

Path:

```text
.pi/jj-suite.json
```

Nearest project config is discovered by walking upward from the current working directory.

## Library export

This package exports a shared library surface from:

```text
pi-jj-shared
```

Intended consumers can use it for:
- storage path resolution
- registry initialization
- event-log rebuilds
- shared record types
- mutations and queries

## Development

```bash
npm run check
npm run pack:dry-run
```

## Notes

- This package owns canonical suite state; other suite packages should not invent competing registries.
- The event log is the durable source of truth; snapshots are rebuildable caches.
- This package intentionally avoids owning workspace UX, review UX, or managed-run UX directly.
