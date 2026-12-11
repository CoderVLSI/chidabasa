#!/usr/bin/env bash
# Build the PC launcher: packs the world (with Three.js) into the program and makes
# dist/Chidabasa.exe (Windows) and dist/chidabasa-linux (Linux, for testing).
# Needs Go 1.22+, Python 3 and node_modules/three (npm install three@0.187.0) at THREE_DIR.
set -euo pipefail
cd "$(dirname "$0")"
THREE_DIR="${THREE_DIR:-../../node_modules/three}"
python3 ../../tools/package_web.py "$THREE_DIR" web
go vet ./...
go test ./...
mkdir -p dist
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o dist/Chidabasa.exe .
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o dist/chidabasa-linux .
ls -l dist
