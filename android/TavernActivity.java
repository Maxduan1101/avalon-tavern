package io.github.maxduan1101.avalontavern;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Insets;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** A fresh WebView for each selected origin. Cookies and DOM storage survive restarts. */
public final class TavernActivity extends Activity {
    private static final int NIGHT = 0xff0c141f;
    private Uri origin;
    private FrameLayout root;
    private WebView game;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        String saved = checkedOrigin(getPreferences(MODE_PRIVATE).getString("origin", Server.ORIGIN));
        origin = Uri.parse(saved != null ? saved : Server.ORIGIN);
        root = new FrameLayout(this);
        root.setBackgroundColor(NIGHT);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        setContentView(root);
        openGame();
    }

    static String checkedOrigin(String input) {
        String address = input.trim().toLowerCase(Locale.ROOT);
        if (!address.matches("https://[a-z0-9.-]+(:[1-9][0-9]{0,4})?/?")) return null;
        try {
            URI uri = new URI(address).parseServerAuthority();
            int port = uri.getPort();
            if (uri.getHost() == null || port > 65535) return null;
            return "https://" + uri.getHost() + (port == -1 || port == 443 ? "" : ":" + port);
        } catch (URISyntaxException e) {
            return null;
        }
    }

    private boolean trusted(Uri url) {
        return "https".equals(url.getScheme())
                && origin.getEncodedAuthority().equals(url.getEncodedAuthority());
    }

    private void chooseServer() {
        EditText entry = new EditText(this);
        entry.setSingleLine(true);
        entry.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        entry.setText(origin.toString());
        entry.selectAll();
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("更换酒馆服务器")
                .setMessage("只填写你信任的 HTTPS 地址。换服后需要重新加入房间。")
                .setView(entry)
                .setNeutralButton("填入默认地址", null)
                .setNegativeButton("取消", null)
                .setPositiveButton("进入", null)
                .show();
        dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> entry.setText(Server.ORIGIN));
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String next = checkedOrigin(entry.getText().toString());
            if (next == null) {
                entry.setError("请输入 https:// 开头的服务器地址，勿加路径或房间码");
                return;
            }
            dialog.dismiss();
            getPreferences(MODE_PRIVATE).edit().putString("origin", next).apply();
            origin = Uri.parse(next);
            openGame();
        });
    }

    private void openGame() {
        root.removeAllViews();
        if (game != null) game.destroy();
        game = new WebView(this);
        game.setBackgroundColor(NIGHT);
        WebSettings settings = game.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(game, false);
        root.addView(game);
        ProgressBar loading = new ProgressBar(this);
        int wrap = ViewGroup.LayoutParams.WRAP_CONTENT;
        root.addView(loading, new FrameLayout.LayoutParams(wrap, wrap, Gravity.CENTER));
        game.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !trusted(request.getUrl());
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (game == view) root.removeView(loading);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) failed(view, "无法连接酒馆，请检查网络。");
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (trusted(Uri.parse(error.getUrl()))) failed(view, "服务器证书无效，连接已停止。");
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse reply) {
                if (request.isForMainFrame() && reply.getStatusCode() >= 400) {
                    failed(view, "酒馆暂时无法营业，请稍后重试。");
                }
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                failed(view, "画面加载中断，重新进入即可尝试恢复座位。");
                return true;
            }
        });
        game.loadUrl(origin.toString() + "/");
    }

    private void failed(WebView view, String message) {
        if (game != view) return;
        game = null;
        root.removeAllViews();
        view.destroy();
        LinearLayout panel = new LinearLayout(this);
        panel.setGravity(Gravity.CENTER);
        panel.setOrientation(LinearLayout.VERTICAL);
        TextView note = new TextView(this);
        note.setGravity(Gravity.CENTER);
        note.setTextColor(0xffedd9ac);
        note.setTextSize(17);
        note.setText("阿瓦隆酒馆\n\n" + message + "\n");
        panel.addView(note);
        Button retry = new Button(this);
        retry.setText("重新进入");
        retry.setOnClickListener(v -> openGame());
        panel.addView(retry);
        Button change = new Button(this);
        change.setText("更换服务器");
        change.setOnClickListener(v -> chooseServer());
        panel.addView(change);
        root.addView(panel);
    }

    private void back() {
        if (game == null) { moveTaskToBack(true); return; }
        if (game.canGoBack()) { game.goBack(); return; }
        new AlertDialog.Builder(this)
                .setTitle("阿瓦隆酒馆")
                .setMessage(origin.toString())
                .setNeutralButton("更换服务器", (dialog, which) -> chooseServer())
                .setNegativeButton("继续玩", null)
                .setPositiveButton("切到后台", (dialog, which) -> moveTaskToBack(true))
                .show();
    }

    @Override public void onBackPressed() { back(); }
    @Override protected void onPause() {
        if (game != null) game.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (game != null) game.onResume();
    }
    @Override protected void onDestroy() {
        if (game != null) {
            root.removeView(game);
            game.destroy();
            game = null;
        }
        super.onDestroy();
    }
}
