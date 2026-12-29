package com.claritypledge.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * P1930: the notification of a chat message. One per chat: a later message replaces it. The server writes the title and
 * the text (a first message from a stranger names the sender only), so nothing is worded here.
 *
 * Every notice has its own tag ("msg:" and the chat), so it can never touch a call's notification, whatever its number.
 */
final class MessageNotice {
    static final String CHANNEL = "messages";
    private static final String TAG_PREFIX = "msg:";
    private static final int ID = 0x1930;
    /** Held while a notice is posted, and while the account or the chat in view changes: none is posted for either too late. */
    private static final Object LOCK = new Object();

    final String conv;
    final String forUser;
    final String title;
    final String body;

    private MessageNotice(String conv, String forUser, String title, String body) {
        this.conv = conv;
        this.forUser = forUser;
        this.title = title;
        this.body = body;
    }

    /** Null unless the chat and the account are well formed and there is a title. */
    static MessageNotice from(Map<String, String> d) {
        String conv = d.get("conv"), forUser = d.get("for"), title = d.get("title"), body = d.get("body");
        if (conv == null || !CallRing.UUID.matcher(conv).matches()) return null;
        if (forUser == null || !CallRing.UUID.matcher(forUser).matches()) return null;
        if (title == null || title.trim().isEmpty()) return null;
        return new MessageNotice(conv, forUser, title.trim(), body == null ? "" : body.trim());
    }

    static void ensureChannel(Context c) {
        c.getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, Words.of(c, R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH));
    }

    /** Notifications are allowed and the person has not turned "Messages" off. The channel must exist to be asked. */
    static boolean canShow(Context c) {
        ensureChannel(c);
        NotificationChannel ch = c.getSystemService(NotificationManager.class).getNotificationChannel(CHANNEL);
        return CallRing.notificationsEnabled(c) && ch != null && ch.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    /** From the push receiver. Shows nothing for another account, or for the chat the person is looking at. */
    static void post(Context c, MessageNotice m) {
        if (!canShow(c)) { Log.i(CallRing.TAG, "message ignored: turned off"); return; }
        Intent open = new Intent(c, MainActivity.class)
            .setAction(MainActivity.ACTION_OPEN_MESSAGE)
            .putExtra(MainActivity.EXTRA_CONV, m.conv)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent p = PendingIntent.getActivity(c, 6 ^ m.conv.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_message)
            .setContentTitle(m.title)
            .setContentText(m.body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(m.body))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            // The phone's own lock-screen setting decides whether the text shows while locked.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            // Not removed by the tap: the page may have to stay where it is (a live session), and then the notice waits.
            .setAutoCancel(false)
            .setContentIntent(p)
            .build();
        synchronized (LOCK) {
            if (!m.forUser.equals(CallRing.account(c))) { Log.i(CallRing.TAG, "message ignored: another account"); return; }
            if (MainActivity.isShowingChat(m.conv) && !CallRing.phoneLocked(c)) { Log.i(CallRing.TAG, "message ignored: chat open"); return; }
            c.getSystemService(NotificationManager.class).notify(TAG_PREFIX + m.conv, ID, n);
            POSTED.add(TAG_PREFIX + m.conv);
        }
        Log.i(CallRing.TAG, "message shown");
    }

    /** The page shows this chat now (null: none), so its notice goes and none follows while it stays in view. */
    static void inView(Context c, String conv) {
        synchronized (LOCK) {
            MainActivity.setOpenChat(conv);
            if (conv != null) clear(c, conv);
        }
    }

    /** The app is in front again with this chat still in view: a notice that came meanwhile (a dialog over the app) goes. */
    static void backInFront(Context c, String conv) {
        synchronized (LOCK) {
            if (conv != null && !CallRing.phoneLocked(c)) clear(c, conv);
        }
    }

    /** The chat was read: its notice has nothing left to say. */
    static void clear(Context c, String conv) {
        c.getSystemService(NotificationManager.class).cancel(TAG_PREFIX + conv, ID);
    }

    /**
     * Tags this process has posted. Android puts a notification up a moment after notify() returns, so one posted just before
     * a sign-out may not be in its list of active ones yet; a cancel sent after it still takes it down.
     */
    private static final Set<String> POSTED = new HashSet<>();

    /** Who is signed in changed: the previous person's notices go with them, and none can follow. */
    static void changeAccount(Context c, String userId, String anonKey) {
        synchronized (LOCK) {
            String before = CallRing.account(c);
            CallRing.setAccount(c, userId, anonKey);
            if (userId != null && userId.equals(before)) return;
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            for (String tag : POSTED) nm.cancel(tag, ID);
            POSTED.clear();
            for (StatusBarNotification s : nm.getActiveNotifications()) {
                if (s.getTag() != null && s.getTag().startsWith(TAG_PREFIX)) nm.cancel(s.getTag(), s.getId());
            }
        }
    }
}
