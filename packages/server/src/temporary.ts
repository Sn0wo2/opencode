import { CommandExecutionError } from "@opencode/protocol/errors"
import type { Bus } from "@opencode/core/bus"
import { Session } from "@opencode/core/session"
import { SessionTransfer } from "@opencode/core/session/transfer"
import { Context, DateTime, Effect } from "effect"
import type { HttpRouter } from "effect/http"

export const temporaryPrefix = "[TEMP] "

interface Storage {
  session: Session.Interface
  transfer: SessionTransfer.Interface
  handle: ReturnType<HttpRouter.HttpRouter["asHttpEffect"]>
}

export interface TemporarySessions {
  readonly ids: Set<string>
  publish?: Bus.Subscriber
  readonly closing: Map<string, "move" | "discard">
  readonly open: Effect.Effect<Storage>
  readonly saved: SessionTransfer.Interface
  memory?: Storage
}

export const Temporary = Context.Reference<TemporarySessions | undefined>("@opencode/server/Temporary", {
  defaultValue: () => undefined,
})

export const command = Effect.fn("Temporary.command")(function* (
  temporary: TemporarySessions,
  session: Session.Interface,
  id: Session.ID,
  text: string,
) {
  const fail = (message: string) => new CommandExecutionError({ command: "temp", message })
  const action = text.trim()
  const memory = session === temporary.memory?.session
  if (action && action !== "save") return yield* fail("Use /temp or /temp save.")
  if (action && !memory) return yield* fail("Only temporary sessions can be saved with /temp save.")
  if (temporary.closing.has(id)) return yield* fail("Session storage is changing.")
  const discard = memory && !action
  temporary.closing.set(id, discard ? "discard" : "move")
  yield* Effect.gen(function* () {
    if (discard) return yield* session.remove(id)
    const info = yield* session.get(id)
    if (
      info.parentID ||
      info.revert ||
      (yield* session.active).has(id) ||
      (yield* session.inbox(id).pipe(Effect.orDie)).length ||
      (yield* session.list({ parentID: id, limit: 1 }).pipe(Effect.orDie)).data.length ||
      (yield* session.listSides(id)).length ||
      (yield* session.sideParent(id))
    )
      return yield* fail("Only idle root sessions without pending work, undo, children or side threads can move.")
    const messages = yield* session.messages({ sessionID: id, order: "asc" })
    if (!messages.every(SessionTransfer.isSettled)) return yield* fail("Finish pending messages before moving.")
    const target = memory ? temporary.saved : (yield* temporary.open).transfer
    const { temporary: _, ...metadata } = info.metadata ?? {}
    const title = info.title?.startsWith(temporaryPrefix) ? info.title.slice(temporaryPrefix.length) : info.title
    yield* target.import({
      location: info.location,
      data: {
        messages,
        info: {
          ...info,
          title: memory ? title : temporaryPrefix + (info.title || "New session"),
          metadata: memory
            ? { ...metadata, memoryCapture: false, memoryWrite: false }
            : { ...metadata, temporary: true },
        },
      },
    })
    yield* session.remove(id)
  }).pipe(
    Effect.uninterruptible,
    Effect.ensuring(Effect.sync(() => temporary.closing.delete(id))),
    Effect.mapError((error) =>
      error instanceof CommandExecutionError ? error : fail("Could not change session storage."),
    ),
  )
})

export const list = Effect.fn("Temporary.list")(function* (
  primary: Session.Interface,
  temporary: TemporarySessions | undefined,
  input: NonNullable<Parameters<Session.Interface["list"]>[0]>,
) {
  const page = yield* primary.list(input)
  if (!temporary?.memory || primary === temporary.memory.session || !temporary.ids.size) return page
  const other = yield* temporary.memory.session.list(input)
  if (!other.data.length) return page
  const filter = input.cursor ? yield* Session.ListCursor.parse(input.cursor).pipe(Effect.orDie) : input
  const direction = filter.order === "asc" ? 1 : -1
  const rows = [...page.data, ...other.data].sort(
    (a, b) =>
      direction *
      (DateTime.toEpochMillis(a.time.updated) - DateTime.toEpochMillis(b.time.updated) || (a.id < b.id ? -1 : 1)),
  )
  const limit = input.limit ?? 50
  const data = "anchor" in filter && filter.anchor?.direction === "previous" ? rows.slice(-limit) : rows.slice(0, limit)
  const cursor = (row: Session.Info, direction: "previous" | "next") =>
    Session.ListCursor.make({
      ...filter,
      anchor: { id: row.id, time: DateTime.toEpochMillis(row.time.updated), direction },
    })
  return { data, cursor: { previous: cursor(data[0], "previous"), next: cursor(data[data.length - 1], "next") } }
})
