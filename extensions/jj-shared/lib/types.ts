export const SUITE_SCHEMA_VERSION = 1;

export type WorkspaceHealth = "healthy" | "stale" | "conflicted" | "unknown";
export type WorkItemKind = "feature" | "bugfix" | "refactor" | "research" | "chore";
export type WorkItemStatus =
  | "new"
  | "ready"
  | "running"
  | "paused"
  | "needs_input"
  | "needs_review"
  | "revising"
  | "blocked"
  | "done"
  | "archived";
export type ReviewStatusSummary = "not_started" | "in_review" | "changes_requested" | "revising" | "approved" | "stale";
export type AgentRunMode = "attached" | "background" | "dispatch" | "manual";
export type AgentRunStatus = "idle" | "starting" | "running" | "waiting" | "completed" | "failed" | "cancelled" | "detached";
export type ActivityKind =
  | "repo-added"
  | "repo-updated"
  | "workspace-created"
  | "workspace-updated"
  | "workspace-health-changed"
  | "workspace-archived"
  | "work-item-created"
  | "work-item-status-changed"
  | "work-item-archived"
  | "agent-run-started"
  | "agent-run-completed"
  | "agent-run-failed"
  | "agent-run-cancelled"
  | "review-summary-updated";

export interface BaseRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export interface RepoRecord extends BaseRecord {
  type: "repo";
  name: string;
  rootPath: string;
  canonicalPath: string;
  defaultBase?: string;
  tags?: string[];
  archived?: boolean;
  lastOpenedAt?: number;
}

export interface WorkspaceRecord extends BaseRecord {
  type: "workspace";
  repoId: string;
  name: string;
  path: string;
  canonicalPath: string;
  baseTarget?: string;
  currentRevision?: string;
  currentBookmark?: string;
  health: WorkspaceHealth;
  linkedWorkItemId?: string;
  archived?: boolean;
  lastSyncedAt?: number;
  metadata?: {
    description?: string;
    notes?: string;
  };
}

export interface WorkItemRecord extends BaseRecord {
  type: "work-item";
  repoId: string;
  workspaceId: string;
  title: string;
  description?: string;
  kind: WorkItemKind;
  status: WorkItemStatus;
  reviewStatus?: ReviewStatusSummary;
  priority?: "low" | "medium" | "high" | "urgent";
  sessionRef?: string;
  activeRunId?: string;
  reviewContextId?: string;
  baseTarget?: string;
  tags?: string[];
  archivedReason?: string;
  lastActivityAt?: number;
}

export interface AgentRunRecord extends BaseRecord {
  type: "agent-run";
  workItemId: string;
  mode: AgentRunMode;
  status: AgentRunStatus;
  provider?: string;
  model?: string;
  pid?: number;
  sessionRef?: string;
  startedAt: number;
  endedAt?: number;
  lastActivityAt?: number;
  lastHeartbeatAt?: number;
  summary?: string;
  lastAssistantText?: string;
  error?: string;
}

export interface ReviewLinkRecord extends BaseRecord {
  type: "review-link";
  workItemId: string;
  reviewContextId: string;
  workspaceId: string;
  baseTarget: string;
  baseRevision?: string;
  headRevision?: string;
  unresolvedCount: number;
  draftCount: number;
  roundCount: number;
  lastReviewedHeadRevision?: string;
  status: ReviewStatusSummary;
  lastReviewedAt?: number;
}

export interface ActivityRecord extends BaseRecord {
  type: "activity";
  kind: ActivityKind;
  repoId?: string;
  workspaceId?: string;
  workItemId?: string;
  agentRunId?: string;
  reviewContextId?: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface RegistryMetadata {
  schemaVersion: number;
  lastSeq: number;
  lastSnapshotBuildAt?: number;
}

export interface SnapshotFile<T> {
  schemaVersion: number;
  builtAt: number;
  lastSeq: number;
  records: Record<string, T>;
}

export interface IndexSnapshot {
  schemaVersion: number;
  builtAt: number;
  lastSeq: number;
  repoByPath: Record<string, string>;
  workspaceByPath: Record<string, string>;
  workItemsByRepo: Record<string, string[]>;
  workItemsByWorkspace: Record<string, string[]>;
  activeRunByWorkItem: Record<string, string | undefined>;
  reviewByWorkItem: Record<string, string | undefined>;
}

export interface RegistryState {
  repos: Record<string, RepoRecord>;
  workspaces: Record<string, WorkspaceRecord>;
  workItems: Record<string, WorkItemRecord>;
  agentRuns: Record<string, AgentRunRecord>;
  reviewLinks: Record<string, ReviewLinkRecord>;
  activity: Record<string, ActivityRecord>;
  indices: IndexSnapshot;
}

export interface SuiteActor {
  source: "dashboard" | "workspaces" | "agents" | "review" | "shared" | "manual";
  processId?: number;
  sessionRef?: string;
}

export interface SuiteEvent<TPayload = unknown> {
  seq: number;
  id: string;
  timestamp: number;
  actor: SuiteActor;
  type: string;
  payload: TPayload;
}

export interface RepoInput {
  name: string;
  rootPath: string;
  canonicalPath: string;
  defaultBase?: string;
  tags?: string[];
}

export interface WorkspaceInput {
  repoId: string;
  name: string;
  path: string;
  canonicalPath: string;
  baseTarget?: string;
  currentRevision?: string;
  currentBookmark?: string;
  health?: WorkspaceHealth;
  linkedWorkItemId?: string;
}

export interface WorkItemInput {
  repoId: string;
  workspaceId: string;
  title: string;
  description?: string;
  kind: WorkItemKind;
  status?: WorkItemStatus;
  priority?: "low" | "medium" | "high" | "urgent";
  baseTarget?: string;
  tags?: string[];
}

export interface AgentRunInput {
  workItemId: string;
  mode: AgentRunMode;
  provider?: string;
  model?: string;
  pid?: number;
  sessionRef?: string;
  summary?: string;
  lastAssistantText?: string;
}

export interface ReviewSummaryInput {
  workItemId: string;
  reviewContextId: string;
  workspaceId: string;
  baseTarget: string;
  baseRevision?: string;
  headRevision?: string;
  unresolvedCount: number;
  draftCount: number;
  roundCount: number;
  lastReviewedHeadRevision?: string;
  status: ReviewStatusSummary;
  lastReviewedAt?: number;
}

export interface AttentionItem {
  workItem: WorkItemRecord;
  workspace?: WorkspaceRecord;
  activeRun?: AgentRunRecord;
  review?: ReviewLinkRecord;
  attention: "needs_review" | "needs_input" | "blocked" | "running" | "idle";
}
