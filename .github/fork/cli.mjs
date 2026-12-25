#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const native = path.basename(import.meta.filename) === "native.mjs"
const windows = process.platform === "win32"
const target = `${windows ? "windows" : process.platform}-${process.arch}`
const current = process.versions.bun ? "bun" : "node"
const bunGlobal = /[/\\]install[/\\]global[/\\]node_modules[/\\]/.test(import.meta.url)
const runtime = process.env.OPENCODE_RUNTIME || (bunGlobal ? "bun" : current)
if (runtime !== "node" && runtime !== "bun") {
  console.error("OPENCODE_RUNTIME must be node or bun")
  process.exit(1)
}
const bunBin = process.env.BUN_INSTALL && path.join(process.env.BUN_INSTALL, "bin", windows ? "bun.exe" : "bun")
const executable =
  runtime === current ? process.execPath : runtime === "bun" && bunBin && existsSync(bunBin) ? bunBin : runtime
const require = createRequire(import.meta.url)
const args = process.argv.slice(2)
let program = executable
try {
  const manifest = native && require.resolve(`@me0wo/opencode-native-${target}/package.json`)
  if (manifest) program = path.join(path.dirname(manifest), windows ? "opencode-native.exe" : "opencode-native")
  if (!native || !process.env.OPENCODE_TS_BIN) {
    const backend = manifest ? createRequire(manifest) : require
    const entry = backend.resolve(`@me0wo/opencode-${target}/opencode.mjs`)
    const prefix =
      runtime === "bun"
        ? [entry]
        : ["--experimental-ffi", "--use-system-ca", "--disable-warning=ExperimentalWarning", entry]
    if (native) process.env.OPENCODE_FORK_JS_COMMAND = JSON.stringify([executable, prefix])
    else args.unshift(...prefix)
  }
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
const { status, signal, error } = spawnSync(program, args, { stdio: "inherit" })
if (error) console.error(error.message)
if (signal) process.kill(process.pid, signal)
else process.exitCode = error ? 1 : (status ?? 1)
