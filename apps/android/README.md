# Chidabasa for Android

An app that shows Jiva's 3D world and runs a Liquid AI model **on the phone itself** as Jiva's mind.

## What happens on the phone

1. First start: a screen with two models, the one that fits the phone's memory marked "recommended":
   - **LFM3-1.7B** (`LiquidAI/LFM3-1.7B-GGUF`, Q4_K_M, 1.1 GB): the model the Chidabasa tests use. For phones
     with 6 GB of memory or more.
   - **LFM2.5-350M** (`LiquidAI/LFM2.5-350M-GGUF`, Q4_K_M, 229 MB): Liquid AI's smallest text model, for any phone.
   Tap one to download it from Hugging Face (progress, resumes if it stops). Or open the world without a model.
2. The app starts llama.cpp's `llama-server` on the phone with that model (CPU, 4 threads) and opens the world
   from it at 127.0.0.1. Nothing leaves the phone after the download.
3. If LFM3-1.7B can't start (not enough memory), the app goes back to the model screen with the reason, so
   you can pick LFM2.5-350M. Back button: leave, or change the model.

The world uses the "low" quality setting on phones (less grass, no glow effect) to keep it smooth.

## Build

The GitHub workflow `.github/workflows/chidabasa-apps.yml` builds the APK: it packs the world into
`app/src/main/assets/web` (`tools/package_web.py`), cross-compiles the latest llama.cpp release's
`llama-server` for arm64 with the NDK (`build_llama.sh`, a plain build and a faster one for phones with
dot-product instructions), and runs `gradle assembleRelease` (signed with a debug key).

By hand: Android SDK 35, NDK, JDK 17, Gradle 8.11, then the same three steps.

- Package `io.github.codervlsi.chidabasa`, minSdk 26 (Android 8), arm64 phones only.
- Java, Android framework views, no libraries.
