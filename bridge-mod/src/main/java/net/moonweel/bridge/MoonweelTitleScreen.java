package net.moonweel.bridge;

import net.minecraft.class_11908; // KeyInput
import net.minecraft.class_11909; // Click
import net.minecraft.class_2561;  // Text
import net.minecraft.class_2960;  // Identifier
import net.minecraft.class_310;   // MinecraftClient
import net.minecraft.class_327;   // TextRenderer
import net.minecraft.class_332;   // DrawContext
import net.minecraft.class_412;   // ConnectScreen
import net.minecraft.class_4189;  // AccessibilityOptionsScreen
import net.minecraft.class_426;   // LanguageOptionsScreen
import net.minecraft.class_429;   // OptionsScreen
import net.minecraft.class_437;   // Screen
import net.minecraft.class_500;   // MultiplayerScreen
import net.minecraft.class_526;   // SelectWorldScreen
import net.minecraft.class_639;   // ServerAddress
import net.minecraft.class_642;   // ServerInfo
import org.joml.Matrix3x2fStack;
import org.lwjgl.glfw.GLFW;

import java.lang.reflect.Constructor;

/**
 * Moonweel Client v3.0 Signature Main Menu (replaces vanilla TitleScreen natively in OpenGL):
 *  - Bespoke 1600x900 Sapphire Lunar Vista with silky mouse-driven 3D parallax & drifting starlight motes
 *  - Iconic floating Moonweel Crest + 1-click moonweel.net SMP connect CTA
 *  - Sleek uniform-bordered obsidian-sapphire pill buttons with per-frame hover interpolation
 *  - Direct access to Singleplayer, Multiplayer, Moonweel F9 Client Menu, Mod Menu, Options, Language, Accessibility & Quit
 */
public final class MoonweelTitleScreen extends class_437 {
    private static final int[] R4 = MoonweelPvpRuntime.R4;
    private static final int[] R6 = MoonweelPvpRuntime.buildInsets(6);
    private static final int[] R8 = MoonweelPvpRuntime.buildInsets(8);

    // Precomputed zero-allocation ambient starlight dust motes
    private static final int MOTE_COUNT = 42;
    private static final float[] MOTE_X = new float[MOTE_COUNT];
    private static final float[] MOTE_Y = new float[MOTE_COUNT];
    private static final float[] MOTE_SPD = new float[MOTE_COUNT];
    private static final float[] MOTE_SWAY = new float[MOTE_COUNT];
    private static final float[] MOTE_PHASE = new float[MOTE_COUNT];
    private static final int[] MOTE_SIZE = new int[MOTE_COUNT];
    private static final int[] MOTE_RGB = new int[MOTE_COUNT];
    static {
        long st = 98765432101L;
        for (int i = 0; i < MOTE_COUNT; i++) {
            st = st * 6364136223846793005L + 1442695040888963407L;
            MOTE_X[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            MOTE_Y[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            MOTE_SPD[i] = 0.012f + (((st >>> 40) & 0xFFFFFF) / (float) 0x1000000) * 0.024f;
            st = st * 6364136223846793005L + 1442695040888963407L;
            MOTE_PHASE[i] = (((st >>> 40) & 0xFFFFFF) / (float) 0x1000000) * 6.28318f;
            MOTE_SWAY[i] = 5.0f + (i % 5) * 3.5f;
            MOTE_SIZE[i] = (i % 5 == 0) ? 2 : 1;
            MOTE_RGB[i] = (i % 3 == 0) ? 0x7DD3FC : ((i % 3 == 1) ? 0xBAE6FD : 0xFFFFFF);
        }
    }

    // Button indices: 0=Join SMP, 1=Singleplayer, 2=Multiplayer, 3=Client F9, 4=Mods, 5=Lang, 6=Options, 7=Quit, 8=Access
    private final float[] hoverLerp = new float[9];
    private final long openedAtMs = System.currentTimeMillis();
    private long lastFrameNs = 0L;
    private float parX = 0f;
    private float parY = 0f;
    private String toastMsg = "";
    private long toastUntilMs = 0L;

    public MoonweelTitleScreen() {
        super(class_2561.method_43470("Moonweel Client"));
    }

    @Override
    public boolean method_25422() {
        return false; // ESC does not dismiss main menu
    }

    @Override
    public boolean method_25421() {
        return false;
    }

    @Override
    public void method_25420(class_332 ctx, int mouseX, int mouseY, float delta) {
        // Rendered natively inside method_25394 with full parallax vista
    }

    private void showToast(String msg) {
        toastMsg = msg;
        toastUntilMs = System.currentTimeMillis() + 2600L;
    }

    private float layoutScale() {
        float sy = (this.field_22790 * 0.86f) / 292.0f;
        float sx = (this.field_22789 * 0.86f) / 300.0f;
        return Math.max(0.62f, Math.min(1.08f, Math.min(sx, sy)));
    }

    private double toLocalX(double sx) {
        float s = layoutScale();
        return (sx - this.field_22789 * 0.5) / s + this.field_22789 * 0.5;
    }

    private double toLocalY(double sy) {
        float s = layoutScale();
        return (sy - this.field_22790 * 0.5) / s + this.field_22790 * 0.5;
    }

    @Override
    public void method_25394(class_332 ctx, int rawMouseX, int rawMouseY, float delta) {
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1772 == null) return;
        class_327 font = mc.field_1772;

        int sw = this.field_22789;
        int sh = this.field_22790;
        long nowMs = System.currentTimeMillis();
        long nowNs = System.nanoTime();
        float dt = lastFrameNs == 0L ? 0.016f : Math.min(0.08f, (nowNs - lastFrameNs) / 1_000_000_000.0f);
        lastFrameNs = nowNs;

        // 1) Bespoke 1600x900 Cosmic Vista with silky mouse-driven 3D parallax (aspect-preserving cover)
        float normX = sw > 0 ? ((rawMouseX / (float) sw) - 0.5f) * 2.0f : 0f;
        float normY = sh > 0 ? ((rawMouseY / (float) sh) - 0.5f) * 2.0f : 0f;
        float pRate = 1.0f - (float) Math.exp(-dt * 5.2f);
        parX += (Math.max(-1f, Math.min(1f, normX)) * -14.0f - parX) * pRate;
        parY += (Math.max(-1f, Math.min(1f, normY)) * -9.0f - parY) * pRate;

        ctx.method_25294(0, 0, sw, sh, 0xFF040814);
        class_2960 bgTex = MoonweelClientBridge.getOrLoadTitleBackdrop(mc);
        if (bgTex != null) {
            float margin = 18.0f;
            float targetW = sw + margin * 2.0f;
            float targetH = sh + margin * 2.0f;
            float imgAspect = 16.0f / 9.0f;
            float drawW = targetW;
            float drawH = drawW / imgAspect;
            if (drawH < targetH) {
                drawH = targetH;
                drawW = drawH * imgAspect;
            }
            int x0 = Math.round((sw - drawW) * 0.5f + parX);
            int y0 = Math.round((sh - drawH) * 0.5f + parY);
            int x1 = x0 + Math.round(drawW);
            int y1 = y0 + Math.round(drawH);
            ctx.method_70845(bgTex, x0, y0, x1, y1, 0f, 1f, 0f, 1f);
        } else {
            ctx.method_25296(0, 0, sw, sh, 0xFF060E22, 0xFF0A2447);
        }

        // Subtle atmospheric depth gradients (keep center crisp while preserving sky & ringed planet!)
        ctx.method_25296(0, 0, sw, sh / 3, 0x62030712, 0x00030712);
        ctx.method_25296(0, sh - sh / 3, sw, sh, 0x00030712, 0x82030712);

        // 2) Live Animated Ambient Starlight Dust Motes
        float tSec = (nowMs & 0x3FFFFFFFL) * 0.001f;
        for (int i = 0; i < MOTE_COUNT; i++) {
            float yNorm = 1.0f - ((MOTE_Y[i] + tSec * MOTE_SPD[i]) % 1.0f);
            int my = (int) (yNorm * (sh + 12)) - 6;
            if (my < 0 || my >= sh) continue;
            float drift = (float) Math.sin(tSec * (0.45f + (i & 3) * 0.16f) + MOTE_PHASE[i]) * MOTE_SWAY[i];
            int mx = (int) (MOTE_X[i] * sw + drift + parX * 0.45f);
            if (mx < 0) mx += sw;
            else if (mx >= sw) mx -= sw;
            float twinkle = 0.52f + 0.48f * (float) Math.sin(tSec * (1.8f + (i % 4) * 0.6f) + MOTE_PHASE[i]);
            float edgeFade = Math.min(1.0f, Math.min(yNorm * 6.0f, (1.0f - yNorm) * 6.0f));
            int alpha = Math.round(135f * twinkle * edgeFade);
            if (alpha < 14) continue;
            int sz = MOTE_SIZE[i];
            ctx.method_25294(mx, my, mx + sz, my + sz, (alpha << 24) | MOTE_RGB[i]);
        }

        // 3) Top Corner Telemetry Pills (unscaled crisp screen space)
        renderTopCorners(ctx, mc, font, sw, nowMs);

        // 4) Centered Hero Crest + Sleek Pill Stack (responsive scale + 200ms silky ease-in)
        float openT = Math.min(1.0f, (nowMs - openedAtMs) / 210.0f);
        float openEase = 1.0f - (float) Math.pow(1.0 - openT, 3.0);
        float s = layoutScale();
        int mx = (int) Math.round(toLocalX(rawMouseX));
        int my = (int) Math.round(toLocalY(rawMouseY));

        int menuW = 228;
        int totalH = 236;
        int cx = sw / 2;
        int topY = (sh - totalH) / 2 - 4 + Math.round((1.0f - openEase) * 8.0f);
        int leftX = cx - menuW / 2;

        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        if (Math.abs(s - 1.0f) > 0.002f) {
            mats.translate(sw * 0.5f, sh * 0.5f);
            mats.scale(s, s);
            mats.translate(-sw * 0.5f, -sh * 0.5f);
        }

        // Soft centered dark glass aura behind menu stack for effortless readability
        MoonweelPvpRuntime.fillRounded(ctx, leftX - 18, topY - 12, menuW + 36, totalH + 26, R8, 0x5A040A16);

        // Floating Moonweel Crest Logo (with gentle breathing float)
        float floatY = (float) Math.sin(nowMs * 0.0022) * 1.6f;
        int logoBox = 48;
        int logoX = cx - logoBox / 2;
        int logoY = Math.round(topY + floatY);
        MoonweelPvpRuntime.fillRounded(ctx, logoX - 2, logoY - 2, logoBox + 4, logoBox + 4, R8, 0x2838BDF8);
        MoonweelPvpRuntime.fillRounded(ctx, logoX, logoY, logoBox, logoBox, R8, 0xEE081428);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, logoX, logoY, logoBox, logoBox, R8, 0xFF2E6DA8);
        class_2960 logoTex = MoonweelClientBridge.getOrLoadBrandLogo(mc);
        if (logoTex != null) {
            ctx.method_70845(logoTex, logoX + 6, logoY + 6, logoX + logoBox - 6, logoY + logoBox - 6, 0f, 1f, 0f, 1f);
        } else {
            mats.pushMatrix();
            mats.translate(cx - 5f, logoY + 15f);
            mats.scale(2.0f, 2.0f);
            ctx.method_51433(font, "M", 0, 0, 0xFF38BDF8, true);
            mats.popMatrix();
        }

        // Crisp Wordmark: MOONWEEL CLIENT
        float wmScale = 1.48f;
        String w1 = "MOONWEEL ";
        String w2 = "CLIENT";
        int w1Px = font.method_1727(w1);
        int w2Px = font.method_1727(w2);
        float wmTotal = (w1Px + w2Px) * wmScale;
        int wmY = topY + logoBox + 10;
        mats.pushMatrix();
        mats.translate(cx - wmTotal * 0.5f, wmY);
        mats.scale(wmScale, wmScale);
        ctx.method_51433(font, w1, 0, 0, 0xFFFFFFFF, true);
        ctx.method_51433(font, w2, w1Px, 0, 0xFF38BDF8, true);
        mats.popMatrix();

        // Micro subtitle
        String sub = "Native PvP & HD Gökyüzü Motoru  ·  v3.0";
        int subW = font.method_1727(sub);
        mats.pushMatrix();
        mats.translate(cx - subW * 0.78f * 0.5f, wmY + 16.5f);
        mats.scale(0.78f, 0.78f);
        ctx.method_51433(font, sub, 0, 0, 0xFF94A3B8, true);
        mats.popMatrix();

        // Menu Button Stack
        int btnY0 = wmY + 32;
        int gap = 6;
        int halfW = (menuW - gap) / 2; // 111
        float hRate = 1.0f - (float) Math.exp(-dt * 16.0f);

        // Row 1: Hero Primary CTA — 1-Click moonweel.net Join!
        drawHeroJoinButton(ctx, font, 0, leftX, btnY0, menuW, 27, mx, my, hRate);

        // Row 2: Tek Oyunculu | Çok Oyunculu
        int row2Y = btnY0 + 27 + gap;
        drawMenuPill(ctx, font, 1, leftX, row2Y, halfW, 24, "Tek Oyunculu", false, false, mx, my, hRate);
        drawMenuPill(ctx, font, 2, leftX + halfW + gap, row2Y, halfW, 24, "Çok Oyunculu", false, false, mx, my, hRate);

        // Row 3: Client Menüsü (F9) | Modlar
        int row3Y = row2Y + 24 + gap;
        drawMenuPill(ctx, font, 3, leftX, row3Y, halfW, 24, "Client Menüsü", true, false, mx, my, hRate);
        drawMenuPill(ctx, font, 4, leftX + halfW + gap, row3Y, halfW, 24, "Modlar", false, false, mx, my, hRate);

        // Row 4: [Dil 24] [Ayarlar 84] [Oyundan Çık 84] [Eriş. 24]  (24+4+84+4+84+4+24 = 228px!)
        int row4Y = row3Y + 24 + gap;
        int sq = 24;
        int smGap = 4;
        int midW = (menuW - sq * 2 - smGap * 3) / 2; // 84
        drawIconPill(ctx, 5, leftX, row4Y, sq, 24, true, mx, my, hRate);
        drawMenuPill(ctx, font, 6, leftX + sq + smGap, row4Y, midW, 24, "Ayarlar", false, false, mx, my, hRate);
        drawMenuPill(ctx, font, 7, leftX + sq + smGap + midW + smGap, row4Y, midW, 24, "Oyundan Çık", false, true, mx, my, hRate);
        drawIconPill(ctx, 8, leftX + menuW - sq, row4Y, sq, 24, false, mx, my, hRate);

        // Toast feedback pill if active
        if (nowMs < toastUntilMs && !toastMsg.isEmpty()) {
            int tw = font.method_1727(toastMsg) + 16;
            int ty = row4Y + 32;
            MoonweelPvpRuntime.fillRounded(ctx, cx - tw / 2, ty, tw, 17, R4, 0xEE0B182E);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, cx - tw / 2, ty, tw, 17, R4, 0xFF38BDF8);
            ctx.method_51433(font, toastMsg, cx - (tw - 16) / 2, ty + 5, 0xFF7DD3FC, false);
        }

        mats.popMatrix();

        // 5) Clean Bottom Footer Strip
        String leftFoot = "Moonweel Client v3.0  ·  Minecraft 1.21.11  ·  Fabric";
        String rightFoot = "Copyright Mojang AB. Do not distribute!";
        int rw = font.method_1727(rightFoot);
        ctx.method_51433(font, leftFoot, 10, sh - 14, 0xCC94A3B8, true);
        ctx.method_51433(font, rightFoot, sw - rw - 10, sh - 14, 0xAA64748B, true);
    }

    private void renderTopCorners(class_332 ctx, class_310 mc, class_327 font, int sw, long nowMs) {
        // Top-Left: Live Moonweel Active Client Pill (+ Spotify song pill when playing)
        int activeClients = Math.max(1, MoonweelSocialBridge.getActiveCount());
        String liveTxt = "moonweel.net  ·  " + activeClients + " Client Aktif";
        int lw = font.method_1727(liveTxt) + 20;
        MoonweelPvpRuntime.fillRounded(ctx, 10, 10, lw, 19, R6, 0xD8081122);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, 10, 10, lw, 19, R6, 0xFF1F385B);
        int dotCol = ((nowMs / 650L) & 1L) == 0L ? 0xFF34D399 : 0xFF10B981;
        ctx.method_25294(16, 18, 20, 22, dotCol);
        ctx.method_51433(font, liveTxt, 24, 16, 0xFFE2E8F0, false);

        MoonweelNativeOverlay.UiMediaView mv = MoonweelNativeOverlay.getUiMediaView(mc);
        if (mv.hasTrack && mv.playing && !mv.title.isEmpty()) {
            String songTxt = "♪ " + font.method_27523(mv.title, 118);
            int spW = font.method_1727(songTxt) + 14;
            int sx = 10 + lw + 6;
            if (sx + spW < sw - 150) {
                MoonweelPvpRuntime.fillRounded(ctx, sx, 10, spW, 19, R6, 0xD8081814);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, sx, 10, spW, 19, R6, 0xFF1E6E46);
                ctx.method_51433(font, songTxt, sx + 7, 16, 0xFF6EE7B7, false);
            }
        }

        // Top-Right: Logged-in Player Identity Pill
        String user = "Oyuncu";
        try {
            if (mc.method_1548() != null) {
                String u = mc.method_1548().method_1676();
                if (u != null && !u.isBlank()) user = u;
            }
        } catch (Throwable ignored) {}
        int uw = font.method_1727(user) + 22;
        int ux = sw - uw - 10;
        MoonweelPvpRuntime.fillRounded(ctx, ux, 10, uw, 19, R6, 0xD8081122);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, ux, 10, uw, 19, R6, 0xFF1F385B);
        MoonweelPvpRuntime.fillRounded(ctx, ux + 6, 15, 9, 9, R4, 0xFF0EA5E9);
        ctx.method_51433(font, user, ux + 18, 16, 0xFFFFFFFF, false);
    }

    private void drawHeroJoinButton(class_332 ctx, class_327 font, int idx, int x, int y, int w, int h, int mx, int my, float rate) {
        boolean hov = hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        // Soft outer sapphire halo on hover
        if (t > 0.04f) {
            int haloA = Math.round(t * 52f);
            MoonweelPvpRuntime.fillRounded(ctx, x - 2, y - 2, w + 4, h + 4, R8, (haloA << 24) | 0x38BDF8);
        }

        int baseFill = MoonweelPvpRuntime.lerpColor(0xFF0C8ED4, 0xFF22B5FA, t);
        int botTint = MoonweelPvpRuntime.lerpColor(0xFF1D4ED8, 0xFF2563EB, t);
        int border = MoonweelPvpRuntime.lerpColor(0xFF5CC8FA, 0xFFBAE6FD, t);

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R6, baseFill);
        ctx.method_25296(x + 4, y + h / 2, x + w - 4, y + h - 2, 0x001D4ED8, (0x70 << 24) | (botTint & 0xFFFFFF));
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R6, border);

        String lbl = "▶  moonweel.net’e Katıl";
        int lw = font.method_1727(lbl);
        ctx.method_51433(font, lbl, x + (w - lw) / 2, y + (h - 8) / 2, 0xFFFFFFFF, true);
    }

    private void drawMenuPill(
            class_332 ctx, class_327 font, int idx, int x, int y, int w, int h,
            String label, boolean sapphireAccent, boolean dangerOnHover, int mx, int my, float rate) {
        boolean hov = hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        int idleBg = sapphireAccent ? 0xE60B1E38 : 0xE6091121;
        int hovBg = dangerOnHover ? 0xF0881337 : (sapphireAccent ? 0xF511325C : 0xF2102442);
        int idleBorder = sapphireAccent ? 0xFF235284 : 0xFF1C2E4A;
        int hovBorder = dangerOnHover ? 0xFFFB7185 : 0xFF38BDF8;

        int bg = MoonweelPvpRuntime.lerpColor(idleBg, hovBg, t);
        int border = MoonweelPvpRuntime.lerpColor(idleBorder, hovBorder, t);
        int textCol = dangerOnHover && t > 0.35f ? 0xFFFFFFFF : (sapphireAccent ? 0xFFBAE6FD : (t > 0.35f ? 0xFFFFFFFF : 0xFFE2E8F0));

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R6, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R6, border);

        if (sapphireAccent) {
            ctx.method_25294(x + 8, y + (h - 4) / 2, x + 12, y + (h + 4) / 2, 0xFF38BDF8);
        }

        int lw = font.method_1727(label);
        int tx = sapphireAccent ? (x + (w - lw) / 2 + 4) : (x + (w - lw) / 2);
        ctx.method_51433(font, label, tx, y + (h - 8) / 2, textCol, true);
    }

    private void drawIconPill(class_332 ctx, int idx, int x, int y, int w, int h, boolean isGlobe, int mx, int my, float rate) {
        boolean hov = hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        int bg = MoonweelPvpRuntime.lerpColor(0xE6091121, 0xF2102442, t);
        int border = MoonweelPvpRuntime.lerpColor(0xFF1C2E4A, 0xFF38BDF8, t);
        int col = MoonweelPvpRuntime.lerpColor(0xFF94A3B8, 0xFF7DD3FC, t);

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R6, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R6, border);

        int ix = x + (w - 9) / 2;
        int iy = y + (h - 9) / 2;
        if (isGlobe) {
            // Crisp 9x9 minimalist globe icon
            ctx.method_25294(ix + 2, iy, ix + 7, iy + 1, col);
            ctx.method_25294(ix + 2, iy + 8, ix + 7, iy + 9, col);
            ctx.method_25294(ix, iy + 2, ix + 1, iy + 7, col);
            ctx.method_25294(ix + 8, iy + 2, ix + 9, iy + 7, col);
            ctx.method_25294(ix + 1, iy + 4, ix + 8, iy + 5, col);
            ctx.method_25294(ix + 4, iy + 1, ix + 5, iy + 8, col);
        } else {
            // Crisp 9x9 minimalist accessibility person icon
            ctx.method_25294(ix + 4, iy, ix + 5, iy + 2, col);
            ctx.method_25294(ix + 1, iy + 3, ix + 8, iy + 4, col);
            ctx.method_25294(ix + 4, iy + 4, ix + 5, iy + 7, col);
            ctx.method_25294(ix + 2, iy + 7, ix + 4, iy + 9, col);
            ctx.method_25294(ix + 5, iy + 7, ix + 7, iy + 9, col);
        }
    }

    @Override
    public boolean method_25402(class_11909 click, boolean doubled) {
        if (click.method_74245() != 0) return super.method_25402(click, doubled);
        class_310 mc = class_310.method_1551();
        if (mc == null) return false;

        double mx = toLocalX(click.comp_4798());
        double my = toLocalY(click.comp_4799());

        int sw = this.field_22789;
        int sh = this.field_22790;
        int menuW = 228;
        int totalH = 236;
        int cx = sw / 2;
        int topY = (sh - totalH) / 2 - 4;
        int leftX = cx - menuW / 2;
        int btnY0 = topY + 48 + 10 + 32;
        int gap = 6;
        int halfW = (menuW - gap) / 2;

        // Row 1: Join moonweel.net
        if (hit(mx, my, leftX, btnY0, menuW, 27)) {
            connectToMoonweel(mc);
            return true;
        }
        // Row 2: Singleplayer | Multiplayer
        int row2Y = btnY0 + 27 + gap;
        if (hit(mx, my, leftX, row2Y, halfW, 24)) {
            mc.method_1507(new class_526(this));
            return true;
        }
        if (hit(mx, my, leftX + halfW + gap, row2Y, halfW, 24)) {
            mc.method_1507(new class_500(this));
            return true;
        }
        // Row 3: Client Menüsü (F9) | Modlar
        int row3Y = row2Y + 24 + gap;
        if (hit(mx, my, leftX, row3Y, halfW, 24)) {
            mc.method_1507(new MoonweelClientScreen(this));
            return true;
        }
        if (hit(mx, my, leftX + halfW + gap, row3Y, halfW, 24)) {
            openModsScreen(mc);
            return true;
        }
        // Row 4: Lang | Options | Quit | Accessibility
        int row4Y = row3Y + 24 + gap;
        int sq = 24, smGap = 4;
        int midW = (menuW - sq * 2 - smGap * 3) / 2;
        if (hit(mx, my, leftX, row4Y, sq, 24)) {
            mc.method_1507(new class_426(this, mc.field_1690, mc.method_1526()));
            return true;
        }
        if (hit(mx, my, leftX + sq + smGap, row4Y, midW, 24)) {
            mc.method_1507(new class_429(this, mc.field_1690));
            return true;
        }
        if (hit(mx, my, leftX + sq + smGap + midW + smGap, row4Y, midW, 24)) {
            mc.method_1592();
            return true;
        }
        if (hit(mx, my, leftX + menuW - sq, row4Y, sq, 24)) {
            mc.method_1507(new class_4189(this, mc.field_1690));
            return true;
        }
        return super.method_25402(click, doubled);
    }

    @Override
    public boolean method_25404(class_11908 input) {
        int key = input.comp_4795();
        int mk = MoonweelHudConfig.menuKeyCode > 0 ? MoonweelHudConfig.menuKeyCode : GLFW.GLFW_KEY_F9;
        if (key == mk || (mk == GLFW.GLFW_KEY_F9 && key == GLFW.GLFW_KEY_RIGHT_SHIFT)) {
            class_310 mc = class_310.method_1551();
            if (mc != null) {
                mc.method_1507(new MoonweelClientScreen(this));
                return true;
            }
        }
        return super.method_25404(input);
    }

    private void connectToMoonweel(class_310 mc) {
        try {
            class_639 addr = class_639.method_2950("moonweel.net");
            class_642 info = new class_642("Moonweel SMP", "moonweel.net", class_642.class_8678.field_45611);
            class_412.method_36877(this, mc, addr, info, false, null);
        } catch (Throwable t) {
            mc.method_1507(new class_500(this));
        }
    }

    private void openModsScreen(class_310 mc) {
        try {
            Class<?> cls = Class.forName("com.terraformersmc.modmenu.gui.ModsScreen");
            Constructor<?> ctor = cls.getConstructor(class_437.class);
            Object scr = ctor.newInstance(this);
            if (scr instanceof class_437 s) {
                mc.method_1507(s);
                return;
            }
        } catch (Throwable ignored) {}
        showToast("Modlar menüsü için Mod Menu modu gerekli.");
    }

    private static boolean hit(double mx, double my, int x, int y, int w, int h) {
        return mx >= x && mx <= x + w && my >= y && my <= y + h;
    }
}
