package com.thscity.playvoice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * Serviço de primeiro plano tipo microphone: mantém o processo (e o WebView
 * com a call WebRTC) vivo enquanto o jogador abre outro app.
 * Notificação persistente com VOLTAR À SALA e MUTAR/DESMUTAR.
 */
public class VoiceForegroundService extends Service {

    public static final String ACTION_TOGGLE_MUTE = "com.thscity.playvoice.TOGGLE_MUTE";
    public static final String EXTRA_ROOM_NAME = "room_name";
    public static final String EXTRA_MUTED = "muted";

    private static final String CHANNEL_ID = "playvoice_call";
    private static final int NOTIFICATION_ID = 77;

    /** Ponte pro MainActivity executar o mute no app web. */
    public interface MuteToggleListener {
        void onToggleMute();
    }

    private static MuteToggleListener muteToggleListener;

    public static void setMuteToggleListener(MuteToggleListener listener) {
        muteToggleListener = listener;
    }

    private PowerManager.WakeLock wakeLock;
    private String roomName = "";
    private boolean muted = false;

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID, "Sala de voz", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Mantém a conversa de voz ativa durante o jogo");
            manager.createNotificationChannel(channel);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_TOGGLE_MUTE.equals(intent.getAction())) {
            muted = !muted;
            MuteToggleListener listener = muteToggleListener;
            if (listener != null) {
                listener.onToggleMute();
            }
            showNotification();
            return START_STICKY;
        }
        if (intent != null) {
            String name = intent.getStringExtra(EXTRA_ROOM_NAME);
            if (name != null) {
                roomName = name;
            }
            muted = intent.getBooleanExtra(EXTRA_MUTED, muted);
        }
        showNotification();
        acquireWakeLock();
        return START_STICKY;
    }

    private void showNotification() {
        Intent openApp = new Intent(this, MainActivity.class);
        openApp.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
                this, 0, openApp,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent toggleMute = new Intent(this, VoiceForegroundService.class);
        toggleMute.setAction(ACTION_TOGGLE_MUTE);
        PendingIntent mutePending = PendingIntent.getService(
                this, 1, toggleMute,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        String title = "RS DISCORD — sala conectada";
        String text = (roomName == null || roomName.isEmpty() ? "Você está na sala de voz." : "Sala: " + roomName)
                + (muted ? " · Microfone mutado" : " · Microfone aberto");

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        Notification notification = builder
                .setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentIntent(openPending)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(
                        android.R.drawable.ic_menu_revert, "VOLTAR À SALA", openPending).build())
                .addAction(new Notification.Action.Builder(
                        muted ? android.R.drawable.ic_lock_silent_mode_off
                              : android.R.drawable.ic_lock_silent_mode,
                        muted ? "DESMUTAR" : "MUTAR", mutePending).build())
                .build();

        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void acquireWakeLock() {
        PowerManager powerManager = getSystemService(PowerManager.class);
        if (powerManager != null && (wakeLock == null || !wakeLock.isHeld())) {
            wakeLock = powerManager.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK, "playvoice:call");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(4 * 60 * 60 * 1000L); // teto de 4h por segurança
        }
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
