import { Option, Schema } from "effect"

declare const OPENCODE_VERSION: string
declare const OPENCODE_CHANNEL: string
declare const OPENCODE_ARTIFACT: string
declare const OPENCODE_RELEASE_HIGHLIGHTS: string
declare const OPENCODE_PACKAGE_NAME: string | undefined
declare const OPENCODE_CLI_NAME: string | undefined

const version = typeof OPENCODE_VERSION === "string" ? OPENCODE_VERSION : "local"
const channel = typeof OPENCODE_CHANNEL === "string" ? OPENCODE_CHANNEL : "local"
// Bun runs report the upstream artifact; Node runs carry their runtime in it, so headers follow
// the process actually serving requests rather than the packaging flavor.
const bun = typeof process.versions.bun === "string"
const artifact = (typeof OPENCODE_ARTIFACT === "string" ? OPENCODE_ARTIFACT : "cli").replace(
  /-node$/,
  bun ? "" : "-node",
)
const packageName = typeof OPENCODE_PACKAGE_NAME === "string" ? OPENCODE_PACKAGE_NAME : undefined
const cliName = typeof OPENCODE_CLI_NAME === "string" ? OPENCODE_CLI_NAME : "opencode"
// Stable release builds embed the release notes' Highlights; every other build has none.
const highlights =
  typeof OPENCODE_RELEASE_HIGHLIGHTS === "string"
    ? Option.getOrElse(
        Schema.decodeUnknownOption(
          Schema.fromJsonString(Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String }))),
        )(OPENCODE_RELEASE_HIGHLIGHTS),
        () => [],
      )
    : []

export {
  version as OPENCODE_VERSION,
  channel as OPENCODE_CHANNEL,
  artifact as OPENCODE_ARTIFACT,
  highlights as OPENCODE_HIGHLIGHTS,
  packageName as OPENCODE_PACKAGE_NAME,
  cliName as OPENCODE_CLI_NAME,
}
export const OPENCODE_LOCAL = channel === "local"
