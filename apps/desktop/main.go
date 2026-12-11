// Chidabasa for the PC: one program that shows the 3D world in your browser with Liquid AI's
// LFM3-1.7B running on your own computer as Jiva's mind.
//
// First run: downloads llama.cpp's llama-server (the official Windows build from GitHub, Vulkan by
// default so it uses any GPU) and the model (1.1 GB from Hugging Face) into a folder next to this
// program. Every run: starts llama-server with the model, serves the world from it, and opens
// http://127.0.0.1:8642 in your browser. Close this window to stop everything.
// If anything about the model fails, the world still opens with the hand-written rules driving Jiva.
package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

//go:embed all:web
var webFS embed.FS

var models = map[string]struct {
	repo, file string
	mb         int
}{
	"lfm3-1.7b":   {"LiquidAI/LFM3-1.7B-GGUF", "LFM3-1.7B-Q4_K_M.gguf", 1100},
	"lfm2.5-350m": {"LiquidAI/LFM2.5-350M-GGUF", "LFM2.5-350M-Q4_K_M.gguf", 229},
}

func main() {
	exe, _ := os.Executable()
	defData := filepath.Join(filepath.Dir(exe), "chidabasa-data")
	var (
		dataDir   = flag.String("data", defData, "folder for llama.cpp, the model and logs")
		port      = flag.Int("port", 8642, "port for the local web page and model server")
		modelName = flag.String("model", "lfm3-1.7b", "which Liquid AI model: lfm3-1.7b or lfm2.5-350m")
		modelFile = flag.String("model-file", "", "use this GGUF file instead of downloading one")
		serverExe = flag.String("llama-server", "", "use this llama-server instead of downloading llama.cpp")
		backend   = flag.String("backend", "vulkan", "llama.cpp build to download: vulkan (any GPU), cuda (NVIDIA) or cpu")
		gpuLayers = flag.Int("gpu-layers", 99, "model layers to put on the GPU (0 = CPU only)")
		noModel   = flag.Bool("no-model", false, "open the world with the rules only, no language model")
		noBrowser = flag.Bool("no-browser", false, "don't open the browser")
		setupOnly = flag.Bool("setup-only", false, "download what is missing, check llama-server runs, then exit")
		checkLlm  = flag.Bool("check-llama", false, "only get llama.cpp and check that llama-server runs, then exit")
	)
	flag.StringVar(&releasesURL, "releases-url", releasesURL, "where to list llama.cpp releases (for testing)")
	flag.Parse()
	fmt.Println("Chidabasa: Jiva's world with a Liquid AI mind")
	fmt.Println("Data folder:", *dataDir)
	if err := os.MkdirAll(*dataDir, 0o755); err != nil {
		fatal("cannot make the data folder: %v", err)
	}
	webDir := filepath.Join(*dataDir, "web")
	if err := extractWeb(webDir); err != nil {
		fatal("cannot unpack the world: %v", err)
	}
	if *checkLlm {
		exe := *serverExe
		if exe == "" {
			var err error
			if exe, err = findOrInstallLlama(context.Background(), filepath.Join(*dataDir, "llama.cpp"), *backend); err != nil {
				fatal("llama.cpp: %v", err)
			}
		}
		out, err := exec.Command(exe, "--version").CombinedOutput()
		fmt.Println(strings.TrimSpace(string(out)))
		if err != nil {
			fatal("llama-server does not run: %v", err)
		}
		fmt.Println("llama-server runs:", exe)
		return
	}
	p := freePort(*port)
	url := fmt.Sprintf("http://127.0.0.1:%d/", p)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	var srv *server
	if !*noModel {
		var err error
		srv, err = startModel(ctx, *dataDir, webDir, p, *modelName, *modelFile, *serverExe, *backend, *gpuLayers, *setupOnly)
		if *setupOnly {
			if err != nil {
				fatal("setup failed: %v", err)
			}
			fmt.Println("Setup finished.")
			return
		}
		if err != nil {
			fmt.Println()
			fmt.Println("The model could not start:", err)
			fmt.Println("Opening the world with the hand-written rules driving Jiva instead.")
			fmt.Println("Details are in", filepath.Join(*dataDir, "llama-server.log"))
			srv = nil
		}
	}
	if srv == nil {
		go serveStatic(webDir, p)
		waitHTTP(ctx, url, 10*time.Second)
	}
	fmt.Println()
	fmt.Println("The world is open at", url)
	if !*noBrowser {
		openBrowser(url)
	}
	fmt.Println("Keep this window open while you watch. Close it (or press Ctrl+C) to stop.")
	if srv != nil {
		select {
		case <-ctx.Done():
			_ = srv.cmd.Process.Kill()
		case <-srv.exited:
			fmt.Println("llama-server stopped. See", srv.log)
		}
	} else {
		<-ctx.Done()
	}
}

func fatal(f string, a ...any) {
	fmt.Printf("\nError: "+f+"\n", a...)
	if runtime.GOOS == "windows" {
		fmt.Println("Press Enter to close.")
		fmt.Scanln()
	}
	os.Exit(1)
}

// extractWeb writes the embedded world (page, code, Three.js) to dir, replacing an older copy.
func extractWeb(dir string) error {
	_ = os.RemoveAll(dir)
	sub, err := fs.Sub(webFS, "web")
	if err != nil {
		return err
	}
	return fs.WalkDir(sub, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		dst := filepath.Join(dir, filepath.FromSlash(p))
		if d.IsDir() {
			return os.MkdirAll(dst, 0o755)
		}
		b, err := fs.ReadFile(sub, p)
		if err != nil {
			return err
		}
		return os.WriteFile(dst, b, 0o644)
	})
}

type server struct {
	cmd    *exec.Cmd
	exited chan struct{}
	log    string
}

func startModel(ctx context.Context, dataDir, webDir string, port int, modelName, modelFile, serverExe, backend string, gpuLayers int, setupOnly bool) (*server, error) {
	m, ok := models[strings.ToLower(modelName)]
	if !ok {
		return nil, fmt.Errorf("unknown model %q (use lfm3-1.7b or lfm2.5-350m)", modelName)
	}
	// 1. llama-server
	if serverExe == "" {
		var err error
		serverExe, err = findOrInstallLlama(ctx, filepath.Join(dataDir, "llama.cpp"), backend)
		if err != nil {
			return nil, fmt.Errorf("llama.cpp: %w", err)
		}
	}
	fmt.Println("llama-server:", serverExe)
	if out, err := exec.Command(serverExe, "--version").CombinedOutput(); err != nil {
		return nil, fmt.Errorf("llama-server does not run on this PC: %v\n%s", err, lastLines(string(out), 8))
	} else {
		fmt.Println(lastLines(strings.TrimSpace(string(out)), 2))
	}
	// 2. the model
	if modelFile == "" {
		modelFile = filepath.Join(dataDir, "models", m.file)
		if _, err := os.Stat(modelFile); err != nil {
			fmt.Printf("\nDownloading %s (about %d MB, only the first time)…\n", m.file, m.mb)
			u := "https://huggingface.co/" + m.repo + "/resolve/main/" + m.file
			if err := download(ctx, u, modelFile); err != nil {
				return nil, fmt.Errorf("model download: %w", err)
			}
		}
	}
	if setupOnly {
		return nil, nil
	}
	// 3. start it, serving the world from the same address
	logPath := filepath.Join(dataDir, "llama-server.log")
	try := func(reasoning []string) (*server, error) {
		args := []string{"-m", modelFile, "--host", "127.0.0.1", "--port", fmt.Sprint(port),
			"--path", webDir, "-c", "4096", "-ngl", fmt.Sprint(gpuLayers), "--jinja"}
		args = append(args, reasoning...)
		logf, err := os.Create(logPath)
		if err != nil {
			return nil, err
		}
		cmd := exec.Command(serverExe, args...)
		cmd.Stdout, cmd.Stderr = logf, logf
		if err := cmd.Start(); err != nil {
			logf.Close()
			return nil, err
		}
		killWithParent(cmd)
		fmt.Printf("\nStarting %s on %s (log: %s)…\n", filepath.Base(modelFile), backend, logPath)
		exited := make(chan struct{})
		go func() { cmd.Wait(); logf.Close(); close(exited) }()
		health := fmt.Sprintf("http://127.0.0.1:%d/health", port)
		deadline := time.Now().Add(4 * time.Minute)
		for time.Now().Before(deadline) {
			select {
			case <-exited:
				b, _ := os.ReadFile(logPath)
				return nil, fmt.Errorf("llama-server exited:\n%s", lastLines(string(b), 12))
			case <-ctx.Done():
				_ = cmd.Process.Kill()
				return nil, ctx.Err()
			case <-time.After(700 * time.Millisecond):
			}
			if r, err := http.Get(health); err == nil {
				body, _ := io.ReadAll(r.Body)
				r.Body.Close()
				if r.StatusCode == 200 && strings.Contains(string(body), "ok") {
					return &server{cmd: cmd, exited: exited, log: logPath}, nil
				}
			}
		}
		_ = cmd.Process.Kill()
		return nil, errors.New("llama-server did not become ready in 4 minutes")
	}
	// LFM3 thinks before answering unless told not to; Jiva needs short answers.
	cmd, err := try([]string{"--reasoning", "off"})
	if err != nil && strings.Contains(err.Error(), "reasoning") {
		fmt.Println("This llama-server has no --reasoning option; trying --reasoning-budget 0.")
		cmd, err = try([]string{"--reasoning-budget", "0"})
	}
	return cmd, err
}

func serveStatic(dir string, port int) {
	mux := http.NewServeMux()
	files := http.FileServer(http.Dir(dir))
	// Set script types ourselves: on some Windows PCs the registry maps .js to text/plain,
	// and browsers refuse to run modules served that way.
	types := map[string]string{".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
		".json": "application/json", ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8"}
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if t, ok := types[strings.ToLower(filepath.Ext(r.URL.Path))]; ok {
			w.Header().Set("Content-Type", t)
		}
		files.ServeHTTP(w, r)
	}))
	// The page asks /health to see if a model is running; here there is none.
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) { http.Error(w, "no model", 503) })
	if err := http.ListenAndServe(fmt.Sprintf("127.0.0.1:%d", port), mux); err != nil {
		fatal("cannot serve the world: %v", err)
	}
}

func waitHTTP(ctx context.Context, url string, d time.Duration) {
	end := time.Now().Add(d)
	for time.Now().Before(end) && ctx.Err() == nil {
		if r, err := http.Get(url); err == nil {
			r.Body.Close()
			return
		}
		time.Sleep(150 * time.Millisecond)
	}
}

func freePort(want int) int {
	for p := want; p < want+50; p++ {
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
		if err == nil {
			l.Close()
			return p
		}
	}
	return want
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		fmt.Println("Open this address in your browser:", url)
	}
}

func lastLines(s string, n int) string {
	lines := strings.Split(strings.TrimRight(s, "\n"), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.Join(lines, "\n")
}
