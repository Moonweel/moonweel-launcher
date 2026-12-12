package net.moonweel.bridge;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Persistent configuration for Moonweel Client 2.0 native HUD widgets and PvP modules.
 * Saved to config/moonweel-hud.json with normalized 0..1 screen anchors so layouts
 * stay crisp across Windowed and Exclusive F11 Fullscreen resolutions.
 */
public final class MoonweelHudConfig {
    public static final int STYLE_PNG = 0;      // Transparent floating PNG-style (default v3.0.5)
    public static final int STYLE_GLASS = 1;    // Subtle dark glass pill
    public static final int STYLE_SAPPHIRE = 2; // Sapphire edge card
    public static final int STYLE_DARK = 3;     // Solid obsidian pill
    public static final int CURRENT_HUD_VERSION = 2;

    public static final class WidgetSlot {
        public final String id;
        public final String label;
        public boolean enabled;
        public float relX;
        public float relY;
        public float scale;
        public int style;

        // Cached last-rendered bounds in scaled GUI pixels (for HUD Editor hit-testing)
        public int lastX;
        public int lastY;
        public int lastW = 80;
        public int lastH = 20;

        WidgetSlot(String id, String label, boolean enabled, float relX, float relY, float scale, int style) {
            this.id = id;
            this.label = label;
            this.enabled = enabled;
            this.relX = relX;
            this.relY = relY;
            this.scale = scale;
            this.style = style;
        }
    }

    private static volatile Path configPath;
    private static volatile long lastSavedMtime = -1L;
    private static final Map<String, WidgetSlot> widgets = new LinkedHashMap<>();
    public static volatile int hudVersion = CURRENT_HUD_VERSION;

    // PvP & Utility Toggles
    public static volatile boolean toggleSprint = true;
    public static volatile boolean fullbright = false;
    public static volatile boolean zoomEnabled = true;
    public static volatile float zoomFactor = 0.24f; // ~4x zoom, scroll-adjustable 0.12..0.60
    public static volatile boolean snapToGrid = true;
    public static volatile int accentColor = 0xFF38BDF8;
    public static volatile String clientTime = "server";
    public static volatile String clientWeather = "server";
    public static volatile String fpsPreset = ""; // "turbo-fps" | "ultra-fps" | "balanced" | "sky-visual" | "" (auto)

    // Customizable GLFW Keybinds (default: F9 = 298, C = 67, HUD Editor = 0/unbound)
    public static volatile int menuKeyCode = 298;      // GLFW_KEY_F9 (also supports Right Shift when F9)
    public static volatile int zoomKeyCode = 67;       // GLFW_KEY_C
    public static volatile int hudEditorKeyCode = 0;   // Unbound by default

    // Built-in Custom PvP Crosshair Studio (8 curated presets + full customization)
    public static volatile boolean crosshairEnabled = false;
    public static volatile int crosshairStyle = 2;          // 0=Plus, 1=Dot, 2=OpenPlus, 3=PlusDot, 4=Circle, 5=T, 6=X, 7=Chevron
    public static volatile int crosshairSize = 4;           // 2..10
    public static volatile int crosshairThickness = 1;      // 1..3
    public static volatile int crosshairGap = 2;            // 0..8
    public static volatile boolean crosshairOutline = true;
    public static volatile boolean crosshairDot = false;
    public static volatile boolean crosshairTargetRed = true;
    public static volatile int crosshairColor = 0xFFFFFFFF;

    public static void applyCrosshairPreset(int style) {
        crosshairEnabled = true;
        crosshairStyle = Math.max(0, Math.min(7, style));
        switch (crosshairStyle) {
            case 0 -> { crosshairSize = 5; crosshairThickness = 1; crosshairGap = 0; crosshairDot = false; crosshairOutline = true; } // Klasik Artı
            case 1 -> { crosshairSize = 3; crosshairThickness = 2; crosshairGap = 0; crosshairDot = true;  crosshairOutline = true; } // Nokta
            case 2 -> { crosshairSize = 4; crosshairThickness = 1; crosshairGap = 2; crosshairDot = false; crosshairOutline = true; } // Açık Artı
            case 3 -> { crosshairSize = 4; crosshairThickness = 1; crosshairGap = 2; crosshairDot = true;  crosshairOutline = true; } // Artı + Nokta
            case 4 -> { crosshairSize = 4; crosshairThickness = 1; crosshairGap = 2; crosshairDot = true;  crosshairOutline = true; } // Çember
            case 5 -> { crosshairSize = 4; crosshairThickness = 1; crosshairGap = 2; crosshairDot = false; crosshairOutline = true; } // T-Nişangah
            case 6 -> { crosshairSize = 4; crosshairThickness = 1; crosshairGap = 1; crosshairDot = false; crosshairOutline = true; } // Çarpı (X)
            case 7 -> { crosshairSize = 4; crosshairThickness = 1; crosshairGap = 1; crosshairDot = false; crosshairOutline = true; } // Ok (Chevron)
        }
        save();
    }

    public static String keyName(int code) {
        if (code <= 0) return "Atanmadı";
        if (code >= 65 && code <= 90) return String.valueOf((char) code);
        if (code >= 48 && code <= 57) return String.valueOf((char) code);
        if (code >= 290 && code <= 301) return "F" + (code - 289);
        return switch (code) {
            case 344 -> "Sağ Shift";
            case 340 -> "Sol Shift";
            case 341 -> "Sol Ctrl";
            case 345 -> "Sağ Ctrl";
            case 342 -> "Sol Alt";
            case 346 -> "Sağ Alt";
            case 258 -> "Tab";
            case 260 -> "Insert";
            case 261 -> "Delete";
            case 268 -> "Home";
            case 269 -> "End";
            case 266 -> "PgUp";
            case 267 -> "PgDn";
            case 280 -> "CapsLock";
            case 32 -> "Boşluk";
            case 96 -> "É / ~";
            case 45 -> "-";
            case 61 -> "=";
            case 91 -> "[";
            case 93 -> "]";
            default -> "Tuş #" + code;
        };
    }

    static {
        initDefaults();
    }

    public static void initDefaults() {
        widgets.clear();
        hudVersion = CURRENT_HUD_VERSION;
        widgets.put("fps", new WidgetSlot("fps", "FPS & Ping", true, 0.010f, 0.014f, 0.92f, STYLE_PNG));
        widgets.put("cps", new WidgetSlot("cps", "CPS Sayacı", true, 0.010f, 0.052f, 0.92f, STYLE_PNG));
        widgets.put("sprint", new WidgetSlot("sprint", "Toggle Sprint", true, 0.010f, 0.090f, 0.88f, STYLE_PNG));
        widgets.put("coords", new WidgetSlot("coords", "Koordinat", false, 0.010f, 0.128f, 0.88f, STYLE_PNG));
        widgets.put("keystrokes", new WidgetSlot("keystrokes", "Keystrokes", false, 0.010f, 0.174f, 0.90f, STYLE_PNG));
        widgets.put("pvp", new WidgetSlot("pvp", "Totem & Pearl", true, 0.500f, 0.828f, 0.90f, STYLE_PNG));
        widgets.put("armor", new WidgetSlot("armor", "Zırh HUD", true, 0.942f, 0.650f, 0.90f, STYLE_PNG));
        widgets.put("potions", new WidgetSlot("potions", "İksir Süreleri", true, 0.010f, 0.430f, 0.88f, STYLE_PNG));
    }

    public static void resetLayout() {
        boolean sprintEn = toggleSprint;
        boolean fbEn = fullbright;
        boolean zmEn = zoomEnabled;
        int mk = menuKeyCode, zk = zoomKeyCode, hk = hudEditorKeyCode;
        initDefaults();
        toggleSprint = sprintEn;
        fullbright = fbEn;
        zoomEnabled = zmEn;
        menuKeyCode = mk;
        zoomKeyCode = zk;
        hudEditorKeyCode = hk;
        save();
    }

    public static WidgetSlot get(String id) {
        return widgets.get(id);
    }

    public static Map<String, WidgetSlot> allWidgets() {
        return widgets;
    }

    public static String styleName(int style) {
        return switch (Math.floorMod(style, 4)) {
            case STYLE_GLASS -> "Cam";
            case STYLE_SAPPHIRE -> "Safir";
            case STYLE_DARK -> "Koyu";
            default -> "Şeffaf PNG";
        };
    }

    public static void pollHotReload() {
        Path p = configPath;
        if (p == null) return;
        try {
            if (!Files.isRegularFile(p)) return;
            long mt = Files.getLastModifiedTime(p).toMillis();
            if (mt != lastSavedMtime) {
                load(p.getParent());
            }
        } catch (Throwable ignored) {}
    }

    public static void load(Path configDir) {
        configPath = configDir.resolve("moonweel-hud.json");
        try {
            if (!Files.isRegularFile(configPath)) {
                save();
                return;
            }
            lastSavedMtime = Files.getLastModifiedTime(configPath).toMillis();
            String raw = Files.readString(configPath, StandardCharsets.UTF_8);
            if (raw == null || raw.isBlank()) return;
            Map<String, Object> root = MoonweelBridgeMod.parseFlatOrNestedJson(raw);
            if (root.isEmpty()) return;

            toggleSprint = asBool(root.get("toggleSprint"), toggleSprint);
            fullbright = asBool(root.get("fullbright"), fullbright);
            zoomEnabled = asBool(root.get("zoomEnabled"), zoomEnabled);
            zoomFactor = clamp(asFloat(root.get("zoomFactor"), zoomFactor), 0.12f, 0.60f);
            snapToGrid = asBool(root.get("snapToGrid"), snapToGrid);
            menuKeyCode = asInt(root.get("menuKeyCode"), menuKeyCode);
            zoomKeyCode = asInt(root.get("zoomKeyCode"), zoomKeyCode);
            hudEditorKeyCode = asInt(root.get("hudEditorKeyCode"), hudEditorKeyCode);
            if (menuKeyCode <= 0 || menuKeyCode == 343 || menuKeyCode == 347 || menuKeyCode == 348) menuKeyCode = 298;
            if (zoomKeyCode < 0 || zoomKeyCode == 343 || zoomKeyCode == 347 || zoomKeyCode == 348) zoomKeyCode = 0;
            if (hudEditorKeyCode < 0 || hudEditorKeyCode == 343 || hudEditorKeyCode == 347 || hudEditorKeyCode == 348) hudEditorKeyCode = 0;
            if (root.get("clientTime") instanceof String s && !s.isBlank()) clientTime = s;
            if (root.get("clientWeather") instanceof String s && !s.isBlank()) clientWeather = s;
            if (root.get("fpsPreset") instanceof String s) fpsPreset = s.trim();

            crosshairEnabled = asBool(root.get("crosshairEnabled"), crosshairEnabled);
            crosshairStyle = Math.max(0, Math.min(7, asInt(root.get("crosshairStyle"), crosshairStyle)));
            crosshairSize = Math.max(2, Math.min(10, asInt(root.get("crosshairSize"), crosshairSize)));
            crosshairThickness = Math.max(1, Math.min(3, asInt(root.get("crosshairThickness"), crosshairThickness)));
            crosshairGap = Math.max(0, Math.min(8, asInt(root.get("crosshairGap"), crosshairGap)));
            crosshairOutline = asBool(root.get("crosshairOutline"), crosshairOutline);
            crosshairDot = asBool(root.get("crosshairDot"), crosshairDot);
            crosshairTargetRed = asBool(root.get("crosshairTargetRed"), crosshairTargetRed);
            crosshairColor = 0xFF000000 | (asInt(root.get("crosshairColor"), crosshairColor) & 0x00FFFFFF);

            int fileVer = asInt(root.get("hudVersion"), 1);
            boolean migrateToV2 = fileVer < CURRENT_HUD_VERSION;

            Object wObj = root.get("widgets");
            if (wObj instanceof Map<?, ?> wMap) {
                for (Map.Entry<String, WidgetSlot> entry : widgets.entrySet()) {
                    Object rawSlot = wMap.get(entry.getKey());
                    if (rawSlot instanceof Map<?, ?> m) {
                        WidgetSlot slot = entry.getValue();
                        slot.enabled = asBool(m.get("enabled"), slot.enabled);
                        if (migrateToV2) {
                            // One-time upgrade from legacy v1 boxy HUD to sleek compact transparent PNG style
                            slot.style = STYLE_PNG;
                        } else {
                            slot.relX = clamp(asFloat(m.get("relX"), slot.relX), 0.0f, 0.98f);
                            slot.relY = clamp(asFloat(m.get("relY"), slot.relY), 0.0f, 0.98f);
                            slot.scale = clamp(asFloat(m.get("scale"), slot.scale), 0.55f, 1.65f);
                            slot.style = Math.floorMod(asInt(m.get("style"), slot.style), 4);
                        }
                    }
                }
            }
            hudVersion = CURRENT_HUD_VERSION;
            if (migrateToV2) {
                save();
            }
        } catch (Throwable ignored) {}
    }

    public static synchronized void save() {
        Path p = configPath;
        if (p == null) return;
        try {
            Files.createDirectories(p.getParent());
            StringBuilder sb = new StringBuilder(1024);
            sb.append("{\n");
            sb.append("  \"hudVersion\": ").append(CURRENT_HUD_VERSION).append(",\n");
            sb.append("  \"toggleSprint\": ").append(toggleSprint).append(",\n");
            sb.append("  \"fullbright\": ").append(fullbright).append(",\n");
            sb.append("  \"zoomEnabled\": ").append(zoomEnabled).append(",\n");
            sb.append("  \"zoomFactor\": ").append(fmt(zoomFactor)).append(",\n");
            sb.append("  \"snapToGrid\": ").append(snapToGrid).append(",\n");
            sb.append("  \"menuKeyCode\": ").append(menuKeyCode).append(",\n");
            sb.append("  \"zoomKeyCode\": ").append(zoomKeyCode).append(",\n");
            sb.append("  \"hudEditorKeyCode\": ").append(hudEditorKeyCode).append(",\n");
            sb.append("  \"clientTime\": \"").append(esc(clientTime)).append("\",\n");
            sb.append("  \"clientWeather\": \"").append(esc(clientWeather)).append("\",\n");
            sb.append("  \"fpsPreset\": \"").append(esc(fpsPreset)).append("\",\n");
            sb.append("  \"crosshairEnabled\": ").append(crosshairEnabled).append(",\n");
            sb.append("  \"crosshairStyle\": ").append(crosshairStyle).append(",\n");
            sb.append("  \"crosshairSize\": ").append(crosshairSize).append(",\n");
            sb.append("  \"crosshairThickness\": ").append(crosshairThickness).append(",\n");
            sb.append("  \"crosshairGap\": ").append(crosshairGap).append(",\n");
            sb.append("  \"crosshairOutline\": ").append(crosshairOutline).append(",\n");
            sb.append("  \"crosshairDot\": ").append(crosshairDot).append(",\n");
            sb.append("  \"crosshairTargetRed\": ").append(crosshairTargetRed).append(",\n");
            sb.append("  \"crosshairColor\": ").append(crosshairColor & 0x00FFFFFF).append(",\n");
            sb.append("  \"widgets\": {\n");
            int idx = 0;
            int total = widgets.size();
            for (WidgetSlot w : widgets.values()) {
                sb.append("    \"").append(w.id).append("\": {")
                  .append("\"enabled\": ").append(w.enabled)
                  .append(", \"relX\": ").append(fmt(w.relX))
                  .append(", \"relY\": ").append(fmt(w.relY))
                  .append(", \"scale\": ").append(fmt(w.scale))
                  .append(", \"style\": ").append(w.style)
                  .append("}");
                if (++idx < total) sb.append(',');
                sb.append('\n');
            }
            sb.append("  }\n}\n");
            Files.writeString(p, sb.toString(), StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
            lastSavedMtime = Files.getLastModifiedTime(p).toMillis();
        } catch (Throwable ignored) {}
    }

    private static String fmt(float v) {
        return String.format(Locale.ROOT, "%.4f", v);
    }

    private static String esc(String s) {
        return s == null ? "" : s.replace("\\", "").replace("\"", "");
    }

    private static float clamp(float v, float lo, float hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private static boolean asBool(Object o, boolean def) {
        if (o instanceof Boolean b) return b;
        if (o instanceof String s) {
            if ("true".equalsIgnoreCase(s)) return true;
            if ("false".equalsIgnoreCase(s)) return false;
        }
        return def;
    }

    private static float asFloat(Object o, float def) {
        if (o instanceof Number n) return n.floatValue();
        try { return o != null ? Float.parseFloat(String.valueOf(o)) : def; } catch (Throwable t) { return def; }
    }

    private static int asInt(Object o, int def) {
        if (o instanceof Number n) return n.intValue();
        try { return o != null ? Integer.parseInt(String.valueOf(o)) : def; } catch (Throwable t) { return def; }
    }
}
