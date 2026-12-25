#!/usr/bin/env bash
set -euo pipefail

dir=$1
name=$2
version=$3
if [[ "$name" == @me0wo/opencode-native ]]; then
  entry=native
  command=opencode-patcher-native
  description="Experimental OpenCode fork native client and JS server"
else
  entry=cli
  command=opencode-patcher
  description="OpenCode fork JS bundle"
fi
mkdir -p "$dir/bin"
cp .github/fork/cli.mjs "$dir/bin/$entry.mjs"
jq --arg name "$name" --arg version "$version" --arg description "$description" \
  --arg command "$command" --arg bin "bin/$entry.mjs" '
  {
    name: $name, version: $version, description: $description, license: "MIT",
    engines: {node: ">=26.4.0"},
    bin: {($command): $bin}, files: ["bin/"],
    optionalDependencies: map(select(.enabled)) | map({key: ($name + "-" + .target), value: $version}) | from_entries,
    repository: {type: "git", url: "git+https://github.com/Sn0wo2/opencode.git"},
    publishConfig: {access: "public"}
  }
' .github/fork/targets.json > "$dir/package.json"
