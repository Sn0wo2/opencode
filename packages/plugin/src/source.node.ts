import { readFileSync, statSync } from "node:fs"
import { registerHooks } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { transform } from "sucrase"
import { localSource, realSourceURL } from "./source.js"
import { missingPackageTarget } from "./source.package.js"
import { Host } from "./host.js"

let generation = Date.now()

function moduleFormat(file: string) {
  if (file.endsWith(".mts")) return "module"
  if (file.endsWith(".cts")) return "commonjs"
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    try {
      return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).type === "module" ? "module" : "commonjs"
    } catch {
      if (path.dirname(dir) === dir) return "commonjs"
    }
  }
}

// Plugin graphs are authored against Bun, so `bun:` imports must resolve to Node equivalents.
const SHIM_SCHEME = "opencode-bun-shim:"
const SQLITE_SHIM = `import { DatabaseSync } from "node:sqlite"
class Database {
  #db
  #cache = new Map()
  constructor(path, options) { this.#db = new DatabaseSync(path ?? ":memory:", options ?? {}) }
  query(sql) { return this.#cache.get(sql) ?? this.#cache.set(sql, this.#db.prepare(sql)).get(sql) }
  prepare(sql) { return this.#db.prepare(sql) }
  run(sql, ...params) { return this.#db.run(sql, ...params) }
  exec(sql) { this.#db.exec(sql); return this }
  close() { return this.#db.close() }
  get isTransaction() { return this.#db.isTransaction }
  transaction(fn) {
    return (...args) => {
      this.exec("begin")
      try {
        const result = fn(...args)
        this.exec("commit")
        return result
      } catch (error) {
        this.exec("rollback")
        throw error
      }
    }
  }
}
export { Database, DatabaseSync as Statement }`

export async function prepareSource(entrypoint: string, track: (file: string, directory?: boolean) => void) {
  const version = String(++generation)
  const fresh = (specifier: string | URL) => {
    const url = new URL(specifier)
    url.searchParams.set("__opencode_reload", version)
    return url.href
  }
  const hook = registerHooks?.({
    resolve(specifier, context, nextResolve) {
      if (!context.parentURL || new URL(context.parentURL).searchParams.get("__opencode_reload") !== version)
        return nextResolve(specifier, context)
      if (specifier.startsWith("bun:")) return { url: SHIM_SCHEME + specifier, shortCircuit: true }
      const relative = specifier.startsWith("./") || specifier.startsWith("../")
      const local = relative
        ? new URL(specifier, context.parentURL)
        : localSource(specifier, path.dirname(fileURLToPath(context.parentURL)))
      const requested = local && fileURLToPath(local)
      const external = requested?.split(path.sep).includes("node_modules")
      const target = local && !external ? realSourceURL(local) : local
      const next =
        !target || target === local
          ? specifier
          : context.conditions.includes("require")
            ? fileURLToPath(target)
            : target.href
      const resolved = (() => {
        try {
          return nextResolve(next, context)
        } catch (error) {
          if (relative) {
            const stem = specifier.replace(/\.(?:c|m)?jsx?$/, "")
            if (!/\.[cm]?tsx?$/.test(stem))
              for (const extension of [".ts", ".cts", ".mts", "/index.ts", "/index.cts", "/index.mts"]) {
                try {
                  return nextResolve(stem + extension, context)
                } catch {}
              }
          }
          if (!external) {
            const target = local
              ? path.dirname(fileURLToPath(local))
              : missingPackageTarget(specifier, fileURLToPath(context.parentURL))
            if (target) track(target, true)
          }
          throw error
        }
      })()
      if (!resolved.url.startsWith("file:")) return resolved
      const file = fileURLToPath(resolved.url)
      if (external || file.split(path.sep).includes("node_modules"))
        return /\.[cm]?ts$/.test(file) ? { ...resolved, url: fresh(resolved.url) } : resolved
      if (requested && target && target !== local)
        track(requested, statSync(fileURLToPath(target), { throwIfNoEntry: false })?.isDirectory())
      track(file)
      return { ...resolved, url: fresh(resolved.url) }
    },
    load(url, context, nextLoad) {
      if (url.startsWith(SHIM_SCHEME)) {
        const specifier = url.slice(SHIM_SCHEME.length)
        const source = specifier === "bun:sqlite" ? SQLITE_SHIM : undefined
        if (!source)
          throw new Error(`Plugin imported "${specifier}", which is a Bun-only module with no Node.js equivalent`)
        return { format: "module", source, shortCircuit: true }
      }
      const parsed = new URL(url)
      if (!parsed.protocol.startsWith("file:") || parsed.searchParams.get("__opencode_reload") !== version)
        return nextLoad(url, context)
      const file = fileURLToPath(parsed)
      if (!/\.[cm]?ts$/.test(file)) return nextLoad(url, context)
      const commonjs = moduleFormat(file) === "commonjs"
      const { code } = transform(readFileSync(file, "utf8"), {
        transforms: commonjs ? ["typescript", "imports"] : ["typescript"],
        preserveDynamicImport: true,
        filePath: file,
      })
      return { format: commonjs ? "commonjs" : "module", source: code, shortCircuit: true }
    },
  })
  // Resolve from disk so a retargeted symlink bypasses Node's cached ESM realpath lookup.
  const entry = realSourceURL(new URL(entrypoint))
  track(fileURLToPath(entry))
  const specifier = fresh(entry)
  return { version: specifier, load: () => Host.load(specifier), dispose: () => hook?.deregister?.() }
}
