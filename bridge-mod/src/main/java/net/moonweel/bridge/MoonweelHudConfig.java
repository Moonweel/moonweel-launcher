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
    public static final int STYLE_GLASS = 0;
    public static final int STYLE_MINIMAL = 1;
    public static final int STYLE_SAPPHIRE = 2;
    public static final int STYLE_DARK = 3;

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
    private static final Map<String, WidgetSlot> widgets = new LinkedHashMap<>();

    // PvP & Utility Toggles
    public static volatile boolean toggleSprint = true;
    public static volatile boolean fullbright = false;
    public static volatile boolean zoomEnabled = true;
    public static volatile float zoomFactor = 0.24f; // ~4x zoom, scroll-adjustable 0.12..0.60
    public static volatile boolean snapToGrid = true;
    public static volatile int accentColor = 0xFF38BDF8;
    public static volatile String clientTime = "server";
    public static volatile String clientWeather = "server";

    static {
        initDefaults();
    }

    public static void initDefaults() {
        widgets.clear();
        widgets.put("fps", new WidgetSlot("fps", "FPS & Ping", true, 0.012f, 0.018f, 1.0f, STYLE_GLASS));
        widgets.put("cps", new WidgetSlot("cps", "CPS Sayacı", true, 0.012f, 0.068f, 1.0f, STYLE_GLASS));
        widgets.put("sprint", new WidgetSlot("sprint", "Toggle Sprint", true, 0.012f, 0.118f, 0.95f, STYLE_GLASS));
        widgets.put("coords", new WidgetSlot("coords", "Koordinat", false, 0.012f, 0.168f, 0.95f, STYLE_GLASS));
        widgets.put("keystrokes", new WidgetSlot("keystrokes", "Keystrokes", false, 0.012f, 0.235f, 1.0f, STYLE_GLASS));
        widgets.put("pvp", new WidgetSlot("pvp", "Totem & Pearl", true, 0.500f, 0.805f, 1.0f, STYLE_GLASS));
        widgets.put("armor", new WidgetSlot("armor", "Zırh HUD", true, 0.925f, 0.640f, 1.0f, STYLE_GLASS));
        widgets.put("potions", new WidgetSlot("potions", "İksir Süreleri", true, 0.012f, 0.480f, 0.95f, STYLE_GLASS));
    }

    public static void resetLayout() {
        boolean sprintEn = toggleSprint;
        boolean fbEn = fullbright;
        boolean zmEn = zoomEnabled;
        initDefaults();
        toggleSprint = sprintEn;
        fullbright = fbEn;
        zoomEnabled = zmEn;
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
            case STYLE_MINIMAL -> "Minimal";
            case STYLE_SAPPHIRE -> "Safir";
            case STYLE_DARK -> "Koyu";
            default -> "Cam";
        };
    }

    public static void load(Path configDir) {
        configPath = configDir.resolve("moonweel-hud.json");
        try {
            if (!Files.isRegularFile(configPath)) {
                save();
                return;
            }
            String raw = Files.readString(configPath, StandardCharsets.UTF_8);
            if (raw == null || raw.isBlank()) return;
            Map<String, Object> root = MoonweelBridgeMod.parseFlatOrNestedJson(raw);
            if (root.isEmpty()) return;

            toggleSprint = asBool(root.get("toggleSprint"), toggleSprint);
            fullbright = asBool(root.get("fullbright"), fullbright);
            zoomEnabled = asBool(root.get("zoomEnabled"), zoomEnabled);
            zoomFactor = clamp(asFloat(root.get("zoomFactor"), zoomFactor), 0.12f, 0.60f);
            snapToGrid = asBool(root.get("snapToGrid"), snapToGrid);
            if (root.get("clientTime") instanceof String s && !s.isBlank()) clientTime = s;
            if (root.get("clientWeather") instanceof String s && !s.isBlank()) clientWeather = s;

            Object wObj = root.get("widgets");
            if (wObj instanceof Map<?, ?> wMap) {
                for (Map.Entry<String, WidgetSlot> entry : widgets.entrySet()) {
                    Object rawSlot = wMap.get(entry.getKey());
                    if (rawSlot instanceof Map<?, ?> m) {
                        WidgetSlot slot = entry.getValue();
                        slot.enabled = asBool(m.get("enabled"), slot.enabled);
                        slot.relX = clamp(asFloat(m.get("relX"), slot.relX), 0.0f, 0.98f);
                        slot.relY = clamp(asFloat(m.get("relY"), slot.relY), 0.0f, 0.98f);
                        slot.scale = clamp(asFloat(m.get("scale"), slot.scale), 0.60f, 1.75f);
                        slot.style = Math.floorMod(asInt(m.get("style"), slot.style), 4);
                    }
                }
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
            sb.append("  \"toggleSprint\": ").append(toggleSprint).append(",\n");
            sb.append("  \"fullbright\": ").append(fullbright).append(",\n");
            sb.append("  \"zoomEnabled\": ").append(zoomEnabled).append(",\n");
            sb.append("  \"zoomFactor\": ").append(fmt(zoomFactor)).append(",\n");
            sb.append("  \"snapToGrid\": ").append(snapToGrid).append(",\n");
            sb.append("  \"clientTime\": \"").append(esc(clientTime)).append("\",\n");
            sb.append("  \"clientWeather\": \"").append(esc(clientWeather)).append("\",\n");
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
