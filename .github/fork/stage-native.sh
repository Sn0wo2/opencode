#!/usr/bin/env bash
set -euo pipefail

mkdir -p "$1/bin"
cp .github/fork/native.mjs "$1/bin/native.mjs"
jq -n --arg dependency "${3:-$2}" --arg version "$2" '{name: "@me0wo/opencode-native", version: $version, description: "Experimental OpenCode fork native client and bundled server", license: "MIT", bin: {"opencode-patcher-native": "bin/native.mjs"}, files: ["bin/"], optionalDependencies: {"@me0wo/opencode-native-linux-x64": $dependency, "@me0wo/opencode-native-linux-arm64": $dependency, "@me0wo/opencode-native-darwin-arm64": $dependency, "@me0wo/opencode-native-darwin-x64": $dependency, "@me0wo/opencode-native-windows-x64": $dependency, "@me0wo/opencode-native-windows-arm64": $dependency}, repository: {type: "git", url: "git+https://github.com/Sn0wo2/opencode.git"}, publishConfig: {access: "public"}}' > "$1/package.json"
