package br.com.motoboysblumenau.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Serviço em primeiro plano que envia a posição do motoboy para o rastreio
 * (tracking/{token}.courier no Firestore) a cada ~10 s, mesmo com a tela desligada.
 */
public final class LocationService extends Service implements LocationListener {
    private static final String CHANNEL = "rastreio";
    private static final int NOTIFICATION_ID = 7;
    private static final String ALERT_CHANNEL = "chegada";
    private static final int ALERT_ID = 8;
    private static final String PREFS = "mb_tracking";
    private static final long MIN_INTERVAL_MS = 10_000;

    private static volatile boolean running = false;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private LocationManager locationManager;
    private JSONObject config;
    private JSONObject arrival;
    private String alertedId;
    private String idToken;
    private long idTokenExpiresAt;
    private long lastSentAt;

    public static boolean isRunning() { return running; }

    public static void start(Context ctx, String json) {
        ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("config", json).apply();
        Intent i = new Intent(ctx, LocationService.class);
        ContextCompat.startForegroundService(ctx, i);
    }

    public static void stop(Context ctx) {
        ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove("config").apply();
        refresh(ctx);
    }

    /** Aviso de chegada (aba Fixo): {id, lat, lng, radius, title, text}. Vazio desliga. */
    public static void setArrival(Context ctx, String json) {
        SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit();
        if (json == null || json.isEmpty()) e.remove("arrival"); else e.putString("arrival", json);
        e.apply();
        refresh(ctx);
    }

    private static boolean hasWork(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, MODE_PRIVATE);
        return p.getString("config", null) != null || p.getString("arrival", null) != null;
    }

    private static void refresh(Context ctx) {
        if (hasWork(ctx)) ContextCompat.startForegroundService(ctx, new Intent(ctx, LocationService.class));
        else ctx.stopService(new Intent(ctx, LocationService.class));
    }

    public static void resumeIfConfigured(Context ctx) {
        if (hasWork(ctx) && !running) {
            ContextCompat.startForegroundService(ctx, new Intent(ctx, LocationService.class));
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        try {
            config = new JSONObject(prefs.getString("config", "{}"));
        } catch (Exception e) {
            config = new JSONObject();
        }
        try {
            String a = prefs.getString("arrival", null);
            arrival = a == null ? null : new JSONObject(a);
        } catch (Exception e) {
            arrival = null;
        }
        if (tokenCount() == 0 && arrival == null) {
            startInForeground(); // o Android exige isso antes de parar
            stopSelf();
            running = false;
            return START_NOT_STICKY;
        }
        idToken = null;
        startInForeground();
        startLocationUpdates();
        running = true;
        return START_STICKY;
    }

    private void startInForeground() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Rastreio ao vivo", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Mostra quando sua localização está sendo enviada ao cliente");
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE);
        int count = tokenCount();
        String title = count > 0 ? "Rastreio ao vivo ligado" : "Fixo: entrega em andamento";
        String text = count == 0 ? "Vou te avisar quando chegar no cliente"
            : count == 1 ? "O cliente está vendo sua localização" : count + " clientes estão vendo sua localização";
        Notification n = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(pi)
            .build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, n);
        }
    }

    private void startLocationUpdates() {
        if (locationManager == null) locationManager = getSystemService(LocationManager.class);
        locationManager.removeUpdates(this);
        boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) return;
        try {
            if (fine && locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 5000, 10, this, Looper.getMainLooper());
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 10000, 20, this, Looper.getMainLooper());
            }
        } catch (SecurityException ignored) { }
    }

    private int tokenCount() {
        JSONArray t = config == null ? null : config.optJSONArray("tokens");
        return t == null ? 0 : t.length();
    }

    /** Notificação bem chamativa ao chegar perto do cliente (aparece por cima do Maps/Waze). */
    private void checkArrival(Location loc) {
        if (arrival == null) return;
        String id = arrival.optString("id");
        if (id.equals(alertedId)) return;
        double radius = arrival.optDouble("radius", 150);
        JSONArray pts = arrival.optJSONArray("points");
        if (pts == null) return;
        boolean inside = false;
        float[] d = new float[1];
        for (int i = 0; i < pts.length() && !inside; i++) {
            JSONArray p = pts.optJSONArray(i);
            if (p == null) continue;
            Location.distanceBetween(loc.getLatitude(), loc.getLongitude(), p.optDouble(0), p.optDouble(1), d);
            inside = d[0] <= radius;
        }
        if (!inside) return;
        alertedId = id;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(ALERT_CHANNEL, "Chegada no cliente", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Aviso bem visível quando você chega no cliente (aba Fixo)");
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] {0, 600, 250, 600, 250, 900});
        nm.createNotificationChannel(ch);
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE);
        String text = arrival.optString("text");
        Notification n = new Notification.Builder(this, ALERT_CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setContentTitle(arrival.optString("title", "Chegando no cliente"))
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setCategory(Notification.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build();
        nm.notify(ALERT_ID, n);
    }

    @Override
    public void onLocationChanged(Location location) {
        checkArrival(location);
        if (tokenCount() == 0) return;
        long now = System.currentTimeMillis();
        if (now - lastSentAt < MIN_INTERVAL_MS) return;
        lastSentAt = now;
        io.execute(() -> send(location));
    }

    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }
    @Override public void onProviderEnabled(String provider) { }
    @Override public void onProviderDisabled(String provider) { }

    private void send(Location loc) {
        try {
            String token = freshIdToken();
            if (token == null) return;
            JSONArray tokens = config.optJSONArray("tokens");
            String project = config.optString("projectId");
            JSONObject courier = new JSONObject()
                .put("lat", new JSONObject().put("doubleValue", loc.getLatitude()))
                .put("lng", new JSONObject().put("doubleValue", loc.getLongitude()))
                .put("accuracy", new JSONObject().put("doubleValue", loc.hasAccuracy() ? loc.getAccuracy() : 0))
                .put("speed", loc.hasSpeed() ? new JSONObject().put("doubleValue", loc.getSpeed()) : new JSONObject().put("nullValue", JSONObject.NULL))
                .put("heading", loc.hasBearing() ? new JSONObject().put("doubleValue", loc.getBearing()) : new JSONObject().put("nullValue", JSONObject.NULL))
                .put("at", new JSONObject().put("stringValue", isoNow()));
            JSONObject body = new JSONObject().put("fields",
                new JSONObject().put("courier", new JSONObject().put("mapValue", new JSONObject().put("fields", courier))));
            for (int i = 0; i < tokens.length(); i++) {
                String t = tokens.getString(i);
                String url = "https://firestore.googleapis.com/v1/projects/" + project
                    + "/databases/(default)/documents/tracking/" + URLEncoder.encode(t, "UTF-8")
                    + "?updateMask.fieldPaths=courier&currentDocument.exists=true";
                http("PATCH", url, body.toString(), token, "application/json");
            }
        } catch (Exception ignored) { }
    }

    private String freshIdToken() throws Exception {
        if (idToken != null && System.currentTimeMillis() < idTokenExpiresAt - 60_000) return idToken;
        String refresh = config.optString("refreshToken");
        String key = config.optString("apiKey");
        String form = "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(refresh, "UTF-8");
        String[] res = http("POST", "https://securetoken.googleapis.com/v1/token?key=" + key, form, null, "application/x-www-form-urlencoded");
        if (!"200".equals(res[1])) return null;
        JSONObject data = new JSONObject(res[0]);
        idToken = data.getString("id_token");
        idTokenExpiresAt = System.currentTimeMillis() + Long.parseLong(data.optString("expires_in", "3600")) * 1000L;
        String newRefresh = data.optString("refresh_token", refresh);
        if (!newRefresh.equals(refresh)) {
            config.put("refreshToken", newRefresh);
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("config", config.toString()).apply();
        }
        return idToken;
    }

    /** Retorna [corpo, código HTTP]. PATCH é enviado como POST + X-HTTP-Method-Override. */
    private static String[] http(String method, String url, String body, String bearer, String contentType) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(15000);
        c.setRequestMethod("POST");
        if ("PATCH".equals(method)) c.setRequestProperty("X-HTTP-Method-Override", "PATCH");
        c.setRequestProperty("Content-Type", contentType);
        if (bearer != null) c.setRequestProperty("Authorization", "Bearer " + bearer);
        c.setDoOutput(true);
        try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
        int code = c.getResponseCode();
        InputStream is = code < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (is != null) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) out.write(buf, 0, n);
            is.close();
        }
        c.disconnect();
        return new String[] { out.toString("UTF-8"), String.valueOf(code) };
    }

    private static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    @Override
    public void onDestroy() {
        running = false;
        if (locationManager != null) locationManager.removeUpdates(this);
        io.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
