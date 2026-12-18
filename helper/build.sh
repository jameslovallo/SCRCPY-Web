#!/usr/bin/env bash
# Build the on-device app helper DEX from helper/src.
#
# Requirements:
#   - JDK 8 or newer (javac on PATH, or set JAVA_HOME)
#   - Android SDK build-tools (d8 on PATH, or set ANDROID_HOME)
#   - Android platform android.jar (from ANDROID_HOME, or set ANDROID_JAR)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE_DIR="$ROOT/helper/src"
OUTPUT="$ROOT/public/adb-app-helper.dex"
BUILD_DIR="${TMPDIR:-/tmp}/scrcpyweb-app-helper-build"

JAVAC="${JAVAC:-}"
if [[ -z "$JAVAC" ]]; then
  if [[ -n "${JAVA_HOME:-}" && -x "$JAVA_HOME/bin/javac" ]]; then
    JAVAC="$JAVA_HOME/bin/javac"
  else
    JAVAC="$(command -v javac || true)"
  fi
fi
if [[ -z "$JAVAC" ]]; then
  echo "error: javac not found. Install a JDK or set JAVA_HOME." >&2
  exit 1
fi

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"

ANDROID_JAR="${ANDROID_JAR:-}"
if [[ -z "$ANDROID_JAR" && -n "$SDK_ROOT" ]]; then
  ANDROID_JAR="$(find "$SDK_ROOT/platforms" -maxdepth 2 -name android.jar 2>/dev/null | sort -V | tail -n 1 || true)"
fi
if [[ -z "$ANDROID_JAR" || ! -f "$ANDROID_JAR" ]]; then
  echo "error: android.jar not found. Set ANDROID_HOME or ANDROID_JAR." >&2
  exit 1
fi

D8="${D8:-}"
if [[ -z "$D8" ]]; then
  if command -v d8 >/dev/null 2>&1; then
    D8="$(command -v d8)"
  elif [[ -n "$SDK_ROOT" ]]; then
    D8="$(find "$SDK_ROOT/build-tools" -maxdepth 2 -type f -name d8 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
fi
if [[ -z "$D8" || ! -x "$D8" ]]; then
  echo "error: d8 not found. Install Android SDK build-tools or set D8." >&2
  exit 1
fi

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/classes" "$BUILD_DIR/dex"

mapfile -t SOURCES < <(find "$SOURCE_DIR" -name '*.java' -print | sort)
if [[ ${#SOURCES[@]} -eq 0 ]]; then
  echo "error: no Java sources found in $SOURCE_DIR" >&2
  exit 1
fi

"$JAVAC" -source 8 -target 8 -Xlint:-options \
  -classpath "$ANDROID_JAR" \
  -d "$BUILD_DIR/classes" \
  "${SOURCES[@]}"

mapfile -t CLASSES < <(find "$BUILD_DIR/classes" -name '*.class' -print | sort)
"$D8" --min-api 21 --lib "$ANDROID_JAR" --output "$BUILD_DIR/dex" "${CLASSES[@]}"

mkdir -p "$(dirname "$OUTPUT")"
cp "$BUILD_DIR/dex/classes.dex" "$OUTPUT"
echo "Built $OUTPUT ($(wc -c < "$OUTPUT") bytes)"
