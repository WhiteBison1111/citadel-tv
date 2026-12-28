package com.normandytv.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private long lastBackPressMs = 0L;
    private String pendingDeepLink = null;

    private boolean isTelevision() {
        try {
            UiModeManager uiModeManager =
                (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
            return uiModeManager != null
                && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ExoPlayerPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(LocalSetupServerPlugin.class);
        super.onCreate(savedInstanceState);

        final boolean onTv = isTelevision();
        int bgColor = Color.parseColor("#09090b");
        Window window = getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(bgColor));
            window.getDecorView().setBackgroundColor(bgColor);
            window.setStatusBarColor(bgColor);
            window.setNavigationBarColor(bgColor);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                WindowManager.LayoutParams lp = window.getAttributes();
                lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                window.setAttributes(lp);
            }

            WindowInsetsControllerCompat controller =
                new WindowInsetsControllerCompat(window, window.getDecorView());
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }

        if (getBridge() != null) {
            WebView webView = getBridge().getWebView();
            if (webView != null) {
                webView.setBackgroundColor(bgColor);
                webView.setFocusable(true);
                webView.setFocusableInTouchMode(true);
                webView.requestFocus();
                if (onTv) {
                    webView.evaluateJavascript("window.__CITADEL_IS_TV__=true;", null);
                }
            }
        }

        handleDeepLinkIntent(getIntent());

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    handleExitConfirmation();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return typeof window.__CITADEL_HANDLE_BACK__==='function'?Boolean(window.__CITADEL_HANDLE_BACK__()):false;}catch(e){return false;}})()",
                    result -> {
                        if ("true".equals(result)) {
                            lastBackPressMs = 0L;
                            return;
                        }
                        handleExitConfirmation();
                    }
                );
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLinkIntent(intent);
    }

    private void handleDeepLinkIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data == null) return;
        String url = data.toString();
        if (url == null || !url.startsWith("citadel-tv://")) return;
        pendingDeepLink = url;
        dispatchPendingDeepLink(0);
    }

    private void dispatchPendingDeepLink(final int attempt) {
        final String url = pendingDeepLink;
        if (url == null) return;
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            if (attempt < 15) {
                new android.os.Handler(android.os.Looper.getMainLooper())
                    .postDelayed(() -> dispatchPendingDeepLink(attempt + 1), 300L);
            }
            return;
        }
        String quoted = JSONObject.quote(url);
        webView.evaluateJavascript(
            "(function(){try{if(typeof window.__CITADEL_OPEN_DEEP_LINK__==='function'){window.__CITADEL_OPEN_DEEP_LINK__(" + quoted + ");return true;}return false;}catch(e){return false;}})()",
            result -> {
                if ("true".equals(result)) {
                    pendingDeepLink = null;
                } else if (attempt < 15) {
                    new android.os.Handler(android.os.Looper.getMainLooper())
                        .postDelayed(() -> dispatchPendingDeepLink(attempt + 1), 350L);
                }
            }
        );
    }

    private void handleExitConfirmation() {
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < 2000L) {
            finish();
        } else {
            lastBackPressMs = now;
            Toast.makeText(
                this,
                "Press Back again to exit Citadel TV",
                Toast.LENGTH_SHORT
            ).show();
        }
    }
}
