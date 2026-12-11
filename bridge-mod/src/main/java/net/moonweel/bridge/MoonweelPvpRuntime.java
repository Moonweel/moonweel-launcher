package net.moonweel.bridge;

import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.minecraft.class_1041; // Window
import net.minecraft.class_1291; // StatusEffect
import net.minecraft.class_1293; // StatusEffectInstance
import net.minecraft.class_1304; // EquipmentSlot
import net.minecraft.class_1661; // PlayerInventory
import net.minecraft.class_1792; // Item
import net.minecraft.class_1799; // ItemStack
import net.minecraft.class_1935; // ItemConvertible
import net.minecraft.class_2960; // Identifier
import net.minecraft.class_310;  // MinecraftClient
import net.minecraft.class_315;  // GameOptions
import net.minecraft.class_327;  // TextRenderer
import net.minecraft.class_332;  // DrawContext
import net.minecraft.class_634;  // ClientPlayNetworkHandler
import net.minecraft.class_640;  // PlayerListEntry
import net.minecraft.class_7172; // SimpleOption
import net.minecraft.class_746;  // ClientPlayerEntity
import net.minecraft.class_7923; // Registries
import net.minecraft.class_9779; // RenderTickCounter
import org.joml.Matrix3x2fStack;
import org.lwjgl.glfw.GLFW;

import java.lang.reflect.Field;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * Moonweel Client 2.0 native PvP runtime & zero-overhead HUD renderer:
 *  - Opens MoonweelClientScreen natively inside Minecraft on Right Shift or F9 (true F11 Exclusive Fullscreen).
 *  - Renders draggable/scalable Lunar/Feather-style HUD modules:
 *    FPS & Ping, CPS, Keystrokes, Totem/Pearl/Crystal PvP Counter, Armor Durability, Potion Timers, Coords, ToggleSprint.
 *  - Provides native ToggleSprint, Fullbright (safe Gamma restore), and smooth Optic Zoom (C key).
 */
public final class MoonweelPvpRuntime {
    private static final class_2960 PVP_HUD_ID = class_2960.method_60655("moonweel", "pvp_hud");
    static final int[] R4 = buildInsets(4);
    static final int[] R5 = buildInsets(5);

    private static volatile boolean registered = false;

    // Input edge states
    private static boolean prevMenuKeyDown = false;
    private static boolean prevHudEditorKeyDown = false;
    private static volatile long menuToggleSuppressUntilMs = 0L;
    private static boolean prevSprintKeyDown = false;
    private static boolean prevLmbDown = false;
    private static boolean prevRmbDown = false;

    // ToggleSprint state
    private static volatile boolean sprintLatched = true;

    // Fullbright state
    private static boolean fullbrightApplied = false;
    private static double savedGammaValue = 1.0;

    // Optic Zoom state (smoothly lerped per frame)
    private static volatile boolean zoomHeld = false;
    private static volatile float zoomLerp = 0.0f;
    private static long lastZoomFrameNs = 0L;

    // Zero-allocation CPS ring buffers (last 1000ms timestamps)
    private static final long[] lmbClicks = new long[64];
    private static int lmbHead = 0;
    private static final long[] rmbClicks = new long[64];
    private static int rmbHead = 0;
    private static int cachedLmbCps = 0;
    private static int cachedRmbCps = 0;

    // Smooth Keystrokes highlight levels (0..1)
    private static float ksW, ksA, ksS, ksD, ksL, ksR, ksSpace;
    private static long lastKsFrameNs = 0L;

    // Throttled 10Hz PvP inventory counts & cached icon ItemStacks
    private static boolean itemsResolved = false;
    private static class_1792 itemTotem, itemPearl, itemGapple, itemEgapple, itemCrystal, itemObsidian, itemXp;
    private static class_1799 stackTotem, stackPearl, stackGapple, stackCrystal, stackObsidian, stackXp;
    private static class_1799 previewHelm, previewChest, previewLegs, previewBoots;

    private static long lastInvScanMs = 0L;
    private static int cntTotem, cntPearl, cntGapple, cntCrystal, cntObsidian, cntXp;

    // Throttled 4Hz FPS/Ping text cache
    private static long lastStatSampleMs = 0L;
    private static int cachedFps = 0;
    private static int cachedPing = 0;

    static boolean register(Path configDir) {
        if (registered) return true;
        MoonweelHudConfig.load(configDir);

        ClientTickEvents.END_CLIENT_TICK.register(MoonweelPvpRuntime::onClientTick);
        HudElementRegistry.addLast(PVP_HUD_ID, MoonweelPvpRuntime::onHudRender);
        registered = true;
        return true;
    }

    public static boolean isZoomHeld() {
        return zoomHeld && MoonweelHudConfig.zoomEnabled;
    }

    public static boolean isSprintLatched() {
        return sprintLatched;
    }

    public static void suppressMenuToggle(long durationMs) {
        menuToggleSuppressUntilMs = System.currentTimeMillis() + Math.max(100L, durationMs);
        prevMenuKeyDown = true;
        prevHudEditorKeyDown = true;
    }

    /** Called by GameRendererMixin on getFov() return for butter-smooth Optic Zoom. */
    public static float applyZoomFov(float baseFov) {
        if (!MoonweelHudConfig.zoomEnabled && zoomLerp <= 0.001f) return baseFov;
        long nowNs = System.nanoTime();
        float dt = lastZoomFrameNs == 0L ? 0.016f : Math.min(0.08f, (nowNs - lastZoomFrameNs) / 1_000_000_000.0f);
        lastZoomFrameNs = nowNs;

        float target = (zoomHeld && MoonweelHudConfig.zoomEnabled) ? 1.0f : 0.0f;
        float speed = target > zoomLerp ? 16.0f : 13.0f;
        zoomLerp += (target - zoomLerp) * Math.min(1.0f, dt * speed);
        if (zoomLerp < 0.002f && target == 0.0f) {
            zoomLerp = 0.0f;
            return baseFov;
        }
        float zScale = 1.0f - (1.0f - MoonweelHudConfig.zoomFactor) * zoomLerp;
        return Math.max(8.0f, baseFov * zScale);
    }

    private static void onClientTick(class_310 mc) {
        if (mc == null) return;
        try {
            class_1041 win = mc.method_22683();
            if (win == null) return;
            long handle = win.method_4490();
            if (handle == 0L) return;

            boolean noScreen = (mc.field_1755 == null);

            // 1. Open Native Moonweel Client Menu on custom bound key (plus Right Shift fallback when default F9)
            int mk = MoonweelHudConfig.menuKeyCode > 0 ? MoonweelHudConfig.menuKeyCode : GLFW.GLFW_KEY_F9;
            boolean primaryMenuDown = isGlfwKeyDown(handle, mk);
            boolean fallbackRShift = (mk == GLFW.GLFW_KEY_F9) && isGlfwKeyDown(handle, GLFW.GLFW_KEY_RIGHT_SHIFT);
            boolean menuDown = primaryMenuDown || fallbackRShift;
            boolean suppressed = System.currentTimeMillis() < menuToggleSuppressUntilMs;
            if (!suppressed && menuDown && !prevMenuKeyDown) {
                if (noScreen && mc.field_1687 != null) {
                    mc.method_1507(new MoonweelClientScreen());
                } else if (mc.field_1755 instanceof MoonweelClientScreen sc && !sc.isCapturingKeybind()) {
                    mc.method_1507(null);
                } else if (mc.field_1755 instanceof MoonweelHudEditorScreen) {
                    mc.method_1507(null);
                }
            }
            prevMenuKeyDown = menuDown;

            // 1b. Optional dedicated HUD Editor quick hotkey
            int hk = MoonweelHudConfig.hudEditorKeyCode;
            boolean hudKeyDown = hk > 0 && isGlfwKeyDown(handle, hk);
            if (!suppressed && hudKeyDown && !prevHudEditorKeyDown && noScreen && mc.field_1687 != null) {
                mc.method_1507(new MoonweelHudEditorScreen(null));
            }
            prevHudEditorKeyDown = hudKeyDown;

            // 2. Optic Zoom (hold custom bound zoom key while no screen is open)
            int zk = MoonweelHudConfig.zoomKeyCode > 0 ? MoonweelHudConfig.zoomKeyCode : GLFW.GLFW_KEY_C;
            zoomHeld = noScreen && mc.field_1687 != null && MoonweelHudConfig.zoomEnabled && isGlfwKeyDown(handle, zk);

            // 3. Toggle Sprint (vanilla-safe keybind latch)
            class_315 opts = mc.field_1690;
            if (opts != null && mc.field_1724 != null) {
                boolean sprintPressedPhys = opts.field_1867 != null && isKeyBindingHeldRaw(handle, opts.field_1867);
                if (noScreen && MoonweelHudConfig.toggleSprint) {
                    if (sprintPressedPhys && !prevSprintKeyDown) {
                        sprintLatched = !sprintLatched;
                    }
                    prevSprintKeyDown = sprintPressedPhys;
                    if (opts.field_1867 != null) {
                        opts.field_1867.method_23481(sprintLatched || sprintPressedPhys);
                    }
                } else {
                    prevSprintKeyDown = sprintPressedPhys;
                }
            }

            // 4. Fullbright (safe gamma override with restore)
            syncFullbright(opts);
        } catch (Throwable ignored) {}
    }

    private static boolean isGlfwKeyDown(long windowHandle, int keyCode) {
        if (keyCode <= 0 || keyCode > 348) return false;
        try {
            return GLFW.glfwGetKey(windowHandle, keyCode) == GLFW.GLFW_PRESS;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static boolean isKeyBindingHeldRaw(long windowHandle, net.minecraft.class_304 kb) {
        try {
            // Check GLFW Left Control as primary fallback plus KeyBinding's own bound key via isPressed
            if (GLFW.glfwGetKey(windowHandle, GLFW.GLFW_KEY_LEFT_CONTROL) == GLFW.GLFW_PRESS) return true;
            return kb.method_1434();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static void syncFullbright(class_315 opts) {
        if (opts == null) return;
        try {
            class_7172<Double> gammaOpt = opts.method_42473();
            if (gammaOpt == null) return;
            if (MoonweelHudConfig.fullbright) {
                if (!fullbrightApplied) {
                    Double cur = gammaOpt.method_41753();
                    savedGammaValue = (cur != null && cur >= 0.0 && cur <= 2.0) ? cur : 1.0;
                    fullbrightApplied = true;
                }
                setRawSimpleOptionValue(gammaOpt, 12.0d);
            } else if (fullbrightApplied) {
                setRawSimpleOptionValue(gammaOpt, savedGammaValue);
                fullbrightApplied = false;
            }
        } catch (Throwable ignored) {}
    }

    private static void setRawSimpleOptionValue(class_7172<Double> opt, double value) {
        try {
            Field f = class_7172.class.getDeclaredField("field_37868");
            f.setAccessible(true);
            Object cur = f.get(opt);
            if (!(cur instanceof Double d) || Math.abs(d - value) > 0.01) {
                f.set(opt, Double.valueOf(value));
            }
        } catch (Throwable ignored) {}
    }

    private static void sampleMouseCps(class_310 mc, long nowMs) {
        try {
            class_1041 win = mc.method_22683();
            if (win == null) return;
            long handle = win.method_4490();
            if (handle == 0L) return;

            boolean inGame = (mc.field_1755 == null);
            boolean lDown = inGame && GLFW.glfwGetMouseButton(handle, GLFW.GLFW_MOUSE_BUTTON_LEFT) == GLFW.GLFW_PRESS;
            boolean rDown = inGame && GLFW.glfwGetMouseButton(handle, GLFW.GLFW_MOUSE_BUTTON_RIGHT) == GLFW.GLFW_PRESS;

            if (lDown && !prevLmbDown) {
                lmbClicks[lmbHead] = nowMs;
                lmbHead = (lmbHead + 1) & 63;
            }
            if (rDown && !prevRmbDown) {
                rmbClicks[rmbHead] = nowMs;
                rmbHead = (rmbHead + 1) & 63;
            }
            prevLmbDown = lDown;
            prevRmbDown = rDown;

            int lc = 0;
            int rc = 0;
            long cutoff = nowMs - 1000L;
            for (int i = 0; i < 64; i++) {
                if (lmbClicks[i] > cutoff) lc++;
                if (rmbClicks[i] > cutoff) rc++;
            }
            cachedLmbCps = lc;
            cachedRmbCps = rc;
        } catch (Throwable ignored) {}
    }

    private static void ensureItemsResolved() {
        if (itemsResolved) return;
        itemsResolved = true;
        try {
            itemTotem = lookupItem("totem_of_undying");
            itemPearl = lookupItem("ender_pearl");
            itemGapple = lookupItem("golden_apple");
            itemEgapple = lookupItem("enchanted_golden_apple");
            itemCrystal = lookupItem("end_crystal");
            itemObsidian = lookupItem("obsidian");
            itemXp = lookupItem("experience_bottle");

            stackTotem = makeStack(itemTotem);
            stackPearl = makeStack(itemPearl);
            stackGapple = makeStack(itemGapple);
            stackCrystal = makeStack(itemCrystal);
            stackObsidian = makeStack(itemObsidian);
            stackXp = makeStack(itemXp);

            previewHelm = makeStack(lookupItem("netherite_helmet"));
            previewChest = makeStack(lookupItem("netherite_chestplate"));
            previewLegs = makeStack(lookupItem("netherite_leggings"));
            previewBoots = makeStack(lookupItem("netherite_boots"));
        } catch (Throwable ignored) {}
    }

    private static class_1792 lookupItem(String name) {
        try {
            return class_7923.field_41178.method_63535(class_2960.method_60655("minecraft", name));
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static class_1799 makeStack(class_1792 item) {
        if (item == null) return null;
        try {
            return new class_1799((class_1935) item);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static void scanPvpInventory(class_746 player, long nowMs) {
        if (nowMs - lastInvScanMs < 110L) return;
        lastInvScanMs = nowMs;
        ensureItemsResolved();

        int t = 0, p = 0, g = 0, c = 0, o = 0, x = 0;
        try {
            class_1661 inv = player.method_31548();
            if (inv != null) {
                int size = inv.method_5439();
                for (int i = 0; i < size; i++) {
                    class_1799 st = inv.method_5438(i);
                    if (st == null || st.method_7960()) continue;
                    class_1792 it = st.method_7909();
                    int n = st.method_7947();
                    if (it == itemTotem) t += n;
                    else if (it == itemPearl) p += n;
                    else if (it == itemGapple || it == itemEgapple) g += n;
                    else if (it == itemCrystal) c += n;
                    else if (it == itemObsidian) o += n;
                    else if (it == itemXp) x += n;
                }
            }
            // Also check offhand slot explicitly if outside main inventory index
            class_1799 off = player.method_6118(class_1304.field_6171);
            if (off != null && !off.method_7960() && off.method_7909() == itemTotem && t == 0) {
                t += off.method_7947();
            }
        } catch (Throwable ignored) {}
        cntTotem = t;
        cntPearl = p;
        cntGapple = g;
        cntCrystal = c;
        cntObsidian = o;
        cntXp = x;
    }

    private static void sampleFpsAndPing(class_310 mc, long nowMs) {
        if (nowMs - lastStatSampleMs < 250L) return;
        lastStatSampleMs = nowMs;
        try {
            cachedFps = mc.method_47599();
            int ping = 0;
            class_634 netHandler = mc.method_1562();
            if (netHandler != null && mc.field_1724 != null) {
                class_640 entry = netHandler.method_2871(mc.field_1724.method_5667());
                if (entry != null) ping = Math.max(0, entry.method_2959());
            }
            cachedPing = ping;
        } catch (Throwable ignored) {}
    }

    private static void onHudRender(class_332 ctx, class_9779 tickCounter) {
        try {
            class_310 mc = class_310.method_1551();
            if (mc == null || mc.field_1687 == null || mc.field_1724 == null) return;
            long nowMs = System.currentTimeMillis();
            sampleMouseCps(mc, nowMs);
            if (mc.field_1690 != null && mc.field_1690.field_1842) return; // F1 hide HUD
            // Avoid double-drawing while HUD Editor renders its own interactive overlay
            if (mc.field_1755 instanceof MoonweelHudEditorScreen) return;

            class_1041 win = mc.method_22683();
            int sw = win != null ? win.method_4486() : 427;
            int sh = win != null ? win.method_4502() : 240;
            renderAllWidgets(ctx, mc, sw, sh, false, null, null);
        } catch (Throwable ignored) {}
    }

    /** Renders all enabled HUD widgets (or preview versions in HUD Editor). */
    static void renderAllWidgets(class_332 ctx, class_310 mc, int sw, int sh, boolean editorMode, String hoverId, String dragId) {
        class_327 font = mc.field_1772;
        if (font == null) return;
        long nowMs = System.currentTimeMillis();
        sampleFpsAndPing(mc, nowMs);
        if (mc.field_1724 != null) {
            scanPvpInventory(mc.field_1724, nowMs);
        }

        drawFpsWidget(ctx, font, sw, sh, editorMode, hoverId, dragId);
        drawCpsWidget(ctx, font, sw, sh, editorMode, hoverId, dragId);
        drawSprintWidget(ctx, font, sw, sh, editorMode, hoverId, dragId);
        drawCoordsWidget(ctx, mc, font, sw, sh, editorMode, hoverId, dragId);
        drawKeystrokesWidget(ctx, mc, font, sw, sh, editorMode, hoverId, dragId);
        drawPvpCounterWidget(ctx, font, sw, sh, editorMode, hoverId, dragId);
        drawArmorWidget(ctx, mc, font, sw, sh, editorMode, hoverId, dragId);
        drawPotionsWidget(ctx, mc, font, sw, sh, editorMode, hoverId, dragId);
    }

    private static int[] beginWidget(class_332 ctx, MoonweelHudConfig.WidgetSlot slot, int baseW, int baseH, int sw, int sh, boolean centeredX, boolean editorMode, String hoverId, String dragId) {
        float sc = slot.scale;
        int scaledW = Math.max(12, Math.round(baseW * sc));
        int scaledH = Math.max(10, Math.round(baseH * sc));
        int x = Math.round(slot.relX * sw) - (centeredX ? scaledW / 2 : 0);
        int y = Math.round(slot.relY * sh);
        x = Math.max(2, Math.min(sw - scaledW - 2, x));
        y = Math.max(2, Math.min(sh - scaledH - 2, y));
        slot.lastX = x;
        slot.lastY = y;
        slot.lastW = scaledW;
        slot.lastH = scaledH;

        if (editorMode) {
            boolean isDrag = slot.id.equals(dragId);
            boolean isHov = slot.id.equals(hoverId);
            int outline = isDrag ? 0xFF38BDF8 : (isHov ? 0xCC7DD3FC : 0x5594A3B8);
            ctx.method_25294(x - 2, y - 2, x + scaledW + 2, y - 1, outline);
            ctx.method_25294(x - 2, y + scaledH + 1, x + scaledW + 2, y + scaledH + 2, outline);
            ctx.method_25294(x - 2, y - 1, x - 1, y + scaledH + 1, outline);
            ctx.method_25294(x + scaledW + 1, y - 1, x + scaledW + 2, y + scaledH + 1, outline);
        }

        Matrix3x2fStack mats = ctx.method_51448();
        mats.pushMatrix();
        mats.translate(x, y);
        mats.scale(sc, sc);
        return new int[] { x, y, scaledW, scaledH };
    }

    private static void endWidget(class_332 ctx) {
        ctx.method_51448().popMatrix();
    }

    static void drawCardBg(class_332 ctx, int w, int h, int style) {
        int s = Math.floorMod(style, 4);
        if (s == MoonweelHudConfig.STYLE_MINIMAL) return;
        if (s == MoonweelHudConfig.STYLE_DARK) {
            fillRounded(ctx, 0, 0, w, h, R4, 0xD805080F);
            drawRoundedBorder(ctx, 0, 0, w, h, R4, 0x38FFFFFF);
            return;
        }
        if (s == MoonweelHudConfig.STYLE_SAPPHIRE) {
            fillRounded(ctx, 0, 0, w, h, R4, 0xC4091426);
            ctx.method_25294(0, 3, 2, h - 3, 0xFF38BDF8);
            drawRoundedBorder(ctx, 0, 0, w, h, R4, 0x4838BDF8);
            return;
        }
        // STYLE_GLASS (default Lunar/Feather dark glass)
        fillRounded(ctx, 0, 0, w, h, R4, 0xA8090F1C);
        ctx.method_25294(3, 1, w - 3, 2, 0x22FFFFFF);
        drawRoundedBorder(ctx, 0, 0, w, h, R4, 0x347DD3FC);
    }

    private static void drawFpsWidget(class_332 ctx, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("fps");
        if (slot == null || !slot.enabled) return;

        String fpsNum = String.valueOf(cachedFps);
        String pingStr = cachedPing > 0 ? (cachedPing + " ms") : "YEREL";
        int wFpsLbl = font.method_1727("FPS ");
        int wFpsNum = font.method_1727(fpsNum);
        int wSep = font.method_1727(" · ");
        int wPing = font.method_1727(pingStr);
        int baseW = 14 + wFpsLbl + wFpsNum + wSep + wPing + 8;
        int baseH = 18;

        beginWidget(ctx, slot, baseW, baseH, sw, sh, false, ed, hov, drag);
        drawCardBg(ctx, baseW, baseH, slot.style);

        int dotCol = cachedPing == 0 ? 0xFF38BDF8 : (cachedPing < 60 ? 0xFF34D399 : (cachedPing < 120 ? 0xFFFBBF24 : 0xFFFB7185));
        ctx.method_25294(6, 7, 10, 11, dotCol);

        int tx = 14;
        ctx.method_51433(font, "FPS ", tx, 5, 0xFF94A3B8, true);
        tx += wFpsLbl;
        ctx.method_51433(font, fpsNum, tx, 5, 0xFFFFFFFF, true);
        tx += wFpsNum;
        ctx.method_51433(font, " · ", tx, 5, 0xFF475569, true);
        tx += wSep;
        ctx.method_51433(font, pingStr, tx, 5, dotCol, true);
        endWidget(ctx);
    }

    private static void drawCpsWidget(class_332 ctx, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("cps");
        if (slot == null || !slot.enabled) return;

        String val = cachedLmbCps + " | " + cachedRmbCps;
        int wLbl = font.method_1727("CPS ");
        int wVal = font.method_1727(val);
        int baseW = 10 + wLbl + wVal + 8;
        int baseH = 18;

        beginWidget(ctx, slot, baseW, baseH, sw, sh, false, ed, hov, drag);
        drawCardBg(ctx, baseW, baseH, slot.style);
        ctx.method_51433(font, "CPS ", 8, 5, 0xFF38BDF8, true);
        ctx.method_51433(font, val, 8 + wLbl, 5, 0xFFF8FAFC, true);
        endWidget(ctx);
    }

    private static void drawSprintWidget(class_332 ctx, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("sprint");
        if (slot == null || !slot.enabled) return;
        if (!ed && !MoonweelHudConfig.toggleSprint) return;

        boolean active = sprintLatched && MoonweelHudConfig.toggleSprint;
        String label = active ? "Koşu: AÇIK" : "Koşu: KAPALI";
        int baseW = font.method_1727(label) + 18;
        int baseH = 17;

        beginWidget(ctx, slot, baseW, baseH, sw, sh, false, ed, hov, drag);
        drawCardBg(ctx, baseW, baseH, slot.style);
        ctx.method_25294(6, 7, 9, 10, active ? 0xFF38BDF8 : 0xFF64748B);
        ctx.method_51433(font, label, 13, 5, active ? 0xFFE0F2FE : 0xFF94A3B8, true);
        endWidget(ctx);
    }

    private static void drawCoordsWidget(class_332 ctx, class_310 mc, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("coords");
        if (slot == null || !slot.enabled) return;

        int x = 0, y = 64, z = 0;
        String dir = "G";
        if (mc.field_1724 != null) {
            x = (int) Math.floor(mc.field_1724.method_23317());
            y = (int) Math.floor(mc.field_1724.method_23318());
            z = (int) Math.floor(mc.field_1724.method_23321());
            float yaw = ((mc.field_1724.method_36454() % 360f) + 360f) % 360f;
            if (yaw >= 315 || yaw < 45) dir = "G";
            else if (yaw < 135) dir = "B";
            else if (yaw < 225) dir = "K";
            else dir = "D";
        }
        String text = x + " " + y + " " + z;
        int wLbl = font.method_1727("XYZ ");
        int wVal = font.method_1727(text);
        int wDir = font.method_1727("  " + dir);
        int baseW = 14 + wLbl + wVal + wDir;
        int baseH = 18;

        beginWidget(ctx, slot, baseW, baseH, sw, sh, false, ed, hov, drag);
        drawCardBg(ctx, baseW, baseH, slot.style);
        ctx.method_51433(font, "XYZ ", 7, 5, 0xFF38BDF8, true);
        ctx.method_51433(font, text, 7 + wLbl, 5, 0xFFF8FAFC, true);
        ctx.method_51433(font, "  " + dir, 7 + wLbl + wVal, 5, 0xFF7DD3FC, true);
        endWidget(ctx);
    }

    private static void drawKeystrokesWidget(class_332 ctx, class_310 mc, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("keystrokes");
        if (slot == null || !slot.enabled) return;

        long nowNs = System.nanoTime();
        float dt = lastKsFrameNs == 0L ? 0.016f : Math.min(0.08f, (nowNs - lastKsFrameNs) / 1_000_000_000.0f);
        lastKsFrameNs = nowNs;

        class_315 opts = mc.field_1690;
        boolean wP = opts != null && opts.field_1894 != null && opts.field_1894.method_1434();
        boolean aP = opts != null && opts.field_1913 != null && opts.field_1913.method_1434();
        boolean sP = opts != null && opts.field_1881 != null && opts.field_1881.method_1434();
        boolean dP = opts != null && opts.field_1849 != null && opts.field_1849.method_1434();
        boolean spP = opts != null && opts.field_1903 != null && opts.field_1903.method_1434();

        float rate = Math.min(1.0f, dt * 18.0f);
        ksW += ((wP ? 1f : 0f) - ksW) * rate;
        ksA += ((aP ? 1f : 0f) - ksA) * rate;
        ksS += ((sP ? 1f : 0f) - ksS) * rate;
        ksD += ((dP ? 1f : 0f) - ksD) * rate;
        ksL += ((prevLmbDown ? 1f : 0f) - ksL) * rate;
        ksR += ((prevRmbDown ? 1f : 0f) - ksR) * rate;
        ksSpace += ((spP ? 1f : 0f) - ksSpace) * rate;

        int key = 22;
        int gap = 2;
        int baseW = key * 3 + gap * 2; // 70
        int baseH = key * 2 + gap + 20 + gap + 12; // 78

        beginWidget(ctx, slot, baseW, baseH, sw, sh, false, ed, hov, drag);
        drawKeyCap(ctx, font, key + gap, 0, key, key, "W", null, ksW);
        drawKeyCap(ctx, font, 0, key + gap, key, key, "A", null, ksA);
        drawKeyCap(ctx, font, key + gap, key + gap, key, key, "S", null, ksS);
        drawKeyCap(ctx, font, (key + gap) * 2, key + gap, key, key, "D", null, ksD);

        int mbY = (key + gap) * 2;
        int mbW = (baseW - gap) / 2;
        drawKeyCap(ctx, font, 0, mbY, mbW, 20, "LMB", cachedLmbCps + " CPS", ksL);
        drawKeyCap(ctx, font, mbW + gap, mbY, baseW - mbW - gap, 20, "RMB", cachedRmbCps + " CPS", ksR);

        int spY = mbY + 20 + gap;
        drawKeyCap(ctx, font, 0, spY, baseW, 12, "", null, ksSpace);
        int barCol = ksSpace > 0.35f ? 0xFF081222 : 0xFFCBD5E1;
        ctx.method_25294(baseW / 2 - 14, spY + 5, baseW / 2 + 14, spY + 7, barCol);
        endWidget(ctx);
    }

    private static void drawKeyCap(class_332 ctx, class_327 font, int x, int y, int w, int h, String label, String sub, float pressed) {
        int bg = lerpColor(0xA609101E, 0xEE38BDF8, pressed);
        int border = lerpColor(0x367DD3FC, 0xFFE0F2FE, pressed);
        int fg = pressed > 0.45f ? 0xFF040B16 : 0xFFF8FAFC;
        fillRounded(ctx, x, y, w, h, R4, bg);
        drawRoundedBorder(ctx, x, y, w, h, R4, border);

        if (label != null && !label.isEmpty()) {
            if (sub != null) {
                int lw = font.method_1727(label);
                ctx.method_51433(font, label, x + (w - lw) / 2, y + 3, fg, pressed <= 0.45f);
                Matrix3x2fStack mats = ctx.method_51448();
                mats.pushMatrix();
                int swTxt = font.method_1727(sub);
                mats.translate(x + (w - swTxt * 0.62f) / 2f, y + 12.2f);
                mats.scale(0.62f, 0.62f);
                ctx.method_51433(font, sub, 0, 0, pressed > 0.45f ? 0xFF0C2138 : 0xFF94A3B8, false);
                mats.popMatrix();
            } else {
                int lw = font.method_1727(label);
                ctx.method_51433(font, label, x + (w - lw) / 2, y + (h - 8) / 2, fg, pressed <= 0.45f);
            }
        }
    }

    private static void drawPvpCounterWidget(class_332 ctx, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("pvp");
        if (slot == null || !slot.enabled) return;
        ensureItemsResolved();

        // Build compact list of active PvP consumables (always show preview icons in HUD Editor)
        List<class_1799> icons = new ArrayList<>(6);
        List<Integer> counts = new ArrayList<>(6);
        addPvpEntry(icons, counts, stackTotem, ed ? Math.max(cntTotem, 4) : cntTotem, true);
        addPvpEntry(icons, counts, stackPearl, ed ? Math.max(cntPearl, 16) : cntPearl, true);
        addPvpEntry(icons, counts, stackGapple, ed ? Math.max(cntGapple, 32) : cntGapple, false);
        addPvpEntry(icons, counts, stackCrystal, ed ? Math.max(cntCrystal, 64) : cntCrystal, false);
        addPvpEntry(icons, counts, stackObsidian, ed ? Math.max(cntObsidian, 64) : cntObsidian, false);
        addPvpEntry(icons, counts, stackXp, ed ? Math.max(cntXp, 64) : cntXp, false);

        if (icons.isEmpty()) return;
        int cellW = 24;
        int baseW = icons.size() * cellW + 8;
        int baseH = 26;

        beginWidget(ctx, slot, baseW, baseH, sw, sh, true, ed, hov, drag);
        drawCardBg(ctx, baseW, baseH, slot.style);

        for (int i = 0; i < icons.size(); i++) {
            int cx = 4 + i * cellW;
            class_1799 st = icons.get(i);
            int cnt = counts.get(i);
            if (st != null) {
                ctx.method_51427(st, cx + 4, 3);
            }
            String num = String.valueOf(cnt);
            int numCol = cnt == 0 ? 0xFFFB7185 : (i == 0 && cnt <= 1 ? 0xFFFBBF24 : 0xFFFFFFFF);
            Matrix3x2fStack mats = ctx.method_51448();
            mats.pushMatrix();
            int nw = font.method_1727(num);
            mats.translate(cx + 12 - nw * 0.72f / 2f, 18.2f);
            mats.scale(0.72f, 0.72f);
            ctx.method_51433(font, num, 0, 0, numCol, true);
            mats.popMatrix();
        }
        endWidget(ctx);
    }

    private static void addPvpEntry(List<class_1799> icons, List<Integer> counts, class_1799 stack, int count, boolean alwaysIfAny) {
        if (stack == null) return;
        if (count > 0 || (alwaysIfAny && counts.size() < 2)) {
            icons.add(stack);
            counts.add(count);
        }
    }

    private static void drawArmorWidget(class_332 ctx, class_310 mc, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("armor");
        if (slot == null || !slot.enabled) return;
        ensureItemsResolved();

        class_1304[] slots = new class_1304[] {
            class_1304.field_6169, // HEAD
            class_1304.field_6174, // CHEST
            class_1304.field_6172, // LEGS
            class_1304.field_6166  // FEET
        };
        List<class_1799> list = new ArrayList<>(4);
        if (mc.field_1724 != null) {
            for (class_1304 es : slots) {
                class_1799 st = mc.field_1724.method_6118(es);
                if (st != null && !st.method_7960()) {
                    list.add(st);
                }
            }
        }
        if (list.isEmpty()) {
            if (!ed) return;
            if (previewHelm != null) list.add(previewHelm);
            if (previewChest != null) list.add(previewChest);
            if (previewLegs != null) list.add(previewLegs);
            if (previewBoots != null) list.add(previewBoots);
        }
        if (list.isEmpty()) return;

        int rowH = 18;
        int baseW = 58;
        int baseH = list.size() * rowH + 6;

        beginWidget(ctx, slot, baseW, baseH, sw, sh, false, ed, hov, drag);
        drawCardBg(ctx, baseW, baseH, slot.style);

        for (int i = 0; i < list.size(); i++) {
            class_1799 st = list.get(i);
            int ry = 3 + i * rowH;
            ctx.method_51427(st, 3, ry);

            int max = st.method_7936();
            int dmg = st.method_7919();
            int rem = max > 0 ? Math.max(0, max - dmg) : 0;
            float ratio = max > 0 ? Math.max(0f, Math.min(1f, (float) rem / (float) max)) : 1f;
            int col = ratio > 0.55f ? 0xFF34D399 : (ratio > 0.25f ? 0xFFFBBF24 : 0xFFFB7185);
            String txt = max > 0 ? String.valueOf(rem) : "100%";

            Matrix3x2fStack mats = ctx.method_51448();
            mats.pushMatrix();
            mats.translate(22, ry + 2.5f);
            mats.scale(0.76f, 0.76f);
            ctx.method_51433(font, txt, 0, 0, col, true);
            mats.popMatrix();

            // Crisp micro durability bar
            int barX = 22;
            int barY = ry + 11;
            int barW = 31;
            ctx.method_25294(barX, barY, barX + barW, barY + 2, 0x44FFFFFF);
            int fill = Math.max(1, Math.round(barW * ratio));
            ctx.method_25294(barX, barY, barX + fill, barY + 2, col);
        }
        endWidget(ctx);
    }

    private static void drawPotionsWidget(class_332 ctx, class_310 mc, class_327 font, int sw, int sh, boolean ed, String hov, String drag) {
        MoonweelHudConfig.WidgetSlot slot = MoonweelHudConfig.get("potions");
        if (slot == null || !slot.enabled) return;

        List<String> names = new ArrayList<>(6);
        List<String> times = new ArrayList<>(6);
        List<Integer> colors = new ArrayList<>(6);

        if (mc.field_1724 != null) {
            try {
                Collection<class_1293> effs = mc.field_1724.method_6026();
                if (effs != null) {
                    for (class_1293 eff : effs) {
                        if (eff == null) continue;
                        class_1291 type = eff.method_5579() != null ? eff.method_5579().comp_349() : null;
                        if (type == null) continue;
                        String n = type.method_5560() != null ? type.method_5560().getString() : "Efekt";
                        int amp = eff.method_5578();
                        if (amp > 0 && amp <= 5) {
                            n = n + " " + roman(amp + 1);
                        }
                        if (n.length() > 16) n = n.substring(0, 15) + ".";
                        String tm = eff.method_5592() ? "∞" : formatTicks(eff.method_5584());
                        int col = 0xFF000000 | (type.method_5556() & 0x00FFFFFF);
                        names.add(n);
                        times.add(tm);
                        colors.add(col);
                        if (names.size() >= 6) break;
                    }
                }
            } catch (Throwable ignored) {}
        }

        if (names.isEmpty()) {
            if (!ed) return;
            names.add("Guc II");
            times.add("1:24");
            colors.add(0xFFF43F5E);
            names.add("Hiz II");
            times.add("1:12");
            colors.add(0xFF38BDF8);
        }

        int maxW = 68;
        for (int i = 0; i < names.size(); i++) {
            int rowW = 14 + font.method_1727(names.get(i)) + 10 + font.method_1727(times.get(i)) + 6;
            if (rowW > maxW) maxW = rowW;
        }
        int rowH = 14;
        int baseH = names.size() * rowH + 6;

        beginWidget(ctx, slot, maxW, baseH, sw, sh, false, ed, hov, drag);
        drawCardBg(ctx, maxW, baseH, slot.style);

        for (int i = 0; i < names.size(); i++) {
            int ry = 3 + i * rowH;
            int col = colors.get(i);
            ctx.method_25294(5, ry + 2, 7, ry + 11, col);
            ctx.method_51433(font, names.get(i), 11, ry + 3, 0xFFF1F5F9, true);
            String tm = times.get(i);
            int tw = font.method_1727(tm);
            ctx.method_51433(font, tm, maxW - tw - 6, ry + 3, 0xFF94A3B8, true);
        }
        endWidget(ctx);
    }

    private static String roman(int n) {
        return switch (n) {
            case 2 -> "II";
            case 3 -> "III";
            case 4 -> "IV";
            case 5 -> "V";
            default -> String.valueOf(n);
        };
    }

    private static String formatTicks(int ticks) {
        if (ticks < 0) return "∞";
        int totalSec = ticks / 20;
        int m = totalSec / 60;
        int s = totalSec % 60;
        return m + ":" + (s < 10 ? "0" : "") + s;
    }

    static int[] buildInsets(int r) {
        int[] out = new int[r];
        for (int dy = 0; dy < r; dy++) {
            double d = r - dy - 0.5;
            out[dy] = Math.max(0, (int) Math.floor(r - Math.sqrt(Math.max(0.0, r * r - d * d))));
        }
        return out;
    }

    static void fillRounded(class_332 ctx, int x, int y, int w, int h, int[] insets, int argb) {
        if (w <= 0 || h <= 0) return;
        int r = Math.min(insets.length, Math.min(w / 2, h / 2));
        for (int dy = 0; dy < r; dy++) {
            int inset = insets[dy];
            ctx.method_25294(x + inset, y + dy, x + w - inset, y + dy + 1, argb);
            ctx.method_25294(x + inset, y + h - 1 - dy, x + w - inset, y + h - dy, argb);
        }
        ctx.method_25294(x, y + r, x + w, y + h - r, argb);
    }

    static void drawRoundedBorder(class_332 ctx, int x, int y, int w, int h, int[] insets, int argb) {
        if (w <= 2 || h <= 2) return;
        int r = Math.min(insets.length, Math.min(w / 2, h / 2));
        int topInset = r > 0 ? insets[0] : 0;
        ctx.method_25294(x + topInset, y, x + w - topInset, y + 1, argb);
        ctx.method_25294(x + topInset, y + h - 1, x + w - topInset, y + h, argb);
        ctx.method_25294(x, y + r, x + 1, y + h - r, argb);
        ctx.method_25294(x + w - 1, y + r, x + w, y + h - r, argb);
    }

    static int lerpColor(int a, int b, float t) {
        float c = Math.max(0f, Math.min(1f, t));
        int aa = (a >>> 24) & 0xFF, ra = (a >>> 16) & 0xFF, ga = (a >>> 8) & 0xFF, ba = a & 0xFF;
        int ab = (b >>> 24) & 0xFF, rb = (b >>> 16) & 0xFF, gb = (b >>> 8) & 0xFF, bb = b & 0xFF;
        int ao = Math.round(aa + (ab - aa) * c);
        int ro = Math.round(ra + (rb - ra) * c);
        int go = Math.round(ga + (gb - ga) * c);
        int bo = Math.round(ba + (bb - ba) * c);
        return (ao << 24) | (ro << 16) | (go << 8) | bo;
    }
}
