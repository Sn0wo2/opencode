import type { ModelRef } from "@opencode/client/promise"
import { Effect } from "effect"
import { requestOptions, type SessionTargetPreparation } from "./session-target"
import { waitForPlugins } from "./services/plugin-startup"

export function prepareVariant(variant?: string): SessionTargetPreparation {
  return async (input) => {
    const selection = { model: input.model, agent: input.agent }
    if (variant === undefined) return selection
    await Effect.runPromise(waitForPlugins(input.client, input.location.directory), { signal: input.signal })
    if (!input.session) return { ...selection, variant }
    const query = { location: { directory: input.location.directory } }
    const options = requestOptions(input.signal)
    const { data } = await input.client.model.list(query, ...options)
    const find = (ref?: ModelRef) =>
      ref && data.find((item) => item.id === ref.id && item.providerID === ref.providerID)
    const model = input.model
      ? find(input.model)
      : await Promise.all([
          input.client.agent.list(query, ...options),
          input.client.model.default(query, ...options),
        ]).then(([agents, fallback]) => {
          const preferred = find(
            agents.data.find((agent) => input.agent === undefined || agent.id === input.agent)?.model,
          )
          if (preferred) return preferred
          if (fallback.data?.package) return fallback.data
          return data.find(
            (item) =>
              item.package &&
              [item.capabilities.input, item.capabilities.output].every(
                (types) => types.length === 0 || types.some((type) => type.startsWith("text")),
              ),
          )
        })
    if (!model)
      throw new Error(
        input.model ? `Model unavailable: ${input.model.providerID}/${input.model.id}` : "No model is available",
      )
    if (variant !== "default" && !model.variants.some((item) => item.id === variant))
      throw new Error(`Variant unavailable for ${model.providerID}/${model.id}: ${variant}`)
    return { model: { providerID: model.providerID, id: model.id, variant }, agent: input.agent }
  }
}
