package io.github.codervlsi.chidabasa;

import android.app.ActivityManager;
import android.content.Context;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** The Liquid AI models the phone can download, and the resumable downloader. */
final class Models {
    static final class Model {
        final String id, name, repo, file, note;
        final int mb;
        final long minRamMb;
        Model(String id, String name, String repo, String file, int mb, long minRamMb, String note) {
            this.id = id; this.name = name; this.repo = repo; this.file = file; this.mb = mb; this.minRamMb = minRamMb; this.note = note;
        }
        String url() { return "https://huggingface.co/" + repo + "/resolve/main/" + file; }
    }

    static final Model LFM3 = new Model("lfm3", "LFM3-1.7B", "LiquidAI/LFM3-1.7B-GGUF", "LFM3-1.7B-Q4_K_M.gguf",
            1100, 5500, "The model the Chidabasa tests use. Best answers. Needs a phone with 6 GB of memory or more.");
    static final Model LFM25 = new Model("lfm25", "LFM2.5-350M", "LiquidAI/LFM2.5-350M-GGUF", "LFM2.5-350M-Q4_K_M.gguf",
            229, 0, "Liquid AI's smallest text model. Much faster and lighter, simpler answers. Runs on any phone.");
    static final Model[] ALL = { LFM3, LFM25 };

    static Model byId(String id) {
        for (Model m : ALL) if (m.id.equals(id)) return m;
        return null;
    }

    static File dir(Context c) {
        File d = new File(c.getFilesDir(), "models");
        d.mkdirs();
        return d;
    }

    static File file(Context c, Model m) { return new File(dir(c), m.file); }

    static boolean have(Context c, Model m) { return file(c, m).isFile(); }

    static long totalRamMb(Context c) {
        ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        return mi.totalMem / (1024 * 1024);
    }

    interface Progress { void update(long done, long total, double mbPerSec); boolean cancelled(); }

    /** Downloads to FILE.part, resuming a broken download, then renames it to FILE. */
    static void download(String url, File dst, Progress p) throws IOException {
        File part = new File(dst.getPath() + ".part");
        IOException last = null;
        for (int attempt = 1; attempt <= 5; attempt++) {
            if (p.cancelled()) throw new IOException("cancelled");
            try {
                if (downloadOnce(url, part, p)) {
                    if (!part.renameTo(dst)) throw new IOException("could not save " + dst.getName());
                    return;
                }
            } catch (IOException e) {
                last = e;
                if (p.cancelled()) throw e;
                try { Thread.sleep(attempt * 2000L); } catch (InterruptedException ie) { throw new IOException("interrupted"); }
            }
        }
        throw last != null ? last : new IOException("download failed");
    }

    private static boolean downloadOnce(String url, File part, Progress p) throws IOException {
        long have = part.isFile() ? part.length() : 0;
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        c.setRequestProperty("User-Agent", "chidabasa-android");
        if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
        int code = c.getResponseCode();
        boolean append;
        if (code == 206 && have > 0) append = true;
        else if (code == 200) { append = false; have = 0; }
        else if (code == 416 && have > 0) { c.disconnect(); return true; }
        else { c.disconnect(); throw new IOException("server answered HTTP " + code); }
        long len = c.getContentLengthLong();
        long total = len > 0 ? have + len : -1, done = have, start = System.nanoTime(), lastUi = 0;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part, append)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (p.cancelled()) throw new IOException("cancelled");
                out.write(buf, 0, n);
                done += n;
                long now = System.nanoTime();
                if (now - lastUi > 300_000_000L) {
                    lastUi = now;
                    double secs = Math.max(0.001, (now - start) / 1e9);
                    p.update(done, total, (done - have) / secs / 1e6);
                }
            }
        } finally {
            c.disconnect();
        }
        if (total > 0 && done != total) throw new IOException("download stopped at " + done + " of " + total + " bytes");
        return true;
    }
}
