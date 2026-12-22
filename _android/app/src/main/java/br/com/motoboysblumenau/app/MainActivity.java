package br.com.motoboysblumenau.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final int PHOTO_REQUEST = 20;
    private static final int PERMISSION_REQUEST = 30;
    private static final String START_URL = "https://" + WebViewAssetLoader.DEFAULT_DOMAIN + "/assets/www/index.html";

    private WebView browser;
    private ValueCallback<Uri[]> pendingPhoto;
    private Uri cameraPhoto;
    private File captureFile;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        browser = new WebView(this);
        browser.setBackgroundColor(Color.BLACK);
        setContentView(browser);
        ViewCompat.setOnApplyWindowInsetsListener(browser, (view, windowInsets) -> {
            Insets insets = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings s = browser.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " MotoboysBlumenauApp/" + BuildConfig.VERSION_NAME);

        browser.addJavascriptInterface(new Bridge(), "MBNative");

        browser.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assets.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (WebViewAssetLoader.DEFAULT_DOMAIN.equals(url.getHost())) return false;
                openExternal(url);
                return true;
            }
        });

        browser.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                } else {
                    pendingGeoOrigin = origin;
                    pendingGeoCallback = callback;
                    askPermissions();
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingPhoto != null) pendingPhoto.onReceiveValue(null);
                pendingPhoto = callback;
                clearCapture();
                Intent chooser = params.createIntent();
                try {
                    Intent camera = createCameraIntent();
                    if (params.isCaptureEnabled()) {
                        try {
                            startActivityForResult(camera, PHOTO_REQUEST);
                            return true;
                        } catch (ActivityNotFoundException ignored) { clearCapture(); }
                    } else {
                        chooser = Intent.createChooser(chooser, "Selecionar foto")
                            .putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {camera});
                    }
                } catch (IOException ignored) { clearCapture(); }
                try { startActivityForResult(chooser, PHOTO_REQUEST); }
                catch (ActivityNotFoundException error) { finishPhoto(null); }
                return true;
            }
        });

        if (state == null) browser.loadUrl(START_URL);
        else browser.restoreState(state);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        browser.saveState(out);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        browser.evaluateJavascript("(window.__mbBack && window.__mbBack()) ? 'yes' : 'no'", value -> {
            if (value == null || !value.contains("yes")) moveTaskToBack(true);
        });
    }

    /* ---------- Permissões ---------- */

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void askPermissions() {
        List<String> wanted = new ArrayList<>();
        if (!hasLocationPermission()) {
            wanted.add(Manifest.permission.ACCESS_FINE_LOCATION);
            wanted.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            wanted.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!wanted.isEmpty()) requestPermissions(wanted.toArray(new String[0]), PERMISSION_REQUEST);
        else resolveGeo();
    }

    private void resolveGeo() {
        if (pendingGeoCallback != null) {
            pendingGeoCallback.invoke(pendingGeoOrigin, hasLocationPermission(), false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == PERMISSION_REQUEST) {
            resolveGeo();
            if (hasLocationPermission()) LocationService.resumeIfConfigured(this);
        }
    }

    /* ---------- Links externos (WhatsApp, Maps, Waze) ---------- */

    private void openExternal(Uri url) {
        try {
            Intent intent = "intent".equals(url.getScheme())
                ? Intent.parseUri(url.toString(), Intent.URI_INTENT_SCHEME)
                : new Intent(Intent.ACTION_VIEW, url);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ignored) { }
    }

    /* ---------- Câmera ---------- */

    private Intent createCameraIntent() throws IOException {
        File directory = new File(getCacheDir(), "delivery_photos");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Unable to create photo cache");
        captureFile = File.createTempFile("photo-", ".jpg", directory);
        cameraPhoto = FileProvider.getUriForFile(this, getPackageName() + ".photos", captureFile);
        Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        camera.putExtra(MediaStore.EXTRA_OUTPUT, cameraPhoto);
        camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return camera;
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PHOTO_REQUEST || pendingPhoto == null) return;
        if (result == RESULT_OK && captureFile != null && captureFile.length() > 0) {
            finishPhoto(new Uri[] {cameraPhoto});
        } else {
            finishPhoto(WebChromeClient.FileChooserParams.parseResult(result, data));
            clearCapture();
        }
    }

    private void finishPhoto(Uri[] result) {
        ValueCallback<Uri[]> callback = pendingPhoto;
        pendingPhoto = null;
        if (callback != null) callback.onReceiveValue(result);
    }

    private void clearCapture() {
        if (captureFile != null) captureFile.delete();
        captureFile = null;
        cameraPhoto = null;
    }

    private void ocrDone(String id, String text, String error) {
        String js = "window.__mbOcrDone && window.__mbOcrDone(" + org.json.JSONObject.quote(id) + ","
            + org.json.JSONObject.quote(text == null ? "" : text) + "," + org.json.JSONObject.quote(error == null ? "" : error) + ")";
        runOnUiThread(() -> browser.evaluateJavascript(js, null));
    }

    /* ---------- Ponte JavaScript → Android ---------- */

    private final class Bridge {
        @JavascriptInterface
        public void openNavigation(double lat, double lng, String label, String app) {
            runOnUiThread(() -> {
                String coords = String.format(Locale.US, "%.6f,%.6f", lat, lng);
                Intent intent;
                if ("waze".equals(app)) {
                    intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://waze.com/ul?ll=" + coords + "&navigate=yes"));
                    intent.setPackage("com.waze");
                } else {
                    intent = new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + coords + "&mode=d"));
                    intent.setPackage("com.google.android.apps.maps");
                }
                try {
                    startActivity(intent);
                } catch (ActivityNotFoundException e) {
                    openExternal(Uri.parse("https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + coords));
                }
            });
        }

        /** Abre o GPS pelo endereço escrito (o Google acha o número da casa melhor que coordenadas aproximadas). */
        @JavascriptInterface
        public void openNavigationQuery(String query, String app) {
            runOnUiThread(() -> {
                String q = Uri.encode(query);
                Intent intent;
                if ("waze".equals(app)) {
                    intent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://waze.com/ul?q=" + q + "&navigate=yes"));
                    intent.setPackage("com.waze");
                } else {
                    intent = new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + q + "&mode=d"));
                    intent.setPackage("com.google.android.apps.maps");
                }
                try {
                    startActivity(intent);
                } catch (ActivityNotFoundException e) {
                    openExternal(Uri.parse("https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + q));
                }
            });
        }

        /** Lê o texto de uma foto (comanda) com o ML Kit, dentro do celular. Responde em window.__mbOcrDone(id, texto, erro). */
        @JavascriptInterface
        public void recognizeText(String dataUrl, String id) {
            try {
                String b64 = dataUrl.substring(dataUrl.indexOf(',') + 1);
                byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
                android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) { ocrDone(id, "", "Foto inválida"); return; }
                com.google.mlkit.vision.common.InputImage image = com.google.mlkit.vision.common.InputImage.fromBitmap(bmp, 0);
                com.google.mlkit.vision.text.TextRecognizer recognizer = com.google.mlkit.vision.text.TextRecognition.getClient(
                    com.google.mlkit.vision.text.latin.TextRecognizerOptions.DEFAULT_OPTIONS);
                recognizer.process(image)
                    .addOnSuccessListener(text -> ocrDone(id, text.getText(), ""))
                    .addOnFailureListener(e -> ocrDone(id, "", String.valueOf(e.getMessage())))
                    .addOnCompleteListener(t -> recognizer.close());
            } catch (Throwable e) {
                ocrDone(id, "", String.valueOf(e.getMessage()));
            }
        }

        @JavascriptInterface
        public void vibrate(String pattern) {
            try {
                String[] parts = pattern.split(",");
                long[] p = new long[parts.length + 1];
                for (int i = 0; i < parts.length; i++) p[i + 1] = Long.parseLong(parts[i].trim());
                android.os.Vibrator v = (android.os.Vibrator) getSystemService(VIBRATOR_SERVICE);
                if (v != null) v.vibrate(android.os.VibrationEffect.createWaveform(p, -1));
            } catch (Exception ignored) { }
        }

        /** Aviso de chegada no cliente (funciona com o Maps/Waze aberto por cima). json vazio desliga. */
        @JavascriptInterface
        public void setArrivalAlert(String json) {
            runOnUiThread(() -> {
                if (json != null && !json.isEmpty() && !hasLocationPermission()) askPermissions();
                LocationService.setArrival(MainActivity.this, json);
            });
        }

        @JavascriptInterface
        public void share(String text) {
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(send, "Enviar rastreio"));
            });
        }

        @JavascriptInterface
        public void startTracking(String json) {
            runOnUiThread(() -> {
                if (!hasLocationPermission()) { askPermissions(); }
                LocationService.start(MainActivity.this, json);
            });
        }

        @JavascriptInterface
        public void stopTracking() {
            runOnUiThread(() -> LocationService.stop(MainActivity.this));
        }

        @JavascriptInterface
        public boolean isTracking() {
            return LocationService.isRunning();
        }

        @JavascriptInterface
        public void requestPermissions() {
            runOnUiThread(MainActivity.this::askPermissions);
        }

        @JavascriptInterface
        public String deviceModel() {
            return Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE;
        }

        @JavascriptInterface
        public String appVersion() {
            return BuildConfig.VERSION_NAME;
        }
    }
}
