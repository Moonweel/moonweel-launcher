package net.moonweel.bridge;

import net.minecraft.class_1041; // Window
import net.minecraft.class_1934; // GameMode
import net.minecraft.class_310;  // MinecraftClient
import net.minecraft.class_332;  // DrawContext

/**
 * Zero-allocation, pixel-perfect native GPU Custom Crosshair renderer for Moonweel Client.
 * Supports 8 curated PvP presets (Plus, Dot, Open Plus, Plus+Dot, Circle, T-Crosshair, X, Chevron),
 * crisp 1px obsidian outline, dynamic red-on-target entity highlight, and live F9 studio preview.
 */
public final class MoonweelCrosshairRenderer {
    public static final String[] STYLE_NAMES = new String[] {
        "Klasik Artı", "Nokta", "Açık Artı", "Artı + Nokta",
        "Çember", "T-Nişangah", "Çarpı (X)", "Ok (Chevron)"
    };

    public static final int[] COLOR_PALETTE = new int[] {
        0xFFFFFFFF, // Beyaz
        0xFF38BDF8, // Safir
        0xFF22C55E, // Neon Yeşil
        0xFFF43F5E, // Kırmızı
        0xFFFACC15, // Altın
        0xFFC084FC, // Ametist
        0xFFEC4899, // Pembe
        0xFF0F172A  // Siyah
    };

    private static final int OUTLINE_COL = 0xE6000000;
    private static final int TARGET_RED_COL = 0xFFFF3B5C;

    private MoonweelCrosshairRenderer() {}

    /** Called by InGameHudMixin on renderCrosshair (method_1736). Returns true if vanilla crosshair should be cancelled. */
    public static boolean renderInGame(class_332 ctx) {
        if (!MoonweelHudConfig.crosshairEnabled) return false;
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1690 == null || mc.field_1724 == null) return false;
        // Respect F1 hide HUD & third-person perspective (F5)
        if (mc.field_1690.field_1842) return true;
        if (mc.field_1690.method_31044() != null && !mc.field_1690.method_31044().method_31034()) return true;
        if (mc.field_1761 != null && mc.field_1761.method_2920() == class_1934.field_9219) return false;

        class_1041 win = mc.method_22683();
        if (win == null) return false;
        int cx = win.method_4486() / 2;
        int cy = win.method_4502() / 2;

        boolean onTarget = MoonweelHudConfig.crosshairTargetRed && mc.field_1692 != null;
        int col = onTarget ? TARGET_RED_COL : (0xFF000000 | (MoonweelHudConfig.crosshairColor & 0x00FFFFFF));

        drawCrosshair(
                ctx, cx, cy,
                MoonweelHudConfig.crosshairStyle,
                MoonweelHudConfig.crosshairSize,
                MoonweelHudConfig.crosshairThickness,
                MoonweelHudConfig.crosshairGap,
                MoonweelHudConfig.crosshairOutline,
                MoonweelHudConfig.crosshairDot,
                col
        );
        return true;
    }

    /** Renders any crosshair configuration centered at (cx, cy) — used both in-game and in F9 live previews. */
    public static void drawCrosshair(
            class_332 ctx, int cx, int cy,
            int style, int size, int thick, int gap,
            boolean outline, boolean dot, int col) {
        int s = Math.max(2, Math.min(10, size));
        int t = Math.max(1, Math.min(3, thick));
        int g = Math.max(0, Math.min(8, gap));
        int halfLo = t / 2;
        int halfHi = t - halfLo; // [cx - halfLo, cx + halfHi) has exact width t

        switch (style) {
            case 0 -> { // Klasik Artı (solid +)
                int len = s + 1;
                drawRect(ctx, cx - len, cy - halfLo, cx + len + (t > 1 ? 0 : 1), cy + halfHi, col, outline);
                drawRect(ctx, cx - halfLo, cy - len, cx + halfHi, cy + len + (t > 1 ? 0 : 1), col, outline);
                // Re-fill crisp inner center over outline intersection
                ctx.method_25294(cx - len, cy - halfLo, cx + len + (t > 1 ? 0 : 1), cy + halfHi, col);
                ctx.method_25294(cx - halfLo, cy - len, cx + halfHi, cy + len + (t > 1 ? 0 : 1), col);
            }
            case 1 -> { // Nokta (Pure Dot)
                int d = Math.max(2, t + 1);
                int dLo = d / 2;
                int dHi = d - dLo;
                drawRect(ctx, cx - dLo, cy - dLo, cx + dHi, cy + dHi, col, outline);
            }
            case 2, 3 -> { // Açık Artı / Artı + Nokta
                int gapEff = Math.max(1, g);
                // Left, Right, Top, Bottom arms
                drawRect(ctx, cx - gapEff - s, cy - halfLo, cx - gapEff, cy + halfHi, col, outline);
                drawRect(ctx, cx + gapEff + (t == 1 ? 1 : 0), cy - halfLo, cx + gapEff + (t == 1 ? 1 : 0) + s, cy + halfHi, col, outline);
                drawRect(ctx, cx - halfLo, cy - gapEff - s, cx + halfHi, cy - gapEff, col, outline);
                drawRect(ctx, cx - halfLo, cy + gapEff + (t == 1 ? 1 : 0), cx + halfHi, cy + gapEff + (t == 1 ? 1 : 0) + s, col, outline);
                if (style == 3 || dot) {
                    drawRect(ctx, cx - halfLo, cy - halfLo, cx + halfHi, cy + halfHi, col, outline);
                }
            }
            case 4 -> { // Çember (Crisp octagonal pixel circle + optional dot)
                int r = Math.max(3, s + 1);
                drawCircleRing(ctx, cx, cy, r, col, outline);
                if (dot) {
                    drawRect(ctx, cx - halfLo, cy - halfLo, cx + halfHi, cy + halfHi, col, outline);
                }
            }
            case 5 -> { // T-Nişangah (Open top for clean headshots)
                int gapEff = Math.max(1, g);
                drawRect(ctx, cx - gapEff - s, cy - halfLo, cx - gapEff, cy + halfHi, col, outline);
                drawRect(ctx, cx + gapEff + (t == 1 ? 1 : 0), cy - halfLo, cx + gapEff + (t == 1 ? 1 : 0) + s, cy + halfHi, col, outline);
                drawRect(ctx, cx - halfLo, cy + gapEff + (t == 1 ? 1 : 0), cx + halfHi, cy + gapEff + (t == 1 ? 1 : 0) + s, col, outline);
                if (dot) {
                    drawRect(ctx, cx - halfLo, cy - halfLo, cx + halfHi, cy + halfHi, col, outline);
                }
            }
            case 6 -> { // Çarpı (Crisp diagonal X)
                int g0 = Math.max(1, g);
                if (outline) {
                    for (int i = g0; i <= g0 + s; i++) {
                        plotOutline(ctx, cx - i, cy - i, t);
                        plotOutline(ctx, cx + i, cy - i, t);
                        plotOutline(ctx, cx - i, cy + i, t);
                        plotOutline(ctx, cx + i, cy + i, t);
                    }
                }
                for (int i = g0; i <= g0 + s; i++) {
                    ctx.method_25294(cx - i, cy - i, cx - i + t, cy - i + t, col);
                    ctx.method_25294(cx + i, cy - i, cx + i + t, cy - i + t, col);
                    ctx.method_25294(cx - i, cy + i, cx - i + t, cy + i + t, col);
                    ctx.method_25294(cx + i, cy + i, cx + i + t, cy + i + t, col);
                }
                if (dot) {
                    drawRect(ctx, cx, cy, cx + t, cy + t, col, outline);
                }
            }
            default -> { // Ok (Tactical Chevron ^)
                if (outline) {
                    for (int i = 0; i <= s; i++) {
                        plotOutline(ctx, cx - i, cy + i, t);
                        plotOutline(ctx, cx + i, cy + i, t);
                    }
                }
                for (int i = 0; i <= s; i++) {
                    ctx.method_25294(cx - i, cy + i, cx - i + t, cy + i + t, col);
                    ctx.method_25294(cx + i, cy + i, cx + i + t, cy + i + t, col);
                }
            }
        }
    }

    private static void drawRect(class_332 ctx, int x1, int y1, int x2, int y2, int col, boolean outline) {
        if (outline) {
            ctx.method_25294(x1 - 1, y1 - 1, x2 + 1, y2 + 1, OUTLINE_COL);
        }
        ctx.method_25294(x1, y1, x2, y2, col);
    }

    private static void plotOutline(class_332 ctx, int x, int y, int t) {
        ctx.method_25294(x - 1, y - 1, x + t + 1, y + t + 1, OUTLINE_COL);
    }

    private static void drawCircleRing(class_332 ctx, int cx, int cy, int r, int col, boolean outline) {
        // Midpoint Bresenham integer circle (zero trig, zero allocations, razor sharp)
        int x = r;
        int y = 0;
        int err = 1 - r;
        if (outline) {
            while (x >= y) {
                plot8Outline(ctx, cx, cy, x, y);
                y++;
                if (err < 0) err += 2 * y + 1;
                else { x--; err += 2 * (y - x) + 1; }
            }
        }
        x = r; y = 0; err = 1 - r;
        while (x >= y) {
            plot8(ctx, cx, cy, x, y, col);
            y++;
            if (err < 0) err += 2 * y + 1;
            else { x--; err += 2 * (y - x) + 1; }
        }
    }

    private static void plot8(class_332 ctx, int cx, int cy, int x, int y, int col) {
        ctx.method_25294(cx + x, cy + y, cx + x + 1, cy + y + 1, col);
        ctx.method_25294(cx - x, cy + y, cx - x + 1, cy + y + 1, col);
        ctx.method_25294(cx + x, cy - y, cx + x + 1, cy - y + 1, col);
        ctx.method_25294(cx - x, cy - y, cx - x + 1, cy - y + 1, col);
        ctx.method_25294(cx + y, cy + x, cx + y + 1, cy + x + 1, col);
        ctx.method_25294(cx - y, cy + x, cx - y + 1, cy + x + 1, col);
        ctx.method_25294(cx + y, cy - x, cx + y + 1, cy - x + 1, col);
        ctx.method_25294(cx - y, cy - x, cx - y + 1, cy - x + 1, col);
    }

    private static void plot8Outline(class_332 ctx, int cx, int cy, int x, int y) {
        plotOutline(ctx, cx + x, cy + y, 1);
        plotOutline(ctx, cx - x, cy + y, 1);
        plotOutline(ctx, cx + x, cy - y, 1);
        plotOutline(ctx, cx - x, cy - y, 1);
        plotOutline(ctx, cx + y, cy + x, 1);
        plotOutline(ctx, cx - y, cy + x, 1);
        plotOutline(ctx, cx + y, cy - x, 1);
        plotOutline(ctx, cx - y, cy - x, 1);
    }
}
