import type * as Acp from "@opencode/plugin/acp"
import type * as Antigravity from "@opencode/plugin/antigravity/index"
import { Effect } from "effect"

export const register: typeof Antigravity.register = () => Effect.void
export const discover: typeof Acp.discover = async () => {
  throw new Error("ACP discovery is unavailable on the workerd runtime")
}
