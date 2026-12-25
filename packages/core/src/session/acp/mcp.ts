import type { McpServer } from "@agentclientprotocol/sdk"
import type { CallToolResult, Tool as McpTool } from "@modelcontextprotocol/server"
import { isDeepStrictEqual } from "node:util"
import { ByteSize, Effect, Exit, Scope } from "effect"
import { HttpIncomingMessage, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import type { Tool } from "../../tool.js"

export async function serveTools(definitions: Tool.Snapshot["definitions"]) {
  const [{ createServer }, { createMcpHandler, Server }, NodeHttpServer] = await Promise.all([
    import("node:http"),
    import("@modelcontextprotocol/server"),
    import("@effect/platform-node/NodeHttpServer"),
  ])
  const tools = definitions.map(
    ({ name, description, inputSchema }): McpTool => ({
      name,
      description:
        name === "execute"
          ? "Prefer OpenCode tools. Run JavaScript in code. Discover tools with return search('query') or return search({namespace:'name'}). Use exact paths and signatures, await calls, batch independent work, and return only relevant results. No imports or timers."
          : description,
      inputSchema: inputSchema as McpTool["inputSchema"],
    }),
  )
  type Invocation = Omit<Parameters<Tool.Snapshot["execute"]>[0], "call">
  let active:
    | {
        snapshot: Tool.Snapshot
        context: Invocation
        approvalRequired: boolean
        signal: AbortSignal
        run: typeof Effect.runPromise
      }
    | undefined
  const approvals = new Map<string, { name: string; input: unknown }>()
  const handler = createMcpHandler(({ requestInfo }) => {
    const server = new Server({ name: "opencode", version: "1.0.0" }, { capabilities: { tools: {} } })
    server.setRequestHandler("tools/list", async () => ({ tools }))
    server.setRequestHandler("tools/call", async ({ params }): Promise<CallToolResult> => {
      if (!active || !tools.some((tool) => tool.name === params.name)) throw new Error("Tool unavailable")
      const { snapshot, context, signal, run } = active
      const input = params.arguments ?? {}
      const id = active.approvalRequired
        ? approvals.entries().find(([, call]) => call.name === params.name && isDeepStrictEqual(call.input, input))?.[0]
        : crypto.randomUUID()
      if (!id) throw new Error("Missing ACP permission for tool call")
      approvals.delete(id)
      const result = await run(
        snapshot.execute({
          ...context,
          call: { type: "tool-call", name: params.name, id, input },
        }),
        { signal: requestInfo ? AbortSignal.any([signal, requestInfo.signal]) : signal },
      )
      return {
        content: result.content.map((part) => {
          if (part.type === "text") return part
          if (part.mime.startsWith("image/") && part.uri.startsWith("data:") && part.uri.includes(";base64,"))
            return { type: "image" as const, mimeType: part.mime, data: part.uri.slice(part.uri.indexOf(",") + 1) }
          return { type: "text" as const, text: part.uri }
        }),
      }
    })
    return server
  })
  const token = `Bearer ${crypto.randomUUID()}`
  const scope = Scope.makeUnsafe()
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void))
  const url = await Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.promise(() => handler.close()))
      const listener = yield* NodeHttpServer.make(createServer, {
        host: "127.0.0.1",
        port: 0,
        gracefulShutdownTimeout: 0,
      })
      yield* listener.serve(
        Effect.gen(function* () {
          const req = yield* HttpServerRequest.HttpServerRequest
          if (req.headers.authorization !== token || req.headers.origin || req.url !== "/mcp")
            return HttpServerResponse.empty({ status: 403 })
          if (req.method !== "POST") return HttpServerResponse.empty({ status: 405 })
          const request = yield* HttpServerRequest.toWeb(req, { signal: yield* Effect.abortSignal })
          return HttpServerResponse.fromWeb(yield* Effect.promise(() => handler.fetch(request)))
        }).pipe(Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.mebibytes(16))),
      )
      return HttpServer.formatAddress(listener.address) + "/mcp"
    }).pipe(Scope.provide(scope), Effect.onError(() => Scope.close(scope, Exit.void))),
  )
  const config: McpServer = { type: "http", name: "opencode", url, headers: [{ name: "Authorization", value: token }] }
  return {
    definitions,
    bind(turn?: typeof active) {
      approvals.clear()
      active = turn
    },
    approve(id: string, name: string, input: unknown) {
      if (!active || active.signal.aborted || !tools.some((tool) => tool.name === name)) return false
      approvals.set(id, { name, input })
      return true
    },
    config,
    close() {
      active = undefined
      return close()
    },
  }
}
