#!/usr/bin/env bash
# Compila o APK do PLAYVOICE 2.0 sem Gradle: aapt2 + javac + d8 + zipalign + apksigner.
# Reutiliza a toolchain do sensiths-apk (JDK, SDK 35, debug.keystore).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
TOOLS="${TOOLS_DIR:-$ROOT/../sensiths-apk/tools}"
if [ ! -d "$TOOLS/android-sdk" ]; then
  echo "ERRO: toolchain não encontrada em $TOOLS" >&2
  exit 1
fi
export JAVA_HOME="$TOOLS/jdk"
export PATH="$JAVA_HOME/bin:$PATH"
BT="$TOOLS/android-sdk/build-tools/35.0.0"
ANDROID_JAR="$TOOLS/android-sdk/platforms/android-35/android.jar"
WORK="$ROOT/build-android"
rm -rf "$WORK"
mkdir -p "$WORK/assets/www" "$WORK/classes" "$WORK/dex" "$WORK/gen"

# 1) Build web -> assets/www (o app roda de https://localhost no WebView)
(cd "$ROOT" && npm run build)
cp -r "$ROOT/dist/." "$WORK/assets/www/"
# Imagens de exemplo do projeto original não são mais referenciadas
rm -rf "$WORK/assets/www/src"

# 2) Recursos + manifesto + assets
"$BT/aapt2" compile --dir "$ROOT/android/res" -o "$WORK/compiled-res.zip"
"$BT/aapt2" link \
  -I "$ANDROID_JAR" \
  --manifest "$ROOT/android/AndroidManifest.xml" \
  -A "$WORK/assets" \
  --java "$WORK/gen" \
  -o "$WORK/unsigned-no-dex.apk" \
  "$WORK/compiled-res.zip"

# 3) Java -> dex
find "$ROOT/android/src" -name '*.java' > "$WORK/sources.txt"
javac -encoding UTF-8 --release 11 -cp "$ANDROID_JAR" -d "$WORK/classes" @"$WORK/sources.txt"
"$BT/d8" --lib "$ANDROID_JAR" --min-api 26 --output "$WORK/dex" \
  $(find "$WORK/classes" -name '*.class')

# 4) Junta, alinha e assina (chave debug dos outros apps dele)
cp "$WORK/unsigned-no-dex.apk" "$WORK/unsigned.apk"
(cd "$WORK/dex" && zip -q "$WORK/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
mkdir -p "$ROOT/out"
"$BT/apksigner" sign --ks "$TOOLS/debug.keystore" --ks-pass pass:android --key-pass pass:android \
  --out "$ROOT/out/PLAYVOICE-2.0.apk" "$WORK/aligned.apk"
echo "APK: $ROOT/out/PLAYVOICE-2.0.apk"
ls -lh "$ROOT/out/PLAYVOICE-2.0.apk"
