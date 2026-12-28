package com.thscity.playvoice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/**
 * Compartilhamento de tela nativo (MediaProjection): captura a tela,
 * reduz para no máximo 720px de largura a ~10 fps, comprime em JPEG e
 * entrega os quadros ao app web, que desenha num canvas e publica como
 * vídeo WebRTC. Serviço de primeiro plano tipo mediaProjection.
 */
public class ScreenShareService extends Service {

    public static final String EXTRA_RESULT_CODE = "result_code";
    public static final String EXTRA_DATA = "data";
    public static final String ACTION_STOP = "com.thscity.playvoice.STOP_SCREEN";

    private static final String CHANNEL_ID = "playvoice_screen";
    private static final int NOTIFICATION_ID = 78;
    private static final int MAX_WIDTH = 720;
    private static final long FRAME_INTERVAL_MS = 100; // ~10 fps
    private static final int JPEG_QUALITY = 55;

    public interface FrameListener {
        void onFrame(String base64Jpeg, int width, int height);
        void onStopped();
        void onError(String message);
    }

    private static FrameListener listener;

    public static void setFrameListener(FrameListener l) {
        listener = l;
    }

    private MediaProjection projection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread thread;
    private Handler handler;
    private long lastFrameAt = 0;
    private boolean running = false;

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID, "Compartilhamento de tela", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Mostra que sua tela está sendo compartilhada na chamada");
            manager.createNotificationChannel(channel);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopCapture(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        showNotification();
        if (running) return START_STICKY;
        int resultCode = intent != null ? intent.getIntExtra(EXTRA_RESULT_CODE, 0) : 0;
        Intent data = intent != null ? intent.getParcelableExtra(EXTRA_DATA) : null;
        if (data == null) {
            fail("Permissão de tela não concedida.");
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            MediaProjectionManager manager =
                    (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            projection = manager.getMediaProjection(resultCode, data);
            projection.registerCallback(new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    stopCapture(true);
                    stopSelf();
                }
            }, null);
            startCapture();
            running = true;
        } catch (Exception e) {
            fail("Não consegui começar a compartilhar a tela neste aparelho.");
            stopSelf();
        }
        return START_STICKY;
    }

    private void startCapture() {
        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        DisplayMetrics metrics = new DisplayMetrics();
        wm.getDefaultDisplay().getRealMetrics(metrics);
        int width = metrics.widthPixels;
        int height = metrics.heightPixels;
        int dpi = metrics.densityDpi;
        if (width > MAX_WIDTH) {
            float scale = (float) MAX_WIDTH / width;
            width = MAX_WIDTH;
            height = Math.round(height * scale);
        }
        width = Math.max(2, width - (width % 2));
        height = Math.max(2, height - (height % 2));
        final int capW = width;
        final int capH = height;

        thread = new HandlerThread("playvoice-screen");
        thread.start();
        handler = new Handler(thread.getLooper());

        imageReader = ImageReader.newInstance(capW, capH, PixelFormat.RGBA_8888, 2);
        imageReader.setOnImageAvailableListener(reader -> {
            Image image = null;
            try {
                image = reader.acquireLatestImage();
                if (image == null) return;
                long now = System.currentTimeMillis();
                if (now - lastFrameAt < FRAME_INTERVAL_MS) return;
                lastFrameAt = now;
                Image.Plane plane = image.getPlanes()[0];
                ByteBuffer buffer = plane.getBuffer();
                int pixelStride = plane.getPixelStride();
                int rowStride = plane.getRowStride();
                int rowPadding = rowStride - pixelStride * capW;
                Bitmap bitmap = Bitmap.createBitmap(
                        capW + rowPadding / pixelStride, capH, Bitmap.Config.ARGB_8888);
                bitmap.copyPixelsFromBuffer(buffer);
                Bitmap cropped = rowPadding == 0
                        ? bitmap
                        : Bitmap.createBitmap(bitmap, 0, 0, capW, capH);
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                cropped.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
                String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                FrameListener l = listener;
                if (l != null) l.onFrame(base64, capW, capH);
                if (cropped != bitmap) cropped.recycle();
                bitmap.recycle();
            } catch (Exception ignored) {
                // quadro perdido não derruba o compartilhamento
            } finally {
                if (image != null) image.close();
            }
        }, handler);

        virtualDisplay = projection.createVirtualDisplay(
                "PlayVoiceTela", capW, capH, dpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(), null, handler);
    }

    private void showNotification() {
        Intent openApp = new Intent(this, MainActivity.class);
        openApp.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
                this, 2, openApp,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent stop = new Intent(this, ScreenShareService.class);
        stop.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
                this, 3, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        Notification notification = builder
                .setContentTitle("RS DISCORD — compartilhando sua tela")
                .setContentText("Quem está na chamada consegue ver sua tela.")
                .setSmallIcon(android.R.drawable.ic_menu_view)
                .setContentIntent(openPending)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(
                        android.R.drawable.ic_menu_close_clear_cancel, "PARAR", stopPending).build())
                .build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void fail(String message) {
        FrameListener l = listener;
        if (l != null) l.onError(message);
    }

    private void stopCapture(boolean notify) {
        boolean wasRunning = running;
        running = false;
        try { if (virtualDisplay != null) virtualDisplay.release(); } catch (Exception ignored) {}
        virtualDisplay = null;
        try { if (imageReader != null) imageReader.close(); } catch (Exception ignored) {}
        imageReader = null;
        try { if (projection != null) projection.stop(); } catch (Exception ignored) {}
        projection = null;
        if (thread != null) {
            thread.quitSafely();
            thread = null;
        }
        if (notify && wasRunning) {
            FrameListener l = listener;
            if (l != null) l.onStopped();
        }
    }

    @Override
    public void onDestroy() {
        stopCapture(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
