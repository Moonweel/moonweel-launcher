package net.moonweel.bridge.mixin;

import net.minecraft.class_310; // MinecraftClient
import net.minecraft.class_437; // Screen
import net.minecraft.class_442; // TitleScreen
import net.moonweel.bridge.MoonweelTitleScreen;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.ModifyVariable;

/**
 * Seamlessly swaps vanilla TitleScreen with Moonweel Client's custom animated
 * main menu (both on initial launch and when disconnecting back to main menu).
 */
@Mixin(value = class_310.class, remap = false)
public class MinecraftClientMixin {
    @ModifyVariable(
        method = "method_1507(Lnet/minecraft/class_437;)V",
        at = @At("HEAD"),
        argsOnly = true,
        remap = false
    )
    private class_437 moonweel$replaceTitleScreen(class_437 screen) {
        try {
            if (MoonweelTitleScreen.disabled) return screen;
            class_310 mc = (class_310) (Object) this;
            if (screen instanceof class_442 || (screen == null && mc.field_1687 == null)) {
                return new MoonweelTitleScreen();
            }
        } catch (Throwable ignored) {}
        return screen;
    }
}
