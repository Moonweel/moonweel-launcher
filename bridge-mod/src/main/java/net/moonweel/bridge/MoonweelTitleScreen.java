package net.moonweel.bridge;

import net.minecraft.class_1041;  // Window
import net.minecraft.class_10799; // RenderPipelines
import net.minecraft.class_11908; // KeyInput
import net.minecraft.class_11909; // Click
import net.minecraft.class_2561;  // Text
import net.minecraft.class_2960;  // Identifier
import net.minecraft.class_310;   // MinecraftClient
import net.minecraft.class_327;   // TextRenderer
import net.minecraft.class_332;   // DrawContext
import net.minecraft.class_426;   // LanguageOptionsScreen
import net.minecraft.class_429;   // OptionsScreen
import net.minecraft.class_437;   // Screen
import net.minecraft.class_500;   // MultiplayerScreen
import net.minecraft.class_526;   // SelectWorldScreen
import org.joml.Matrix3x2fStack;
import org.lwjgl.glfw.GLFW;

import java.lang.reflect.Constructor;

/**
 * Moonweel Client v3.0 — True High-DPI (1:1 Physical Framebuffer) Cinematic Main Menu:
 *  - Ultra-crisp 2560x1440 QHD shader Minecraft cherry meadow & crystal pond with GPU FilterMode.LINEAR
 *  - Autonomous AAA cinematic opening intro (camera ease-out zoom, volumetric sunbeams, synchronized
 *    lantern bloom, 3D logo scale-in burst, staggered glass pill cascade) + slow breathing drone drift
 *    (ZERO mouse parallax — moving the mouse never shifts the background!)
 *  - Smooth anti-aliased fluttering sakura petals (3 depth layers) & circular Gaussian bokeh fireflies
 *  - Clean 4-row floating dark-glass button stack (Singleplayer, Multiplayer, Options/F9/Mods, Quit/Lang)
 */
public final class MoonweelTitleScreen extends class_437 {
    private static final int[] R8 = MoonweelPvpRuntime.buildInsets(8);
    private static final int[] R12 = MoonweelPvpRuntime.buildInsets(12);
    private static final int[] R14 = MoonweelPvpRuntime.buildInsets(14);
    private static final int[] R16 = MoonweelPvpRuntime.buildInsets(16);

    // 36 multi-depth sakura petals (zero runtime allocation)
    private static final int PETAL_COUNT = 36;
    private static final float[] PT_X = new float[PETAL_COUNT];
    private static final float[] PT_Y = new float[PETAL_COUNT];
    private static final float[] PT_VX = new float[PETAL_COUNT];
    private static final float[] PT_VY = new float[PETAL_COUNT];
    private static final float[] PT_PHASE = new float[PETAL_COUNT];
    private static final float[] PT_SPIN = new float[PETAL_COUNT];
    private static final float[] PT_SIZE = new float[PETAL_COUNT];
    private static final float[] PT_ALPHA = new float[PETAL_COUNT];
    private static final int[] PT_RGB = new int[PETAL_COUNT];

    // 24 smooth Gaussian bokeh fireflies / warm golden light motes (zero runtime allocation)
    private static final int ORB_COUNT = 24;
    private static final float[] OB_X = new float[ORB_COUNT];
    private static final float[] OB_Y = new float[ORB_COUNT];
    private static final float[] OB_VX = new float[ORB_COUNT];
    private static final float[] OB_VY = new float[ORB_COUNT];
    private static final float[] OB_PHASE = new float[ORB_COUNT];
    private static final float[] OB_SIZE = new float[ORB_COUNT];
    private static final int[] OB_RGB = new int[ORB_COUNT];

    static {
        long st = 2026121219L;
        int[] petalCols = new int[] { 0xFFD4E8, 0xFBCFE8, 0xFCE7F3, 0xF9A8D4 };
        for (int i = 0; i < PETAL_COUNT; i++) {
            st = st * 6364136223846793005L + 1442695040888963407L;
            PT_X[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            PT_Y[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            float r = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            PT_PHASE[i] = r * 6.283185f;
            PT_RGB[i] = petalCols[i % petalCols.length];

            // 3 depth layers: 0..11 far, 12..27 mid, 28..35 foreground
            if (i < 12) {
                PT_SIZE[i] = 10.0f + r * 5.0f;
                PT_ALPHA[i] = 0.42f + r * 0.16f;
                PT_VX[i] = 0.011f + r * 0.008f;
                PT_VY[i] = 0.016f + r * 0.012f;
                PT_SPIN[i] = (i % 2 == 0 ? 1f : -1f) * (0.7f + r * 0.7f);
            } else if (i < 28) {
                PT_SIZE[i] = 16.0f + r * 7.0f;
                PT_ALPHA[i] = 0.68f + r * 0.18f;
                PT_VX[i] = 0.018f + r * 0.013f;
                PT_VY[i] = 0.025f + r * 0.018f;
                PT_SPIN[i] = (i % 2 == 0 ? 1f : -1f) * (1.1f + r * 1.1f);
            } else {
                PT_SIZE[i] = 25.0f + r * 10.0f;
                PT_ALPHA[i] = 0.48f + r * 0.18f;
                PT_VX[i] = 0.028f + r * 0.018f;
                PT_VY[i] = 0.036f + r * 0.022f;
                PT_SPIN[i] = (i % 2 == 0 ? 1f : -1f) * (1.4f + r * 1.3f);
            }
        }

        int[] orbCols = new int[] { 0xFDE68A, 0xFBBF24, 0xFEF3C7, 0xFBCFE8, 0xBAE6FD };
        for (int i = 0; i < ORB_COUNT; i++) {
            st = st * 6364136223846793005L + 1442695040888963407L;
            OB_X[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            OB_Y[i] = 0.28f + 0.72f * (((st >>> 40) & 0xFFFFFF) / (float) 0x1000000);
            st = st * 6364136223846793005L + 1442695040888963407L;
            float r = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            OB_PHASE[i] = r * 6.283185f;
            OB_VX[i] = (i % 2 == 0 ? 1f : -1f) * (0.003f + r * 0.005f);
            OB_VY[i] = -(0.007f + r * 0.011f);
            OB_SIZE[i] = 16.0f + r * 26.0f;
            OB_RGB[i] = orbCols[i % orbCols.length];
        }
    }

    // Button hover lerps: 0=Singleplayer, 1=Multiplayer, 2=Options, 3=F9, 4=Mods, 5=Quit, 6=Lang
    private final float[] hoverLerp = new float[7];
    private final long openedAtNs = System.nanoTime();
    private long lastFrameNs = 0L;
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
        return Math.max(0.55f, Math.min(1.45f, Math.min(fbW / 1920.0f, fbH / 1080.0f)));
    }

    private static float clamp01(float v) {
        return v <= 0f ? 0f : (v >= 1f ? 1f : v);
    }

    private static float easeOutCubic(float t) {
        float inv = 1.0f - clamp01(t);
        return 1.0f - inv * inv * inv;
    }

    private static float easeOutQuart(float t) {
        float inv = 1.0f - clamp01(t);
        float sq = inv * inv;
        return 1.0f - sq * sq;
    }

    private static int scaleAlpha(int argb, float factor) {
        int a = Math.round(((argb >>> 24) & 0xFF) * clamp01(factor));
        return (a << 24) | (argb & 0x00FFFFFF);
    }

    private static void drawTexTinted(class_332 ctx, class_2960 tex, int x, int y, int w, int h, int argb) {
        if (((argb >>> 24) & 0xFF) <= 1 || w <= 0 || h <= 0) return;
        ctx.method_25291(class_10799.field_56883, tex, x, y, 0f, 0f, w, h, w, h, argb);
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
        float elapsed = Math.max(0f, (nowNs - openedAtNs) / 1_000_000_000.0f);

        // Enter TRUE 1:1 PHYSICAL PIXEL SPACE (e.g. 1920x1080 / 2560x1440) — zero GUI-scale quantization
        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        mats.scale((float) sw / (float) fbW, (float) sh / (float) fbH);

        ctx.method_25294(0, 0, fbW, fbH, 0xFF09111E);

        class_2960 bgTex = MoonweelClientBridge.getOrLoadTitleBackdrop(mc);
        class_2960 glowTex = MoonweelClientBridge.getOrLoadFxGlow(mc);
        class_2960 petalTex = MoonweelClientBridge.getOrLoadFxPetal(mc);
        class_2960 sunrayTex = MoonweelClientBridge.getOrLoadFxSunray(mc);

        // =========================================================================
        // 1) AUTONOMOUS CINEMATIC CAMERA + 2560x1440 QHD SHADER MEADOW (ZERO MOUSE PARALLAX)
        // =========================================================================
        float introCamEase = easeOutQuart(elapsed / 1.85f);
        float introZoom = 1.135f - 0.085f * introCamEase;           // 1.135x -> 1.050x smooth trailer ease-out
        float breatheZoom = (float) Math.sin(elapsed * 0.24) * 0.018f * introCamEase;
        float camZoom = introZoom + breatheZoom;
        float camDriftX = (float) Math.sin(elapsed * 0.17) * 24.0f * u * introCamEase;
        float camDriftY = ((1.0f - introCamEase) * -18.0f + (float) Math.cos(elapsed * 0.13) * 9.0f * introCamEase) * u;

        float imgAspect = 16.0f / 9.0f;
        float baseW = fbW;
        float baseH = baseW / imgAspect;
        if (baseH < fbH) {
            baseH = fbH;
            baseW = baseH * imgAspect;
        }
        int drawW = Math.round(baseW);
        int drawH = Math.round(baseH);

        mats.pushMatrix();
        mats.translate(fbW * 0.5f + camDriftX, fbH * 0.5f + camDriftY);
        mats.scale(camZoom, camZoom);
        if (bgTex != null) {
            drawTexTinted(ctx, bgTex, -drawW / 2, -drawH / 2, drawW, drawH, 0xFFFFFFFF);
        } else {
            ctx.method_25296(-drawW / 2, -drawH / 2, drawW / 2, drawH / 2, 0xFF1E3A5F, 0xFF0B1324);
        }

        // Synchronized real-world shader blooms locked directly onto the lanterns & sun in the 4K meadow!
        if (glowTex != null) {
            float worldLightIn = easeOutCubic(elapsed / 0.9f);
            // Warm upper-left sun atmospheric bloom (x=26.5%, y=23.5%)
            float sunPulse = (0.28f + 0.08f * (float) Math.sin(elapsed * 0.9)) * worldLightIn;
            int sunR = Math.round(340 * u);
            int sunX = Math.round((0.265f - 0.5f) * drawW);
            int sunY = Math.round((0.235f - 0.5f) * drawH);
            drawTexTinted(ctx, glowTex, sunX - sunR, sunY - sunR, sunR * 2, sunR * 2, (Math.round(sunPulse * 255) << 24) | 0xFEF3C7);

            // Hanging lanterns breathing warm amber glow (locked to left pair + right lantern)
            float l1 = (0.34f + 0.11f * (float) Math.sin(elapsed * 2.1 + 0.4)) * worldLightIn;
            float l2 = (0.32f + 0.11f * (float) Math.sin(elapsed * 2.3 + 2.1)) * worldLightIn;
            float l3 = (0.35f + 0.12f * (float) Math.sin(elapsed * 1.9 + 4.0)) * worldLightIn;
            int lr = Math.round(84 * u);
            drawLanternBloom(ctx, glowTex, drawW, drawH, 0.095f, 0.455f, lr, l1);
            drawLanternBloom(ctx, glowTex, drawW, drawH, 0.168f, 0.460f, lr, l2);
            drawLanternBloom(ctx, glowTex, drawW, drawH, 0.830f, 0.405f, Math.round(90 * u), l3);
        }
        mats.popMatrix();

        // =========================================================================
        // 2) VOLUMETRIC DRIFTING GOLDEN SUNBEAMS (GODRAYS)
        // =========================================================================
        if (sunrayTex != null) {
            float rayReveal = easeOutCubic((elapsed - 0.12f) / 1.15f);
            float[] rayX = { 0.15f, 0.26f, 0.36f, 0.48f };
            float[] rayW = { 260f, 340f, 290f, 230f };
            float[] rayH = { 960f, 1080f, 940f, 820f };
            float[] rayAng = { -0.44f, -0.36f, -0.30f, -0.24f };
            float[] raySpd = { 0.45f, 0.34f, 0.52f, 0.39f };
            for (int i = 0; i < 4; i++) {
                float pulse = 0.075f + 0.065f * (0.5f + 0.5f * (float) Math.sin(elapsed * raySpd[i] + i * 1.7f));
                int alpha = Math.round(pulse * rayReveal * 255.0f);
                if (alpha <= 2) continue;
                float swayAng = rayAng[i] + (float) Math.sin(elapsed * 0.22 + i * 1.4) * 0.045f;
                int rw = Math.round(rayW[i] * u);
                int rh = Math.round(rayH[i] * u);
                mats.pushMatrix();
                mats.translate(rayX[i] * fbW, -Math.round(60 * u));
                mats.rotate(swayAng);
                drawTexTinted(ctx, sunrayTex, -rw / 2, 0, rw, rh, (alpha << 24) | 0xFFF4D2);
                mats.popMatrix();
            }
        }

        // Soft bottom edge scrim only for crisp Mojang footer contrast
        ctx.method_25296(0, fbH - Math.round(78 * u), fbW, fbH, 0x00050912, 0x6E050912);

        // =========================================================================
        // 3) SMOOTH GAUSSIAN BOKEH FIREFLIES + 3-LAYER FLUTTERING CHERRY PETALS
        // =========================================================================
        float fxReveal = easeOutCubic((elapsed - 0.10f) / 0.90f);
        if (glowTex != null && fxReveal > 0.01f) {
            for (int i = 0; i < ORB_COUNT; i++) {
                float yNorm = 0.25f + (((OB_Y[i] - 0.25f + elapsed * OB_VY[i]) % 0.80f + 0.80f) % 0.80f);
                float xNorm = ((OB_X[i] + elapsed * OB_VX[i]) % 1.04f + 1.04f) % 1.04f - 0.02f;
                float sway = (float) Math.sin(elapsed * (0.85f + (i % 4) * 0.22f) + OB_PHASE[i]) * 20.0f * u;
                float ox = xNorm * fbW + sway;
                float oy = yNorm * fbH;
                float pulse = 0.26f + 0.74f * (0.5f + 0.5f * (float) Math.sin(elapsed * (1.7f + (i % 5) * 0.35f) + OB_PHASE[i]));
                int a = Math.round(pulse * fxReveal * 165.0f);
                if (a <= 3) continue;
                int sz = Math.max(8, Math.round(OB_SIZE[i] * u));
                mats.pushMatrix();
                mats.translate(ox, oy);
                drawTexTinted(ctx, glowTex, -sz / 2, -sz / 2, sz, sz, (a << 24) | OB_RGB[i]);
                mats.popMatrix();
            }
        }

        if (petalTex != null && fxReveal > 0.01f) {
            for (int i = 0; i < PETAL_COUNT; i++) {
                float xNorm = ((PT_X[i] + elapsed * PT_VX[i]) % 1.12f + 1.12f) % 1.12f - 0.06f;
                float yNorm = ((PT_Y[i] + elapsed * PT_VY[i]) % 1.12f + 1.12f) % 1.12f - 0.06f;
                float sway = (float) Math.sin(elapsed * (1.05f + (i & 3) * 0.25f) + PT_PHASE[i]) * 28.0f * u;
                float px = xNorm * fbW + sway;
                float py = yNorm * fbH;
                int sz = Math.max(8, Math.round(PT_SIZE[i] * u));
                float spin = PT_PHASE[i] + elapsed * PT_SPIN[i];
                // 3D leaf-flutter foreshortening so petals realistically twist in the breeze
                float flutterX = 0.38f + 0.62f * Math.abs((float) Math.cos(elapsed * (1.8f + (i % 4) * 0.35f) + PT_PHASE[i]));
                int a = Math.round(PT_ALPHA[i] * fxReveal * 235.0f);
                if (a <= 4) continue;
                mats.pushMatrix();
                mats.translate(px, py);
                mats.rotate(spin);
                mats.scale(flutterX, 1.0f);
                drawTexTinted(ctx, petalTex, -sz / 2, -sz / 2, sz, sz, (a << 24) | PT_RGB[i]);
                mats.popMatrix();
            }
        }

        // =========================================================================
        // 4) CENTERED 3D MOONWEEL LOGO + CLEAN 4-ROW FLOATING GLASS PILL STACK
        // =========================================================================
        int menuW = Math.round(540 * u);
        int pillH = Math.round(50 * u);
        int gap = Math.round(12 * u);
        int smGap = Math.round(10 * u);
        int logoW = Math.round(610 * u);
        class_2960 logoTex = MoonweelClientBridge.getOrLoadTitleLogo(mc);
        int logoH = Math.max(Math.round(98 * u), Math.round(logoW / Math.max(2.0f, MoonweelClientBridge.getTitleLogoAspect())));
        int gapLogo = Math.round(40 * u);
        int stackH = pillH * 4 + gap * 3;
        int totalH = logoH + gapLogo + stackH;

        int cx = fbW / 2;
        int topY = (fbH - totalH) / 2 - Math.round(14 * u);
        int leftX = cx - menuW / 2;

        // Cinematic Logo Entrance (0.14s -> 0.86s): smooth scale-in + glow burst + alpha reveal
        float logoT = clamp01((elapsed - 0.14f) / 0.72f);
        float logoEase = easeOutCubic(logoT);
        float logoScale = 0.84f + 0.16f * logoEase;
        float logoDrop = (1.0f - logoEase) * 24.0f * u;
        float floatY = (float) Math.sin(elapsed * 2.0) * 3.0f * u * logoEase;
        float logoCy = topY + logoH * 0.5f + logoDrop + floatY;

        // Radiant ambient & intro-burst sapphire-gold aura behind MOONWEEL logo
        if (glowTex != null && logoT > 0.01f) {
            float burst = (float) Math.sin(clamp01((elapsed - 0.16f) / 0.85f) * Math.PI);
            float ambient = (0.16f + 0.04f * (float) Math.sin(elapsed * 1.4)) * logoEase;
            int haloA = Math.min(255, Math.round((ambient + burst * 0.34f) * 255.0f));
            int hw = Math.round(logoW * (0.95f + burst * 0.25f));
            int hh = Math.round(logoH * (1.85f + burst * 0.35f));
            drawTexTinted(ctx, glowTex, cx - hw / 2, Math.round(logoCy) - hh / 2, hw, hh, (haloA << 24) | 0x7DD3FC);
        }

        if (logoTex != null && logoT > 0.01f) {
            int logoAlpha = Math.round(logoEase * 255.0f);
            mats.pushMatrix();
            mats.translate(cx, logoCy);
            mats.scale(logoScale, logoScale);
            drawTexTinted(ctx, logoTex, -logoW / 2, -logoH / 2, logoW, logoH, (logoAlpha << 24) | 0xFFFFFF);
            mats.popMatrix();
        } else if (logoT > 0.01f) {
            drawScaledCentered(ctx, font, "MOONWEEL", cx, Math.round(logoCy), 5.0f * u, scaleAlpha(0xFF38BDF8, logoEase));
        }

        int y0 = topY + logoH + gapLogo;
        float hRate = 1.0f - (float) Math.exp(-dt * 17.0f);
        float txtSc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.5f);

        // Staggered intro animation per row (70ms cascade, silky 18px slide-up + alpha)
        float r0 = easeOutCubic((elapsed - 0.32f) / 0.42f);
        float r1 = easeOutCubic((elapsed - 0.39f) / 0.42f);
        float r2 = easeOutCubic((elapsed - 0.46f) / 0.42f);
        float r3 = easeOutCubic((elapsed - 0.53f) / 0.42f);

        // Row 1: Tek Oyunculu
        int dy0 = Math.round((1.0f - r0) * 18.0f * u);
        drawSmoothPill(ctx, font, 0, leftX, y0 + dy0, menuW, pillH, "Tek Oyunculu", txtSc, false, false, mx, my, hRate, r0);

        // Row 2: Çok Oyunculu
        int y1 = y0 + pillH + gap;
        int dy1 = Math.round((1.0f - r1) * 18.0f * u);
        drawSmoothPill(ctx, font, 1, leftX, y1 + dy1, menuW, pillH, "Çok Oyunculu", txtSc, true, false, mx, my, hRate, r1);

        // Row 3: [Ayarlar] [F9] [Mod]
        int y2 = y1 + pillH + gap;
        int dy2 = Math.round((1.0f - r2) * 18.0f * u);
        int f9W = Math.round(92 * u);
        int modW = Math.round(92 * u);
        int optW = menuW - f9W - modW - smGap * 2;
        drawSmoothPill(ctx, font, 2, leftX, y2 + dy2, optW, pillH, "Ayarlar", txtSc, false, false, mx, my, hRate, r2);
        drawSmoothPill(ctx, font, 3, leftX + optW + smGap, y2 + dy2, f9W, pillH, "F9", txtSc, true, false, mx, my, hRate, r2);
        drawSmoothPill(ctx, font, 4, leftX + optW + smGap + f9W + smGap, y2 + dy2, modW, pillH, "Mod", txtSc, false, false, mx, my, hRate, r2);

        // Row 4: [Oyundan Çık] [Dil]
        int y3 = y2 + pillH + gap;
        int dy3 = Math.round((1.0f - r3) * 18.0f * u);
        int langW = Math.round(58 * u);
        int quitW = menuW - langW - smGap;
        drawSmoothPill(ctx, font, 5, leftX, y3 + dy3, quitW, pillH, "Oyundan Çık", txtSc, false, true, mx, my, hRate, r3);
        drawSmoothGlobePill(ctx, 6, leftX + quitW + smGap, y3 + dy3, langW, pillH, u, mx, my, hRate, r3);

        if (nowMs < toastUntilMs && !toastMsg.isEmpty()) {
            float ts = txtSc;
            int tw = Math.round(font.method_1727(toastMsg) * ts) + Math.round(36 * u);
            int th = Math.round(38 * u);
            int ty = y3 + pillH + Math.round(14 * u);
            MoonweelPvpRuntime.fillRounded(ctx, cx - tw / 2, ty, tw, th, R12, 0xEA0B1322);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, cx - tw / 2, ty, tw, th, R12, 0xFF38BDF8);
            drawScaledCentered(ctx, font, toastMsg, cx, ty + th / 2, ts, 0xFF7DD3FC);
        }

        // =========================================================================
        // 5) CRISP HIGH-DPI CORNER PILLS & FOOTER (SMOOTH INTRO FADE-IN)
        // =========================================================================
        float chromeFade = easeOutCubic((elapsed - 0.50f) / 0.45f);
        if (chromeFade > 0.02f) {
            renderTopCorners(ctx, mc, font, fbW, fbH, u, nowMs, chromeFade);

            float footSc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.0f);
            String leftFoot = "Moonweel Client v3.0  ·  Minecraft 1.21.11";
            String rightFoot = "Copyright Mojang AB. Do not distribute!";
            int fy = fbH - Math.round(30 * u);
            drawScaledText(ctx, font, leftFoot, Math.round(24 * u), fy, footSc, scaleAlpha(0xF0FFFFFF, chromeFade));
            int rw = Math.round(font.method_1727(rightFoot) * footSc);
            drawScaledText(ctx, font, rightFoot, fbW - rw - Math.round(24 * u), fy, footSc, scaleAlpha(0xCCFFFFFF, chromeFade));
        }

        // =========================================================================
        // 6) CINEMATIC OPENING VEIL & LETTERBOX CURTAIN (0.0s -> 0.72s)
        // =========================================================================
        if (elapsed < 0.76f) {
            float veilA = 1.0f - easeOutCubic(elapsed / 0.62f);
            if (veilA > 0.005f) {
                int va = Math.round(veilA * 228.0f);
                ctx.method_25294(0, 0, fbW, fbH, (va << 24) | 0x070D19);
            }
            float barOpen = easeOutQuart(elapsed / 0.72f);
            int barH = Math.round((1.0f - barOpen) * 58.0f * u);
            if (barH > 0) {
                int ba = Math.round((1.0f - barOpen * 0.65f) * 240.0f);
                int barCol = (ba << 24) | 0x050912;
                ctx.method_25294(0, 0, fbW, barH, barCol);
                ctx.method_25294(0, fbH - barH, fbW, fbH, barCol);
            }
        }

        mats.popMatrix();
    }

    private static void drawLanternBloom(class_332 ctx, class_2960 glowTex, int drawW, int drawH, float nx, float ny, int r, float alpha) {
        int a = Math.round(clamp01(alpha) * 255.0f);
        if (a <= 3) return;
        int lx = Math.round((nx - 0.5f) * drawW);
        int ly = Math.round((ny - 0.5f) * drawH);
        drawTexTinted(ctx, glowTex, lx - r, ly - r, r * 2, r * 2, (a << 24) | 0xFBBF24);
    }

    private void renderTopCorners(class_332 ctx, class_310 mc, class_327 font, int fbW, int fbH, float u, long nowMs, float fade) {
        float sc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.0f);
        int pad = Math.round(22 * u);
        int pillH = Math.round(40 * u);

        int activeClients = Math.max(1, MoonweelSocialBridge.getActiveCount());
        String liveTxt = "moonweel.net · " + activeClients + " Aktif";
        int lw = Math.round(font.method_1727(liveTxt) * sc) + Math.round(48 * u);
        MoonweelPvpRuntime.fillRounded(ctx, pad, pad, lw, pillH, R12, scaleAlpha(0xBA0C1220, fade));
        MoonweelPvpRuntime.drawRoundedBorder(ctx, pad, pad, lw, pillH, R12, scaleAlpha(0x55FFFFFF, fade));
        int dotS = Math.max(8, Math.round(10 * u));
        int dotCol = ((nowMs / 650L) & 1L) == 0L ? 0xFF34D399 : 0xFF10B981;
        MoonweelPvpRuntime.fillRounded(ctx, pad + Math.round(14 * u), pad + (pillH - dotS) / 2, dotS, dotS, R8, scaleAlpha(dotCol, fade));
        drawScaledText(ctx, font, liveTxt, pad + Math.round(33 * u), pad + Math.round((pillH - 7.5f * sc) * 0.5f), sc, scaleAlpha(0xFFF8FAFC, fade));

        MoonweelNativeOverlay.UiMediaView mv = MoonweelNativeOverlay.getUiMediaView(mc);
        if (mv.hasTrack && mv.playing && !mv.title.isEmpty()) {
            String songTxt = "♪ " + font.method_27523(mv.title, 115);
            int spW = Math.round(font.method_1727(songTxt) * sc) + Math.round(30 * u);
            int sx = pad + lw + Math.round(12 * u);
            if (sx + spW < fbW - Math.round(320 * u)) {
                MoonweelPvpRuntime.fillRounded(ctx, sx, pad, spW, pillH, R12, scaleAlpha(0xBA0A1914, fade));
                MoonweelPvpRuntime.drawRoundedBorder(ctx, sx, pad, spW, pillH, R12, scaleAlpha(0x7034D399, fade));
                drawScaledText(ctx, font, songTxt, sx + Math.round(15 * u), pad + Math.round((pillH - 7.5f * sc) * 0.5f), sc, scaleAlpha(0xFFA7F3D0, fade));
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
        MoonweelPvpRuntime.fillRounded(ctx, ux, pad, uw, pillH, R12, scaleAlpha(0xBA0C1220, fade));
        MoonweelPvpRuntime.drawRoundedBorder(ctx, ux, pad, uw, pillH, R12, scaleAlpha(0x55FFFFFF, fade));
        int avS = Math.max(12, Math.round(16 * u));
        MoonweelPvpRuntime.fillRounded(ctx, ux + Math.round(13 * u), pad + (pillH - avS) / 2, avS, avS, R8, scaleAlpha(0xFF38BDF8, fade));
        drawScaledText(ctx, font, user, ux + Math.round(36 * u), pad + Math.round((pillH - 7.5f * sc) * 0.5f), sc, scaleAlpha(0xFFFFFFFF, fade));
    }

    private void drawSmoothPill(
            class_332 ctx, class_327 font, int idx, int x, int y, int w, int h,
            String label, float txtSc, boolean sapphireAccent, boolean dangerAccent, int mx, int my, float rate, float alpha) {
        if (alpha <= 0.02f) return;
        boolean hov = alpha > 0.5f && hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        // Soft floating drop shadow
        MoonweelPvpRuntime.fillRounded(ctx, x, y + 4, w, h, R16, scaleAlpha(0x54040812, alpha));

        // Smooth outer luminous hover aura
        if (t > 0.03f) {
            int haloRgb = dangerAccent ? 0xF43F5E : 0x38BDF8;
            int haloA = Math.round(t * alpha * 62f);
            MoonweelPvpRuntime.fillRounded(ctx, x - 3, y - 3, w + 6, h + 6, R16, (haloA << 24) | haloRgb);
        }

        int idleBg = dangerAccent ? 0xDC1B121D : (sapphireAccent ? 0xE20E1D33 : 0xDC111724);
        int hovBg = dangerAccent ? 0xF2BE123C : (sapphireAccent ? 0xF2103057 : 0xEE182840);
        int idleBorder = dangerAccent ? 0xAAFB7185 : (sapphireAccent ? 0xD838BDF8 : 0x48FFFFFF);
        int hovBorder = dangerAccent ? 0xFFFDA4AF : 0xFF7DD3FC;

        int bg = scaleAlpha(MoonweelPvpRuntime.lerpColor(idleBg, hovBg, t), alpha);
        int border = scaleAlpha(MoonweelPvpRuntime.lerpColor(idleBorder, hovBorder, t), alpha);
        int textCol = scaleAlpha(
                dangerAccent
                        ? (t > 0.25f ? 0xFFFFFFFF : 0xFFFECDD3)
                        : (sapphireAccent ? (t > 0.25f ? 0xFFFFFFFF : 0xFFE0F2FE) : 0xFFFFFFFF),
                alpha
        );

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R16, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R16, border);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x + 1, y + 1, w - 2, h - 2, R14, scaleAlpha((border & 0x00FFFFFF) | 0x44000000, alpha));

        drawScaledCentered(ctx, font, label, x + w / 2, y + h / 2, txtSc, textCol);
    }

    private void drawSmoothGlobePill(class_332 ctx, int idx, int x, int y, int w, int h, float u, int mx, int my, float rate, float alpha) {
        if (alpha <= 0.02f) return;
        boolean hov = alpha > 0.5f && hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        MoonweelPvpRuntime.fillRounded(ctx, x, y + 4, w, h, R16, scaleAlpha(0x54040812, alpha));
        int bg = scaleAlpha(MoonweelPvpRuntime.lerpColor(0xDC111724, 0xEE182840, t), alpha);
        int border = scaleAlpha(MoonweelPvpRuntime.lerpColor(0x48FFFFFF, 0xFF7DD3FC, t), alpha);
        int col = scaleAlpha(MoonweelPvpRuntime.lerpColor(0xFFE2E8F0, 0xFF7DD3FC, t), alpha);

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R16, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R16, border);

        int s = Math.max(16, Math.round(20 * u));
        int ix = x + (w - s) / 2;
        int iy = y + (h - s) / 2;
        int th = Math.max(2, Math.round(2 * u));
        MoonweelPvpRuntime.drawRoundedBorder(ctx, ix, iy, s, s, R8, col);
        ctx.method_25294(ix + th, iy + s / 2 - th / 2, ix + s - th, iy + s / 2 + (th + 1) / 2, col);
        ctx.method_25294(ix + s / 2 - th / 2, iy + th, ix + s / 2 + (th + 1) / 2, iy + s - th, col);
    }

    private static void drawScaledText(class_332 ctx, class_327 font, String txt, int x, int y, float sc, int argb) {
        if (((argb >>> 24) & 0xFF) <= 4) return;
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
        int pillH = Math.round(50 * u);
        int gap = Math.round(12 * u);
        int smGap = Math.round(10 * u);
        int logoW = Math.round(610 * u);
        int logoH = Math.max(Math.round(98 * u), Math.round(logoW / Math.max(2.0f, MoonweelClientBridge.getTitleLogoAspect())));
        int gapLogo = Math.round(40 * u);
        int stackH = pillH * 4 + gap * 3;
        int totalH = logoH + gapLogo + stackH;

        int cx = fbW / 2;
        int topY = (fbH - totalH) / 2 - Math.round(14 * u);
        int leftX = cx - menuW / 2;
        int y0 = topY + logoH + gapLogo;

        // Row 1: Tek Oyunculu
        if (hit(mx, my, leftX, y0, menuW, pillH)) {
            mc.method_1507(new class_526(this));
            return true;
        }
        // Row 2: Çok Oyunculu
        int y1 = y0 + pillH + gap;
        if (hit(mx, my, leftX, y1, menuW, pillH)) {
            mc.method_1507(new class_500(this));
            return true;
        }
        // Row 3: Ayarlar | F9 | Mod
        int y2 = y1 + pillH + gap;
        int f9W = Math.round(92 * u);
        int modW = Math.round(92 * u);
        int optW = menuW - f9W - modW - smGap * 2;
        if (hit(mx, my, leftX, y2, optW, pillH)) {
            mc.method_1507(new class_429(this, mc.field_1690));
            return true;
        }
        if (hit(mx, my, leftX + optW + smGap, y2, f9W, pillH)) {
            mc.method_1507(new MoonweelClientScreen(this));
            return true;
        }
        if (hit(mx, my, leftX + optW + smGap + f9W + smGap, y2, modW, pillH)) {
            openModsScreen(mc);
            return true;
        }
        // Row 4: Oyundan Çık | Dil
        int y3 = y2 + pillH + gap;
        int langW = Math.round(58 * u);
        int quitW = menuW - langW - smGap;
        if (hit(mx, my, leftX, y3, quitW, pillH)) {
            mc.method_1592();
            return true;
        }
        if (hit(mx, my, leftX + quitW + smGap, y3, langW, pillH)) {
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
