export * as CodeModePrompt from "./prompt.js"

import type { Snapshot } from "../tool.js"

export const tools = (snapshot: Snapshot, template: string | undefined): Snapshot =>
  template === undefined
    ? snapshot
    : {
        ...snapshot,
        definitions: snapshot.definitions.map((tool) =>
          tool.name === "execute"
            ? { ...tool, description: template.replaceAll("${default}", () => tool.description) }
            : tool,
        ),
      }

export const catalog = (template: string, fallback: string, search: string, tools: readonly string[]) =>
  (template.includes("${tools}") ? template : `${template}\n\n\${tools}`).replace(
    /\$\{(default|search|tools)\}/g,
    (_, key) => (key === "default" ? fallback : key === "search" ? search : tools.join("\n")),
  )
