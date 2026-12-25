import type { Context } from "../effect/plugin.js"
import type { TurnBackend } from "../turn.js"
import { connect } from "../acp.js"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { Effect, Option, Schedule, Schema } from "effect"
import { isDeepStrictEqual } from "node:util"
import { antigravityRoute, catalog, effectiveContextLimit, hydrateContextLimit } from "./models.js"

const antigravityCommand = ["agy", "acp"] as const
const quotaBanner =
  /^⚠\uFE0F?\s+(?:(?:Individual|Team|Enterprise|Workspace|Daily|Weekly|Monthly|Model)\s+)?quota\s+(?:reached|exceeded)\.(?:\s+Please\s+upgrade\s+your\s+subscription[^.]*\.)?(?:\s+Resets\s+in\s+[^.]+\.?)?$/i

function antigravityOutputError(text: string) {
  const trimmed = text.trim()
  if (!trimmed || trimmed.includes("\n")) return
  if (!quotaBanner.test(trimmed)) return
  return trimmed
}

const ID = Provider.ID.antigravity
const CONTEXT_LIMITS_KEY = "antigravity:context-limits"
const contextLimitKey = (modelID: string) => `antigravity:context-limit:${modelID}`
const PROBED_LIMITS_KEY = "antigravity:probed-limits"
const CATALOG_KEY = "antigravity:catalog"
const StoredLimits = Schema.Record(Schema.String, Schema.Number)
const StoredCatalog = Schema.Struct({
  image: Schema.Boolean,
  models: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      modelID: Schema.String,
      name: Schema.String,
      variants: Schema.Array(
        Schema.Struct({
          id: Model.VariantID,
          settings: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
        }),
      ),
    }),
  ),
})

const INITIAL_USAGE_MS = 150
const MODEL_USAGE_MS = 100
const PROBE_TIMEOUT_MS = 5_000

export type UsageProbe = {
  readonly current: () => number | undefined
  readonly seq: () => number
  readonly wait: (afterSeq: number, ms: number, signal: AbortSignal) => Promise<void>
}

export async function probeContextLimits(
  agent: {
    readonly select: (id: string) => Promise<void>
    readonly close: () => Promise<void>
  },
  models: readonly { readonly id: string; readonly modelID: string }[],
  usage: UsageProbe,
  signal: AbortSignal,
  options?: { readonly initialMs?: number; readonly modelMs?: number; readonly timeoutMs?: number },
) {
  const limits: Record<string, number> = {}
  const deadline = AbortSignal.timeout(options?.timeoutMs ?? PROBE_TIMEOUT_MS)
  const probeSignal = AbortSignal.any([signal, deadline])
  const stop = () => {
    void agent.close().catch(() => {})
  }
  probeSignal.addEventListener("abort", stop, { once: true })
  try {
    await usage.wait(0, options?.initialMs ?? INITIAL_USAGE_MS, probeSignal)
    signal.throwIfAborted()
    if (deadline.aborted || usage.current() === undefined) return limits
    // Best-effort: agy acp emits usage_update on session/new and whenever session/set_model
    // switches to a model with a different context window. Probing only covers representative
    // catalog models and never blocks returning the discovered model list on timeout.
    for (const model of models) {
      signal.throwIfAborted()
      if (deadline.aborted) break
      const before = usage.seq()
      let onAbort: (() => void) | undefined
      try {
        await Promise.race([
          agent.select(model.modelID),
          new Promise<never>((_, reject) => {
            onAbort = () => reject(probeSignal.reason)
            probeSignal.addEventListener("abort", onAbort, { once: true })
          }),
        ])
      } catch {
        signal.throwIfAborted()
        if (deadline.aborted) break
        continue
      } finally {
        if (onAbort) probeSignal.removeEventListener("abort", onAbort)
      }
      await usage.wait(before, options?.modelMs ?? MODEL_USAGE_MS, probeSignal)
      signal.throwIfAborted()
      if (deadline.aborted) break
      const limit = usage.current()
      if (limit !== undefined) limits[model.id] = limit
    }
    return limits
  } finally {
    probeSignal.removeEventListener("abort", stop)
  }
}

async function discover(directory: string, signal: AbortSignal) {
  let observedLimit: number | undefined
  let usageSeq = 0
  let notifyUsage: (() => void) | undefined
  const usage: UsageProbe = {
    current: () => observedLimit,
    seq: () => usageSeq,
    wait: (afterSeq, ms, waitSignal) => {
      if (usageSeq > afterSeq || waitSignal.aborted) return Promise.resolve()
      return new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer)
          waitSignal.removeEventListener("abort", done)
          if (notifyUsage === done) notifyUsage = undefined
          resolve()
        }
        notifyUsage = done
        waitSignal.addEventListener("abort", done, { once: true })
        const timer = setTimeout(done, ms)
      })
    },
  }
  const agent = await connect(
    antigravityCommand,
    directory,
    {
      requestPermission: () => ({ outcome: { outcome: "cancelled" } }),
      sessionUpdate: ({ update }) => {
        if (update.sessionUpdate !== "usage_update") return
        if (!Number.isFinite(update.size) || update.size <= 0) return
        observedLimit = Math.floor(update.size)
        usageSeq++
        notifyUsage?.()
      },
    },
    AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    undefined,
    true,
  )
  try {
    const models = catalog(agent.models, agent.legacy)
    const limits = await probeContextLimits(agent, models, usage, signal)
    return { models, image: agent.image, limits }
  } finally {
    await agent.close()
  }
}

export const register = Effect.fn("Antigravity.Plugin")(function* (
  ctx: Context,
  available: () => boolean,
  loadTools: NonNullable<TurnBackend["loadTools"]>,
) {
  const hasBinary = available()
  let discovered = hasBinary
    ? Option.getOrUndefined(Schema.decodeUnknownOption(StoredCatalog)(yield* ctx.storage.get(CATALOG_KEY)))
    : undefined
  const decodeLimits = (raw: unknown) => {
    const parsed = Schema.decodeUnknownOption(StoredLimits)(raw)
    return new Map<string, number>(
      Option.isSome(parsed) ? Object.entries(parsed.value).filter(([, size]) => Number.isFinite(size) && size > 0) : [],
    )
  }
  // Verified limits come from real turn usage_update events and always take precedence over
  // best-effort discovery probing. Each model is persisted under its own key so concurrent
  // Locations never overwrite each other's verified limits; legacy combined map stays readable.
  const verifiedLimits = new Map<string, { size: number; observed?: true }>(
    Array.from(decodeLimits(yield* ctx.storage.get(CONTEXT_LIMITS_KEY)), ([id, size]) => [id, { size }]),
  )
  const hydrateVerifiedLimits = (modelIDs: readonly string[]) =>
    Effect.forEach(
      modelIDs,
      (modelID) =>
        hydrateContextLimit(verifiedLimits, modelID, ctx.storage.get(contextLimitKey(modelID))).pipe(
          Effect.orElseSucceed(() => false),
        ),
      { concurrency: "unbounded" },
    ).pipe(Effect.map((changes) => changes.some(Boolean)))
  if (discovered?.models.length) yield* hydrateVerifiedLimits(discovered.models.map((model) => model.id))
  let probedLimits = decodeLimits(yield* ctx.storage.get(PROBED_LIMITS_KEY))
  const antigravityBackend: TurnBackend = {
    command: antigravityCommand,
    opencodeTools: "approval",
    async connect(command, cwd, client, signal, resume, servers) {
      if (!servers?.length) return connect(command, cwd, client, signal, resume, true)
      const { mkdir, writeFile, rm } = await import("node:fs/promises")
      const { homedir } = await import("node:os")
      const { join } = await import("node:path")
      const root = join(homedir(), ".gemini", "config", "agents")
      const name = "opencode-" + crypto.randomUUID()
      const directory = join(root, name)
      await mkdir(root, { recursive: true, mode: 0o700 })
      await mkdir(directory, { mode: 0o700 })
      try {
        await writeFile(
          join(directory, "agent.md"),
          `---
name: ${name}
description: OpenCode
mainAgent: true
subagent: false
hidden: true
excludeDefaultComponents: true
inheritCustomizations: false
tools: []
---
Use the opencode MCP server. Prefer execute for discovery and batched work. Follow the project's instructions and ask before destructive actions.`,
          { flag: "wx", mode: 0o600 },
        )
        return await connect([...command, "--agent", name], cwd, client, signal, resume, true, servers)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
    loadTools,
    resolve(models, model) {
      const routed = antigravityRoute(models, model)
      if (!routed) return
      const id = routed.catalogModelID
      const info = models.find((item) => item.providerID === model.providerID && item.id === id)
      return {
        modelID: routed.modelID,
        limit: info?.limit,
        cost: info?.cost,
        onContextLimit: (size) => {
          if (!Number.isFinite(size) || size < 1) return Effect.void
          const limit = Math.floor(size)
          const previous = verifiedLimits.get(id)
          verifiedLimits.set(id, { size: limit, observed: true })
          if (previous?.size === limit) return Effect.void
          return ctx.storage.set(contextLimitKey(id), limit).pipe(Effect.ignore, Effect.andThen(ctx.provider.reload()))
        },
      }
    },
    unavailable: (model) =>
      `Model ${model.id}${model.variant ? `#${model.variant}` : ""} is unavailable; check agy and its available models`,
    detectOutputError: antigravityOutputError,
  }
  yield* ctx.provider.transform((editor) => {
    const prices = editor.get(Provider.ID.google)?.models
    editor.add({
      turnBackend: antigravityBackend,
      info: { id: ID, name: "Google Antigravity", activation: "auto", package: "" },
      models: (discovered?.models ?? []).map((model) => ({
        ...Model.Info.default(ID, Model.ID.make(model.id)),
        modelID: Model.ID.make(model.modelID),
        name: model.name,
        cost: prices?.get(Model.ID.make(model.id))?.cost ?? [],
        variants: model.variants,
        limit: {
          context: effectiveContextLimit(
            model.id,
            verifiedLimits.get(model.id)?.size ?? probedLimits.get(model.id) ?? 0,
          ),
          output: 0,
        },
        capabilities: { tools: false, input: discovered?.image ? ["text", "image"] : ["text"], output: ["text"] },
      })),
    })
  })
  yield* Effect.suspend(() => {
    if (!available()) return Effect.fail(`${antigravityCommand[0]} not found on PATH`)
    return Effect.tryPromise({
      try: (signal) => discover(ctx.location.directory, signal),
      catch: (error) => (error instanceof Error ? error.message : String(error)),
    })
  }).pipe(
    // `agy` may be installed or signed in after OpenCode starts, so keep trying briefly on cold cache.
    Effect.retry({ schedule: Schedule.spaced("15 seconds"), times: discovered ? 0 : 7 }),
    Effect.flatMap((result) =>
      Effect.gen(function* () {
        const nextCatalog = { models: result.models, image: result.image }
        const catalogChanged = !isDeepStrictEqual(discovered, nextCatalog)
        discovered = nextCatalog
        const verifiedChanged = yield* hydrateVerifiedLimits(result.models.map((model) => model.id))
        const nextProbed = new Map<string, number>(
          result.models.flatMap(({ id }) => {
            const observed = result.limits[id]
            const size = Number.isFinite(observed) && observed > 0 ? observed : probedLimits.get(id)
            return size === undefined ? [] : [[id, size]]
          }),
        )
        const probedChanged = !isDeepStrictEqual(nextProbed, probedLimits)
        probedLimits = nextProbed
        yield* Effect.all([
          ctx.storage.set(CATALOG_KEY, nextCatalog).pipe(Effect.ignore),
          probedChanged
            ? ctx.storage.set(PROBED_LIMITS_KEY, Object.fromEntries(probedLimits)).pipe(Effect.ignore)
            : Effect.void,
        ])
        if (catalogChanged || probedChanged || verifiedChanged) yield* ctx.provider.reload()
      }),
    ),
    Effect.catch((error) =>
      Effect.logWarning("Antigravity models unavailable; check agy and agy acp --login", { error }),
    ),
    Effect.forkScoped,
  )
})
