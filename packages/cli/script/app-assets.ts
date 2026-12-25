import { existsSync } from "node:fs"
import path from "node:path"
import { promisify } from "node:util"
import { brotliCompress, brotliDecompress, constants } from "node:zlib"
import { AppArchive } from "../src/app-archive"
import { collectFiles } from "./files"

const DEFAULT_WEB_DIR = path.resolve(import.meta.dirname, "../../desktop/target/web")
const REQUIRED_WEB_ASSETS = ["index.html", "boot.js", "app.js", "app_bg.wasm"] as const

export async function buildAppArchive(channel: string, _version: string, options?: { skipBuild?: boolean }) {
  if (options?.skipBuild) return AppArchive.encode([])
  const explicit = process.env.OPENCODE_WEB_DIR?.trim()
  const root = explicit ? path.resolve(explicit) : DEFAULT_WEB_DIR
  if (!existsSync(root)) {
    throw new Error(
      `Rune Web bundle not found at ${root}. Build packages/desktop/apps/web (cd packages/desktop && pwsh scripts/web.ps1 -NoServe), set OPENCODE_WEB_DIR, or pass --skip-web-ui for a headless build.`,
    )
  }
  const missing = REQUIRED_WEB_ASSETS.filter((asset) => !existsSync(path.join(root, asset)))
  if (missing.length > 0) {
    throw new Error(
      `Rune Web bundle at ${root} is incomplete (missing ${missing.join(", ")}). Rebuild packages/desktop/apps/web or pass --skip-web-ui for a headless build.`,
    )
  }
  return AppArchive.encode(
    await Promise.all(
      (await collectFiles(root))
        .map((key) => key.replaceAll(path.sep, "/"))
        // Rune's web build writes `.br` sidecars alongside assets; skip them so we never double-compress.
        .filter((key) => !key.endsWith(".br") && !key.endsWith(".map") && key !== "SHA256SUMS")
        .toSorted()
        .map(async (key) => {
          const file = path.join(root, key)
          const body = await Bun.file(file).bytes()
          if (channel === "latest" && existsSync(file + ".br")) {
            const compressed = await Bun.file(file + ".br").bytes()
            const decoded = await promisify(brotliDecompress)(compressed).catch(() => undefined)
            if (decoded?.equals(body)) return [key, compressed] as const
          }
          const compressed = await promisify(brotliCompress)(body, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: channel === "latest" ? 11 : 6,
              [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
            },
          })
          return [key, compressed] as const
        }),
    ),
  )
}
