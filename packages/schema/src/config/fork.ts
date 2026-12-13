export * as ConfigFork from "./fork.js"

import { Schema } from "effect"
import { optional } from "../schema.js"
import { ConfigModel } from "./model.js"

export const fields = {
  variant: ConfigModel.VariantID.pipe(optional).annotate({
    description: "Default model variant, including when the model is inherited",
  }),
  goal: Schema.Struct({
    model: ConfigModel.Selection.pipe(optional),
    variant: ConfigModel.VariantID.pipe(optional),
    prompt: Schema.String.pipe(optional).annotate({
      description:
        "Replaces the reviewer prompt. Supports ${objective}, ${background} and ${wait}; output must be a JSON verdict.",
    }),
  })
    .pipe(optional)
    .annotate({ description: "The /goal loop's reviewer behavior" }),
  btw: Schema.Struct({
    model: ConfigModel.Selection.pipe(optional),
    variant: ConfigModel.VariantID.pipe(optional),
    prompt: Schema.String.pipe(optional).annotate({
      description:
        "Replaces the side-question instructions. Supports ${question}; otherwise the question is appended. Generation runs no tool loop, so instruct the model not to call tools.",
    }),
  })
    .pipe(optional)
    .annotate({ description: "Side-question (/btw) behavior" }),
}
