package io.github.codervlsi.chidabasa;

import android.content.Context;
import android.content.res.AssetManager;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * Runs llama.cpp's llama-server on the phone. The app carries it as an executable named
 * lib*.so (Android only lets apps run programs from their native-library folder). It serves the
 * 3D world from the app's files and answers the world's questions to the model at 127.0.0.1.
 */
final class LlamaServer {
    final Process process;
    final int port;
    final File log;

    private LlamaServer(Process p, int port, File log) { this.process = p; this.port = port; this.log = log; }

    /** Copies the world (page, code, Three.js) out of the APK so llama-server can serve it. */
    static File unpackWeb(Context c, int version) throws IOException {
        File web = new File(c.getFilesDir(), "web");
        File stamp = new File(web, ".version");
        if (stamp.isFile() && readAll(stamp).trim().equals(String.valueOf(version))) return web;
        deleteTree(web);
        copyAssets(c.getAssets(), "web", web);
        try (OutputStream o = new FileOutputStream(stamp)) { o.write(String.valueOf(version).getBytes()); }
        return web;
    }

    static boolean cpuHasDotprod() {
        try (BufferedReader r = new BufferedReader(new FileReader("/proc/cpuinfo"))) {
            String line;
            while ((line = r.readLine()) != null)
                if (line.startsWith("Features") && line.contains(" asimddp")) return true;
        } catch (IOException ignored) { }
        return false;
    }

    static File executable(Context c) {
        File dir = new File(c.getApplicationInfo().nativeLibraryDir);
        File fast = new File(dir, "libllama_server_dp.so"), base = new File(dir, "libllama_server.so");
        return cpuHasDotprod() && fast.isFile() ? fast : base;
    }

    /** Starts llama-server and waits until the model is loaded (or the server gives up). */
    static LlamaServer start(Context c, File model, File web, int ctx, Status status) throws IOException {
        File exe = executable(c);
        if (!exe.isFile()) throw new IOException("llama-server is missing from this app build");
        int port;
        try (ServerSocket s = new ServerSocket(0)) { port = s.getLocalPort(); }
        int cores = Runtime.getRuntime().availableProcessors();
        int threads = Math.max(2, Math.min(6, cores >= 8 ? 4 : cores / 2));
        List<String> cmd = new ArrayList<>();
        String[] args = { exe.getPath(), "-m", model.getPath(), "--host", "127.0.0.1", "--port", String.valueOf(port),
                "--path", web.getPath(), "-c", String.valueOf(ctx), "-t", String.valueOf(threads), "-ngl", "0",
                "--jinja", "--reasoning", "off" };
        for (String a : args) cmd.add(a);
        File log = new File(c.getFilesDir(), "llama-server.log");
        ProcessBuilder pb = new ProcessBuilder(cmd).directory(c.getFilesDir()).redirectErrorStream(true)
                .redirectOutput(log);
        pb.environment().put("HOME", c.getFilesDir().getPath());
        pb.environment().put("TMPDIR", c.getCacheDir().getPath());
        pb.environment().put("LD_LIBRARY_PATH", exe.getParent());
        status.say("Starting " + model.getName() + " with " + threads + " threads (" + exe.getName() + ")…");
        Process p = pb.start();
        LlamaServer s = new LlamaServer(p, port, log);
        long deadline = System.currentTimeMillis() + 240_000;
        while (System.currentTimeMillis() < deadline) {
            if (!p.isAlive()) throw new IOException("llama-server stopped (exit " + p.exitValue() + "):\n" + s.logTail(14));
            if (s.healthy()) return s;
            try { Thread.sleep(500); } catch (InterruptedException e) { s.stop(); throw new IOException("interrupted"); }
        }
        s.stop();
        throw new IOException("the model did not finish loading in 4 minutes:\n" + s.logTail(10));
    }

    interface Status { void say(String text); }

    boolean healthy() {
        try {
            HttpURLConnection h = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/health").openConnection();
            h.setConnectTimeout(800);
            h.setReadTimeout(1500);
            int code = h.getResponseCode();
            h.disconnect();
            return code == 200;
        } catch (IOException e) {
            return false;
        }
    }

    void stop() { process.destroy(); }

    String logTail(int lines) {
        try (RandomAccessFile f = new RandomAccessFile(log, "r")) {
            long len = f.length(), from = Math.max(0, len - 4000);
            byte[] b = new byte[(int) (len - from)];
            f.seek(from);
            f.readFully(b);
            String[] all = new String(b).split("\n");
            StringBuilder sb = new StringBuilder();
            for (int i = Math.max(0, all.length - lines); i < all.length; i++) sb.append(all[i]).append('\n');
            return sb.toString();
        } catch (IOException e) {
            return "(no log)";
        }
    }

    private static void copyAssets(AssetManager am, String path, File dst) throws IOException {
        String[] kids = am.list(path);
        if (kids == null || kids.length == 0) {
            dst.getParentFile().mkdirs();
            try (InputStream in = am.open(path); OutputStream out = new FileOutputStream(dst)) {
                byte[] buf = new byte[1 << 15];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            return;
        }
        dst.mkdirs();
        for (String k : kids) copyAssets(am, path + "/" + k, new File(dst, k));
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }

    private static String readAll(File f) throws IOException {
        try (InputStream in = new java.io.FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int off = 0, n;
            while (off < b.length && (n = in.read(b, off, b.length - off)) > 0) off += n;
            return new String(b, 0, off);
        }
    }
}
