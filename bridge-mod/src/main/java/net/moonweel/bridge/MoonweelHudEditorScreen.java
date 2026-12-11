package net.moonweel.bridge;

import net.minecraft.class_11908; // KeyInput
import net.minecraft.class_11909; // Click
import net.minecraft.class_2561;  // Text
import net.minecraft.class_310;   // MinecraftClient
import net.minecraft.class_327;   // TextRenderer
import net.minecraft.class_332;   // DrawContext
import net.minecraft.class_437;   // Screen
import org.lwjgl.glfw.GLFW;

/**
 * Interactive native Drag-and-Drop HUD Editor for Moonweel Client 2.0:
 *  - Drag any HUD module smoothly across the live Minecraft viewport.
 *  - Magnetic cyan alignment guides snap to center X, center Y, and safe edges.
 *  - Scroll wheel scales the hovered/selected widget (0.60x - 1.75x).
 *  - Right-click cycles card visual style (Cam / Minimal / Safir / Koyu).
 */
public final class MoonweelHudEditorScreen extends class_437 {
    private static final int[] R6 = MoonweelPvpRuntime.buildInsets(6);
    private final class_437 parent;

    private String draggingId = null;
    private String hoveredId = null;
    private double dragOffX = 0;
    private double dragOffY = 0;
    private boolean snapLineV = false;
    private boolean snapLineH = false;

    public MoonweelHudEditorScreen(class_437 parent) {
        super(class_2561.method_43470("Moonweel HUD Editor"));
        this.parent = parent;
    }

    @Override
    public boolean method_25421() {
        return false; // Never pause multiplayer world
    }

    @Override
    public void method_25420(class_332 ctx, int mouseX, int mouseY, float delta) {
        // Subtle dark tint without heavy MC blur so live world stays crisp
        ctx.method_25294(0, 0, this.field_22789, this.field_22790, 0x58030712);
    }

    @Override
    public void method_25419() {
        MoonweelHudConfig.save();
        class_310 mc = class_310.method_1551();
        if (mc != null) mc.method_1507(this.parent);
    }

    @Override
    public void method_25394(class_332 ctx, int mouseX, int mouseY, float delta) {
        this.method_25420(ctx, mouseX, mouseY, delta);
        class_310 mc = class_310.method_1551();
        if (mc == null) return;
        class_327 font = mc.field_1772;
        int sw = this.field_22789;
        int sh = this.field_22790;

        // Optional subtle alignment grid
        if (MoonweelHudConfig.snapToGrid) {
            int step = 20;
            for (int gx = step; gx < sw; gx += step) {
                ctx.method_25294(gx, 0, gx + 1, sh, 0x10FFFFFF);
            }
            for (int gy = step; gy < sh; gy += step) {
                ctx.method_25294(0, gy, sw, gy + 1, 0x10FFFFFF);
            }
            // Subtle center crosshair guides
            ctx.method_25294(sw / 2, 0, sw / 2 + 1, sh, snapLineV ? 0xAA38BDF8 : 0x2438BDF8);
            ctx.method_25294(0, sh / 2, sw, sh / 2 + 1, snapLineH ? 0xAA38BDF8 : 0x2438BDF8);
        } else {
            if (snapLineV) ctx.method_25294(sw / 2, 0, sw / 2 + 1, sh, 0xAA38BDF8);
            if (snapLineH) ctx.method_25294(0, sh / 2, sw, sh / 2 + 1, 0xAA38BDF8);
        }

        // Hit-test hovered widget
        hoveredId = draggingId != null ? draggingId : findWidgetAt(mouseX, mouseY);

        // Render all enabled widgets live with editor outlines
        MoonweelPvpRuntime.renderAllWidgets(ctx, mc, sw, sh, true, hoveredId, draggingId);

        // Floating tooltip over active widget showing name, scale, style
        if (hoveredId != null) {
            MoonweelHudConfig.WidgetSlot s = MoonweelHudConfig.get(hoveredId);
            if (s != null) {
                String tip = s.label + "  ·  " + Math.round(s.scale * 100) + "%  ·  " + MoonweelHudConfig.styleName(s.style);
                int tw = font.method_1727(tip) + 12;
                int tx = Math.max(4, Math.min(sw - tw - 4, s.lastX));
                int ty = s.lastY > 22 ? s.lastY - 17 : s.lastY + s.lastH + 5;
                MoonweelPvpRuntime.fillRounded(ctx, tx, ty, tw, 14, MoonweelPvpRuntime.R4, 0xE8071122);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, tx, ty, tw, 14, MoonweelPvpRuntime.R4, 0x8838BDF8);
                ctx.method_51433(font, tip, tx + 6, ty + 3, 0xFFE0F2FE, true);
            }
        }

        // Sleek floating top toolbar pill
        int barW = 306;
        int barH = 28;
        int bx = (sw - barW) / 2;
        int by = 10;
        MoonweelPvpRuntime.fillRounded(ctx, bx, by, barW, barH, R6, 0xEA08101E);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, bx, by, barW, barH, R6, 0x6038BDF8);

        drawToolbarBtn(ctx, font, bx + 6, by + 4, 70, 20, "Menü", mouseX, mouseY, false);
        drawToolbarBtn(ctx, font, bx + 80, by + 4, 82, 20, MoonweelHudConfig.snapToGrid ? "Izgara: AÇIK" : "Izgara: KAPALI", mouseX, mouseY, MoonweelHudConfig.snapToGrid);
        drawToolbarBtn(ctx, font, bx + 166, by + 4, 54, 20, "Sıfırla", mouseX, mouseY, false);
        drawToolbarBtn(ctx, font, bx + 224, by + 4, 76, 20, "Kaydet", mouseX, mouseY, true);

        // Compact bottom hint
        String hint = "Sol tık: Sürükle   ·   Tekerlek: Boyutlandır   ·   Sağ tık: Stil değiştir   ·   ESC: Kaydet";
        int hw = font.method_1727(hint) + 18;
        int hx = (sw - hw) / 2;
        int hy = sh - 22;
        MoonweelPvpRuntime.fillRounded(ctx, hx, hy, hw, 15, MoonweelPvpRuntime.R4, 0xCC060C18);
        ctx.method_51433(font, hint, hx + 9, hy + 4, 0xFFCBD5E1, true);
    }

    private void drawToolbarBtn(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, int mx, int my, boolean primary) {
        boolean hov = mx >= x && mx <= x + w && my >= y && my <= y + h;
        int bg = primary
                ? (hov ? 0xFF38BDF8 : 0xFF0EA5E9)
                : (hov ? 0xCC1E293B : 0x990F172A);
        int fg = primary ? 0xFF030B17 : (hov ? 0xFFFFFFFF : 0xFFCBD5E1);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, MoonweelPvpRuntime.R4, bg);
        if (!primary) {
            MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, MoonweelPvpRuntime.R4, hov ? 0x8038BDF8 : 0x33FFFFFF);
        }
        int lw = font.method_1727(label);
        ctx.method_51433(font, label, x + (w - lw) / 2, y + 6, fg, !primary);
    }

    private String findWidgetAt(double mx, double my) {
        for (MoonweelHudConfig.WidgetSlot s : MoonweelHudConfig.allWidgets().values()) {
            if (!s.enabled) continue;
            if (mx >= s.lastX - 3 && mx <= s.lastX + s.lastW + 3 && my >= s.lastY - 3 && my <= s.lastY + s.lastH + 3) {
                return s.id;
            }
        }
        return null;
    }

    @Override
    public boolean method_25402(class_11909 click, boolean doubled) {
        double mx = click.comp_4798();
        double my = click.comp_4799();
        int btn = click.method_74245();
        int sw = this.field_22789;
        int barW = 306;
        int bx = (sw - barW) / 2;
        int by = 10;

        if (btn == 0 && my >= by + 4 && my <= by + 24) {
            if (mx >= bx + 6 && mx <= bx + 76) {
                MoonweelHudConfig.save();
                class_310 mc = class_310.method_1551();
                if (mc != null) mc.method_1507(this.parent != null ? this.parent : new MoonweelClientScreen());
                return true;
            }
            if (mx >= bx + 80 && mx <= bx + 162) {
                MoonweelHudConfig.snapToGrid = !MoonweelHudConfig.snapToGrid;
                MoonweelHudConfig.save();
                return true;
            }
            if (mx >= bx + 166 && mx <= bx + 220) {
                MoonweelHudConfig.resetLayout();
                return true;
            }
            if (mx >= bx + 224 && mx <= bx + 300) {
                MoonweelHudConfig.save();
                class_310 mc = class_310.method_1551();
                if (mc != null) mc.method_1507(null);
                return true;
            }
        }

        String hit = findWidgetAt(mx, my);
        if (hit != null) {
            MoonweelHudConfig.WidgetSlot s = MoonweelHudConfig.get(hit);
            if (s != null) {
                if (btn == 1) {
                    s.style = (s.style + 1) % 4;
                    MoonweelHudConfig.save();
                    return true;
                }
                if (btn == 0) {
                    draggingId = hit;
                    dragOffX = mx - s.lastX;
                    dragOffY = my - s.lastY;
                    return true;
                }
            }
        }
        return super.method_25402(click, doubled);
    }

    @Override
    public boolean method_25403(class_11909 click, double dx, double dy) {
        if (draggingId != null) {
            MoonweelHudConfig.WidgetSlot s = MoonweelHudConfig.get(draggingId);
            if (s != null && this.field_22789 > 10 && this.field_22790 > 10) {
                double nx = click.comp_4798() - dragOffX;
                double ny = click.comp_4799() - dragOffY;
                int sw = this.field_22789;
                int sh = this.field_22790;

                // Magnetic center snapping
                double centerX = nx + s.lastW / 2.0;
                double centerY = ny + s.lastH / 2.0;
                snapLineV = Math.abs(centerX - sw / 2.0) < 6.0;
                snapLineH = Math.abs(centerY - sh / 2.0) < 6.0;
                if (snapLineV) nx = sw / 2.0 - s.lastW / 2.0;
                if (snapLineH) ny = sh / 2.0 - s.lastH / 2.0;

                if (MoonweelHudConfig.snapToGrid) {
                    if (!snapLineV) nx = Math.round(nx / 4.0) * 4.0;
                    if (!snapLineH) ny = Math.round(ny / 4.0) * 4.0;
                }

                nx = Math.max(2, Math.min(sw - s.lastW - 2, nx));
                ny = Math.max(2, Math.min(sh - s.lastH - 2, ny));

                boolean centered = "pvp".equals(s.id);
                s.relX = (float) ((centered ? (nx + s.lastW / 2.0) : nx) / sw);
                s.relY = (float) (ny / sh);
                return true;
            }
        }
        return super.method_25403(click, dx, dy);
    }

    @Override
    public boolean method_25406(class_11909 click) {
        if (draggingId != null) {
            draggingId = null;
            snapLineV = false;
            snapLineH = false;
            MoonweelHudConfig.save();
            return true;
        }
        return super.method_25406(click);
    }

    @Override
    public boolean method_25401(double mx, double my, double horiz, double vert) {
        String hit = draggingId != null ? draggingId : findWidgetAt(mx, my);
        if (hit != null && vert != 0.0) {
            MoonweelHudConfig.WidgetSlot s = MoonweelHudConfig.get(hit);
            if (s != null) {
                float delta = vert > 0 ? 0.08f : -0.08f;
                s.scale = Math.max(0.60f, Math.min(1.75f, Math.round((s.scale + delta) * 100f) / 100f));
                MoonweelHudConfig.save();
                return true;
            }
        }
        return super.method_25401(mx, my, horiz, vert);
    }

    @Override
    public boolean method_25404(class_11908 input) {
        int key = input.comp_4795();
        if (key == GLFW.GLFW_KEY_ESCAPE) {
            this.method_25419();
            return true;
        }
        return super.method_25404(input);
    }
}
