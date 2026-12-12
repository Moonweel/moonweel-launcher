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
 * Moonweel Client v3.0 — True High-DPI (1:1 Physical Framebuffer) Cinematic Main Menu & Subscreen Backdrop:
 *  - HDR-mastered 2560x1440 QHD shader Minecraft cherry meadow & crystal pond with GPU FilterMode.LINEAR
 *  - Real splash-synchronized AAA opening intro (triggers the exact millisecond Mojang's SplashOverlay ends!)
 *  - Unmistakable autonomous cinematic camera drift (zero mouse parallax), visible volumetric golden sunbeams,
 *    synchronized lantern blooms, live pond water shimmer sparkles, 48 vivid 3-layer tumbling sakura petals,
 *    32 bright golden bokeh fireflies, and periodic specular shine sweep across the 3D MOONWEEL logo
 *  - Shared live animated backdrop + frosted sapphire glass framing for MultiplayerScreen & SelectWorldScreen
 */
public final class MoonweelTitleScreen extends class_437 {
    private static final int[] R8 = MoonweelPvpRuntime.buildInsets(8);
    private static final int[] R12 = MoonweelPvpRuntime.buildInsets(12);
    private static final int[] R14 = MoonweelPvpRuntime.buildInsets(14);
    private static final int[] R16 = MoonweelPvpRuntime.buildInsets(16);

    // Global continuous animation clock shared cleanly across TitleScreen & Multiplayer/Singleplayer subscreens
    private static final long GLOBAL_START_NS = System.nanoTime();

    // 48 vivid multi-depth sakura petals (zero runtime allocation)
    private static final int PETAL_COUNT = 48;
    private static final float[] PT_X = new float[PETAL_COUNT];
    private static final float[] PT_Y = new float[PETAL_COUNT];
    private static final float[] PT_VX = new float[PETAL_COUNT];
    private static final float[] PT_VY = new float[PETAL_COUNT];
    private static final float[] PT_PHASE = new float[PETAL_COUNT];
    private static final float[] PT_SPIN = new float[PETAL_COUNT];
    private static final float[] PT_SIZE = new float[PETAL_COUNT];
    private static final float[] PT_ALPHA = new float[PETAL_COUNT];
    private static final int[] PT_RGB = new int[PETAL_COUNT];

    // 32 bright golden bokeh fireflies & floating light motes
    private static final int ORB_COUNT = 32;
    private static final float[] OB_X = new float[ORB_COUNT];
    private static final float[] OB_Y = new float[ORB_COUNT];
    private static final float[] OB_VX = new float[ORB_COUNT];
    private static final float[] OB_VY = new float[ORB_COUNT];
    private static final float[] OB_PHASE = new float[ORB_COUNT];
    private static final float[] OB_SIZE = new float[ORB_COUNT];
    private static final int[] OB_RGB = new int[ORB_COUNT];

    // 14 crystal pond water shimmer glints (locked to lower-right water surface)
    private static final int WATER_GLINT_COUNT = 14;
    private static final float[] WG_X = {
            0.52f, 0.56f, 0.61f, 0.65f, 0.70f, 0.74f, 0.78f,
            0.54f, 0.59f, 0.64f, 0.68f, 0.73f, 0.77f, 0.82f
    };
    private static final float[] WG_Y = {
            0.69f, 0.73f, 0.71f, 0.76f, 0.72f, 0.78f, 0.75f,
            0.81f, 0.84f, 0.80f, 0.87f, 0.83f, 0.89f, 0.85f
    };
    private static final float[] WG_PHASE = {
            0.2f, 1.4f, 2.7f, 3.8f, 5.0f, 0.9f, 2.1f,
            3.3f, 4.6f, 5.7f, 1.1f, 2.4f, 4.0f, 5.3f
    };

    static {
        long st = 2026121220L;
        int[] petalCols = new int[] { 0xFF9ECB, 0xFFB3D9, 0xFF85C0, 0xFFC2E2 };
        for (int i = 0; i < PETAL_COUNT; i++) {
            st = st * 6364136223846793005L + 1442695040888963407L;
            PT_X[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            PT_Y[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            float r = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            PT_PHASE[i] = r * 6.283185f;
            PT_RGB[i] = petalCols[i % petalCols.length];

            // 3 depth layers: 0..15 far, 16..35 mid, 36..47 foreground
            if (i < 16) {
                PT_SIZE[i] = 16.0f + r * 7.0f;
                PT_ALPHA[i] = 0.62f + r * 0.20f;
                PT_VX[i] = 0.022f + r * 0.014f;
                PT_VY[i] = 0.028f + r * 0.018f;
                PT_SPIN[i] = (i % 2 == 0 ? 1f : -1f) * (1.0f + r * 0.9f);
            } else if (i < 36) {
                PT_SIZE[i] = 24.0f + r * 10.0f;
                PT_ALPHA[i] = 0.84f + r * 0.14f;
                PT_VX[i] = 0.036f + r * 0.022f;
                PT_VY[i] = 0.044f + r * 0.026f;
                PT_SPIN[i] = (i % 2 == 0 ? 1f : -1f) * (1.5f + r * 1.3f);
            } else {
                PT_SIZE[i] = 36.0f + r * 14.0f;
                PT_ALPHA[i] = 0.72f + r * 0.20f;
                PT_VX[i] = 0.052f + r * 0.028f;
                PT_VY[i] = 0.062f + r * 0.030f;
                PT_SPIN[i] = (i % 2 == 0 ? 1f : -1f) * (2.0f + r * 1.5f);
            }
        }

        int[] orbCols = new int[] { 0xFDE047, 0xFBBF24, 0xFEF08A, 0xFDE68A, 0x7DD3FC };
        for (int i = 0; i < ORB_COUNT; i++) {
            st = st * 6364136223846793005L + 1442695040888963407L;
            OB_X[i] = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            st = st * 6364136223846793005L + 1442695040888963407L;
            OB_Y[i] = 0.22f + 0.78f * (((st >>> 40) & 0xFFFFFF) / (float) 0x1000000);
            st = st * 6364136223846793005L + 1442695040888963407L;
            float r = ((st >>> 40) & 0xFFFFFF) / (float) 0x1000000;
            OB_PHASE[i] = r * 6.283185f;
            OB_VX[i] = (i % 2 == 0 ? 1f : -1f) * (0.006f + r * 0.008f);
            OB_VY[i] = -(0.015f + r * 0.018f);
            OB_SIZE[i] = 22.0f + r * 30.0f;
            OB_RGB[i] = orbCols[i % orbCols.length];
        }
    }

    // Button hover lerps: 0=Singleplayer, 1=Multiplayer, 2=Options, 3=F9, 4=Mods, 5=Quit, 6=Lang
    private final float[] hoverLerp = new float[7];
    private long introStartNs = 0L; // Starts ONLY once Mojang SplashOverlay finishes (mc.method_18506() == null)!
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

    private static int getFbW(class_310 mc, int fallbackW) {
        try {
            class_1041 w = mc.method_22683();
            if (w != null && w.method_4489() > 0) return w.method_4489();
        } catch (Throwable ignored) {}
        return Math.max(1, fallbackW);
    }

    private static int getFbH(class_310 mc, int fallbackH) {
        try {
            class_1041 w = mc.method_22683();
            if (w != null && w.method_4506() > 0) return w.method_4506();
        } catch (Throwable ignored) {}
        return Math.max(1, fallbackH);
    }

    private static float uiUnit(int fbW, int fbH) {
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

    private static float easeOutBack(float t) {
        float x = clamp01(t) - 1.0f;
        float c1 = 1.35f;
        float c3 = c1 + 1.0f;
        return 1.0f + c3 * x * x * x + c1 * x * x;
    }

    private static int scaleAlpha(int argb, float factor) {
        int a = Math.round(((argb >>> 24) & 0xFF) * clamp01(factor));
        return (a << 24) | (argb & 0x00FFFFFF);
    }

    private static void drawTexTinted(class_332 ctx, class_2960 tex, int x, int y, int w, int h, int argb) {
        if (((argb >>> 24) & 0xFF) <= 1 || w <= 0 || h <= 0) return;
        ctx.method_25291(class_10799.field_56883, tex, x, y, 0f, 0f, w, h, w, h, argb);
    }

    /**
     * Shared living HDR shader world renderer used by BOTH TitleScreen AND Multiplayer/Singleplayer screens!
     */
    private static void renderLivingShaderWorld(
            class_332 ctx, class_310 mc, int fbW, int fbH, float u, float worldSec, float introSec, boolean isSubscreen) {
        Matrix3x2fStack mats = ctx.method_51448();
        ctx.method_25294(0, 0, fbW, fbH, 0xFF08101C);

        class_2960 bgTex = MoonweelClientBridge.getOrLoadTitleBackdrop(mc);
        class_2960 glowTex = MoonweelClientBridge.getOrLoadFxGlow(mc);
        class_2960 petalTex = MoonweelClientBridge.getOrLoadFxPetal(mc);
        class_2960 sunrayTex = MoonweelClientBridge.getOrLoadFxSunray(mc);

        // 1) Autonomous Cinematic Camera Drift (ZERO mouse parallax — clearly alive smooth drone glide!)
        float introCam = isSubscreen ? 1.0f : easeOutQuart(introSec / 1.75f);
        float baseZoom = isSubscreen ? 1.085f : (1.20f - 0.115f * introCam); // 1.20x -> 1.085x dramatic intro pullback
        float breatheZoom = (float) Math.sin(worldSec * 0.42) * 0.028f * introCam;
        float camZoom = baseZoom + breatheZoom;
        float camDriftX = (float) Math.sin(worldSec * 0.34) * 52.0f * u * introCam;
        float camDriftY = ((1.0f - introCam) * -28.0f + (float) Math.cos(worldSec * 0.27) * 20.0f * introCam) * u;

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

        // Synchronized real-world shader blooms locked directly to the sun, lanterns & crystal pond!
        if (glowTex != null) {
            float lightFade = isSubscreen ? 0.72f : easeOutCubic(introSec / 0.75f);
            // Warm upper-left golden sun aura
            float sunPulse = (0.42f + 0.14f * (float) Math.sin(worldSec * 1.15)) * lightFade;
            int sunR = Math.round(380 * u);
            int sunX = Math.round((0.255f - 0.5f) * drawW);
            int sunY = Math.round((0.235f - 0.5f) * drawH);
            drawTexTinted(ctx, glowTex, sunX - sunR, sunY - sunR, sunR * 2, sunR * 2, (Math.round(clamp01(sunPulse) * 255) << 24) | 0xFEF08A);

            // Vivid warm breathing amber halos on all 3 hanging wooden lanterns
            float l1 = (0.52f + 0.18f * (float) Math.sin(worldSec * 2.6 + 0.4)) * lightFade;
            float l2 = (0.50f + 0.18f * (float) Math.sin(worldSec * 2.9 + 2.1)) * lightFade;
            float l3 = (0.55f + 0.18f * (float) Math.sin(worldSec * 2.4 + 4.0)) * lightFade;
            drawLanternBloom(ctx, glowTex, drawW, drawH, 0.095f, 0.455f, Math.round(108 * u), l1);
            drawLanternBloom(ctx, glowTex, drawW, drawH, 0.168f, 0.460f, Math.round(108 * u), l2);
            drawLanternBloom(ctx, glowTex, drawW, drawH, 0.830f, 0.405f, Math.round(118 * u), l3);

            // Live shimmering water glints sparkling across the crystal pond!
            for (int i = 0; i < WATER_GLINT_COUNT; i++) {
                float spark = (float) Math.sin(worldSec * (2.6f + (i % 4) * 0.55f) + WG_PHASE[i]);
                if (spark <= 0.15f) continue;
                float sIntensity = (spark - 0.15f) / 0.85f;
                int a = Math.round(sIntensity * sIntensity * lightFade * 210.0f);
                if (a <= 4) continue;
                int gx = Math.round((WG_X[i] - 0.5f) * drawW);
                int gy = Math.round((WG_Y[i] - 0.5f) * drawH);
                int gw = Math.max(10, Math.round((24.0f + sIntensity * 22.0f) * u));
                int gh = Math.max(5, Math.round((9.0f + sIntensity * 7.0f) * u));
                int col = (i % 3 == 0) ? 0xFEF08A : 0xE0F2FE;
                drawTexTinted(ctx, glowTex, gx - gw / 2, gy - gh / 2, gw, gh, (a << 24) | col);
            }
        }
        mats.popMatrix();

        // 2) Visible Volumetric Golden Godrays drifting smoothly from top-left sun
        if (sunrayTex != null) {
            float rayReveal = isSubscreen ? 0.55f : easeOutCubic((introSec - 0.08f) / 0.95f);
            float[] rayX = { 0.13f, 0.24f, 0.35f, 0.46f };
            float[] rayW = { 290f, 380f, 320f, 250f };
            float[] rayH = { 1050f, 1180f, 1020f, 880f };
            float[] rayAng = { -0.45f, -0.37f, -0.30f, -0.23f };
            float[] raySpd = { 0.72f, 0.56f, 0.84f, 0.63f };
            for (int i = 0; i < 4; i++) {
                float pulse = 0.19f + 0.15f * (0.5f + 0.5f * (float) Math.sin(worldSec * raySpd[i] + i * 1.7f));
                int alpha = Math.round(pulse * rayReveal * 255.0f);
                if (alpha <= 3) continue;
                float swayAng = rayAng[i] + (float) Math.sin(worldSec * 0.42 + i * 1.4) * 0.07f;
                int rw = Math.round(rayW[i] * u);
                int rh = Math.round(rayH[i] * u);
                mats.pushMatrix();
                mats.translate(rayX[i] * fbW, -Math.round(50 * u));
                mats.rotate(swayAng);
                drawTexTinted(ctx, sunrayTex, -rw / 2, 0, rw, rh, (alpha << 24) | 0xFEF3C7);
                mats.popMatrix();
            }
        }

        // 3) Bright Golden Fireflies & Floating Bokeh Motes
        float fxReveal = isSubscreen ? 0.75f : easeOutCubic((introSec - 0.05f) / 0.75f);
        if (glowTex != null && fxReveal > 0.01f) {
            int orbs = isSubscreen ? 16 : ORB_COUNT;
            for (int i = 0; i < orbs; i++) {
                float yNorm = 0.18f + (((OB_Y[i] - 0.18f + worldSec * OB_VY[i]) % 0.86f + 0.86f) % 0.86f);
                float xNorm = ((OB_X[i] + worldSec * OB_VX[i]) % 1.06f + 1.06f) % 1.06f - 0.03f;
                float sway = (float) Math.sin(worldSec * (1.25f + (i % 4) * 0.28f) + OB_PHASE[i]) * 28.0f * u;
                float ox = xNorm * fbW + sway;
                float oy = yNorm * fbH;
                float pulse = 0.35f + 0.65f * (0.5f + 0.5f * (float) Math.sin(worldSec * (2.3f + (i % 5) * 0.45f) + OB_PHASE[i]));
                int a = Math.round(pulse * fxReveal * 235.0f);
                if (a <= 4) continue;
                int sz = Math.max(12, Math.round(OB_SIZE[i] * u));
                mats.pushMatrix();
                mats.translate(ox, oy);
                drawTexTinted(ctx, glowTex, -sz / 2, -sz / 2, sz, sz, (a << 24) | OB_RGB[i]);
                mats.popMatrix();
            }
        }

        // 4) 48 Vivid 3-Layer Fluttering Cherry Blossom Petals
        if (petalTex != null && fxReveal > 0.01f) {
            int petals = isSubscreen ? 22 : PETAL_COUNT;
            for (int i = 0; i < petals; i++) {
                float xNorm = ((PT_X[i] + worldSec * PT_VX[i]) % 1.14f + 1.14f) % 1.14f - 0.07f;
                float yNorm = ((PT_Y[i] + worldSec * PT_VY[i]) % 1.14f + 1.14f) % 1.14f - 0.07f;
                float sway = (float) Math.sin(worldSec * (1.45f + (i & 3) * 0.32f) + PT_PHASE[i]) * 42.0f * u;
                float px = xNorm * fbW + sway;
                float py = yNorm * fbH;
                int sz = Math.max(12, Math.round(PT_SIZE[i] * u));
                float spin = PT_PHASE[i] + worldSec * PT_SPIN[i];
                float flutterX = 0.34f + 0.66f * Math.abs((float) Math.cos(worldSec * (2.4f + (i % 4) * 0.4f) + PT_PHASE[i]));
                int a = Math.round(PT_ALPHA[i] * fxReveal * 250.0f);
                if (a <= 5) continue;
                mats.pushMatrix();
                mats.translate(px, py);
                mats.rotate(spin);
                mats.scale(flutterX, 1.0f);
                drawTexTinted(ctx, petalTex, -sz / 2, -sz / 2, sz, sz, (a << 24) | PT_RGB[i]);
                mats.popMatrix();
            }
        }
    }

    /**
     * Called by ScreenThemeMixin on MultiplayerScreen (class_500) & SelectWorldScreen (class_526)
     * to replace the dark vanilla swamp panorama with Moonweel's animated HDR shader glass theme!
     */
    /** Safe entry used by ScreenThemeMixin. Returns false if nothing was drawn (caller keeps vanilla). */
    public static boolean renderSubscreenBackdrop(class_332 ctx, int screenW, int screenH, boolean isMultiplayer) {
        if (disabled) return false;
        Matrix3x2fStack stack = null;
        int depth0 = -1;
        try {
            stack = ctx.method_51448();
            depth0 = MoonweelSafeRender.depth(stack);
            renderSubscreenBackdropImpl(ctx, screenW, screenH, isMultiplayer);
            return true;
        } catch (Throwable t) {
            MoonweelSafeRender.unwindTo(stack, depth0);
            disableAfterFailure(t);
            return false;
        }
    }

    private static void renderSubscreenBackdropImpl(class_332 ctx, int screenW, int screenH, boolean isMultiplayer) {
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1772 == null) return;
        class_327 font = mc.field_1772;

        int sw = Math.max(1, screenW);
        int sh = Math.max(1, screenH);
        int fbW = getFbW(mc, sw);
        int fbH = getFbH(mc, sh);
        float u = uiUnit(fbW, fbH);
        float worldSec = (System.nanoTime() - GLOBAL_START_NS) / 1_000_000_000.0f;
        long nowMs = System.currentTimeMillis();

        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        mats.scale((float) sw / (float) fbW, (float) sh / (float) fbH);

        // 1) Animated HDR shader cherry meadow + drifting petals + fireflies + godrays
        renderLivingShaderWorld(ctx, mc, fbW, fbH, u, worldSec, 10.0f, true);

        // 2) Sleek obsidian-sapphire frosted glass atmosphere wash so server/world rows are ultra-readable
        ctx.method_25296(0, 0, fbW, fbH, 0x8E070D19, 0xA8050A14);

        // Vanilla Multiplayer/Singleplayer layout bands in physical pixels
        float scaleY = (float) fbH / (float) sh;
        int headerH = Math.round(32.0f * scaleY);
        int footerH = Math.round(64.0f * scaleY);
        int listTop = headerH;
        int listBot = Math.max(listTop + 60, fbH - footerH);

        // 3) Top Frosted Glass Header Bar + Luminous Sapphire Accent Hairline
        ctx.method_25296(0, 0, fbW, headerH, 0xD80A1222, 0xC80D172B);
        ctx.method_25294(0, headerH - 2, fbW, headerH, 0x9938BDF8);
        ctx.method_25294(0, headerH, fbW, headerH + 2, 0x3038BDF8);

        // Left Moonweel Brand Pill & Right Live Active Count Pill in Header
        float sc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.0f);
        int pillH = Math.min(headerH - Math.round(14 * u), Math.round(38 * u));
        int pillY = (headerH - pillH) / 2;
        int pad = Math.round(20 * u);

        String brandTxt = isMultiplayer ? "MOONWEEL · ÇOK OYUNCULU" : "MOONWEEL · TEK OYUNCULU";
        int bw = Math.round(font.method_1727(brandTxt) * sc) + Math.round(34 * u);
        if (bw < fbW / 3 && pillH >= 18) {
            MoonweelPvpRuntime.fillRounded(ctx, pad, pillY, bw, pillH, R12, 0xCC0D1B30);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, pad, pillY, bw, pillH, R12, 0x8838BDF8);
            drawScaledText(ctx, font, brandTxt, pad + Math.round(17 * u), pillY + Math.round((pillH - 7.5f * sc) * 0.5f), sc, 0xFF7DD3FC);
        }

        if (isMultiplayer && pillH >= 18) {
            int activeClients = Math.max(1, MoonweelSocialBridge.getActiveCount());
            String liveTxt = "moonweel.net · " + activeClients + " Aktif";
            int lw = Math.round(font.method_1727(liveTxt) * sc) + Math.round(44 * u);
            int lx = fbW - lw - pad;
            if (lx > fbW * 2 / 3) {
                MoonweelPvpRuntime.fillRounded(ctx, lx, pillY, lw, pillH, R12, 0xCC0C1526);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, lx, pillY, lw, pillH, R12, 0x6634D399);
                int dotS = Math.max(7, Math.round(9 * u));
                int dotCol = ((nowMs / 650L) & 1L) == 0L ? 0xFF34D399 : 0xFF10B981;
                MoonweelPvpRuntime.fillRounded(ctx, lx + Math.round(13 * u), pillY + (pillH - dotS) / 2, dotS, dotS, R8, dotCol);
                drawScaledText(ctx, font, liveTxt, lx + Math.round(30 * u), pillY + Math.round((pillH - 7.5f * sc) * 0.5f), sc, 0xFFF8FAFC);
            }
        }

        // 4) Center Glass Server-List Frame Container
        int cardW = Math.min(fbW - Math.round(64 * u), Math.round(1060 * u));
        int cardX = (fbW - cardW) / 2;
        int cardY = listTop + Math.round(10 * u);
        int cardH = Math.max(40, (listBot - listTop) - Math.round(20 * u));
        MoonweelPvpRuntime.fillRounded(ctx, cardX, cardY, cardW, cardH, R16, 0x7A09111F);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, cardX, cardY, cardW, cardH, R16, 0x5038BDF8);

        // 5) Bottom Frosted Glass Control Dock + Sapphire Top Highlight
        ctx.method_25296(0, listBot, fbW, fbH, 0xCC0B1324, 0xE6070D19);
        ctx.method_25294(0, listBot, fbW, listBot + 2, 0x8838BDF8);

        mats.popMatrix();
    }

    /**
     * Set permanently (for this session) after the first render failure. When true the
     * custom menu steps aside and vanilla screens are used, so the client always stays bootable.
     */
    public static volatile boolean disabled = false;

    private static void disableAfterFailure(Throwable t) {
        if (disabled) return;
        disabled = true;
        try {
            System.err.println("[Moonweel] Custom menu disabled after render error, falling back to vanilla: " + t);
        } catch (Throwable ignored) {}
    }

    @Override
    public void method_25394(class_332 ctx, int rawMouseX, int rawMouseY, float delta) {
        class_310 mc = class_310.method_1551();
        if (disabled) {
            if (mc != null) {
                try { mc.execute(() -> mc.method_1507(new net.minecraft.class_442())); } catch (Throwable ignored) {}
            }
            return;
        }
        Matrix3x2fStack stack = null;
        int depth0 = -1;
        try {
            stack = ctx.method_51448();
            depth0 = MoonweelSafeRender.depth(stack);
            renderImpl(ctx, rawMouseX, rawMouseY, delta);
        } catch (Throwable t) {
            MoonweelSafeRender.unwindTo(stack, depth0);
            disableAfterFailure(t);
            if (mc != null) {
                try { mc.execute(() -> mc.method_1507(new net.minecraft.class_442())); } catch (Throwable ignored) {}
            }
        }
    }

    private void renderImpl(class_332 ctx, int rawMouseX, int rawMouseY, float delta) {
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1772 == null) return;
        class_327 font = mc.field_1772;

        int sw = Math.max(1, this.field_22789);
        int sh = Math.max(1, this.field_22790);
        int fbW = getFbW(mc, sw);
        int fbH = getFbH(mc, sh);
        float toPhysX = (float) fbW / (float) sw;
        float toPhysY = (float) fbH / (float) sh;
        int mx = Math.round(rawMouseX * toPhysX);
        int my = Math.round(rawMouseY * toPhysY);
        float u = uiUnit(fbW, fbH);

        long nowMs = System.currentTimeMillis();
        long nowNs = System.nanoTime();
        float dt = lastFrameNs == 0L ? 0.016f : Math.min(0.08f, (nowNs - lastFrameNs) / 1_000_000_000.0f);
        lastFrameNs = nowNs;

        // CRITICAL: Only start the cinematic intro timer once Mojang's red SplashOverlay is GONE!
        boolean splashActive = false;
        try {
            splashActive = (mc.method_18506() != null);
        } catch (Throwable ignored) {}
        if (!splashActive && introStartNs == 0L) {
            introStartNs = nowNs;
        }
        float introSec = introStartNs == 0L ? 0.0f : Math.max(0f, (nowNs - introStartNs) / 1_000_000_000.0f);
        float worldSec = (nowNs - GLOBAL_START_NS) / 1_000_000_000.0f;

        // Enter TRUE 1:1 PHYSICAL PIXEL SPACE (1920x1080 / 2560x1440)
        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        mats.scale((float) sw / (float) fbW, (float) sh / (float) fbH);

        // 1) Living HDR Shader Cherry Meadow + Sunbeams + Lantern Glows + Pond Shimmer + Petals + Fireflies
        renderLivingShaderWorld(ctx, mc, fbW, fbH, u, worldSec, introSec, false);

        // Soft bottom edge scrim only for crisp Mojang footer readability
        ctx.method_25296(0, fbH - Math.round(78 * u), fbW, fbH, 0x00050912, 0x6E050912);

        // 2) Centered 3D MOONWEEL Logo + Clean 4-Row Floating Glass Pill Stack
        int menuW = Math.round(540 * u);
        int pillH = Math.round(50 * u);
        int gap = Math.round(12 * u);
        int smGap = Math.round(10 * u);
        int logoW = Math.round(610 * u);
        class_2960 logoTex = MoonweelClientBridge.getOrLoadTitleLogo(mc);
        class_2960 glowTex = MoonweelClientBridge.getOrLoadFxGlow(mc);
        int logoH = Math.max(Math.round(98 * u), Math.round(logoW / Math.max(2.0f, MoonweelClientBridge.getTitleLogoAspect())));
        int gapLogo = Math.round(40 * u);
        int stackH = pillH * 4 + gap * 3;
        int totalH = logoH + gapLogo + stackH;

        int cx = fbW / 2;
        int topY = (fbH - totalH) / 2 - Math.round(14 * u);
        int leftX = cx - menuW / 2;

        // Dramatic Logo Intro (0.16s -> 0.96s): spring overshoot scale-in + radiant sunburst aura + periodic sheen!
        float logoT = clamp01((introSec - 0.16f) / 0.80f);
        float logoAlphaEase = easeOutCubic(logoT);
        float logoScale = 0.76f + 0.24f * easeOutBack(logoT);
        float logoDrop = (1.0f - easeOutCubic(logoT)) * 32.0f * u;
        float floatY = (float) Math.sin(worldSec * 2.1) * 4.5f * u * logoAlphaEase;
        float logoCy = topY + logoH * 0.5f + logoDrop + floatY;

        if (glowTex != null && logoT > 0.01f) {
            float burst = (float) Math.sin(clamp01((introSec - 0.18f) / 0.95f) * Math.PI);
            float ambient = (0.20f + 0.07f * (float) Math.sin(worldSec * 1.8)) * logoAlphaEase;
            int haloA = Math.min(255, Math.round((ambient + burst * 0.48f) * 255.0f));
            int hw = Math.round(logoW * (1.05f + burst * 0.35f));
            int hh = Math.round(logoH * (2.05f + burst * 0.45f));
            drawTexTinted(ctx, glowTex, cx - hw / 2, Math.round(logoCy) - hh / 2, hw, hh, (haloA << 24) | 0x7DD3FC);
        }

        if (logoTex != null && logoT > 0.01f) {
            int logoAlpha = Math.round(logoAlphaEase * 255.0f);
            mats.pushMatrix();
            mats.translate(cx, logoCy);
            mats.scale(logoScale, logoScale);
            drawTexTinted(ctx, logoTex, -logoW / 2, -logoH / 2, logoW, logoH, (logoAlpha << 24) | 0xFFFFFF);

            // Periodic glossy light-sheen glint gliding across the 3D MOONWEEL logo every 4.2s!
            if (glowTex != null && introSec > 0.85f) {
                float cycle = (worldSec % 4.2f) / 0.85f;
                if (cycle < 1.0f) {
                    float sx = (-0.52f + cycle * 1.04f) * logoW;
                    float sheenA = (float) Math.sin(cycle * Math.PI) * 0.52f * logoAlphaEase;
                    int sw2 = Math.round(130 * u);
                    int sh2 = Math.round(logoH * 0.88f);
                    drawTexTinted(ctx, glowTex, Math.round(sx) - sw2 / 2, -sh2 / 2, sw2, sh2, (Math.round(sheenA * 255) << 24) | 0xE0F2FE);
                }
            }
            mats.popMatrix();
        } else if (logoT > 0.01f) {
            drawScaledCentered(ctx, font, "MOONWEEL", cx, Math.round(logoCy), 5.0f * u, scaleAlpha(0xFF38BDF8, logoAlphaEase));
        }

        int y0 = topY + logoH + gapLogo;
        float hRate = 1.0f - (float) Math.exp(-dt * 17.0f);
        float txtSc = fbH >= 1400 ? 3.0f : (fbH >= 820 ? 2.0f : 1.5f);

        // Staggered silky intro cascade per row (80ms stagger, 26px slide-up + alpha)
        float r0 = easeOutCubic((introSec - 0.36f) / 0.44f);
        float r1 = easeOutCubic((introSec - 0.44f) / 0.44f);
        float r2 = easeOutCubic((introSec - 0.52f) / 0.44f);
        float r3 = easeOutCubic((introSec - 0.60f) / 0.44f);

        // Row 1: Tek Oyunculu
        int dy0 = Math.round((1.0f - r0) * 26.0f * u);
        drawSmoothPill(ctx, font, 0, leftX, y0 + dy0, menuW, pillH, "Tek Oyunculu", txtSc, false, false, mx, my, hRate, r0);

        // Row 2: Çok Oyunculu
        int y1 = y0 + pillH + gap;
        int dy1 = Math.round((1.0f - r1) * 26.0f * u);
        drawSmoothPill(ctx, font, 1, leftX, y1 + dy1, menuW, pillH, "Çok Oyunculu", txtSc, true, false, mx, my, hRate, r1);

        // Row 3: [Ayarlar] [F9] [Mod]
        int y2 = y1 + pillH + gap;
        int dy2 = Math.round((1.0f - r2) * 26.0f * u);
        int f9W = Math.round(92 * u);
        int modW = Math.round(92 * u);
        int optW = menuW - f9W - modW - smGap * 2;
        drawSmoothPill(ctx, font, 2, leftX, y2 + dy2, optW, pillH, "Ayarlar", txtSc, false, false, mx, my, hRate, r2);
        drawSmoothPill(ctx, font, 3, leftX + optW + smGap, y2 + dy2, f9W, pillH, "F9", txtSc, true, false, mx, my, hRate, r2);
        drawSmoothPill(ctx, font, 4, leftX + optW + smGap + f9W + smGap, y2 + dy2, modW, pillH, "Mod", txtSc, false, false, mx, my, hRate, r2);

        // Row 4: [Oyundan Çık] [Dil]
        int y3 = y2 + pillH + gap;
        int dy3 = Math.round((1.0f - r3) * 26.0f * u);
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

        // 3) Crisp High-DPI Corner Pills & Footer (smooth intro fade-in)
        float chromeFade = easeOutCubic((introSec - 0.56f) / 0.46f);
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

        // 4) Dramatic Cinema Curtain & Letterbox Opening (0.0s -> 0.88s AFTER splash ends!)
        if (introSec < 0.92f) {
            float veilA = 1.0f - easeOutCubic(introSec / 0.72f);
            if (veilA > 0.005f) {
                int va = Math.round(veilA * 238.0f);
                ctx.method_25294(0, 0, fbW, fbH, (va << 24) | 0x050A14);
            }
            float barOpen = easeOutQuart(introSec / 0.88f);
            int barH = Math.round((1.0f - barOpen) * 76.0f * u);
            if (barH > 0) {
                int ba = Math.round((1.0f - barOpen * 0.55f) * 245.0f);
                int barCol = (ba << 24) | 0x040710;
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

        MoonweelPvpRuntime.fillRounded(ctx, x, y + 4, w, h, R16, scaleAlpha(0x58040812, alpha));

        if (t > 0.03f) {
            int haloRgb = dangerAccent ? 0xF43F5E : 0x38BDF8;
            int haloA = Math.round(t * alpha * 66f);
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

        MoonweelPvpRuntime.fillRounded(ctx, x, y + 4, w, h, R16, scaleAlpha(0x58040812, alpha));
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
        int fbW = getFbW(mc, sw);
        int fbH = getFbH(mc, sh);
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
