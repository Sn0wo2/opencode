export * as SessionVariant from "./variant.js"

import { Effect } from "effect"
import type { Agent } from "../agent.js"
import type { FileSystem } from "../filesystem.js"
import type { Integration } from "../integration.js"
import type { LocationServiceMap } from "../location-service-map.js"
import { Model } from "../model.js"
import { ModelResolver } from "../model-resolver.js"
import { SessionRunnerModel } from "./runner/model.js"
import type { SessionSchema } from "./schema.js"

export type Selection = Pick<SessionSchema.Info, "id" | "model" | "agent" | "location">

export type Error =
  | FileSystem.DirectoryNotFoundError
  | Integration.AuthorizationError
  | SessionRunnerModel.ModelNotSelectedError
  | SessionRunnerModel.ModelUnavailableError
  | ModelResolver.VariantUnavailableError

export const select = Effect.fn("Session.selectVariant")(
  function* (locations: LocationServiceMap.Interface, session: Selection, requested: string) {
    const models = yield* Model.Service
    const runner = yield* SessionRunnerModel.Service
    const selected = yield* runner.select(session, models.available)
    const variant = Model.VariantID.make(requested)
    yield* ModelResolver.withVariant(selected.info, variant)
    return Model.Ref.make({ id: selected.info.id, providerID: selected.info.providerID, variant })
  },
  (effect, locations, session) => effect.pipe(Effect.provide(locations.get(session.location))),
)

export const agent = (info: Agent.Info | undefined, model: Model.Ref) =>
  info?.variant === undefined ? info : { ...info, model: { ...(info.model ?? model), variant: info.variant } }
