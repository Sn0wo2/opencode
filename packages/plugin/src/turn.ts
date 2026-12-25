import type { Client, ContentBlock, McpServer, PromptResponse, ToolCallUpdate } from "@agentclientprotocol/sdk"
import type { FileDiff } from "@opencode/schema/file-diff"
import type { Model } from "@opencode/schema/model"
import type { Effect } from "effect"

export type ToolPermission =
  | { action: "acp"; tool: string }
  | { action: "opencode"; tool: string; input: unknown }
  | { action: "shell"; command: string; cwd?: string }
  | { action: "webfetch"; url: string }
  | { action: "read"; paths: string[] }
  | { action: "edit"; paths: string[]; files: FileDiff.Info[] }

export type NormalizedTool = {
  name: string
  input: Record<string, unknown>
  permission?: ToolPermission
}

export type ToolResult = { text: string; metadata?: Record<string, unknown> }

export type ToolAdapter = {
  normalize: (update: ToolCallUpdate, cwd?: string) => NormalizedTool
  format: (name: string, update: ToolCallUpdate, input: Record<string, unknown>, cwd?: string) => ToolResult
  title?: (name: string, update: ToolCallUpdate, input: Record<string, unknown>) => string | undefined
  waitForInput?: (name: string, input: Record<string, unknown>) => boolean
}

export interface Peer {
  readonly sessionId: string
  readonly image: boolean
  readonly closed: Promise<unknown>
  readonly close: () => Promise<void>
  readonly cancel: () => Promise<unknown>
  readonly prompt: (prompt: ContentBlock[], written?: () => void) => Promise<PromptResponse>
  readonly legacy?: boolean
  readonly select?: (id: string) => Promise<void>
}

type Target = {
  readonly modelID?: string
  readonly limit?: Model.Info["limit"]
  readonly cost?: Model.Info["cost"]
  readonly onContextLimit?: (size: number) => Effect.Effect<void>
}

export interface TurnBackend {
  readonly command: readonly [string, ...string[]]
  readonly opencodeTools?: boolean | "approval"
  readonly connect: (
    command: readonly [string, ...string[]],
    cwd: string,
    client: Client,
    signal: AbortSignal,
    resume?: { sessionId: string; legacy?: boolean },
    servers?: McpServer[],
  ) => Promise<Peer>
  readonly loadTools?: () => Promise<ToolAdapter>
  readonly resolve: (available: readonly Model.Info[], model: Model.Ref, directory: string) => Target | undefined
  readonly unavailable?: (model: Model.Ref) => string
  /** Recognizes a backend failure banner emitted as plain output with stopReason "end_turn". */
  readonly detectOutputError?: (text: string) => string | undefined
}
