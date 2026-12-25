#!/usr/bin/env bash
set -euo pipefail

name="opencode-native-$OPENCODE_TARGET"
platform="$PWD/out/me0wo-$name-$OPENCODE_VERSION.tgz"
packages=("$platform")
if [[ -n "${JS_ATTEMPT:-}" ]]; then
  packages+=("$PWD/dist/me0wo-opencode-$OPENCODE_TARGET-$OPENCODE_VERSION.tgz")
fi
smoke=$(mktemp -d)
trap 'cd /; rm -rf "$smoke"' EXIT
mkdir -p "$smoke/home"
bash .github/fork/stage-launcher.sh "$smoke/wrapper" @me0wo/opencode-native "$OPENCODE_VERSION"
cd "$smoke"
printf '%s\n' '{"private":true}' > package.json
npm pack ./wrapper --pack-destination .
npm install --fetch-retries=5 --ignore-scripts --no-audit --no-fund \
  "./me0wo-opencode-native-$OPENCODE_VERSION.tgz" "${packages[@]}"
test ! -e node_modules/.bin/opencode-native
test ! -e node_modules/.bin/opencode-native.cmd
test ! -e node_modules/.bin/opencode-native.ps1
export HOME="$PWD/home"
export XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache"
export XDG_DATA_HOME="$HOME/data" XDG_STATE_HOME="$HOME/state"
unset OPENCODE_TS_BIN
if [[ "$RUNNER_OS" == Windows ]]; then
  USERPROFILE="$(cygpath -w "$HOME")"
  export USERPROFILE
  export APPDATA="$USERPROFILE/AppData/Roaming" LOCALAPPDATA="$USERPROFILE/AppData/Local"
fi
cd home
[[ $(../node_modules/.bin/opencode-patcher-native --version) == "opencode-native v$OPENCODE_VERSION" ]]
../node_modules/.bin/opencode-patcher-native --help >/dev/null
for runtime in node bun; do
  OPENCODE_RUNTIME="$runtime" MSYS2_ARG_CONV_EXCL=/api/info ../node_modules/.bin/opencode-patcher-native api --standalone GET /api/info |
    jq -e --arg version "${OPENCODE_VERSION%%-*}" '.version == $version and .pid > 0'
done
