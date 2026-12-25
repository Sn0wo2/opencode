import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { register } from "#acp-connection"
import { Environment } from "../../../environment/index.js"
import { Flag } from "../../../flag.js"
import { fileDiff } from "../../../tool/plugin/file-diff.js"
import { TodoTool } from "../../../tool/plugin/todo.js"
import { which } from "../../../util/which.js"

export const AntigravityPlugin = define({
  id: "opencode.provider.antigravity",
  effect: Effect.fn(function* (ctx) {
    if (!(yield* Flag.enabled("antigravity")) || !(yield* Environment.Service).local) return
    yield* register(
      ctx,
      () => Boolean(which("agy")),
      async () => (await import("@opencode/plugin/antigravity/tools")).antigravityTools(fileDiff, TodoTool),
    )
  }),
})
