#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import path from "node:path"

const require = createRequire(import.meta.url)
const windows = process.platform === "win32"
const target = `${windows ? "windows" : process.platform}-${process.arch}`
let manifest
try {
  manifest = require.resolve(`@me0wo/opencode-native-${target}/package.json`)
} catch {
  console.error(`@me0wo/opencode-native: no binary available for ${target}`)
  process.exit(1)
}
const { status, signal, error } = spawnSync(
  path.join(path.dirname(manifest), windows ? "opencode-native.exe" : "opencode-native"),
  process.argv.slice(2),
  { stdio: "inherit" },
)
if (error) console.error(error.message)
if (signal) process.kill(process.pid, signal)
else process.exitCode = status ?? 1
