package net.moonweel.bridge;

import net.minecraft.class_11905; // CharInput
import net.minecraft.class_11908; // KeyInput
import net.minecraft.class_11909; // Click
import net.minecraft.class_2561;  // Text
import net.minecraft.class_310;   // MinecraftClient
import net.minecraft.class_327;   // TextRenderer
import net.minecraft.class_332;   // DrawContext
import net.minecraft.class_437;   // Screen
import org.joml.Matrix3x2fStack;
import org.lwjgl.glfw.GLFW;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Native Moonweel Client v3.0 In-Game Menu (Right Shift / F9).
 * Renders directly inside Minecraft's OpenGL pipeline — zero Electron overlay overhead,
 * works seamlessly in true F11 Exclusive Fullscreen for maximum FPS.
 */
public final class MoonweelClientScreen extends class_437 {
    private static final int[] R4 = MoonweelPvpRuntime.R4;
    private static final int[] R6 = MoonweelPvpRuntime.buildInsets(6);
    private static final int[] R8 = MoonweelPvpRuntime.buildInsets(8);

    private static final int TAB_PVP = 0;
    private static final int TAB_ATMOS = 1;
    private static final int TAB_CHAT = 2;

    private static int activeTab = TAB_PVP;
    private final long openedAtMs = System.currentTimeMillis();
    private final StringBuilder chatDraft = new StringBuilder();
    private String feedbackToast = "";
    private long feedbackUntilMs = 0L;

    private static final class ModuleCard {
        final String id;
        final String title;
        final String subtitle;
        final boolean isWidget;

        ModuleCard(String id, String title, String subtitle, boolean isWidget) {
            this.id = id;
            this.title = title;
            this.subtitle = subtitle;
            this.isWidget = isWidget;
        }
    }

    private static final ModuleCard[] PVP_CARDS = new ModuleCard[] {
        new ModuleCard("fps", "FPS & Ping", "Canli kare hizi ve gecikme", true),
        new ModuleCard("cps", "CPS Sayaci", "Sol ve sag tiklama hizi", true),
        new ModuleCard("pvp", "Totem & Pearl", "3D ikonlu PvP envanter sayaci", true),
        new ModuleCard("armor", "Zirh Dayanikliligi", "Anlik zirh cani ve bari", true),
        new ModuleCard("potions", "Iksir Sureleri", "Aktif efekt geri sayimlari", true),
        new ModuleCard("keystrokes", "Keystrokes", "WASD + LMB/RMB + Space", true),
        new ModuleCard("coords", "Koordinatlar", "XYZ konum ve pusula yonu", true),
        new ModuleCard("toggleSprint", "Toggle Sprint", "Tek tusla surekli kosma", false),
        new ModuleCard("fullbright", "Fullbright", "Karanlik alanlarda tam aydinlik", false),
        new ModuleCard("zoom", "Optic Zoom (C)", "C tusu ile akici yakinlastirma", false)
    };

    private static final String[][] TIME_OPTIONS = new String[][] {
        { "server", "Sunucu" },
        { "sunrise", "Safak" },
        { "day", "Gunduz" },
        { "noon", "Ogle" },
        { "sunset", "Batim" },
        { "night", "Gece" }
    };

    private static final String[][] WEATHER_OPTIONS = new String[][] {
        { "server", "Sunucu" },
        { "clear", "Acik" },
        { "rain", "Yagmur" },
        { "thunder", "Firtina" }
    };

    public MoonweelClientScreen() {
        super(class_2561.method_43470("Moonweel Client"));
    }

    @Override
    public boolean method_25421() {
        return false;
    }

    @Override
    public void method_25420(class_332 ctx, int mouseX, int mouseY, float delta) {
        ctx.method_25294(0, 0, this.field_22789, this.field_22790, 0x8A030712);
    }

    @Override
    public void method_25419() {
        MoonweelHudConfig.save();
        class_310 mc = class_310.method_1551();
        if (mc != null) mc.method_1507(null);
    }

    private int panelW() { return Math.min(440, this.field_22789 - 24); }
    private int panelH() { return Math.min(282, this.field_22790 - 24); }
    private int panelX() { return (this.field_22789 - panelW()) / 2; }
    private int panelY() { return (this.field_22790 - panelH()) / 2; }

    private void toast(String msg) {
        feedbackToast = msg;
        feedbackUntilMs = System.currentTimeMillis() + 2400L;
    }

    @Override
    public void method_25394(class_332 ctx, int mouseX, int mouseY, float delta) {
        this.method_25420(ctx, mouseX, mouseY, delta);
        class_310 mc = class_310.method_1551();
        if (mc == null) return;
        class_327 font = mc.field_1772;

        float elapsed = Math.min(1.0f, (System.currentTimeMillis() - openedAtMs) / 140.0f);
        float ease = 1.0f - (float) Math.pow(1.0 - elapsed, 3.0);
        float scale = 0.94f + 0.06f * ease;

        int pw = panelW();
        int ph = panelH();
        int px = panelX();
        int py = panelY();

        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        if (scale < 0.999f) {
            float cx = px + pw / 2.0f;
            float cy = py + ph / 2.0f;
            mats.translate(cx, cy);
            mats.scale(scale, scale);
            mats.translate(-cx, -cy);
        }

        // Outer shadow & obsidian glass card
        MoonweelPvpRuntime.fillRounded(ctx, px - 2, py - 2, pw + 4, ph + 4, R8, 0x60000000);
        MoonweelPvpRuntime.fillRounded(ctx, px, py, pw, ph, R8, 0xF2070D19);
        // Subtle sapphire top glow line
        ctx.method_25294(px + 18, py, px + pw - 18, py + 1, 0xCC38BDF8);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, px, py, pw, ph, R8, 0x4538BDF8);

        // Header bar (36px)
        int headerH = 36;
        ctx.method_25294(px + 1, py + headerH, px + pw - 1, py + headerH + 1, 0x20FFFFFF);

        // Moonweel M crest badge
        MoonweelPvpRuntime.fillRounded(ctx, px + 12, py + 8, 20, 20, R4, 0xFF0EA5E9);
        ctx.method_51433(font, "M", px + 19, py + 14, 0xFF04101E, false);
        ctx.method_51433(font, "MOONWEEL CLIENT", px + 38, py + 10, 0xFFFFFFFF, true);
        ctx.method_51433(font, "v3.0  ·  Gercek F11 Tam Ekran", px + 38, py + 21, 0xFF64748B, false);

        // Header primary CTA: HUD Düzenle
        int hudBtnW = 86;
        int hudBtnX = px + pw - hudBtnW - 32;
        int hudBtnY = py + 8;
        boolean hudHov = hit(mouseX, mouseY, hudBtnX, hudBtnY, hudBtnW, 20);
        MoonweelPvpRuntime.fillRounded(ctx, hudBtnX, hudBtnY, hudBtnW, 20, R4, hudHov ? 0xFF38BDF8 : 0xFF0EA5E9);
        int hlw = font.method_1727("HUD Duzenle");
        ctx.method_51433(font, "HUD Duzenle", hudBtnX + (hudBtnW - hlw) / 2, hudBtnY + 6, 0xFF04101E, false);

        // Close X button
        int closeX = px + pw - 24;
        int closeY = py + 8;
        boolean closeHov = hit(mouseX, mouseY, closeX, closeY, 18, 20);
        MoonweelPvpRuntime.fillRounded(ctx, closeX, closeY, 18, 20, R4, closeHov ? 0x40FB7185 : 0x18FFFFFF);
        ctx.method_51433(font, "X", closeX + 6, closeY + 6, closeHov ? 0xFFFB7185 : 0xFF94A3B8, false);

        // Left navigation rail (86px)
        int railW = 88;
        int bodyY = py + headerH + 1;
        int bodyH = ph - headerH - 22;
        ctx.method_25294(px + railW, bodyY, px + railW + 1, bodyY + bodyH, 0x1AFFFFFF);

        drawTabButton(ctx, font, px + 8, bodyY + 10, railW - 16, 24, "PvP & HUD", activeTab == TAB_PVP, mouseX, mouseY);
        drawTabButton(ctx, font, px + 8, bodyY + 38, railW - 16, 24, "Atmosfer", activeTab == TAB_ATMOS, mouseX, mouseY);
        String chatLbl = "Sohbet";
        drawTabButton(ctx, font, px + 8, bodyY + 66, railW - 16, 24, chatLbl, activeTab == TAB_CHAT, mouseX, mouseY);

        // Live active launcher pill on rail bottom
        int activeLaunchers = Math.max(1, MoonweelSocialBridge.getActiveCount());
        int pillY = bodyY + bodyH - 36;
        MoonweelPvpRuntime.fillRounded(ctx, px + 8, pillY, railW - 16, 28, R4, 0x900B172B);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, px + 8, pillY, railW - 16, 28, R4, 0x3538BDF8);
        ctx.method_25294(px + 14, pillY + 8, px + 18, pillY + 12, 0xFF34D399);
        ctx.method_51433(font, activeLaunchers + " Aktif", px + 22, pillY + 6, 0xFFE0F2FE, false);
        ctx.method_51433(font, "Launcher", px + 14, pillY + 16, 0xFF64748B, false);

        // Main content area
        int cx = px + railW + 10;
        int cy = bodyY + 8;
        int cw = pw - railW - 20;
        int ch = bodyH - 14;

        if (activeTab == TAB_PVP) {
            renderPvpTab(ctx, font, cx, cy, cw, ch, mouseX, mouseY);
        } else if (activeTab == TAB_ATMOS) {
            renderAtmosTab(ctx, font, cx, cy, cw, ch, mouseX, mouseY);
        } else {
            renderChatTab(ctx, font, cx, cy, cw, ch, mouseX, mouseY);
        }

        // Footer bar
        int footY = py + ph - 20;
        ctx.method_25294(px + 1, footY, px + pw - 1, footY + 1, 0x18FFFFFF);
        String foot = System.currentTimeMillis() < feedbackUntilMs
                ? feedbackToast
                : "Sag Shift / F9: Menu  ·  C: Optic Zoom  ·  ESC: Kapat";
        int footCol = System.currentTimeMillis() < feedbackUntilMs ? 0xFF38BDF8 : 0xFF64748B;
        ctx.method_51433(font, foot, px + 12, footY + 6, footCol, false);

        mats.popMatrix();
    }

    private void drawTabButton(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, boolean active, int mx, int my) {
        boolean hov = hit(mx, my, x, y, w, h);
        int bg = active ? 0x3038BDF8 : (hov ? 0x18FFFFFF : 0x00000000);
        if (bg != 0) MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, bg);
        if (active) {
            ctx.method_25294(x, y + 4, x + 2, y + h - 4, 0xFF38BDF8);
        }
        ctx.method_51433(font, label, x + 9, y + 8, active ? 0xFFFFFFFF : (hov ? 0xFFE2E8F0 : 0xFF94A3B8), active);
    }

    private boolean isCardEnabled(ModuleCard card) {
        if (card.isWidget) {
            MoonweelHudConfig.WidgetSlot s = MoonweelHudConfig.get(card.id);
            return s != null && s.enabled;
        }
        return switch (card.id) {
            case "toggleSprint" -> MoonweelHudConfig.toggleSprint;
            case "fullbright" -> MoonweelHudConfig.fullbright;
            case "zoom" -> MoonweelHudConfig.zoomEnabled;
            default -> false;
        };
    }

    private void toggleCard(ModuleCard card) {
        if (card.isWidget) {
            MoonweelHudConfig.WidgetSlot s = MoonweelHudConfig.get(card.id);
            if (s != null) {
                s.enabled = !s.enabled;
                MoonweelHudConfig.save();
                toast(card.title + (s.enabled ? " acildi." : " kapatildi."));
            }
            return;
        }
        switch (card.id) {
            case "toggleSprint" -> {
                MoonweelHudConfig.toggleSprint = !MoonweelHudConfig.toggleSprint;
                MoonweelHudConfig.save();
                toast("Toggle Sprint " + (MoonweelHudConfig.toggleSprint ? "acildi." : "kapatildi."));
            }
            case "fullbright" -> {
                MoonweelHudConfig.fullbright = !MoonweelHudConfig.fullbright;
                MoonweelHudConfig.save();
                toast("Fullbright " + (MoonweelHudConfig.fullbright ? "acildi." : "kapatildi."));
            }
            case "zoom" -> {
                MoonweelHudConfig.zoomEnabled = !MoonweelHudConfig.zoomEnabled;
                MoonweelHudConfig.save();
                toast("Optic Zoom " + (MoonweelHudConfig.zoomEnabled ? "acildi (C tusu)." : "kapatildi."));
            }
        }
    }

    private void renderPvpTab(class_332 ctx, class_327 font, int x, int y, int w, int h, int mx, int my) {
        int cols = 2;
        int gapX = 7;
        int gapY = 6;
        int cardW = (w - gapX) / cols;
        int cardH = 38;

        for (int i = 0; i < PVP_CARDS.length; i++) {
            ModuleCard c = PVP_CARDS[i];
            int col = i % cols;
            int row = i / cols;
            int bx = x + col * (cardW + gapX);
            int by = y + row * (cardH + gapY);
            if (by + cardH > y + h + 4) break;

            boolean on = isCardEnabled(c);
            boolean hov = hit(mx, my, bx, by, cardW, cardH);

            int bg = on ? (hov ? 0xD811233F : 0xCC0D1B31) : (hov ? 0xCC131C2E : 0xAA0B111E);
            int border = on ? (hov ? 0xAA38BDF8 : 0x5538BDF8) : (hov ? 0x38FFFFFF : 0x1AFFFFFF);
            MoonweelPvpRuntime.fillRounded(ctx, bx, by, cardW, cardH, R6, bg);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, bx, by, cardW, cardH, R6, border);

            ctx.method_51433(font, c.title, bx + 9, by + 8, on ? 0xFFFFFFFF : 0xFFCBD5E1, true);

            Matrix3x2fStack mats = ctx.method_51448();
            mats.pushMatrix();
            mats.translate(bx + 9, by + 21);
            mats.scale(0.74f, 0.74f);
            ctx.method_51433(font, c.subtitle, 0, 0, on ? 0xFF93C5FD : 0xFF64748B, false);
            mats.popMatrix();

            // Crisp pill toggle switch on right
            int swX = bx + cardW - 31;
            int swY = by + 12;
            MoonweelPvpRuntime.fillRounded(ctx, swX, swY, 22, 12, R4, on ? 0xFF0EA5E9 : 0xFF1E293B);
            int knobX = on ? swX + 12 : swX + 2;
            MoonweelPvpRuntime.fillRounded(ctx, knobX, swY + 2, 8, 8, R4, on ? 0xFFFFFFFF : 0xFF94A3B8);
        }
    }

    private void renderAtmosTab(class_332 ctx, class_327 font, int x, int y, int w, int h, int mx, int my) {
        // Section 1: Client Time Changer
        ctx.method_51433(font, "Istemci Saati (Anlik)", x, y + 2, 0xFF94A3B8, false);
        int bw = (w - 15) / 6;
        for (int i = 0; i < TIME_OPTIONS.length; i++) {
            int bx = x + i * (bw + 3);
            int by = y + 14;
            boolean active = TIME_OPTIONS[i][0].equals(MoonweelHudConfig.clientTime);
            drawPillChip(ctx, font, bx, by, bw, 20, TIME_OPTIONS[i][1], active, mx, my);
        }

        // Section 2: Client Weather
        int wy = y + 44;
        ctx.method_51433(font, "Hava Durumu (Anlik)", x, wy, 0xFF94A3B8, false);
        int ww = (w - 9) / 4;
        for (int i = 0; i < WEATHER_OPTIONS.length; i++) {
            int bx = x + i * (ww + 3);
            int by = wy + 12;
            boolean active = WEATHER_OPTIONS[i][0].equals(MoonweelHudConfig.clientWeather);
            drawPillChip(ctx, font, bx, by, ww, 20, WEATHER_OPTIONS[i][1], active, mx, my);
        }

        // Section 3: Instant FPS Preset buttons
        int fy = wy + 42;
        ctx.method_51433(font, "Anlik FPS Profili", x, fy, 0xFF94A3B8, false);
        int fw = (w - 6) / 3;
        drawPillChip(ctx, font, x, fy + 12, fw, 22, "Turbo 1000+ FPS", false, mx, my);
        drawPillChip(ctx, font, x + fw + 3, fy + 12, fw, 22, "Ultra PvP", false, mx, my);
        drawPillChip(ctx, font, x + (fw + 3) * 2, fy + 12, fw, 22, "Dengeli", false, mx, my);

        // Section 4: Social & Visual Toggles
        int ty = fy + 44;
        ctx.method_51433(font, "Gorunum & Moonweel Ozellikleri", x, ty, 0xFF94A3B8, false);
        int tw = (w - 6) / 2;
        drawCompactToggle(ctx, font, x, ty + 12, tw, 24, "Kar Yagisi (Yilbasi)", MoonweelSocialBridge.isWinterSnowEnabled(), mx, my);
        drawCompactToggle(ctx, font, x + tw + 6, ty + 12, tw, 24, "F5 Kendi Adin", MoonweelSocialBridge.isShowSelfNametag(), mx, my);
        drawCompactToggle(ctx, font, x, ty + 40, tw, 24, "TAB M Rozeti", MoonweelSocialBridge.isShowTabBadge(), mx, my);
        drawCompactToggle(ctx, font, x + tw + 6, ty + 40, tw, 24, "Sohbeti MC'ye Yansit", MoonweelSocialBridge.isEchoChat(), mx, my);
    }

    private void renderChatTab(class_332 ctx, class_327 font, int x, int y, int w, int h, int mx, int my) {
        int active = Math.max(1, MoonweelSocialBridge.getActiveCount());
        ctx.method_51433(font, "Moonweel Global Sohbet", x, y + 1, 0xFFFFFFFF, true);
        String onlineTxt = active + " launcher oyuncusu cevrimici";
        int ow = font.method_1727(onlineTxt);
        ctx.method_51433(font, onlineTxt, x + w - ow, y + 1, 0xFF34D399, false);

        int boxY = y + 14;
        int boxH = h - 42;
        MoonweelPvpRuntime.fillRounded(ctx, x, boxY, w, boxH, R6, 0xB8050A14);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, boxY, w, boxH, R6, 0x26FFFFFF);

        List<MoonweelSocialBridge.ChatRecord> msgs = MoonweelSocialBridge.getRecentMessages();
        if (msgs.isEmpty()) {
            ctx.method_51433(font, "Henuz mesaj yok. Asagidan yazip Enter'a bas!", x + 10, boxY + boxH / 2 - 4, 0xFF64748B, false);
        } else {
            int maxLines = Math.max(1, (boxH - 12) / 13);
            int start = Math.max(0, msgs.size() - maxLines);
            int ly = boxY + 7;
            for (int i = start; i < msgs.size(); i++) {
                MoonweelSocialBridge.ChatRecord r = msgs.get(i);
                String u = r.user;
                int uw = font.method_1727(u);
                ctx.method_51433(font, u, x + 8, ly, 0xFF38BDF8, true);
                String body = " › " + r.text;
                String clipped = font.method_27523(body, Math.max(30, w - uw - 18));
                ctx.method_51433(font, clipped, x + 8 + uw, ly, 0xFFE2E8F0, false);
                ly += 13;
            }
        }

        // Native input bar
        int inpY = y + h - 22;
        int sendW = 54;
        int inpW = w - sendW - 5;
        MoonweelPvpRuntime.fillRounded(ctx, x, inpY, inpW, 22, R4, 0xD80A1324);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, inpY, inpW, 22, R4, 0x6038BDF8);
        boolean blink = ((System.currentTimeMillis() / 480L) & 1L) == 0L;
        String shown = chatDraft.length() == 0
                ? "Launcher oyuncularina mesaj yaz..."
                : font.method_27523(chatDraft.toString(), inpW - 18) + (blink ? "_" : "");
        int txtCol = chatDraft.length() == 0 ? 0xFF64748B : 0xFFFFFFFF;
        ctx.method_51433(font, shown, x + 7, inpY + 7, txtCol, false);

        int sendX = x + inpW + 5;
        boolean sendHov = hit(mx, my, sendX, inpY, sendW, 22);
        MoonweelPvpRuntime.fillRounded(ctx, sendX, inpY, sendW, 22, R4, sendHov ? 0xFF38BDF8 : 0xFF0EA5E9);
        int swTxt = font.method_1727("Gonder");
        ctx.method_51433(font, "Gonder", sendX + (sendW - swTxt) / 2, inpY + 7, 0xFF04101E, false);
    }

    private void drawPillChip(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, boolean active, int mx, int my) {
        boolean hov = hit(mx, my, x, y, w, h);
        int bg = active ? 0xFF0EA5E9 : (hov ? 0xCC1E293B : 0xB00B1323);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, bg);
        if (!active) MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R4, hov ? 0x6638BDF8 : 0x24FFFFFF);
        int lw = font.method_1727(label);
        ctx.method_51433(font, label, x + (w - lw) / 2, y + (h - 8) / 2, active ? 0xFF04101E : 0xFFE2E8F0, !active);
    }

    private void drawCompactToggle(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, boolean on, int mx, int my) {
        boolean hov = hit(mx, my, x, y, w, h);
        int bg = on ? (hov ? 0xD811233F : 0xCC0D1B31) : (hov ? 0xCC131C2E : 0xAA0B111E);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R4, on ? 0x5538BDF8 : 0x22FFFFFF);
        ctx.method_51433(font, label, x + 8, y + 8, on ? 0xFFFFFFFF : 0xFF94A3B8, false);
        int swX = x + w - 26;
        int swY = y + 7;
        MoonweelPvpRuntime.fillRounded(ctx, swX, swY, 18, 10, R4, on ? 0xFF0EA5E9 : 0xFF1E293B);
        MoonweelPvpRuntime.fillRounded(ctx, on ? swX + 10 : swX + 2, swY + 2, 6, 6, R4, on ? 0xFFFFFFFF : 0xFF94A3B8);
    }

    private void submitChatDraft() {
        String text = chatDraft.toString().trim();
        if (text.isEmpty()) return;
        chatDraft.setLength(0);
        MoonweelSocialBridge.queueOutgoingChat(text);
        toast("Mesaj gonderildi.");
    }

    @Override
    public boolean method_25402(class_11909 click, boolean doubled) {
        double mx = click.comp_4798();
        double my = click.comp_4799();
        if (click.method_74245() != 0) return super.method_25402(click, doubled);

        int pw = panelW();
        int ph = panelH();
        int px = panelX();
        int py = panelY();

        // Click outside closes menu cleanly
        if (!hit(mx, my, px, py, pw, ph)) {
            this.method_25419();
            return true;
        }

        // Header buttons
        int hudBtnW = 86;
        int hudBtnX = px + pw - hudBtnW - 32;
        if (hit(mx, my, hudBtnX, py + 8, hudBtnW, 20)) {
            class_310 mc = class_310.method_1551();
            if (mc != null) mc.method_1507(new MoonweelHudEditorScreen(this));
            return true;
        }
        if (hit(mx, my, px + pw - 24, py + 8, 18, 20)) {
            this.method_25419();
            return true;
        }

        // Left rail tabs
        int railW = 88;
        int bodyY = py + 37;
        if (hit(mx, my, px + 8, bodyY + 10, railW - 16, 24)) { activeTab = TAB_PVP; return true; }
        if (hit(mx, my, px + 8, bodyY + 38, railW - 16, 24)) { activeTab = TAB_ATMOS; return true; }
        if (hit(mx, my, px + 8, bodyY + 66, railW - 16, 24)) { activeTab = TAB_CHAT; return true; }

        int cx = px + railW + 10;
        int cy = bodyY + 8;
        int cw = pw - railW - 20;
        int ch = ph - 36 - 22 - 14;

        if (activeTab == TAB_PVP) {
            int gapX = 7, gapY = 6;
            int cardW = (cw - gapX) / 2;
            int cardH = 38;
            for (int i = 0; i < PVP_CARDS.length; i++) {
                int bx = cx + (i % 2) * (cardW + gapX);
                int by = cy + (i / 2) * (cardH + gapY);
                if (hit(mx, my, bx, by, cardW, cardH)) {
                    toggleCard(PVP_CARDS[i]);
                    return true;
                }
            }
        } else if (activeTab == TAB_ATMOS) {
            int bw = (cw - 15) / 6;
            for (int i = 0; i < TIME_OPTIONS.length; i++) {
                if (hit(mx, my, cx + i * (bw + 3), cy + 14, bw, 20)) {
                    String tKey = TIME_OPTIONS[i][0];
                    MoonweelHudConfig.clientTime = tKey;
                    MoonweelHudConfig.save();
                    Map<String, Object> p = new LinkedHashMap<>();
                    if ("server".equals(tKey)) {
                        p.put("timeEnabled", false);
                    } else {
                        int ticks = switch (tKey) {
                            case "sunrise" -> 23000;
                            case "noon" -> 6000;
                            case "sunset" -> 12700;
                            case "night" -> 18000;
                            default -> 1000;
                        };
                        p.put("timeEnabled", true);
                        p.put("clientTime", ticks);
                    }
                    MoonweelBridgeMod.applyQuickClientPatch(p);
                    toast("Saat: " + TIME_OPTIONS[i][1]);
                    return true;
                }
            }
            int wy = cy + 44;
            int ww = (cw - 9) / 4;
            for (int i = 0; i < WEATHER_OPTIONS.length; i++) {
                if (hit(mx, my, cx + i * (ww + 3), wy + 12, ww, 20)) {
                    String wKey = WEATHER_OPTIONS[i][0];
                    MoonweelHudConfig.clientWeather = wKey;
                    MoonweelHudConfig.save();
                    Map<String, Object> p = new LinkedHashMap<>();
                    if ("server".equals(wKey)) {
                        p.put("weatherEnabled", false);
                    } else {
                        p.put("weatherEnabled", true);
                        p.put("clientWeather", wKey.toUpperCase(java.util.Locale.ROOT));
                    }
                    MoonweelBridgeMod.applyQuickClientPatch(p);
                    toast("Hava: " + WEATHER_OPTIONS[i][1]);
                    return true;
                }
            }
            int fy = wy + 42;
            int fw = (cw - 6) / 3;
            if (hit(mx, my, cx, fy + 12, fw, 22)) {
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("renderDistance", 6); p.put("simulationDistance", 5); p.put("maxFps", 260);
                p.put("enableVsync", false); p.put("entityShadows", false); p.put("particles", 2);
                p.put("biomeBlendRadius", 0); p.put("renderClouds", "false");
                MoonweelBridgeMod.applyQuickClientPatch(p);
                toast("Turbo 1000+ FPS uygulandi!");
                return true;
            }
            if (hit(mx, my, cx + fw + 3, fy + 12, fw, 22)) {
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("renderDistance", 10); p.put("simulationDistance", 6); p.put("maxFps", 260);
                p.put("enableVsync", false); p.put("entityShadows", false); p.put("particles", 1);
                p.put("biomeBlendRadius", 1); p.put("renderClouds", "false");
                MoonweelBridgeMod.applyQuickClientPatch(p);
                toast("Ultra PvP profili uygulandi!");
                return true;
            }
            if (hit(mx, my, cx + (fw + 3) * 2, fy + 12, fw, 22)) {
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("renderDistance", 14); p.put("simulationDistance", 8); p.put("maxFps", 260);
                p.put("enableVsync", false); p.put("entityShadows", false); p.put("particles", 0);
                p.put("biomeBlendRadius", 2); p.put("renderClouds", "fast");
                MoonweelBridgeMod.applyQuickClientPatch(p);
                toast("Dengeli profil uygulandi!");
                return true;
            }

            int ty = fy + 44;
            int tw = (cw - 6) / 2;
            if (hit(mx, my, cx, ty + 12, tw, 24)) {
                boolean next = !MoonweelSocialBridge.isWinterSnowEnabled();
                MoonweelSocialBridge.setWinterSnow(next);
                toast("Kar Yagisi " + (next ? "acildi." : "kapatildi."));
                return true;
            }
            if (hit(mx, my, cx + tw + 6, ty + 12, tw, 24)) {
                boolean next = !MoonweelSocialBridge.isShowSelfNametag();
                MoonweelSocialBridge.setShowSelfNametag(next);
                toast("F5 Kendi Adin " + (next ? "acildi." : "kapatildi."));
                return true;
            }
            if (hit(mx, my, cx, ty + 40, tw, 24)) {
                boolean next = !MoonweelSocialBridge.isShowTabBadge();
                MoonweelSocialBridge.setShowTabBadge(next);
                toast("TAB M Rozeti " + (next ? "acildi." : "kapatildi."));
                return true;
            }
            if (hit(mx, my, cx + tw + 6, ty + 40, tw, 24)) {
                boolean next = !MoonweelSocialBridge.isEchoChat();
                MoonweelSocialBridge.setEchoChat(next);
                toast("MC Sohbet Yansitmasi " + (next ? "acildi." : "kapatildi."));
                return true;
            }
        } else if (activeTab == TAB_CHAT) {
            int inpY = cy + ch - 22;
            int sendW = 54;
            int sendX = cx + (cw - sendW);
            if (hit(mx, my, sendX, inpY, sendW, 22)) {
                submitChatDraft();
                return true;
            }
        }

        return super.method_25402(click, doubled);
    }

    @Override
    public boolean method_25404(class_11908 input) {
        int key = input.comp_4795();
        if (key == GLFW.GLFW_KEY_ESCAPE || key == GLFW.GLFW_KEY_RIGHT_SHIFT || key == GLFW.GLFW_KEY_F9) {
            this.method_25419();
            return true;
        }
        if (activeTab == TAB_CHAT) {
            if (key == GLFW.GLFW_KEY_BACKSPACE && chatDraft.length() > 0) {
                chatDraft.deleteCharAt(chatDraft.length() - 1);
                return true;
            }
            if (key == GLFW.GLFW_KEY_ENTER || key == GLFW.GLFW_KEY_KP_ENTER) {
                submitChatDraft();
                return true;
            }
        }
        return super.method_25404(input);
    }

    @Override
    public boolean method_25400(class_11905 input) {
        if (activeTab == TAB_CHAT) {
            String s = input.method_74226();
            if (s != null && !s.isEmpty() && chatDraft.length() < 160) {
                char c = s.charAt(0);
                if (c >= 32 && c != 127) {
                    chatDraft.append(s);
                    return true;
                }
            }
        }
        return super.method_25400(input);
    }

    private static boolean hit(double mx, double my, int x, int y, int w, int h) {
        return mx >= x && mx <= x + w && my >= y && my <= y + h;
    }
}
