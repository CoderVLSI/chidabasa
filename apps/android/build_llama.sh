#!/usr/bin/env bash
# Cross-compile llama.cpp's llama-server for 64-bit Android phones, twice:
#   libllama_server.so     any arm64 phone (armv8-a)
#   libllama_server_dp.so  phones with the dot-product instructions (most since 2019), faster
# The app picks one at run time from /proc/cpuinfo. Usage:
#   ANDROID_NDK=/path/to/ndk ./build_llama.sh /path/to/llama.cpp app/src/main/jniLibs
set -euo pipefail
SRC="$(cd "$1" && pwd)"; OUT="$2"
NDK="${ANDROID_NDK:-${ANDROID_NDK_LATEST_HOME:-}}"
[ -d "$NDK" ] || { echo "Set ANDROID_NDK to the Android NDK folder"; exit 1; }
mkdir -p "$OUT/arm64-v8a"
STRIP="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip"
build() {
  local name="$1" march="$2" dir="$SRC/build-android-$1"
  cmake -S "$SRC" -B "$dir" \
    -DCMAKE_TOOLCHAIN_FILE="$NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-26 -DANDROID_STL=c++_static \
    -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
    -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DGGML_LLAMAFILE=ON \
    -DLLAMA_CURL=OFF -DLLAMA_OPENSSL=OFF \
    -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_TOOLS=ON -DLLAMA_BUILD_SERVER=ON \
    -DCMAKE_C_FLAGS="-march=$march" -DCMAKE_CXX_FLAGS="-march=$march"
  cmake --build "$dir" --target llama-server -j "$(nproc)"
  cp "$dir/bin/llama-server" "$OUT/arm64-v8a/$name.so"
  "$STRIP" "$OUT/arm64-v8a/$name.so"
  file "$OUT/arm64-v8a/$name.so" || true
}
build libllama_server armv8-a
build libllama_server_dp armv8.2-a+dotprod+fp16
ls -l "$OUT/arm64-v8a"
