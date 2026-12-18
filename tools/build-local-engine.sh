#!/usr/bin/env bash
# Build the local Host edition engine closure and AAR (M4-01).
#
#   tools/build-local-engine.sh [--archive FILE] [--abis arm64-v8a,x86_64]
#
# Stages pinned Node.js 24 mobile libs, rootfs.bundle, self-signed companion and
# closure.json, then builds :engine:assembleRelease and copies the AAR to
# android/build/local-engine/engine.aar. Never prints or stores a launch token.
set -euo pipefail
cd "$(dirname "$0")/.."
source tools/env.sh
node scripts/build-local-engine.mjs "$@"
(
  cd android
  ./gradlew :engine:assembleRelease -PskipDependencyChecks=true --console=plain
)
mkdir -p android/build/local-engine
cp android/engine/build/outputs/aar/engine-release.aar android/build/local-engine/engine.aar
sha256sum android/build/local-engine/engine.aar
ls -lh android/build/local-engine/engine.aar
node - <<'NODE'
const fs = require('node:fs')
const closure = JSON.parse(fs.readFileSync('android/app/src/main/assets/local-engine/closure.json', 'utf8'))
process.stdout.write(JSON.stringify({
  engineAssets: {
    engineAar: 'local-engine/engine.aar',
    rootfsBundle: closure.rootfsBundle,
    companions: closure.companions,
    abis: closure.abis,
  },
  releaseId: closure.releaseId,
  runtimeClosureHash: closure.runtimeClosureHash,
}, null, 2) + '\n')
NODE
