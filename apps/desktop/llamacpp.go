package main

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
)

var releasesURL = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=30"

// LFM3 needs a llama.cpp from build b11960 (2026) or newer.
const minLlamaBuild = 11960

type ghAsset struct {
	Name string `json:"name"`
	URL  string `json:"browser_download_url"`
}
type ghRelease struct {
	Tag    string    `json:"tag_name"`
	Draft  bool      `json:"draft"`
	Assets []ghAsset `json:"assets"`
}

func serverName() string {
	if runtime.GOOS == "windows" {
		return "llama-server.exe"
	}
	return "llama-server"
}

// findOrInstallLlama returns a llama-server inside dir, downloading the latest official
// llama.cpp release for this computer first when there is none.
func findOrInstallLlama(ctx context.Context, dir, backend string) (string, error) {
	if p := findFile(dir, serverName()); p != "" {
		return p, nil
	}
	fmt.Println("\nGetting llama.cpp (the program that runs the model) from its official GitHub releases…")
	// The newest release that has a build for this computer. (Some releases carry no programs,
	// only a version note, so "latest" alone is not enough.)
	req, _ := http.NewRequestWithContext(ctx, "GET", releasesURL, nil)
	req.Header.Set("User-Agent", "chidabasa-launcher")
	req.Header.Set("Accept", "application/vnd.github+json")
	if tok := os.Getenv("GITHUB_TOKEN"); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	var rel ghRelease
	var picks []ghAsset
	rels, err := fetchReleases(req)
	if err == nil {
		rel, picks, err = pickRelease(rels, runtime.GOOS, runtime.GOARCH, backend)
	}
	if err != nil {
		// GitHub limits how often one address may ask; fall back to a release we know works.
		fb, ok := pinnedRelease(runtime.GOOS, runtime.GOARCH, backend)
		if !ok {
			return "", err
		}
		fmt.Printf("Could not list llama.cpp releases (%v); using %s.\n", err, fb.Tag)
		rel, picks = fb, fb.Assets
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	for _, a := range picks {
		fmt.Printf("%s: %s\n", rel.Tag, a.Name)
		arch := filepath.Join(dir, a.Name)
		if err := download(ctx, a.URL, arch); err != nil {
			return "", err
		}
		if err := extract(arch, dir); err != nil {
			return "", fmt.Errorf("unpacking %s: %w", a.Name, err)
		}
		os.Remove(arch)
	}
	p := findFile(dir, serverName())
	if p == "" {
		return "", errors.New("llama-server was not in the download")
	}
	if runtime.GOOS != "windows" {
		os.Chmod(p, 0o755)
	}
	// DLLs (Windows) and .so files sit next to llama-server in the release, so run it from there.
	return p, nil
}

func fetchReleases(req *http.Request) ([]ghRelease, error) {
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return nil, fmt.Errorf("GitHub answered %s", r.Status)
	}
	var rels []ghRelease
	err = json.NewDecoder(r.Body).Decode(&rels)
	return rels, err
}

// pinnedRelease is llama.cpp b13171 (December 2026), checked with LFM3 on Windows by this
// project's CI. Used only when GitHub won't list releases.
func pinnedRelease(goos, goarch, backend string) (ghRelease, bool) {
	if goos != "windows" || goarch != "amd64" {
		return ghRelease{}, false
	}
	const tag = "b13171"
	base := "https://github.com/ggml-org/llama.cpp/releases/download/" + tag + "/"
	names := map[string][]string{
		"vulkan": {"llama-b13171-bin-win-vulkan-x64.zip"},
		"cpu":    {"llama-b13171-bin-win-cpu-x64.zip"},
		"cuda":   {"llama-b13171-bin-win-cuda-13.5-x64.zip", "cudart-llama-bin-win-cuda-13.5-x64.zip"},
	}[backend]
	if names == nil {
		return ghRelease{}, false
	}
	rel := ghRelease{Tag: tag}
	for _, n := range names {
		rel.Assets = append(rel.Assets, ghAsset{Name: n, URL: base + n})
	}
	return rel, true
}

// pickRelease returns the newest release with a suitable build, skipping drafts and builds
// older than LFM3 needs.
func pickRelease(rels []ghRelease, goos, goarch, backend string) (ghRelease, []ghAsset, error) {
	var lastErr error = errors.New("no llama.cpp release found")
	for _, rel := range rels {
		if rel.Draft {
			continue
		}
		if b := buildNumber(rel.Tag); b > 0 && b < minLlamaBuild {
			continue
		}
		picks, err := pickAssets(rel.Assets, goos, goarch, backend)
		if err == nil {
			return rel, picks, nil
		}
		lastErr = err
	}
	return ghRelease{}, nil, lastErr
}

func buildNumber(tag string) int {
	n, _ := strconv.Atoi(strings.TrimPrefix(tag, "b"))
	return n
}

// pickAssets chooses the release files for this OS, CPU and GPU backend.
// Windows names look like llama-b12000-bin-win-vulkan-x64.zip, llama-b12000-bin-win-cuda-12.4-x64.zip
// (+ cudart-llama-bin-win-cuda-12.4-x64.zip with the CUDA runtime) and llama-b12000-bin-win-cpu-x64.zip.
func pickAssets(assets []ghAsset, goos, goarch, backend string) ([]ghAsset, error) {
	arch := map[string]string{"amd64": "x64", "arm64": "arm64"}[goarch]
	osTag := map[string]string{"windows": "win", "linux": "ubuntu", "darwin": "macos"}[goos]
	if arch == "" || osTag == "" {
		return nil, fmt.Errorf("no llama.cpp download for %s/%s; pass --llama-server", goos, goarch)
	}
	isArchive := func(n string) bool { return strings.HasSuffix(n, ".zip") || strings.HasSuffix(n, ".tar.gz") }
	var main []ghAsset
	for _, a := range assets {
		n := a.Name
		if !strings.HasPrefix(n, "llama-") || !isArchive(n) || !strings.Contains(n, "-bin-"+osTag+"-") || !strings.Contains(n, "-"+arch) {
			continue
		}
		main = append(main, a)
	}
	has := func(a ghAsset, s string) bool { return strings.Contains(a.Name, "-bin-"+osTag+"-"+s) }
	find := func(s string) *ghAsset {
		for i := range main {
			if has(main[i], s) {
				return &main[i]
			}
		}
		return nil
	}
	switch {
	case goos == "darwin":
		if len(main) > 0 {
			return main[:1], nil
		}
	case backend == "cuda" && goos == "windows":
		// newest CUDA build, plus its matching CUDA runtime
		re := regexp.MustCompile(`-bin-win-cuda-([0-9.]+)-`)
		var cands []ghAsset
		for _, a := range main {
			if re.MatchString(a.Name) {
				cands = append(cands, a)
			}
		}
		sort.Slice(cands, func(i, j int) bool {
			return versionLess(re.FindStringSubmatch(cands[j].Name)[1], re.FindStringSubmatch(cands[i].Name)[1])
		})
		if len(cands) > 0 {
			v := re.FindStringSubmatch(cands[0].Name)[1]
			out := []ghAsset{cands[0]}
			for _, a := range assets {
				if strings.HasPrefix(a.Name, "cudart-") && strings.Contains(a.Name, "cuda-"+v+"-") && strings.Contains(a.Name, arch) {
					out = append(out, a)
				}
			}
			return out, nil
		}
	case backend == "vulkan":
		if a := find("vulkan-"); a != nil {
			return []ghAsset{*a}, nil
		}
	}
	// CPU build: "win-cpu-x64" on Windows, plain "ubuntu-x64" on Linux
	for _, s := range []string{"cpu-", arch} {
		if a := find(s); a != nil {
			return []ghAsset{*a}, nil
		}
	}
	return nil, fmt.Errorf("no %s llama.cpp build for %s-%s in the latest release", backend, osTag, arch)
}

func versionLess(a, b string) bool {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < len(pa) || i < len(pb); i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x < y
		}
	}
	return false
}

func findFile(dir, name string) string {
	found := ""
	filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() && strings.EqualFold(d.Name(), name) && found == "" {
			found = p
		}
		return nil
	})
	return found
}

// extract unpacks a .zip or .tar.gz into dir, refusing paths that would escape it.
func extract(archive, dir string) error {
	safe := func(name string) (string, error) {
		p := filepath.Join(dir, filepath.FromSlash(name))
		if !strings.HasPrefix(p, filepath.Clean(dir)+string(os.PathSeparator)) {
			return "", fmt.Errorf("unsafe path %q", name)
		}
		return p, nil
	}
	if strings.HasSuffix(archive, ".zip") {
		z, err := zip.OpenReader(archive)
		if err != nil {
			return err
		}
		defer z.Close()
		for _, f := range z.File {
			p, err := safe(f.Name)
			if err != nil {
				return err
			}
			if f.FileInfo().IsDir() {
				os.MkdirAll(p, 0o755)
				continue
			}
			os.MkdirAll(filepath.Dir(p), 0o755)
			rc, err := f.Open()
			if err != nil {
				return err
			}
			w, err := os.OpenFile(p, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, f.Mode()|0o600)
			if err == nil {
				_, err = io.Copy(w, rc)
				w.Close()
			}
			rc.Close()
			if err != nil {
				return err
			}
		}
		return nil
	}
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		p, err := safe(h.Name)
		if err != nil {
			return err
		}
		switch h.Typeflag {
		case tar.TypeDir:
			os.MkdirAll(p, 0o755)
		case tar.TypeReg:
			os.MkdirAll(filepath.Dir(p), 0o755)
			w, err := os.OpenFile(p, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, os.FileMode(h.Mode)|0o600)
			if err != nil {
				return err
			}
			_, err = io.Copy(w, tr)
			w.Close()
			if err != nil {
				return err
			}
		case tar.TypeSymlink:
			if strings.Contains(h.Linkname, "..") || filepath.IsAbs(h.Linkname) {
				continue
			}
			os.MkdirAll(filepath.Dir(p), 0o755)
			os.Symlink(h.Linkname, p)
		}
	}
}
