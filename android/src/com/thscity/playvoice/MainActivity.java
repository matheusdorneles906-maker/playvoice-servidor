package com.thscity.playvoice;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;

/**
 * RS DISCORD — wrapper Android do app web de arquivo único.
 *
 * O app roda de https://localhost servido dos assets do APK, o que dá uma
 * origem segura para getUserMedia/WebRTC. O WebView NUNCA é pausado ao
 * minimizar: junto com o VoiceForegroundService (tipo microphone), isso
 * mantém a conversa viva com outro app em primeiro plano.
 */
public class MainActivity extends Activity {

    private static final int REQ_MIC = 1001;
    private static final int REQ_NOTIFICATIONS = 1002;
    private static final int REQ_FILE_CHOOSER = 1003;
    private static final int REQ_SCREEN = 1004;
    private static final int REQ_CAMERA = 1005;
    private static final String APP_ORIGIN = "https://localhost";
    private static final String ASSET_ROOT = "www";

    private WebView webView;
    private PermissionRequest pendingPermissionRequest;
    private ValueCallback<Uri[]> fileChooserCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#12071F"));

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(Color.parseColor("#12071F"));
        root.addView(webView);
        setContentView(root);

        // Área segura: nada atrás da barra de status nem da navegação do Android.
        // O Android novo desenha o app atrás das barras; aqui a gente empurra
        // o conteúdo pra dentro da área visível de verdade.
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        }
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int left, top, right, bottom;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(
                        android.view.WindowInsets.Type.systemBars()
                                | android.view.WindowInsets.Type.displayCutout());
                left = bars.left; top = bars.top; right = bars.right; bottom = bars.bottom;
            } else {
                left = insets.getSystemWindowInsetLeft();
                top = insets.getSystemWindowInsetTop();
                right = insets.getSystemWindowInsetRight();
                bottom = insets.getSystemWindowInsetBottom();
            }
            view.setPadding(left, top, right, bottom);
            return insets;
        });

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setLoadWithOverviewMode(false); // sem zoom forcado: cabe na tela
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " RSDiscord-Android/2.4.0");

        webView.addJavascriptInterface(new NativeBridge(), "PlayVoiceNative");

        // Botão MUTAR/DESMUTAR da notificação chama o app web.
        final WeakReference<MainActivity> self = new WeakReference<>(this);
        VoiceForegroundService.setMuteToggleListener(() -> {
            MainActivity activity = self.get();
            if (activity != null) {
                activity.runOnUiThread(() -> {
                    if (activity.webView != null) {
                        activity.webView.evaluateJavascript(
                                "window.__pvToggleMute && window.__pvToggleMute()", null);
                    }
                });
            }
        });

        // Quadros da tela compartilhada (MediaProjection) -> app web.
        ScreenShareService.setFrameListener(new ScreenShareService.FrameListener() {
            @Override
            public void onFrame(String base64Jpeg, int width, int height) {
                MainActivity activity = self.get();
                if (activity != null) {
                    activity.runOnUiThread(() -> {
                        if (activity.webView != null) {
                            activity.webView.evaluateJavascript(
                                    "window.__pvScreenFrame && window.__pvScreenFrame('"
                                            + base64Jpeg + "'," + width + "," + height + ")", null);
                        }
                    });
                }
            }

            @Override
            public void onStopped() {
                MainActivity activity = self.get();
                if (activity != null) {
                    activity.runOnUiThread(() -> {
                        if (activity.webView != null) {
                            activity.webView.evaluateJavascript(
                                    "window.__pvScreenStopped && window.__pvScreenStopped()", null);
                        }
                    });
                }
            }

            @Override
            public void onError(String message) {
                MainActivity activity = self.get();
                if (activity != null) {
                    activity.runOnUiThread(() -> {
                        if (activity.webView != null) {
                            activity.webView.evaluateJavascript(
                                    "window.__pvScreenError && window.__pvScreenError('"
                                            + message.replace("'", "") + "')", null);
                        }
                    });
                }
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("localhost".equals(url.getHost())) {
                    return serveAsset(url.getPath());
                }
                return null; // rede normal (WebSocket do servidor de salas)
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("localhost".equals(url.getHost())) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> handleWebPermissionRequest(request));
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileChooserCallback != null) {
                    fileChooserCallback.onReceiveValue(null);
                }
                fileChooserCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                try {
                    startActivityForResult(
                            Intent.createChooser(intent, "Escolher imagem"),
                            REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    fileChooserCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });

        String ticket = loginTicketFromIntent(getIntent());
        String googleSetup = googleSetupFromIntent(getIntent());
        if (ticket != null) {
            // Veio do botão do Admin/Google: o app web troca o ticket pela sessão.
            webView.loadUrl(APP_ORIGIN + "/index.html#ticket=" + ticket);
        } else if (googleSetup != null) {
            // Conta nova pelo Google: completar nome/@ dentro do app.
            webView.loadUrl(APP_ORIGIN + "/index.html#googleSetup=" + googleSetup);
        } else if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(APP_ORIGIN + "/index.html");
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String ticket = loginTicketFromIntent(intent);
        String googleSetup = googleSetupFromIntent(intent);
        if (ticket != null && webView != null) {
            // App já aberto: entra direto na conta sem recarregar tudo.
            webView.evaluateJavascript(
                    "window.__rsLoginTicket && window.__rsLoginTicket('" + ticket + "')", null);
        } else if (googleSetup != null && webView != null) {
            webView.evaluateJavascript(
                    "window.__rsGoogleSetup && window.__rsGoogleSetup('" + googleSetup + "')", null);
        }
    }

    // Conta nova pelo Google (rsdiscord://entrar?googleSetup=...).
    private String googleSetupFromIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri data = intent.getData();
        if (!"rsdiscord".equals(data.getScheme()) || !"entrar".equals(data.getHost())) return null;
        String token = data.getQueryParameter("googleSetup");
        if (token == null || !token.matches("[0-9a-fA-F]{32,128}")) return null;
        return token;
    }

    // Ticket de entrada do Admin (rsdiscord://entrar?ticket=...).
    // Só aceita hexadecimal, como o servidor gera.
    private String loginTicketFromIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return null;
        Uri data = intent.getData();
        if (!"rsdiscord".equals(data.getScheme()) || !"entrar".equals(data.getHost())) return null;
        String ticket = data.getQueryParameter("ticket");
        if (ticket == null || !ticket.matches("[0-9a-fA-F]{32,128}")) return null;
        return ticket;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SCREEN) {
            if (resultCode == RESULT_OK && data != null) {
                Intent service = new Intent(this, ScreenShareService.class);
                service.putExtra(ScreenShareService.EXTRA_RESULT_CODE, resultCode);
                service.putExtra(ScreenShareService.EXTRA_DATA, data);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(service);
                } else {
                    startService(service);
                }
            } else if (webView != null) {
                webView.evaluateJavascript(
                        "window.__pvScreenError && window.__pvScreenError('Compartilhamento de tela cancelado.')",
                        null);
            }
            return;
        }
        if (requestCode == REQ_FILE_CHOOSER && fileChooserCallback != null) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
            fileChooserCallback.onReceiveValue(result);
            fileChooserCallback = null;
        }
    }

    private void handleWebPermissionRequest(PermissionRequest request) {
        List<String> wanted = new ArrayList<>();
        List<String> androidPerms = new ArrayList<>();
        for (String resource : request.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                wanted.add(resource);
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                        != PackageManager.PERMISSION_GRANTED) {
                    androidPerms.add(Manifest.permission.RECORD_AUDIO);
                }
            } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                wanted.add(resource);
                if (checkSelfPermission(Manifest.permission.CAMERA)
                        != PackageManager.PERMISSION_GRANTED) {
                    androidPerms.add(Manifest.permission.CAMERA);
                }
            }
        }
        if (wanted.isEmpty()) {
            request.deny();
            return;
        }
        if (androidPerms.isEmpty()) {
            request.grant(wanted.toArray(new String[0]));
            return;
        }
        pendingPermissionRequest = request;
        requestPermissions(androidPerms.toArray(new String[0]), REQ_CAMERA);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if ((requestCode != REQ_MIC && requestCode != REQ_CAMERA)
                || pendingPermissionRequest == null) {
            return;
        }
        PermissionRequest request = pendingPermissionRequest;
        pendingPermissionRequest = null;
        List<String> wanted = new ArrayList<>();
        for (String resource : request.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                    && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                wanted.add(resource);
            } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)
                    && checkSelfPermission(Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED) {
                wanted.add(resource);
            }
        }
        if (!wanted.isEmpty()) {
            request.grant(wanted.toArray(new String[0]));
        } else {
            request.deny();
        }
    }

    private WebResourceResponse serveAsset(String path) {
        String assetPath = ASSET_ROOT + (path == null || path.equals("/") ? "/index.html" : path);
        try {
            InputStream input = getAssets().open(assetPath);
            return new WebResourceResponse(mimeType(assetPath), "UTF-8", input);
        } catch (IOException e) {
            try {
                InputStream input = getAssets().open(ASSET_ROOT + "/index.html");
                return new WebResourceResponse("text/html", "UTF-8", input);
            } catch (IOException ignored) {
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
            }
        }
    }

    private String mimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    private void startCallServiceInternal(String roomName, boolean muted) {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                    new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
        }
        Intent intent = new Intent(this, VoiceForegroundService.class);
        intent.putExtra(VoiceForegroundService.EXTRA_ROOM_NAME, roomName == null ? "" : roomName);
        intent.putExtra(VoiceForegroundService.EXTRA_MUTED, muted);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent);
        } else {
            startService(intent);
        }
    }

    /** Ponte chamada pelo app web (window.PlayVoiceNative). */
    public class NativeBridge {
        @JavascriptInterface
        public void startCallService(String roomName, boolean muted) {
            runOnUiThread(() -> startCallServiceInternal(roomName, muted));
        }

        @JavascriptInterface
        public void updateCallService(String roomName, boolean muted) {
            // Reiniciar com novos extras atualiza a notificação persistente.
            runOnUiThread(() -> startCallServiceInternal(roomName, muted));
        }

        @JavascriptInterface
        public void stopCallService() {
            runOnUiThread(() ->
                    stopService(new Intent(MainActivity.this, VoiceForegroundService.class)));
        }

        @JavascriptInterface
        public void startScreenShare() {
            runOnUiThread(() -> {
                try {
                    android.media.projection.MediaProjectionManager manager =
                            (android.media.projection.MediaProjectionManager)
                                    getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                    startActivityForResult(manager.createScreenCaptureIntent(), REQ_SCREEN);
                } catch (Exception e) {
                    if (webView != null) {
                        webView.evaluateJavascript(
                                "window.__pvScreenError && window.__pvScreenError('Este aparelho não suporta compartilhar a tela.')",
                                null);
                    }
                }
            });
        }

        @JavascriptInterface
        public void stopScreenShare() {
            runOnUiThread(() -> {
                Intent stop = new Intent(MainActivity.this, ScreenShareService.class);
                stop.setAction(ScreenShareService.ACTION_STOP);
                try {
                    startService(stop);
                } catch (Exception ignored) {
                    stopService(new Intent(MainActivity.this, ScreenShareService.class));
                }
            });
        }

        @JavascriptInterface
        public void shareText(String text) {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("text/plain");
                intent.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
                try {
                    startActivity(Intent.createChooser(intent, "Compartilhar convite"));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            Vibrator vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null) {
                return;
            }
            int duration = Math.max(1, Math.min(ms, 400));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(
                        duration, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                vibrator.vibrate(duration);
            }
        }

        @JavascriptInterface
        public boolean isBatteryExempt() {
            PowerManager powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
            return powerManager != null
                    && powerManager.isIgnoringBatteryOptimizations(getPackageName());
        }

        @JavascriptInterface
        public void requestBatteryExemption() {
            runOnUiThread(() -> {
                if (isBatteryExempt()) {
                    return;
                }
                try {
                    Intent intent = new Intent(
                            Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(
                                Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(
                            new String[]{Manifest.permission.POST_NOTIFICATIONS},
                            REQ_NOTIFICATIONS);
                }
            });
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            return Build.VERSION.SDK_INT < 33
                    || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            // Minimiza em vez de fechar, para não derrubar a chamada.
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onPause() {
        // NÃO pausa o WebView: a voz precisa continuar com o jogo na frente.
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        VoiceForegroundService.setMuteToggleListener(null);
        ScreenShareService.setFrameListener(null);
        stopService(new Intent(this, VoiceForegroundService.class));
        stopService(new Intent(this, ScreenShareService.class));
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
