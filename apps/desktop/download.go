package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// download saves url to dst, showing progress. It writes to dst.part first and resumes a broken
// download from where it stopped, so a 1.1 GB model survives a dropped connection.
func download(ctx context.Context, url, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	part := dst + ".part"
	var lastErr error
	for attempt := 1; attempt <= 5; attempt++ {
		if attempt > 1 {
			fmt.Printf("\nRetrying (%d of 5) after: %v\n", attempt, lastErr)
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Duration(attempt*2) * time.Second):
			}
		}
		lastErr = downloadOnce(ctx, url, part)
		if lastErr == nil {
			return os.Rename(part, dst)
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
	return lastErr
}

func downloadOnce(ctx context.Context, url, part string) error {
	var have int64
	if st, err := os.Stat(part); err == nil {
		have = st.Size()
	}
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "chidabasa-launcher")
	if have > 0 {
		req.Header.Set("Range", "bytes="+strconv.FormatInt(have, 10)+"-")
	}
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	flags := os.O_CREATE | os.O_WRONLY
	switch {
	case r.StatusCode == http.StatusPartialContent && have > 0:
		flags |= os.O_APPEND
	case r.StatusCode == http.StatusOK:
		have = 0
		flags |= os.O_TRUNC
	case r.StatusCode == http.StatusRequestedRangeNotSatisfiable && have > 0:
		return nil // already complete
	default:
		return fmt.Errorf("%s: %s", url, r.Status)
	}
	total := have + r.ContentLength
	f, err := os.OpenFile(part, flags, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	buf := make([]byte, 1<<20)
	done, last, start := have, time.Time{}, time.Now()
	for {
		n, rerr := r.Body.Read(buf)
		if n > 0 {
			if _, err := f.Write(buf[:n]); err != nil {
				return err
			}
			done += int64(n)
			if time.Since(last) > 500*time.Millisecond {
				last = time.Now()
				speed := float64(done-have) / time.Since(start).Seconds() / 1e6
				if r.ContentLength > 0 {
					fmt.Printf("\r  %6.1f of %.1f MB  (%.0f%%, %.1f MB/s)   ", float64(done)/1e6, float64(total)/1e6, 100*float64(done)/float64(total), speed)
				} else {
					fmt.Printf("\r  %6.1f MB  (%.1f MB/s)   ", float64(done)/1e6, speed)
				}
			}
		}
		if rerr == io.EOF {
			fmt.Printf("\r  %6.1f MB done.                              \n", float64(done)/1e6)
			if r.ContentLength > 0 && done != total {
				return fmt.Errorf("download stopped at %d of %d bytes", done, total)
			}
			return nil
		}
		if rerr != nil {
			return rerr
		}
	}
}
