export * as Fork from "./fork.js"

import { Model } from "@opencode/schema/model"
import { Schema } from "effect"

export const generateInput = {
  experimental: Schema.optional(
    Schema.Struct({
      model: Schema.optional(Model.Ref),
      variant: Schema.optional(Schema.String),
      btw: Schema.optional(Schema.String),
    }),
  ),
}

export const generateOutput = {
  experimental: Schema.optional(Schema.Struct({ model: Model.Ref })),
}
