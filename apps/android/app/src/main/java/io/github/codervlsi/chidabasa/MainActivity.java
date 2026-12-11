package io.github.codervlsi.chidabasa;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

/**
 * Chidabasa on the phone. First run: pick a Liquid AI model and download it (or skip and watch
 * the rules drive Jiva). Then the app starts llama-server with that model on the phone itself
 * and shows the 3D world, whose mind is the model running locally. No server, no account.
 */
public class MainActivity extends Activity {
    private static final int BG = 0xFF0B0F17, PANEL = 0xFF161D2B, TEXT = 0xFFEEF2F7, MUTED = 0xFF9AA6B8, ACCENT = 0xFFFFC857;
    private static final String ASSET_HOST = "appassets.androidplatform.net";

    private SharedPreferences prefs;
    private WebView web;
    private LlamaServer server;
    private volatile boolean cancelDownload;
    private Thread worker;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        prefs = getSharedPreferences("chidabasa", MODE_PRIVATE);
        Models.Model m = Models.byId(prefs.getString("model", ""));
        if (m != null && Models.have(this, m)) startWithModel(m);
        else if (prefs.getBoolean("rulesOnly", false)) openWorld(null);
        else showSetup(null);
    }

    // ------------------------------------------------------------------ setup screen
    private void showSetup(String message) {
        closeWorld();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout col = column();
        col.addView(text("Chidabasa", 28, TEXT, true));
        col.addView(text("A small human, Jiva, lives in a 3D valley. It gets thirsty, hungry and tired, remembers "
                + "what happened, and learns across lives. Its mind is a Liquid AI language model running on this phone.", 15, MUTED, false));
        long ram = Models.totalRamMb(this);
        Models.Model rec = ram >= Models.LFM3.minRamMb ? Models.LFM3 : Models.LFM25;
        col.addView(text(String.format(Locale.US, "This phone has %.1f GB of memory, so %s is the better fit.",
                ram / 1024.0, rec.name), 15, TEXT, false));
        if (message != null) {
            TextView t = text(message, 14, 0xFFFF8A80, false);
            t.setTextIsSelectable(true);
            col.addView(t);
        }
        final TextView status = text("", 14, MUTED, false);
        final ProgressBar bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(1000);
        bar.setVisibility(View.GONE);
        for (Models.Model m : new Models.Model[] { rec, rec == Models.LFM3 ? Models.LFM25 : Models.LFM3 }) {
            LinearLayout card = panel();
            card.addView(text(m.name + (m == rec ? "  · recommended" : ""), 18, TEXT, true));
            card.addView(text(m.note, 14, MUTED, false));
            boolean have = Models.have(this, m);
            Button go = button(have ? "Use " + m.name : String.format(Locale.US, "Download %s (%s)", m.name, size(m.mb)), m == rec);
            go.setOnClickListener(v -> {
                if (Models.have(this, m)) { choose(m); return; }
                if (ram < m.minRamMb) {
                    new AlertDialog.Builder(this).setTitle(m.name + " may not fit")
                            .setMessage(m.name + " needs about " + m.minRamMb / 1024 + " GB of phone memory and this phone has "
                                    + String.format(Locale.US, "%.1f", ram / 1024.0) + " GB. It may close or run very slowly. Download anyway?")
                            .setPositiveButton("Download", (d, w) -> startDownload(m, status, bar))
                            .setNegativeButton("Cancel", null).show();
                } else startDownload(m, status, bar);
            });
            card.addView(go);
            col.addView(card);
        }
        col.addView(text("The download comes from Liquid AI's page on Hugging Face and happens once. Wi-Fi is best.", 13, MUTED, false));
        col.addView(bar);
        col.addView(status);
        Button cancel = button("Cancel download", false);
        cancel.setOnClickListener(v -> cancelDownload = true);
        col.addView(cancel);
        Button rules = button("Open the world without a model (rules and the run 1 replay)", false);
        rules.setOnClickListener(v -> { prefs.edit().putBoolean("rulesOnly", true).apply(); openWorld(null); });
        col.addView(rules);
        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG);
        sv.addView(col);
        setContentView(sv);
    }

    private void startDownload(Models.Model m, TextView status, ProgressBar bar) {
        if (worker != null && worker.isAlive()) return;
        cancelDownload = false;
        bar.setVisibility(View.VISIBLE);
        bar.setProgress(0);
        status.setText("Connecting to Hugging Face…");
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        worker = new Thread(() -> {
            try {
                Models.download(m.url(), Models.file(this, m), new Models.Progress() {
                    @Override public void update(long done, long total, double mbs) {
                        runOnUiThread(() -> {
                            if (total > 0) bar.setProgress((int) (1000 * done / total));
                            status.setText(String.format(Locale.US, "%s: %.0f of %.0f MB · %.1f MB/s", m.name,
                                    done / 1e6, total / 1e6, mbs));
                        });
                    }
                    @Override public boolean cancelled() { return cancelDownload; }
                });
                runOnUiThread(() -> choose(m));
            } catch (IOException e) {
                runOnUiThread(() -> {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    status.setText(cancelDownload ? "Download paused. Tap the model again to carry on from where it stopped."
                            : "The download stopped: " + e.getMessage() + ". Tap the model again to carry on.");
                });
            }
        });
        worker.start();
    }

    private void choose(Models.Model m) {
        prefs.edit().putString("model", m.id).putBoolean("rulesOnly", false).apply();
        startWithModel(m);
    }

    // ------------------------------------------------------------------ starting the model
    private void startWithModel(Models.Model m) {
        LinearLayout col = column();
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.addView(text("Waking Jiva", 24, TEXT, true));
        final TextView status = text("Loading " + m.name + " into the phone's memory. This takes from a few seconds to a minute.", 15, MUTED, false);
        col.addView(new ProgressBar(this));
        col.addView(status);
        setContentView(col);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        worker = new Thread(() -> {
            try {
                File webDir = LlamaServer.unpackWeb(this, versionCode());
                LlamaServer s = LlamaServer.start(this, Models.file(this, m), webDir, 4096,
                        t -> runOnUiThread(() -> status.setText(t)));
                runOnUiThread(() -> { server = s; openWorld(s); });
            } catch (IOException e) {
                runOnUiThread(() -> showSetup(m.name + " could not start on this phone. " + e.getMessage()
                        + (m == Models.LFM3 ? "\nTry the lighter LFM2.5-350M." : "")));
            }
        });
        worker.start();
    }

    // ------------------------------------------------------------------ the 3D world
    private void openWorld(LlamaServer s) {
        if (web != null) closeWorld();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setMediaPlaybackRequiresUserGesture(true);
        web.addJavascriptInterface(new Bridge(), "ChidabasaApp");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                // Without a model the world is served straight from the APK.
                if (!ASSET_HOST.equals(r.getUrl().getHost())) return null;
                String path = r.getUrl().getPath();
                if (path == null || !path.startsWith("/web/") || path.contains("..")) return notFound();
                try {
                    InputStream in = getAssets().open(path.substring(1));
                    return new WebResourceResponse(mime(path), "utf-8", in);
                } catch (IOException e) {
                    return notFound();
                }
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                // Stay inside the world; nothing on the page should navigate away.
                String h = r.getUrl().getHost();
                return !(ASSET_HOST.equals(h) || "127.0.0.1".equals(h));
            }
        });
        setContentView(web);
        String q = "?q=low&app=android";
        web.loadUrl(s != null ? "http://127.0.0.1:" + s.port + "/index.html" + q : "https://" + ASSET_HOST + "/web/index.html" + q);
    }

    private static WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    private static String mime(String p) {
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".css")) return "text/css";
        return "application/octet-stream";
    }

    private void closeWorld() {
        if (web != null) { web.destroy(); web = null; }
        if (server != null) { server.stop(); server = null; }
    }

    /** Called by the page's "mind" button: go back to the model screen. */
    final class Bridge {
        @JavascriptInterface
        public void openModelSetup() {
            runOnUiThread(() -> {
                prefs.edit().remove("model").putBoolean("rulesOnly", false).apply();
                showSetup(null);
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null) {
            new AlertDialog.Builder(this).setMessage("Leave Jiva's world?")
                    .setPositiveButton("Leave", (d, w) -> finish())
                    .setNeutralButton("Change model", (d, w) -> new Bridge().openModelSetup())
                    .setNegativeButton("Stay", null).show();
        } else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        cancelDownload = true;
        closeWorld();
        super.onDestroy();
    }

    // ------------------------------------------------------------------ small UI helpers
    private int versionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            @SuppressWarnings("deprecation") int v = pi.versionCode;  // getLongVersionCode needs Android 9
            return v;
        } catch (Exception e) {
            return 1;
        }
    }

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setBackgroundColor(BG);
        l.setPadding(dp(20), dp(36), dp(20), dp(28));
        return l;
    }

    private LinearLayout panel() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(16), dp(14), dp(16), dp(14));
        GradientDrawable g = new GradientDrawable();
        g.setColor(PANEL);
        g.setCornerRadius(dp(14));
        l.setBackground(g);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(14);
        l.setLayoutParams(lp);
        return l;
    }

    private TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setLineSpacing(0, 1.15f);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(6), 0, dp(6));
        return t;
    }

    private Button button(String s, boolean primary) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextColor(primary ? 0xFF1A1300 : TEXT);
        GradientDrawable g = new GradientDrawable();
        g.setColor(primary ? ACCENT : 0xFF263045);
        g.setCornerRadius(dp(12));
        b.setBackground(g);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        b.setLayoutParams(lp);
        b.setPadding(dp(12), dp(12), dp(12), dp(12));
        return b;
    }

    private static String size(int mb) { return mb >= 1000 ? String.format(Locale.US, "%.1f GB", mb / 1000.0) : mb + " MB"; }
}
