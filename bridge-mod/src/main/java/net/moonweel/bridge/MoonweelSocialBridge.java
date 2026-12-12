package net.moonweel.bridge;

import com.mojang.authlib.GameProfile;
import net.minecraft.class_11719; // StyleSpriteSource
import net.minecraft.class_11890; // Avatar
import net.minecraft.class_1657;  // PlayerEntity
import net.minecraft.class_2561;  // Text
import net.minecraft.class_2583;  // Style
import net.minecraft.class_2960;  // Identifier
import net.minecraft.class_310;   // MinecraftClient
import net.minecraft.class_329;   // InGameHud
import net.minecraft.class_338;   // ChatHud
import net.minecraft.class_465;   // HandledScreen
import net.minecraft.class_5250;  // MutableText
import net.minecraft.class_5498;  // Perspective
import net.minecraft.class_640;   // PlayerListEntry
import net.minecraft.class_642;   // ServerInfo

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Client-side social companion bridge for Moonweel Launcher (v1.0.6):
 *  - Prepends the crisp rounded sapphire Moonweel "M" bitmap icon in TAB and overhead nametags
 *    (on any server) for verified players currently running Moonweel Launcher.
 *  - Shows the local player's own overhead nametag + server belowname line in F5 third-person view.
 *  - Mirrors new Moonweel Launcher-only chat messages locally into Minecraft's chat HUD
 *    (purely client-side addMessage — zero packets sent to any Minecraft server).
 *  - Reports the currently connected server hostname back to config/moonweel-server-now.txt.
 */
public final class MoonweelSocialBridge {
    private static final String BADGE_GLYPH = "\uE701";
    private static final class_2583 BADGE_STYLE = buildBadgeStyle();
    private static final class_2583 SPACE_STYLE = class_2583.field_24360.method_10982(Boolean.FALSE);
    private static final class_2583 USER_STYLE = class_2583.field_24360.method_36139(0x38BDF8).method_10982(Boolean.TRUE);
    private static final class_2583 SRV_STYLE = class_2583.field_24360.method_36139(0x64748B).method_10982(Boolean.FALSE);
    private static final class_2583 SEP_STYLE = class_2583.field_24360.method_36139(0x475569).method_10982(Boolean.FALSE);
    private static final class_2583 BODY_STYLE = class_2583.field_24360.method_36139(0xF1F5F9).method_10982(Boolean.FALSE);
    private static final boolean USING_BITMAP_FONT = BADGE_STYLE != null;
    private static final class_2583 FALLBACK_M_STYLE = class_2583.field_24360.method_36139(0x38BDF8).method_10982(Boolean.TRUE);

    public static final class ChatRecord {
        public final long id;
        public final String user;
        public final String server;
        public final String text;
        ChatRecord(long id, String user, String server, String text) {
            this.id = id;
            this.user = user;
            this.server = server;
            this.text = text;
        }
    }

    private static volatile Path socialFile;
    private static volatile Path serverOutFile;
    private static volatile Path chatOutboxFile;
    private static long lastSocialMtime = -1L;
    private static long lastServerCheckMs = 0L;
    private static String lastWrittenServer = null;

    private static volatile Set<String> activeUsersLower = Collections.emptySet();
    private static volatile List<ChatRecord> recentMessages = Collections.emptyList();
    private static volatile String selfLower = "";
    private static volatile boolean showTabBadge = true;
    private static volatile boolean showSelfNametag = true;
    private static volatile boolean echoChat = true;
    private static volatile boolean winterSnow = true;
    private static volatile String currentServerLabel = "";

    public static boolean isWinterSnowEnabled() { return winterSnow; }
    public static void setWinterSnow(boolean v) { winterSnow = v; }
    public static boolean isShowTabBadge() { return showTabBadge; }
    public static void setShowTabBadge(boolean v) { showTabBadge = v; }
    public static boolean isShowSelfNametag() { return showSelfNametag; }
    public static void setShowSelfNametag(boolean v) { showSelfNametag = v; }
    public static boolean isEchoChat() { return echoChat; }
    public static void setEchoChat(boolean v) { echoChat = v; }
    public static int getActiveCount() { return Math.max(1, activeUsersLower.size()); }
    public static List<ChatRecord> getRecentMessages() { return recentMessages; }

    public static synchronized void queueOutgoingChat(String rawText) {
        String text = cleanPlain(rawText, 320);
        if (text.isEmpty() || chatOutboxFile == null) return;
        try {
            String esc = text.replace("\\", "\\\\").replace("\"", "\\\"");
            String srv = cleanPlain(currentServerLabel, 36).replace("\\", "").replace("\"", "");
            String json = "{\"ts\":" + System.currentTimeMillis() + ",\"server\":\"" + srv + "\",\"text\":\"" + esc + "\"}\n";
            Files.writeString(chatOutboxFile, json, StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
        } catch (Throwable ignored) {}
    }

    private static boolean inboxSeeded = false;
    private static long lastShownChatId = 0L;

    private static class_2583 buildBadgeStyle() {
        try {
            class_2960 fontId = class_2960.method_60655("moonweel-bridge", "badge");
            class_11719 source = new class_11719.class_11721(fontId);
            return class_2583.field_24360
                    .method_36139(0xFFFFFF)
                    .method_10982(Boolean.FALSE)
                    .method_27704(source);
        } catch (Throwable ignored) {
            return null;
        }
    }

    static void init(Path configDir) {
        socialFile = configDir.resolve("moonweel-social.json");
        serverOutFile = configDir.resolve("moonweel-server-now.txt");
        chatOutboxFile = configDir.resolve("moonweel-chat-outbox.json");
        pollOnce();
    }

    static void pollOnce() {
        long now = System.currentTimeMillis();
        if (now - lastServerCheckMs >= 1800L) {
            lastServerCheckMs = now;
            updateCurrentServerFile();
        }

        Path sf = socialFile;
        if (sf == null) return;
        try {
            if (!Files.isRegularFile(sf)) return;
            long mtime = Files.getLastModifiedTime(sf).toMillis();
            if (mtime == lastSocialMtime) return;
            String raw = Files.readString(sf, StandardCharsets.UTF_8);
            if (raw == null || raw.isBlank()) return;
            Map<String, Object> root = MoonweelBridgeMod.parseFlatOrNestedJson(raw);
            if (root.isEmpty()) return;
            lastSocialMtime = mtime;

            Object selfObj = root.get("self");
            if (selfObj instanceof String s) {
                selfLower = s.trim().toLowerCase(Locale.ROOT);
            }
            Object badgeObj = root.get("showTabBadge");
            if (badgeObj instanceof Boolean b) {
                showTabBadge = b;
            }
            Object selfTagObj = root.get("showSelfNametag");
            if (selfTagObj instanceof Boolean b) {
                showSelfNametag = b;
            }
            Object echoObj = root.get("echoChat");
            if (echoObj instanceof Boolean b) {
                echoChat = b;
            }
            Object snowObj = root.get("winterSnow");
            if (snowObj instanceof Boolean b) {
                winterSnow = b;
            }

            Object rawUsers = root.get("users");
            if (rawUsers instanceof List<?> list) {
                Set<String> next = new HashSet<>(Math.max(8, list.size() * 2));
                for (Object item : list) {
                    if (item instanceof String u) {
                        String low = u.trim().toLowerCase(Locale.ROOT);
                        if (!low.isEmpty()) next.add(low);
                    }
                }
                activeUsersLower = next;
            }

            Object rawInbox = root.get("inbox");
            if (rawInbox instanceof List<?> inbox) {
                java.util.ArrayList<ChatRecord> snapshot = new java.util.ArrayList<>(inbox.size());
                for (Object item : inbox) {
                    if (!(item instanceof Map<?, ?> m)) continue;
                    long id = asLong(m.get("id"));
                    String user = cleanPlain(m.get("u"), 20);
                    String srv = cleanPlain(m.get("s"), 36);
                    String text = cleanPlain(m.get("t"), 320);
                    if (!user.isEmpty() && !text.isEmpty()) {
                        snapshot.add(new ChatRecord(id, user, srv, text));
                    }
                }
                recentMessages = Collections.unmodifiableList(snapshot);

                long maxId = lastShownChatId;
                if (!inboxSeeded) {
                    for (ChatRecord rec : snapshot) {
                        if (rec.id > maxId) maxId = rec.id;
                    }
                    lastShownChatId = maxId;
                    inboxSeeded = true;
                    return;
                }
                for (ChatRecord rec : snapshot) {
                    if (rec.id <= lastShownChatId) continue;
                    lastShownChatId = rec.id;
                    if (!echoChat) continue;
                    pushLocalChatMessage(rec.user, rec.server, rec.text);
                }
            }
        } catch (Throwable ignored) {}
    }

    private static void updateCurrentServerFile() {
        try {
            class_310 mc = class_310.method_1551();
            if (mc == null) return;
            String label = "";
            class_642 info = mc.method_1558();
            if (info != null && info.field_3761 != null && !info.field_3761.isBlank()) {
                label = info.field_3761.trim();
                int colon = label.lastIndexOf(':');
                if (colon > 0 && ":25565".equals(label.substring(colon))) {
                    label = label.substring(0, colon);
                }
            } else if (mc.field_1687 != null) {
                label = "Tek Oyunculu";
            }
            if (label.length() > 36) label = label.substring(0, 36);
            currentServerLabel = label;
            if (!label.equals(lastWrittenServer) && serverOutFile != null) {
                lastWrittenServer = label;
                Files.writeString(
                        serverOutFile,
                        label,
                        StandardCharsets.UTF_8,
                        StandardOpenOption.CREATE,
                        StandardOpenOption.TRUNCATE_EXISTING,
                        StandardOpenOption.WRITE
                );
            }
        } catch (Throwable ignored) {}
    }

    private static class_5250 createBadgePrefix() {
        class_5250 root = class_2561.method_43470("");
        if (USING_BITMAP_FONT) {
            root.method_10852(class_2561.method_43470(BADGE_GLYPH).method_10862(BADGE_STYLE));
        } else {
            root.method_10852(class_2561.method_43470("M").method_10862(FALLBACK_M_STYLE));
        }
        root.method_10852(class_2561.method_43470(" ").method_10862(SPACE_STYLE));
        return root;
    }

    private static boolean isLauncherPlayer(String name) {
        if (name == null || name.isEmpty()) return false;
        String low = name.toLowerCase(Locale.ROOT);
        return low.equals(selfLower) || activeUsersLower.contains(low);
    }

    private static final int NAME_CACHE_SIZE = 32;
    private static final class_2561[] nameCacheIn = new class_2561[NAME_CACHE_SIZE];
    private static final class_2561[] nameCacheOut = new class_2561[NAME_CACHE_SIZE];
    private static int nameCacheCursor = 0;

    private static class_2561 prependBadgeIfMissing(class_2561 original) {
        for (int i = 0; i < NAME_CACHE_SIZE; i++) {
            if (nameCacheIn[i] == original) {
                return nameCacheOut[i];
            }
        }
        String plain = original.getString();
        class_2561 result = (plain != null && plain.startsWith(BADGE_GLYPH))
                ? original
                : createBadgePrefix().method_10852(original);
        nameCacheIn[nameCacheCursor] = original;
        nameCacheOut[nameCacheCursor] = result;
        nameCacheCursor = (nameCacheCursor + 1) & (NAME_CACHE_SIZE - 1);
        return result;
    }

    /** Called by PlayerListHudMixin on every TAB row render — O(1) lock-free lookup. */
    public static class_2561 decorateTabName(class_640 entry, class_2561 original) {
        if (!showTabBadge || entry == null || original == null) return original;
        GameProfile profile = entry.method_2966();
        if (profile == null) return original;
        if (!isLauncherPlayer(profile.name())) return original;
        return prependBadgeIfMissing(original);
    }

    /** Called by PlayerEntityRendererMixin to show local player's own nametag + belowname in F5 third-person. */
    public static boolean shouldShowSelfNametag(class_11890 entity) {
        if (!showSelfNametag || entity == null) return false;
        class_310 mc = class_310.method_1551();
        if (mc == null || mc.field_1724 == null || entity != mc.field_1724) return false;
        if (!class_310.method_1498()) return false;
        if (mc.field_1755 instanceof class_465) return false;
        if (mc.field_1690 == null) return false;
        class_5498 persp = mc.field_1690.method_31044();
        if (persp == null || persp.method_31034()) return false;
        if (entity.method_5782()) return false;
        if (entity.method_5756(mc.field_1724)) return false;
        return true;
    }

    /** Called by PlayerEntityRendererMixin on every player overhead nametag render — O(1) lock-free lookup. */
    public static class_2561 decorateOverheadName(class_11890 entity, class_2561 original) {
        if (!showTabBadge || entity == null || original == null) return original;
        if (!(entity instanceof class_1657 player)) return original;
        GameProfile profile = player.method_7334();
        if (profile == null) return original;
        if (!isLauncherPlayer(profile.name())) return original;
        return prependBadgeIfMissing(original);
    }

    private static void pushLocalChatMessage(String user, String server, String text) {
        class_310 mc = class_310.method_1551();
        if (mc == null) return;
        class_5250 line = createBadgePrefix();
        line.method_10852(class_2561.method_43470(user).method_10862(USER_STYLE));
        if (!server.isEmpty() && !server.equalsIgnoreCase(currentServerLabel)) {
            line.method_10852(class_2561.method_43470(" (" + server + ")").method_10862(SRV_STYLE));
        }
        line.method_10852(class_2561.method_43470(" \u203A ").method_10862(SEP_STYLE));
        line.method_10852(class_2561.method_43470(text).method_10862(BODY_STYLE));
        mc.execute(() -> {
            try {
                if (mc.field_1687 == null) return;
                class_329 hud = mc.field_1705;
                if (hud == null) return;
                class_338 chat = hud.method_1743();
                if (chat != null) {
                    chat.method_1812(line);
                }
            } catch (Throwable ignored) {}
        });
    }

    private static String cleanPlain(Object o, int maxLen) {
        if (!(o instanceof String s)) return "";
        String stripped = s.replaceAll("\u00a7.", "").replaceAll("[\\x00-\\x1f\\x7f]", " ").trim();
        return stripped.length() > maxLen ? stripped.substring(0, maxLen) : stripped;
    }

    private static long asLong(Object o) {
        if (o instanceof Number n) return n.longValue();
        try { return o != null ? Long.parseLong(String.valueOf(o)) : 0L; } catch (Throwable t) { return 0L; }
    }
}
