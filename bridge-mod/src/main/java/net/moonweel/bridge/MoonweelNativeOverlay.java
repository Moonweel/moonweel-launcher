package net.moonweel.bridge;

import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.fabricmc.fabric.api.client.rendering.v1.world.WorldRenderContext;
import net.fabricmc.fabric.api.client.rendering.v1.world.WorldRenderEvents;
import net.minecraft.class_1011; // NativeImage
import net.minecraft.class_1041; // Window
import net.minecraft.class_1043; // NativeImageBackedTexture
import net.minecraft.class_1060; // TextureManager
import net.minecraft.class_11719; // StyleSpriteSource
import net.minecraft.class_243;  // Vec3d
import net.minecraft.class_2561; // Text
import net.minecraft.class_2583; // Style
import net.minecraft.class_2960; // Identifier
import net.minecraft.class_310;  // MinecraftClient
import net.minecraft.class_327;  // TextRenderer
import net.minecraft.class_332;  // DrawContext
import net.minecraft.class_4184; // Camera
import net.minecraft.class_4587; // MatrixStack
import net.minecraft.class_4597; // VertexConsumerProvider
import net.minecraft.class_746;  // ClientPlayerEntity
import net.minecraft.class_9779; // RenderTickCounter
import org.joml.Matrix3x2fStack;
import org.joml.Matrix4f;
import org.joml.Quaternionf;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Native Minecraft 1.21.11 OpenGL renderer for Moonweel Launcher (v1.0.4):
 *  - Beat-tight 3D extruded floating song lyrics supporting Enhanced LRC word-level timestamps
 *    and vocal-duration-capped rhythmic word pacing (no dragging tail words into silent gaps),
 *    plus user live sync offset and zero-allocation per-frame caching for peak FPS.
 *  - Sleek translucent rounded corner Music HUD with live album cover texture, accent wash,
 *    animated equalizer bars, dynamic overlay hotkey badge, and cached formatted strings.
 */
final class MoonweelNativeOverlay {
    private static final class_2960 HUD_LAYER_ID = class_2960.method_60655("moonweel", "music_hud");
    private static final class_2960 ART_TEX_ID = class_2960.method_60655("moonweel", "album_art");
    private static final int FULL_BRIGHT = 0x00F000F0;
    private static final long DEFAULT_RHYTHM_LEAD_MS = 220L;

    private static final int[] INSET_5 = buildInsets(5);
    private static final int[] INSET_6 = buildInsets(6);
    private static final Quaternionf TMP_ROT = new Quaternionf();
    private static final Matrix4f TMP_MAT = new Matrix4f();

    // Anti-aliased pure-white 64x64 bitmap orb & impact ring glyphs (tinted live to active HD Sky color!)
    private static final class_2561 KARAOKE_ORB_TEXT = buildKaraokeGlyph("\uE702", "\u25CF");
    private static final class_2561 KARAOKE_RING_TEXT = buildKaraokeGlyph("\uE703", "\u25CB");

    private static class_2561 buildKaraokeGlyph(String glyph, String fallback) {
        try {
            class_2960 fontId = class_2960.method_60655("moonweel-bridge", "badge");
            class_11719 source = new class_11719.class_11721(fontId);
            // Leave Style color unset so draw(..., argb, ...) tints the pure-white orb PNG to any sky color
            class_2583 style = class_2583.field_24360.method_10982(Boolean.FALSE).method_27704(source);
            return class_2561.method_43470(glyph).method_10862(style);
        } catch (Throwable ignored) {
            return class_2561.method_43470(fallback);
        }
    }

    private static final class BounceState {
        final float[] wordCx = new float[8];
        int activeIdx;
        float ballX;
        float ballY;
        float squashX = 1.0f;
        float squashY = 1.0f;
        float impactAgeMs;
        boolean hasTrail;
        float trailX;
        float trailY;
    }

    private static final BounceState BOUNCE_WORLD = new BounceState();
    private static final BounceState BOUNCE_HUD = new BounceState();

    private static int resolveLyricsAccentRgb(MediaSnapshot snap) {
        int skyRgb = MoonweelClientBridge.getActiveSkyAccentRgb();
        if (skyRgb >= 0) {
            return brightenIfDark(skyRgb);
        }
        return brightenIfDark(snap.accentRgb);
    }

    private static void computeBounceState(
            int wordCount, int[] wordWidths, int totalW, int spaceW,
            WordChunkCursor cursor, long syncPos, boolean playing, float restY, BounceState out) {
        int n = Math.min(wordCount, out.wordCx.length);
        float cxRun = -totalW * 0.5f;
        for (int i = 0; i < n; i++) {
            float ww = wordWidths[i];
            out.wordCx[i] = cxRun + ww * 0.5f;
            cxRun += ww + spaceW;
        }
        int activeIdx = Math.max(0, Math.min(n - 1, cursor.revealedCount - 1));
        out.activeIdx = activeIdx;
        long t0 = cursor.revealAtMs[activeIdx];
        float ageMs = playing ? Math.max(0f, (float) (syncPos - t0)) : 320f;
        out.impactAgeMs = ageMs;
        out.squashX = 1.0f;
        out.squashY = 1.0f;
        out.hasTrail = false;

        if (n <= 0) {
            out.ballX = 0f;
            out.ballY = restY;
            return;
        }

        if (activeIdx == 0 && playing && ageMs < 115f) {
            float k = ageMs / 115f;
            float inv = 1.0f - k;
            out.ballX = out.wordCx[0];
            out.ballY = restY - inv * inv * 7.8f;
            float sq = (float) Math.sin(Math.PI * k) * 0.14f;
            out.squashX = 1.0f + sq;
            out.squashY = 1.0f - sq * 0.8f;
            return;
        }

        if (playing && activeIdx + 1 < n) {
            long t1 = cursor.revealAtMs[activeIdx + 1];
            long segDur = Math.max(85L, t1 - t0);
            float p = Math.max(0f, Math.min(1f, (float) (syncPos - t0) / (float) segDur));
            if (p <= 0.24f) {
                float q = p / 0.24f;
                float sq = (float) Math.sin(Math.PI * q);
                out.ballX = out.wordCx[activeIdx];
                out.ballY = restY + 0.55f * sq;
                out.squashX = 1.0f + 0.20f * sq;
                out.squashY = 1.0f - 0.16f * sq;
            } else {
                float u = (p - 0.24f) / 0.76f;
                float su = u * u * (3.0f - 2.0f * u);
                float x0 = out.wordCx[activeIdx];
                float x1 = out.wordCx[activeIdx + 1];
                float arcH = Math.min(14.5f, Math.max(6.8f, Math.abs(x1 - x0) * 0.28f));
                float air = (float) Math.sin(Math.PI * u);
                out.ballX = x0 + (x1 - x0) * su;
                out.ballY = restY - arcH * air;
                out.squashX = 1.0f - 0.08f * air;
                out.squashY = 1.0f + 0.12f * air;

                if (u > 0.08f && u < 0.94f) {
                    float up = Math.max(0f, u - 0.15f);
                    float sup = up * up * (3.0f - 2.0f * up);
                    out.hasTrail = true;
                    out.trailX = x0 + (x1 - x0) * sup;
                    out.trailY = restY - arcH * (float) Math.sin(Math.PI * up);
                }
            }
            return;
        }

        // Last word of chunk or paused: elastic landing squash then subtle rhythmic hover
        out.ballX = out.wordCx[activeIdx];
        if (playing && ageMs < 155f) {
            float q = ageMs / 155f;
            float sq = (float) Math.sin(Math.PI * q);
            out.ballY = restY + 0.55f * sq;
            out.squashX = 1.0f + 0.20f * sq;
            out.squashY = 1.0f - 0.16f * sq;
        } else {
            float bob = playing ? 1.85f * Math.abs((float) Math.sin((ageMs - 155f) * 0.0052f)) : 0f;
            out.ballY = restY - bob;
        }
    }

    private static void draw3dOrb(
            class_327 font, class_4597 consumers, class_327.class_6415 layer,
            Matrix4f baseMat, class_2561 glyph,
            float cx, float cy, float z, float scaleX, float scaleY, int argb) {
        if (((argb >>> 24) & 0xFF) < 6) return;
        TMP_MAT.set(baseMat).translate(cx, cy, z).scale(scaleX, scaleY, 1.0f);
        font.method_27522(glyph, -4.0f, -4.0f, argb, false, TMP_MAT, consumers, layer, 0, FULL_BRIGHT);
    }

    private static void draw2dOrb(
            class_332 ctx, class_327 font, class_2561 glyph,
            float cx, float cy, float scaleX, float scaleY, int argb) {
        if (((argb >>> 24) & 0xFF) < 6) return;
        Matrix3x2fStack mat = ctx.method_51448();
        mat.pushMatrix();
        mat.translate(cx, cy);
        mat.scale(scaleX, scaleY);
        ctx.method_51439(font, glyph, -4, -4, argb, false);
        mat.popMatrix();
    }

    private static volatile Path mediaFile;
    private static volatile Path artFile;
    private static long lastMediaMtime = -1L;
    private static long lastArtSeqLoadedFromDisk = -1L;

    private static volatile MediaSnapshot current = null;
    private static volatile byte[] pendingArtPng = null;
    private static volatile long pendingArtSeq = -1L;

    // Render-thread GPU texture state
    private static long uploadedArtSeq = -1L;
    private static boolean hasArtTexture = false;
    private static class_1043 artTexture = null;

    // Render-thread 3D floating world anchor state
    private static boolean anchorInit = false;
    private static String lastPosMode = "";
    private static String lastChunkKey = "";
    private static double curX, curY, curZ;
    private static float anchorYawDeg = 0f;
    private static long lastFrameNs = 0L;

    // Render-thread lyric chunk & glyph-width cache (eliminates per-frame regex/list allocations)
    private static String cachedPlanTrack = "";
    private static int cachedPlanIdx = -1;
    private static long cachedPlanTimeMs = -1L;
    private static String cachedPlanText = "";
    private static CachedLinePlan cachedPlan = null;

    // Render-thread HUD text cache
    private static String hudCacheKey = "";
    private static String hudCacheTitle = "";
    private static String hudCacheSub = "";
    private static long hudCacheLeftSec = -1L;
    private static String hudCacheLeftStr = "0:00";
    private static long hudCacheRightSec = -2L;
    private static String hudCacheRightStr = "--:--";

    private static final double[][] SIDE_POCKETS = new double[][] {
        // { distFwd, distRight, offY } — alternating compact pockets beside the player, well clear of right scoreboard
        { 2.65, -1.16, 0.28 },
        { 2.72,  0.52, 0.58 },
        { 2.70, -0.98, 0.62 },
        { 2.65,  0.42, 0.22 }
    };

    private static final class CachedLinePlan {
        final String[][] chunks;
        final long[][] exactWordTimes; // null when standard line-level LRC
        final int[] chunkWeights;
        final int totalChunkWeight;
        final int totalWords;
        final int totalChars;
        int spaceW = -1;
        int[][] wordWidths;
        int[] totalWidths;
        String[][] prefixJoined;

        CachedLinePlan(String[][] chunks, long[][] exactWordTimes, int[] chunkWeights, int totalChunkWeight, int totalWords, int totalChars) {
            this.chunks = chunks;
            this.exactWordTimes = exactWordTimes;
            this.chunkWeights = chunkWeights;
            this.totalChunkWeight = totalChunkWeight;
            this.totalWords = totalWords;
            this.totalChars = totalChars;
        }

        void ensureMeasured(class_327 font) {
            if (wordWidths != null && spaceW >= 0) return;
            spaceW = font.method_1727(" ");
            wordWidths = new int[chunks.length][];
            totalWidths = new int[chunks.length];
            prefixJoined = new String[chunks.length][];
            StringBuilder sb = new StringBuilder();
            for (int ci = 0; ci < chunks.length; ci++) {
                String[] ws = chunks[ci];
                int[] ww = new int[ws.length];
                String[] pj = new String[ws.length];
                int sum = 0;
                sb.setLength(0);
                for (int wi = 0; wi < ws.length; wi++) {
                    ww[wi] = font.method_1727(ws[wi]);
                    sum += ww[wi];
                    if (wi > 0) {
                        sum += spaceW;
                        sb.append(' ');
                    }
                    sb.append(ws[wi]);
                    pj[wi] = sb.toString();
                }
                wordWidths[ci] = ww;
                totalWidths[ci] = sum;
                prefixJoined[ci] = pj;
            }
        }
    }

    private static final class WordChunkCursor {
        CachedLinePlan plan;
        int chunkIndex;
        int revealedCount;
        long chunkEndMs;
        final long[] revealAtMs = new long[8];
    }

    private static final WordChunkCursor CURSOR_WORLD = new WordChunkCursor();
    private static final WordChunkCursor CURSOR_HUD = new WordChunkCursor();

    private static boolean loggedWorldErr = false;
    private static boolean loggedHudErr = false;

    private static final class LyricLine {
        final long timeMs;
        final String text;
        final long[] wordTimes;
        final String[] wordTokens;
        LyricLine(long timeMs, String text, long[] wordTimes, String[] wordTokens) {
            this.timeMs = timeMs;
            this.text = text;
            this.wordTimes = wordTimes;
            this.wordTokens = wordTokens;
        }
    }

    private static final class MediaSnapshot {
        final long ts;
        final boolean hudEnabled;
        final String hudCorner;
        final boolean lyricsEnabled;
        final String lyricsMode; // "3d" | "2d"
        final String lyricsPos;  // "side" | "front" | "sky"
        final long lyricsOffsetMs;
        final String hotkey;
        final boolean hasTrack;
        final boolean playing;
        final boolean isSpotify;
        final String appLabel;
        final String title;
        final String artist;
        final int accentRgb;
        final long basePosMs;
        final long durationMs;
        final long anchorMs;
        final double rate;
        final long artSeq;
        final LyricLine[] lines;
        final String trackKey;

        MediaSnapshot(
                long ts, boolean hudEnabled, String hudCorner,
                boolean lyricsEnabled, String lyricsMode, String lyricsPos,
                long lyricsOffsetMs, String hotkey,
                boolean hasTrack, boolean playing, boolean isSpotify,
                String appLabel, String title, String artist, int accentRgb,
                long basePosMs, long durationMs, long anchorMs, double rate,
                long artSeq, LyricLine[] lines) {
            this.ts = ts;
            this.hudEnabled = hudEnabled;
            this.hudCorner = hudCorner;
            this.lyricsEnabled = lyricsEnabled;
            this.lyricsMode = lyricsMode;
            this.lyricsPos = lyricsPos;
            this.lyricsOffsetMs = Math.max(-5000L, Math.min(5000L, lyricsOffsetMs));
            this.hotkey = (hotkey != null && !hotkey.isBlank() && hotkey.length() <= 12) ? hotkey.trim() : "F9";
            this.hasTrack = hasTrack;
            this.playing = playing;
            this.isSpotify = isSpotify;
            this.appLabel = appLabel;
            this.title = title;
            this.artist = artist;
            this.accentRgb = accentRgb & 0x00FFFFFF;
            this.basePosMs = basePosMs;
            this.durationMs = durationMs;
            this.anchorMs = anchorMs;
            this.rate = rate;
            this.artSeq = artSeq;
            this.lines = lines;
            this.trackKey = title + "\0" + artist + "\0" + durationMs;
        }

        long livePosMs(long nowMs) {
            long p = basePosMs;
            if (playing) {
                long elapsed = Math.max(0L, nowMs - anchorMs);
                if (durationMs > 0L) elapsed = Math.min(elapsed, durationMs + 5000L);
                p = basePosMs + Math.round(elapsed * rate);
            }
            if (p < 0L) p = 0L;
            if (durationMs > 0L && p > durationMs) p = durationMs;
            return p;
        }
    }

    static boolean register(Path configDir) {
        mediaFile = configDir.resolve("moonweel-media-live.json");
        artFile = configDir.resolve("moonweel-album-art.png");
        pollMediaFile();

        WorldRenderEvents.END_MAIN.register(MoonweelNativeOverlay::onRenderWorld);
        HudElementRegistry.addLast(HUD_LAYER_ID, MoonweelNativeOverlay::onRenderHud);
        return true;
    }

    static void pollMediaFile() {
        Path mf = mediaFile;
        if (mf == null) return;
        try {
            if (!Files.isRegularFile(mf)) {
                current = null;
                lastMediaMtime = -1L;
                return;
            }
            long mtime = Files.getLastModifiedTime(mf).toMillis();
            if (mtime == lastMediaMtime) return;
            String raw = Files.readString(mf, StandardCharsets.UTF_8);
            if (raw == null || raw.isBlank()) return;
            Map<String, Object> m = MoonweelBridgeMod.parseFlatOrNestedJson(raw);
            if (m.isEmpty()) return;
            lastMediaMtime = mtime;

            long ts = getLong(m, "ts", mtime);
            boolean hudEnabled = getBool(m, "hudEnabled", true);
            String hudCorner = getStr(m, "hudCorner", "top-right");
            boolean lyricsEnabled = getBool(m, "lyricsEnabled", true);
            String lyricsMode = getStr(m, "lyricsMode", "3d");
            String lyricsPos = normalizeLyricsPos(getStr(m, "lyricsPos", "side"));
            long lyricsOffsetMs = getLong(m, "lyricsOffsetMs", 0L);
            String hotkey = getStr(m, "hotkey", "F9");
            boolean hasTrack = getBool(m, "hasTrack", false);
            boolean playing = getBool(m, "playing", false);
            boolean isSpotify = getBool(m, "isSpotify", false);
            String appLabel = getStr(m, "appLabel", "Spotify");
            String title = getStr(m, "title", "");
            String artist = getStr(m, "artist", "");
            int accentRgb = parseHexRgb(getStr(m, "accent", isSpotify ? "#1db954" : "#38bdf8"), isSpotify ? 0x1DB954 : 0x38BDF8);
            long basePosMs = Math.max(0L, getLong(m, "positionMs", 0L));
            long durationMs = Math.max(0L, getLong(m, "durationMs", 0L));
            long anchorMs = getLong(m, "anchorMs", ts);
            double rate = getDouble(m, "rate", 1.0);
            if (rate <= 0.1 || rate > 4.0) rate = 1.0;
            long artSeq = getLong(m, "artSeq", 0L);

            List<LyricLine> list = new ArrayList<>();
            Object rawLines = m.get("lines");
            if (rawLines instanceof List<?> arr) {
                for (Object item : arr) {
                    if (item instanceof Map<?, ?> lm) {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> lmCast = (Map<String, Object>) lm;
                        long t = getLong(lmCast, "t", -1L);
                        String s = getStr(lmCast, "s", "").trim();
                        if (t < 0L) continue;
                        long[] wTimes = null;
                        String[] wToks = null;
                        Object rawWords = lmCast.get("w");
                        if (rawWords instanceof List<?> wArr && wArr.size() >= 2) {
                            List<Long> tl = new ArrayList<>(wArr.size());
                            List<String> sl = new ArrayList<>(wArr.size());
                            for (Object wi : wArr) {
                                if (wi instanceof Map<?, ?> wm) {
                                    @SuppressWarnings("unchecked")
                                    Map<String, Object> wmCast = (Map<String, Object>) wm;
                                    long wt = getLong(wmCast, "t", -1L);
                                    String ws = getStr(wmCast, "s", "").trim();
                                    if (wt >= 0L && !ws.isEmpty()) {
                                        tl.add(wt);
                                        sl.add(ws);
                                    }
                                }
                            }
                            if (tl.size() >= 2) {
                                wTimes = new long[tl.size()];
                                wToks = sl.toArray(new String[0]);
                                for (int k = 0; k < tl.size(); k++) wTimes[k] = tl.get(k);
                            }
                        }
                        list.add(new LyricLine(t, s, wTimes, wToks));
                    }
                }
            }

            current = new MediaSnapshot(
                    ts, hudEnabled, hudCorner,
                    lyricsEnabled, lyricsMode, lyricsPos,
                    lyricsOffsetMs, hotkey,
                    hasTrack, playing, isSpotify,
                    appLabel, title, artist, accentRgb,
                    basePosMs, durationMs, anchorMs, rate,
                    artSeq, list.toArray(new LyricLine[0]));

            if (artSeq <= 0L) {
                if (lastArtSeqLoadedFromDisk != 0L) {
                    lastArtSeqLoadedFromDisk = 0L;
                    pendingArtPng = new byte[0];
                    pendingArtSeq = 0L;
                }
            } else if (artSeq != lastArtSeqLoadedFromDisk) {
                Path af = artFile;
                if (af != null && Files.isRegularFile(af)) {
                    byte[] bytes = Files.readAllBytes(af);
                    if (bytes.length > 16 && bytes.length < 512 * 1024) {
                        lastArtSeqLoadedFromDisk = artSeq;
                        pendingArtPng = bytes;
                        pendingArtSeq = artSeq;
                    }
                }
            }
        } catch (Throwable ignored) {}
    }

    private static void syncAlbumArtTexture(class_310 mc) {
        long pSeq = pendingArtSeq;
        if (pSeq == uploadedArtSeq) return;
        byte[] bytes = pendingArtPng;
        uploadedArtSeq = pSeq;
        class_1060 tm = mc.method_1531();
        if (tm == null) return;
        if (bytes == null || bytes.length == 0) {
            hasArtTexture = false;
            return;
        }
        try {
            class_1011 img = class_1011.method_4309(new ByteArrayInputStream(bytes));
            class_1043 nextTex = new MoonweelClientBridge.SmoothTexture("moonweel_album_art", img);
            class_1043 prevTex = artTexture;
            tm.method_4616(ART_TEX_ID, nextTex);
            artTexture = nextTex;
            hasArtTexture = true;
            if (prevTex != null) {
                try { prevTex.close(); } catch (Throwable ignored) {}
            }
        } catch (Throwable t) {
            hasArtTexture = false;
        }
    }

    static final class UiMediaView {
        final boolean hasTrack;
        final boolean playing;
        final String title;
        final String artist;
        final String appLabel;
        final int accentRgb;
        final long livePosMs;
        final long durationMs;
        final boolean hudEnabled;
        final String hudCorner;
        final boolean lyricsEnabled;
        final String lyricsMode;
        final String lyricsPos;
        final long lyricsOffsetMs;
        final boolean hasLyrics;

        UiMediaView(boolean hasTrack, boolean playing, String title, String artist, String appLabel, int accentRgb,
                    long livePosMs, long durationMs, boolean hudEnabled, String hudCorner,
                    boolean lyricsEnabled, String lyricsMode, String lyricsPos, long lyricsOffsetMs, boolean hasLyrics) {
            this.hasTrack = hasTrack;
            this.playing = playing;
            this.title = title;
            this.artist = artist;
            this.appLabel = appLabel;
            this.accentRgb = accentRgb;
            this.livePosMs = livePosMs;
            this.durationMs = durationMs;
            this.hudEnabled = hudEnabled;
            this.hudCorner = hudCorner;
            this.lyricsEnabled = lyricsEnabled;
            this.lyricsMode = lyricsMode;
            this.lyricsPos = lyricsPos;
            this.lyricsOffsetMs = lyricsOffsetMs;
            this.hasLyrics = hasLyrics;
        }
    }

    static UiMediaView getUiMediaView(class_310 mc) {
        if (mc != null) {
            try { syncAlbumArtTexture(mc); } catch (Throwable ignored) {}
        }
        MediaSnapshot s = current;
        if (s == null) {
            return new UiMediaView(false, false, "", "", "Spotify", 0x1DB954, 0L, 0L, true, "top-right", true, "3d", "side", 0L, false);
        }
        long now = System.currentTimeMillis();
        return new UiMediaView(
                s.hasTrack, s.playing, s.title, s.artist, s.appLabel, brightenIfDark(s.accentRgb),
                s.livePosMs(now), s.durationMs, s.hudEnabled, s.hudCorner,
                s.lyricsEnabled, s.lyricsMode, s.lyricsPos, s.lyricsOffsetMs,
                s.lines != null && s.lines.length > 0
        );
    }

    static boolean hasAlbumArtTexture() {
        return hasArtTexture;
    }

    static class_2960 getAlbumArtTexId() {
        return ART_TEX_ID;
    }

    static String formatClockPublic(long sec) {
        return formatClockSec(sec);
    }

    // ==================== 3D IN-WORLD FLOATING LYRICS ====================
    private static void onRenderWorld(WorldRenderContext ctx) {
        MediaSnapshot snap = current;
        if (snap == null || !snap.lyricsEnabled || !"3d".equals(snap.lyricsMode)) {
            anchorInit = false;
            return;
        }
        if (!snap.hasTrack || snap.lines.length == 0) return;

        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1687 == null || mc.field_1724 == null || mc.field_1772 == null || mc.field_1773 == null) {
            anchorInit = false;
            return;
        }

        class_4587 matrices = ctx.matrices();
        class_4597 consumers = ctx.consumers();
        if (matrices == null || consumers == null) return;

        long nowMs = System.currentTimeMillis();
        long livePos = snap.livePosMs(nowMs);
        long syncPos = Math.max(0L, livePos + DEFAULT_RHYTHM_LEAD_MS + snap.lyricsOffsetMs);
        int idx = findActiveLine(snap.lines, syncPos);
        if (idx < 0 || snap.lines[idx].text.isEmpty()) return;

        if (!resolveWordChunk(snap.trackKey, snap.lines, idx, syncPos, snap.playing, CURSOR_WORLD)) return;
        CachedLinePlan plan = CURSOR_WORLD.plan;
        class_327 font = mc.field_1772;
        plan.ensureMeasured(font);

        try {
            class_4184 camera = mc.field_1773.method_19418();
            if (camera == null) return;
            class_243 camPos = camera.method_71156();
            class_746 player = mc.field_1724;
            float tickDelta = mc.method_61966().method_60637(false);
            class_243 eye = player.method_5836(tickDelta);
            float playerYaw = player.method_5705(tickDelta);

            long nowNs = System.nanoTime();
            float dt = lastFrameNs == 0L ? 0.016f : (float) ((nowNs - lastFrameNs) * 1e-9);
            lastFrameNs = nowNs;
            if (dt < 0.0005f) dt = 0.0005f;
            if (dt > 0.1f) dt = 0.1f;

            String chunkKey = snap.trackKey + "#" + idx + "#" + CURSOR_WORLD.chunkIndex;
            boolean posChanged = !snap.lyricsPos.equals(lastPosMode);
            boolean chunkSwitched = !chunkKey.equals(lastChunkKey);
            if (!anchorInit || posChanged || chunkSwitched) {
                anchorYawDeg = playerYaw;
                lastPosMode = snap.lyricsPos;
                lastChunkKey = chunkKey;
            } else {
                float dYaw = wrapDegrees(playerYaw - anchorYawDeg);
                float yawSpeed = Math.abs(dYaw) > 24f ? 2.5f : 0.36f;
                float alphaYaw = 1.0f - (float) Math.exp(-dt * yawSpeed);
                anchorYawDeg = wrapDegrees(anchorYawDeg + dYaw * alphaYaw);
            }

            double rad = Math.toRadians(anchorYawDeg);
            double fwdX = -Math.sin(rad);
            double fwdZ = Math.cos(rad);
            double rightX = -fwdZ;
            double rightZ = fwdX;

            double distFwd;
            double distRight;
            double offY;
            float baseScale;
            if ("sky".equals(snap.lyricsPos)) {
                distFwd = 10.4;
                distRight = 0.0;
                offY = 4.6;
                baseScale = 0.048f;
            } else if ("front".equals(snap.lyricsPos)) {
                distFwd = 2.95;
                distRight = 0.0;
                offY = 0.80;
                baseScale = 0.0190f;
            } else {
                int slot = Math.abs(idx * 3 + CURSOR_WORLD.chunkIndex) % SIDE_POCKETS.length;
                distFwd = SIDE_POCKETS[slot][0];
                distRight = SIDE_POCKETS[slot][1];
                offY = SIDE_POCKETS[slot][2];
                baseScale = 0.0182f;
            }

            double targetX = eye.field_1352 + fwdX * distFwd + rightX * distRight;
            double targetY = eye.field_1351 + offY;
            double targetZ = eye.field_1350 + fwdZ * distFwd + rightZ * distRight;

            double dxJump = targetX - curX;
            double dyJump = targetY - curY;
            double dzJump = targetZ - curZ;
            if (!anchorInit || posChanged || chunkSwitched || (dxJump * dxJump + dyJump * dyJump + dzJump * dzJump) > 196.0) {
                curX = targetX;
                curY = targetY;
                curZ = targetZ;
                anchorInit = true;
            } else {
                double alphaPos = 1.0 - Math.exp(-dt * 4.2);
                curX += dxJump * alphaPos;
                curY += dyJump * alphaPos;
                curZ += dzJump * alphaPos;
            }

            double bobAmp = "sky".equals(snap.lyricsPos) ? 0.14 : 0.048;
            double drawY = curY + Math.sin(nowMs * 0.0020) * bobAmp;

            double toCamX = camPos.field_1352 - curX;
            double toCamY = camPos.field_1351 - drawY;
            double toCamZ = camPos.field_1350 - curZ;
            double horiz = Math.sqrt(toCamX * toCamX + toCamZ * toCamZ);
            if (horiz < 0.25) return;

            float faceYaw = (float) Math.atan2(toCamX, toCamZ);
            float rawPitch = (float) Math.atan2(toCamY, horiz);
            float facePitch = Math.max(-0.48f, Math.min(0.48f, rawPitch)) * ("sky".equals(snap.lyricsPos) ? 0.80f : 0.45f);

            float tailFade = 1.0f;
            if (snap.playing && CURSOR_WORLD.chunkEndMs > syncPos && (CURSOR_WORLD.chunkEndMs - syncPos) < 160L) {
                tailFade = Math.max(0.08f, (CURSOR_WORLD.chunkEndMs - syncPos) / 160.0f);
            }
            float masterAlpha = (snap.playing ? 1.0f : 0.58f) * tailFade;

            int ci = CURSOR_WORLD.chunkIndex;
            String[] words = plan.chunks[ci];
            int[] wordW = plan.wordWidths[ci];
            int totalW = plan.totalWidths[ci];
            int spaceW = plan.spaceW;
            int wordCount = Math.min(words.length, BOUNCE_WORLD.wordCx.length);

            // Sync lyrics & bouncing karaoke ball directly to the active HD Sky color (red sky -> red lyrics & orbs!)
            int accent = resolveLyricsAccentRgb(snap);
            int activeFrontRgb = mixRgb(accent, 0xFFFFFF, 0.22f);
            int sungFrontRgb = mixRgb(accent, 0xFFFFFF, 0.44f);
            int upcomingFrontRgb = mixRgb(0xE2E8F0, accent, 0.18f);
            int extFarRgb = scaleRgb(accent, 0.46f);
            int extNearRgb = accent;
            class_327.class_6415 layer = class_327.class_6415.field_33993; // NORMAL (true 3D world depth test)

            float restY = -10.8f;
            computeBounceState(wordCount, wordW, totalW, spaceW, CURSOR_WORLD, syncPos, snap.playing, restY, BOUNCE_WORLD);
            int activeIdx = BOUNCE_WORLD.activeIdx;

            matrices.method_22903();
            try {
                matrices.method_22904(curX - camPos.field_1352, drawY - camPos.field_1351, curZ - camPos.field_1350);
                TMP_ROT.identity().rotationY(faceYaw).rotateX(-facePitch);
                matrices.method_22907(TMP_ROT);
                matrices.method_22905(baseScale, -baseScale, baseScale);

                Matrix4f baseMat = matrices.method_23760().method_23761();

                // 1) Render every word in the active phrase cleanly (active word pops & glows vividly in active sky color!)
                for (int wi = 0; wi < wordCount; wi++) {
                    String word = words[wi];
                    float ww = wordW[wi];
                    float cx = BOUNCE_WORLD.wordCx[wi];
                    boolean isActive = (wi == activeIdx);
                    boolean isSung = (wi < activeIdx);

                    float pop = 1.0f;
                    float liftY = 0.0f;
                    if (isActive && snap.playing) {
                        float age = BOUNCE_WORLD.impactAgeMs;
                        float t = Math.min(1.0f, age / 150.0f);
                        float inv = 1.0f - t;
                        pop = 1.0f + 0.14f * inv * inv * (float) Math.sin(Math.PI * Math.min(1.0f, age / 130.0f));
                        liftY = -1.15f * inv * inv;
                    }

                    float wAlpha = masterAlpha * (isActive ? 1.0f : (isSung ? 0.94f : 0.62f));
                    int frontRgb = isActive ? activeFrontRgb : (isSung ? sungFrontRgb : upcomingFrontRgb);
                    int darkBack = withAlpha(0x050812, Math.round(wAlpha * (isActive ? 0.82f : 0.64f) * 255f));
                    int extFar = withAlpha(extFarRgb, Math.round(wAlpha * (isActive ? 0.82f : (isSung ? 0.62f : 0.24f)) * 255f));
                    int extNear = withAlpha(extNearRgb, Math.round(wAlpha * (isActive ? 0.98f : (isSung ? 0.78f : 0.34f)) * 255f));
                    int frontCol = withAlpha(frontRgb, Math.round(wAlpha * 255f));

                    float zPop = isActive ? 0.42f : (isSung ? 0.10f : -0.10f);
                    matrices.method_22903();
                    matrices.method_46416(cx, liftY, zPop);
                    matrices.method_22905(pop, pop, pop);
                    Matrix4f wm = matrices.method_23760().method_23761();
                    float wx = -ww * 0.5f;
                    float wy = -4.5f;

                    TMP_MAT.set(wm).translate(0.45f, 0.90f, -1.95f);
                    font.method_27521(word, wx, wy, darkBack, false, TMP_MAT, consumers, layer, 0, FULL_BRIGHT);

                    TMP_MAT.set(wm).translate(0.26f, 0.56f, -1.25f);
                    font.method_27521(word, wx, wy, extFar, false, TMP_MAT, consumers, layer, 0, FULL_BRIGHT);

                    TMP_MAT.set(wm).translate(0.11f, 0.24f, -0.58f);
                    font.method_27521(word, wx, wy, extNear, false, TMP_MAT, consumers, layer, 0, FULL_BRIGHT);

                    TMP_MAT.set(wm);
                    font.method_27521(word, wx, wy, frontCol, false, TMP_MAT, consumers, layer, 0, FULL_BRIGHT);

                    matrices.method_22909();
                }

                // 2) Target rhythm orbs perched above every word ("toplar")
                for (int wi = 0; wi < wordCount; wi++) {
                    float ox = BOUNCE_WORLD.wordCx[wi];
                    if (wi < activeIdx) {
                        draw3dOrb(font, consumers, layer, baseMat, KARAOKE_ORB_TEXT, ox, restY, 0.16f, 0.54f, 0.54f, withAlpha(accent, Math.round(masterAlpha * 0.88f * 255f)));
                        draw3dOrb(font, consumers, layer, baseMat, KARAOKE_ORB_TEXT, ox - 0.35f, restY - 0.35f, 0.22f, 0.22f, 0.22f, withAlpha(0xFFFFFF, Math.round(masterAlpha * 0.72f * 255f)));
                    } else if (wi > activeIdx) {
                        draw3dOrb(font, consumers, layer, baseMat, KARAOKE_RING_TEXT, ox, restY, 0.12f, 0.56f, 0.56f, withAlpha(accent, Math.round(masterAlpha * 0.55f * 255f)));
                        draw3dOrb(font, consumers, layer, baseMat, KARAOKE_ORB_TEXT, ox, restY, 0.16f, 0.28f, 0.28f, withAlpha(0xFFFFFF, Math.round(masterAlpha * 0.34f * 255f)));
                    } else if (snap.playing && BOUNCE_WORLD.impactAgeMs < 290f) {
                        // Expanding luminous impact ring when the ball lands on the sung word!
                        float rt = BOUNCE_WORLD.impactAgeMs / 290f;
                        float rScale = 0.85f + 1.35f * rt;
                        float rAlpha = (1.0f - rt) * (1.0f - rt) * 0.92f * masterAlpha;
                        draw3dOrb(font, consumers, layer, baseMat, KARAOKE_RING_TEXT, ox, restY, 0.26f, rScale, rScale, withAlpha(accent, Math.round(rAlpha * 255f)));
                    }
                }

                // 3) Smooth parabolic flight trail + Hero Glowing Bouncing Karaoke Ball ("top")
                if (BOUNCE_WORLD.hasTrail) {
                    draw3dOrb(font, consumers, layer, baseMat, KARAOKE_ORB_TEXT,
                            BOUNCE_WORLD.trailX, BOUNCE_WORLD.trailY, 0.32f, 0.56f, 0.56f,
                            withAlpha(accent, Math.round(masterAlpha * 0.34f * 255f)));
                }
                float bx = BOUNCE_WORLD.ballX;
                float by = BOUNCE_WORLD.ballY;
                float sx = BOUNCE_WORLD.squashX;
                float sy = BOUNCE_WORLD.squashY;
                // Outer sky-colored bloom aura
                draw3dOrb(font, consumers, layer, baseMat, KARAOKE_ORB_TEXT, bx, by, 0.36f, 1.62f * sx, 1.62f * sy, withAlpha(accent, Math.round(masterAlpha * 0.42f * 255f)));
                // Main vibrant glossy karaoke orb
                draw3dOrb(font, consumers, layer, baseMat, KARAOKE_ORB_TEXT, bx, by, 0.44f, 1.02f * sx, 1.02f * sy, withAlpha(accent, Math.round(masterAlpha * 255f)));
                // Crisp specular highlight core
                draw3dOrb(font, consumers, layer, baseMat, KARAOKE_ORB_TEXT, bx - 0.85f, by - 0.85f, 0.52f, 0.40f, 0.40f, withAlpha(0xFFFFFF, Math.round(masterAlpha * 0.94f * 255f)));
            } finally {
                matrices.method_22909();
            }

            if (consumers instanceof class_4597.class_4598 imm) {
                imm.method_22993();
            }
        } catch (Throwable t) {
            if (!loggedWorldErr) {
                loggedWorldErr = true;
                System.err.println("[MoonweelBridge] 3D lyrics render warning: " + t);
            }
        }
    }

    // Precomputed zero-allocation winter snowfall flakes (PvP crosshair-safe, <0.02ms/frame)
    private static final int SNOW_COUNT = 38;
    private static final float[] SNOW_X = new float[SNOW_COUNT];
    private static final float[] SNOW_PHASE = new float[SNOW_COUNT];
    private static final float[] SNOW_SPEED = new float[SNOW_COUNT];
    private static final float[] SNOW_SWAY = new float[SNOW_COUNT];
    private static final int[] SNOW_SIZE = new int[SNOW_COUNT];
    private static final int[] SNOW_RGB = new int[SNOW_COUNT];
    private static final float[] SNOW_SIN_LUT = new float[256];
    static {
        long st = 20261231L;
        for (int i = 0; i < SNOW_COUNT; i++) {
            st = st * 6364136223846793005L + 1442695040888963407L;
            SNOW_X[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            SNOW_PHASE[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            float spd = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            SNOW_SPEED[i] = 0.045f + spd * 0.068f; // screen heights per second
            SNOW_SWAY[i] = 7.0f + (i % 5) * 4.5f;
            SNOW_SIZE[i] = (i % 4 == 0) ? 2 : 1;
            SNOW_RGB[i] = (i % 3 == 0) ? 0xBAE6FD : 0xF8FAFC;
        }
        for (int i = 0; i < 256; i++) {
            SNOW_SIN_LUT[i] = (float) Math.sin((i / 256.0) * Math.PI * 2.0);
        }
    }

    private static void drawWinterSnow(class_332 ctx, int sw, int sh, long nowMs) {
        if (sw <= 0 || sh <= 0) return;
        float tSec = (nowMs & 0x3FFFFFFFL) * 0.001f;
        float cx = sw * 0.5f;
        float cy = sh * 0.5f;
        float safeR2 = 118f * 118f;
        float outerR2 = 215f * 215f;
        for (int i = 0; i < SNOW_COUNT; i++) {
            float yNorm = (SNOW_PHASE[i] + tSec * SNOW_SPEED[i]) % 1.0f;
            int y = (int) (yNorm * (sh + 12)) - 6;
            if (y < 0 || y >= sh - 24) continue;
            int lutIdx = ((int) ((tSec * (0.103f + (i & 3) * 0.035f) + SNOW_PHASE[i]) * 256.0f)) & 255;
            float drift = SNOW_SIN_LUT[lutIdx] * SNOW_SWAY[i];
            int x = (int) (SNOW_X[i] * sw + drift);
            if (x < 0) x += sw;
            else if (x >= sw) x -= sw;

            float dx = x - cx;
            float dy = y - cy;
            float d2 = dx * dx + dy * dy;
            if (d2 < safeR2) continue; // Keep PvP crosshair center 100% clear

            float edgeAlpha = (d2 >= outerR2) ? 1.0f : (d2 - safeR2) / (outerR2 - safeR2);
            float botFade = y > sh - 68 ? Math.max(0.0f, (sh - 24 - y) / 44.0f) : 1.0f;
            int sz = SNOW_SIZE[i];
            int alpha = (int) ((sz == 2 ? 156f : 124f) * edgeAlpha * botFade);
            if (alpha < 14) continue;
            int argb = (alpha << 24) | SNOW_RGB[i];
            ctx.method_25294(x, y, x + sz, y + sz, argb);
            if (sz == 2 && alpha > 64) {
                int halo = ((alpha / 3) << 24) | 0x7DD3FC;
                ctx.method_25294(x - 1, y, x, y + 2, halo);
                ctx.method_25294(x + 2, y, x + 3, y + 2, halo);
            }
        }
    }

    // ==================== NATIVE IN-GAME CORNER MUSIC HUD (F11 SAFE) ====================
    private static void onRenderHud(class_332 ctx, class_9779 tickCounter) {
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1687 == null || mc.field_1724 == null || mc.field_1772 == null || mc.field_1690 == null) return;
        if (mc.field_1690.field_1842) return; // Respect F1 hidden HUD

        Matrix3x2fStack hudStack0 = ctx.method_51448();
        int hudDepth0 = MoonweelSafeRender.depth(hudStack0);
        try {
            int sw = ctx.method_51421();
            int sh = ctx.method_51443();
            long nowMs = System.currentTimeMillis();

            if (MoonweelSocialBridge.isWinterSnowEnabled()) {
                drawWinterSnow(ctx, sw, sh, nowMs);
            }

            MediaSnapshot snap = current;
            if (snap == null) return;

            syncAlbumArtTexture(mc);
            class_327 font = mc.field_1772;

            if (snap.hudEnabled) {
                int scaleFactor = 2;
                try {
                    class_1041 win = mc.method_22683();
                    if (win != null && sw > 0) {
                        scaleFactor = Math.max(1, Math.round((float) win.method_4480() / (float) sw));
                    }
                } catch (Throwable ignored) {}
                float hudScale = Math.max(0.56f, Math.min(1.05f, 2.0f / (float) scaleFactor));
                float cardW = snap.hasTrack ? 156f : 114f;
                float cardH = snap.hasTrack ? 36f : 17f;
                float visW = cardW * hudScale;
                float visH = cardH * hudScale;
                float pad = 7f;
                boolean isRight = "top-right".equals(snap.hudCorner) || "bottom-right".equals(snap.hudCorner);
                boolean isBottom = "bottom-left".equals(snap.hudCorner) || "bottom-right".equals(snap.hudCorner);
                float ox = isRight ? (sw - visW - pad) : pad;
                float oy = isBottom ? (sh - visH - pad) : ("top-left".equals(snap.hudCorner) ? 18f : pad);

                Matrix3x2fStack mat = ctx.method_51448();
                mat.pushMatrix();
                mat.translate(ox, oy);
                mat.scale(hudScale, hudScale);
                if (!snap.hasTrack) {
                    drawWaitingPill(ctx, font, snap.hotkey, (int) cardW, (int) cardH);
                } else {
                    drawMusicCard(ctx, font, snap, nowMs, (int) cardW, (int) cardH);
                }
                mat.popMatrix();
            }

            if (snap.lyricsEnabled && "2d".equals(snap.lyricsMode) && snap.hasTrack && snap.lines.length > 0) {
                long syncPos = Math.max(0L, snap.livePosMs(nowMs) + DEFAULT_RHYTHM_LEAD_MS + snap.lyricsOffsetMs);
                int idx = findActiveLine(snap.lines, syncPos);
                if (idx >= 0 && !snap.lines[idx].text.isEmpty() && resolveWordChunk(snap.trackKey, snap.lines, idx, syncPos, snap.playing, CURSOR_HUD)) {
                    CachedLinePlan plan = CURSOR_HUD.plan;
                    plan.ensureMeasured(font);
                    int ci = CURSOR_HUD.chunkIndex;
                    String[] words = plan.chunks[ci];
                    int[] wordW = plan.wordWidths[ci];
                    int totalW = plan.totalWidths[ci];
                    int spaceW = plan.spaceW;
                    int wordCount = Math.min(words.length, BOUNCE_HUD.wordCx.length);

                    float tailFade = 1.0f;
                    if (snap.playing && CURSOR_HUD.chunkEndMs > syncPos && (CURSOR_HUD.chunkEndMs - syncPos) < 160L) {
                        tailFade = Math.max(0.08f, (CURSOR_HUD.chunkEndMs - syncPos) / 160.0f);
                    }
                    float masterAlpha = (snap.playing ? 1.0f : 0.62f) * tailFade;
                    int accent = resolveLyricsAccentRgb(snap);
                    int activeRgb = mixRgb(accent, 0xFFFFFF, 0.22f);
                    int sungRgb = mixRgb(accent, 0xFFFFFF, 0.44f);
                    int upRgb = mixRgb(0xE2E8F0, accent, 0.18f);

                    float restY = -9.5f;
                    computeBounceState(wordCount, wordW, totalW, spaceW, CURSOR_HUD, syncPos, snap.playing, restY, BOUNCE_HUD);
                    int activeIdx = BOUNCE_HUD.activeIdx;

                    float cy = "front".equals(snap.lyricsPos) ? (sh - 56f) : ("side".equals(snap.lyricsPos) ? 74f : 38f);
                    float cxCenter = sw * 0.5f;

                    Matrix3x2fStack lmat = ctx.method_51448();
                    lmat.pushMatrix();
                    lmat.translate(cxCenter, cy);
                    lmat.scale(1.12f, 1.12f);

                    // 1) Words (sky-colored active highlight + crisp shadow)
                    float curX = -totalW * 0.5f;
                    for (int wi = 0; wi < wordCount; wi++) {
                        boolean isAct = (wi == activeIdx);
                        boolean isSung = (wi < activeIdx);
                        float wAlpha = masterAlpha * (isAct ? 1.0f : (isSung ? 0.94f : 0.60f));
                        int col = withAlpha(isAct ? activeRgb : (isSung ? sungRgb : upRgb), Math.round(wAlpha * 255f));
                        int lift = (isAct && snap.playing && BOUNCE_HUD.impactAgeMs < 140f) ? -1 : 0;
                        ctx.method_51433(font, words[wi], Math.round(curX), lift, col, true);
                        curX += wordW[wi] + spaceW;
                    }

                    // 2) Target orbs above every word
                    for (int wi = 0; wi < wordCount; wi++) {
                        float ox = BOUNCE_HUD.wordCx[wi];
                        if (wi < activeIdx) {
                            draw2dOrb(ctx, font, KARAOKE_ORB_TEXT, ox, restY, 0.50f, 0.50f, withAlpha(accent, Math.round(masterAlpha * 0.88f * 255f)));
                        } else if (wi > activeIdx) {
                            draw2dOrb(ctx, font, KARAOKE_RING_TEXT, ox, restY, 0.52f, 0.52f, withAlpha(accent, Math.round(masterAlpha * 0.55f * 255f)));
                        } else if (snap.playing && BOUNCE_HUD.impactAgeMs < 290f) {
                            float rt = BOUNCE_HUD.impactAgeMs / 290f;
                            float rScale = 0.82f + 1.25f * rt;
                            float rAlpha = (1.0f - rt) * (1.0f - rt) * 0.90f * masterAlpha;
                            draw2dOrb(ctx, font, KARAOKE_RING_TEXT, ox, restY, rScale, rScale, withAlpha(accent, Math.round(rAlpha * 255f)));
                        }
                    }

                    // 3) Flight trail + Hero Bouncing Ball
                    if (BOUNCE_HUD.hasTrail) {
                        draw2dOrb(ctx, font, KARAOKE_ORB_TEXT, BOUNCE_HUD.trailX, BOUNCE_HUD.trailY, 0.52f, 0.52f, withAlpha(accent, Math.round(masterAlpha * 0.34f * 255f)));
                    }
                    float bx = BOUNCE_HUD.ballX;
                    float by = BOUNCE_HUD.ballY;
                    float sx = BOUNCE_HUD.squashX;
                    float sy = BOUNCE_HUD.squashY;
                    draw2dOrb(ctx, font, KARAOKE_ORB_TEXT, bx, by, 1.48f * sx, 1.48f * sy, withAlpha(accent, Math.round(masterAlpha * 0.40f * 255f)));
                    draw2dOrb(ctx, font, KARAOKE_ORB_TEXT, bx, by, 0.94f * sx, 0.94f * sy, withAlpha(accent, Math.round(masterAlpha * 255f)));
                    draw2dOrb(ctx, font, KARAOKE_ORB_TEXT, bx - 0.7f, by - 0.7f, 0.36f, 0.36f, withAlpha(0xFFFFFF, Math.round(masterAlpha * 0.94f * 255f)));

                    lmat.popMatrix();
                }
            }
        } catch (Throwable t) {
            MoonweelSafeRender.unwindTo(hudStack0, hudDepth0);
            if (!loggedHudErr) {
                loggedHudErr = true;
                System.err.println("[MoonweelBridge] Native HUD render warning: " + t);
            }
        }
    }

    private static void drawWaitingPill(class_332 ctx, class_327 font, String hotkey, int w, int h) {
        fillRounded(ctx, 0, 0, w, h, INSET_5, 0x8A0B1120);
        drawRoundedBorder(ctx, 0, 0, w, h, INSET_5, 0x3AFFFFFF);
        ctx.method_25294(6, 6, 10, 10, 0xFF1DB954);
        Matrix3x2fStack mat = ctx.method_51448();
        mat.pushMatrix();
        mat.translate(14f, 5.2f);
        mat.scale(0.76f, 0.76f);
        ctx.method_51433(font, "Spotify bekleniyor  " + hotkey, 0, 0, 0xE8F1F5F9, true);
        mat.popMatrix();
    }

    private static void drawMusicCard(class_332 ctx, class_327 font, MediaSnapshot snap, long nowMs, int w, int h) {
        int accent = brightenIfDark(snap.accentRgb);
        int bgAlpha = snap.playing ? 0x94 : 0x7A;
        fillRounded(ctx, 0, 0, w, h, INSET_6, (bgAlpha << 24) | 0x090E1B);

        int tintTop = withAlpha(accent, snap.playing ? 0x38 : 0x20);
        int tintBot = withAlpha(accent, 0x08);
        ctx.method_25296(2, 1, w - 2, h - 1, tintTop, tintBot);

        ctx.method_25294(6, 1, w - 6, 2, 0x30FFFFFF);
        drawRoundedBorder(ctx, 0, 0, w, h, INSET_6, snap.playing ? withAlpha(accent, 0xA8) : 0x3EFFFFFF);

        int ax = 5, ay = 5, as = 26;
        ctx.method_25294(ax - 1, ay - 1, ax + as + 1, ay + as + 1, 0x46FFFFFF);
        if (hasArtTexture) {
            ctx.method_70845(ART_TEX_ID, ax, ay, ax + as, ay + as, 0f, 1f, 0f, 1f);
        } else {
            ctx.method_25296(ax, ay, ax + as, ay + as, withAlpha(scaleRgb(accent, 0.45f), 0xE0), 0xE0090E1B);
            String glyph = "\u266A";
            int gw = font.method_1727(glyph);
            ctx.method_51433(font, glyph, ax + (as - gw) / 2, ay + 9, withAlpha(accent, 0xFF), true);
        }

        if (snap.playing) {
            int bx = ax + as - 9, by = ay + as - 7;
            ctx.method_25294(bx, by, bx + 8, by + 6, 0xA8050810);
            double ph = nowMs * 0.0095;
            int h1 = 1 + (int) Math.round((0.5 + 0.5 * Math.sin(ph)) * 3.0);
            int h2 = 1 + (int) Math.round((0.5 + 0.5 * Math.sin(ph + 2.1)) * 3.0);
            int h3 = 1 + (int) Math.round((0.5 + 0.5 * Math.sin(ph + 4.2)) * 3.0);
            ctx.method_25294(bx + 1, by + 5 - h1, bx + 2, by + 5, withAlpha(accent, 0xFF));
            ctx.method_25294(bx + 3, by + 5 - h2, bx + 5, by + 5, 0xFFFFFFFF);
            ctx.method_25294(bx + 6, by + 5 - h3, bx + 7, by + 5, withAlpha(accent, 0xFF));
        }

        int tx = ax + as + 6;
        int availW = w - tx - 6;

        String key = snap.trackKey + "\0" + snap.appLabel;
        if (!key.equals(hudCacheKey)) {
            hudCacheKey = key;
            hudCacheTitle = trimEllipsis(font, snap.title.isEmpty() ? "Bilinmeyen Par\u00e7a" : snap.title, (int) (availW / 0.84f));
            String subSrc = !snap.artist.isEmpty() ? snap.artist : snap.appLabel;
            hudCacheSub = trimEllipsis(font, subSrc, (int) (availW / 0.70f));
        }

        Matrix3x2fStack mat = ctx.method_51448();
        mat.pushMatrix();
        mat.translate(tx, 5.5f);
        mat.scale(0.84f, 0.84f);
        ctx.method_51433(font, hudCacheTitle, 0, 0, snap.playing ? 0xFFFFFFFF : 0xD8E2E8F0, true);
        mat.popMatrix();

        mat.pushMatrix();
        mat.translate(tx, 14.5f);
        mat.scale(0.70f, 0.70f);
        ctx.method_51433(font, hudCacheSub, 0, 0, 0xC8CBD5E1, true);
        mat.popMatrix();

        long livePos = snap.livePosMs(nowMs);
        long leftSec = Math.max(0L, livePos / 1000L);
        if (leftSec != hudCacheLeftSec) {
            hudCacheLeftSec = leftSec;
            hudCacheLeftStr = formatClockSec(leftSec);
        }
        long rightSec = snap.durationMs > 0L ? Math.max(0L, snap.durationMs / 1000L) : -1L;
        if (rightSec != hudCacheRightSec) {
            hudCacheRightSec = rightSec;
            hudCacheRightStr = rightSec >= 0L ? formatClockSec(rightSec) : "--:--";
        }
        float cScale = 0.62f;
        int leftW = Math.round(font.method_1727(hudCacheLeftStr) * cScale);
        int rightW = Math.round(font.method_1727(hudCacheRightStr) * cScale);

        mat.pushMatrix();
        mat.translate(tx, 25.0f);
        mat.scale(cScale, cScale);
        ctx.method_51433(font, hudCacheLeftStr, 0, 0, 0xE0F1F5F9, true);
        mat.popMatrix();

        mat.pushMatrix();
        mat.translate(tx + availW - rightW, 25.0f);
        mat.scale(cScale, cScale);
        ctx.method_51433(font, hudCacheRightStr, 0, 0, 0xA8CBD5E1, true);
        mat.popMatrix();

        int barX = tx + leftW + 3;
        int barW = Math.max(12, availW - leftW - rightW - 6);
        int barY = 26;
        ctx.method_25294(barX, barY, barX + barW, barY + 2, 0x38FFFFFF);
        if (snap.durationMs > 0L) {
            float frac = Math.max(0f, Math.min(1f, (float) livePos / (float) snap.durationMs));
            int fillW = Math.round(barW * frac);
            if (fillW > 0) {
                ctx.method_25294(barX, barY, barX + fillW, barY + 2, withAlpha(accent, 0xFF));
                ctx.method_25294(barX + Math.max(0, fillW - 1), barY, barX + Math.min(barW, fillW + 2), barY + 3, 0xFFFFFFFF);
            }
        }
    }

    private static int[] buildInsets(int r) {
        int[] out = new int[r];
        for (int dy = 0; dy < r; dy++) {
            double d = r - dy - 0.5;
            out[dy] = Math.max(0, (int) Math.floor(r - Math.sqrt(Math.max(0.0, r * r - d * d))));
        }
        return out;
    }

    private static void fillRounded(class_332 ctx, int x, int y, int w, int h, int[] insets, int argb) {
        int r = insets.length;
        for (int dy = 0; dy < r; dy++) {
            int inset = insets[dy];
            ctx.method_25294(x + inset, y + dy, x + w - inset, y + dy + 1, argb);
            ctx.method_25294(x + inset, y + h - 1 - dy, x + w - inset, y + h - dy, argb);
        }
        ctx.method_25294(x, y + r, x + w, y + h - r, argb);
    }

    private static void drawRoundedBorder(class_332 ctx, int x, int y, int w, int h, int[] insets, int argb) {
        int r = insets.length;
        int topInset = insets[0];
        ctx.method_25294(x + topInset, y, x + w - topInset, y + 1, argb);
        ctx.method_25294(x + topInset, y + h - 1, x + w - topInset, y + h, argb);
        ctx.method_25294(x, y + r, x + 1, y + h - r, argb);
        ctx.method_25294(x + w - 1, y + r, x + w, y + h - r, argb);
        for (int dy = 1; dy < r; dy++) {
            int inset = insets[dy];
            ctx.method_25294(x + inset, y + dy, x + inset + 1, y + dy + 1, argb);
            ctx.method_25294(x + w - inset - 1, y + dy, x + w - inset, y + dy + 1, argb);
            ctx.method_25294(x + inset, y + h - 1 - dy, x + inset + 1, y + h - dy, argb);
            ctx.method_25294(x + w - inset - 1, y + h - 1 - dy, x + w - inset, y + h - dy, argb);
        }
    }

    private static CachedLinePlan getOrBuildPlan(String trackKey, LyricLine line, int idx) {
        if (cachedPlan != null
                && cachedPlanIdx == idx
                && cachedPlanTimeMs == line.timeMs
                && cachedPlanTrack.equals(trackKey)
                && cachedPlanText.equals(line.text)) {
            return cachedPlan;
        }
        String raw = line.text == null ? "" : line.text.trim();
        if (raw.isEmpty()) return null;

        boolean hasExact = line.wordTokens != null && line.wordTimes != null
                && line.wordTokens.length >= 2 && line.wordTokens.length == line.wordTimes.length;
        String[] allWords = hasExact ? line.wordTokens : raw.split("\\s+");
        if (allWords.length == 0) return null;

        List<String[]> chunks = new ArrayList<>();
        List<long[]> timeChunks = hasExact ? new ArrayList<>() : null;
        List<String> buf = new ArrayList<>(4);
        List<Long> tBuf = hasExact ? new ArrayList<>(4) : null;
        int bufChars = 0;
        int totalWords = 0;
        int totalChars = 0;

        for (int i = 0; i < allWords.length; i++) {
            String w = allWords[i];
            if (w == null || w.isEmpty()) continue;
            int nextChars = buf.isEmpty() ? w.length() : (bufChars + 1 + w.length());
            if (!buf.isEmpty() && (buf.size() >= 4 || (buf.size() >= 2 && nextChars > 22))) {
                chunks.add(buf.toArray(new String[0]));
                buf.clear();
                if (hasExact) {
                    long[] arr = new long[tBuf.size()];
                    for (int k = 0; k < arr.length; k++) arr[k] = tBuf.get(k);
                    timeChunks.add(arr);
                    tBuf.clear();
                }
                bufChars = 0;
                nextChars = w.length();
            }
            buf.add(w);
            if (hasExact) tBuf.add(line.wordTimes[i]);
            bufChars = nextChars;
            totalWords++;
            totalChars += w.length();
        }
        if (!buf.isEmpty()) {
            chunks.add(buf.toArray(new String[0]));
            if (hasExact) {
                long[] arr = new long[tBuf.size()];
                for (int k = 0; k < arr.length; k++) arr[k] = tBuf.get(k);
                timeChunks.add(arr);
            }
        }
        if (chunks.isEmpty()) return null;

        String[][] chunkArr = chunks.toArray(new String[0][]);
        long[][] exactArr = hasExact ? timeChunks.toArray(new long[0][]) : null;
        int[] weights = new int[chunkArr.length];
        int totalWeight = 0;
        for (int i = 0; i < chunkArr.length; i++) {
            int cw = 0;
            for (String w : chunkArr[i]) cw += Math.max(2, w.length()) + 1;
            weights[i] = cw;
            totalWeight += cw;
        }

        CachedLinePlan built = new CachedLinePlan(chunkArr, exactArr, weights, Math.max(1, totalWeight), totalWords, totalChars);
        cachedPlanTrack = trackKey;
        cachedPlanIdx = idx;
        cachedPlanTimeMs = line.timeMs;
        cachedPlanText = line.text;
        cachedPlan = built;
        return built;
    }

    private static boolean resolveWordChunk(String trackKey, LyricLine[] lines, int idx, long syncPosMs, boolean playing, WordChunkCursor out) {
        LyricLine line = lines[idx];
        CachedLinePlan plan = getOrBuildPlan(trackKey, line, idx);
        if (plan == null) return false;

        long lineStart = line.timeMs;
        long gap = (idx + 1 < lines.length && lines[idx + 1].timeMs > lineStart)
                ? (lines[idx + 1].timeMs - lineStart)
                : 3200L;
        long lineEnd = lineStart + gap;

        if (plan.exactWordTimes != null) {
            int chosen = 0;
            for (int i = 1; i < plan.exactWordTimes.length; i++) {
                if (syncPosMs >= plan.exactWordTimes[i][0]) chosen = i;
                else break;
            }
            long[] wt = plan.exactWordTimes[chosen];
            int n = Math.min(wt.length, out.revealAtMs.length);
            int revealed = 1;
            for (int i = 0; i < n; i++) {
                out.revealAtMs[i] = wt[i];
                if (syncPosMs >= wt[i]) revealed = i + 1;
            }
            long endMs = (chosen + 1 < plan.exactWordTimes.length)
                    ? plan.exactWordTimes[chosen + 1][0]
                    : Math.min(lineEnd, wt[n - 1] + 1600L);
            if (playing && syncPosMs > endMs + 120L) return false;
            out.plan = plan;
            out.chunkIndex = chosen;
            out.revealedCount = revealed;
            out.chunkEndMs = endMs;
            return true;
        }

        // Estimate realistic sung duration instead of stretching short lines across long instrumental gaps
        long estVocal = Math.max(580L, Math.min(3600L, 210L + plan.totalWords * 175L + plan.totalChars * 30L));
        long activeDur = Math.max(460L, Math.min(Math.round(gap * 0.85), estVocal));
        long holdEnd = Math.min(lineEnd, lineStart + activeDur + 1500L);
        if (playing && gap > 2400L && syncPosMs > holdEnd + 80L) {
            return false;
        }

        long elapsedInLine = Math.max(0L, syncPosMs - lineStart);
        long acc = 0L;
        int nChunks = plan.chunks.length;
        int chosen = nChunks - 1;
        long chunkStart = lineStart;
        long chunkDur = activeDur;
        for (int i = 0; i < nChunks; i++) {
            long dur = (i == nChunks - 1)
                    ? Math.max(200L, activeDur - acc)
                    : Math.max(200L, Math.round(activeDur * (plan.chunkWeights[i] / (double) plan.totalChunkWeight)));
            if (elapsedInLine < acc + dur || i == nChunks - 1) {
                chosen = i;
                chunkStart = lineStart + acc;
                chunkDur = dur;
                break;
            }
            acc += dur;
        }

        String[] words = plan.chunks[chosen];
        int n = Math.min(words.length, out.revealAtMs.length);
        long endMs = (chosen == nChunks - 1) ? holdEnd : (chunkStart + chunkDur);
        if (n <= 1) {
            out.revealAtMs[0] = chunkStart;
            out.plan = plan;
            out.chunkIndex = chosen;
            out.revealedCount = n;
            out.chunkEndMs = endMs;
            return n > 0;
        }

        int wTotal = 0;
        int lastW = 0;
        for (int i = 0; i < n; i++) {
            int w = Math.max(2, words[i].length()) + 1;
            wTotal += w;
            lastW = w;
        }
        long revealSpan = Math.max(150L, Math.round(chunkDur * 0.72));
        int wAcc = 0;
        int wDenom = Math.max(1, wTotal - lastW);
        int revealed = 1;
        for (int i = 0; i < n; i++) {
            out.revealAtMs[i] = (i == 0) ? chunkStart : (chunkStart + Math.round(revealSpan * (wAcc / (double) wDenom)));
            if (syncPosMs >= out.revealAtMs[i]) revealed = i + 1;
            wAcc += Math.max(2, words[i].length()) + 1;
        }
        out.plan = plan;
        out.chunkIndex = chosen;
        out.revealedCount = revealed;
        out.chunkEndMs = endMs;
        return true;
    }

    private static int findActiveLine(LyricLine[] lines, long posMs) {
        int lo = 0, hi = lines.length - 1, ans = -1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            if (lines[mid].timeMs <= posMs) {
                ans = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return ans;
    }

    private static String trimEllipsis(class_327 font, String s, int maxPx) {
        if (s == null || s.isEmpty() || maxPx <= 12) return "";
        if (font.method_1727(s) <= maxPx) return s;
        String t = font.method_27523(s, Math.max(8, maxPx - 7)).trim();
        return t + "...";
    }

    private static String normalizeLyricsPos(String raw) {
        if ("front".equalsIgnoreCase(raw) || "bottom".equalsIgnoreCase(raw)) return "front";
        if ("sky".equalsIgnoreCase(raw) || "top".equalsIgnoreCase(raw)) return "sky";
        return "side";
    }

    private static String formatClockSec(long sec) {
        long h = sec / 3600L;
        long m = (sec % 3600L) / 60L;
        long s = sec % 60L;
        if (h > 0L) return h + ":" + (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
        return m + ":" + (s < 10 ? "0" : "") + s;
    }

    private static float wrapDegrees(float deg) {
        float d = deg % 360.0f;
        if (d >= 180.0f) d -= 360.0f;
        if (d < -180.0f) d += 360.0f;
        return d;
    }

    private static int withAlpha(int rgb, int alpha) {
        int a = Math.max(0, Math.min(255, alpha));
        return (a << 24) | (rgb & 0x00FFFFFF);
    }

    private static int scaleRgb(int rgb, float k) {
        int r = Math.max(0, Math.min(255, Math.round(((rgb >> 16) & 0xFF) * k)));
        int g = Math.max(0, Math.min(255, Math.round(((rgb >> 8) & 0xFF) * k)));
        int b = Math.max(0, Math.min(255, Math.round((rgb & 0xFF) * k)));
        return (r << 16) | (g << 8) | b;
    }

    private static int mixRgb(int c1, int c2, float t) {
        int r1 = (c1 >> 16) & 0xFF, g1 = (c1 >> 8) & 0xFF, b1 = c1 & 0xFF;
        int r2 = (c2 >> 16) & 0xFF, g2 = (c2 >> 8) & 0xFF, b2 = c2 & 0xFF;
        int r = Math.round(r1 + (r2 - r1) * t);
        int g = Math.round(g1 + (g2 - g1) * t);
        int b = Math.round(b1 + (b2 - b1) * t);
        return (r << 16) | (g << 8) | b;
    }

    private static int brightenIfDark(int rgb) {
        int r = (rgb >> 16) & 0xFF, g = (rgb >> 8) & 0xFF, b = rgb & 0xFF;
        float lum = 0.299f * r + 0.587f * g + 0.114f * b;
        return lum < 85f ? mixRgb(rgb, 0x38BDF8, 0.55f) : rgb;
    }

    private static int parseHexRgb(String s, int fallback) {
        if (s == null) return fallback;
        String t = s.trim();
        if (t.startsWith("#")) t = t.substring(1);
        if (t.length() != 6) return fallback;
        try { return Integer.parseInt(t, 16) & 0x00FFFFFF; } catch (Throwable e) { return fallback; }
    }

    private static String getStr(Map<String, Object> m, String k, String def) {
        Object v = m.get(k);
        return v instanceof String s ? s : def;
    }

    private static boolean getBool(Map<String, Object> m, String k, boolean def) {
        Object v = m.get(k);
        if (v instanceof Boolean b) return b;
        if (v instanceof String s) return "true".equalsIgnoreCase(s);
        return def;
    }

    private static long getLong(Map<String, Object> m, String k, long def) {
        Object v = m.get(k);
        if (v instanceof Number n) return n.longValue();
        try { return v != null ? Long.parseLong(String.valueOf(v)) : def; } catch (Throwable e) { return def; }
    }

    private static double getDouble(Map<String, Object> m, String k, double def) {
        Object v = m.get(k);
        if (v instanceof Number n) return n.doubleValue();
        try { return v != null ? Double.parseDouble(String.valueOf(v)) : def; } catch (Throwable e) { return def; }
    }
}
