#!/usr/bin/env bash
# Build the Android app (native + Flutter module) with the project toolchain.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck disable=SC1091
source tools/env.sh
cd android

TASKS=("$@")
if [ ${#TASKS[@]} -eq 0 ]; then
  TASKS=(:app:assembleDebug)
fi

# Flutter 3.50 asks for Gradle 9.3/AGP 9.1. The host is still on Gradle 8.13/
# AGP 8.7; the build works, so bypass only the version gate for now.
exec ./gradlew "${TASKS[@]}" -PskipDependencyChecks=true --console=plain
