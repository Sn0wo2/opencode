import type { AcpOptions } from "../acp.js"
import type { TurnBackend } from "../turn.js"
import type { ProviderApi } from "@opencode/client/effect/api"
import type { Model } from "@opencode/schema/model"
import type { Provider } from "@opencode/schema/provider"
import type { ConnectionInfo } from "@opencode/client"
import type { Effect, Scope, Types } from "effect"
import type { Registration, Transform } from "./registration.js"

/** Provider metadata and immutable source definitions, including inactive providers. */
export interface ProviderRecord {
  readonly turnBackend?: TurnBackend
  readonly provider: Provider.Info
  readonly models: ReadonlyMap<string, Model.Info>
  readonly sourceConnection?: ConnectionInfo
}

export interface ProviderEditor {
  list(): readonly ProviderRecord[]
  get(providerID: string): ProviderRecord | undefined
  /** A discovered account-specific inventory can be bound to the connection that produced it. */
  add(input: {
    info: Provider.Info
    models: readonly Model.Info[]
    turnBackend?: TurnBackend
    sourceConnection?: ConnectionInfo
  }): void
  update(providerID: string, update: (provider: Types.DeepMutable<Provider.Info>) => void): void
  remove(providerID: string): void
  readonly models: {
    set(providerID: string, models: readonly Model.Info[]): void
    /** Updates an owned copy of a source definition. */
    update(providerID: string, modelID: string, update: (model: Types.DeepMutable<Model.Info>) => void): void
    remove(providerID: string, modelID: string): void
  }
}

export interface ProviderDomain extends ProviderApi<unknown> {
  readonly acp: (options: AcpOptions) => Effect.Effect<Registration, never, Scope.Scope>
  readonly transform: Transform<ProviderEditor>
  readonly reload: () => Effect.Effect<void>
}
