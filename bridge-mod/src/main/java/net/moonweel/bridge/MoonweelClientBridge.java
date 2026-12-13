package net.moonweel.bridge;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.textures.AddressMode;
import com.mojang.blaze3d.textures.FilterMode;
import net.minecraft.class_1011; // NativeImage
import net.minecraft.class_1043; // NativeImageBackedTexture
import net.minecraft.class_1060; // TextureManager
import net.minecraft.class_2960; // Identifier
import net.minecraft.class_310;  // MinecraftClient

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.Stream;

/**
 * Native bridge for Sky Gallery, Screenshot Gallery, and instant Desktop-Launcher actions
 * (Spotify transport, 3D lyrics config, live sky swap) inside MoonweelClientScreen.
 */
public final class MoonweelClientBridge {
    public static final class SkyItem {
        public final String id;
        public final String name;
        public final String tag;
        public final String filename;
        public final String thumbFile;
        public final int accentRgb;

        SkyItem(String id, String name, String tag, String filename, String thumbFile, int accentRgb) {
            this.id = id;
            this.name = name;
            this.tag = tag;
            this.filename = filename;
            this.thumbFile = thumbFile;
            this.accentRgb = accentRgb;
        }
    }

    public static final class ShotItem {
        public final String filename;
        public final Path fullPath;
        public final long mtimeMs;
        public final String dateLabel;

        ShotItem(String filename, Path fullPath, long mtimeMs, String dateLabel) {
            this.filename = filename;
            this.fullPath = fullPath;
            this.mtimeMs = mtimeMs;
            this.dateLabel = dateLabel;
        }
    }

    private static volatile Path configDir;
    private static volatile Path skiesJsonFile;
    private static volatile Path skyThumbsDir;
    private static volatile Path actionFile;
    private static volatile Path screenshotsDir;

    private static long lastSkiesMtime = -1L;
    private static volatile List<SkyItem> skies = Collections.emptyList();
    private static volatile String activeSkyFilename = "";
    private static volatile boolean skyboxifySmooth = true;
    private static volatile boolean skyboxifySunMoon = true;
    private static volatile boolean skyFog = false;

    private static volatile List<ShotItem> screenshots = Collections.emptyList();
    private static long lastShotsScanMs = 0L;

    // Render-thread GPU texture caches (capped to keep VRAM tiny)
    private static final Map<String, class_2960> skyTexIds = new LinkedHashMap<>();
    private static final Map<String, class_1043> skyTexObjs = new LinkedHashMap<>();
    private static final Map<String, Long> skyTexMtime = new LinkedHashMap<>();

    private static final Map<String, class_2960> shotTexIds = new LinkedHashMap<>();
    private static final Map<String, class_1043> shotTexObjs = new LinkedHashMap<>();
    private static int shotTexSeq = 0;

    /** NativeImageBackedTexture with true GPU LINEAR min+mag filtering and CLAMP_TO_EDGE (eliminates 144p nearest aliasing!). */
    static final class SmoothTexture extends class_1043 {
        SmoothTexture(String label, class_1011 img) {
            super(() -> label, img);
            try {
                this.field_63613 = RenderSystem.getSamplerCache().method_75293(
                        AddressMode.CLAMP_TO_EDGE, AddressMode.CLAMP_TO_EDGE,
                        FilterMode.LINEAR, FilterMode.LINEAR, false
                );
            } catch (Throwable ignored) {}
        }
    }

    private static boolean brandLogoTried = false;
    private static class_2960 brandLogoTexId = null;
    private static class_1043 brandLogoTexObj = null;

    private static boolean titleBgTried = false;
    private static class_2960 titleBgTexId = null;
    private static class_1043 titleBgTexObj = null;

    private static boolean fxGlowTried = false;
    private static class_2960 fxGlowTexId = null;
    private static class_1043 fxGlowTexObj = null;

    private static boolean fxPetalTried = false;
    private static class_2960 fxPetalTexId = null;
    private static class_1043 fxPetalTexObj = null;

    private static boolean fxSunrayTried = false;
    private static class_2960 fxSunrayTexId = null;
    private static class_1043 fxSunrayTexObj = null;

    private static class_2960 loadEmbeddedSmoothTex(class_310 mc, String resourcePath, String texKey) {
        if (mc == null) return null;
        try (var is = MoonweelClientBridge.class.getResourceAsStream(resourcePath)) {
            if (is == null) return null;
            byte[] bytes = is.readAllBytes();
            if (bytes.length < 32) return null;
            class_1060 tm = mc.method_1531();
            if (tm == null) return null;
            class_1011 img = class_1011.method_4309(new ByteArrayInputStream(bytes));
            class_2960 id = class_2960.method_60655("moonweel", texKey);
            class_1043 tex = new SmoothTexture("moonweel_" + texKey, img);
            tm.method_4616(id, tex);
            if ("fx_glow".equals(texKey)) fxGlowTexObj = tex;
            else if ("fx_petal".equals(texKey)) fxPetalTexObj = tex;
            else if ("fx_sunray".equals(texKey)) fxSunrayTexObj = tex;
            return id;
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static class_2960 getOrLoadFxGlow(class_310 mc) {
        if (fxGlowTexId != null) return fxGlowTexId;
        if (fxGlowTried || mc == null) return null;
        fxGlowTried = true;
        fxGlowTexId = loadEmbeddedSmoothTex(mc, "/assets/moonweel-bridge/fx_glow.png", "fx_glow");
        return fxGlowTexId;
    }

    public static class_2960 getOrLoadFxPetal(class_310 mc) {
        if (fxPetalTexId != null) return fxPetalTexId;
        if (fxPetalTried || mc == null) return null;
        fxPetalTried = true;
        fxPetalTexId = loadEmbeddedSmoothTex(mc, "/assets/moonweel-bridge/fx_petal.png", "fx_petal");
        return fxPetalTexId;
    }

    public static class_2960 getOrLoadFxSunray(class_310 mc) {
        if (fxSunrayTexId != null) return fxSunrayTexId;
        if (fxSunrayTried || mc == null) return null;
        fxSunrayTried = true;
        fxSunrayTexId = loadEmbeddedSmoothTex(mc, "/assets/moonweel-bridge/fx_sunray.png", "fx_sunray");
        return fxSunrayTexId;
    }

    private static boolean titleLogoTried = false;
    private static class_2960 titleLogoTexId = null;
    private static class_1043 titleLogoTexObj = null;
    private static float titleLogoAspect = 3.4f;

    public static float getTitleLogoAspect() {
        return titleLogoAspect;
    }

    public static class_2960 getOrLoadTitleLogo(class_310 mc) {
        if (titleLogoTexId != null) return titleLogoTexId;
        if (titleLogoTried || mc == null) return null;
        titleLogoTried = true;
        try (var is = MoonweelClientBridge.class.getResourceAsStream("/assets/moonweel-bridge/title_logo.png")) {
            if (is == null) return null;
            byte[] bytes = is.readAllBytes();
            if (bytes.length < 128) return null;
            class_1060 tm = mc.method_1531();
            if (tm == null) return null;
            class_1011 img = class_1011.method_4309(new ByteArrayInputStream(bytes));
            int iw = img.method_4307();
            int ih = img.method_4323();
            if (iw > 0 && ih > 0) {
                titleLogoAspect = (float) iw / (float) ih;
            }
            class_2960 id = class_2960.method_60655("moonweel", "title_logo");
            class_1043 tex = new SmoothTexture("moonweel_title_logo", img);
            tm.method_4616(id, tex);
            titleLogoTexObj = tex;
            titleLogoTexId = id;
            return id;
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static class_2960 getOrLoadTitleBackdrop(class_310 mc) {
        if (titleBgTexId != null) return titleBgTexId;
        if (titleBgTried || mc == null) return null;
        titleBgTried = true;
        try (var is = MoonweelClientBridge.class.getResourceAsStream("/assets/moonweel-bridge/title_bg.png")) {
            if (is == null) return null;
            byte[] bytes = is.readAllBytes();
            if (bytes.length < 128) return null;
            class_1060 tm = mc.method_1531();
            if (tm == null) return null;
            class_1011 img = class_1011.method_4309(new ByteArrayInputStream(bytes));
            class_2960 id = class_2960.method_60655("moonweel", "title_bg");
            class_1043 tex = new SmoothTexture("moonweel_title_bg", img);
            tm.method_4616(id, tex);
            titleBgTexObj = tex;
            titleBgTexId = id;
            return id;
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static SkyItem getActiveSkyItem() {
        String fn = activeSkyFilename;
        if (fn == null || fn.isEmpty()) return null;
        for (SkyItem s : skies) {
            if (fn.equalsIgnoreCase(s.filename)) return s;
        }
        return null;
    }

    /**
     * Returns a vivid RGB accent color synced to the currently active custom HD sky,
     * or -1 when Vanilla sky is active (so callers can fall back to track/default accent).
     */
    public static int getActiveSkyAccentRgb() {
        SkyItem active = getActiveSkyItem();
        if (active != null) {
            int c = skyIdAccentOverride(active.id, active.accentRgb);
            if (c >= 0) return c & 0x00FFFFFF;
        }
        String fn = activeSkyFilename;
        if (fn != null && !fn.isEmpty()) {
            String low = fn.toLowerCase(Locale.ROOT);
            if (low.contains("blood-moon") || low.contains("crimson") || low.contains("red")) return 0xFF2E43;
            if (low.contains("tiktok-galaxy") || low.contains("amethyst") || low.contains("purple")) return 0xC084FC;
            if (low.contains("golden-heavens")) return 0xFBBF24;
            if (low.contains("sakura-sunset")) return 0xFB923C;
            if (low.contains("pastel-cyber") || low.contains("emerald")) return 0x10F2B2;
            if (low.contains("frost-aurora")) return 0x7DD3FC;
            if (low.contains("void-fps")) return 0x60A5FA;
            if (low.contains("celestial-rings") || low.contains("sapphire-aurora") || low.contains("winter-newyear")) return 0x38BDF8;
        }
        return -1;
    }

    private static int skyIdAccentOverride(String id, int rawAccent) {
        if (id == null) return rawAccent;
        return switch (id.toLowerCase(Locale.ROOT)) {
            case "blood-moon" -> 0xFF2E43;       // Vivid Crimson Red (Kızıl Süpernova)
            case "tiktok-galaxy" -> 0xC084FC;    // Vivid Amethyst Purple (Ametist Yarık)
            case "golden-heavens" -> 0xFBBF24;   // Radiant Sunrise Gold (Şafak Bulutları)
            case "sakura-sunset" -> 0xFB923C;    // Warm Sunset Coral-Orange (Altın Tutulma)
            case "pastel-cyber" -> 0x10F2B2;     // Vivid Emerald Mint (Zümrüt Rift)
            case "frost-aurora" -> 0x7DD3FC;     // Crystal Ice Blue (Buzul Kışı)
            case "winter-newyear" -> 0x38BDF8;   // Winter Aurora Cyan (Yılbaşı Gecesi)
            case "celestial-rings" -> 0x38BDF8;  // Electric Saturn Sapphire (Satürn Bulutsusu)
            case "sapphire-aurora" -> 0x38BDF8;  // Moonweel Nova Sapphire (Moonweel Nova)
            case "void-fps" -> 0x60A5FA;         // Deep Space Nova Blue (Saf Siyah Nova)
            default -> rawAccent & 0x00FFFFFF;
        };
    }

    public static class_2960 getOrLoadBrandLogo(class_310 mc) {
        if (brandLogoTexId != null) return brandLogoTexId;
        if (brandLogoTried || mc == null) return null;
        brandLogoTried = true;
        try (var is = MoonweelClientBridge.class.getResourceAsStream("/assets/moonweel-bridge/icon.png")) {
            if (is == null) return null;
            byte[] bytes = is.readAllBytes();
            if (bytes.length < 32) return null;
            class_1060 tm = mc.method_1531();
            if (tm == null) return null;
            class_1011 img = class_1011.method_4309(new ByteArrayInputStream(bytes));
            class_2960 id = class_2960.method_60655("moonweel", "brand_logo");
            class_1043 tex = new SmoothTexture("moonweel_brand_logo", img);
            tm.method_4616(id, tex);
            brandLogoTexObj = tex;
            brandLogoTexId = id;
            return id;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static final AtomicLong actionSeq = new AtomicLong(System.currentTimeMillis());

    static void init(Path cfgDir) {
        configDir = cfgDir;
        skiesJsonFile = cfgDir.resolve("moonweel-skies.json");
        skyThumbsDir = cfgDir.resolve("moonweel-sky-thumbs");
        actionFile = cfgDir.resolve("moonweel-client-action.json");
        Path parent = cfgDir.getParent();
        screenshotsDir = parent != null ? parent.resolve("screenshots") : cfgDir.resolve("screenshots");
        pollOnce();
    }

    static void pollOnce() {
        Path f = skiesJsonFile;
        if (f == null) return;
        try {
            if (!Files.isRegularFile(f)) return;
            long mt = Files.getLastModifiedTime(f).toMillis();
            if (mt == lastSkiesMtime) return;
            String raw = Files.readString(f, StandardCharsets.UTF_8);
            if (raw == null || raw.isBlank()) return;
            Map<String, Object> root = MoonweelBridgeMod.parseFlatOrNestedJson(raw);
            if (root.isEmpty()) return;
            lastSkiesMtime = mt;

            Object act = root.get("active");
            activeSkyFilename = act instanceof String s ? s.trim() : "";
            if (root.get("skyboxifySmooth") instanceof Boolean b) skyboxifySmooth = b;
            if (root.get("skyboxifySunMoon") instanceof Boolean b) skyboxifySunMoon = b;
            if (root.get("skyFog") instanceof Boolean b) skyFog = b;

            Object listObj = root.get("skies");
            if (listObj instanceof List<?> rawList) {
                List<SkyItem> parsed = new ArrayList<>(rawList.size());
                for (Object o : rawList) {
                    if (!(o instanceof Map<?, ?> m)) continue;
                    String id = str(m.get("id"));
                    String name = str(m.get("name"));
                    String tag = str(m.get("tag"));
                    String fn = str(m.get("filename"));
                    String thumb = str(m.get("thumb"));
                    int acc = parseHex(str(m.get("accent")), 0x38BDF8);
                    if (!id.isEmpty() && !name.isEmpty()) {
                        parsed.add(new SkyItem(id, name, tag, fn, thumb.isEmpty() ? (id + ".png") : thumb, acc));
                    }
                }
                skies = Collections.unmodifiableList(parsed);
            }
        } catch (Throwable ignored) {}
    }

    public static List<SkyItem> getSkies() { return skies; }
    public static String getActiveSkyFilename() { return activeSkyFilename; }
    public static boolean isSkyboxifySmooth() { return skyboxifySmooth; }
    public static boolean isSkyboxifySunMoon() { return skyboxifySunMoon; }
    public static boolean isSkyFog() { return skyFog; }
    public static void setLocalActiveSky(String fn) { activeSkyFilename = fn == null ? "" : fn; }
    public static void setLocalSmooth(boolean v) { skyboxifySmooth = v; }
    public static void setLocalSunMoon(boolean v) { skyboxifySunMoon = v; }
    public static void setLocalSkyFog(boolean v) { skyFog = v; }

    /** Render-thread lazy GPU upload for a sky thumbnail (returns null while missing on disk). */
    public static class_2960 getOrLoadSkyTexture(class_310 mc, SkyItem item, boolean allowUploadNow) {
        if (mc == null || item == null || skyThumbsDir == null) return null;
        try {
            Path p = skyThumbsDir.resolve(item.thumbFile);
            if (!Files.isRegularFile(p)) return null;
            long mt = Files.getLastModifiedTime(p).toMillis();
            Long prevMt = skyTexMtime.get(item.id);
            if (prevMt != null && prevMt.longValue() == mt && skyTexIds.containsKey(item.id)) {
                return skyTexIds.get(item.id);
            }
            if (!allowUploadNow) return skyTexIds.get(item.id);

            byte[] bytes = Files.readAllBytes(p);
            if (bytes.length < 32) return null;
            class_1060 tm = mc.method_1531();
            if (tm == null) return null;

            String safeId = item.id.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_]", "_");
            class_2960 texId = class_2960.method_60655("moonweel", "sky_thumb_" + safeId);
            class_1011 img = class_1011.method_4309(new ByteArrayInputStream(bytes));
            class_1043 tex = new SmoothTexture("moonweel_sky_" + safeId, img);
            class_1043 old = skyTexObjs.put(item.id, tex);
            tm.method_4616(texId, tex);
            skyTexIds.put(item.id, texId);
            skyTexMtime.put(item.id, mt);
            if (old != null) {
                try { old.close(); } catch (Throwable ignored) {}
            }
            return texId;
        } catch (Throwable ignored) {
            return null;
        }
    }

    /** Refresh list of Minecraft screenshots (throttled unless forced). */
    public static List<ShotItem> getScreenshots(boolean forceRefresh) {
        long now = System.currentTimeMillis();
        if (!forceRefresh && now - lastShotsScanMs < 4000L && !screenshots.isEmpty()) {
            return screenshots;
        }
        lastShotsScanMs = now;
        Path dir = screenshotsDir;
        if (dir == null || !Files.isDirectory(dir)) {
            screenshots = Collections.emptyList();
            return screenshots;
        }
        List<ShotItem> found = new ArrayList<>();
        SimpleDateFormat fmt = new SimpleDateFormat("dd.MM HH:mm", Locale.ROOT);
        try (Stream<Path> st = Files.list(dir)) {
            st.filter(Files::isRegularFile).forEach(p -> {
                String fn = p.getFileName().toString();
                if (!fn.toLowerCase(Locale.ROOT).endsWith(".png")) return;
                try {
                    long mt = Files.getLastModifiedTime(p).toMillis();
                    found.add(new ShotItem(fn, p, mt, fmt.format(new Date(mt))));
                } catch (Throwable ignored) {}
            });
        } catch (Throwable ignored) {}
        found.sort(Comparator.comparingLong((ShotItem s) -> s.mtimeMs).reversed());
        List<ShotItem> result = found.size() > 36 ? new ArrayList<>(found.subList(0, 36)) : found;
        screenshots = Collections.unmodifiableList(result);
        return screenshots;
    }

    /** Render-thread lazy GPU upload for a screenshot (capped LRU cache of 10 textures). */
    public static class_2960 getOrLoadShotTexture(class_310 mc, ShotItem item, boolean allowUploadNow) {
        if (mc == null || item == null) return null;
        String key = item.filename + ":" + item.mtimeMs;
        class_2960 existing = shotTexIds.get(key);
        if (existing != null) return existing;
        if (!allowUploadNow) return null;
        try {
            if (!Files.isRegularFile(item.fullPath)) return null;
            byte[] bytes = Files.readAllBytes(item.fullPath);
            if (bytes.length < 32 || bytes.length > 16 * 1024 * 1024) return null;
            class_1060 tm = mc.method_1531();
            if (tm == null) return null;

            // Evict oldest screenshot texture when cache exceeds 10 items
            while (shotTexIds.size() >= 10) {
                String oldestKey = shotTexIds.keySet().iterator().next();
                shotTexIds.remove(oldestKey);
                class_1043 oldTex = shotTexObjs.remove(oldestKey);
                if (oldTex != null) {
                    try { oldTex.close(); } catch (Throwable ignored) {}
                }
            }

            class_1011 img = class_1011.method_4309(new ByteArrayInputStream(bytes));
            int seq = ++shotTexSeq;
            class_2960 texId = class_2960.method_60655("moonweel", "shot_" + seq);
            class_1043 tex = new SmoothTexture("moonweel_shot_" + seq, img);
            tm.method_4616(texId, tex);
            shotTexIds.put(key, texId);
            shotTexObjs.put(key, tex);
            return texId;
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static boolean deleteScreenshot(ShotItem item) {
        if (item == null || item.fullPath == null) return false;
        try {
            boolean ok = Files.deleteIfExists(item.fullPath);
            String key = item.filename + ":" + item.mtimeMs;
            shotTexIds.remove(key);
            class_1043 old = shotTexObjs.remove(key);
            if (old != null) {
                try { old.close(); } catch (Throwable ignored) {}
            }
            getScreenshots(true);
            return ok;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static synchronized void sendAction(String type, Map<String, Object> extra) {
        Path f = actionFile;
        if (f == null || type == null || type.isEmpty()) return;
        try {
            Files.createDirectories(f.getParent());
            long seq = actionSeq.incrementAndGet();
            StringBuilder sb = new StringBuilder(256);
            sb.append("{\"seq\":").append(seq)
              .append(",\"ts\":").append(System.currentTimeMillis())
              .append(",\"type\":\"").append(esc(type)).append('"');
            if (extra != null) {
                for (Map.Entry<String, Object> e : extra.entrySet()) {
                    sb.append(",\"").append(esc(e.getKey())).append("\":");
                    appendJsonVal(sb, e.getValue());
                }
            }
            sb.append("}\n");
            Path tmp = f.resolveSibling(f.getFileName().toString() + ".tmp");
            Files.writeString(tmp, sb.toString(), StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
            try {
                Files.move(tmp, f, java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            } catch (Throwable moveErr) {
                Files.move(tmp, f, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (Throwable ignored) {}
    }

    @SuppressWarnings("unchecked")
    private static void appendJsonVal(StringBuilder sb, Object v) {
        if (v == null) {
            sb.append("null");
        } else if (v instanceof Boolean || v instanceof Number) {
            sb.append(v);
        } else if (v instanceof Map<?, ?> m) {
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> e : m.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                sb.append('"').append(esc(String.valueOf(e.getKey()))).append("\":");
                appendJsonVal(sb, e.getValue());
            }
            sb.append('}');
        } else {
            sb.append('"').append(esc(String.valueOf(v))).append('"');
        }
    }

    private static String esc(String s) {
        return s == null ? "" : s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static String str(Object o) {
        return o instanceof String s ? s.trim() : "";
    }

    private static int parseHex(String hex, int fallback) {
        if (hex == null || hex.isEmpty()) return fallback;
        String clean = hex.startsWith("#") ? hex.substring(1) : hex;
        if (clean.length() != 6) return fallback;
        try { return Integer.parseInt(clean, 16) & 0xFFFFFF; } catch (Throwable t) { return fallback; }
    }
}
