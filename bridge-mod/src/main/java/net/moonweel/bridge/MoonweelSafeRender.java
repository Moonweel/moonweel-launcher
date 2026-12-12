package net.moonweel.bridge;

import org.joml.Matrix3x2fStack;

import java.lang.reflect.Field;

/**
 * Crash shield for custom render code: remembers the matrix stack depth before drawing
 * and unwinds back to it if anything throws, so one bad frame can never corrupt vanilla
 * rendering or crash Minecraft.
 */
public final class MoonweelSafeRender {
    private static Field currField;
    private static boolean fieldTried;

    private MoonweelSafeRender() {}

    private static Field field() {
        if (!fieldTried) {
            fieldTried = true;
            try {
                Field f = Matrix3x2fStack.class.getDeclaredField("curr");
                f.setAccessible(true);
                currField = f;
            } catch (Throwable ignored) {
                currField = null;
            }
        }
        return currField;
    }

    /** Current push depth, or -1 when it cannot be read. */
    public static int depth(Matrix3x2fStack stack) {
        Field f = field();
        if (f == null || stack == null) return -1;
        try {
            return f.getInt(stack);
        } catch (Throwable ignored) {
            return -1;
        }
    }

    /** Pops the stack back down to {@code target} depth (no-op if depth is unknown). */
    public static void unwindTo(Matrix3x2fStack stack, int target) {
        if (stack == null || target < 0) return;
        int guard = 0;
        while (guard++ < 64) {
            int d = depth(stack);
            if (d < 0 || d <= target) return;
            try {
                stack.popMatrix();
            } catch (Throwable ignored) {
                return;
            }
        }
    }
}
