package net.moonweel.bridge;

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
 * Moonweel Client v3.0 Signature Minecraft Main Menu:
 *  - Lush Complementary/BSL Shader-lit blocky Minecraft meadow & crystal pond scenery with silky mouse parallax
 *  - Floating 3D extruded sapphire-ice MOONWEEL logo (transparent PNG, zero box clutter)
 *  - Drifting cherry blossom petals & warm golden lantern fireflies (zero-allocation, 1000+ FPS)
 *  - Clean, airy floating dark-glass pill buttons with glowing sapphire hover border & 1-click moonweel.net join
 */
public final class MoonweelTitleScreen extends class_437 {
    private static final int[] R4 = MoonweelPvpRuntime.R4;
    private static final int[] R6 = MoonweelPvpRuntime.buildInsets(6);

    // Precomputed zero-allocation drifting cherry blossom petals & golden lantern fireflies
    private static final int PARTICLE_COUNT = 34;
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
                P_VY[i] = -(0.008f + r * 0.014f); // Gently floats upward
                P_VX[i] = 0.004f + (i % 4) * 0.002f;
                P_RGB[i] = fireflyCols[i % fireflyCols.length];
            } else {
                P_VY[i] = 0.018f + r * 0.024f; // Drifts gently downward like cherry petals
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
        // Rendered natively inside method_25394
    }

    private void showToast(String msg) {
        toastMsg = msg;
        toastUntilMs = System.currentTimeMillis() + 2600L;
    }

    private float layoutScale() {
        float sy = (this.field_22790 * 0.84f) / 248.0f;
        float sx = (this.field_22789 * 0.84f) / 260.0f;
        return Math.max(0.64f, Math.min(1.06f, Math.min(sx, sy)));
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

        // 1) Shader-Lit Blocky Minecraft Meadow & Pond Vista with silky mouse parallax (aspect-preserving cover)
        float normX = sw > 0 ? ((rawMouseX / (float) sw) - 0.5f) * 2.0f : 0f;
        float normY = sh > 0 ? ((rawMouseY / (float) sh) - 0.5f) * 2.0f : 0f;
        float pRate = 1.0f - (float) Math.exp(-dt * 4.8f);
        parX += (Math.max(-1f, Math.min(1f, normX)) * -12.0f - parX) * pRate;
        parY += (Math.max(-1f, Math.min(1f, normY)) * -8.0f - parY) * pRate;

        ctx.method_25294(0, 0, sw, sh, 0xFF0E1726);
        class_2960 bgTex = MoonweelClientBridge.getOrLoadTitleBackdrop(mc);
        if (bgTex != null) {
            float margin = 15.0f;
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
            ctx.method_70845(bgTex, x0, y0, x0 + Math.round(drawW), y0 + Math.round(drawH), 0f, 1f, 0f, 1f);
        } else {
            ctx.method_25296(0, 0, sw, sh, 0xFF1E3A5F, 0xFF0B1324);
        }

        // Whisper-soft bottom strip gradient ONLY for crisp copyright text readability (keep the sunny meadow 100% vibrant!)
        ctx.method_25296(0, sh - 34, sw, sh, 0x00050912, 0x6E050912);

        // 2) Live Animated Cherry Blossom Petals & Warm Golden Lantern Fireflies
        float tSec = (nowMs & 0x3FFFFFFFL) * 0.001f;
        for (int i = 0; i < PARTICLE_COUNT; i++) {
            float yNorm = ((P_Y[i] + tSec * P_VY[i]) % 1.0f + 1.0f) % 1.0f;
            float xNorm = ((P_X[i] + tSec * P_VX[i]) % 1.0f + 1.0f) % 1.0f;
            float sway = (float) Math.sin(tSec * (1.2f + (i & 3) * 0.35f) + P_PHASE[i]) * (P_IS_FIREFLY[i] ? 6.5f : 11.0f);
            int px = Math.round(xNorm * sw + sway + parX * 0.35f);
            int py = Math.round(yNorm * sh + parY * 0.25f);
            if (px < -4 || px > sw + 4 || py < -4 || py > sh + 4) continue;
            if (P_IS_FIREFLY[i]) {
                float pulse = 0.42f + 0.58f * (float) Math.sin(tSec * (2.2f + (i % 4) * 0.6f) + P_PHASE[i]);
                int aCore = Math.round(215f * pulse);
                int aHalo = Math.round(72f * pulse);
                ctx.method_25294(px - 1, py - 1, px + 3, py + 3, (aHalo << 24) | P_RGB[i]);
                ctx.method_25294(px, py, px + 2, py + 2, (aCore << 24) | 0xFFFBEB);
            } else {
                int a = 178;
                ctx.method_25294(px, py, px + 3, py + 2, (a << 24) | P_RGB[i]);
            }
        }

        // 3) Minimalist Unobtrusive Top Corner Pills
        renderTopCorners(ctx, mc, font, sw, nowMs);

        // 4) Centered Floating 3D MOONWEEL Logo + Open Pill Stack (ZERO dark backdrop box behind buttons!)
        float openT = Math.min(1.0f, (nowMs - openedAtMs) / 200.0f);
        float openEase = 1.0f - (float) Math.pow(1.0 - openT, 3.0);
        float s = layoutScale();
        int mx = (int) Math.round(toLocalX(rawMouseX));
        int my = (int) Math.round(toLocalY(rawMouseY));

        int menuW = 216;
        int logoW = 208;
        class_2960 logoTex = MoonweelClientBridge.getOrLoadTitleLogo(mc);
        int logoH = Math.max(40, Math.round(logoW / Math.max(2.0f, MoonweelClientBridge.getTitleLogoAspect())));
        int stackH = 23 + 5 + 22 + 5 + 22 + 5 + 22 + 5 + 22; // 131px ultra-sleek stack
        int gapLogoToMenu = 22;
        int totalH = logoH + gapLogoToMenu + stackH;

        int cx = sw / 2;
        int topY = (sh - totalH) / 2 - 6 + Math.round((1.0f - openEase) * 7.0f);
        int leftX = cx - menuW / 2;

        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        if (Math.abs(s - 1.0f) > 0.002f) {
            mats.translate(sw * 0.5f, sh * 0.5f);
            mats.scale(s, s);
            mats.translate(-sw * 0.5f, -sh * 0.5f);
        }

        // Floating 3D MOONWEEL Logo directly over the sunlit sky (gentle 1.4px float, ZERO box!)
        float floatY = (float) Math.sin(nowMs * 0.0020) * 1.4f;
        int lx = cx - logoW / 2;
        int ly = Math.round(topY + floatY);
        if (logoTex != null) {
            ctx.method_70845(logoTex, lx, ly, lx + logoW, ly + logoH, 0f, 1f, 0f, 1f);
        } else {
            mats.pushMatrix();
            String fb = "MOONWEEL";
            int fw = font.method_1727(fb);
            mats.translate(cx - fw * 2.2f * 0.5f, ly + 14f);
            mats.scale(2.2f, 2.2f);
            ctx.method_51433(font, fb, 0, 0, 0xFF38BDF8, true);
            mats.popMatrix();
        }

        // Sleek Single-Column Floating Pill Stack (directly over the shimmering Minecraft pond!)
        int y0 = topY + logoH + gapLogoToMenu;
        int gap = 5;
        float hRate = 1.0f - (float) Math.exp(-dt * 17.0f);

        // Row 1: 1-Click moonweel.net Join (sleek obsidian-sapphire pill with luminous sapphire glow!)
        drawPillButton(ctx, font, 0, leftX, y0, menuW, 23, "▶  moonweel.net’e Katıl", true, false, mx, my, hRate);

        // Row 2: Tek Oyunculu (full width)
        int y1 = y0 + 23 + gap;
        drawPillButton(ctx, font, 1, leftX, y1, menuW, 22, "Tek Oyunculu", false, false, mx, my, hRate);

        // Row 3: Çok Oyunculu (full width)
        int y2 = y1 + 22 + gap;
        drawPillButton(ctx, font, 2, leftX, y2, menuW, 22, "Çok Oyunculu", false, false, mx, my, hRate);

        // Row 4: [Ayarlar 138px] [F9 36px] [Mod 34px]  (138 + 4 + 36 + 4 + 34 = 216px)
        int y3 = y2 + 22 + gap;
        int optW = 138, f9W = 36, modW = 34, smGap = 4;
        drawPillButton(ctx, font, 3, leftX, y3, optW, 22, "Ayarlar", false, false, mx, my, hRate);
        drawPillButton(ctx, font, 4, leftX + optW + smGap, y3, f9W, 22, "F9", true, false, mx, my, hRate);
        drawPillButton(ctx, font, 5, leftX + optW + smGap + f9W + smGap, y3, modW, 22, "Mod", false, false, mx, my, hRate);

        // Row 5: [Oyundan Çık 186px] [Dil 26px]  (186 + 4 + 26 = 216px)
        int y4 = y3 + 22 + gap;
        int quitW = 186, langW = 26;
        drawPillButton(ctx, font, 6, leftX, y4, quitW, 22, "Oyundan Çık", false, true, mx, my, hRate);
        drawGlobePill(ctx, 7, leftX + quitW + smGap, y4, langW, 22, mx, my, hRate);

        // Optional toast pill
        if (nowMs < toastUntilMs && !toastMsg.isEmpty()) {
            int tw = font.method_1727(toastMsg) + 16;
            int ty = y4 + 29;
            MoonweelPvpRuntime.fillRounded(ctx, cx - tw / 2, ty, tw, 17, R6, 0xE60B1322);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, cx - tw / 2, ty, tw, 17, R6, 0xFF38BDF8);
            ctx.method_51433(font, toastMsg, cx - (tw - 16) / 2, ty + 5, 0xFF7DD3FC, false);
        }

        mats.popMatrix();

        // 5) Crisp Minimalist Footer Text (no boxes)
        String leftFoot = "Moonweel Client v3.0  ·  Minecraft 1.21.11";
        String rightFoot = "Copyright Mojang AB. Do not distribute!";
        int rw = font.method_1727(rightFoot);
        ctx.method_51433(font, leftFoot, 10, sh - 13, 0xEEFFFFFF, true);
        ctx.method_51433(font, rightFoot, sw - rw - 10, sh - 13, 0xCCFFFFFF, true);
    }

    private void renderTopCorners(class_332 ctx, class_310 mc, class_327 font, int sw, long nowMs) {
        // Ultra-slim translucent live badge top-left
        int activeClients = Math.max(1, MoonweelSocialBridge.getActiveCount());
        String liveTxt = "moonweel.net · " + activeClients + " Aktif";
        int lw = font.method_1727(liveTxt) + 18;
        MoonweelPvpRuntime.fillRounded(ctx, 10, 10, lw, 17, R6, 0xAA0C1220);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, 10, 10, lw, 17, R6, 0x55FFFFFF);
        int dotCol = ((nowMs / 650L) & 1L) == 0L ? 0xFF34D399 : 0xFF10B981;
        ctx.method_25294(15, 17, 19, 21, dotCol);
        ctx.method_51433(font, liveTxt, 23, 15, 0xFFF8FAFC, true);

        MoonweelNativeOverlay.UiMediaView mv = MoonweelNativeOverlay.getUiMediaView(mc);
        if (mv.hasTrack && mv.playing && !mv.title.isEmpty()) {
            String songTxt = "♪ " + font.method_27523(mv.title, 110);
            int spW = font.method_1727(songTxt) + 12;
            int sx = 10 + lw + 6;
            if (sx + spW < sw - 130) {
                MoonweelPvpRuntime.fillRounded(ctx, sx, 10, spW, 17, R6, 0xAA0B1814);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, sx, 10, spW, 17, R6, 0x6634D399);
                ctx.method_51433(font, songTxt, sx + 6, 15, 0xFFA7F3D0, true);
            }
        }

        // Ultra-slim translucent player badge top-right
        String user = "Oyuncu";
        try {
            if (mc.method_1548() != null) {
                String u = mc.method_1548().method_1676();
                if (u != null && !u.isBlank()) user = u;
            }
        } catch (Throwable ignored) {}
        int uw = font.method_1727(user) + 18;
        int ux = sw - uw - 10;
        MoonweelPvpRuntime.fillRounded(ctx, ux, 10, uw, 17, R6, 0xAA0C1220);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, ux, 10, uw, 17, R6, 0x55FFFFFF);
        MoonweelPvpRuntime.fillRounded(ctx, ux + 5, 15, 7, 7, R4, 0xFF38BDF8);
        ctx.method_51433(font, user, ux + 15, 15, 0xFFFFFFFF, true);
    }

    private void drawPillButton(
            class_332 ctx, class_327 font, int idx, int x, int y, int w, int h,
            String label, boolean sapphireAccent, boolean dangerAccent, int mx, int my, float rate) {
        boolean hov = hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        // Soft floating drop shadow directly onto the sunlit Minecraft scenery
        MoonweelPvpRuntime.fillRounded(ctx, x, y + 2, w, h, R6, 0x52040812);

        // Luminous outer hover glow ring (clean uniform rounded halo!)
        if (t > 0.04f) {
            int haloRgb = dangerAccent ? 0xF43F5E : 0x38BDF8;
            int haloA = Math.round(t * 62f);
            MoonweelPvpRuntime.fillRounded(ctx, x - 1, y - 1, w + 2, h + 2, R6, (haloA << 24) | haloRgb);
        }

        int idleBg = dangerAccent ? 0xD81A121C : (sapphireAccent ? 0xDC0E1B2E : 0xD6121722);
        int hovBg = dangerAccent ? 0xF0BE123C : (sapphireAccent ? 0xEE0F2C4F : 0xEC162438);
        int idleBorder = dangerAccent ? 0x88FB7185 : (sapphireAccent ? 0xCC38BDF8 : 0x45FFFFFF);
        int hovBorder = dangerAccent ? 0xFFFDA4AF : 0xFF7DD3FC;

        int bg = MoonweelPvpRuntime.lerpColor(idleBg, hovBg, t);
        int border = MoonweelPvpRuntime.lerpColor(idleBorder, hovBorder, t);
        int textCol = dangerAccent
                ? (t > 0.25f ? 0xFFFFFFFF : 0xFFFECDD3)
                : (sapphireAccent ? (t > 0.25f ? 0xFFFFFFFF : 0xFFE0F2FE) : 0xFFFFFFFF);

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R6, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R6, border);

        int lw = font.method_1727(label);
        ctx.method_51433(font, label, x + (w - lw) / 2, y + (h - 8) / 2, textCol, true);
    }

    private void drawGlobePill(class_332 ctx, int idx, int x, int y, int w, int h, int mx, int my, float rate) {
        boolean hov = hit(mx, my, x, y, w, h);
        hoverLerp[idx] += ((hov ? 1f : 0f) - hoverLerp[idx]) * rate;
        float t = hoverLerp[idx];

        MoonweelPvpRuntime.fillRounded(ctx, x, y + 2, w, h, R6, 0x52040812);
        int bg = MoonweelPvpRuntime.lerpColor(0xD6121722, 0xEC162438, t);
        int border = MoonweelPvpRuntime.lerpColor(0x45FFFFFF, 0xFF7DD3FC, t);
        int col = MoonweelPvpRuntime.lerpColor(0xFFE2E8F0, 0xFF7DD3FC, t);

        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R6, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R6, border);

        int ix = x + (w - 9) / 2;
        int iy = y + (h - 9) / 2;
        ctx.method_25294(ix + 2, iy, ix + 7, iy + 1, col);
        ctx.method_25294(ix + 2, iy + 8, ix + 7, iy + 9, col);
        ctx.method_25294(ix, iy + 2, ix + 1, iy + 7, col);
        ctx.method_25294(ix + 8, iy + 2, ix + 9, iy + 7, col);
        ctx.method_25294(ix + 1, iy + 4, ix + 8, iy + 5, col);
        ctx.method_25294(ix + 4, iy + 1, ix + 5, iy + 8, col);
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
        int menuW = 216;
        int logoW = 208;
        int logoH = Math.max(40, Math.round(logoW / Math.max(2.0f, MoonweelClientBridge.getTitleLogoAspect())));
        int stackH = 23 + 5 + 22 + 5 + 22 + 5 + 22 + 5 + 22;
        int gapLogoToMenu = 22;
        int totalH = logoH + gapLogoToMenu + stackH;

        int cx = sw / 2;
        int topY = (sh - totalH) / 2 - 6;
        int leftX = cx - menuW / 2;
        int y0 = topY + logoH + gapLogoToMenu;
        int gap = 5;

        // Row 1: Join moonweel.net
        if (hit(mx, my, leftX, y0, menuW, 23)) {
            connectToMoonweel(mc);
            return true;
        }
        // Row 2: Singleplayer
        int y1 = y0 + 23 + gap;
        if (hit(mx, my, leftX, y1, menuW, 22)) {
            mc.method_1507(new class_526(this));
            return true;
        }
        // Row 3: Multiplayer
        int y2 = y1 + 22 + gap;
        if (hit(mx, my, leftX, y2, menuW, 22)) {
            mc.method_1507(new class_500(this));
            return true;
        }
        // Row 4: Options | F9 | Mod
        int y3 = y2 + 22 + gap;
        int optW = 138, f9W = 36, modW = 34, smGap = 4;
        if (hit(mx, my, leftX, y3, optW, 22)) {
            mc.method_1507(new class_429(this, mc.field_1690));
            return true;
        }
        if (hit(mx, my, leftX + optW + smGap, y3, f9W, 22)) {
            mc.method_1507(new MoonweelClientScreen(this));
            return true;
        }
        if (hit(mx, my, leftX + optW + smGap + f9W + smGap, y3, modW, 22)) {
            openModsScreen(mc);
            return true;
        }
        // Row 5: Quit | Language
        int y4 = y3 + 22 + gap;
        int quitW = 186, langW = 26;
        if (hit(mx, my, leftX, y4, quitW, 22)) {
            mc.method_1592();
            return true;
        }
        if (hit(mx, my, leftX + quitW + smGap, y4, langW, 22)) {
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
