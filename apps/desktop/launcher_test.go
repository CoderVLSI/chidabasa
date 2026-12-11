package main

import (
	"archive/zip"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

var release = []ghAsset{
	{Name: "cudart-llama-bin-win-cuda-12.4-x64.zip"},
	{Name: "cudart-llama-bin-win-cuda-13.1-x64.zip"},
	{Name: "llama-b12001-bin-macos-arm64.tar.gz"},
	{Name: "llama-b12001-bin-ubuntu-x64.tar.gz"},
	{Name: "llama-b12001-bin-ubuntu-vulkan-x64.tar.gz"},
	{Name: "llama-b12001-bin-win-cpu-arm64.zip"},
	{Name: "llama-b12001-bin-win-cpu-x64.zip"},
	{Name: "llama-b12001-bin-win-cuda-12.4-x64.zip"},
	{Name: "llama-b12001-bin-win-cuda-13.1-x64.zip"},
	{Name: "llama-b12001-bin-win-hip-radeon-x64.zip"},
	{Name: "llama-b12001-bin-win-sycl-x64.zip"},
	{Name: "llama-b12001-bin-win-vulkan-x64.zip"},
	{Name: "llama-b12001-xcframework.zip"},
}

func names(a []ghAsset) string {
	var s []string
	for _, x := range a {
		s = append(s, x.Name)
	}
	return strings.Join(s, ",")
}

func TestPickAssets(t *testing.T) {
	cases := []struct{ os, arch, backend, want string }{
		{"windows", "amd64", "vulkan", "llama-b12001-bin-win-vulkan-x64.zip"},
		{"windows", "amd64", "cuda", "llama-b12001-bin-win-cuda-13.1-x64.zip,cudart-llama-bin-win-cuda-13.1-x64.zip"},
		{"windows", "amd64", "cpu", "llama-b12001-bin-win-cpu-x64.zip"},
		{"windows", "arm64", "vulkan", "llama-b12001-bin-win-cpu-arm64.zip"},
		{"linux", "amd64", "vulkan", "llama-b12001-bin-ubuntu-vulkan-x64.tar.gz"},
		{"linux", "amd64", "cpu", "llama-b12001-bin-ubuntu-x64.tar.gz"},
	}
	for _, c := range cases {
		got, err := pickAssets(release, c.os, c.arch, c.backend)
		if err != nil || names(got) != c.want {
			t.Errorf("%s/%s/%s: got %q, %v; want %q", c.os, c.arch, c.backend, names(got), err, c.want)
		}
	}
}

func TestPickRelease(t *testing.T) {
	rels := []ghRelease{
		{Tag: "v1.1.1", Assets: []ghAsset{{Name: "nightly-tag.txt"}}},
		{Tag: "b12001", Assets: release},
		{Tag: "b11000", Assets: release},
	}
	rel, picks, err := pickRelease(rels, "windows", "amd64", "vulkan")
	if err != nil || rel.Tag != "b12001" || names(picks) != "llama-b12001-bin-win-vulkan-x64.zip" {
		t.Fatalf("got %s %q %v", rel.Tag, names(picks), err)
	}
	if _, _, err := pickRelease(rels[2:], "windows", "amd64", "vulkan"); err == nil {
		t.Fatal("picked a build too old for LFM3")
	}
}

func TestDownloadResumes(t *testing.T) {
	body := strings.Repeat("0123456789", 300000)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if rg := r.Header.Get("Range"); rg != "" {
			from, _ := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(rg, "bytes="), "-"))
			w.Header().Set("Content-Length", strconv.Itoa(len(body)-from))
			w.WriteHeader(206)
			w.Write([]byte(body[from:]))
			return
		}
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		w.Write([]byte(body))
	}))
	defer srv.Close()
	dst := filepath.Join(t.TempDir(), "m.gguf")
	os.WriteFile(dst+".part", []byte(body[:1234567]), 0o644) // an earlier, broken download
	if err := download(context.Background(), srv.URL, dst); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(dst)
	if string(b) != body {
		t.Fatalf("resumed file differs: %d bytes", len(b))
	}
}

func TestExtractZipRefusesEscape(t *testing.T) {
	dir := t.TempDir()
	zp := filepath.Join(dir, "a.zip")
	f, _ := os.Create(zp)
	z := zip.NewWriter(f)
	w, _ := z.Create("build/bin/llama-server.exe")
	w.Write([]byte("exe"))
	z.Close()
	f.Close()
	out := filepath.Join(dir, "out")
	if err := extract(zp, out); err != nil {
		t.Fatal(err)
	}
	if findFile(out, "LLAMA-SERVER.EXE") == "" {
		t.Fatal("server not found after extract")
	}
	bad := filepath.Join(dir, "b.zip")
	f, _ = os.Create(bad)
	z = zip.NewWriter(f)
	w, _ = z.Create("../evil.txt")
	w.Write([]byte("x"))
	z.Close()
	f.Close()
	if err := extract(bad, out); err == nil {
		t.Fatal("zip with ../ path was unpacked")
	}
}

func TestEmbeddedWorld(t *testing.T) {
	dir := t.TempDir()
	if err := extractWeb(dir); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"index.html", "src/main.js", "src/look.js", "data/run1.json", "vendor/three/build/three.module.js"} {
		if _, err := os.Stat(filepath.Join(dir, f)); err != nil {
			t.Errorf("missing %s", f)
		}
	}
	page, _ := os.ReadFile(filepath.Join(dir, "index.html"))
	if strings.Contains(string(page), "cdn.jsdelivr.net/npm/three") {
		t.Error("page still loads Three.js from the internet")
	}
}
