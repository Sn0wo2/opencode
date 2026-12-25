import { Effect } from "effect"
import { Command } from "@opencode/core/command"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { Temporary } from "../temporary"

const temp = Command.Info.make({
  name: "temp",
  description:
    "Move this session to memory and delete its disk copy. In memory: /temp deletes it, /temp save restores it to disk.",
})

export const CommandHandler = HttpApiBuilder.group(Api, "server.command", (handlers) =>
  handlers.handle("command.list", () =>
    response(
      Effect.gen(function* () {
        const command = yield* Command.Service
        const items = yield* command.list()
        if (!(yield* Temporary)) return items
        return [...items.filter((item) => item.name !== temp.name), temp]
      }),
    ),
  ),
)
