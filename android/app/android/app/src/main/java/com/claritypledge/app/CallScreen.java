package com.claritypledge.app;

import android.animation.ValueAnimator;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.AnimationUtils;
import android.view.animation.PathInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.widget.TextViewCompat;
import java.util.Locale;

/**
 * P1943: what a locked phone shows while a call rings. The twin of the page's phone screen (IncomingCall.tsx, Ringing):
 * same ground, picture, rings, words and dock, 1 px there = 1 dp here. Change one, change the other;
 * src/tests/p1943-call-screen-twins.test.ts compares the words and colours. Only draws: IncomingCallActivity decides.
 *
 * It lays itself out from its own size, so a turned phone needs nothing from the activity: the picture and an Accept
 * under way stay as they are.
 */
final class CallScreen extends FrameLayout {
    static final int GROUND = 0xFF171717;   // neutral-900
    static final int DOCK = 0xFF262626;     // neutral-800
    static final int ACCEPT = 0xFF16A34A;   // green-600
    static final int DECLINE = 0xFFDC2626;  // red-600
    static final int RING = 0xFF93C5FD;     // blue-300
    static final int INITIALS = 0xFF3B82F6; // person-avatar.tsx, DEFAULT_AVATAR_COLOR
    /** At this height or less the page turns to one scrolling column without rings. */
    private static final int LOW_DP = 500;
    private static final int PICTURE_DP = 96;
    /** The room the widest ring needs around the picture: (1.5 - 1) / 2 of its size. */
    private static final int RING_ROOM_DP = 24;

    private final String caller;
    private final boolean video;
    private final Runnable onDecline;
    private final Runnable onAccept;
    private Bitmap photo;
    private Boolean low;
    private boolean quiet;
    private FrameLayout picture;
    private Rings rings;
    private View callerBlock;
    private TextView brand;

    CallScreen(Context c, String caller, boolean video, Runnable onDecline, Runnable onAccept) {
        super(c);
        this.caller = caller;
        this.video = video;
        this.onDecline = onDecline;
        this.onAccept = onAccept;
        setBackgroundColor(GROUND);
        // Between the phone's bars, as MainActivity.fitBetweenSystemBars places the page.
        ViewCompat.setOnApplyWindowInsetsListener(this, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
    }

    /** The caller's picture has arrived: it takes the initials' place. */
    void setPhoto(Bitmap bitmap) {
        photo = bitmap;
        if (picture != null) fillPicture();
    }

    /** Accept was pressed: nothing rings any more. */
    void stopRings() {
        quiet = true;
        if (rings != null) rings.setVisibility(INVISIBLE);
    }

    // ── Layout ──

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        int room = MeasureSpec.getSize(heightSpec) - getPaddingTop() - getPaddingBottom();
        boolean isLow = room <= dp(LOW_DP);
        if (low == null || low != isLow) {
            low = isLow;
            removeAllViews();
            if (isLow) buildLow(); else buildUpright();
        }
        super.onMeasure(widthSpec, heightSpec);
    }

    @Override
    protected void onLayout(boolean changed, int l, int t, int r, int b) {
        super.onLayout(changed, l, t, r, b);
        if (brand == null) return;
        // The product's name takes no room from the caller: where it would touch the picture's rings, it is not shown.
        int[] mine = new int[2], theirs = new int[2];
        brand.getLocationInWindow(mine);
        callerBlock.getLocationInWindow(theirs);
        brand.setVisibility(mine[1] + brand.getHeight() <= theirs[1] - dp(RING_ROOM_DP) ? VISIBLE : INVISIBLE);
    }

    /** The caller centred in the room above the dock; that room scrolls when large text does not fit. */
    private void buildUpright() {
        LinearLayout column = column();
        ScrollView room = scroller();
        room.setPadding(dp(24), dp(32), dp(24), dp(32));
        callerBlock = callerBlock(true);
        room.addView(centred(callerBlock));
        column.addView(room, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        LinearLayout.LayoutParams dock = wrap();
        dock.bottomMargin = dp(28);
        column.addView(dock(64, 16, 14, 12), dock);
        addView(column, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        brand = text(getContext().getString(R.string.call_brand), 14, 20, white(60));
        LayoutParams top = new LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        top.topMargin = dp(12);
        addView(brand, top);
    }

    /** A phone held sideways: one centred column that scrolls. */
    private void buildLow() {
        brand = null;
        rings = null;
        ScrollView all = scroller();
        all.setPadding(dp(24), dp(8), dp(24), dp(8));
        LinearLayout column = column();
        column.setGravity(Gravity.CENTER);
        callerBlock = callerBlock(false);
        column.addView(callerBlock, wrap());
        LinearLayout.LayoutParams dock = wrap();
        dock.topMargin = dp(16);
        column.addView(dock(56, 8, 8, 8), dock);
        all.addView(column);
        addView(all, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private View callerBlock(boolean withRings) {
        LinearLayout block = column();
        int around = withRings ? RING_ROOM_DP : 0;
        FrameLayout stage = new FrameLayout(getContext());
        if (withRings) {
            rings = new Rings(getContext());
            rings.setVisibility(quiet ? INVISIBLE : VISIBLE);
            stage.addView(rings);
        }
        picture = new FrameLayout(getContext());
        picture.setClipToOutline(true);
        picture.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        fillPicture();
        stage.addView(picture, new LayoutParams(dp(PICTURE_DP), dp(PICTURE_DP), Gravity.CENTER));
        // The rings' room lies outside the block's own measure: the picture is placed as if they were not there.
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(dp(PICTURE_DP + 2 * around), dp(PICTURE_DP + 2 * around));
        sp.topMargin = -dp(around);
        sp.bottomMargin = dp(withRings ? 28 : 12) - dp(around);
        block.addView(stage, sp);
        block.setClipChildren(false);

        TextView name = text(caller, 20, 28, Color.WHITE);
        // Made from the view's own font: some phones have one that Typeface.DEFAULT does not name.
        if (Build.VERSION.SDK_INT >= 28) name.setTypeface(Typeface.create(name.getTypeface(), 600, false));
        else name.setTypeface(name.getTypeface(), Typeface.BOLD);
        name.setMaxWidth(dp(288));
        name.setMaxLines(2);
        name.setContentDescription(getContext().getString(R.string.incoming_from, caller));
        block.addView(name, wrap());

        TextView status = text(getContext().getString(video ? R.string.incoming_video : R.string.incoming_voice), 14, 20, white(75));
        if (video) {
            Drawable camera = getContext().getDrawable(R.drawable.ic_call_video).mutate();
            camera.setTint(white(75));
            camera.setBounds(0, 0, dp(16), dp(16));
            status.setCompoundDrawablesRelative(camera, null, null, null);
            status.setCompoundDrawablePadding(dp(6));
        }
        block.addView(status, wrap());
        return block;
    }

    /** The picture, or the caller's initials until it arrives and when there is none. */
    private void fillPicture() {
        picture.removeAllViews();
        picture.setBackground(oval(photo == null ? INITIALS : GROUND));
        View content;
        if (photo != null) {
            ImageView image = new ImageView(getContext());
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            image.setImageBitmap(photo);
            content = image;
        } else {
            TextView letters = new TextView(getContext());
            letters.setText(initials(caller));
            letters.setTextColor(Color.WHITE);
            letters.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 30); // dp: the circle does not grow with the text size
            letters.setTypeface(letters.getTypeface(), Typeface.BOLD);
            letters.setGravity(Gravity.CENTER);
            letters.setIncludeFontPadding(false);
            content = letters;
        }
        picture.addView(content, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** Decline left, Accept right, each centred in a 104 dp column. */
    private View dock(int circle, int side, int above, int under) {
        LinearLayout dock = new LinearLayout(getContext());
        dock.setLayoutDirection(LAYOUT_DIRECTION_LTR); // the page never mirrors it
        dock.setPadding(dp(side), dp(above), dp(side), dp(under));
        GradientDrawable ground = new GradientDrawable();
        ground.setColor(DOCK);
        ground.setCornerRadius(dp(999));
        ground.setStroke(dp(1), white(9));
        dock.setBackground(ground);
        dock.addView(control(R.string.decline, R.drawable.ic_call_decline, DECLINE, circle, onDecline), new LinearLayout.LayoutParams(dp(104), ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams right = new LinearLayout.LayoutParams(dp(104), ViewGroup.LayoutParams.WRAP_CONTENT);
        right.leftMargin = dp(32);
        dock.addView(control(R.string.accept, video ? R.drawable.ic_call_video : R.drawable.ic_call_accept, ACCEPT, circle, onAccept), right);
        return dock;
    }

    /** A round button with its word under it. The circle is the control; its word is not read a second time. */
    private View control(int label, int icon, int color, int circle, Runnable onPress) {
        LinearLayout column = column();
        ImageButton b = new ImageButton(getContext());
        b.setImageResource(icon);
        b.setScaleType(ImageView.ScaleType.CENTER);
        b.setPadding(0, 0, 0, 0);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(white(30)), oval(color), null));
        b.setContentDescription(getContext().getString(label));
        b.setOnClickListener(v -> onPress.run());
        column.addView(b, new LinearLayout.LayoutParams(dp(circle), dp(circle)));
        TextView word = text(getContext().getString(label), 12, 16, white(80));
        word.setMaxLines(1);
        word.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams wp = wrap();
        wp.topMargin = dp(6);
        column.addView(word, wp);
        return column;
    }

    // ── Small parts ──

    private LinearLayout column() {
        LinearLayout l = new LinearLayout(getContext());
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER_HORIZONTAL);
        return l;
    }

    private ScrollView scroller() {
        ScrollView s = new ScrollView(getContext());
        s.setFillViewport(true);
        s.setClipToPadding(false); // the rings may use the room around the caller
        s.setVerticalScrollBarEnabled(false);
        return s;
    }

    private View centred(View v) {
        LinearLayout l = column();
        l.setGravity(Gravity.CENTER);
        l.setClipChildren(false);
        l.addView(v, wrap());
        return l;
    }

    private static LinearLayout.LayoutParams wrap() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    /** Text in sp whose first and last lines stand as in the page's line box of `line` px. */
    private TextView text(String s, int sp, int line, int color) {
        TextView t = new TextView(getContext());
        t.setText(s);
        t.setTextColor(color);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        t.setEllipsize(TextUtils.TruncateAt.END);
        float ascent = 0.927f * sp, descent = 0.244f * sp, lead = (line - ascent - descent) / 2;
        TextViewCompat.setFirstBaselineToTopHeight(t, sp(lead + ascent));
        TextViewCompat.setLastBaselineToBottomHeight(t, sp(lead + descent));
        return t;
    }

    private static GradientDrawable oval(int color) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.OVAL);
        d.setColor(color);
        return d;
    }

    private static int white(int percent) {
        return Color.argb(Math.round(255 * percent / 100f), 255, 255, 255);
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private int sp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v, getResources().getDisplayMetrics()));
    }

    /** The page's getInitials (src/lib/utils.ts): the first letters of the first and the last word. */
    static String initials(String name) {
        String n = name == null ? "" : name.trim();
        if (n.isEmpty()) return "?";
        String[] words = n.split("\\s+");
        String letters = first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : "");
        return letters.toUpperCase(Locale.ROOT);
    }

    private static String first(String word) {
        return word.substring(0, word.offsetByCodePoints(0, 1));
    }

    /**
     * Three waves from the picture's edge to 1.5 times its size, 1 s apart, 3 s each (CallRings.tsx, `.call-ring`). Drawn
     * by the clock, not by an animator: with animations switched off an animator jumps to its end, which is invisible,
     * where the page leaves one still ring. Nothing is drawn, and nothing runs, while the screen is not visible.
     */
    private static final class Rings extends View {
        private static final long WAVE_MS = 3000, APART_MS = 1000;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final PathInterpolator easeOut = new PathInterpolator(0f, 0f, 0.58f, 1f);
        private final float density = getResources().getDisplayMetrics().density;
        private long start = -1;

        Rings(Context c) {
            super(c);
            paint.setStyle(Paint.Style.STROKE);
            paint.setColor(RING);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            if (!ValueAnimator.areAnimatorsEnabled()) {
                ring(canvas, 1.25f, 0.18f);
                return;
            }
            long now = AnimationUtils.currentAnimationTimeMillis();
            if (start < 0) start = now;
            for (int i = 0; i < 3; i++) {
                long t = now - start - i * APART_MS;
                // A wave that starts later waits at the picture's edge, as on the page.
                float p = t <= 0 ? 0f : easeOut.getInterpolation((t % WAVE_MS) / (float) WAVE_MS);
                ring(canvas, 1f + 0.5f * p, 0.4f * (1f - p));
            }
            postInvalidateOnAnimation();
        }

        private void ring(Canvas canvas, float scale, float alpha) {
            float line = 1.5f * density;
            paint.setStrokeWidth(line * scale);
            paint.setAlpha(Math.round(255 * alpha));
            canvas.drawCircle(getWidth() / 2f, getHeight() / 2f, (PICTURE_DP * density - line) / 2f * scale, paint);
        }
    }
}
