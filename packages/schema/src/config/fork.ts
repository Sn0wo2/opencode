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
  codemode: Schema.Struct({
    prompt: Schema.String.pipe(optional).annotate({
      description:
        "Replaces the `execute` tool description while the full_codemode flag is off. ${default} expands to the built-in description.",
    }),
    full_prompt: Schema.String.pipe(optional).annotate({
      description:
        "Replaces the `execute` tool description while the full_codemode flag is on, where scripts also get Bun's file APIs and move to the background when they run long. ${default} expands to the built-in description.",
    }),
    instructions: Schema.String.pipe(optional).annotate({
      description:
        "Replaces the header of the Code Mode tool catalog in the system prompt. ${default} expands to the built-in header, ${search} to the search(...) guidance while the catalog lists only some tools (empty when it lists all of them), and ${tools} to the tool listing, which is appended after the header when ${tools} is absent. Other ${...} text is kept as written.",
    }),
  })
    .pipe(optional)
    .annotate({ description: "Code Mode prompt overrides" }),
}
