package net.moonweel.bridge;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.loader.api.FabricLoader;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Lightweight, zero-channel, zero-mixin, purely visual settings live-bridge for Moonweel Launcher.
 * Watches config/moonweel-live.json and applies options.txt / Sodium Extra / FPS Display / Skyboxify /
 * Time & Weather Changer / Cubes Without Borders tweaks directly on Minecraft's render thread (~200 ms).
 */
public final class MoonweelBridgeMod implements ClientModInitializer {
    public static final String VERSION = "3.0.8";
    private static volatile MoonweelBridgeMod INSTANCE = null;

    private Path configDir;
    private Path cmdFile;
    private Path ackFile;
    private Path aliveFile;
    private volatile boolean nativeOverlayActive = false;
    private volatile boolean nativeClientMenuActive = false;
    private final AtomicLong lastSeq = new AtomicLong(-1L);
    private final AtomicLong lastMtime = new AtomicLong(-1L);
    private final AtomicLong lastSize = new AtomicLong(-1L);
    private final AtomicLong lastAliveWrite = new AtomicLong(0L);
    private final AtomicBoolean dedupDone = new AtomicBoolean(false);
    private volatile String pendingSkyPack = null;
    private volatile boolean hasPendingSkyPack = false;
    private volatile Boolean cachedSkyboxifyLoaded = null;
    private final long startedAtMs = System.currentTimeMillis();
    private long selfPid = 0L;

    @Override
    public void onInitializeClient() {
        INSTANCE = this;
        try {
            selfPid = ProcessHandle.current().pid();
        } catch (Throwable ignored) {}
        this.configDir = FabricLoader.getInstance().getConfigDir();
        this.cmdFile = configDir.resolve("moonweel-live.json");
        this.ackFile = configDir.resolve("moonweel-live.ack.json");
        this.aliveFile = configDir.resolve("moonweel-bridge-alive.json");

        // Record current seq on startup so stale commands written before launch are not re-triggered
        try {
            if (Files.isRegularFile(cmdFile)) {
                lastMtime.set(Files.getLastModifiedTime(cmdFile).toMillis());
                String raw = Files.readString(cmdFile, StandardCharsets.UTF_8);
                Map<String, Object> root = parseFlatOrNestedJson(raw);
                long seq = asLong(root.get("seq"), 0L);
                if (seq > 0) lastSeq.set(seq);
            }
        } catch (Throwable ignored) {}

        try {
            MoonweelSocialBridge.init(configDir);
        } catch (Throwable ignored) {}

        try {
            MoonweelClientBridge.init(configDir);
        } catch (Throwable ignored) {}

        try {
            nativeOverlayActive = MoonweelNativeOverlay.register(configDir);
        } catch (Throwable t) {
            System.err.println("[MoonweelBridge] Native 3D lyrics / HUD hooks unavailable on this MC version: " + t.getMessage());
            nativeOverlayActive = false;
        }

        try {
            nativeClientMenuActive = MoonweelPvpRuntime.register(configDir);
        } catch (Throwable t) {
            System.err.println("[MoonweelBridge] Native PvP HUD / Client menu hooks unavailable: " + t.getMessage());
            nativeClientMenuActive = false;
        }

        writeAlive(true);

        ScheduledExecutorService exec = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "moonweel-bridge");
            t.setDaemon(true);
            return t;
        });
        exec.scheduleWithFixedDelay(this::pollOnce, 200L, 100L, TimeUnit.MILLISECONDS);
        System.out.println("[MoonweelBridge] v" + VERSION + " initialized (pid=" + selfPid + ", nativeHud=" + nativeOverlayActive + ", nativeClientMenu=" + nativeClientMenuActive + ").");
    }

    public static void applyQuickClientPatch(Map<String, Object> patch) {
        MoonweelBridgeMod inst = INSTANCE;
        if (inst == null || patch == null || patch.isEmpty()) return;
        Object mc = getMinecraftInstance();
        if (mc instanceof Executor ex) {
            ex.execute(() -> inst.applyOnRenderThread(mc, 0L, patch));
        }
    }

    /** True when Skyboxify is actually loaded inside the running JVM (required to render HD skyboxes). */
    public static boolean isSkyboxifyLoaded() {
        MoonweelBridgeMod inst = INSTANCE;
        if (inst != null && inst.cachedSkyboxifyLoaded != null) {
            return inst.cachedSkyboxifyLoaded;
        }
        boolean loaded = false;
        try {
            loaded = FabricLoader.getInstance().isModLoaded("skyboxify");
        } catch (Throwable ignored) {}
        if (!loaded) {
            try {
                Class.forName("btw.lowercase.skyboxify.api.SkyboxifyImpl");
                loaded = true;
            } catch (Throwable ignored) {}
        }
        if (inst != null) inst.cachedSkyboxifyLoaded = loaded;
        return loaded;
    }

    /** True when the given Moonweel sky pack ZIP already exists locally inside resourcepacks/. */
    public static boolean hasLocalSkyPack(String skyFilename) {
        if (skyFilename == null || !skyFilename.matches("^moonweel-sky-[a-z0-9-]+\\.zip$")) return false;
        try {
            Path rp = FabricLoader.getInstance().getGameDir().resolve("resourcepacks").resolve(skyFilename);
            return Files.isRegularFile(rp) && Files.size(rp) > 1024L;
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** Detects which FPS profile best matches live Minecraft GameOptions when not yet explicitly set. */
    public static String detectActiveFpsPreset() {
        String saved = MoonweelHudConfig.fpsPreset;
        if (saved != null && !saved.isEmpty()) return saved;
        try {
            Object mc = getMinecraftInstance();
            Object options = mc != null ? getField(mc, "field_1690") : null;
            if (options == null) return "ultra-fps";
            Object rdOpt = getField(options, "field_1870");
            Object vsOpt = getField(options, "field_1884");
            Object shOpt = getField(options, "field_1888");
            Object bbOpt = getField(options, "field_1878");
            int rd = rdOpt != null ? asInt(invoke0(rdOpt, "method_41753"), 10) : 10;
            boolean vs = vsOpt != null && asBool(invoke0(vsOpt, "method_41753"), false);
            boolean sh = shOpt != null && asBool(invoke0(shOpt, "method_41753"), false);
            int bb = bbOpt != null ? asInt(invoke0(bbOpt, "method_41753"), 1) : 1;
            if (!vs && !sh && rd <= 7 && bb == 0) return "turbo-fps";
            if (!vs && !sh && rd <= 11) return "ultra-fps";
            return "balanced";
        } catch (Throwable ignored) {
            return "ultra-fps";
        }
    }

    private void pollOnce() {
        try {
            long now = System.currentTimeMillis();
            if (now - lastAliveWrite.get() >= 2500L) {
                writeAlive(false);
            }
            if (nativeOverlayActive) {
                try { MoonweelNativeOverlay.pollMediaFile(); } catch (Throwable ignored) {}
            }
            try { MoonweelSocialBridge.pollOnce(); } catch (Throwable ignored) {}
            try { MoonweelClientBridge.pollOnce(); } catch (Throwable ignored) {}
            try { MoonweelHudConfig.pollHotReload(); } catch (Throwable ignored) {}

            // One-time startup deduplication: never let both Sodium Extra AND FPS Display stack in the corner
            if (!dedupDone.get() && now - startedAtMs >= 3000L) {
                Object mc = getMinecraftInstance();
                if (mc instanceof Executor ex) {
                    if (dedupDone.compareAndSet(false, true)) {
                        ex.execute(this::deduplicateFpsOverlay);
                    }
                }
            }

            // Flush deferred sky swap once Minecraft's resource reload overlay finishes
            if (hasPendingSkyPack) {
                Object mcCur = getMinecraftInstance();
                if (mcCur instanceof Executor exCur && invoke0(mcCur, "method_18506") == null) {
                    final String nextSky = pendingSkyPack != null ? pendingSkyPack : "";
                    hasPendingSkyPack = false;
                    pendingSkyPack = null;
                    Map<String, Object> skyPatch = new LinkedHashMap<>();
                    skyPatch.put("applySky", Boolean.TRUE);
                    skyPatch.put("skyPack", nextSky);
                    if (!nextSky.isEmpty()) {
                        skyPatch.put("sky", Boolean.TRUE);
                        skyPatch.put("skyColors", Boolean.TRUE);
                        skyPatch.put("skyboxifySmooth", Boolean.TRUE);
                        skyPatch.put("skyboxifySunMoon", Boolean.FALSE);
                    } else {
                        skyPatch.put("skyboxifySunMoon", Boolean.TRUE);
                    }
                    exCur.execute(() -> applyOnRenderThread(mcCur, 0L, skyPatch));
                }
            }

            if (!Files.isRegularFile(cmdFile)) return;
            long mtime = Files.getLastModifiedTime(cmdFile).toMillis();
            long fsize = Files.size(cmdFile);
            if (mtime == lastMtime.get() && fsize == lastSize.get()) return;

            String raw = Files.readString(cmdFile, StandardCharsets.UTF_8);
            if (raw == null || raw.isBlank()) return;
            Map<String, Object> root = parseFlatOrNestedJson(raw);
            long seq = asLong(root.get("seq"), 0L);
            if (seq <= 0) return;
            // Only advance mtime/size AFTER successful read + parse so transient Windows lock errors never drop commands
            lastMtime.set(mtime);
            lastSize.set(fsize);
            if (seq == lastSeq.get()) return;
            lastSeq.set(seq);

            @SuppressWarnings("unchecked")
            Map<String, Object> patch = (root.get("patch") instanceof Map)
                    ? (Map<String, Object>) root.get("patch")
                    : root;

            Object mc = getMinecraftInstance();
            if (mc instanceof Executor ex) {
                final long applySeq = seq;
                final Map<String, Object> applyPatch = patch;
                ex.execute(() -> applyOnRenderThread(mc, applySeq, applyPatch));
            }
        } catch (Throwable ignored) {}
    }

    private void writeAlive(boolean force) {
        try {
            long now = System.currentTimeMillis();
            if (!force && now - lastAliveWrite.get() < 2500L) return;
            lastAliveWrite.set(now);
            Files.createDirectories(configDir);
            String json = "{\"ok\":true,\"version\":\"" + VERSION + "\",\"pid\":" + selfPid
                    + ",\"nativeHud\":" + nativeOverlayActive
                    + ",\"nativeLyrics\":" + nativeOverlayActive
                    + ",\"nativeClientMenu\":" + nativeClientMenuActive
                    + ",\"ts\":" + now + "}\n";
            Files.writeString(aliveFile, json, StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
        } catch (Throwable ignored) {}
    }

    private void writeAck(long seq, List<String> applied) {
        try {
            StringBuilder sb = new StringBuilder();
            sb.append("{\"ok\":true,\"seq\":").append(seq)
              .append(",\"pid\":").append(selfPid)
              .append(",\"ts\":").append(System.currentTimeMillis())
              .append(",\"applied\":[");
            for (int i = 0; i < applied.size(); i++) {
                if (i > 0) sb.append(',');
                sb.append('"').append(applied.get(i).replace("\"", "")).append('"');
            }
            sb.append("]}\n");
            Files.writeString(ackFile, sb.toString(), StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
        } catch (Throwable ignored) {}
    }

    private void deduplicateFpsOverlay() {
        try {
            // When Moonweel Client 2.0 native FPS HUD widget is enabled, disable duplicate Sodium Extra / FPS Display text
            MoonweelHudConfig.WidgetSlot fpsSlot = MoonweelHudConfig.get("fps");
            boolean nativeFpsOn = nativeClientMenuActive && fpsSlot != null && fpsSlot.enabled;
            Object seOpts = getSodiumExtraOptions();
            if (nativeFpsOn) {
                setFpsDisplayEnabled(false);
                if (seOpts != null) {
                    Object extra = getField(seOpts, "extraSettings");
                    if (extra != null && Boolean.TRUE.equals(getField(extra, "showFps"))) {
                        if (setField(extra, "showFps", false)) {
                            try { invoke0(seOpts, "writeChanges"); } catch (Throwable ignored) {}
                        }
                    }
                }
                return;
            }
            if (seOpts == null) return;
            Object extra = getField(seOpts, "extraSettings");
            if (extra == null) return;
            Object showFpsVal = getField(extra, "showFps");
            if (Boolean.TRUE.equals(showFpsVal)) {
                if (setFpsDisplayEnabled(false)) {
                    System.out.println("[MoonweelBridge] Disabled duplicate FPS Display overlay (Sodium Extra FPS is active).");
                }
            }
        } catch (Throwable ignored) {}
    }

    private void applyOnRenderThread(Object mc, long seq, Map<String, Object> patch) {
        List<String> applied = new ArrayList<>();
        try {
            Object options = getField(mc, "field_1690");
            boolean optionsDirty = false;
            boolean sendSettings = false;
            boolean scheduleTerrain = false;
            boolean reloadRenderer = false;

            if (options != null) {
                if (patch.containsKey("renderDistance")) {
                    int v = clamp(asInt(patch.get("renderDistance"), 12), 2, 32);
                    if (setSimpleOption(options, "field_1870", v)) {
                        optionsDirty = true;
                        sendSettings = true;
                        scheduleTerrain = true;
                        applied.add("renderDistance");
                    }
                }
                if (patch.containsKey("simulationDistance")) {
                    int v = clamp(asInt(patch.get("simulationDistance"), 8), 4, 16);
                    if (setSimpleOption(options, "field_34959", v)) {
                        optionsDirty = true;
                        applied.add("simulationDistance");
                    }
                }
                if (patch.containsKey("maxFps")) {
                    int v = clamp(asInt(patch.get("maxFps"), 260), 30, 260);
                    if (setSimpleOption(options, "field_1909", v)) {
                        optionsDirty = true;
                        applied.add("maxFps");
                    }
                }
                if (patch.containsKey("fovDeg")) {
                    int v = clamp(asInt(patch.get("fovDeg"), 90), 30, 110);
                    Object opt = getField(options, "field_1826");
                    if (opt != null) {
                        Object cur = invoke0(opt, "method_41753");
                        Object nextVal = (cur instanceof Double) ? ((v - 70.0) / 40.0) : Integer.valueOf(v);
                        if (setSimpleOptionObj(opt, nextVal)) {
                            optionsDirty = true;
                            applied.add("fovDeg");
                        }
                    }
                }
                if (patch.containsKey("gammaPercent")) {
                    double v = clamp(asInt(patch.get("gammaPercent"), 100), 0, 100) / 100.0;
                    if (setSimpleOption(options, "field_1840", v)) {
                        optionsDirty = true;
                        applied.add("gammaPercent");
                    }
                }
                if (patch.containsKey("biomeBlendRadius")) {
                    int v = clamp(asInt(patch.get("biomeBlendRadius"), 1), 0, 7);
                    Object opt = getField(options, "field_1878");
                    Object cur = opt != null ? invoke0(opt, "method_41753") : null;
                    if (!Integer.valueOf(v).equals(cur) && setSimpleOptionObj(opt, v)) {
                        optionsDirty = true;
                        reloadRenderer = true;
                        applied.add("biomeBlendRadius");
                    }
                }
                if (patch.containsKey("enableVsync")) {
                    boolean v = asBool(patch.get("enableVsync"), false);
                    if (setSimpleOption(options, "field_1884", v)) {
                        try {
                            Object win = invoke0(mc, "method_22683");
                            if (win != null) invoke1(win, "method_4497", boolean.class, v);
                        } catch (Throwable ignored) {}
                        optionsDirty = true;
                        applied.add("enableVsync");
                    }
                }
                if (patch.containsKey("entityShadows")) {
                    boolean v = asBool(patch.get("entityShadows"), false);
                    if (setSimpleOption(options, "field_1888", v)) {
                        optionsDirty = true;
                        applied.add("entityShadows");
                    }
                }
                if (patch.containsKey("renderClouds")) {
                    String s = String.valueOf(patch.get("renderClouds")).trim();
                    int ord = "true".equals(s) || "fancy".equalsIgnoreCase(s) ? 2 : ("fast".equalsIgnoreCase(s) ? 1 : 0);
                    if (setEnumSimpleOption(options, "field_1814", ord)) {
                        optionsDirty = true;
                        sendSettings = true;
                        applied.add("renderClouds");
                    }
                }
                if (patch.containsKey("particles")) {
                    int ord = clamp(asInt(patch.get("particles"), 1), 0, 2);
                    if (setEnumSimpleOption(options, "field_1882", ord)) {
                        optionsDirty = true;
                        applied.add("particles");
                    }
                }
                if (patch.containsKey("entityDistanceScaling")) {
                    Object rawEds = patch.get("entityDistanceScaling");
                    double d = 1.0;
                    if (rawEds instanceof Number n) d = n.doubleValue();
                    else if (rawEds instanceof String s) { try { d = Double.parseDouble(s.trim()); } catch (Throwable ignored) {} }
                    d = Math.max(0.5, Math.min(5.0, d));
                    if (setSimpleOption(options, "field_24214", d)) {
                        optionsDirty = true;
                        applied.add("entityDistanceScaling");
                    }
                }
                if (patch.containsKey("mipmapLevels")) {
                    int v = clamp(asInt(patch.get("mipmapLevels"), 0), 0, 4);
                    Object opt = getField(options, "field_1856");
                    Object cur = opt != null ? invoke0(opt, "method_41753") : null;
                    if (!Integer.valueOf(v).equals(cur) && setSimpleOptionObj(opt, v)) {
                        optionsDirty = true;
                        applied.add("mipmapLevels");
                    }
                }
                if (patch.containsKey("weatherRadius")) {
                    int v = clamp(asInt(patch.get("weatherRadius"), 5), 3, 10);
                    if (setSimpleOption(options, "field_63495", v)) {
                        optionsDirty = true;
                        applied.add("weatherRadius");
                    }
                }
                if (patch.containsKey("fpsPreset") && patch.get("fpsPreset") instanceof String fp) {
                    MoonweelHudConfig.fpsPreset = fp.trim();
                    MoonweelHudConfig.save();
                    applied.add("fpsPreset:" + fp.trim());
                }
                if (patch.containsKey("borderless") && asBool(patch.get("borderless"), false)) {
                    if (setCwbFullscreenMode("BORDERLESS")) {
                        applied.add("borderless");
                    } else if (setSimpleOption(options, "field_1857", false)) {
                        optionsDirty = true;
                        applied.add("borderless_windowed");
                    }
                } else if (patch.containsKey("fullscreen")) {
                    boolean v = asBool(patch.get("fullscreen"), false);
                    if (setCwbFullscreenMode(v ? "BORDERLESS" : "OFF")) {
                        applied.add("fullscreen");
                    } else {
                        Object opt = getField(options, "field_1857");
                        Object cur = opt != null ? invoke0(opt, "method_41753") : null;
                        if (!Boolean.valueOf(v).equals(cur) && setSimpleOptionObj(opt, v)) {
                            optionsDirty = true;
                            applied.add("fullscreen");
                        }
                    }
                }

                if (optionsDirty) {
                    try { invoke0(options, "method_1640"); } catch (Throwable ignored) {}
                }
                if (sendSettings) {
                    try { invoke0(options, "method_1643"); } catch (Throwable ignored) {}
                }
                Object wr = getField(mc, "field_1769");
                if (wr != null) {
                    if (reloadRenderer) {
                        try { invoke0(wr, "method_3279"); } catch (Throwable ignored) {}
                    } else if (scheduleTerrain) {
                        try { invoke0(wr, "method_3292"); } catch (Throwable ignored) {}
                    }
                }
            }

            // Sodium Extra + duplicate FPS Display handling
            applySodiumExtraAndFps(patch, applied);

            // Time & Weather Changer (live immediate change without typing /ctime or /cweather)
            applyTimeChanger(patch, applied);

            // Skyboxify config
            applySkyboxifyConfig(patch, applied);

            // Live Custom Sky Resource Pack swap (triggers reloadResources automatically — no manual F3+T!)
            if (patch.containsKey("applySky") && asBool(patch.get("applySky"), false) && options != null) {
                Object sp = patch.get("skyPack");
                String skyFilename = (sp instanceof String str) ? str.trim() : "";
                if (applySkyResourcePack(mc, options, skyFilename)) {
                    applied.add("skyPack:" + (skyFilename.isEmpty() ? "vanilla" : skyFilename));
                }
            }
        } catch (Throwable t) {
            System.err.println("[MoonweelBridge] Error applying live patch: " + t.getMessage());
        }
        writeAck(seq, applied);
    }

    private void applySodiumExtraAndFps(Map<String, Object> patch, List<String> applied) {
        Object seOpts = getSodiumExtraOptions();
        boolean seDirty = false;
        if (seOpts != null) {
            Object extra = getField(seOpts, "extraSettings");
            Object det = getField(seOpts, "detailSettings");
            Object anim = getField(seOpts, "animationSettings");
            Object render = getField(seOpts, "renderSettings");
            Object fog = render != null ? getField(render, "fogSettings") : null;
            Object atmo = fog != null ? getField(fog, "atmospheric") : null;

            if (extra != null) {
                if (patch.containsKey("showFps")) {
                    boolean v = asBool(patch.get("showFps"), true);
                    if (setField(extra, "showFps", v)) { seDirty = true; applied.add("showFps"); }
                    // Keep FPS Display mod disabled when Sodium Extra handles FPS -> never two stacked FPS texts
                    setFpsDisplayEnabled(false);
                }
                if (patch.containsKey("showFpsExtended")) {
                    boolean v = asBool(patch.get("showFpsExtended"), false);
                    if (setField(extra, "showFPSExtended", v)) { seDirty = true; applied.add("showFpsExtended"); }
                }
                if (patch.containsKey("showCoords")) {
                    boolean v = asBool(patch.get("showCoords"), false);
                    if (setField(extra, "showCoords", v)) { seDirty = true; applied.add("showCoords"); }
                }
            }
            if (det != null) {
                if (patch.containsKey("sky") && setField(det, "sky", asBool(patch.get("sky"), true))) { seDirty = true; applied.add("sky"); }
                if (patch.containsKey("sun") && setField(det, "sun", asBool(patch.get("sun"), true))) { seDirty = true; applied.add("sun"); }
                if (patch.containsKey("moon") && setField(det, "moon", asBool(patch.get("moon"), true))) { seDirty = true; applied.add("moon"); }
                if (patch.containsKey("stars") && setField(det, "stars", asBool(patch.get("stars"), true))) { seDirty = true; applied.add("stars"); }
                if (patch.containsKey("rainSnow") && setField(det, "rainSnow", asBool(patch.get("rainSnow"), true))) { seDirty = true; applied.add("rainSnow"); }
                if (patch.containsKey("skyColors") && setField(det, "skyColors", asBool(patch.get("skyColors"), true))) { seDirty = true; applied.add("skyColors"); }
            }
            if (anim != null) {
                if (patch.containsKey("animations") && setField(anim, "animation", asBool(patch.get("animations"), true))) {
                    seDirty = true;
                    applied.add("animations");
                }
            }
            if (atmo != null) {
                if (patch.containsKey("skyFog")) {
                    boolean v = asBool(patch.get("skyFog"), false);
                    if (setField(atmo, "affectSkyFog", v) || setField(atmo, "startPercent", v ? 100 : 300)) {
                        seDirty = true;
                        applied.add("skyFog");
                    }
                }
                if (patch.containsKey("cloudFog")) {
                    boolean v = asBool(patch.get("cloudFog"), false);
                    if (setField(atmo, "affectCloudFog", v) || setField(atmo, "cloudFogPercent", v ? 100 : 0)) {
                        seDirty = true;
                        applied.add("cloudFog");
                    }
                }
            }
            if (seDirty) {
                try { invoke0(seOpts, "writeChanges"); } catch (Throwable ignored) {}
            }
        } else if (patch.containsKey("showFps")) {
            // Fallback when only FPS Display mod is installed without Sodium Extra
            boolean v = asBool(patch.get("showFps"), true);
            if (setFpsDisplayEnabled(v)) applied.add("showFps_fpsdisplay");
        }
    }

    private boolean setFpsDisplayEnabled(boolean enabled) {
        try {
            Class<?> mgr = Class.forName("io.grayray75.mods.fpsdisplay.config.ConfigManager");
            Object cfg = mgr.getMethod("getConfig").invoke(null);
            boolean changed = false;
            if (cfg != null) {
                Object cur = getField(cfg, "enabled");
                if (!Boolean.valueOf(enabled).equals(cur)) {
                    setField(cfg, "enabled", enabled);
                    changed = true;
                }
            }
            try {
                Class<?> modCls = Class.forName("io.grayray75.mods.fpsdisplay.FpsDisplayMod");
                Field f = modCls.getDeclaredField("ShowOverlay");
                f.setAccessible(true);
                if (f.getBoolean(null) != enabled) {
                    f.setBoolean(null, enabled);
                    changed = true;
                }
            } catch (Throwable ignored) {}
            if (changed) {
                mgr.getMethod("saveConfig").invoke(null);
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private void applyTimeChanger(Map<String, Object> patch, List<String> applied) {
        if (!patch.containsKey("timeEnabled") && !patch.containsKey("clientTime")
                && !patch.containsKey("weatherEnabled") && !patch.containsKey("clientWeather")) {
            return;
        }
        try {
            Class<?> cc = Class.forName("at.alex.timechanger.CommonClass");
            Field f = cc.getDeclaredField("CONFIG");
            f.setAccessible(true);
            Object cfg = f.get(null);
            if (cfg == null) return;
            boolean dirty = false;
            if (patch.containsKey("timeEnabled") && setField(cfg, "timeEnabled", asBool(patch.get("timeEnabled"), false))) {
                dirty = true;
                applied.add("timeEnabled");
            }
            if (patch.containsKey("clientTime") && setField(cfg, "time", clamp(asInt(patch.get("clientTime"), 1000), 0, 24000))) {
                dirty = true;
                applied.add("clientTime");
            }
            if (patch.containsKey("weatherEnabled") && setField(cfg, "weatherEnabled", asBool(patch.get("weatherEnabled"), false))) {
                dirty = true;
                applied.add("weatherEnabled");
            }
            if (patch.containsKey("clientWeather")) {
                String w = String.valueOf(patch.get("clientWeather")).trim().toUpperCase(java.util.Locale.ROOT);
                if ("CLEAR".equals(w) || "RAIN".equals(w) || "THUNDER".equals(w)) {
                    Class ws = Class.forName("at.alex.timechanger.config.data.WeatherState");
                    Object enumVal = Enum.valueOf(ws, w);
                    if (setField(cfg, "weather", enumVal)) {
                        dirty = true;
                        applied.add("clientWeather");
                    }
                }
            }
            if (dirty) {
                invoke0(cfg, "save");
            }
        } catch (Throwable ignored) {}
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private void applySkyboxifyConfig(Map<String, Object> patch, List<String> applied) {
        boolean wantsSky = patch.containsKey("applySky") && asBool(patch.get("applySky"), false);
        if (!wantsSky && !patch.containsKey("skyboxifySmooth") && !patch.containsKey("skyboxifySunMoon")) {
            return;
        }
        try {
            Class<?> implCls = Class.forName("btw.lowercase.skyboxify.api.SkyboxifyImpl");
            Object cfg = implCls.getMethod("config").invoke(null);
            if (cfg == null) return;
            boolean dirty = false;
            if (wantsSky) {
                setField(cfg, "enabled", true);
                setField(cfg, "renderSky", true);
                setField(cfg, "renderStars", false);
                setField(cfg, "showOverworldForUnknownDimension", true);
                dirty = true;
            }
            if (patch.containsKey("skyboxifySmooth")) {
                boolean smooth = asBool(patch.get("skyboxifySmooth"), true);
                Class fm = Class.forName("btw.lowercase.skyboxify.utils.FilteringMode");
                setField(cfg, "filteringMode", Enum.valueOf(fm, smooth ? "LINEAR" : "NEAREST"));
                dirty = true;
                applied.add("skyboxifySmooth");
            }
            if (patch.containsKey("skyboxifySunMoon")) {
                boolean sm = asBool(patch.get("skyboxifySunMoon"), true);
                setField(cfg, "renderSunMoon", sm);
                dirty = true;
                applied.add("skyboxifySunMoon");
            }
            if (dirty) {
                Field instF = implCls.getDeclaredField("INSTANCE");
                instF.setAccessible(true);
                Object inst = instF.get(null);
                if (inst != null) {
                    Object handler = inst.getClass().getMethod("getConfigHandler").invoke(inst);
                    if (handler != null) handler.getClass().getMethod("save").invoke(handler);
                }
            }
        } catch (Throwable ignored) {}
    }

    private static List<String> extractPackIds(Object rawCol) {
        List<String> out = new ArrayList<>();
        if (!(rawCol instanceof Collection<?> col)) return out;
        for (Object o : col) {
            if (o instanceof String id) {
                if (!id.isEmpty() && !out.contains(id)) out.add(id);
            } else if (o != null) {
                Object idObj = invoke0(o, "method_14463"); // ResourcePackProfile.getId()
                if (idObj instanceof String id && !id.isEmpty() && !out.contains(id)) {
                    out.add(id);
                }
            }
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private boolean applySkyResourcePack(Object mc, Object options, String skyFilename) {
        try {
            if (!skyFilename.isEmpty() && !skyFilename.matches("^moonweel-sky-[a-z0-9-]+\\.zip$")) {
                return false;
            }
            // If Minecraft is currently mid-resource-reload (overlay active), defer instead of racing/dropping the click!
            if (invoke0(mc, "method_18506") != null) {
                pendingSkyPack = skyFilename;
                hasPendingSkyPack = true;
                return false;
            }
            Object mgr = invoke0(mc, "method_1520"); // getResourcePackManager()
            if (mgr == null) return false;

            // Capture currently active pack IDs BEFORE scanPacks() using getEnabledIds() (method_29210),
            // with safe fallback to getEnabledProfiles() (method_14444 -> profile.method_14463()).
            List<String> beforeIds = extractPackIds(invoke0(mgr, "method_29210"));
            if (beforeIds.isEmpty()) {
                beforeIds = extractPackIds(invoke0(mgr, "method_14444"));
            }
            List<String> optIdsBefore = extractPackIds(getField(options, "field_1887"));

            invoke0(mgr, "method_14445"); // scanPacks()

            String targetId = skyFilename.isEmpty() ? "" : ("file/" + skyFilename);
            if (!targetId.isEmpty()) {
                Object profile = invoke1(mgr, "method_14449", String.class, targetId);
                if (profile == null) return false;
            }

            // Re-read after scan in case required profiles refreshed, preferring the snapshot if user packs vanished
            List<String> afterScanIds = extractPackIds(invoke0(mgr, "method_29210"));
            if (afterScanIds.isEmpty()) {
                afterScanIds = extractPackIds(invoke0(mgr, "method_14444"));
            }
            List<String> baseIds = !beforeIds.isEmpty() ? beforeIds : afterScanIds;

            // Fallback safeguard: if manager returned no user file/ packs even though GameOptions lists live ones, keep them
            boolean baseHasUserFile = false;
            for (String id : baseIds) {
                if (id.startsWith("file/") && !isMoonweelSkyId(id)) {
                    baseHasUserFile = true;
                    break;
                }
            }
            List<String> mergedSource = new ArrayList<>(baseIds);
            if (!baseHasUserFile) {
                for (String id : optIdsBefore) {
                    if (id.startsWith("file/") && !isMoonweelSkyId(id) && !mergedSource.contains(id)) {
                        if (invoke1(mgr, "method_14449", String.class, id) != null) {
                            mergedSource.add(id);
                        }
                    }
                }
            }
            for (String id : afterScanIds) {
                if (!isMoonweelSkyId(id) && !mergedSource.contains(id)) {
                    mergedSource.add(id);
                }
            }

            // Preserve every single vanilla/fabric/user resource pack in exact order; place Moonweel Sky
            // above user packs (sky textures only — never alters swords, blocks, items, GUI, fire, or sounds)
            // and beneath trailing server resource packs.
            List<String> nextEnabled = new ArrayList<>();
            List<String> trailingServer = new ArrayList<>();
            for (String id : mergedSource) {
                if (isMoonweelSkyId(id)) continue;
                if (id.startsWith("server/")) {
                    if (!trailingServer.contains(id)) trailingServer.add(id);
                } else {
                    if (!nextEnabled.contains(id)) nextEnabled.add(id);
                }
            }
            if (!nextEnabled.contains("vanilla")) nextEnabled.add(0, "vanilla");
            if (!targetId.isEmpty()) nextEnabled.add(targetId);
            nextEnabled.addAll(trailingServer);

            invoke1(mgr, "method_14447", Collection.class, nextEnabled); // setEnabledProfiles()

            // Mirror cleanly to options.resourcePacks preserving all user packs and incompatibleResourcePacks entries
            List<String> nextOpt = new ArrayList<>();
            for (String id : optIdsBefore) {
                if (isMoonweelSkyId(id)) continue;
                if (!nextOpt.contains(id)) nextOpt.add(id);
            }
            for (String id : nextEnabled) {
                if (id.startsWith("file/") && !isMoonweelSkyId(id) && !nextOpt.contains(id)) {
                    nextOpt.add(id);
                }
            }
            if (!nextOpt.contains("vanilla")) nextOpt.add(0, "vanilla");
            if (!targetId.isEmpty()) nextOpt.add(targetId);
            setField(options, "field_1887", nextOpt);

            Object incObj = getField(options, "field_1846");
            if (incObj instanceof List<?> curInc) {
                List<String> nextInc = new ArrayList<>();
                for (Object o : curInc) {
                    if (o instanceof String id && !isMoonweelSkyId(id) && !nextInc.contains(id)) nextInc.add(id);
                }
                setField(options, "field_1846", nextInc);
            }

            System.out.println("[MoonweelBridge] Sky swap preserving packs -> " + nextOpt);
            invoke0(options, "method_1640"); // save()
            invoke0(mc, "method_1521");      // reloadResources()
            return true;
        } catch (Throwable t) {
            System.err.println("[MoonweelBridge] Sky pack live reload failed: " + t.getMessage());
            return false;
        }
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private boolean setCwbFullscreenMode(String modeName) {
        try {
            Class<?> fmCls = Class.forName("dev.kirant.cwb.FullscreenManager");
            Class modeCls = Class.forName("dev.kirant.cwb.FullscreenMode");
            Object inst = fmCls.getMethod("getInstance").invoke(null);
            if (inst == null) return false;
            Object enumVal = Enum.valueOf(modeCls, modeName);
            fmCls.getMethod("setFullscreenMode", modeCls).invoke(inst, enumVal);
            try { fmCls.getMethod("refreshFullscreenMode").invoke(inst); } catch (Throwable ignored) {}
            try {
                Class<?> cwbCls = Class.forName("dev.kirant.cwb.CWB");
                Object cfg = getStaticField(cwbCls, "CONFIG");
                if (cfg != null) {
                    setField(cfg, "preferredFullscreenMode", Enum.valueOf(modeCls, "BORDERLESS"));
                    setField(cfg, "pauseOnLostFocusDuringMultiplayer", Boolean.FALSE);
                    cfg.getClass().getMethod("save").invoke(cfg);
                }
            } catch (Throwable ignored) {}
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static boolean isMoonweelSkyId(String id) {
        return id != null && id.toLowerCase(java.util.Locale.ROOT).matches("^file/moonweel-sky-[a-z0-9-]+\\.zip$");
    }

    private static Object getMinecraftInstance() {
        try {
            Class<?> cls = Class.forName("net.minecraft.class_310");
            return cls.getMethod("method_1551").invoke(null);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static Object getSodiumExtraOptions() {
        try {
            Class<?> cls = Class.forName("me.flashyreese.mods.sodiumextra.client.SodiumExtraClientMod");
            return cls.getMethod("options").invoke(null);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static boolean setSimpleOption(Object options, String fieldName, Object value) {
        return setSimpleOptionObj(getField(options, fieldName), value);
    }

    private static boolean setEnumSimpleOption(Object options, String fieldName, int ordinal) {
        Object opt = getField(options, fieldName);
        if (opt == null) return false;
        Object cur = invoke0(opt, "method_41753");
        if (cur == null) return false;
        Object[] vals = cur.getClass().getEnumConstants();
        if (vals == null || ordinal < 0 || ordinal >= vals.length) return false;
        return setSimpleOptionObj(opt, vals[ordinal]);
    }

    private static boolean setSimpleOptionObj(Object opt, Object value) {
        if (opt == null || value == null) return false;
        try {
            Method m = opt.getClass().getMethod("method_41748", Object.class);
            m.invoke(opt, value);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static Object getField(Object obj, String name) {
        if (obj == null) return null;
        Class<?> c = obj.getClass();
        while (c != null) {
            try {
                Field f = c.getDeclaredField(name);
                f.setAccessible(true);
                return f.get(obj);
            } catch (NoSuchFieldException e) {
                c = c.getSuperclass();
            } catch (Throwable t) {
                return null;
            }
        }
        return null;
    }

    private static Object getStaticField(Class<?> cls, String name) {
        try {
            Field f = cls.getDeclaredField(name);
            f.setAccessible(true);
            return f.get(null);
        } catch (Throwable t) {
            return null;
        }
    }

    private static boolean setField(Object obj, String name, Object val) {
        if (obj == null) return false;
        Class<?> c = obj.getClass();
        while (c != null) {
            try {
                Field f = c.getDeclaredField(name);
                f.setAccessible(true);
                f.set(obj, val);
                return true;
            } catch (NoSuchFieldException e) {
                c = c.getSuperclass();
            } catch (Throwable t) {
                return false;
            }
        }
        return false;
    }

    private static Object invoke0(Object obj, String name) {
        try {
            Method m = obj.getClass().getMethod(name);
            return m.invoke(obj);
        } catch (Throwable t) {
            return null;
        }
    }

    private static Object invoke1(Object obj, String name, Class<?> argType, Object arg) {
        try {
            Method m = obj.getClass().getMethod(name, argType);
            return m.invoke(obj, arg);
        } catch (Throwable t) {
            return null;
        }
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private static long asLong(Object o, long def) {
        if (o instanceof Number n) return n.longValue();
        try { return Long.parseLong(String.valueOf(o)); } catch (Throwable t) { return def; }
    }

    private static int asInt(Object o, int def) {
        if (o instanceof Number n) return (int) Math.round(n.doubleValue());
        try { return (int) Math.round(Double.parseDouble(String.valueOf(o))); } catch (Throwable t) { return def; }
    }

    private static boolean asBool(Object o, boolean def) {
        if (o instanceof Boolean b) return b;
        String s = String.valueOf(o);
        if ("true".equalsIgnoreCase(s)) return true;
        if ("false".equalsIgnoreCase(s)) return false;
        return def;
    }

    // Minimal strict recursive-descent JSON object parser (zero external library coupling)
    static Map<String, Object> parseFlatOrNestedJson(String src) {
        JsonReader r = new JsonReader(src);
        Object v = r.readValue();
        if (v instanceof Map<?, ?> m) {
            @SuppressWarnings("unchecked")
            Map<String, Object> out = (Map<String, Object>) m;
            return out;
        }
        return new LinkedHashMap<>();
    }

    private static final class JsonReader {
        private final String s;
        private int i;
        JsonReader(String s) { this.s = s; }
        void ws() { while (i < s.length() && s.charAt(i) <= ' ') i++; }
        Object readValue() {
            ws();
            if (i >= s.length()) return null;
            char c = s.charAt(i);
            if (c == '{') return readObject();
            if (c == '"') return readString();
            if (c == 't' && s.startsWith("true", i)) { i += 4; return Boolean.TRUE; }
            if (c == 'f' && s.startsWith("false", i)) { i += 5; return Boolean.FALSE; }
            if (c == 'n' && s.startsWith("null", i)) { i += 4; return null; }
            if (c == '[') {
                i++;
                List<Object> arr = new ArrayList<>();
                ws();
                while (i < s.length() && s.charAt(i) != ']') {
                    arr.add(readValue());
                    ws();
                    if (i < s.length() && s.charAt(i) == ',') i++;
                    ws();
                }
                if (i < s.length()) i++;
                return arr;
            }
            int start = i;
            while (i < s.length() && "-0123456789.eE+".indexOf(s.charAt(i)) >= 0) i++;
            if (i == start) return null;
            String num = s.substring(start, i);
            try {
                return (num.indexOf('.') >= 0 || num.indexOf('e') >= 0 || num.indexOf('E') >= 0)
                        ? Double.parseDouble(num)
                        : Long.parseLong(num);
            } catch (Throwable t) {
                return 0L;
            }
        }
        Map<String, Object> readObject() {
            i++; // '{'
            Map<String, Object> map = new LinkedHashMap<>();
            ws();
            while (i < s.length() && s.charAt(i) != '}') {
                String k = readString();
                ws();
                if (i < s.length() && s.charAt(i) == ':') i++;
                Object v = readValue();
                if (k != null) map.put(k, v);
                ws();
                if (i < s.length() && s.charAt(i) == ',') i++;
                ws();
            }
            if (i < s.length()) i++;
            return map;
        }
        String readString() {
            ws();
            if (i >= s.length() || s.charAt(i) != '"') return null;
            i++;
            StringBuilder sb = new StringBuilder();
            while (i < s.length()) {
                char c = s.charAt(i++);
                if (c == '"') return sb.toString();
                if (c == '\\' && i < s.length()) {
                    char e = s.charAt(i++);
                    if (e == '"' || e == '\\' || e == '/') sb.append(e);
                    else if (e == 'n') sb.append('\n');
                    else if (e == 'r') sb.append('\r');
                    else if (e == 't') sb.append('\t');
                    else if (e == 'u' && i + 4 <= s.length()) {
                        sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
                        i += 4;
                    }
                } else {
                    sb.append(c);
                }
            }
            return sb.toString();
        }
    }
}
