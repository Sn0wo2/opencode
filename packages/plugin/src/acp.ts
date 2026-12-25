import type { Client, McpServer, SessionConfigOption } from "@agentclientprotocol/sdk"
import { execFile, spawn } from "node:child_process"
import { Writable } from "node:stream"
import { Schema } from "effect"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import type { ProviderEditor } from "./effect/provider.js"
import type { TurnBackend } from "./turn.js"

export interface AcpOptions {
  readonly id: string
  readonly name?: string
  readonly command: readonly [string, ...string[]]
  readonly pricing?: string
  readonly opencodeTools?: boolean
  readonly loadTools?: TurnBackend["loadTools"]
}

const LegacyModels = Schema.Struct({
  currentModelId: Schema.String,
  availableModels: Schema.Array(Schema.Struct({ modelId: Schema.String, name: Schema.String })),
})
const decodeModels = Schema.decodeUnknownSync(LegacyModels)

function choices(option: SessionConfigOption | undefined) {
  if (option?.type !== "select") return []
  return option.options.flatMap((item) => ("options" in item ? item.options : [item]))
}

const CLOSE_TIMEOUT_MS = 2_000

export async function connect(
  command: readonly [string, ...string[]],
  cwd: string,
  client: Client,
  signal: AbortSignal,
  resume?: { sessionId: string; legacy?: boolean },
  preferLegacy = false,
  mcpServers: McpServer[] = [],
) {
  const { ClientSideConnection, ndJsonStream } = await import("@agentclientprotocol/sdk")
  signal.throwIfAborted()
  const child = spawn(command[0], command.slice(1), {
    cwd,
    stdio: ["pipe", "pipe", "ignore"],
    detached: process.platform !== "win32",
    windowsHide: true,
  })
  const exited = Promise.withResolvers<never>()
  const reaped = new Promise<void>((resolve) => child.once("close", () => resolve()))
  child.once("error", (cause) => exited.reject(new Error(`Cannot start ACP agent: ${cause.message}`)))
  child.once("exit", (code, signal) => exited.reject(new Error(`ACP agent exited (${code ?? signal})`)))
  // The child can exit while no request is outstanding.
  void exited.promise.catch(() => {})
  const stop = () => {
    child.stdin.destroy()
    child.stdout.destroy()
    if (!child.pid) return
    if (process.platform === "win32") {
      if (child.exitCode !== null || child.signalCode !== null) return
      execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, (error) => {
        if (error && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
      })
      return
    }
    // The detached group can still contain descendants after its leader exits.
    try {
      process.kill(-child.pid, "SIGKILL")
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error
    }
  }
  let closing: Promise<void> | undefined
  const close = () =>
    (closing ??= (async () => {
      stop()
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          reaped,
          new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              if (process.platform === "win32" && child.exitCode === null && child.signalCode === null) {
                child.kill("SIGKILL")
              }
              resolve()
            }, CLOSE_TIMEOUT_MS)
            timer.unref()
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    })())
  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      child.stdout.on("data", (chunk: Buffer) => controller.enqueue(chunk))
      child.stdout.once("end", () => controller.close())
      child.stdout.once("error", (error) => controller.error(error))
    },
    cancel() {
      child.stdout.removeAllListeners("data")
      child.stdout.removeAllListeners("end")
      child.stdout.removeAllListeners("error")
      child.stdout.destroy()
    },
  })
  const stream = ndJsonStream(Writable.toWeb(child.stdin), stdout, {
    maxMessageBytes: 16 * 1024 * 1024,
  })
  let promptWritten: (() => void) | undefined
  // The prompt frame's write is what tells a turn that setup notifications can no longer be told
  // apart from its own, so this marker must not depend on the opt-in trace.
  const connection = new ClientSideConnection(() => client, {
    ...stream,
    writable: new WritableStream({
      async write(message) {
        const written =
          message && "method" in message && message.method === "session/prompt" ? promptWritten : undefined
        const writer = stream.writable.getWriter()
        try {
          await writer.write(message)
        } finally {
          writer.releaseLock()
        }
        written?.()
      },
    }),
  })
  const rpc = <T>(request: Promise<T>) => Promise.race([exited.promise, request])
  const interrupt = () => stop()
  signal.addEventListener("abort", interrupt, { once: true })
  try {
    const initialized = await rpc(connection.initialize({ protocolVersion: 1, clientCapabilities: {} }))
    if (initialized.protocolVersion !== 1) throw new Error("ACP agent does not support ACP protocol version 1")
    if (mcpServers.length && !initialized.agentCapabilities?.mcpCapabilities?.http)
      throw new Error("ACP agent does not support HTTP MCP")
    const session = resume
      ? {
          ...(await rpc(
            initialized.agentCapabilities?.sessionCapabilities?.resume
              ? connection.resumeSession({ cwd, sessionId: resume.sessionId, mcpServers })
              : initialized.agentCapabilities?.loadSession
                ? connection.loadSession({ cwd, sessionId: resume.sessionId, mcpServers })
                : Promise.reject(new Error("ACP session cannot be restored: agent does not support resume or load")),
          )),
          sessionId: resume.sessionId,
        }
      : await rpc(connection.newSession({ cwd, mcpServers }))
    signal.throwIfAborted()
    const sessionId = session.sessionId
    const peer = {
      close,
      closed: Promise.race([connection.closed, reaped]),
      session,
      image: initialized.agentCapabilities?.promptCapabilities?.image === true,
      prompt: (prompt: Parameters<typeof connection.prompt>[0]["prompt"], written?: () => void) => {
        promptWritten = written
        return rpc(connection.prompt({ sessionId, prompt }))
      },
      cancel: () => rpc(connection.cancel({ sessionId })),
      setConfig: (configId: string, value: string) =>
        rpc(connection.setSessionConfigOption({ sessionId, configId, value })),
      extension: (method: string, params: Record<string, unknown>) =>
        rpc(connection.extMethod(method, { ...params, sessionId })),
      sessionId,
    }
    const option = session.configOptions?.find((entry) => entry.category === "model" || entry.id === "model")
    // agy publishes exact model/thinking-level combinations via the legacy model list.
    const published = "models" in session && session.models != null ? decodeModels(session.models) : undefined
    const hasNative = option?.type === "select"
    // Prefer the current negotiated capability over a stale checkpoint flag; rebuild when capabilities change.
    const legacy =
      (published !== undefined && preferLegacy) || (!hasNative && (published !== undefined || resume?.legacy === true))
    if (resume && resume.legacy !== undefined && resume.legacy !== legacy)
      throw new Error("ACP agent model selection capabilities changed since checkpoint")
    const nativeModels = choices(option).map((model) => ({ id: model.value, name: model.name }))
    const models =
      legacy && published
        ? published.availableModels.map((model) => ({ id: model.modelId, name: model.name }))
        : nativeModels
    if (preferLegacy && !resume && !models.length) throw new Error("ACP agent returned no selectable models")
    return {
      ...peer,
      models,
      legacy,
      select: async (id: string) => {
        if ((!resume || published) && !models.some((model) => model.id === id))
          throw new Error(`ACP agent does not offer model ${id}`)
        if (legacy) {
          await peer.extension("session/set_model", { modelId: id })
          return
        }
        if (option?.type !== "select") throw new Error("ACP agent did not advertise a model selector")
        const selected = await peer.setConfig(option.id, id)
        const model = selected.configOptions.find((entry) => entry.id === option.id)
        if (model?.type !== "select" || model.currentValue !== id)
          throw new Error(`ACP agent did not select model ${id}`)
      },
    }
  } catch (cause) {
    await close()
    if (signal.aborted) {
      if (signal.reason instanceof Error && signal.reason.name === "TimeoutError")
        throw new Error("ACP setup timed out", { cause: signal.reason })
      throw signal.reason
    }
    const detail = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`ACP setup failed: ${detail}`, { cause })
  } finally {
    signal.removeEventListener("abort", interrupt)
  }
}

export async function discover(options: AcpOptions, directory: string, signal: AbortSignal) {
  const providerID = Provider.ID.make(options.id)
  const command = options.command
  if (!options.id.trim() || !Array.isArray(command) || !command[0] || !command.every((arg) => typeof arg === "string"))
    throw new Error("ACP requires a provider ID and an executable command")
  const peer = await connect(
    command,
    directory,
    {
      sessionUpdate: () => {},
      requestPermission: () => ({ outcome: { outcome: "cancelled" } }),
    },
    AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  )
  const { models, image } = peer
  await peer.close()
  const selectable = models.length > 0
  const name = options.name ?? options.id
  const turnBackend: TurnBackend = {
    command,
    connect: (command, cwd, client, signal, resume, servers) =>
      connect(command, cwd, client, signal, resume, false, servers),
    opencodeTools: options.opencodeTools,
    loadTools: options.loadTools,
    resolve(available, ref) {
      const model = available.find((item) => item.providerID === providerID && item.id === ref.id)
      if (!model || (ref.variant && ref.variant !== "default")) return
      return { modelID: selectable ? (model.modelID ?? model.id) : undefined, limit: model.limit, cost: model.cost }
    },
  }
  return (editor: ProviderEditor) => {
    const prices = options.pricing ? editor.get(options.pricing)?.models : undefined
    editor.add({
      info: { id: providerID, name, activation: "auto", package: "" },
      turnBackend,
      models: (selectable ? models : [{ id: "default", name }]).map((item) => {
        const id = Model.ID.make(item.id)
        return {
          ...Model.Info.default(providerID, id),
          name: item.name,
          cost: prices?.get(id)?.cost ?? [],
          capabilities: { tools: false, input: image ? ["text", "image"] : ["text"], output: ["text"] },
        }
      }),
    })
  }
}
