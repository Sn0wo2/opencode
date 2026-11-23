export * as ConfigVariant from "./variant.js"

import type { Entry } from "@opencode/schema/config"
import type { ConfigAgent } from "@opencode/schema/config/agent"
import type { ConfigCommand } from "@opencode/schema/config/command"
import { ConfigModel } from "@opencode/schema/config/model"
import { Model } from "@opencode/schema/model"
import { Effect, type Types } from "effect"
import type { Agent } from "../agent.js"
import type { Config } from "../config.js"

type Target = Pick<Model.Ref, "providerID" | "id"> & { readonly variant?: Model.VariantID }
type Settings = { readonly model?: ConfigModel.Selection; readonly variant?: Model.VariantID }

export function configured(entries: readonly Entry[] | undefined, model: Target) {
  const selection = ConfigModel.configured(entries)
  const variant =
    selection.variant ??
    (selection.model?.providerID === model.providerID && selection.model.modelID === model.id
      ? selection.model.variant
      : undefined)
  return variant === undefined ? undefined : Model.VariantID.make(variant)
}

export const fallback = (config: Config.Interface | undefined, model: Target) =>
  config === undefined
    ? Effect.succeed(undefined)
    : config.entries().pipe(Effect.map((entries) => configured(entries, model)))

export const select = (config: Config.Interface | undefined, agent: Agent.Info | undefined, model: Target) =>
  Effect.gen(function* () {
    if (agent?.variant !== undefined) return agent.variant
    if (model.variant !== undefined) return model.variant
    return yield* fallback(config, model)
  })

export const inherited = (agent: Agent.Info | undefined, config: Config.Interface | undefined) =>
  Effect.gen(function* () {
    if (agent?.variant !== undefined) return agent.variant
    if (agent?.model && agent.model.variant === undefined) return yield* fallback(config, agent.model)
    return undefined
  })

export const command = (
  command: ConfigCommand.Info,
  agent: Agent.Info | undefined,
  config: Config.Interface | undefined,
) =>
  command.model === undefined
    ? Effect.gen(function* () {
        return command.variant ?? (yield* inherited(agent, config))
      })
    : Effect.succeed(undefined)

export function agent(target: Types.DeepMutable<Agent.Info>, item: ConfigAgent.Info) {
  if (item.model === undefined) {
    if (item.variant !== undefined) target.variant = item.variant
    return
  }
  target.model = ConfigModel.ref(item.model, item.variant)
  delete target.variant
}

export const target = (settings: Settings | undefined) =>
  settings?.model !== undefined
    ? { model: ConfigModel.ref(settings.model, settings.variant) }
    : settings?.variant === undefined
      ? undefined
      : { variant: settings.variant }
