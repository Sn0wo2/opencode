export * as SessionVariant from "./variant.js"

import { ConfigModel } from "@opencode/schema/config/model"
import { Effect, Option } from "effect"
import type { Agent } from "../agent.js"
import { Config } from "../config.js"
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

/** Experimental request knobs: another model or variant, or a side question routed through the `btw` config. */
export interface Options {
  readonly model?: Model.Ref
  readonly variant?: string
  readonly btw?: string
}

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

export const generate = Effect.fn("SessionVariant.generate")(function* (input: {
  readonly prompt: string
  readonly model?: Model.Ref
  readonly experimental?: Options
}) {
  const btw = input.experimental?.btw
  const config = btw === undefined ? undefined : Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))
  const settings = config === undefined ? undefined : Config.latest(yield* config.entries(), "btw")
  const model =
    input.model ??
    input.experimental?.model ??
    (settings?.model === undefined ? undefined : ConfigModel.ref(settings.model, settings.variant))
  const variant = input.experimental?.variant ?? (model === undefined ? settings?.variant : undefined)
  return {
    model,
    variant: variant === undefined ? undefined : Model.VariantID.make(variant),
    prompt:
      btw === undefined || settings?.prompt === undefined
        ? input.prompt
        : settings.prompt.includes("${question}")
          ? settings.prompt.replaceAll("${question}", () => btw)
          : [settings.prompt, btw].join("\n\n"),
  }
})
