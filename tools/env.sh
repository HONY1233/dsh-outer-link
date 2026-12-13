#!/usr/bin/env bash
# Shared WSL toolchain environment. Source this file; do not execute it.
# The tools live outside PATH so other shells are not surprised by them.
export DSH_TOOLING="${DSH_TOOLING:-/home/user/Zcode/.tooling}"
export JAVA_HOME="$DSH_TOOLING/jdk-21.0.2"
export ANDROID_HOME="$DSH_TOOLING/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export FLUTTER_HOME="$DSH_TOOLING/flutter"
export GO_HOME="$DSH_TOOLING/go"
export PATH="$FLUTTER_HOME/bin:$GO_HOME/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

# Google storage is unreliable from this WSL network; the mirror serves the same
# releases. Override either variable when a direct connection is faster.
export FLUTTER_STORAGE_BASE_URL="${FLUTTER_STORAGE_BASE_URL:-https://storage.flutter-io.cn}"
export PUB_HOSTED_URL="${PUB_HOSTED_URL:-https://pub.flutter-io.cn}"
export GOPROXY="${GOPROXY:-https://goproxy.cn,direct}"
