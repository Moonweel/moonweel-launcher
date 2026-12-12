package net.moonweel.bridge;

import net.minecraft.class_1041;  // Window
import net.minecraft.class_11908; // KeyInput
import net.minecraft.class_11909; // Click
import net.minecraft.class_2561;  // Text
import net.minecraft.class_2960;  // Identifier
import net.minecraft.class_310;   // MinecraftClient
import net.minecraft.class_327;   // TextRenderer
import net.minecraft.class_332;   // DrawContext
import net.minecraft.class_412;   // ConnectScreen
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
 * Moonweel Client v3.0 Native Full-HD (1:1 Physical Framebuffer) Main Menu:
 *  - Renders directly in true 1:1 physical display resolution (e.g. 1920x1080) with GPU FilterMode.LINEAR
 *    so the shader-lit Minecraft cherry meadow, floating 3D MOONWEEL logo, and 12px smooth glass pills
 *    stay razor-sharp at ANY Minecraft GUI Scale (1x–4x, zero 144p nearest aliasing or stair-step borders!).
 */
public final class MoonweelTitleScreen extends class_437 {
    private static final int[] R8 = MoonweelPvpRuntime.buildInsets(8);
    private static final int[] R12 = MoonweelPvpRuntime.buildInsets(12);
    private static final int[] R14 = MoonweelPvpRuntime.buildInsets(14);
    private static final int[] R16 = MoonweelPvpRuntime.buildInsets(16);

    // Precomputed zero-allocation drifting cherry petals & warm golden lantern fireflies
    private static final int PARTICLE_COUNT = 36;
    private static final float[] P_X = new float[PARTICLE_COUNT];
    private static final float[] P_Y = new float[PARTICLE_COUNT];
    private static final float[] P_VY = new float[PARTICLE_COUNT];
    private static final float[] P_VX = new float[PARTICLE_COUNT];
    private static final float[] P_PHASE = new float[PARTICLE_COUNT];
    private static final boolean[] P_IS_FIREFLY = new boolean[PARTICLE_COUNT];
    private static final int[] P_RGB = new int[PARTICLE_COUNT];
    static {
        long st = 2026121218L;
        int[] petalCols = new int[] { 0xFBCFE8, 0xF9A8D4, 0xFCE7F3, 0xE0F2FE };
        int[] fireflyCols = new int[] { 0xFDE68A, 0xFBBF24, 0xFEF08A };
        for (int i = 0; i < PARTICLE_COUNT; i++) {
            st = st * 6364136223846793005L + 1442695040888963407L;
            P_X[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            P_Y[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            float r = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            P_PHASE[i] = r * 6.28318f;
            boolean firefly = (i % 3 == 0);
            P_IS_FIREFLY[i] = firefly;
            if (firefly) {
                P_VY[i] = -(0.008f + r * 0.014f);
                P_VX[i] = 0.004f + (i % 4) * 0.002f;
                P_RGB[i] = fireflyCols[i % fireflyCols.length];
            } else {
                P_VY[i] = 0.018f + r * 0.024f;
                P_VX[i] = 0.012f + (i % 5) * 0.004f;
                P_RGB[i] = petalCols[i % petalCols.length];
            }
        }
    }

    // Button hover lerps: 0=Join SMP, 1=Singleplayer, 2=Multiplayer, 3=Options, 4=F9, 5=Mods, 6=Quit, 7=Lang
    private final float[] hoverLerp = new float[8];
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
        return false;
    }

    @Override
    public boolean method_25421() {
        return false;
    }

    @Override
    public void method_25420(class_332 ctx, int mouseX, int mouseY, float delta) {
        // Rendered natively inside method_25394 at 1:1 physical HD resolution
    }

    private void showToast(String msg) {
        toastMsg = msg;
        toastUntilMs = System.currentTimeMillis() + 2600L;
    }

    private int getFbW(class_310 mc) {
        try {
            class_1041 w = mc.method_22683();
            if (w != null && w.method_4489() > 0) return w.method_4489(); // getFramebufferWidth()
        } catch (Throwable ignored) {}
        return Math.max(1, this.field_22789);
    }

    private int getFbH(class_310 mc) {
        try {
            class_1041 w = mc.method_22683();
            if (w != null && w.method_4506() > 0) return w.method_4506(); // getFramebufferHeight()
        } catch (Throwable ignored) {}
        return Math.max(1, this.field_22790);
    }

    private float uiUnit(int fbW, int fbH) {
        return Math.max(0.55f, Math.min(1.35f, Math.min(fbW / 1920.0f, fbH / 1080.0f)));
    }

    @Override
    public void method_25394(class_332 ctx, int rawMouseX, int rawMouseY, float delta) {
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1772 == null) return;
        class_327 font = mc.field_1772;

        int sw = Math.max(1, this.field_22789);
        int sh = Math.max(1, this.field_22790);
        int fbW = getFbW(mc);
        int fbH = getFbH(mc);
        float toPhysX = (float) fbW / (float) sw;
        float toPhysY = (float) fbH / (float) sh;
        int mx = Math.round(rawMouseX * toPhysX);
        int my = Math.round(rawMouseY * toPhysY);
        float u = uiUnit(fbW, fbH);

        long nowMs = System.currentTimeMillis();
        long nowNs = System.nanoTime();
        float dt = lastFrameNs == 0L ? 0.016f : Math.min(0.08f, (nowNs - lastFrameNs) / 1_000_000_000.0f);
        lastFrameNs = nowNs;

        // Enter TRUE 1:1 PHYSICAL PIXEL SPACE (e.g. 1920x1080) — zero GUI-scale quantization!
        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        mats.scale((float) sw / (float) fbW, (float) sh / (float) fbH);

        // 1) Native 1920x1080 Shader-Lit Minecraft Meadow & Pond Vista with GPU FilterMode.LINEAR + silky parallax
        float normX = ((mx / (float) fbW) - 0.5f) * 2.0f;
        float normY = ((my / (float) fbH) - 0.5f) * 2.0f;
        float pRate = 1.0f - (float) Math.exp(-dt * 4.8f);
        float maxParX = 24.0f * u;
        float maxParY = 16.0f * u;
        parX += (Math.max(-1f, Math.min(1f, normX)) * -maxParX - parX) * pRate;
        parY += (Math.max(-1f, Math.min(1f, normY)) * -maxParY - parY) * pRate;

        ctx.method_25294(0, 0, fbW, fbH, 0xFF0E1726);
        class_2960 bgTex = MoonweelClientBridge.getOrLoadTitleBackdrop(mc);
        if (bgTex != null) {
            float margin = 28.0f * u;
            float targetW = fbW + margin * 2.0f;
            float targetH = fbH + margin * 2.0f;
            float imgAspect = 16.0f / 9.0f;
            float drawW = targetW;
            float drawH = drawW / imgAspect;
            if (drawH < targetH) {
                drawH = targetH;
                drawW = drawH * imgAspect;
            }
            int x0 = Math.round((fbW - drawW) * 0.5f + parX);
            int y0 = Math.round((fbH - drawH) * 0.5f + parY);
            ctx.method_70845(bgTex, x0, y0, x0 + Math.round(drawW), y0 + Math.round(drawH), 0f, 1f, 0f, 1f);
        } else {
            ctx.method_25296(0, 0, fbW, fbH, 0xFF1E3A5F, 0xFF0B1324);
        }

        // Whisper-soft bottom gradient only for crisp footer readability
        ctx.method_25296(0, fbH - Math.round(76 * u), fbW, fbH, 0x00050912, 0x6A050912);

        // 2) Live Animated Cherry Petals & Golden Fireflies (smooth 1:1 physical pixels!)
        float tSec = (nowMs & 0x3FFFFFFFL) * 0.001f;
        int pSz = Math.max(2, Math.round(4.0f * u));
        for (int i = 0; i < PARTICLE_COUNT; i++) {
            float yNorm = ((P_Y[i] + tSec * P_VY[i]) % 1.0f + 1.0f) % 1.0f;
            float xNorm = ((P_X[i] + tSec * P_VX[i]) % 1.0f + 1.0f) % 1.0f;
            float sway = (float) Math.sin(tSec * (1.2f + (i & 3) * 0.35f) + P_PHASE[i]) * (P_IS_FIREFLY[i] ? 16f : 26f) * u;
            int px = Math.round(xNorm * fbW + sway + parX * 0.35f);
            int py = Math.round(yNorm * fbH + parY * 0.25f);
            if (px < -10 || px > fbW + 10 || py < -10 || py > fbH + 10) continue;
            if (P_IS_FIREFLY[i]) {
                float pulse = 0.42f + 0.58f * (float) Math.sin(tSec * (2.2f + (i % 4) * 0.6f) + P_PHASE[i]);
                int aCore = Math.round(220f * pulse);
                int aHalo = Math.round(68f * pulse);
                ctx.method_25294(px - pSz, py - pSz, px + pSz * 2, py + pSz * 2, (aHalo << 24) | P_RGB[i]);
                ctx.method_25294(px, py, px + pSz, py + pSz, (aCore << 24) | 0xFFFBEB);
            } else {
                int pw2 = Math.max(3, Math.round(6.0f * u));
                int ph2 = Math.max(2, Math.round(4.0f * u));
                ctx.method_25294(px, py, px + pw2, py + ph2, (186 << 24) | P_RGB[i]);
            }
        }

        // 3) Crisp High-DPI Corner Pills
        renderTopCorners(ctx, mc, font, fbW, fbH, u, nowMs);

        // 4) Centered Native-HD Floating 3D MOONWEEL Logo + Butter-Smooth Glass Pill Buttons
        float openT = Math.min(1.0f, (nowMs - openedAtMs) / 210.0f);
        float openEase = 1.0f - (float) Math.pow(1.0 - openT, 3.0);

        int menuW = Math.round(540 * u);
        int pillH = Math.round(48 * u);
        int heroH = Math.round(54 * u);
        int gap = Math.round(12 * u);
        int smGap = Math.round(10 * u);
        int logoW = Math.round(600 * u);
        class_2960 logoTex = MoonweelClientBridge.getOrLoadTitleLogo(mc);
        int logoH = Math.max(Math.round(96 * u), Math.round(logoW / Math.max(2.0f, MoonweelClientBridge.getTitleLogoAspect())));
        int gapLogo = Math.round(38 * u);
        int stackH = heroH + pillH * 4 + gap * 4;
        int totalH = logoH + gapLogo + stackH;

        int cx = fbW / 2;
        int topY = (fbH - totalH) / 2 - Math.round(12 * u) + Math.round((1.0f - openEase) * 16.0f * u);
        int leftX = cx - menuW / 2;

        // Floating 3D MOONWEEL Logo at native 1:1 physical HD + FilterMode.LINEAR
        float floatY = (float) Math.sin(nowMs * 0.0020) * 3.0f * u;
        int lx = cx - logoW / 2;
        int ly = Math.round(topY + floatY);
        if (logoTex != null) {
            ctx.method_70845(logoTex, lx, ly, lx + logoW, ly + logoH, 0f, 1f, 0f, 1f);
        } else {
            drawScaledCentered(ctx, font, "MOONWEEL", cx, ly + logoH / 2, 5.0f * u, 0xFF38BDF8);
        }

        int y0 = topY + logoH + gapLogo;
        float hRate = 1.0f - (float) Math.exp(-dt * 17.0f);
        // Exact integer pixel scale (2.0 on 900p–1080p, 3.0 on 1440p/4K) for razor-sharp Minecraft typography
        float txtSc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.5f);

        // Row 1: 1-Click moonweel.net Join
        drawSmoothPill(ctx, font, 0, leftX, y0, menuW, heroH, "▶  moonweel.net’e Katıl", txtSc, true, false, mx, my, hRate);

        // Row 2: Tek Oyunculu
        int y1 = y0 + heroH + gap;
        drawSmoothPill(ctx, font, 1, leftX, y1, menuW, pillH, "Tek Oyunculu", txtSc, false, false, mx, my, hRate);

        // Row 3: Çok Oyunculu
        int y2 = y1 + pillH + gap;
        drawSmoothPill(ctx, font, 2, leftX, y2, menuW, pillH, "Çok Oyunculu", txtSc, false, false, mx, my, hRate);

        // Row 4: [Ayarlar] [F9] [Mod]
        int y3 = y2 + pillH + gap;
        int f9W = Math.round(92 * u);
        int modW = Math.round(92 * u);
        int optW = menuW - f9W - modW - smGap * 2;
        drawSmoothPill(ctx, font, 3, leftX, y3, optW, pillH, "Ayarlar", txtSc, false, false, mx, my, hRate);
        drawSmoothPill(ctx, font, 4, leftX + optW + smGap, y3, f9W, pillH, "F9", txtSc, true, false, mx, my, hRate);
        drawSmoothPill(ctx, font, 5, leftX + optW + smGap + f9W + smGap, y3, modW, pillH, "Mod", txtSc, false, false, mx, my, hRate);

        // Row 5: [Oyundan Çık] [Dil]
        int y4 = y3 + pillH + gap;
        int langW = Math.round(58 * u);
        int quitW = menuW - langW - smGap;
        drawSmoothPill(ctx, font, 6, leftX, y4, quitW, pillH, "Oyundan Çık", txtSc, false, true, mx, my, hRate);
        drawSmoothGlobePill(ctx, 7, leftX + quitW + smGap, y4, langW, pillH, u, mx, my, hRate);

        if (nowMs < toastUntilMs && !toastMsg.isEmpty()) {
            float ts = txtSc;
            int tw = Math.round(font.method_1727(toastMsg) * ts) + Math.round(36 * u);
            int th = Math.round(38 * u);
            int ty = y4 + pillH + Math.round(14 * u);
            MoonweelPvpRuntime.fillRounded(ctx, cx - tw / 2, ty, tw, th, R12, 0xEA0B1322);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, cx - tw / 2, ty, tw, th, R12, 0xFF38BDF8);
            drawScaledCentered(ctx, font, toastMsg, cx, ty + th / 2, ts, 0xFF7DD3FC);
        }

        // 5) Crisp High-DPI Footer (exact integer pixel font scale)
        float footSc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.0f);
        String leftFoot = "Moonweel Client v3.0  ·  Minecraft 1.21.11";
        String rightFoot = "Copyright Mojang AB. Do not distribute!";
        int fy = fbH - Math.round(30 * u);
        drawScaledText(ctx, font, leftFoot, Math.round(24 * u), fy, footSc, 0xF0FFFFFF);
        int rw = Math.round(font.method_1727(rightFoot) * footSc);
        drawScaledText(ctx, font, rightFoot, fbW - rw - Math.round(24 * u), fy, footSc, 0xCCFFFFFF);

        mats.popMatrix();
    }

    private void renderTopCorners(class_332 ctx, class_310 mc, class_327 font, int fbW, int fbH, float u, long nowMs) {
        float sc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.0f);
        int pad = Math.round(22 * u);
        int pillH = Math.round(40 * u);

        int activeClients = Math.max(1, MoonweelSocialBridge.getActiveCount());
        String liveTxt = "moonweel.net · " + activeClients + " Aktif";
        int lw = Math.round(font.method_1727(liveTxt) * sc) + Math.round(48 * u);
        MoonweelPvpRuntime.fillRounded(ctx, pad, pad, lw, pillH, R12, 0xBA0C1220);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, pad, pad, lw, pillH, R12, 0x55FFFFFF);
        int dotS = Math.max(8, Math.round(10 * u));
        int dotCol = ((nowMs / 650L) & 1L) == 0L ? 0xFF34D399 : 0xFF10B981;
        MoonweelPvpRuntime.fillRounded(ctx, pad + Math.round(14 * u), pad + (pillH - dotS) / 2, dotS, dotS, R8, dotCol);
        drawScaledText(ctx, font, liveTxt, pad + Math.round(33 * u), pad + Math.round((pillH - 7.5f * sc) * 0.5f), sc, 0xFFF8FAFC);

        MoonweelNativeOverlay.UiMediaView mv = MoonweelNativeOverlay.getUiMediaView(mc);
        if (mv.hasTrack && mv.playing && !mv.title.isEmpty()) {
            String songTxt = "♪ " + font.method_27523(mv.title, 115);
            int spW = Math.round(font.method_1727(songTxt) * sc) + Math.round(30 * u);
            int sx = pad + lw + Math.round(12 * u);
            if (sx + spW < fbW - Math.round(320 * u)) {
                MoonweelPvpRuntime.fillRounded(ctx, sx, pad, spW, pillH, R12, 0xBA0A1914);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, sx, pad, spW, pillH, R12, 0x7034D399);
                drawScaledText(ctx, font, songTxt, sx + Math.round(15 * u), pad + Math.round((pillH - 7.5f * sc) * 0.5f), sc, 0xFFA7F3D0);
            }
        }

        String user = "Oyuncu";
        try {
            if (mc.method_1548() != null) {
                String un = mc.method_1548().method_1676();
                if (un != null && !un.isBlank()) user = un;
            }
        } catch (Throwable ignored) {}
        int uw = Math.round(font.method_1727(user) * sc) + Math.round(50 * u);
        int ux = fbW - uw - pad;
        MoonweelPvpRuntime.fillRounded(ctx, ux, pad, uw, pillH, R12, 0xBA0C1220);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, ux, pad, uw, pillH, R12, 0x55FFFFFF);
        int avS = Math.max(12, Math.round(16 * u));
        MoonweelPvpRuntime.fillRounded(ctx, ux + Math.round(13 * u), pad + (pillH - avS) / 2, avS, avS, R8, 0xFF38BDF8);
        drawScaledText(ctx, font, user, ux + Math.round(36 * u), pad + Math.round((pillH - 7.5f * sc) * 0.5f), sc, 0xFFFFFFFF);
    }

    private void drawSmoothPill(
            class_332 ctx, class_327 font, int idx, int x, int y, int w, int h,
            String label, float txtSc, boolean sapphireAccent, boolean dangerAccent, int mx, int my, float rate) {
        boolean hov = hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        // Soft floating drop shadow
        MoonweelPvpRuntime.fillRounded(ctx, x, y + 4, w, h, R16, 0x52040812);

        // Smooth outer luminous hover aura
        if (t > 0.03f) {
            int haloRgb = dangerAccent ? 0xF43F5E : 0x38BDF8;
            int haloA = Math.round(t * 60f);
            MoonweelPvpRuntime.fillRounded(ctx, x - 3, y - 3, w + 6, h + 6, R16, (haloA << 24) | haloRgb);
        }

        int idleBg = dangerAccent ? 0xDC1B121D : (sapphireAccent ? 0xE20E1D33 : 0xDC111724);
        int hovBg = dangerAccent ? 0xF2BE123C : (sapphireAccent ? 0xF2103057 : 0xEE182840);
        int idleBorder = dangerAccent ? 0xAAFB7185 : (sapphireAccent ? 0xD838BDF8 : 0x48FFFFFF);
        int hovBorder = dangerAccent ? 0xFFFDA4AF : 0xFF7DD3FC;

        int bg = MoonweelPvpRuntime.lerpColor(idleBg, hovBg, t);
        int border = MoonweelPvpRuntime.lerpColor(idleBorder, hovBorder, t);
        int textCol = dangerAccent
                ? (t > 0.25f ? 0xFFFFFFFF : 0xFFFECDD3)
                : (sapphireAccent ? (t > 0.25f ? 0xFFFFFFFF : 0xFFE0F2FE) : 0xFFFFFFFF);

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R16, bg);
        // Double-pixel smooth hairline border at 1080p for crisp modern esports look
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R16, border);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x + 1, y + 1, w - 2, h - 2, R14, (border & 0x00FFFFFF) | 0x44000000);

        drawScaledCentered(ctx, font, label, x + w / 2, y + h / 2, txtSc, textCol);
    }

    private void drawSmoothGlobePill(class_332 ctx, int idx, int x, int y, int w, int h, float u, int mx, int my, float rate) {
        boolean hov = hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        MoonweelPvpRuntime.fillRounded(ctx, x, y + 4, w, h, R16, 0x52040812);
        int bg = MoonweelPvpRuntime.lerpColor(0xDC111724, 0xEE182840, t);
        int border = MoonweelPvpRuntime.lerpColor(0x48FFFFFF, 0xFF7DD3FC, t);
        int col = MoonweelPvpRuntime.lerpColor(0xFFE2E8F0, 0xFF7DD3FC, t);

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R16, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R16, border);

        // Crisp high-DPI 20x20 globe icon
        int s = Math.max(16, Math.round(20 * u));
        int ix = x + (w - s) / 2;
        int iy = y + (h - s) / 2;
        int th = Math.max(2, Math.round(2 * u));
        MoonweelPvpRuntime.drawRoundedBorder(ctx, ix, iy, s, s, R8, col);
        ctx.method_25294(ix + th, iy + s / 2 - th / 2, ix + s - th, iy + s / 2 + (th + 1) / 2, col);
        ctx.method_25294(ix + s / 2 - th / 2, iy + th, ix + s / 2 + (th + 1) / 2, iy + s - th, col);
    }

    private static void drawScaledText(class_332 ctx, class_327 font, String txt, int x, int y, float sc, int argb) {
        Matrix3x2fStack m = ctx.method_51448();
        m.pushMatrix();
        m.translate(x, y);
        m.scale(sc, sc);
        ctx.method_51433(font, txt, 0, 0, argb, true);
        m.popMatrix();
    }

    private static void drawScaledCentered(class_332 ctx, class_327 font, String txt, int cx, int cy, float sc, int argb) {
        int lw = font.method_1727(txt);
        int x = Math.round(cx - (lw * sc) * 0.5f);
        int y = Math.round(cy - (7.5f * sc) * 0.5f);
        drawScaledText(ctx, font, txt, x, y, sc, argb);
    }

    @Override
    public boolean method_25402(class_11909 click, boolean doubled) {
        if (click.method_74245() != 0) return super.method_25402(click, doubled);
        class_310 mc = class_310.method_1551();
        if (mc == null) return false;

        int sw = Math.max(1, this.field_22789);
        int sh = Math.max(1, this.field_22790);
        int fbW = getFbW(mc);
        int fbH = getFbH(mc);
        double mx = click.comp_4798() * ((double) fbW / (double) sw);
        double my = click.comp_4799() * ((double) fbH / (double) sh);
        float u = uiUnit(fbW, fbH);

        int menuW = Math.round(540 * u);
        int pillH = Math.round(48 * u);
        int heroH = Math.round(54 * u);
        int gap = Math.round(12 * u);
        int smGap = Math.round(10 * u);
        int logoW = Math.round(600 * u);
        int logoH = Math.max(Math.round(96 * u), Math.round(logoW / Math.max(2.0f, MoonweelClientBridge.getTitleLogoAspect())));
        int gapLogo = Math.round(38 * u);
        int stackH = heroH + pillH * 4 + gap * 4;
        int totalH = logoH + gapLogo + stackH;

        int cx = fbW / 2;
        int topY = (fbH - totalH) / 2 - Math.round(12 * u);
        int leftX = cx - menuW / 2;
        int y0 = topY + logoH + gapLogo;

        // Row 1: Join moonweel.net
        if (hit(mx, my, leftX, y0, menuW, heroH)) {
            connectToMoonweel(mc);
            return true;
        }
        // Row 2: Singleplayer
        int y1 = y0 + heroH + gap;
        if (hit(mx, my, leftX, y1, menuW, pillH)) {
            mc.method_1507(new class_526(this));
            return true;
        }
        // Row 3: Multiplayer
        int y2 = y1 + pillH + gap;
        if (hit(mx, my, leftX, y2, menuW, pillH)) {
            mc.method_1507(new class_500(this));
            return true;
        }
        // Row 4: Options | F9 | Mod
        int y3 = y2 + pillH + gap;
        int f9W = Math.round(92 * u);
        int modW = Math.round(92 * u);
        int optW = menuW - f9W - modW - smGap * 2;
        if (hit(mx, my, leftX, y3, optW, pillH)) {
            mc.method_1507(new class_429(this, mc.field_1690));
            return true;
        }
        if (hit(mx, my, leftX + optW + smGap, y3, f9W, pillH)) {
            mc.method_1507(new MoonweelClientScreen(this));
            return true;
        }
        if (hit(mx, my, leftX + optW + smGap + f9W + smGap, y3, modW, pillH)) {
            openModsScreen(mc);
            return true;
        }
        // Row 5: Quit | Language
        int y4 = y3 + pillH + gap;
        int langW = Math.round(58 * u);
        int quitW = menuW - langW - smGap;
        if (hit(mx, my, leftX, y4, quitW, pillH)) {
            mc.method_1592();
            return true;
        }
        if (hit(mx, my, leftX + quitW + smGap, y4, langW, pillH)) {
            mc.method_1507(new class_426(this, mc.field_1690, mc.method_1526()));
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
