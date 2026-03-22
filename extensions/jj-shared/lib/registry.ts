import fs from "node:fs/promises";
import path from "node:path";
import { appendJsonLine, readJsonIfExists, readJsonLines, writeJsonAtomic } from "./json.js";
import { getSuitePaths, ensureSuiteDirs, type SuitePaths } from "./paths.js";
import { createId } from "./ids.js";
import {
  SUITE_SCHEMA_VERSION,
  type ActivityKind,
  type ActivityRecord,
  type AgentRunInput,
  type AgentRunRecord,
  type AttentionItem,
  type IndexSnapshot,
  type RegistryMetadata,
  type RegistryState,
  type RepoInput,
  type RepoRecord,
  type ReviewLinkRecord,
  type ReviewSummaryInput,
  type SnapshotFile,
  type SuiteActor,
  type SuiteEvent,
  type WorkItemInput,
  type WorkItemRecord,
  type WorkspaceInput,
  type WorkspaceRecord,
} from "./types.js";

const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_RETRY_MS = 50;

interface EventInput<TPayload = unknown> {
  actor: SuiteActor;
  type: string;
  payload: TPayload;
}

function emptySnapshot<T>(): SnapshotFile<T> {
  return {
    schemaVersion: SUITE_SCHEMA_VERSION,
    builtAt: Date.now(),
    lastSeq: 0,
    records: {},
  };
}

function emptyIndices(): IndexSnapshot {
  return {
    schemaVersion: SUITE_SCHEMA_VERSION,
    builtAt: Date.now(),
    lastSeq: 0,
    repoByPath: {},
    workspaceByPath: {},
    workItemsByRepo: {},
    workItemsByWorkspace: {},
    activeRunByWorkItem: {},
    reviewByWorkItem: {},
  };
}

function emptyState(): RegistryState {
  return {
    repos: {},
    workspaces: {},
    workItems: {},
    agentRuns: {},
    reviewLinks: {},
    activity: {},
    indices: emptyIndices(),
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withLock<T>(paths: SuitePaths, name: string, fn: () => Promise<T>): Promise<T> {
  const lockPath = path.join(paths.locksDir, `${name}.lock`);
  const start = Date.now();

  while (true) {
    try {
      const handle = await fs.open(lockPath, "wx");
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
        return await fn();
      } finally {
        await handle.close();
        await fs.rm(lockPath, { force: true });
      }
    } catch (error: any) {
      if (error?.code !== "EEXIST") throw error;

      try {
        const stats = await fs.stat(lockPath);
        if (Date.now() - stats.mtimeMs > LOCK_STALE_MS) {
          await fs.rm(lockPath, { force: true });
          continue;
        }
      } catch {
        continue;
      }

      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new Error(`Timed out acquiring jj-suite ${name} lock`);
      }

      await sleep(LOCK_RETRY_MS);
    }
  }
}

async function loadMetadata(paths: SuitePaths): Promise<RegistryMetadata> {
  return readJsonIfExists<RegistryMetadata>(paths.metadataPath, {
    schemaVersion: SUITE_SCHEMA_VERSION,
    lastSeq: 0,
  });
}

async function writeMetadata(paths: SuitePaths, metadata: RegistryMetadata): Promise<void> {
  await writeJsonAtomic(paths.metadataPath, metadata);
}

async function loadSnapshot<T>(filePath: string): Promise<SnapshotFile<T>> {
  return readJsonIfExists<SnapshotFile<T>>(filePath, emptySnapshot<T>());
}

function touchSnapshot<T>(snapshot: SnapshotFile<T>, lastSeq: number): SnapshotFile<T> {
  return {
    ...snapshot,
    schemaVersion: SUITE_SCHEMA_VERSION,
    builtAt: Date.now(),
    lastSeq,
  };
}

function computeIndices(state: RegistryState, lastSeq: number): IndexSnapshot {
  const indices = emptyIndices();
  indices.lastSeq = lastSeq;
  indices.builtAt = Date.now();

  for (const repo of Object.values(state.repos)) {
    indices.repoByPath[repo.canonicalPath] = repo.id;
  }

  for (const workspace of Object.values(state.workspaces)) {
    indices.workspaceByPath[workspace.canonicalPath] = workspace.id;
    indices.workItemsByWorkspace[workspace.id] ??= [];
  }

  for (const workItem of Object.values(state.workItems)) {
    indices.workItemsByRepo[workItem.repoId] ??= [];
    indices.workItemsByRepo[workItem.repoId].push(workItem.id);
    indices.workItemsByWorkspace[workItem.workspaceId] ??= [];
    indices.workItemsByWorkspace[workItem.workspaceId].push(workItem.id);
    if (workItem.activeRunId) indices.activeRunByWorkItem[workItem.id] = workItem.activeRunId;
    if (workItem.reviewContextId) indices.reviewByWorkItem[workItem.id] = workItem.reviewContextId;
  }

  for (const review of Object.values(state.reviewLinks)) {
    indices.reviewByWorkItem[review.workItemId] = review.reviewContextId;
  }

  return indices;
}

function createActivity(event: SuiteEvent): ActivityRecord | null {
  const base = {
    id: `act_${event.id}`,
    type: "activity" as const,
    createdAt: event.timestamp,
    updatedAt: event.timestamp,
    version: 1,
  };

  switch (event.type) {
    case "repo.added": {
      const record = (event.payload as any).record as RepoRecord;
      return { ...base, kind: "repo-added", repoId: record.id, message: `Added repo ${record.name}` };
    }
    case "repo.updated": {
      return { ...base, kind: "repo-updated", repoId: (event.payload as any).repoId, message: "Updated repo metadata" };
    }
    case "workspace.registered": {
      const record = (event.payload as any).record as WorkspaceRecord;
      return {
        ...base,
        kind: "workspace-created",
        repoId: record.repoId,
        workspaceId: record.id,
        message: `Registered workspace ${record.name}`,
      };
    }
    case "workspace.updated": {
      return {
        ...base,
        kind: "workspace-updated",
        workspaceId: (event.payload as any).workspaceId,
        message: "Updated workspace metadata",
      };
    }
    case "workspace.health_changed": {
      return {
        ...base,
        kind: "workspace-health-changed",
        workspaceId: (event.payload as any).workspaceId,
        message: `Workspace health changed to ${(event.payload as any).health}`,
      };
    }
    case "workspace.archived": {
      return {
        ...base,
        kind: "workspace-archived",
        workspaceId: (event.payload as any).workspaceId,
        message: "Archived workspace",
      };
    }
    case "work_item.created": {
      const record = (event.payload as any).record as WorkItemRecord;
      return {
        ...base,
        kind: "work-item-created",
        repoId: record.repoId,
        workspaceId: record.workspaceId,
        workItemId: record.id,
        message: `Created work item ${record.title}`,
      };
    }
    case "work_item.status_changed": {
      return {
        ...base,
        kind: "work-item-status-changed",
        workItemId: (event.payload as any).workItemId,
        message: `Work item status -> ${(event.payload as any).status}`,
      };
    }
    case "work_item.archived": {
      return {
        ...base,
        kind: "work-item-archived",
        workItemId: (event.payload as any).workItemId,
        message: "Archived work item",
      };
    }
    case "agent_run.started": {
      const record = (event.payload as any).record as AgentRunRecord;
      return {
        ...base,
        kind: "agent-run-started",
        workItemId: record.workItemId,
        agentRunId: record.id,
        message: `Started ${record.mode} run`,
      };
    }
    case "agent_run.completed": {
      return {
        ...base,
        kind: "agent-run-completed",
        workItemId: (event.payload as any).workItemId,
        agentRunId: (event.payload as any).runId,
        message: "Completed agent run",
      };
    }
    case "agent_run.failed": {
      return {
        ...base,
        kind: "agent-run-failed",
        workItemId: (event.payload as any).workItemId,
        agentRunId: (event.payload as any).runId,
        message: "Agent run failed",
      };
    }
    case "agent_run.cancelled": {
      return {
        ...base,
        kind: "agent-run-cancelled",
        workItemId: (event.payload as any).workItemId,
        agentRunId: (event.payload as any).runId,
        message: "Cancelled agent run",
      };
    }
    case "review.summary_upserted": {
      const record = (event.payload as any).record as ReviewLinkRecord;
      return {
        ...base,
        kind: "review-summary-updated",
        workItemId: record.workItemId,
        reviewContextId: record.reviewContextId,
        workspaceId: record.workspaceId,
        message: `Review summary updated (${record.status})`,
      };
    }
    default:
      return null;
  }
}

function applyEvent(state: RegistryState, event: SuiteEvent): RegistryState {
  const next = {
    repos: { ...state.repos },
    workspaces: { ...state.workspaces },
    workItems: { ...state.workItems },
    agentRuns: { ...state.agentRuns },
    reviewLinks: { ...state.reviewLinks },
    activity: { ...state.activity },
    indices: state.indices,
  } satisfies RegistryState;

  switch (event.type) {
    case "repo.added": {
      const record = (event.payload as any).record as RepoRecord;
      next.repos[record.id] = record;
      break;
    }
    case "repo.updated": {
      const { repoId, patch } = event.payload as any;
      const repo = next.repos[repoId];
      if (repo) {
        next.repos[repoId] = { ...repo, ...patch, updatedAt: event.timestamp, version: repo.version + 1 };
      }
      break;
    }
    case "repo.archived": {
      const { repoId } = event.payload as any;
      const repo = next.repos[repoId];
      if (repo) next.repos[repoId] = { ...repo, archived: true, updatedAt: event.timestamp, version: repo.version + 1 };
      break;
    }
    case "workspace.registered": {
      const record = (event.payload as any).record as WorkspaceRecord;
      next.workspaces[record.id] = record;
      break;
    }
    case "workspace.updated": {
      const { workspaceId, patch } = event.payload as any;
      const workspace = next.workspaces[workspaceId];
      if (workspace) {
        next.workspaces[workspaceId] = { ...workspace, ...patch, updatedAt: event.timestamp, version: workspace.version + 1 };
      }
      break;
    }
    case "workspace.health_changed": {
      const { workspaceId, health, updatedAt } = event.payload as any;
      const workspace = next.workspaces[workspaceId];
      if (workspace) {
        next.workspaces[workspaceId] = { ...workspace, health, updatedAt, version: workspace.version + 1 };
      }
      break;
    }
    case "workspace.linked_to_work_item": {
      const { workspaceId, workItemId } = event.payload as any;
      const workspace = next.workspaces[workspaceId];
      if (workspace) {
        next.workspaces[workspaceId] = {
          ...workspace,
          linkedWorkItemId: workItemId,
          updatedAt: event.timestamp,
          version: workspace.version + 1,
        };
      }
      break;
    }
    case "workspace.archived": {
      const { workspaceId } = event.payload as any;
      const workspace = next.workspaces[workspaceId];
      if (workspace) {
        next.workspaces[workspaceId] = { ...workspace, archived: true, updatedAt: event.timestamp, version: workspace.version + 1 };
      }
      break;
    }
    case "work_item.created": {
      const record = (event.payload as any).record as WorkItemRecord;
      next.workItems[record.id] = record;
      break;
    }
    case "work_item.updated": {
      const { workItemId, patch } = event.payload as any;
      const item = next.workItems[workItemId];
      if (item) {
        next.workItems[workItemId] = { ...item, ...patch, updatedAt: event.timestamp, version: item.version + 1 };
      }
      break;
    }
    case "work_item.status_changed": {
      const { workItemId, status, reviewStatus } = event.payload as any;
      const item = next.workItems[workItemId];
      if (item) {
        next.workItems[workItemId] = {
          ...item,
          status,
          reviewStatus: reviewStatus ?? item.reviewStatus,
          updatedAt: event.timestamp,
          lastActivityAt: event.timestamp,
          version: item.version + 1,
        };
      }
      break;
    }
    case "work_item.session_bound": {
      const { workItemId, sessionRef } = event.payload as any;
      const item = next.workItems[workItemId];
      if (item) {
        next.workItems[workItemId] = { ...item, sessionRef, updatedAt: event.timestamp, version: item.version + 1 };
      }
      break;
    }
    case "work_item.review_bound": {
      const { workItemId, reviewContextId } = event.payload as any;
      const item = next.workItems[workItemId];
      if (item) {
        next.workItems[workItemId] = {
          ...item,
          reviewContextId,
          updatedAt: event.timestamp,
          version: item.version + 1,
        };
      }
      break;
    }
    case "work_item.archived": {
      const { workItemId, reason } = event.payload as any;
      const item = next.workItems[workItemId];
      if (item) {
        next.workItems[workItemId] = {
          ...item,
          status: "archived",
          archivedReason: reason,
          updatedAt: event.timestamp,
          lastActivityAt: event.timestamp,
          version: item.version + 1,
        };
      }
      break;
    }
    case "agent_run.started": {
      const record = (event.payload as any).record as AgentRunRecord;
      next.agentRuns[record.id] = record;
      const item = next.workItems[record.workItemId];
      if (item) {
        next.workItems[item.id] = {
          ...item,
          activeRunId: record.id,
          status: "running",
          updatedAt: event.timestamp,
          lastActivityAt: event.timestamp,
          version: item.version + 1,
        };
      }
      break;
    }
    case "agent_run.heartbeat": {
      const { runId, patch } = event.payload as any;
      const run = next.agentRuns[runId];
      if (run) {
        next.agentRuns[runId] = { ...run, ...patch, updatedAt: event.timestamp, version: run.version + 1 };
      }
      break;
    }
    case "agent_run.summary_updated": {
      const { runId, summary, lastAssistantText } = event.payload as any;
      const run = next.agentRuns[runId];
      if (run) {
        next.agentRuns[runId] = {
          ...run,
          summary: summary ?? run.summary,
          lastAssistantText: lastAssistantText ?? run.lastAssistantText,
          updatedAt: event.timestamp,
          version: run.version + 1,
        };
      }
      break;
    }
    case "agent_run.completed":
    case "agent_run.failed":
    case "agent_run.cancelled":
    case "agent_run.detached": {
      const { runId, workItemId, status, summary, error } = event.payload as any;
      const run = next.agentRuns[runId];
      if (run) {
        next.agentRuns[runId] = {
          ...run,
          status,
          summary: summary ?? run.summary,
          error: error ?? run.error,
          endedAt: event.timestamp,
          updatedAt: event.timestamp,
          version: run.version + 1,
        };
      }
      const item = next.workItems[workItemId];
      if (item) {
        const nextStatus =
          status === "completed"
            ? item.reviewStatus === "approved"
              ? "done"
              : "needs_review"
            : status === "failed"
              ? "blocked"
              : status === "cancelled"
                ? "paused"
                : item.status;
        next.workItems[workItemId] = {
          ...item,
          activeRunId: undefined,
          status: nextStatus,
          updatedAt: event.timestamp,
          lastActivityAt: event.timestamp,
          version: item.version + 1,
        };
      }
      break;
    }
    case "review.summary_upserted": {
      const record = (event.payload as any).record as ReviewLinkRecord;
      next.reviewLinks[record.id] = record;
      const item = next.workItems[record.workItemId];
      if (item) {
        next.workItems[item.id] = {
          ...item,
          reviewContextId: record.reviewContextId,
          reviewStatus: record.status,
          updatedAt: event.timestamp,
          lastActivityAt: event.timestamp,
          version: item.version + 1,
        };
      }
      break;
    }
  }

  const activity = createActivity(event);
  if (activity) {
    next.activity[activity.id] = activity;
  }

  next.indices = computeIndices(next, event.seq);
  return next;
}

async function persistState(paths: SuitePaths, state: RegistryState, lastSeq: number): Promise<void> {
  await Promise.all([
    writeJsonAtomic(paths.snapshotPaths.repos, touchSnapshot<RepoRecord>({ ...emptySnapshot<RepoRecord>(), records: state.repos }, lastSeq)),
    writeJsonAtomic(
      paths.snapshotPaths.workspaces,
      touchSnapshot<WorkspaceRecord>({ ...emptySnapshot<WorkspaceRecord>(), records: state.workspaces }, lastSeq),
    ),
    writeJsonAtomic(
      paths.snapshotPaths.workItems,
      touchSnapshot<WorkItemRecord>({ ...emptySnapshot<WorkItemRecord>(), records: state.workItems }, lastSeq),
    ),
    writeJsonAtomic(
      paths.snapshotPaths.agentRuns,
      touchSnapshot<AgentRunRecord>({ ...emptySnapshot<AgentRunRecord>(), records: state.agentRuns }, lastSeq),
    ),
    writeJsonAtomic(
      paths.snapshotPaths.reviewLinks,
      touchSnapshot<ReviewLinkRecord>({ ...emptySnapshot<ReviewLinkRecord>(), records: state.reviewLinks }, lastSeq),
    ),
    writeJsonAtomic(
      paths.snapshotPaths.activity,
      touchSnapshot<ActivityRecord>({ ...emptySnapshot<ActivityRecord>(), records: state.activity }, lastSeq),
    ),
    writeJsonAtomic(paths.snapshotPaths.indices, state.indices),
    writeMetadata(paths, { schemaVersion: SUITE_SCHEMA_VERSION, lastSeq, lastSnapshotBuildAt: Date.now() }),
  ]);
}

export async function initializeRegistry(cwd: string): Promise<SuitePaths> {
  const paths = getSuitePaths(cwd);
  await ensureSuiteDirs(paths);
  const metadata = await loadMetadata(paths);
  if (metadata.schemaVersion !== SUITE_SCHEMA_VERSION) {
    await writeMetadata(paths, { schemaVersion: SUITE_SCHEMA_VERSION, lastSeq: metadata.lastSeq ?? 0 });
  }

  const snapshotEntries = Object.values(paths.snapshotPaths);
  await Promise.all(
    snapshotEntries.map(async (filePath) => {
      try {
        await fs.access(filePath);
      } catch {
        await writeJsonAtomic(filePath, filePath.endsWith("indices.json") ? emptyIndices() : emptySnapshot<any>());
      }
    }),
  );

  return paths;
}

export async function readAllEvents(cwd: string): Promise<SuiteEvent[]> {
  const paths = await initializeRegistry(cwd);
  return readJsonLines<SuiteEvent>(paths.eventLogPath);
}

export async function loadRegistryState(cwd: string): Promise<{ paths: SuitePaths; state: RegistryState; metadata: RegistryMetadata }> {
  const paths = await initializeRegistry(cwd);
  const [repos, workspaces, workItems, agentRuns, reviewLinks, activity, indices, metadata] = await Promise.all([
    loadSnapshot<RepoRecord>(paths.snapshotPaths.repos),
    loadSnapshot<WorkspaceRecord>(paths.snapshotPaths.workspaces),
    loadSnapshot<WorkItemRecord>(paths.snapshotPaths.workItems),
    loadSnapshot<AgentRunRecord>(paths.snapshotPaths.agentRuns),
    loadSnapshot<ReviewLinkRecord>(paths.snapshotPaths.reviewLinks),
    loadSnapshot<ActivityRecord>(paths.snapshotPaths.activity),
    readJsonIfExists<IndexSnapshot>(paths.snapshotPaths.indices, emptyIndices()),
    loadMetadata(paths),
  ]);

  const state: RegistryState = {
    repos: repos.records,
    workspaces: workspaces.records,
    workItems: workItems.records,
    agentRuns: agentRuns.records,
    reviewLinks: reviewLinks.records,
    activity: activity.records,
    indices,
  };

  return { paths, state, metadata };
}

export async function rebuildSnapshotsFromEventLog(cwd: string): Promise<{ eventCount: number; lastSeq: number }> {
  const paths = await initializeRegistry(cwd);
  const events = await readJsonLines<SuiteEvent>(paths.eventLogPath);
  let state = emptyState();

  for (const event of events.sort((a, b) => a.seq - b.seq)) {
    state = applyEvent(state, event);
  }

  const lastSeq = events[events.length - 1]?.seq ?? 0;
  state.indices = computeIndices(state, lastSeq);
  await persistState(paths, state, lastSeq);
  return { eventCount: events.length, lastSeq };
}

async function appendEventAndMaterialize<TPayload>(cwd: string, input: EventInput<TPayload>): Promise<SuiteEvent<TPayload>> {
  const paths = await initializeRegistry(cwd);
  return withLock(paths, "registry", async () => {
    const metadata = await loadMetadata(paths);
    const event: SuiteEvent<TPayload> = {
      seq: (metadata.lastSeq ?? 0) + 1,
      id: createId("evt"),
      timestamp: Date.now(),
      actor: input.actor,
      type: input.type,
      payload: input.payload,
    };

    await appendJsonLine(paths.eventLogPath, event);
    const { state } = await loadRegistryState(cwd);
    const nextState = applyEvent(state, event);
    await persistState(paths, nextState, event.seq);
    return event;
  });
}

function nowRecord<T extends { type: string }>(record: Omit<T, keyof { id: string; createdAt: number; updatedAt: number; version: number }> & { id?: string }): T & { id: string; createdAt: number; updatedAt: number; version: number } {
  const now = Date.now();
  return {
    ...record,
    id: record.id ?? createId(record.type.replace(/[^a-z]/g, "") || "rec"),
    createdAt: now,
    updatedAt: now,
    version: 1,
  } as T & { id: string; createdAt: number; updatedAt: number; version: number };
}

export async function addRepo(cwd: string, input: RepoInput, actor: SuiteActor): Promise<RepoRecord> {
  const { state } = await loadRegistryState(cwd);
  const existing = Object.values(state.repos).find((repo) => !repo.archived && repo.canonicalPath === input.canonicalPath);
  if (existing) {
    throw new Error(`Repo already registered: ${existing.name}`);
  }

  const record = nowRecord<RepoRecord>({ type: "repo", ...input, id: createId("repo") });
  await appendEventAndMaterialize(cwd, { actor, type: "repo.added", payload: { record } });
  return record;
}

export async function updateRepo(cwd: string, repoId: string, patch: Partial<RepoRecord>, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "repo.updated", payload: { repoId, patch: { ...patch, updatedAt: Date.now() } } });
}

export async function archiveRepo(cwd: string, repoId: string, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "repo.archived", payload: { repoId } });
}

export async function registerWorkspace(cwd: string, input: WorkspaceInput, actor: SuiteActor): Promise<WorkspaceRecord> {
  const { state } = await loadRegistryState(cwd);
  if (!state.repos[input.repoId]) {
    throw new Error(`Unknown repo: ${input.repoId}`);
  }

  const duplicatePath = Object.values(state.workspaces).find(
    (workspace) => !workspace.archived && workspace.canonicalPath === input.canonicalPath,
  );
  if (duplicatePath) {
    throw new Error(`Workspace already registered: ${duplicatePath.name}`);
  }

  const duplicateName = Object.values(state.workspaces).find(
    (workspace) => !workspace.archived && workspace.repoId === input.repoId && workspace.name === input.name,
  );
  if (duplicateName) {
    throw new Error(`Workspace name already exists in repo: ${input.name}`);
  }

  const record = nowRecord<WorkspaceRecord>({ type: "workspace", health: "unknown", ...input, id: createId("ws") });
  await appendEventAndMaterialize(cwd, { actor, type: "workspace.registered", payload: { record } });
  return record;
}

export async function updateWorkspace(cwd: string, workspaceId: string, patch: Partial<WorkspaceRecord>, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "workspace.updated", payload: { workspaceId, patch: { ...patch, updatedAt: Date.now() } } });
}

export async function setWorkspaceHealth(cwd: string, workspaceId: string, health: WorkspaceRecord["health"], actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "workspace.health_changed", payload: { workspaceId, health, updatedAt: Date.now() } });
}

export async function linkWorkspaceToWorkItem(cwd: string, workspaceId: string, workItemId: string, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "workspace.linked_to_work_item", payload: { workspaceId, workItemId } });
}

export async function archiveWorkspace(cwd: string, workspaceId: string, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "workspace.archived", payload: { workspaceId } });
}

export async function createWorkItem(cwd: string, input: WorkItemInput, actor: SuiteActor): Promise<WorkItemRecord> {
  const { state } = await loadRegistryState(cwd);
  const repo = state.repos[input.repoId];
  const workspace = state.workspaces[input.workspaceId];
  if (!repo) throw new Error(`Unknown repo: ${input.repoId}`);
  if (!workspace) throw new Error(`Unknown workspace: ${input.workspaceId}`);
  if (workspace.repoId !== input.repoId) {
    throw new Error(`Workspace ${input.workspaceId} does not belong to repo ${input.repoId}`);
  }

  const record = nowRecord<WorkItemRecord>({
    type: "work-item",
    status: input.status ?? "new",
    reviewStatus: "not_started",
    ...input,
    id: createId("wi"),
  });
  await appendEventAndMaterialize(cwd, { actor, type: "work_item.created", payload: { record } });
  return record;
}

export async function updateWorkItem(cwd: string, workItemId: string, patch: Partial<WorkItemRecord>, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "work_item.updated", payload: { workItemId, patch: { ...patch, updatedAt: Date.now() } } });
}

export async function setWorkItemStatus(
  cwd: string,
  workItemId: string,
  status: WorkItemRecord["status"],
  actor: SuiteActor,
  reviewStatus?: WorkItemRecord["reviewStatus"],
): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "work_item.status_changed", payload: { workItemId, status, reviewStatus } });
}

export async function bindWorkItemSession(cwd: string, workItemId: string, sessionRef: string, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "work_item.session_bound", payload: { workItemId, sessionRef } });
}

export async function bindWorkItemReview(cwd: string, workItemId: string, reviewContextId: string, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "work_item.review_bound", payload: { workItemId, reviewContextId } });
}

export async function archiveWorkItem(cwd: string, workItemId: string, actor: SuiteActor, reason?: string): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "work_item.archived", payload: { workItemId, reason } });
}

export async function startAgentRun(cwd: string, input: AgentRunInput, actor: SuiteActor): Promise<AgentRunRecord> {
  const { state } = await loadRegistryState(cwd);
  if (!state.workItems[input.workItemId]) {
    throw new Error(`Unknown work item: ${input.workItemId}`);
  }

  const record = nowRecord<AgentRunRecord>({
    type: "agent-run",
    status: "starting",
    startedAt: Date.now(),
    ...input,
    id: createId("run"),
  });
  await appendEventAndMaterialize(cwd, { actor, type: "agent_run.started", payload: { record } });
  return record;
}

export async function heartbeatAgentRun(cwd: string, runId: string, patch: Partial<AgentRunRecord>, actor: SuiteActor): Promise<void> {
  await appendEventAndMaterialize(cwd, {
    actor,
    type: "agent_run.heartbeat",
    payload: { runId, patch: { ...patch, lastHeartbeatAt: Date.now(), lastActivityAt: Date.now(), status: patch.status ?? "running" } },
  });
}

export async function updateAgentRunSummary(
  cwd: string,
  runId: string,
  actor: SuiteActor,
  summary?: string,
  lastAssistantText?: string,
): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: "agent_run.summary_updated", payload: { runId, summary, lastAssistantText } });
}

async function endAgentRun(
  cwd: string,
  runId: string,
  workItemId: string,
  status: "completed" | "failed" | "cancelled" | "detached",
  actor: SuiteActor,
  summary?: string,
  error?: string,
): Promise<void> {
  await appendEventAndMaterialize(cwd, { actor, type: `agent_run.${status}`, payload: { runId, workItemId, status, summary, error } });
}

export async function completeAgentRun(cwd: string, runId: string, workItemId: string, actor: SuiteActor, summary?: string): Promise<void> {
  await endAgentRun(cwd, runId, workItemId, "completed", actor, summary);
}

export async function failAgentRun(cwd: string, runId: string, workItemId: string, actor: SuiteActor, error?: string): Promise<void> {
  await endAgentRun(cwd, runId, workItemId, "failed", actor, undefined, error);
}

export async function cancelAgentRun(cwd: string, runId: string, workItemId: string, actor: SuiteActor): Promise<void> {
  await endAgentRun(cwd, runId, workItemId, "cancelled", actor);
}

export async function detachAgentRun(cwd: string, runId: string, workItemId: string, actor: SuiteActor): Promise<void> {
  await endAgentRun(cwd, runId, workItemId, "detached", actor);
}

export async function upsertReviewSummary(cwd: string, input: ReviewSummaryInput, actor: SuiteActor): Promise<ReviewLinkRecord> {
  const { state } = await loadRegistryState(cwd);
  if (!state.workItems[input.workItemId]) {
    throw new Error(`Unknown work item: ${input.workItemId}`);
  }
  if (!state.workspaces[input.workspaceId]) {
    throw new Error(`Unknown workspace: ${input.workspaceId}`);
  }

  const current = Object.values(state.reviewLinks).find((record) => record.workItemId === input.workItemId);
  const record: ReviewLinkRecord = current
    ? {
        ...current,
        ...input,
        updatedAt: Date.now(),
        version: current.version + 1,
      }
    : nowRecord<ReviewLinkRecord>({ type: "review-link", ...input, id: createId("review") });

  await appendEventAndMaterialize(cwd, { actor, type: "review.summary_upserted", payload: { record } });
  return record;
}

export async function listRepos(cwd: string, includeArchived = false): Promise<RepoRecord[]> {
  const { state } = await loadRegistryState(cwd);
  return Object.values(state.repos)
    .filter((repo) => includeArchived || !repo.archived)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listWorkspaces(cwd: string, options?: { repoId?: string; includeArchived?: boolean }): Promise<WorkspaceRecord[]> {
  const { state } = await loadRegistryState(cwd);
  return Object.values(state.workspaces)
    .filter((workspace) => (options?.includeArchived ? true : !workspace.archived))
    .filter((workspace) => (options?.repoId ? workspace.repoId === options.repoId : true))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listWorkItems(cwd: string, options?: { repoId?: string; workspaceId?: string; includeArchived?: boolean }): Promise<WorkItemRecord[]> {
  const { state } = await loadRegistryState(cwd);
  return Object.values(state.workItems)
    .filter((item) => (options?.includeArchived ? true : item.status !== "archived"))
    .filter((item) => (options?.repoId ? item.repoId === options.repoId : true))
    .filter((item) => (options?.workspaceId ? item.workspaceId === options.workspaceId : true))
    .sort((a, b) => (b.lastActivityAt ?? b.updatedAt) - (a.lastActivityAt ?? a.updatedAt));
}

export async function listAgentRuns(cwd: string, workItemId?: string): Promise<AgentRunRecord[]> {
  const { state } = await loadRegistryState(cwd);
  return Object.values(state.agentRuns)
    .filter((run) => (workItemId ? run.workItemId === workItemId : true))
    .sort((a, b) => b.startedAt - a.startedAt);
}

export async function getActiveRun(cwd: string, workItemId: string): Promise<AgentRunRecord | undefined> {
  const runs = await listAgentRuns(cwd, workItemId);
  return runs.find((run) => ["starting", "running", "waiting"].includes(run.status));
}

export async function getReviewSummary(cwd: string, workItemId: string): Promise<ReviewLinkRecord | undefined> {
  const { state } = await loadRegistryState(cwd);
  return Object.values(state.reviewLinks).find((record) => record.workItemId === workItemId);
}

export async function getRecentActivity(cwd: string, limit = 20): Promise<ActivityRecord[]> {
  const { state } = await loadRegistryState(cwd);
  return Object.values(state.activity)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
}

export async function listAttentionItems(cwd: string): Promise<AttentionItem[]> {
  const { state } = await loadRegistryState(cwd);
  return Object.values(state.workItems)
    .filter((item) => item.status !== "archived")
    .map((workItem) => {
      const workspace = state.workspaces[workItem.workspaceId];
      const activeRun = Object.values(state.agentRuns).find(
        (run) => run.workItemId === workItem.id && ["starting", "running", "waiting"].includes(run.status),
      );
      const review = Object.values(state.reviewLinks).find((record) => record.workItemId === workItem.id);

      let attention: AttentionItem["attention"] = "idle";
      if (workItem.status === "needs_review" || review?.status === "changes_requested" || review?.status === "in_review") {
        attention = "needs_review";
      } else if (workItem.status === "needs_input") {
        attention = "needs_input";
      } else if (workItem.status === "blocked" || workspace?.health === "conflicted" || activeRun?.status === "failed") {
        attention = "blocked";
      } else if (activeRun) {
        attention = "running";
      }

      return { workItem, workspace, activeRun, review, attention };
    })
    .sort((a, b) => {
      const order = { blocked: 0, needs_review: 1, needs_input: 2, running: 3, idle: 4 } as const;
      return order[a.attention] - order[b.attention] || (b.workItem.lastActivityAt ?? 0) - (a.workItem.lastActivityAt ?? 0);
    });
}

export async function registrySummary(cwd: string): Promise<{
  repos: number;
  workspaces: number;
  workItems: number;
  activeRuns: number;
  reviewLinks: number;
  lastSeq: number;
}> {
  const { state, metadata } = await loadRegistryState(cwd);
  return {
    repos: Object.keys(state.repos).length,
    workspaces: Object.keys(state.workspaces).length,
    workItems: Object.keys(state.workItems).length,
    activeRuns: Object.values(state.agentRuns).filter((run) => ["starting", "running", "waiting"].includes(run.status)).length,
    reviewLinks: Object.keys(state.reviewLinks).length,
    lastSeq: metadata.lastSeq,
  };
}
