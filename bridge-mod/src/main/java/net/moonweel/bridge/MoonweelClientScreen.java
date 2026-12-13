package net.moonweel.bridge;

import net.minecraft.class_10799; // RenderPipelines
import net.minecraft.class_11905; // CharInput
import net.minecraft.class_11908; // KeyInput
import net.minecraft.class_11909; // Click
import net.minecraft.class_1792;  // Item
import net.minecraft.class_1799;  // ItemStack
import net.minecraft.class_2561;  // Text
import net.minecraft.class_2960;  // Identifier
import net.minecraft.class_310;   // MinecraftClient
import net.minecraft.class_327;   // TextRenderer
import net.minecraft.class_332;   // DrawContext
import net.minecraft.class_437;   // Screen
import net.minecraft.class_7923;  // Registries
import org.joml.Matrix3x2fStack;
import org.lwjgl.glfw.GLFW;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Native Moonweel Client v3.0 In-Game Control Center (Right Shift / F9).
 * Renders 100% natively inside Minecraft's OpenGL pipeline in true F11 Exclusive Fullscreen:
 *  - PvP & HUD (+ Drag-and-Drop HUD Editor)
 *  - Gökyüzü (Real HD GPU Thumbnail Gallery + 1-click live swap + Skyboxify/Fog/Snow)
 *  - Spotify (Real GPU Album Cover + Prev/Play-Pause/Next + HUD Corner + 3D Lyrics & Live Sync)
 *  - Atmosfer (Instant Time / Weather / Turbo 1000+ FPS / Nametag / Badge)
 *  - Galeri (Real GPU Screenshot Browser + In-Game Full Preview & Delete)
 *  - Sohbet (Cross-server Moonweel Launcher Global Chat)
 */
public final class MoonweelClientScreen extends class_437 {
    private static final int[] R4 = MoonweelPvpRuntime.R4;
    private static final int[] R6 = MoonweelPvpRuntime.buildInsets(6);
    private static final int[] R8 = MoonweelPvpRuntime.buildInsets(8);

    // Pro obsidian-midnight glassmorphism palette (Lunar/Feather inspired)
    private static final int COL_PANEL_BG     = 0xEE060A14;
    private static final int COL_PANEL_BORDER = 0xFF244572;
    private static final int COL_DIVIDER      = 0xFF172742;
    private static final int COL_CARD_BG      = 0xE20A1221;
    private static final int COL_CARD_BG_HOV  = 0xEE101E36;
    private static final int COL_CARD_BG_ON   = 0xF00E2340;
    private static final int COL_BORDER_IDLE  = 0xFF1C2F4D;
    private static final int COL_BORDER_HOV   = 0xFF336199;
    private static final int COL_BORDER_ON    = 0xFF38BDF8;

    // Distinct jewel-tone accents per tab & per PvP module card
    private static final int[] TAB_ACCENTS = new int[] {
        0xFF38BDF8, // PvP & HUD (Sapphire)
        0xFF22D3EE, // Nişangah (Cyan)
        0xFFA78BFA, // Gökyüzü (Violet)
        0xFF1DB954, // Spotify (Emerald)
        0xFFFBBF24, // Atmosfer (Gold)
        0xFF60A5FA, // Galeri (Azure)
        0xFF34D399  // Sohbet (Mint)
    };

    private static final int[] CARD_ACCENTS = new int[] {
        0xFF34D399, // FPS & Ping (Emerald)
        0xFF38BDF8, // CPS Sayacı (Sky)
        0xFFFBBF24, // Totem & Pearl (Gold)
        0xFFA78BFA, // Zırh Dayanıklılığı (Violet)
        0xFFF472B6, // İksir Süreleri (Pink)
        0xFFFB923C, // Keystrokes (Amber)
        0xFF60A5FA, // Koordinatlar (Azure)
        0xFF2DD4BF, // Toggle Sprint (Teal)
        0xFFFDE047, // Fullbright (Warm Sun)
        0xFF38BDF8  // Optic Zoom (Sapphire)
    };

    private static final int TAB_PVP = 0;
    private static final int TAB_CROSSHAIR = 1;
    private static final int TAB_SKY = 2;
    private static final int TAB_SPOTIFY = 3;
    private static final int TAB_ATMOS = 4;
    private static final int TAB_GALLERY = 5;
    private static final int TAB_CHAT = 6;

    private static final String[] TAB_NAMES = new String[] {
        "PvP & HUD", "Nişangah", "Gökyüzü", "Spotify", "Atmosfer", "Galeri", "Sohbet"
    };

    private static int activeTab = TAB_PVP;
    private static int skyPage = 0;
    private static int galleryPage = 0;

    private static final int MAX_CHAT_LEN = 320;
    private final long openedAtMs = System.currentTimeMillis();
    private long lastFrameNs = 0L;
    private long tabSwitchAtMs = System.currentTimeMillis();
    private float tabIndicatorPos = activeTab;
    private final float[] cardToggleAnim = new float[10];
    private final float[] cardHoverAnim = new float[10];
    private boolean animsInitialized = false;
    private final StringBuilder chatDraft = new StringBuilder();
    private int chatCursor = 0;
    private int chatScroll = 0;
    private boolean chatSelectAll = false;
    private MoonweelClientBridge.ShotItem previewShot = null;
    private String capturingKeybind = null; // "menu" | "zoom" | "hud"
    private String feedbackToast = "";
    private long feedbackUntilMs = 0L;

    public boolean isCapturingKeybind() {
        return capturingKeybind != null;
    }

    // Local optimistic UI mirrors for instant Spotify/Lyrics feedback before next poll tick
    private Boolean optHudOn = null;
    private String optHudCorner = null;
    private Boolean optLyricsOn = null;
    private String optLyricsMode = null;
    private String optLyricsPos = null;
    private Long optLyricsOffset = null;
    private long optAppliedAtMs = 0L;

    private static final class ModuleCard {
        final String id;
        final String title;
        final String subtitle;
        final boolean isWidget;
        final String iconItemId;

        ModuleCard(String id, String title, String subtitle, boolean isWidget, String iconItemId) {
            this.id = id;
            this.title = title;
            this.subtitle = subtitle;
            this.isWidget = isWidget;
            this.iconItemId = iconItemId;
        }
    }

    private static final ModuleCard[] PVP_CARDS = new ModuleCard[] {
        new ModuleCard("fps", "FPS & Ping", "Canlı kare hızı ve gecikme", true, "emerald"),
        new ModuleCard("cps", "CPS Sayacı", "Sol ve sağ tıklama hızı", true, "diamond_sword"),
        new ModuleCard("pvp", "Totem & Pearl", "3D ikonlu PvP envanter sayacı", true, "totem_of_undying"),
        new ModuleCard("armor", "Zırh Dayanıklılığı", "Anlık zırh canı ve barı", true, "netherite_chestplate"),
        new ModuleCard("potions", "İksir Süreleri", "Aktif efekt geri sayımları", true, "experience_bottle"),
        new ModuleCard("keystrokes", "Keystrokes", "WASD + LMB/RMB + Space", true, "redstone_lamp"),
        new ModuleCard("coords", "Koordinatlar", "XYZ konum ve pusula yönü", true, "compass"),
        new ModuleCard("toggleSprint", "Toggle Sprint", "Tek tuşla sürekli koşma", false, "netherite_boots"),
        new ModuleCard("fullbright", "Fullbright", "Karanlıkta tam aydınlık", false, "glowstone"),
        new ModuleCard("zoom", "Optic Zoom (C)", "C tuşu ile akıcı yakınlaştırma", false, "spyglass")
    };

    private static final class_1799[] pvpCardStacks = new class_1799[PVP_CARDS.length];
    private static final class_1799[] fpsCardStacks = new class_1799[3];
    private static boolean pvpCardStacksResolved = false;

    private static final String[][] FPS_CARDS = new String[][] {
        { "turbo-fps", "Ultra FPS Boost", "6 Ch · 0 Gölge · Max", "MAX FPS", "nether_star" },
        { "ultra-fps", "Ultra PvP", "10 Ch · Net PvP", "NET PVP", "end_crystal" },
        { "balanced", "Dengeli SMP", "14 Ch · Kalite", "KALİTE", "emerald" }
    };

    private static void ensureCardIconsResolved() {
        if (pvpCardStacksResolved) return;
        pvpCardStacksResolved = true;
        for (int i = 0; i < PVP_CARDS.length; i++) {
            try {
                class_1792 item = class_7923.field_41178.method_63535(class_2960.method_60655("minecraft", PVP_CARDS[i].iconItemId));
                if (item != null) pvpCardStacks[i] = new class_1799(item);
            } catch (Throwable ignored) {}
        }
        for (int i = 0; i < FPS_CARDS.length; i++) {
            try {
                class_1792 item = class_7923.field_41178.method_63535(class_2960.method_60655("minecraft", FPS_CARDS[i][4]));
                if (item != null) fpsCardStacks[i] = new class_1799(item);
            } catch (Throwable ignored) {}
        }
    }

    private static final int[] TIME_ACCENTS = new int[] {
        0xFF34D399, // Sunucu
        0xFFF472B6, // Şafak
        0xFF38BDF8, // Gündüz
        0xFFFACC15, // Öğle
        0xFFFB923C, // Batım
        0xFF818CF8  // Gece
    };

    private static final int[] WEATHER_ACCENTS = new int[] {
        0xFF34D399, // Sunucu
        0xFF38BDF8, // Açık
        0xFF60A5FA, // Yağmur
        0xFFC084FC  // Fırtına
    };

    private static final String[][] TIME_OPTIONS = new String[][] {
        { "server", "Sunucu" },
        { "sunrise", "Şafak" },
        { "day", "Gündüz" },
        { "noon", "Öğle" },
        { "sunset", "Batım" },
        { "night", "Gece" }
    };

    private static final String[][] WEATHER_OPTIONS = new String[][] {
        { "server", "Sunucu" },
        { "clear", "Açık" },
        { "rain", "Yağmur" },
        { "thunder", "Fırtına" }
    };

    private static final String[][] CORNERS = new String[][] {
        { "top-right", "Sağ Üst" },
        { "top-left", "Sol Üst" },
        { "bottom-left", "Sol Alt" },
        { "bottom-right", "Sağ Alt" }
    };

    private static final String[][] LYRICS_POS = new String[][] {
        { "side", "Yanında" },
        { "front", "Önünde" },
        { "sky", "Gökyüzü" }
    };

    private final class_437 parentScreen;

    public MoonweelClientScreen() {
        this(null);
    }

    public MoonweelClientScreen(class_437 parentScreen) {
        super(class_2561.method_43470("Moonweel Client"));
        this.parentScreen = parentScreen;
    }

    @Override
    public boolean method_25421() {
        return false;
    }

    @Override
    public void method_25420(class_332 ctx, int mouseX, int mouseY, float delta) {
        // Lightweight translucent dim without heavy multi-pass Gaussian blur
        ctx.method_25294(0, 0, this.field_22789, this.field_22790, parentScreen != null ? 0xC8030712 : 0x62030712);
    }

    @Override
    public void method_25419() {
        MoonweelHudConfig.save();
        class_310 mc = class_310.method_1551();
        if (mc != null) mc.method_1507(parentScreen);
    }

    /** Sleek Lunar/Feather-proportioned responsive UI scale so F9 stays compact & centered even on GUI Scale 3/4. */
    private float uiScale() {
        float sx = (this.field_22789 * 0.65f) / 526.0f;
        float sy = (this.field_22790 * 0.71f) / 318.0f;
        return Math.max(0.50f, Math.min(1.0f, Math.min(sx, sy)));
    }

    private double toLocalX(double sx) {
        float s = uiScale();
        return (sx - this.field_22789 * 0.5) / s + this.field_22789 * 0.5;
    }

    private double toLocalY(double sy) {
        float s = uiScale();
        return (sy - this.field_22790 * 0.5) / s + this.field_22790 * 0.5;
    }

    private int panelW() { return 526; }
    private int panelH() { return 318; }
    private int panelX() { return (this.field_22789 - 526) / 2; }
    private int panelY() { return (this.field_22790 - 318) / 2; }
    private int headerH() { return 40; }
    private int railW() { return 104; }

    private void toast(String msg) {
        feedbackToast = msg;
        feedbackUntilMs = System.currentTimeMillis() + 2600L;
    }

    private static void drawSoftGlow(class_332 ctx, class_2960 glowTex, int cx, int cy, int w, int h, int rgb, int alpha) {
        if (glowTex == null || alpha <= 2 || w <= 0 || h <= 0) return;
        int a = Math.max(0, Math.min(255, alpha));
        ctx.method_25291(class_10799.field_56883, glowTex, cx - w / 2, cy - h / 2, 0f, 0f, w, h, w, h, (a << 24) | (rgb & 0x00FFFFFF));
    }

    private static int mixRgb(int c1, int c2, float t) {
        float k = Math.max(0f, Math.min(1f, t));
        int r = Math.round(((c1 >> 16) & 0xFF) * (1f - k) + ((c2 >> 16) & 0xFF) * k);
        int g = Math.round(((c1 >> 8) & 0xFF) * (1f - k) + ((c2 >> 8) & 0xFF) * k);
        int b = Math.round((c1 & 0xFF) * (1f - k) + (c2 & 0xFF) * k);
        return (r << 16) | (g << 8) | b;
    }

    @Override
    public void method_25394(class_332 ctx, int rawMouseX, int rawMouseY, float delta) {
        Matrix3x2fStack safeStack = ctx.method_51448();
        int safeDepth0 = MoonweelSafeRender.depth(safeStack);
        try {
            renderClientPanel(ctx, rawMouseX, rawMouseY, delta);
        } catch (Throwable ignored) {
            MoonweelSafeRender.unwindTo(safeStack, safeDepth0);
        }
    }

    private void renderClientPanel(class_332 ctx, int rawMouseX, int rawMouseY, float delta) {
        this.method_25420(ctx, rawMouseX, rawMouseY, delta);
        class_310 mc = class_310.method_1551();
        if (mc == null) return;
        class_327 font = mc.field_1772;
        class_2960 glowTex = MoonweelClientBridge.getOrLoadFxGlow(mc);

        long nowMs = System.currentTimeMillis();
        long nowNs = System.nanoTime();
        float dt = lastFrameNs == 0L ? 0.016f : Math.min(0.08f, (nowNs - lastFrameNs) / 1_000_000_000.0f);
        lastFrameNs = nowNs;

        if (!animsInitialized) {
            animsInitialized = true;
            tabIndicatorPos = activeTab;
            for (int i = 0; i < PVP_CARDS.length; i++) {
                cardToggleAnim[i] = isCardEnabled(PVP_CARDS[i]) ? 1.0f : 0.0f;
            }
        }
        float animRate = 1.0f - (float) Math.exp(-dt * 18.0f);
        tabIndicatorPos += (activeTab - tabIndicatorPos) * animRate;

        float uis = uiScale();
        int mouseX = (int) Math.round(toLocalX(rawMouseX));
        int mouseY = (int) Math.round(toLocalY(rawMouseY));

        float elapsed = Math.min(1.0f, (nowMs - openedAtMs) / 155.0f);
        float ease = 1.0f - (float) Math.pow(1.0 - elapsed, 3.0);
        float scale = uis * (0.94f + 0.06f * ease);

        int pw = panelW();
        int ph = panelH();
        int px = panelX();
        int py = panelY();
        int headerH = headerH();
        int railW = railW();
        int curTabAccent = TAB_ACCENTS[Math.max(0, Math.min(TAB_ACCENTS.length - 1, activeTab))];

        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        if (Math.abs(scale - 1.0f) > 0.001f) {
            float pivX = this.field_22789 * 0.5f;
            float pivY = this.field_22790 * 0.5f;
            mats.translate(pivX, pivY);
            mats.scale(scale, scale);
            mats.translate(-pivX, -pivY);
        }

        // Layered floating shadow + subtle outer luminous sapphire aura
        drawSoftGlow(ctx, glowTex, px + pw / 2, py + ph / 2, pw + 90, ph + 80, curTabAccent, 30);
        MoonweelPvpRuntime.fillRounded(ctx, px - 5, py - 4, pw + 10, ph + 11, R8, 0x38000000);
        MoonweelPvpRuntime.fillRounded(ctx, px - 2, py - 1, pw + 4, ph + 5, R8, 0x5E000000);
        MoonweelPvpRuntime.fillRounded(ctx, px, py, pw, ph, R8, COL_PANEL_BG);

        // Dual ambient interior glass reflections (subtle top-left cyan + bottom-right violet depth)
        ctx.method_25296(px + 6, py + 2, px + pw - 6, py + headerH, 0x220F2749, 0x08070C17);
        drawSoftGlow(ctx, glowTex, px + 95, py + 58, 220, 130, curTabAccent, 24);
        drawSoftGlow(ctx, glowTex, px + pw - 85, py + ph - 55, 210, 120, 0x818CF8, 20);
        ctx.method_25296(px + 6, py + ph - 48, px + pw - 6, py + ph - 2, 0x00070C17, 0x260A162D);

        // Crisp 1px specular glass top edge + uniform outer border
        ctx.method_25294(px + 10, py + 1, px + pw - 10, py + 2, 0x24FFFFFF);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, px, py, pw, ph, R8, COL_PANEL_BORDER);

        // Header bar (40px) with soft glowing divider
        ctx.method_25294(px + 1, py + headerH, px + pw - 1, py + headerH + 1, COL_DIVIDER);
        ctx.method_25294(px + 10, py + headerH, px + railW - 4, py + headerH + 1, (curTabAccent & 0x00FFFFFF) | 0x55000000);

        // Real GPU Moonweel Crest Logo inside glowing pedestal
        drawSoftGlow(ctx, glowTex, px + 24, py + 20, 44, 44, 0x38BDF8, 42);
        MoonweelPvpRuntime.fillRounded(ctx, px + 12, py + 8, 24, 24, R6, 0xFF0C1D3A);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, px + 12, py + 8, 24, 24, R6, 0xFF3373B3);
        class_2960 logoTex = MoonweelClientBridge.getOrLoadBrandLogo(mc);
        if (logoTex != null) {
            ctx.method_70845(logoTex, px + 15, py + 11, px + 33, py + 29, 0f, 1f, 0f, 1f);
        } else {
            ctx.method_51433(font, "M", px + 21, py + 16, 0xFF38BDF8, true);
        }

        ctx.method_51433(font, "MOONWEEL", px + 42, py + 10, 0xFFFFFFFF, true);
        int mwW = font.method_1727("MOONWEEL");
        ctx.method_51433(font, "CLIENT", px + 46 + mwW, py + 10, 0xFF38BDF8, true);
        // Sleek glowing version badge
        int verX = px + 46 + mwW + font.method_1727("CLIENT") + 6;
        MoonweelPvpRuntime.fillRounded(ctx, verX, py + 9, 26, 11, R4, 0xFF0F264A);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, verX, py + 9, 26, 11, R4, 0xFF38BDF8);
        mats.pushMatrix();
        mats.translate(verX + 4.5f, py + 11.5f);
        mats.scale(0.68f, 0.68f);
        ctx.method_51433(font, "v3.0", 0, 0, 0xFFBAE6FD, false);
        mats.popMatrix();
        ctx.method_51433(font, "Native PvP & HD Gökyüzü Motoru", px + 42, py + 23, 0xFF7B8FA8, false);

        // Live FPS & Ping pill + Electric Ultra FPS Boost button + HUD Düzenle CTA
        int fpsVal = MoonweelPvpRuntime.getCachedFps();
        int pingVal = MoonweelPvpRuntime.getCachedPing();
        String activeFps = MoonweelBridgeMod.detectActiveFpsPreset();
        boolean turboOn = "turbo-fps".equals(activeFps);

        int hudBtnW = 82;
        int hudBtnX = px + pw - hudBtnW - 34;
        int boostBtnW = 92;
        int boostBtnX = hudBtnX - boostBtnW - 6;

        String statTxt = fpsVal + " FPS" + (pingVal > 0 ? (" · " + pingVal + "ms") : "");
        int statW = font.method_1727(statTxt) + 18;
        int statX = boostBtnX - statW - 6;
        if (statX > verX + 28) {
            MoonweelPvpRuntime.fillRounded(ctx, statX, py + 10, statW, 20, R4, 0xE6091426);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, statX, py + 10, statW, 20, R4, turboOn ? 0xFF2B6FA8 : COL_BORDER_IDLE);
            int dotCol = turboOn ? 0x38BDF8 : 0x34D399;
            drawSoftGlow(ctx, glowTex, statX + 8, py + 20, 12, 12, dotCol, 130);
            ctx.method_25294(statX + 6, py + 18, statX + 9, py + 21, 0xFF000000 | dotCol);
            ctx.method_51433(font, statTxt, statX + 13, py + 16, 0xFFE2E8F0, false);
        }

        // 1-Click Ultra FPS Boost Electric Gradient Button
        int boostBtnY = py + 10;
        boolean boostHov = hit(mouseX, mouseY, boostBtnX, boostBtnY, boostBtnW, 20);
        if (turboOn) {
            drawSoftGlow(ctx, glowTex, boostBtnX + boostBtnW / 2, boostBtnY + 10, boostBtnW + 24, 34, 0x38BDF8, boostHov ? 92 : 64);
            MoonweelPvpRuntime.fillRounded(ctx, boostBtnX, boostBtnY, boostBtnW, 20, R4, boostHov ? 0xFF0EA5E9 : 0xFF0284C7);
            ctx.method_25296(boostBtnX + 3, boostBtnY + 1, boostBtnX + boostBtnW - 3, boostBtnY + 11, 0x45FFFFFF, 0x00FFFFFF);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, boostBtnX, boostBtnY, boostBtnW, 20, R4, 0xFF7DD3FC);
        } else {
            MoonweelPvpRuntime.fillRounded(ctx, boostBtnX, boostBtnY, boostBtnW, 20, R4, boostHov ? 0xFF13294B : 0xE60B1528);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, boostBtnX, boostBtnY, boostBtnW, 20, R4, boostHov ? 0xFF38BDF8 : COL_BORDER_IDLE);
        }
        String boostLbl = turboOn ? "⚡ FPS: AÇIK" : "⚡ FPS Boost";
        String boostClip = font.method_27523(boostLbl, boostBtnW - 6);
        int blw = font.method_1727(boostClip);
        ctx.method_51433(font, boostClip, boostBtnX + (boostBtnW - blw) / 2, boostBtnY + 6, turboOn ? 0xFFFFFFFF : 0xFF7DD3FC, true);

        // Header secondary CTA: HUD Düzenle
        int hudBtnY = py + 10;
        boolean hudHov = hit(mouseX, mouseY, hudBtnX, hudBtnY, hudBtnW, 20);
        MoonweelPvpRuntime.fillRounded(ctx, hudBtnX, hudBtnY, hudBtnW, 20, R4, hudHov ? 0xFF173157 : 0xE80E1E38);
        ctx.method_25296(hudBtnX + 3, hudBtnY + 1, hudBtnX + hudBtnW - 3, hudBtnY + 10, 0x16FFFFFF, 0x00FFFFFF);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, hudBtnX, hudBtnY, hudBtnW, 20, R4, hudHov ? 0xFF7DD3FC : 0xFF2B598C);
        int hlw = font.method_1727("HUD Düzenle");
        ctx.method_51433(font, "HUD Düzenle", hudBtnX + (hudBtnW - hlw) / 2, hudBtnY + 6, 0xFFE0F2FE, true);

        // Close X
        int closeX = px + pw - 26;
        int closeY = py + 10;
        boolean closeHov = hit(mouseX, mouseY, closeX, closeY, 20, 20);
        MoonweelPvpRuntime.fillRounded(ctx, closeX, closeY, 20, 20, R4, closeHov ? 0xFFBE123C : 0xE60D1628);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, closeX, closeY, 20, 20, R4, closeHov ? 0xFFFDA4AF : COL_BORDER_IDLE);
        ctx.method_51433(font, "×", closeX + 7, closeY + 6, closeHov ? 0xFFFFFFFF : 0xFF94A3B8, false);

        // Left navigation rail (104px) with frosted sidebar backdrop & smoothly gliding active pill!
        int bodyY = py + headerH + 1;
        int bodyH = ph - headerH - 22;
        ctx.method_25296(px + 1, bodyY, px + railW, bodyY + bodyH, 0x52040812, 0x6603060E);
        ctx.method_25294(px + railW, bodyY, px + railW + 1, bodyY + bodyH, COL_DIVIDER);

        // Gliding active tab pill background behind the 7 rail buttons
        int glideY = bodyY + 6 + Math.round(tabIndicatorPos * 24.0f);
        int glideBg = 0xE8000000 | mixRgb(0x0B1528, curTabAccent & 0x00FFFFFF, 0.22f);
        int glideBorder = 0xCC000000 | mixRgb(0x23446E, curTabAccent & 0x00FFFFFF, 0.65f);
        drawSoftGlow(ctx, glowTex, px + 8 + (railW - 16) / 2, glideY + 10, railW + 4, 30, curTabAccent, 34);
        MoonweelPvpRuntime.fillRounded(ctx, px + 8, glideY, railW - 16, 21, R4, glideBg);
        ctx.method_25296(px + 11, glideY + 1, px + railW - 11, glideY + 10, 0x18FFFFFF, 0x00FFFFFF);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, px + 8, glideY, railW - 16, 21, R4, glideBorder);
        ctx.method_25294(px + 10, glideY + 4, px + 12, glideY + 17, curTabAccent);

        boolean spotifyPlaying = MoonweelNativeOverlay.getUiMediaView(mc).playing;
        for (int t = 0; t < TAB_NAMES.length; t++) {
            drawTabButton(ctx, font, glowTex, t, px + 8, bodyY + 6 + t * 24, railW - 16, 21, TAB_NAMES[t], activeTab == t, spotifyPlaying, mouseX, mouseY);
        }

        // Live active launcher card on rail bottom with pulsing emerald halo
        int activeLaunchers = Math.max(1, MoonweelSocialBridge.getActiveCount());
        int pillY = bodyY + bodyH - 33;
        MoonweelPvpRuntime.fillRounded(ctx, px + 8, pillY, railW - 16, 26, R6, 0xE80A1527);
        ctx.method_25296(px + 11, pillY + 1, px + railW - 11, pillY + 12, 0x1234D399, 0x000A1527);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, px + 8, pillY, railW - 16, 26, R6, 0xFF1F3B5C);
        float livePulse = 0.55f + 0.45f * (float) Math.sin(nowMs * 0.004);
        drawSoftGlow(ctx, glowTex, px + 16, pillY + 9, 14, 14, 0x34D399, Math.round(livePulse * 145f));
        ctx.method_25294(px + 14, pillY + 7, px + 18, pillY + 11, 0xFF34D399);
        ctx.method_51433(font, activeLaunchers + " Aktif", px + 22, pillY + 5, 0xFFF1F5F9, true);
        ctx.method_51433(font, "Moonweel Client", px + 14, pillY + 16, 0xFF64748B, false);

        // Main content region with snappy 115ms slide-in transition when switching tabs
        int cx = px + railW + 11;
        int cy = bodyY + 8;
        int cw = pw - railW - 22;
        int ch = bodyH - 14;
        float tabT = Math.min(1.0f, (nowMs - tabSwitchAtMs) / 115.0f);
        float tabSlide = (float) Math.pow(1.0 - tabT, 3.0) * 6.0f; // 6px -> 0px settle so final hitboxes match 100%

        mats.pushMatrix();
        if (tabSlide > 0.05f) mats.translate(0f, tabSlide);
        switch (activeTab) {
            case TAB_PVP -> renderPvpTab(ctx, font, glowTex, cx, cy, cw, ch, mouseX, mouseY, animRate);
            case TAB_CROSSHAIR -> renderCrosshairTab(ctx, font, cx, cy, cw, ch, mouseX, mouseY);
            case TAB_SKY -> renderSkyTab(ctx, mc, font, cx, cy, cw, ch, mouseX, mouseY);
            case TAB_SPOTIFY -> renderSpotifyTab(ctx, mc, font, cx, cy, cw, ch, mouseX, mouseY);
            case TAB_ATMOS -> renderAtmosTab(ctx, mc, font, cx, cy, cw, ch, mouseX, mouseY);
            case TAB_GALLERY -> renderGalleryTab(ctx, mc, font, cx, cy, cw, ch, mouseX, mouseY);
            default -> renderChatTab(ctx, font, cx, cy, cw, ch, mouseX, mouseY);
        }
        mats.popMatrix();

        // Footer bar
        int footY = py + ph - 20;
        ctx.method_25294(px + 1, footY, px + pw - 1, footY + 1, COL_DIVIDER);
        String foot;
        int footCol;
        if (capturingKeybind != null) {
            foot = "Yeni tuşa bas  ·  Sıfırla / Kaldır: ESC";
            footCol = 0xFFFBBF24;
        } else if (nowMs < feedbackUntilMs) {
            foot = feedbackToast;
            footCol = curTabAccent;
        } else {
            String mk = MoonweelHudConfig.keyName(MoonweelHudConfig.menuKeyCode);
            String menuHint = MoonweelHudConfig.menuKeyCode == GLFW.GLFW_KEY_F9 ? "Sağ Shift / F9" : mk;
            if (MoonweelHudConfig.zoomKeyCode > 0) {
                String zk = MoonweelHudConfig.keyName(MoonweelHudConfig.zoomKeyCode);
                foot = menuHint + ": Menü  ·  " + zk + ": Optic Zoom  ·  ESC: Kapat";
            } else {
                foot = menuHint + ": Menü  ·  ESC: Kapat";
            }
            footCol = 0xFF64748B;
        }
        ctx.method_51433(font, foot, px + 12, footY + 6, footCol, false);

        mats.popMatrix();
    }

    private void drawTabButton(class_332 ctx, class_327 font, class_2960 glowTex, int tabIdx, int x, int y, int w, int h, String label, boolean active, boolean spotifyPlaying, int mx, int my) {
        boolean hov = hit(mx, my, x, y, w, h);
        int tabAcc = TAB_ACCENTS[Math.max(0, Math.min(TAB_ACCENTS.length - 1, tabIdx))];
        if (!active && hov) {
            MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, 0xCC0D1A2F);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R4, COL_BORDER_IDLE);
        }
        int iconCol = active ? tabAcc : (tabIdx == TAB_SPOTIFY && spotifyPlaying ? 0xFF1DB954 : (tabIdx == TAB_CROSSHAIR && MoonweelHudConfig.crosshairEnabled ? 0xFF22D3EE : (hov ? 0xFFE2E8F0 : 0xFF64748B)));
        if (active) {
            drawSoftGlow(ctx, glowTex, x + 12, y + h / 2, 18, 18, tabAcc, 72);
        }
        drawTabIcon(ctx, tabIdx, x + 8, y + (h - 9) / 2, iconCol);
        ctx.method_51433(font, label, x + 22, y + (h - 8) / 2, active ? 0xFFFFFFFF : (hov ? 0xFFE2E8F0 : 0xFF94A3B8), active);
        if (tabIdx == TAB_SPOTIFY && spotifyPlaying) {
            ctx.method_25294(x + w - 6, y + (h - 3) / 2, x + w - 3, y + (h - 3) / 2 + 3, 0xFF1DB954);
        } else if (tabIdx == TAB_CROSSHAIR && MoonweelHudConfig.crosshairEnabled) {
            ctx.method_25294(x + w - 6, y + (h - 3) / 2, x + w - 3, y + (h - 3) / 2 + 3, 0xFF22D3EE);
        } else if (tabIdx == TAB_ATMOS && "turbo-fps".equals(MoonweelBridgeMod.detectActiveFpsPreset())) {
            ctx.method_25294(x + w - 6, y + (h - 3) / 2, x + w - 3, y + (h - 3) / 2 + 3, 0xFFFBBF24);
        }
    }

    /** Crisp 9x9 minimalist pixel-vector icons for the F9 navigation rail. */
    private static void drawTabIcon(class_332 ctx, int tabIdx, int x, int y, int col) {
        switch (tabIdx) {
            case TAB_PVP -> { // 4-tile HUD grid
                ctx.method_25294(x + 1, y + 1, x + 4, y + 4, col);
                ctx.method_25294(x + 5, y + 1, x + 8, y + 4, col);
                ctx.method_25294(x + 1, y + 5, x + 4, y + 8, col);
                ctx.method_25294(x + 5, y + 5, x + 8, y + 8, col);
            }
            case TAB_CROSSHAIR -> { // Tactical Crosshair
                ctx.method_25294(x + 4, y, x + 5, y + 3, col);
                ctx.method_25294(x + 4, y + 6, x + 5, y + 9, col);
                ctx.method_25294(x, y + 4, x + 3, y + 5, col);
                ctx.method_25294(x + 6, y + 4, x + 9, y + 5, col);
                ctx.method_25294(x + 4, y + 4, x + 5, y + 5, 0xFFFFFFFF);
            }
            case TAB_SKY -> { // Clean crescent moon + 1px dots (no 4-point star)
                ctx.method_25294(x + 2, y + 1, x + 6, y + 2, col);
                ctx.method_25294(x + 1, y + 2, x + 3, y + 7, col);
                ctx.method_25294(x + 2, y + 7, x + 6, y + 8, col);
                ctx.method_25294(x + 7, y + 2, x + 8, y + 3, 0xFFFDE68A);
                ctx.method_25294(x + 6, y + 4, x + 7, y + 5, 0xFFBAE6FD);
            }
            case TAB_SPOTIFY -> { // Music note
                ctx.method_25294(x + 3, y + 1, x + 8, y + 2, col);
                ctx.method_25294(x + 3, y + 2, x + 4, y + 7, col);
                ctx.method_25294(x + 7, y + 2, x + 8, y + 6, col);
                ctx.method_25294(x + 1, y + 6, x + 4, y + 8, col);
                ctx.method_25294(x + 5, y + 5, x + 8, y + 7, col);
            }
            case TAB_ATMOS -> { // Sun / Atmosphere
                ctx.method_25294(x + 3, y + 3, x + 6, y + 6, col);
                ctx.method_25294(x + 4, y, x + 5, y + 2, col);
                ctx.method_25294(x + 4, y + 7, x + 5, y + 9, col);
                ctx.method_25294(x, y + 4, x + 2, y + 5, col);
                ctx.method_25294(x + 7, y + 4, x + 9, y + 5, col);
            }
            case TAB_GALLERY -> { // Photo frame
                ctx.method_25294(x, y + 1, x + 9, y + 2, col);
                ctx.method_25294(x, y + 7, x + 9, y + 8, col);
                ctx.method_25294(x, y + 2, x + 1, y + 7, col);
                ctx.method_25294(x + 8, y + 2, x + 9, y + 7, col);
                ctx.method_25294(x + 2, y + 5, x + 4, y + 7, col);
                ctx.method_25294(x + 4, y + 4, x + 7, y + 7, col);
            }
            default -> { // Chat bubble
                ctx.method_25294(x + 1, y + 1, x + 8, y + 2, col);
                ctx.method_25294(x, y + 2, x + 9, y + 6, col);
                ctx.method_25294(x + 2, y + 6, x + 8, y + 7, col);
                ctx.method_25294(x + 2, y + 7, x + 4, y + 8, col);
            }
        }
    }

    // ==================== TAB 1: PVP & HUD ====================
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
                toast(card.title + (s.enabled ? " açıldı." : " kapatıldı."));
            }
            return;
        }
        switch (card.id) {
            case "toggleSprint" -> {
                MoonweelHudConfig.toggleSprint = !MoonweelHudConfig.toggleSprint;
                MoonweelHudConfig.save();
                toast("Toggle Sprint " + (MoonweelHudConfig.toggleSprint ? "açıldı." : "kapatıldı."));
            }
            case "fullbright" -> {
                MoonweelHudConfig.fullbright = !MoonweelHudConfig.fullbright;
                MoonweelHudConfig.save();
                toast("Fullbright " + (MoonweelHudConfig.fullbright ? "açıldı." : "kapatıldı."));
            }
            case "zoom" -> {
                MoonweelHudConfig.zoomEnabled = !MoonweelHudConfig.zoomEnabled;
                MoonweelHudConfig.save();
                toast("Optic Zoom " + (MoonweelHudConfig.zoomEnabled
                        ? "açıldı (" + MoonweelHudConfig.keyName(MoonweelHudConfig.zoomKeyCode) + " tuşu)."
                        : "kapatıldı."));
            }
        }
    }

    private void renderPvpTab(class_332 ctx, class_327 font, class_2960 glowTex, int x, int y, int w, int h, int mx, int my, float animRate) {
        ensureCardIconsResolved();
        int cols = 2, gapX = 7;
        int gapY = h < 215 ? 3 : 4;
        int cardW = (w - gapX) / cols;
        int cardH = Math.min(35, Math.max(24, (h - 38 - gapY * 5) / 5));

        for (int i = 0; i < PVP_CARDS.length; i++) {
            ModuleCard c = PVP_CARDS[i];
            int bx = x + (i % cols) * (cardW + gapX);
            int by = y + (i / cols) * (cardH + gapY);
            boolean isZoomCard = "zoom".equals(c.id);
            int accent = CARD_ACCENTS[i % CARD_ACCENTS.length];
            int accRgb = accent & 0x00FFFFFF;

            boolean on = isCardEnabled(c);
            boolean hov = hit(mx, my, bx, by, cardW, cardH);
            cardToggleAnim[i] += ((on ? 1.0f : 0.0f) - cardToggleAnim[i]) * animRate;
            cardHoverAnim[i] += ((hov ? 1.0f : 0.0f) - cardHoverAnim[i]) * animRate;
            float tOn = cardToggleAnim[i];
            float tHov = cardHoverAnim[i];

            // Color-coded glass card fill + subtle top highlight sheen + left accent bar when enabled
            int baseRgb = mixRgb(0x0A1221, mixRgb(0x0C1A30, accRgb, 0.14f), tOn);
            int bgRgb = mixRgb(baseRgb, mixRgb(0x13223B, accRgb, 0.18f), tHov * 0.65f);
            int borderIdleRgb = mixRgb(0x1B2E4B, 0x336099, tHov);
            int borderOnRgb = mixRgb(mixRgb(0x234A78, accRgb, 0.72f), mixRgb(0xFFFFFF, accRgb, 0.45f), tHov * 0.55f);
            int border = 0xFF000000 | mixRgb(borderIdleRgb, borderOnRgb, tOn);

            MoonweelPvpRuntime.fillRounded(ctx, bx, by, cardW, cardH, R6, 0xEB000000 | bgRgb);
            if (tOn > 0.05f) {
                int washA = Math.round(tOn * 28f);
                ctx.method_25296(bx + 3, by + 1, bx + cardW - 3, by + cardH / 2 + 2, (washA << 24) | accRgb, 0x00000000 | accRgb);
                // Crisp 2px glowing vertical accent ribbon on left edge
                int barA = Math.round(tOn * 235f);
                ctx.method_25294(bx + 1, by + 6, bx + 3, by + cardH - 6, (barA << 24) | accRgb);
            }
            MoonweelPvpRuntime.drawRoundedBorder(ctx, bx, by, cardW, cardH, R6, border);

            // Crisp 3D Minecraft Item Icon Pedestal with luminous jewel-tone halo when ON
            int iconBox = Math.min(22, cardH - 6);
            int ix = bx + 7;
            int iy = by + (cardH - iconBox) / 2;
            if (tOn > 0.08f) {
                drawSoftGlow(ctx, glowTex, ix + iconBox / 2, iy + iconBox / 2, iconBox + 14, iconBox + 14, accRgb, Math.round(tOn * 74f));
            }
            int pedBg = 0xFF000000 | mixRgb(0x0F1A2E, mixRgb(0x0D1E38, accRgb, 0.24f), tOn);
            int pedBorder = 0xFF000000 | mixRgb(0x1D3252, mixRgb(0x234A78, accRgb, 0.75f), tOn);
            MoonweelPvpRuntime.fillRounded(ctx, ix, iy, iconBox, iconBox, R4, pedBg);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, ix, iy, iconBox, iconBox, R4, pedBorder);
            class_1799 st = pvpCardStacks[i];
            if (st != null) {
                float sc = Math.min(1.0f, (iconBox - 4) / 16.0f);
                float off = (iconBox - 16.0f * sc) * 0.5f;
                Matrix3x2fStack im = ctx.method_51448();
                im.pushMatrix();
                im.translate(ix + off, iy + off);
                im.scale(sc, sc);
                ctx.method_51427(st, 0, 0);
                im.popMatrix();
            }

            String title = isZoomCard ? "Optic Zoom" : c.title;
            String subtitle = isZoomCard ? "Akıcı yakınlaştırma" : c.subtitle;

            int textX = ix + iconBox + 6;
            int titleY = cardH >= 32 ? by + 7 : by + 4;
            int rightReserve = isZoomCard ? 74 : 36;
            int titleMaxW = Math.max(40, cardW - (textX - bx) - rightReserve);
            int titleCol = 0xFF000000 | mixRgb(0xCBD5E1, 0xFFFFFF, Math.max(tOn, tHov));
            ctx.method_51433(font, font.method_27523(title, titleMaxW), textX, titleY, titleCol, true);

            if (cardH >= 28) {
                Matrix3x2fStack mats = ctx.method_51448();
                mats.pushMatrix();
                mats.translate(textX, titleY + 13);
                mats.scale(0.72f, 0.72f);
                int subMax = (int) ((cardW - (textX - bx) - rightReserve) / 0.72f);
                String clippedSub = font.method_27523(subtitle, Math.max(36, subMax));
                int subCol = 0xFF000000 | mixRgb(0x64748B, mixRgb(0xCBD5E1, accRgb, 0.45f), tOn);
                ctx.method_51433(font, clippedSub, 0, 0, subCol, false);
                mats.popMatrix();
            }

            // Direct clickable Zoom Keybind pill on Optic Zoom card
            if (isZoomCard) {
                boolean listeningZoom = "zoom".equals(capturingKeybind);
                String zkTxt = listeningZoom ? "Bas..." : MoonweelHudConfig.keyName(MoonweelHudConfig.zoomKeyCode);
                int zkW = Math.min(48, Math.max(22, font.method_1727(zkTxt) + 10));
                int zkX = bx + cardW - 35 - zkW;
                int zkY = by + (cardH - 16) / 2;
                boolean zkHov = hit(mx, my, zkX, zkY, zkW, 16);
                MoonweelPvpRuntime.fillRounded(ctx, zkX, zkY, zkW, 16, R4, listeningZoom ? 0xFFB45309 : (zkHov ? 0xFF1D4ED8 : 0xFF0E213E));
                MoonweelPvpRuntime.drawRoundedBorder(ctx, zkX, zkY, zkW, 16, R4, listeningZoom ? 0xFFFBBF24 : 0xCC38BDF8);
                String zClip = font.method_27523(zkTxt, zkW - 6);
                int ztw = font.method_1727(zClip);
                ctx.method_51433(font, zClip, zkX + (zkW - ztw) / 2, zkY + 4, listeningZoom ? 0xFFFFFFFF : 0xFFBAE6FD, true);
            }

            // Smooth animated sliding toggle switch with colored halo
            int swX = bx + cardW - 31;
            int swY = by + (cardH - 12) / 2;
            if (tOn > 0.1f) {
                drawSoftGlow(ctx, glowTex, swX + 12, swY + 6, 32, 22, accRgb, Math.round(tOn * 64f));
            }
            int trackRgb = mixRgb(0x1B263B, mixRgb(0x0284C7, accRgb, 0.65f), tOn);
            int trackBorder = 0xFF000000 | mixRgb(0x2B3D5B, mixRgb(0xFFFFFF, accRgb, 0.45f), tOn);
            MoonweelPvpRuntime.fillRounded(ctx, swX, swY, 23, 12, R4, 0xFF000000 | trackRgb);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, swX, swY, 23, 12, R4, trackBorder);
            int knobX = swX + 2 + Math.round(tOn * 11.0f);
            int knobCol = 0xFF000000 | mixRgb(0x94A3B8, 0xFFFFFF, tOn);
            MoonweelPvpRuntime.fillRounded(ctx, knobX, swY + 2, 8, 8, R4, knobCol);
        }

        // Bottom Keybinds Strip (Menü / Optic Zoom / HUD Editör) — refined keycap styling
        int ky = Math.min(y + 5 * (cardH + gapY) + 2, y + h - 35);
        ctx.method_51433(font, "Tuş Atamaları", x, ky, 0xFFCBD5E1, false);
        String kbHint = capturingKeybind != null ? "Yeni tuşa bas (Sıfırla: ESC)" : "Değiştirmek için tuşa tıkla · Sıfırla: ESC";
        int hw = font.method_1727(kbHint);
        ctx.method_51433(font, kbHint, x + w - hw, ky, capturingKeybind != null ? 0xFFFBBF24 : 0xFF64748B, false);

        int btnY = ky + 11;
        int btnH = Math.min(24, Math.max(18, y + h - btnY));
        int kGap = 6;
        int kw = (w - kGap * 2) / 3;
        drawKeybindChip(ctx, font, x, btnY, kw, btnH, "Menü", "menu", MoonweelHudConfig.menuKeyCode, mx, my);
        drawKeybindChip(ctx, font, x + kw + kGap, btnY, kw, btnH, "Zoom", "zoom", MoonweelHudConfig.zoomKeyCode, mx, my);
        drawKeybindChip(ctx, font, x + (kw + kGap) * 2, btnY, kw, btnH, "HUD", "hud", MoonweelHudConfig.hudEditorKeyCode, mx, my);
    }

    private void drawKeybindChip(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, String slot, int keyCode, int mx, int my) {
        boolean listening = slot.equals(capturingKeybind);
        boolean hov = hit(mx, my, x, y, w, h);
        int bg = listening ? 0xFF3B2408 : (hov ? COL_CARD_BG_HOV : COL_CARD_BG);
        int border = listening ? 0xFFFBBF24 : (hov ? COL_BORDER_HOV : COL_BORDER_IDLE);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R4, border);

        int txtY = y + (h - 8) / 2;
        ctx.method_51433(font, label, x + 7, txtY, listening ? 0xFFFDE68A : 0xFF94A3B8, false);

        String keyTxt = listening ? "Tuşa bas..." : MoonweelHudConfig.keyName(keyCode);
        int kw = font.method_1727(keyTxt);
        int badgeW = Math.min(w - 42, kw + 10);
        int badgeX = x + w - badgeW - 5;
        int badgeY = y + 3;
        MoonweelPvpRuntime.fillRounded(ctx, badgeX, badgeY, badgeW, h - 6, R4, listening ? 0xFFB45309 : 0xFF0F1E38);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, badgeX, badgeY, badgeW, h - 6, R4, listening ? 0xFFFBBF24 : 0xFF28558A);
        String clipped = font.method_27523(keyTxt, Math.max(10, badgeW - 6));
        int cw2 = font.method_1727(clipped);
        ctx.method_51433(font, clipped, badgeX + (badgeW - cw2) / 2, txtY, listening ? 0xFFFFFFFF : 0xFF38BDF8, true);
    }

    // ==================== TAB 2: ÖZEL NİŞANGAH (CROSSHAIR STUDIO) ====================
    private void renderCrosshairTab(class_332 ctx, class_327 font, int x, int y, int w, int h, int mx, int my) {
        boolean on = MoonweelHudConfig.crosshairEnabled;
        ctx.method_51433(font, "Özel PvP Nişangah Stüdyosu", x, y + 3, 0xFFFFFFFF, true);

        // Top-right master toggle pill
        int togW = 112;
        drawCompactToggle(ctx, font, x + w - togW, y - 1, togW, 18, on ? "Nişangah Açık" : "Nişangah Kapalı", on, mx, my);

        int topY = y + 22;
        int leftW = 142;
        int rightX = x + leftW + 8;
        int rightW = w - leftW - 8;

        // LEFT: Live 2x Crosshair Preview Stage (sky-to-horizon PvP contrast backdrop)
        int prevH = 104;
        MoonweelPvpRuntime.fillRounded(ctx, x, topY, leftW, prevH, R6, 0xFF0A1428);
        ctx.method_25296(x + 2, topY + 2, x + leftW - 2, topY + prevH / 2 + 8, 0xFF1D4E89, 0xFF5FA8D3);
        ctx.method_25296(x + 2, topY + prevH / 2 + 8, x + leftW - 2, topY + prevH - 2, 0xFF283747, 0xFF0B1320);
        // Subtle horizon grid lines so contrast is clear
        ctx.method_25294(x + 2, topY + prevH / 2 + 8, x + leftW - 2, topY + prevH / 2 + 9, 0x44FFFFFF);
        ctx.method_25294(x + leftW / 2, topY + 6, x + leftW / 2 + 1, topY + prevH - 6, 0x18FFFFFF);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, topY, leftW, prevH, R6, on ? 0xFF2D76B8 : COL_BORDER_IDLE);

        // Label badge inside preview
        Matrix3x2fStack mats = ctx.method_51448();
        MoonweelPvpRuntime.fillRounded(ctx, x + 5, topY + 5, 58, 11, R4, 0xB8040812);
        mats.pushMatrix();
        mats.translate(x + 9, topY + 7.5f);
        mats.scale(0.66f, 0.66f);
        ctx.method_51433(font, "CANLI ÖNİZLEME", 0, 0, 0xFF7DD3FC, false);
        mats.popMatrix();

        // Draw live crosshair scaled 2x at center of preview stage
        int pcx = x + leftW / 2;
        int pcy = topY + prevH / 2 + 2;
        mats.pushMatrix();
        mats.translate(pcx, pcy);
        mats.scale(2.0f, 2.0f);
        MoonweelCrosshairRenderer.drawCrosshair(
                ctx, 0, 0,
                MoonweelHudConfig.crosshairStyle,
                MoonweelHudConfig.crosshairSize,
                MoonweelHudConfig.crosshairThickness,
                MoonweelHudConfig.crosshairGap,
                MoonweelHudConfig.crosshairOutline,
                MoonweelHudConfig.crosshairDot,
                MoonweelHudConfig.crosshairColor
        );
        mats.popMatrix();

        // LEFT BOTTOM: 8 Color Swatches (4x2) + Outline & Target Red toggles
        int colLblY = topY + prevH + 6;
        ctx.method_51433(font, "Nişangah Rengi", x, colLblY, 0xFF94A3B8, false);
        int swY = colLblY + 11;
        int swCols = 8;
        int swGap = 3;
        int swSize = (leftW - swGap * (swCols - 1)) / swCols;
        for (int i = 0; i < MoonweelCrosshairRenderer.COLOR_PALETTE.length; i++) {
            int c = MoonweelCrosshairRenderer.COLOR_PALETTE[i];
            int sx = x + i * (swSize + swGap);
            boolean sel = (MoonweelHudConfig.crosshairColor & 0x00FFFFFF) == (c & 0x00FFFFFF);
            boolean hov = hit(mx, my, sx, swY, swSize, 16);
            MoonweelPvpRuntime.fillRounded(ctx, sx, swY, swSize, 16, R4, c);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, sx, swY, swSize, 16, R4, sel ? 0xFF38BDF8 : (hov ? 0xCCFFFFFF : 0x44FFFFFF));
            if (sel) {
                ctx.method_25294(sx + swSize / 2 - 2, swY + 6, sx + swSize / 2 + 2, swY + 10, (c & 0x00FFFFFF) == 0xFFFFFF ? 0xFF0EA5E9 : 0xFFFFFFFF);
            }
        }

        int togY1 = swY + 21;
        drawCompactToggle(ctx, font, x, togY1, leftW, 20, "Dış Çizgi (Netlik)", MoonweelHudConfig.crosshairOutline, mx, my);
        drawCompactToggle(ctx, font, x, togY1 + 24, leftW, 20, "Hedef Kırmızı", MoonweelHudConfig.crosshairTargetRed, mx, my);
        drawCompactToggle(ctx, font, x, togY1 + 48, leftW, 20, "Merkez Nokta", MoonweelHudConfig.crosshairDot, mx, my);

        // RIGHT: 8 Curated Visual Crosshair Presets (4x2 grid)
        int cols = 4, gapX = 5, gapY = 5;
        int cardW = (rightW - gapX * (cols - 1)) / cols;
        int cardH = 62;
        for (int i = 0; i < MoonweelCrosshairRenderer.STYLE_NAMES.length; i++) {
            int bx = rightX + (i % cols) * (cardW + gapX);
            int by = topY + (i / cols) * (cardH + gapY);
            boolean active = on && MoonweelHudConfig.crosshairStyle == i;
            boolean hov = hit(mx, my, bx, by, cardW, cardH);

            int bg = active ? COL_CARD_BG_ON : (hov ? COL_CARD_BG_HOV : COL_CARD_BG);
            int border = active ? COL_BORDER_ON : (hov ? COL_BORDER_HOV : COL_BORDER_IDLE);
            MoonweelPvpRuntime.fillRounded(ctx, bx, by, cardW, cardH, R6, bg);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, bx, by, cardW, cardH, R6, border);

            // Mini crisp preview of preset i
            int mcx = bx + cardW / 2;
            int mcy = by + 23;
            int pGap = (i == 0 || i == 1) ? 0 : (i == 6 || i == 7 ? 1 : 2);
            boolean pDot = (i == 1 || i == 3 || i == 4);
            MoonweelCrosshairRenderer.drawCrosshair(
                    ctx, mcx, mcy, i, 4, (i == 1 ? 2 : 1), pGap, true, pDot,
                    active ? MoonweelHudConfig.crosshairColor : 0xFFE2E8F0
            );

            // Compact centered preset name
            String nm = MoonweelCrosshairRenderer.STYLE_NAMES[i];
            mats.pushMatrix();
            int nw = font.method_1727(nm);
            float sc = Math.min(0.76f, (cardW - 6f) / Math.max(1f, nw));
            mats.translate(bx + (cardW - nw * sc) / 2f, by + cardH - 13f);
            mats.scale(sc, sc);
            ctx.method_51433(font, nm, 0, 0, active ? 0xFF7DD3FC : 0xFFCBD5E1, active);
            mats.popMatrix();
        }

        // RIGHT BOTTOM: 3 Precision Steppers (Boyut / Kalınlık / Boşluk)
        int stepY = topY + 2 * (cardH + gapY) + 6;
        ctx.method_51433(font, "Hassas Ayarlar", rightX, stepY, 0xFF94A3B8, false);
        int rowY = stepY + 12;
        int stGap = 6;
        int stW = (rightW - stGap * 2) / 3;
        drawStepperBox(ctx, font, rightX, rowY, stW, 38, "Boyut", String.valueOf(MoonweelHudConfig.crosshairSize), mx, my);
        drawStepperBox(ctx, font, rightX + stW + stGap, rowY, stW, 38, "Kalınlık", String.valueOf(MoonweelHudConfig.crosshairThickness), mx, my);
        drawStepperBox(ctx, font, rightX + (stW + stGap) * 2, rowY, stW, 38, "Boşluk", String.valueOf(MoonweelHudConfig.crosshairGap), mx, my);
    }

    private void drawStepperBox(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, String val, int mx, int my) {
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R6, COL_CARD_BG);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R6, COL_BORDER_IDLE);
        int lw = font.method_1727(label);
        ctx.method_51433(font, label, x + (w - lw) / 2, y + 4, 0xFF94A3B8, false);
        int btnY = y + 17;
        drawPillChip(ctx, font, x + 4, btnY, 18, 16, "-", false, mx, my);
        int vw = font.method_1727(val);
        ctx.method_51433(font, val, x + (w - vw) / 2, btnY + 4, 0xFFFFFFFF, true);
        drawPillChip(ctx, font, x + w - 22, btnY, 18, 16, "+", false, mx, my);
    }

    // ==================== TAB 3: GÖKYÜZÜ (REAL GPU THUMBNAILS) ====================
    private void renderSkyTab(class_332 ctx, class_310 mc, class_327 font, int x, int y, int w, int h, int mx, int my) {
        List<MoonweelClientBridge.SkyItem> skies = MoonweelClientBridge.getSkies();
        String activeFn = MoonweelClientBridge.getActiveSkyFilename();
        int perPage = 6;
        int totalPages = Math.max(1, (skies.size() + perPage - 1) / perPage);
        if (skyPage >= totalPages) skyPage = totalPages - 1;
        if (skyPage < 0) skyPage = 0;

        // Top header bar inside Sky tab
        ctx.method_51433(font, "Özel HD Gökyüzü Galerisi", x, y + 3, 0xFFFFFFFF, true);
        if (!MoonweelBridgeMod.isSkyboxifyLoaded()) {
            String warn = "Skyboxify için 1 kez yeniden başlat";
            int ww = font.method_1727(warn);
            int wx = x + 132;
            if (wx + ww + 12 < x + w - 140) {
                MoonweelPvpRuntime.fillRounded(ctx, wx, y, ww + 10, 16, R4, 0x55F59E0B);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, wx, y, ww + 10, 16, R4, 0xCCFBBF24);
                ctx.method_51433(font, warn, wx + 5, y + 4, 0xFFFDE68A, false);
            }
        }

        // Vanilla reset button + pagination pills on right
        int vanW = 68;
        int vanX = x + w - vanW - (totalPages > 1 ? 68 : 0);
        boolean isVanilla = activeFn == null || activeFn.isEmpty();
        drawPillChip(ctx, font, vanX, y, vanW, 16, "Varsayılan", isVanilla, mx, my);

        if (totalPages > 1) {
            int px0 = x + w - 64;
            drawPillChip(ctx, font, px0, y, 18, 16, "‹", false, mx, my);
            String pg = (skyPage + 1) + "/" + totalPages;
            int pw2 = font.method_1727(pg);
            ctx.method_51433(font, pg, px0 + 20 + (24 - pw2) / 2, y + 4, 0xFF94A3B8, false);
            drawPillChip(ctx, font, px0 + 46, y, 18, 16, "›", false, mx, my);
        }

        int gridY = y + 22;
        int cols = 3, gapX = 7, gapY = 7;
        int cardW = (w - gapX * 2) / cols;
        int cardH = Math.min(84, Math.max(54, (h - 54) / 2));

        if (skies.isEmpty()) {
            MoonweelPvpRuntime.fillRounded(ctx, x, gridY, w, 168, R6, 0xAA0B111E);
            ctx.method_51433(font, "Gökyüzü kataloğu senkronize ediliyor...", x + 14, gridY + 78, 0xFF94A3B8, false);
        } else {
            int start = skyPage * perPage;
            int end = Math.min(skies.size(), start + perPage);
            boolean uploadedOneThisFrame = false;

            for (int idx = start; idx < end; idx++) {
                MoonweelClientBridge.SkyItem item = skies.get(idx);
                int slot = idx - start;
                int bx = x + (slot % cols) * (cardW + gapX);
                int by = gridY + (slot / cols) * (cardH + gapY);

                boolean active = !activeFn.isEmpty() && activeFn.equalsIgnoreCase(item.filename);
                boolean hov = hit(mx, my, bx, by, cardW, cardH);

                class_2960 texId = MoonweelClientBridge.getOrLoadSkyTexture(mc, item, !uploadedOneThisFrame);

                // Full-bleed luxury GPU HD artwork filling entire card!
                MoonweelPvpRuntime.fillRounded(ctx, bx, by, cardW, cardH, R6, 0xFF060B16);
                if (texId != null) {
                    ctx.method_70845(texId, bx + 1, by + 1, bx + cardW - 1, by + cardH - 1, 0f, 1f, 0f, 1f);
                } else {
                    int cTop = 0xFF000000 | item.accentRgb;
                    ctx.method_25296(bx + 1, by + 1, bx + cardW - 1, by + cardH - 1, cTop, 0xFF070D1B);
                }
                // Cinematic bottom scrim + subtle top vignette for crisp readability
                ctx.method_25296(bx + 1, by + 1, bx + cardW - 1, by + 20, 0x70050914, 0x00050914);
                ctx.method_25296(bx + 1, by + cardH - 30, bx + cardW - 1, by + cardH - 1, 0x00050914, 0xEE040812);
                if (hov && !active) {
                    ctx.method_25296(bx + 1, by + 1, bx + cardW - 1, by + cardH - 1, 0x1638BDF8, 0x00050914);
                }

                // Top-left frosted glass tag badge
                if (!item.tag.isEmpty()) {
                    Matrix3x2fStack m = ctx.method_51448();
                    int tw = Math.round(font.method_1727(item.tag) * 0.66f) + 8;
                    MoonweelPvpRuntime.fillRounded(ctx, bx + 5, by + 5, tw, 11, R4, 0xCC040812);
                    MoonweelPvpRuntime.drawRoundedBorder(ctx, bx + 5, by + 5, tw, 11, R4, 0x38FFFFFF);
                    m.pushMatrix();
                    m.translate(bx + 9, by + 7.5f);
                    m.scale(0.66f, 0.66f);
                    ctx.method_51433(font, item.tag, 0, 0, 0xFF000000 | item.accentRgb, false);
                    m.popMatrix();
                }

                // Active checkmark badge on top-right (accented with active sky color!)
                int skyAcc = 0xFF000000 | item.accentRgb;
                if (active) {
                    MoonweelPvpRuntime.fillRounded(ctx, bx + cardW - 36, by + 5, 31, 11, R4, skyAcc);
                    Matrix3x2fStack m = ctx.method_51448();
                    m.pushMatrix();
                    m.translate(bx + cardW - 31.5f, by + 7.5f);
                    m.scale(0.66f, 0.66f);
                    ctx.method_51433(font, "AKTİF", 0, 0, 0xFF040B16, false);
                    m.popMatrix();
                }

                // Floating bold sky name over bottom scrim
                String clipped = font.method_27523(item.name, cardW - 14);
                ctx.method_51433(font, clipped, bx + 6, by + cardH - 14, active ? 0xFFFFFFFF : 0xFFE2E8F0, true);

                int border = active ? skyAcc : (hov ? COL_BORDER_HOV : COL_BORDER_IDLE);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, bx, by, cardW, cardH, R6, border);
            }
        }

        // Bottom Skyboxify & Visual Quick Row (generous spacing, zero text clipping!)
        int botY = y + h - 24;
        int bw = (w - 12) / 4;
        drawCompactToggle(ctx, font, x, botY, bw, 22, "Yumuşak", MoonweelClientBridge.isSkyboxifySmooth(), mx, my);
        drawCompactToggle(ctx, font, x + bw + 4, botY, bw, 22, "Güneş / Ay", MoonweelClientBridge.isSkyboxifySunMoon(), mx, my);
        drawCompactToggle(ctx, font, x + (bw + 4) * 2, botY, bw, 22, "Gökyüzü Sisi", MoonweelClientBridge.isSkyFog(), mx, my);
        drawCompactToggle(ctx, font, x + (bw + 4) * 3, botY, bw, 22, "Kar Yağışı", MoonweelSocialBridge.isWinterSnowEnabled(), mx, my);
    }

    // ==================== TAB 3: SPOTIFY & 3D ŞARKI SÖZLERİ ====================
    private void renderSpotifyTab(class_332 ctx, class_310 mc, class_327 font, int x, int y, int w, int h, int mx, int my) {
        MoonweelNativeOverlay.UiMediaView mv = MoonweelNativeOverlay.getUiMediaView(mc);
        boolean useOpt = (System.currentTimeMillis() - optAppliedAtMs) < 3000L;
        boolean hudOn = useOpt && optHudOn != null ? optHudOn : mv.hudEnabled;
        String hudCorner = useOpt && optHudCorner != null ? optHudCorner : mv.hudCorner;
        boolean lyrOn = useOpt && optLyricsOn != null ? optLyricsOn : mv.lyricsEnabled;
        String lyrMode = useOpt && optLyricsMode != null ? optLyricsMode : mv.lyricsMode;
        String lyrPos = useOpt && optLyricsPos != null ? optLyricsPos : mv.lyricsPos;
        long lyrOff = useOpt && optLyricsOffset != null ? optLyricsOffset : mv.lyricsOffsetMs;

        // 1. Live Now-Playing Card (with REAL GPU Album Art + Transport Controls)
        int cardH = 74;
        int skySyncRgb = MoonweelClientBridge.getActiveSkyAccentRgb();
        int liveAccRgb = skySyncRgb >= 0 ? skySyncRgb : mv.accentRgb;
        int acc = 0xFF000000 | liveAccRgb;
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, cardH, R6, COL_CARD_BG);
        ctx.method_25296(x + 4, y + 2, x + w - 4, y + cardH - 2, (0x1E << 24) | liveAccRgb, 0x00070C17);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, cardH, R6, mv.playing ? acc : COL_BORDER_IDLE);

        // Album art 50x50
        int ax = x + 10, ay = y + 12, as = 50;
        ctx.method_25294(ax - 1, ay - 1, ax + as + 1, ay + as + 1, 0x40FFFFFF);
        if (mv.hasTrack && MoonweelNativeOverlay.hasAlbumArtTexture()) {
            ctx.method_70845(MoonweelNativeOverlay.getAlbumArtTexId(), ax, ay, ax + as, ay + as, 0f, 1f, 0f, 1f);
        } else {
            ctx.method_25296(ax, ay, ax + as, ay + as, 0xFF0F2B1E, 0xFF07111F);
            ctx.method_51433(font, "♪", ax + 21, ay + 20, 0xFF1DB954, true);
        }

        // Track info & live progress
        int tx = ax + as + 10;
        int infoW = w - (tx - x) - 10;
        if (mv.hasTrack) {
            String title = font.method_27523(mv.title.isEmpty() ? "Bilinmeyen Parça" : mv.title, infoW - 60);
            ctx.method_51433(font, title, tx, y + 11, 0xFFFFFFFF, true);

            String sub = font.method_27523(mv.artist.isEmpty() ? mv.appLabel : mv.artist, infoW - 60);
            ctx.method_51433(font, sub, tx, y + 22, 0xFF94A3B8, false);

            // Live status badge top-right
            String stTxt = mv.playing ? "ÇALIYOR" : "DURAKLATILDI";
            int stW = font.method_1727(stTxt);
            ctx.method_51433(font, stTxt, x + w - stW - 10, y + 11, mv.playing ? 0xFF34D399 : 0xFFFBBF24, false);

            // Progress bar
            int barY = y + 36;
            long posSec = Math.max(0L, mv.livePosMs / 1000L);
            long durSec = Math.max(0L, mv.durationMs / 1000L);
            String lStr = MoonweelNativeOverlay.formatClockPublic(posSec);
            String rStr = durSec > 0 ? MoonweelNativeOverlay.formatClockPublic(durSec) : "--:--";
            int lw = font.method_1727(lStr);
            int rw = font.method_1727(rStr);
            ctx.method_51433(font, lStr, tx, barY - 2, 0xFFCBD5E1, false);
            ctx.method_51433(font, rStr, tx + infoW - rw, barY - 2, 0xFF64748B, false);
            int bx0 = tx + lw + 5;
            int bw0 = Math.max(20, infoW - lw - rw - 10);
            ctx.method_25294(bx0, barY + 1, bx0 + bw0, barY + 4, 0x35FFFFFF);
            if (mv.durationMs > 0) {
                float frac = Math.max(0f, Math.min(1f, (float) mv.livePosMs / (float) mv.durationMs));
                int fw = Math.round(bw0 * frac);
                if (fw > 0) ctx.method_25294(bx0, barY + 1, bx0 + fw, barY + 4, acc);
            }
        } else {
            ctx.method_51433(font, "Spotify / Medya Bekleniyor", tx, y + 14, 0xFFE2E8F0, true);
            ctx.method_51433(font, "Spotify’da bir parça açtığında otomatik algılanır.", tx, y + 26, 0xFF64748B, false);
        }

        // Transport Buttons: Önceki · Oynat/Duraklat · Sonraki
        int trY = y + 48;
        int trW = (infoW - 8) / 3;
        drawPillChip(ctx, font, tx, trY, trW, 18, "« Önceki", false, mx, my);
        drawPillChip(ctx, font, tx + trW + 4, trY, trW, 18, mv.playing ? "❚❚ Duraklat" : "▶ Oynat", mv.playing, mx, my);
        drawPillChip(ctx, font, tx + (trW + 4) * 2, trY, trW, 18, "Sonraki »", false, mx, my);

        // 2. Music HUD Row
        int mRowY = y + cardH + 10;
        ctx.method_51433(font, "Oyun İçi Müzik HUD", x, mRowY, 0xFF94A3B8, false);
        int leftToggleW = 112;
        drawCompactToggle(ctx, font, x, mRowY + 12, leftToggleW, 22, "Müzik Kartı", hudOn, mx, my);
        int cStart = x + leftToggleW + 6;
        int cW = (w - leftToggleW - 6 - 9) / 4;
        for (int i = 0; i < CORNERS.length; i++) {
            drawPillChip(ctx, font, cStart + i * (cW + 3), mRowY + 12, cW, 22, CORNERS[i][1], CORNERS[i][0].equals(hudCorner), mx, my);
        }

        // 3. 3D Karaoke Lyrics & Live Sync Section (auto-colored to active HD Sky!)
        int lRowY = mRowY + 44;
        String lyrHeader = mv.hasLyrics ? "Karaoke Şarkı Sözleri  ·  Senkron Aktif" : "Karaoke Şarkı Sözleri & Canlı Ritim";
        ctx.method_51433(font, lyrHeader, x, lRowY, mv.hasLyrics ? 0xFF34D399 : 0xFF94A3B8, false);
        MoonweelClientBridge.SkyItem actSky = MoonweelClientBridge.getActiveSkyItem();
        if (actSky != null && skySyncRgb >= 0) {
            String syncLbl = "● " + actSky.name + " Rengi";
            int swLbl = font.method_1727(syncLbl);
            ctx.method_51433(font, syncLbl, x + w - swLbl, lRowY, 0xFF000000 | skySyncRgb, false);
        }

        // Row 3a: Lyrics Toggle + 3D/2D Mode
        int halfW = (w - 6) / 2;
        drawCompactToggle(ctx, font, x, lRowY + 12, halfW, 22, "Şarkı Sözleri", lyrOn, mx, my);
        int modeW = (halfW - 3) / 2;
        drawPillChip(ctx, font, x + halfW + 6, lRowY + 12, modeW, 22, "3D Dünya", "3d".equals(lyrMode), mx, my);
        drawPillChip(ctx, font, x + halfW + 6 + modeW + 3, lRowY + 12, modeW, 22, "2D Ekran", "2d".equals(lyrMode), mx, my);

        // Row 3b: Position (Yanında / Önünde / Gökyüzü)
        int posY = lRowY + 40;
        int pW = (w - 6) / 3;
        for (int i = 0; i < LYRICS_POS.length; i++) {
            drawPillChip(ctx, font, x + i * (pW + 3), posY, pW, 20, "Konum: " + LYRICS_POS[i][1], LYRICS_POS[i][0].equals(lyrPos), mx, my);
        }

        // Row 3c: Live Rhythm Sync Offset (-100ms / current ms / +100ms)
        int syncY = posY + 26;
        ctx.method_51433(font, "Ritim Senkronu:", x, syncY + 6, 0xFFCBD5E1, false);
        int sx0 = x + 94;
        int swRest = w - 94;
        int b1 = 62, b3 = 62, b2 = swRest - b1 - b3 - 8;
        drawPillChip(ctx, font, sx0, syncY, b1, 20, "-100 ms", false, mx, my);
        String offLabel = (lyrOff > 0 ? "+" : "") + lyrOff + " ms (Sıfırla)";
        drawPillChip(ctx, font, sx0 + b1 + 4, syncY, b2, 20, offLabel, lyrOff != 0L, mx, my);
        drawPillChip(ctx, font, sx0 + b1 + 4 + b2 + 4, syncY, b3, 20, "+100 ms", false, mx, my);
    }

    // ==================== TAB 4: ATMOSFER & FPS (PHOTOGRAPHIC EDITION) ====================
    private void applyFpsPresetLive(String presetId) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("maxFps", 260);
        p.put("enableVsync", false);
        p.put("entityShadows", false);
        p.put("fpsPreset", presetId);
        if ("turbo-fps".equals(presetId)) {
            p.put("renderDistance", 6);
            p.put("simulationDistance", 5);
            p.put("particles", 2);
            p.put("biomeBlendRadius", 0);
            p.put("renderClouds", "false");
            p.put("entityDistanceScaling", 0.5);
            p.put("mipmapLevels", 0);
            p.put("weatherRadius", 3);
            p.put("animations", false);
            p.put("rainSnow", false);
            p.put("skyFog", false);
            p.put("cloudFog", false);
            MoonweelHudConfig.fpsPreset = "turbo-fps";
            MoonweelHudConfig.save();
            MoonweelBridgeMod.applyQuickClientPatch(p);
            toast("⚡ Ultra FPS Boost aktif! (Maksimum FPS modu)");
        } else if ("ultra-fps".equals(presetId)) {
            p.put("renderDistance", 10);
            p.put("simulationDistance", 6);
            p.put("particles", 1);
            p.put("biomeBlendRadius", 1);
            p.put("renderClouds", "false");
            p.put("entityDistanceScaling", 0.75);
            p.put("mipmapLevels", 2);
            p.put("weatherRadius", 5);
            p.put("animations", true);
            p.put("rainSnow", true);
            p.put("skyFog", false);
            p.put("cloudFog", false);
            MoonweelHudConfig.fpsPreset = "ultra-fps";
            MoonweelHudConfig.save();
            MoonweelBridgeMod.applyQuickClientPatch(p);
            toast("Ultra PvP profili aktif!");
        } else {
            p.put("renderDistance", 14);
            p.put("simulationDistance", 8);
            p.put("particles", 0);
            p.put("biomeBlendRadius", 2);
            p.put("renderClouds", "fast");
            p.put("entityDistanceScaling", 1.0);
            p.put("mipmapLevels", 4);
            p.put("weatherRadius", 8);
            p.put("animations", true);
            p.put("rainSnow", true);
            p.put("skyFog", true);
            p.put("cloudFog", false);
            MoonweelHudConfig.fpsPreset = "balanced";
            MoonweelHudConfig.save();
            MoonweelBridgeMod.applyQuickClientPatch(p);
            toast("Dengeli SMP profili aktif!");
        }
    }

    private void renderAtmosTab(class_332 ctx, class_310 mc, class_327 font, int x, int y, int w, int h, int mx, int my) {
        ensureCardIconsResolved();
        // 1. Live Active HD Sky Banner (34px)
        int skyBannerH = 34;
        boolean skyHov = hit(mx, my, x, y, w, skyBannerH);
        MoonweelClientBridge.SkyItem activeSky = MoonweelClientBridge.getActiveSkyItem();
        int activeSkyAccent = MoonweelClientBridge.getActiveSkyAccentRgb();
        int bannerBorder = skyHov ? COL_BORDER_ON : (activeSkyAccent >= 0 ? (0xFF000000 | activeSkyAccent) : COL_BORDER_IDLE);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, skyBannerH, R6, skyHov ? COL_CARD_BG_HOV : COL_CARD_BG);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, skyBannerH, R6, bannerBorder);

        String activeSkyName = activeSky != null ? activeSky.name : "Varsayılan (Vanilla)";
        int thumbW = 52, thumbH = 26;
        int tx0 = x + 4, ty0 = y + 4;
        class_2960 skyTex = activeSky != null ? MoonweelClientBridge.getOrLoadSkyTexture(mc, activeSky, true) : null;
        if (skyTex != null) {
            ctx.method_70845(skyTex, tx0, ty0, tx0 + thumbW, ty0 + thumbH, 0f, 1f, 0f, 1f);
        } else {
            ctx.method_25296(tx0, ty0, tx0 + thumbW, ty0 + thumbH, 0xFF1D4E89, 0xFF091224);
            ctx.method_25294(tx0 + 12, ty0 + 7, tx0 + 14, ty0 + 9, 0xFFFFFFFF);
            ctx.method_25294(tx0 + 36, ty0 + 11, tx0 + 38, ty0 + 13, 0xFF7DD3FC);
        }
        MoonweelPvpRuntime.drawRoundedBorder(ctx, tx0, ty0, thumbW, thumbH, R4, COL_BORDER_IDLE);

        int infoX = tx0 + thumbW + 8;
        ctx.method_51433(font, "Özel HD Gökyüzü", infoX, y + 6, activeSkyAccent >= 0 ? (0xFF000000 | activeSkyAccent) : 0xFF7DD3FC, false);
        String clippedSky = font.method_27523(activeSkyName, Math.max(40, w - (infoX - x) - 86));
        ctx.method_51433(font, clippedSky, infoX, y + 18, 0xFFFFFFFF, true);

        int openW = 74;
        MoonweelPvpRuntime.fillRounded(ctx, x + w - openW - 6, y + 8, openW, 18, R4, skyHov ? 0xFF38BDF8 : 0xFF0EA5E9);
        int ow = font.method_1727("Galeriyi Aç ›");
        ctx.method_51433(font, "Galeriyi Aç ›", x + w - openW - 6 + (openW - ow) / 2, y + 13, 0xFF04101E, false);

        // 2. Clean Native Esports 3-Card Anlık FPS Motoru (3D Minecraft Icons + Live Gauge Bars + Uniform Sapphire Glow)
        int fy = y + skyBannerH + 6;
        String activeFps = MoonweelBridgeMod.detectActiveFpsPreset();
        boolean turboOn = "turbo-fps".equals(activeFps);
        ctx.method_51433(font, "Anlık FPS Motoru", x, fy, 0xFF94A3B8, false);
        String fpsStatusTxt = turboOn ? "⚡ Ultra FPS Boost AKTİF" : ("ultra-fps".equals(activeFps) ? "● Ultra PvP Aktif" : "● Dengeli SMP Aktif");
        int fsw = font.method_1727(fpsStatusTxt);
        ctx.method_51433(font, fpsStatusTxt, x + w - fsw, fy, turboOn ? 0xFF38BDF8 : 0xFF7DD3FC, turboOn);

        int cardY = fy + 11;
        int cardH = 62;
        int gap = 6;
        int cardW = (w - gap * 2) / 3;
        for (int i = 0; i < FPS_CARDS.length; i++) {
            String[] fc = FPS_CARDS[i];
            int bx = x + i * (cardW + gap);
            boolean active = fc[0].equals(activeFps);
            boolean hov = hit(mx, my, bx, cardY, cardW, cardH);

            // Clean layered obsidian-sapphire glass card (zero AI photos!)
            MoonweelPvpRuntime.fillRounded(ctx, bx, cardY, cardW, cardH, R6, active ? 0xFF0B2242 : (hov ? COL_CARD_BG_HOV : COL_CARD_BG));
            int gradTop = active ? 0x3638BDF8 : (hov ? 0x1638BDF8 : 0x0C38BDF8);
            ctx.method_25296(bx + 4, cardY + 2, bx + cardW - 4, cardY + cardH - 2, gradTop, 0x00070C17);

            // Crisp 3D Minecraft Item Icon Pedestal top-left
            int ix = bx + 7;
            int iy = cardY + 7;
            int iconBox = 22;
            MoonweelPvpRuntime.fillRounded(ctx, ix, iy, iconBox, iconBox, R4, active ? 0xFF123663 : 0xFF101C31);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, ix, iy, iconBox, iconBox, R4, active ? 0xFF38BDF8 : COL_BORDER_IDLE);
            class_1799 st = i < fpsCardStacks.length ? fpsCardStacks[i] : null;
            if (st != null) {
                Matrix3x2fStack im = ctx.method_51448();
                im.pushMatrix();
                im.translate(ix + 3f, iy + 3f);
                im.scale(1.0f, 1.0f);
                ctx.method_51427(st, 0, 0);
                im.popMatrix();
            }

            // Crisp 5-bar FPS Speed Gauge next to icon
            int litBars = (i == 0) ? 5 : (i == 1 ? 4 : 3);
            int barBaseX = ix + iconBox + 7;
            int barBottomY = iy + 19;
            for (int b = 0; b < 5; b++) {
                int bh = 5 + b * 2;
                int rx = barBaseX + b * 4;
                boolean lit = b < litBars;
                int bCol = lit ? (active ? 0xFF38BDF8 : 0xFF4B7CB0) : 0xFF182840;
                ctx.method_25294(rx, barBottomY - bh, rx + 2, barBottomY, bCol);
            }

            // Top-right AKTİF pill or crisp tier tag
            if (active) {
                int badgeW = 36;
                MoonweelPvpRuntime.fillRounded(ctx, bx + cardW - badgeW - 6, cardY + 7, badgeW, 12, R4, 0xFF38BDF8);
                Matrix3x2fStack bm = ctx.method_51448();
                bm.pushMatrix();
                bm.translate(bx + cardW - badgeW - 3, cardY + 10);
                bm.scale(0.70f, 0.70f);
                ctx.method_51433(font, "● AKTİF", 0, 0, 0xFF03101F, false);
                bm.popMatrix();
            } else {
                String tier = fc[3];
                int tw2 = Math.round(font.method_1727(tier) * 0.66f) + 8;
                MoonweelPvpRuntime.fillRounded(ctx, bx + cardW - tw2 - 6, cardY + 7, tw2, 11, R4, 0xFF0F1B30);
                MoonweelPvpRuntime.drawRoundedBorder(ctx, bx + cardW - tw2 - 6, cardY + 7, tw2, 11, R4, COL_BORDER_IDLE);
                Matrix3x2fStack bm = ctx.method_51448();
                bm.pushMatrix();
                bm.translate(bx + cardW - tw2 - 2, cardY + 9.5f);
                bm.scale(0.66f, 0.66f);
                ctx.method_51433(font, tier, 0, 0, 0xFF94A3B8, false);
                bm.popMatrix();
            }

            // Title & Micro-Spec at card bottom
            ctx.method_51433(font, font.method_27523(fc[1], cardW - 14), bx + 7, cardY + cardH - 22, active ? 0xFFFFFFFF : 0xFFE2E8F0, true);
            Matrix3x2fStack sm = ctx.method_51448();
            sm.pushMatrix();
            sm.translate(bx + 7, cardY + cardH - 11);
            sm.scale(0.72f, 0.72f);
            ctx.method_51433(font, font.method_27523(fc[2], (int) ((cardW - 14) / 0.72f)), 0, 0, active ? 0xFF7DD3FC : 0xFF7C92B0, false);
            sm.popMatrix();

            // 100% uniform 1px rounded border all around (zero mismatched top bars!)
            int border = active ? COL_BORDER_ON : (hov ? COL_BORDER_HOV : COL_BORDER_IDLE);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, bx, cardY, cardW, cardH, R6, border);
        }

        // 3. Client Time Chips (clean uniform borders)
        int sy = cardY + cardH + 6;
        ctx.method_51433(font, "İstemci Saati (Anlık)", x, sy, 0xFF94A3B8, false);
        int bw = (w - 15) / 6;
        for (int i = 0; i < TIME_OPTIONS.length; i++) {
            int cx0 = x + i * (bw + 3);
            boolean act = TIME_OPTIONS[i][0].equals(MoonweelHudConfig.clientTime);
            drawPillChip(ctx, font, cx0, sy + 11, bw, 19, TIME_OPTIONS[i][1], act, mx, my);
        }

        // 4. Client Weather Chips (clean uniform borders)
        int wy = sy + 35;
        ctx.method_51433(font, "Hava Durumu (Anlık)", x, wy, 0xFF94A3B8, false);
        int ww = (w - 9) / 4;
        for (int i = 0; i < WEATHER_OPTIONS.length; i++) {
            int cx0 = x + i * (ww + 3);
            boolean act = WEATHER_OPTIONS[i][0].equals(MoonweelHudConfig.clientWeather);
            drawPillChip(ctx, font, cx0, wy + 11, ww, 19, WEATHER_OPTIONS[i][1], act, mx, my);
        }

        // 5. Feature Toggles
        int ty = wy + 35;
        ctx.method_51433(font, "Görünüm & Moonweel Özellikleri", x, ty, 0xFF94A3B8, false);
        int tw = (w - 6) / 2;
        drawCompactToggle(ctx, font, x, ty + 11, tw, 21, "Kar Yağışı (Yılbaşı)", MoonweelSocialBridge.isWinterSnowEnabled(), mx, my);
        drawCompactToggle(ctx, font, x + tw + 6, ty + 11, tw, 21, "F5 Kendi Adın", MoonweelSocialBridge.isShowSelfNametag(), mx, my);
        drawCompactToggle(ctx, font, x, ty + 36, tw, 21, "TAB M Rozeti", MoonweelSocialBridge.isShowTabBadge(), mx, my);
        drawCompactToggle(ctx, font, x + tw + 6, ty + 36, tw, 21, "Sohbeti MC’ye Yansıt", MoonweelSocialBridge.isEchoChat(), mx, my);
    }

    // ==================== TAB 5: GALERİ (FOTOĞRAFLAR) ====================
    private void renderGalleryTab(class_332 ctx, class_310 mc, class_327 font, int x, int y, int w, int h, int mx, int my) {
        if (previewShot != null) {
            // Full Lightbox Preview of Selected Screenshot
            drawPillChip(ctx, font, x, y, 52, 18, "‹ Geri", false, mx, my);
            String title = font.method_27523(previewShot.filename, w - 186);
            ctx.method_51433(font, title, x + 58, y + 5, 0xFFFFFFFF, true);
            drawPillChip(ctx, font, x + w - 122, y, 72, 18, "Klasörü Aç", false, mx, my);
            drawDangerChip(ctx, font, x + w - 46, y, 46, 18, "Sil", mx, my);

            int imgY = y + 24;
            int imgH = h - 26;
            MoonweelPvpRuntime.fillRounded(ctx, x, imgY, w, imgH, R6, 0xEE040812);
            class_2960 tex = MoonweelClientBridge.getOrLoadShotTexture(mc, previewShot, true);
            if (tex != null) {
                ctx.method_70845(tex, x + 2, imgY + 2, x + w - 2, imgY + imgH - 2, 0f, 1f, 0f, 1f);
            } else {
                ctx.method_51433(font, "Görsel yükleniyor...", x + 14, imgY + imgH / 2 - 4, 0xFF94A3B8, false);
            }
            MoonweelPvpRuntime.drawRoundedBorder(ctx, x, imgY, w, imgH, R6, 0x4838BDF8);
            return;
        }

        List<MoonweelClientBridge.ShotItem> shots = MoonweelClientBridge.getScreenshots(false);
        int perPage = 6;
        int totalPages = Math.max(1, (shots.size() + perPage - 1) / perPage);
        if (galleryPage >= totalPages) galleryPage = totalPages - 1;
        if (galleryPage < 0) galleryPage = 0;

        ctx.method_51433(font, "Fotoğraflar (" + shots.size() + ")", x, y + 4, 0xFFFFFFFF, true);

        int openW = 70;
        int refW = 48;
        int pageBlockW = totalPages > 1 ? 66 : 0;
        drawPillChip(ctx, font, x + w - pageBlockW - openW - refW - 6, y, refW, 18, "Yenile", false, mx, my);
        drawPillChip(ctx, font, x + w - pageBlockW - openW - 2, y, openW, 18, "Klasörü Aç", false, mx, my);
        if (totalPages > 1) {
            int px0 = x + w - 62;
            drawPillChip(ctx, font, px0, y, 18, 18, "‹", false, mx, my);
            String pg = (galleryPage + 1) + "/" + totalPages;
            int pw2 = font.method_1727(pg);
            ctx.method_51433(font, pg, px0 + 19 + (24 - pw2) / 2, y + 5, 0xFF94A3B8, false);
            drawPillChip(ctx, font, px0 + 44, y, 18, 18, "›", false, mx, my);
        }

        int gridY = y + 24;
        if (shots.isEmpty()) {
            MoonweelPvpRuntime.fillRounded(ctx, x, gridY, w, h - 28, R6, 0xAA0B111E);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, x, gridY, w, h - 28, R6, 0x24FFFFFF);
            ctx.method_51433(font, "Henüz ekran görüntüsü yok.", x + 16, gridY + 72, 0xFFE2E8F0, true);
            ctx.method_51433(font, "Oyunda F2’ye bastığında fotoğrafların burada anında görünür.", x + 16, gridY + 86, 0xFF64748B, false);
            return;
        }

        int cols = 3, gapX = 7, gapY = 7;
        int cardW = (w - gapX * 2) / cols;
        int cardH = 98;
        int start = galleryPage * perPage;
        int end = Math.min(shots.size(), start + perPage);
        boolean uploadedOne = false;

        for (int idx = start; idx < end; idx++) {
            MoonweelClientBridge.ShotItem sh = shots.get(idx);
            int slot = idx - start;
            int bx = x + (slot % cols) * (cardW + gapX);
            int by = gridY + (slot / cols) * (cardH + gapY);
            boolean hov = hit(mx, my, bx, by, cardW, cardH);

            MoonweelPvpRuntime.fillRounded(ctx, bx, by, cardW, cardH, R6, 0xFF0A1224);
            int imgH = cardH - 18;
            class_2960 tex = MoonweelClientBridge.getOrLoadShotTexture(mc, sh, !uploadedOne);
            if (tex != null) {
                ctx.method_70845(tex, bx + 1, by + 1, bx + cardW - 1, by + 1 + imgH, 0f, 1f, 0f, 1f);
            } else {
                uploadedOne = true;
                ctx.method_25294(bx + 1, by + 1, bx + cardW - 1, by + 1 + imgH, 0xFF0C1526);
                ctx.method_51433(font, "...", bx + cardW / 2 - 4, by + imgH / 2 - 4, 0xFF64748B, false);
            }
            ctx.method_51433(font, sh.dateLabel, bx + 6, by + imgH + 6, 0xFFCBD5E1, false);
            MoonweelPvpRuntime.drawRoundedBorder(ctx, bx, by, cardW, cardH, R6, hov ? COL_BORDER_ON : COL_BORDER_IDLE);
        }
    }

    // ==================== TAB 6: GLOBAL SOHBET ====================
    private static final class WrappedChatLine {
        final String user;
        final String text;
        WrappedChatLine(String user, String text) {
            this.user = user;
            this.text = text;
        }
    }

    private static List<WrappedChatLine> wrapChatMessages(class_327 font, List<MoonweelSocialBridge.ChatRecord> msgs, int innerW) {
        List<WrappedChatLine> lines = new ArrayList<>();
        int startIdx = Math.max(0, msgs.size() - 40);
        for (int i = startIdx; i < msgs.size(); i++) {
            MoonweelSocialBridge.ChatRecord r = msgs.get(i);
            int uw = font.method_1727(r.user);
            String fullBody = " › " + r.text;
            int firstW = Math.max(36, innerW - uw);
            int contW = Math.max(48, innerW - 10);
            String rem = fullBody;
            boolean first = true;
            int guard = 0;
            while (!rem.isEmpty() && guard++ < 12) {
                int limit = first ? firstW : contW;
                if (font.method_1727(rem) <= limit) {
                    lines.add(new WrappedChatLine(first ? r.user : null, rem));
                    break;
                }
                String fit = font.method_27523(rem, limit);
                if (fit.isEmpty()) {
                    fit = rem.substring(0, 1);
                }
                int cut = fit.length();
                if (cut < rem.length()) {
                    int sp = fit.lastIndexOf(' ');
                    if (sp > (first ? 3 : 1)) {
                        cut = sp + 1;
                    }
                }
                String chunk = rem.substring(0, cut).stripTrailing();
                if (chunk.isEmpty()) chunk = fit;
                lines.add(new WrappedChatLine(first ? r.user : null, chunk));
                rem = rem.substring(cut).stripLeading();
                first = false;
            }
        }
        return lines;
    }

    private void renderChatTab(class_332 ctx, class_327 font, int x, int y, int w, int h, int mx, int my) {
        int active = Math.max(1, MoonweelSocialBridge.getActiveCount());
        ctx.method_51433(font, "Moonweel Global Sohbet", x, y + 1, 0xFFFFFFFF, true);
        String onlineTxt = active + " launcher oyuncusu çevrimiçi";
        int ow = font.method_1727(onlineTxt);
        ctx.method_51433(font, onlineTxt, x + w - ow, y + 1, 0xFF34D399, false);

        int boxY = y + 15;
        int boxH = h - 43;
        MoonweelPvpRuntime.fillRounded(ctx, x, boxY, w, boxH, R6, 0xEE060C18);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, boxY, w, boxH, R6, COL_BORDER_IDLE);

        List<MoonweelSocialBridge.ChatRecord> msgs = MoonweelSocialBridge.getRecentMessages();
        if (msgs.isEmpty()) {
            ctx.method_51433(font, "Henüz mesaj yok. Aşağıdan yazıp Enter’a bas!", x + 10, boxY + boxH / 2 - 4, 0xFF64748B, false);
        } else {
            List<WrappedChatLine> lines = wrapChatMessages(font, msgs, Math.max(60, w - 16));
            int lineH = 12;
            int maxLines = Math.max(1, (boxH - 10) / lineH);
            int start = Math.max(0, lines.size() - maxLines);
            int ly = boxY + 6;
            for (int i = start; i < lines.size(); i++) {
                WrappedChatLine ln = lines.get(i);
                if (ln.user != null) {
                    int uw = font.method_1727(ln.user);
                    ctx.method_51433(font, ln.user, x + 8, ly, 0xFF38BDF8, true);
                    ctx.method_51433(font, ln.text, x + 8 + uw, ly, 0xFFE2E8F0, false);
                } else {
                    ctx.method_51433(font, ln.text, x + 16, ly, 0xFFCBD5E1, false);
                }
                ly += lineH;
            }
        }

        int inpY = y + h - 22;
        int sendW = 56;
        int inpW = w - sendW - 5;
        MoonweelPvpRuntime.fillRounded(ctx, x, inpY, inpW, 22, R4, 0xF0091224);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, inpY, inpW, 22, R4, chatSelectAll ? COL_BORDER_ON : 0xFF28558A);
        boolean blink = ((System.currentTimeMillis() / 480L) & 1L) == 0L;

        int len = chatDraft.length();
        if (chatCursor < 0) chatCursor = 0;
        if (chatCursor > len) chatCursor = len;

        if (len == 0) {
            chatScroll = 0;
            chatSelectAll = false;
            ctx.method_51433(font, "Mesaj yaz veya Ctrl+V ile yapıştır...", x + 7, inpY + 7, 0xFF64748B, false);
            if (blink) {
                ctx.method_25294(x + 7, inpY + 5, x + 8, inpY + 17, 0xFF38BDF8);
            }
        } else {
            String full = chatDraft.toString();
            String cntTxt = len + "/" + MAX_CHAT_LEN;
            int cntW = font.method_1727(cntTxt);
            int textMaxW = Math.max(40, inpW - cntW - 20);

            if (chatScroll > chatCursor) chatScroll = chatCursor;
            if (chatScroll > len) chatScroll = len;
            while (chatScroll < chatCursor && font.method_1727(full.substring(chatScroll, chatCursor)) > textMaxW) {
                chatScroll++;
            }
            while (chatScroll > 0 && font.method_1727(full.substring(chatScroll - 1)) <= textMaxW) {
                chatScroll--;
            }

            String visible = font.method_27523(full.substring(chatScroll), textMaxW);
            if (chatSelectAll) {
                int selW = Math.min(textMaxW, font.method_1727(visible) + 2);
                ctx.method_25294(x + 6, inpY + 4, x + 6 + selW, inpY + 18, 0x5538BDF8);
            }
            ctx.method_51433(font, visible, x + 7, inpY + 7, 0xFFFFFFFF, false);

            if (blink && !chatSelectAll) {
                int beforePx = font.method_1727(full.substring(chatScroll, chatCursor));
                int caretX = Math.min(x + 7 + textMaxW, x + 7 + beforePx);
                ctx.method_25294(caretX, inpY + 5, caretX + 1, inpY + 17, 0xFF38BDF8);
            }

            int cntColor = len >= (MAX_CHAT_LEN - 20) ? 0xFFFBBF24 : 0xFF64748B;
            ctx.method_51433(font, cntTxt, x + inpW - cntW - 6, inpY + 7, cntColor, false);
        }

        int sendX = x + inpW + 5;
        boolean sendHov = hit(mx, my, sendX, inpY, sendW, 22);
        MoonweelPvpRuntime.fillRounded(ctx, sendX, inpY, sendW, 22, R4, sendHov ? 0xFF38BDF8 : 0xFF0EA5E9);
        int swTxt = font.method_1727("Gönder");
        ctx.method_51433(font, "Gönder", sendX + (sendW - swTxt) / 2, inpY + 7, 0xFF04101E, false);
    }

    // ==================== SHARED UI HELPERS ====================
    private void drawPillChip(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, boolean active, int mx, int my) {
        boolean hov = hit(mx, my, x, y, w, h);
        int bg = active ? 0xFF0EA5E9 : (hov ? COL_CARD_BG_HOV : COL_CARD_BG);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R4, active ? 0xFF7DD3FC : (hov ? COL_BORDER_HOV : COL_BORDER_IDLE));
        String txt = font.method_27523(label, Math.max(8, w - 6));
        int lw = font.method_1727(txt);
        ctx.method_51433(font, txt, x + (w - lw) / 2, y + (h - 8) / 2, active ? 0xFF04101E : 0xFFE2E8F0, !active);
    }

    private void drawDangerChip(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, int mx, int my) {
        boolean hov = hit(mx, my, x, y, w, h);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, hov ? 0xFFE11D48 : 0xFF4C0E20);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R4, 0xFFFB7185);
        int lw = font.method_1727(label);
        ctx.method_51433(font, label, x + (w - lw) / 2, y + (h - 8) / 2, hov ? 0xFFFFFFFF : 0xFFFDA4AF, false);
    }

    private void drawCompactToggle(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, boolean on, int mx, int my) {
        boolean hov = hit(mx, my, x, y, w, h);
        int bg = on ? (hov ? 0xF5112848 : COL_CARD_BG_ON) : (hov ? COL_CARD_BG_HOV : COL_CARD_BG);
        MoonweelPvpRuntime.fillRounded(ctx, x, y, w, h, R4, bg);
        MoonweelPvpRuntime.drawRoundedBorder(ctx, x, y, w, h, R4, on ? 0xFF2875B8 : (hov ? COL_BORDER_HOV : COL_BORDER_IDLE));
        String txt = font.method_27523(label, Math.max(10, w - 31));
        ctx.method_51433(font, txt, x + 6, y + (h - 8) / 2, on ? 0xFFFFFFFF : 0xFF94A3B8, false);
        int swX = x + w - 23;
        int swY = y + (h - 10) / 2;
        MoonweelPvpRuntime.fillRounded(ctx, swX, swY, 18, 10, R4, on ? 0xFF0EA5E9 : 0xFF1E293B);
        MoonweelPvpRuntime.fillRounded(ctx, on ? swX + 10 : swX + 2, swY + 2, 6, 6, R4, on ? 0xFFFFFFFF : 0xFF94A3B8);
    }

    private void pushSetting(String key, Object val) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put(key, val);
        Map<String, Object> wrap = new LinkedHashMap<>();
        wrap.put("settings", s);
        MoonweelClientBridge.sendAction("updateSettings", wrap);
    }

    private void submitChatDraft() {
        String text = chatDraft.toString().trim();
        if (text.isEmpty()) return;
        chatDraft.setLength(0);
        chatCursor = 0;
        chatScroll = 0;
        chatSelectAll = false;
        MoonweelSocialBridge.queueOutgoingChat(text);
        toast("Mesaj gönderildi.");
    }

    private static long glfwWindowHandle() {
        try {
            class_310 mc = class_310.method_1551();
            if (mc != null && mc.method_22683() != null) {
                return mc.method_22683().method_4490();
            }
        } catch (Throwable ignored) {}
        return 0L;
    }

    private static boolean isCtrlDown(long win) {
        if (win == 0L) return false;
        return GLFW.glfwGetKey(win, GLFW.GLFW_KEY_LEFT_CONTROL) == GLFW.GLFW_PRESS
                || GLFW.glfwGetKey(win, GLFW.GLFW_KEY_RIGHT_CONTROL) == GLFW.GLFW_PRESS;
    }

    private static String sanitizePastedText(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        StringBuilder sb = new StringBuilder(raw.length());
        boolean lastSpace = false;
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == '\r' || c == '\n' || c == '\t') {
                if (!lastSpace) {
                    sb.append(' ');
                    lastSpace = true;
                }
            } else if (c >= 32 && c != 127) {
                sb.append(c);
                lastSpace = (c == ' ');
            }
        }
        return sb.toString();
    }

    private void insertIntoChat(String s) {
        if (s == null || s.isEmpty()) return;
        if (chatSelectAll) {
            chatDraft.setLength(0);
            chatCursor = 0;
            chatScroll = 0;
            chatSelectAll = false;
        }
        if (chatCursor < 0) chatCursor = 0;
        if (chatCursor > chatDraft.length()) chatCursor = chatDraft.length();
        int room = MAX_CHAT_LEN - chatDraft.length();
        if (room <= 0) return;
        String add = s.length() > room ? s.substring(0, room) : s;
        chatDraft.insert(chatCursor, add);
        chatCursor += add.length();
    }

    // ==================== INPUT HANDLING ====================
    @Override
    public boolean method_25402(class_11909 click, boolean doubled) {
        double mx = toLocalX(click.comp_4798());
        double my = toLocalY(click.comp_4799());
        if (click.method_74245() != 0) return super.method_25402(click, doubled);

        int pw = panelW();
        int ph = panelH();
        int px = panelX();
        int py = panelY();

        if (!hit(mx, my, px, py, pw, ph)) {
            this.method_25419();
            return true;
        }

        // Header buttons (matched to 40px header + 104px left rail)
        int hudBtnW = 82;
        int hudBtnX = px + pw - hudBtnW - 34;
        int boostBtnW = 92;
        int boostBtnX = hudBtnX - boostBtnW - 6;
        if (hit(mx, my, boostBtnX, py + 10, boostBtnW, 20)) {
            boolean turboOn = "turbo-fps".equals(MoonweelBridgeMod.detectActiveFpsPreset());
            applyFpsPresetLive(turboOn ? "ultra-fps" : "turbo-fps");
            return true;
        }
        if (hit(mx, my, hudBtnX, py + 10, hudBtnW, 20)) {
            class_310 mc = class_310.method_1551();
            if (mc != null && mc.field_1687 != null) {
                mc.method_1507(new MoonweelHudEditorScreen(this));
            } else {
                toast("HUD Düzenle oyun içindeyken açılır.");
            }
            return true;
        }
        if (hit(mx, my, px + pw - 26, py + 10, 20, 20)) {
            this.method_25419();
            return true;
        }

        // Left rail tabs (7 tabs, 24px stride)
        int railW = railW();
        int bodyY = py + headerH() + 1;
        for (int t = 0; t < TAB_NAMES.length; t++) {
            if (hit(mx, my, px + 8, bodyY + 6 + t * 24, railW - 16, 21)) {
                if (activeTab != t) tabSwitchAtMs = System.currentTimeMillis();
                activeTab = t;
                previewShot = null;
                capturingKeybind = null;
                if (t == TAB_GALLERY) MoonweelClientBridge.getScreenshots(true);
                return true;
            }
        }

        int cx = px + railW + 11;
        int cy = bodyY + 8;
        int cw = pw - railW - 22;
        int ch = ph - headerH() - 22 - 14;

        switch (activeTab) {
            case TAB_PVP -> { return handlePvpClick(mx, my, cx, cy, cw, ch); }
            case TAB_CROSSHAIR -> { return handleCrosshairClick(mx, my, cx, cy, cw, ch); }
            case TAB_SKY -> { return handleSkyClick(mx, my, cx, cy, cw, ch); }
            case TAB_SPOTIFY -> { return handleSpotifyClick(mx, my, cx, cy, cw); }
            case TAB_ATMOS -> { return handleAtmosClick(mx, my, cx, cy, cw); }
            case TAB_GALLERY -> { return handleGalleryClick(mx, my, cx, cy, cw); }
            case TAB_CHAT -> {
                int inpY = cy + ch - 22;
                int sendW = 56;
                int inpW = cw - sendW - 5;
                if (hit(mx, my, cx + cw - sendW, inpY, sendW, 22)) {
                    submitChatDraft();
                    return true;
                }
                if (hit(mx, my, cx, inpY, inpW, 22)) {
                    chatSelectAll = false;
                    chatCursor = chatDraft.length();
                    return true;
                }
            }
        }
        return super.method_25402(click, doubled);
    }

    private boolean handleCrosshairClick(double mx, double my, int cx, int cy, int cw, int ch) {
        int togW = 112;
        if (hit(mx, my, cx + cw - togW, cy - 1, togW, 18)) {
            MoonweelHudConfig.crosshairEnabled = !MoonweelHudConfig.crosshairEnabled;
            MoonweelHudConfig.save();
            toast("Özel Nişangah " + (MoonweelHudConfig.crosshairEnabled ? "açıldı." : "kapatıldı."));
            return true;
        }

        int topY = cy + 22;
        int leftW = 142;
        int rightX = cx + leftW + 8;
        int rightW = cw - leftW - 8;

        // Color swatches
        int swY = topY + 104 + 6 + 11;
        int swCols = 8, swGap = 3;
        int swSize = (leftW - swGap * (swCols - 1)) / swCols;
        for (int i = 0; i < MoonweelCrosshairRenderer.COLOR_PALETTE.length; i++) {
            int sx = cx + i * (swSize + swGap);
            if (hit(mx, my, sx, swY, swSize, 16)) {
                MoonweelHudConfig.crosshairColor = MoonweelCrosshairRenderer.COLOR_PALETTE[i];
                MoonweelHudConfig.crosshairEnabled = true;
                MoonweelHudConfig.save();
                toast("Nişangah rengi güncellendi.");
                return true;
            }
        }

        // Left bottom toggles
        int togY1 = swY + 21;
        if (hit(mx, my, cx, togY1, leftW, 20)) {
            MoonweelHudConfig.crosshairOutline = !MoonweelHudConfig.crosshairOutline;
            MoonweelHudConfig.save();
            return true;
        }
        if (hit(mx, my, cx, togY1 + 24, leftW, 20)) {
            MoonweelHudConfig.crosshairTargetRed = !MoonweelHudConfig.crosshairTargetRed;
            MoonweelHudConfig.save();
            return true;
        }
        if (hit(mx, my, cx, togY1 + 48, leftW, 20)) {
            MoonweelHudConfig.crosshairDot = !MoonweelHudConfig.crosshairDot;
            MoonweelHudConfig.save();
            return true;
        }

        // 8 Preset cards
        int cols = 4, gapX = 5, gapY = 5;
        int cardW = (rightW - gapX * (cols - 1)) / cols;
        int cardH = 62;
        for (int i = 0; i < MoonweelCrosshairRenderer.STYLE_NAMES.length; i++) {
            int bx = rightX + (i % cols) * (cardW + gapX);
            int by = topY + (i / cols) * (cardH + gapY);
            if (hit(mx, my, bx, by, cardW, cardH)) {
                MoonweelHudConfig.applyCrosshairPreset(i);
                toast(MoonweelCrosshairRenderer.STYLE_NAMES[i] + " seçildi.");
                return true;
            }
        }

        // 3 Precision Steppers
        int rowY = topY + 2 * (cardH + gapY) + 6 + 12;
        int btnY = rowY + 17;
        int stGap = 6;
        int stW = (rightW - stGap * 2) / 3;
        // Boyut
        if (hit(mx, my, rightX + 4, btnY, 18, 16)) {
            MoonweelHudConfig.crosshairSize = Math.max(2, MoonweelHudConfig.crosshairSize - 1);
            MoonweelHudConfig.save();
            return true;
        }
        if (hit(mx, my, rightX + stW - 22, btnY, 18, 16)) {
            MoonweelHudConfig.crosshairSize = Math.min(10, MoonweelHudConfig.crosshairSize + 1);
            MoonweelHudConfig.save();
            return true;
        }
        // Kalınlık
        int x2 = rightX + stW + stGap;
        if (hit(mx, my, x2 + 4, btnY, 18, 16)) {
            MoonweelHudConfig.crosshairThickness = Math.max(1, MoonweelHudConfig.crosshairThickness - 1);
            MoonweelHudConfig.save();
            return true;
        }
        if (hit(mx, my, x2 + stW - 22, btnY, 18, 16)) {
            MoonweelHudConfig.crosshairThickness = Math.min(3, MoonweelHudConfig.crosshairThickness + 1);
            MoonweelHudConfig.save();
            return true;
        }
        // Boşluk
        int x3 = rightX + (stW + stGap) * 2;
        if (hit(mx, my, x3 + 4, btnY, 18, 16)) {
            MoonweelHudConfig.crosshairGap = Math.max(0, MoonweelHudConfig.crosshairGap - 1);
            MoonweelHudConfig.save();
            return true;
        }
        if (hit(mx, my, x3 + stW - 22, btnY, 18, 16)) {
            MoonweelHudConfig.crosshairGap = Math.min(8, MoonweelHudConfig.crosshairGap + 1);
            MoonweelHudConfig.save();
            return true;
        }
        return false;
    }

    private boolean handlePvpClick(double mx, double my, int cx, int cy, int cw, int ch) {
        int gapX = 7;
        int gapY = ch < 215 ? 3 : 4;
        int cardW = (cw - gapX) / 2;
        int cardH = Math.min(35, Math.max(24, (ch - 38 - gapY * 5) / 5));
        for (int i = 0; i < PVP_CARDS.length; i++) {
            int bx = cx + (i % 2) * (cardW + gapX);
            int by = cy + (i / 2) * (cardH + gapY);
            if (hit(mx, my, bx, by, cardW, cardH)) {
                if ("zoom".equals(PVP_CARDS[i].id)) {
                    // Clicking the keycap badge directly on the Optic Zoom card starts key capture!
                    int zkX = bx + cardW - 34 - 54;
                    int zkY = by + (cardH - 18) / 2;
                    if (hit(mx, my, zkX, zkY, 54, 18)) {
                        capturingKeybind = "zoom".equals(capturingKeybind) ? null : "zoom";
                        return true;
                    }
                }
                capturingKeybind = null;
                toggleCard(PVP_CARDS[i]);
                return true;
            }
        }

        // Keybind buttons strip
        int ky = Math.min(cy + 5 * (cardH + gapY) + 2, cy + ch - 35);
        int btnY = ky + 11;
        int btnH = Math.min(24, Math.max(18, cy + ch - btnY));
        int kGap = 6;
        int kw = (cw - kGap * 2) / 3;
        String[] slots = new String[] { "menu", "zoom", "hud" };
        for (int s = 0; s < slots.length; s++) {
            int sx = cx + s * (kw + kGap);
            if (hit(mx, my, sx, btnY, kw, btnH)) {
                capturingKeybind = slots[s].equals(capturingKeybind) ? null : slots[s];
                return true;
            }
        }
        capturingKeybind = null;
        return false;
    }

    private boolean handleSkyClick(double mx, double my, int cx, int cy, int cw, int ch) {
        List<MoonweelClientBridge.SkyItem> skies = MoonweelClientBridge.getSkies();
        int perPage = 6;
        int totalPages = Math.max(1, (skies.size() + perPage - 1) / perPage);

        int vanW = 68;
        int vanX = cx + cw - vanW - (totalPages > 1 ? 68 : 0);
        if (hit(mx, my, vanX, cy, vanW, 16)) {
            MoonweelClientBridge.setLocalActiveSky("");
            Map<String, Object> livePatch = new LinkedHashMap<>();
            livePatch.put("applySky", Boolean.TRUE);
            livePatch.put("skyPack", "");
            livePatch.put("skyboxifySunMoon", Boolean.TRUE);
            MoonweelBridgeMod.applyQuickClientPatch(livePatch);
            Map<String, Object> extra = new LinkedHashMap<>();
            extra.put("skyId", "");
            extra.put("onlySync", Boolean.TRUE);
            MoonweelClientBridge.sendAction("applySky", extra);
            toast("Varsayılan gökyüzü uygulandı!");
            return true;
        }
        if (totalPages > 1) {
            int px0 = cx + cw - 64;
            if (hit(mx, my, px0, cy, 18, 16)) {
                skyPage = (skyPage - 1 + totalPages) % totalPages;
                return true;
            }
            if (hit(mx, my, px0 + 46, cy, 18, 16)) {
                skyPage = (skyPage + 1) % totalPages;
                return true;
            }
        }

        int gridY = cy + 22;
        int cols = 3, gapX = 7, gapY = 7;
        int cardW = (cw - gapX * 2) / cols;
        int cardH = Math.min(84, Math.max(54, (ch - 54) / 2));
        int start = skyPage * perPage;
        int end = Math.min(skies.size(), start + perPage);
        for (int idx = start; idx < end; idx++) {
            MoonweelClientBridge.SkyItem item = skies.get(idx);
            int slot = idx - start;
            int bx = cx + (slot % cols) * (cardW + gapX);
            int by = gridY + (slot / cols) * (cardH + gapY);
            if (hit(mx, my, bx, by, cardW, cardH)) {
                MoonweelClientBridge.setLocalActiveSky(item.filename);
                boolean hasLocal = MoonweelBridgeMod.hasLocalSkyPack(item.filename);
                boolean sbLoaded = MoonweelBridgeMod.isSkyboxifyLoaded();
                if (hasLocal) {
                    Map<String, Object> livePatch = new LinkedHashMap<>();
                    livePatch.put("applySky", Boolean.TRUE);
                    livePatch.put("skyPack", item.filename);
                    livePatch.put("sky", Boolean.TRUE);
                    livePatch.put("skyColors", Boolean.TRUE);
                    livePatch.put("skyboxifySmooth", Boolean.TRUE);
                    livePatch.put("skyboxifySunMoon", Boolean.FALSE);
                    MoonweelBridgeMod.applyQuickClientPatch(livePatch);
                    Map<String, Object> extra = new LinkedHashMap<>();
                    extra.put("skyId", item.id);
                    extra.put("onlySync", Boolean.TRUE);
                    MoonweelClientBridge.sendAction("applySky", extra);
                    toast(sbLoaded
                            ? (item.name + " gökyüzü uygulandı!")
                            : (item.name + " seçildi — Skyboxify için oyunu 1 kez yeniden başlat!"));
                } else {
                    Map<String, Object> extra = new LinkedHashMap<>();
                    extra.put("skyId", item.id);
                    MoonweelClientBridge.sendAction("applySky", extra);
                    toast(sbLoaded
                            ? (item.name + " gökyüzü indiriliyor...")
                            : (item.name + " + Skyboxify indiriliyor (sonra 1 kez yeniden başlat)..."));
                }
                return true;
            }
        }

        int botY = cy + ch - 24;
        int bw = (cw - 12) / 4;
        if (hit(mx, my, cx, botY, bw, 22)) {
            boolean next = !MoonweelClientBridge.isSkyboxifySmooth();
            MoonweelClientBridge.setLocalSmooth(next);
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("skyboxifySmooth", next);
            MoonweelBridgeMod.applyQuickClientPatch(p);
            toast("Yumuşak gökyüzü " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        if (hit(mx, my, cx + bw + 4, botY, bw, 22)) {
            boolean next = !MoonweelClientBridge.isSkyboxifySunMoon();
            MoonweelClientBridge.setLocalSunMoon(next);
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("skyboxifySunMoon", next);
            MoonweelBridgeMod.applyQuickClientPatch(p);
            toast("Güneş / Ay " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        if (hit(mx, my, cx + (bw + 4) * 2, botY, bw, 22)) {
            boolean next = !MoonweelClientBridge.isSkyFog();
            MoonweelClientBridge.setLocalSkyFog(next);
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("skyFog", next);
            MoonweelBridgeMod.applyQuickClientPatch(p);
            toast("Gökyüzü sisi " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        if (hit(mx, my, cx + (bw + 4) * 3, botY, bw, 22)) {
            boolean next = !MoonweelSocialBridge.isWinterSnowEnabled();
            MoonweelSocialBridge.setWinterSnow(next);
            pushSetting("winterSnowInGame", next);
            toast("Kar Yağışı " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        return false;
    }

    private boolean handleSpotifyClick(double mx, double my, int cx, int cy, int cw) {
        class_310 mc = class_310.method_1551();
        MoonweelNativeOverlay.UiMediaView mv = MoonweelNativeOverlay.getUiMediaView(mc);
        boolean useOpt = (System.currentTimeMillis() - optAppliedAtMs) < 3000L;
        boolean hudOn = useOpt && optHudOn != null ? optHudOn : mv.hudEnabled;
        boolean lyrOn = useOpt && optLyricsOn != null ? optLyricsOn : mv.lyricsEnabled;
        long lyrOff = useOpt && optLyricsOffset != null ? optLyricsOffset : mv.lyricsOffsetMs;

        // Transport controls
        int tx = cx + 70;
        int infoW = cw - 80;
        int trY = cy + 48;
        int trW = (infoW - 8) / 3;
        if (hit(mx, my, tx, trY, trW, 18)) {
            Map<String, Object> ex = new LinkedHashMap<>();
            ex.put("cmd", "prev");
            MoonweelClientBridge.sendAction("mediaCommand", ex);
            toast("Önceki parça");
            return true;
        }
        if (hit(mx, my, tx + trW + 4, trY, trW, 18)) {
            Map<String, Object> ex = new LinkedHashMap<>();
            ex.put("cmd", "playpause");
            MoonweelClientBridge.sendAction("mediaCommand", ex);
            toast(mv.playing ? "Duraklatıldı" : "Oynatılıyor");
            return true;
        }
        if (hit(mx, my, tx + (trW + 4) * 2, trY, trW, 18)) {
            Map<String, Object> ex = new LinkedHashMap<>();
            ex.put("cmd", "next");
            MoonweelClientBridge.sendAction("mediaCommand", ex);
            toast("Sonraki parça");
            return true;
        }

        // Music HUD toggle & corners
        int mRowY = cy + 84;
        int leftToggleW = 112;
        if (hit(mx, my, cx, mRowY + 12, leftToggleW, 22)) {
            optHudOn = !hudOn;
            optAppliedAtMs = System.currentTimeMillis();
            pushSetting("musicHudEnabled", optHudOn);
            toast("Müzik HUD " + (optHudOn ? "açıldı." : "kapatıldı."));
            return true;
        }
        int cStart = cx + leftToggleW + 6;
        int cW = (cw - leftToggleW - 6 - 9) / 4;
        for (int i = 0; i < CORNERS.length; i++) {
            if (hit(mx, my, cStart + i * (cW + 3), mRowY + 12, cW, 22)) {
                optHudCorner = CORNERS[i][0];
                optAppliedAtMs = System.currentTimeMillis();
                pushSetting("musicHudCorner", optHudCorner);
                toast("Müzik HUD köşesi: " + CORNERS[i][1]);
                return true;
            }
        }

        // 3D Lyrics toggle + mode
        int lRowY = mRowY + 44;
        int halfW = (cw - 6) / 2;
        if (hit(mx, my, cx, lRowY + 12, halfW, 22)) {
            optLyricsOn = !lyrOn;
            optAppliedAtMs = System.currentTimeMillis();
            pushSetting("musicLyricsEnabled", optLyricsOn);
            toast("Şarkı sözleri " + (optLyricsOn ? "açıldı." : "kapatıldı."));
            return true;
        }
        int modeW = (halfW - 3) / 2;
        if (hit(mx, my, cx + halfW + 6, lRowY + 12, modeW, 22)) {
            optLyricsMode = "3d";
            optAppliedAtMs = System.currentTimeMillis();
            pushSetting("musicLyricsMode", "3d");
            toast("Şarkı sözleri: 3D Dünya");
            return true;
        }
        if (hit(mx, my, cx + halfW + 6 + modeW + 3, lRowY + 12, modeW, 22)) {
            optLyricsMode = "2d";
            optAppliedAtMs = System.currentTimeMillis();
            pushSetting("musicLyricsMode", "2d");
            toast("Şarkı sözleri: 2D Ekran");
            return true;
        }

        // Position chips
        int posY = lRowY + 40;
        int pW = (cw - 6) / 3;
        for (int i = 0; i < LYRICS_POS.length; i++) {
            if (hit(mx, my, cx + i * (pW + 3), posY, pW, 20)) {
                optLyricsPos = LYRICS_POS[i][0];
                optAppliedAtMs = System.currentTimeMillis();
                pushSetting("musicLyricsPosition", optLyricsPos);
                toast("Söz konumu: " + LYRICS_POS[i][1]);
                return true;
            }
        }

        // Rhythm Sync Offset (-100ms / reset / +100ms)
        int syncY = posY + 26;
        int sx0 = cx + 94;
        int swRest = cw - 94;
        int b1 = 62, b3 = 62, b2 = swRest - b1 - b3 - 8;
        if (hit(mx, my, sx0, syncY, b1, 20)) {
            optLyricsOffset = Math.max(-3000L, lyrOff - 100L);
            optAppliedAtMs = System.currentTimeMillis();
            pushSetting("musicLyricsOffsetMs", optLyricsOffset);
            toast("Ritim senkronu: " + optLyricsOffset + " ms");
            return true;
        }
        if (hit(mx, my, sx0 + b1 + 4, syncY, b2, 20)) {
            optLyricsOffset = 0L;
            optAppliedAtMs = System.currentTimeMillis();
            pushSetting("musicLyricsOffsetMs", 0);
            toast("Ritim senkronu sıfırlandı (0 ms)");
            return true;
        }
        if (hit(mx, my, sx0 + b1 + 4 + b2 + 4, syncY, b3, 20)) {
            optLyricsOffset = Math.min(3000L, lyrOff + 100L);
            optAppliedAtMs = System.currentTimeMillis();
            pushSetting("musicLyricsOffsetMs", optLyricsOffset);
            toast("Ritim senkronu: +" + optLyricsOffset + " ms");
            return true;
        }
        return false;
    }

    private boolean handleAtmosClick(double mx, double my, int cx, int cy, int cw) {
        int skyBannerH = 34;
        if (hit(mx, my, cx, cy, cw, skyBannerH)) {
            activeTab = TAB_SKY;
            previewShot = null;
            capturingKeybind = null;
            return true;
        }

        int fy = cy + skyBannerH + 6;
        int cardY = fy + 11;
        int cardH = 62;
        int gap = 6;
        int cardW = (cw - gap * 2) / 3;
        for (int i = 0; i < FPS_CARDS.length; i++) {
            int bx = cx + i * (cardW + gap);
            if (hit(mx, my, bx, cardY, cardW, cardH)) {
                applyFpsPresetLive(FPS_CARDS[i][0]);
                return true;
            }
        }

        int sy = cardY + cardH + 6;
        int bw = (cw - 15) / 6;
        for (int i = 0; i < TIME_OPTIONS.length; i++) {
            if (hit(mx, my, cx + i * (bw + 3), sy + 11, bw, 19)) {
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

        int wy = sy + 35;
        int ww = (cw - 9) / 4;
        for (int i = 0; i < WEATHER_OPTIONS.length; i++) {
            if (hit(mx, my, cx + i * (ww + 3), wy + 11, ww, 19)) {
                String wKey = WEATHER_OPTIONS[i][0];
                MoonweelHudConfig.clientWeather = wKey;
                MoonweelHudConfig.save();
                Map<String, Object> p = new LinkedHashMap<>();
                if ("server".equals(wKey)) {
                    p.put("weatherEnabled", false);
                } else {
                    p.put("weatherEnabled", true);
                    p.put("clientWeather", wKey.toUpperCase(Locale.ROOT));
                }
                MoonweelBridgeMod.applyQuickClientPatch(p);
                toast("Hava: " + WEATHER_OPTIONS[i][1]);
                return true;
            }
        }

        int ty = wy + 35;
        int tw = (cw - 6) / 2;
        if (hit(mx, my, cx, ty + 11, tw, 21)) {
            boolean next = !MoonweelSocialBridge.isWinterSnowEnabled();
            MoonweelSocialBridge.setWinterSnow(next);
            pushSetting("winterSnowInGame", next);
            toast("Kar Yağışı " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        if (hit(mx, my, cx + tw + 6, ty + 11, tw, 21)) {
            boolean next = !MoonweelSocialBridge.isShowSelfNametag();
            MoonweelSocialBridge.setShowSelfNametag(next);
            pushSetting("socialSelfNametag", next);
            toast("F5 Kendi Adın " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        if (hit(mx, my, cx, ty + 36, tw, 21)) {
            boolean next = !MoonweelSocialBridge.isShowTabBadge();
            MoonweelSocialBridge.setShowTabBadge(next);
            pushSetting("socialTabBadge", next);
            toast("TAB M Rozeti " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        if (hit(mx, my, cx + tw + 6, ty + 36, tw, 21)) {
            boolean next = !MoonweelSocialBridge.isEchoChat();
            MoonweelSocialBridge.setEchoChat(next);
            pushSetting("socialChatEcho", next);
            toast("Sohbet yansıtması " + (next ? "açıldı." : "kapatıldı."));
            return true;
        }
        return false;
    }

    private boolean handleGalleryClick(double mx, double my, int cx, int cy, int cw) {
        if (previewShot != null) {
            if (hit(mx, my, cx, cy, 52, 18)) {
                previewShot = null;
                return true;
            }
            if (hit(mx, my, cx + cw - 122, cy, 72, 18)) {
                MoonweelClientBridge.sendAction("openScreenshots", null);
                toast("Fotoğraflar klasörü açıldı.");
                return true;
            }
            if (hit(mx, my, cx + cw - 46, cy, 46, 18)) {
                MoonweelClientBridge.deleteScreenshot(previewShot);
                previewShot = null;
                toast("Fotoğraf silindi.");
                return true;
            }
            return false;
        }

        List<MoonweelClientBridge.ShotItem> shots = MoonweelClientBridge.getScreenshots(false);
        int perPage = 6;
        int totalPages = Math.max(1, (shots.size() + perPage - 1) / perPage);
        int openW = 70, refW = 48;
        int pageBlockW = totalPages > 1 ? 66 : 0;

        if (hit(mx, my, cx + cw - pageBlockW - openW - refW - 6, cy, refW, 18)) {
            MoonweelClientBridge.getScreenshots(true);
            toast("Galeri yenilendi.");
            return true;
        }
        if (hit(mx, my, cx + cw - pageBlockW - openW - 2, cy, openW, 18)) {
            MoonweelClientBridge.sendAction("openScreenshots", null);
            toast("Fotoğraflar klasörü açıldı.");
            return true;
        }
        if (totalPages > 1) {
            int px0 = cx + cw - 62;
            if (hit(mx, my, px0, cy, 18, 18)) {
                galleryPage = (galleryPage - 1 + totalPages) % totalPages;
                return true;
            }
            if (hit(mx, my, px0 + 44, cy, 18, 18)) {
                galleryPage = (galleryPage + 1) % totalPages;
                return true;
            }
        }

        int gridY = cy + 24;
        int cols = 3, gapX = 7, gapY = 7;
        int cardW = (cw - gapX * 2) / cols;
        int cardH = 98;
        int start = galleryPage * perPage;
        int end = Math.min(shots.size(), start + perPage);
        for (int idx = start; idx < end; idx++) {
            int slot = idx - start;
            int bx = cx + (slot % cols) * (cardW + gapX);
            int by = gridY + (slot / cols) * (cardH + gapY);
            if (hit(mx, my, bx, by, cardW, cardH)) {
                previewShot = shots.get(idx);
                return true;
            }
        }
        return false;
    }

    @Override
    public boolean method_25404(class_11908 input) {
        int key = input.comp_4795();
        if (capturingKeybind != null) {
            if (key == GLFW.GLFW_KEY_ESCAPE || key == GLFW.GLFW_KEY_BACKSPACE || key == GLFW.GLFW_KEY_DELETE) {
                switch (capturingKeybind) {
                    case "menu" -> {
                        MoonweelHudConfig.menuKeyCode = GLFW.GLFW_KEY_F9;
                        toast("Menü tuşu sıfırlandı (Sağ Shift / F9).");
                    }
                    case "zoom" -> {
                        MoonweelHudConfig.zoomKeyCode = 0;
                        toast("Optic Zoom tuşu sıfırlandı (Atanmadı).");
                    }
                    case "hud" -> {
                        MoonweelHudConfig.hudEditorKeyCode = 0;
                        toast("HUD Editör tuşu sıfırlandı (Atanmadı).");
                    }
                }
                capturingKeybind = null;
                MoonweelPvpRuntime.suppressMenuToggle(400L);
                MoonweelHudConfig.save();
                return true;
            }
            if (key == GLFW.GLFW_KEY_LEFT_SUPER || key == GLFW.GLFW_KEY_RIGHT_SUPER || key == GLFW.GLFW_KEY_MENU) {
                toast("Windows tuşu atanamaz — başka bir tuş seç (ör. V, Z, R, Alt).");
                return true;
            }
            if (key >= 32 && key <= 346) {
                switch (capturingKeybind) {
                    case "menu" -> {
                        MoonweelHudConfig.menuKeyCode = key;
                        toast("Menü tuşu: " + MoonweelHudConfig.keyName(key));
                    }
                    case "zoom" -> {
                        MoonweelHudConfig.zoomKeyCode = key;
                        toast("Optic Zoom tuşu: " + MoonweelHudConfig.keyName(key));
                    }
                    case "hud" -> {
                        MoonweelHudConfig.hudEditorKeyCode = key;
                        toast("HUD Editör tuşu: " + MoonweelHudConfig.keyName(key));
                    }
                }
                capturingKeybind = null;
                MoonweelPvpRuntime.suppressMenuToggle(400L);
                MoonweelHudConfig.save();
                return true;
            }
            return true;
        }
        if (key == GLFW.GLFW_KEY_ESCAPE) {
            if (previewShot != null) {
                previewShot = null;
                return true;
            }
            this.method_25419();
            return true;
        }
        int menuKey = MoonweelHudConfig.menuKeyCode > 0 ? MoonweelHudConfig.menuKeyCode : GLFW.GLFW_KEY_F9;
        boolean isFunctionOrModMenuKey = menuKey >= 256;
        if ((activeTab != TAB_CHAT || isFunctionOrModMenuKey)
                && (key == menuKey || (menuKey == GLFW.GLFW_KEY_F9 && key == GLFW.GLFW_KEY_RIGHT_SHIFT))) {
            this.method_25419();
            return true;
        }
        if (activeTab == TAB_CHAT) {
            long win = glfwWindowHandle();
            boolean ctrl = isCtrlDown(win);
            if (ctrl) {
                if (key == GLFW.GLFW_KEY_A) {
                    if (chatDraft.length() > 0) {
                        chatSelectAll = true;
                        chatCursor = chatDraft.length();
                    }
                    return true;
                }
                if (key == GLFW.GLFW_KEY_C) {
                    if (win != 0L && chatDraft.length() > 0) {
                        try {
                            GLFW.glfwSetClipboardString(win, chatDraft.toString());
                            toast("Kopyalandı.");
                        } catch (Throwable ignored) {}
                    }
                    return true;
                }
                if (key == GLFW.GLFW_KEY_X) {
                    if (win != 0L && chatDraft.length() > 0) {
                        try {
                            GLFW.glfwSetClipboardString(win, chatDraft.toString());
                        } catch (Throwable ignored) {}
                        chatDraft.setLength(0);
                        chatCursor = 0;
                        chatScroll = 0;
                        chatSelectAll = false;
                        toast("Kesildi.");
                    }
                    return true;
                }
                if (key == GLFW.GLFW_KEY_V) {
                    if (win != 0L) {
                        try {
                            String clip = GLFW.glfwGetClipboardString(win);
                            String clean = sanitizePastedText(clip);
                            if (!clean.isEmpty()) {
                                int beforeLen = chatSelectAll ? 0 : chatDraft.length();
                                insertIntoChat(clean);
                                if (beforeLen + clean.length() > MAX_CHAT_LEN) {
                                    toast("Yapıştırıldı (" + MAX_CHAT_LEN + " karakter sınırı).");
                                }
                            }
                        } catch (Throwable ignored) {}
                    }
                    return true;
                }
                if (key == GLFW.GLFW_KEY_BACKSPACE) {
                    if (chatSelectAll) {
                        chatDraft.setLength(0);
                        chatCursor = 0;
                        chatScroll = 0;
                        chatSelectAll = false;
                    } else if (chatCursor > 0) {
                        int i = chatCursor;
                        while (i > 0 && chatDraft.charAt(i - 1) == ' ') i--;
                        while (i > 0 && chatDraft.charAt(i - 1) != ' ') i--;
                        chatDraft.delete(i, chatCursor);
                        chatCursor = i;
                    }
                    return true;
                }
            }
            if (key == GLFW.GLFW_KEY_BACKSPACE) {
                if (chatSelectAll) {
                    chatDraft.setLength(0);
                    chatCursor = 0;
                    chatScroll = 0;
                    chatSelectAll = false;
                } else if (chatCursor > 0 && chatDraft.length() > 0) {
                    chatDraft.deleteCharAt(chatCursor - 1);
                    chatCursor--;
                }
                return true;
            }
            if (key == GLFW.GLFW_KEY_DELETE) {
                if (chatSelectAll) {
                    chatDraft.setLength(0);
                    chatCursor = 0;
                    chatScroll = 0;
                    chatSelectAll = false;
                } else if (chatCursor < chatDraft.length()) {
                    chatDraft.deleteCharAt(chatCursor);
                }
                return true;
            }
            if (key == GLFW.GLFW_KEY_LEFT) {
                if (chatSelectAll) {
                    chatSelectAll = false;
                    chatCursor = 0;
                } else if (chatCursor > 0) {
                    chatCursor--;
                }
                return true;
            }
            if (key == GLFW.GLFW_KEY_RIGHT) {
                if (chatSelectAll) {
                    chatSelectAll = false;
                    chatCursor = chatDraft.length();
                } else if (chatCursor < chatDraft.length()) {
                    chatCursor++;
                }
                return true;
            }
            if (key == GLFW.GLFW_KEY_HOME) {
                chatSelectAll = false;
                chatCursor = 0;
                return true;
            }
            if (key == GLFW.GLFW_KEY_END) {
                chatSelectAll = false;
                chatCursor = chatDraft.length();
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
            if (isCtrlDown(glfwWindowHandle())) return true;
            String s = input.method_74226();
            if (s != null && !s.isEmpty()) {
                String clean = sanitizePastedText(s);
                if (!clean.isEmpty()) {
                    insertIntoChat(clean);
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
