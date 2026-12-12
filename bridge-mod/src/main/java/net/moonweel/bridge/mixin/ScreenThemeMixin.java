package net.moonweel.bridge.mixin;

import net.minecraft.class_310; // MinecraftClient
import net.minecraft.class_332; // DrawContext
import net.minecraft.class_437; // Screen
import net.minecraft.class_500; // MultiplayerScreen
import net.minecraft.class_526; // SelectWorldScreen
import net.moonweel.bridge.MoonweelTitleScreen;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Replaces the dark vanilla swamp panorama behind MultiplayerScreen & SelectWorldScreen
 * with Moonweel Client's live animated HDR shader cherry meadow + frosted sapphire glass framing.
 */
@Mixin(class_437.class)
public abstract class ScreenThemeMixin {
    @Shadow public int field_22789; // width
    @Shadow public int field_22790; // height

    @Inject(method = "method_25420", at = @At("HEAD"), cancellable = true)
    private void moonweel$renderAnimatedMenuBackdrop(class_332 ctx, int mouseX, int mouseY, float delta, CallbackInfo ci) {
        try {
            if (MoonweelTitleScreen.disabled) return;
            Object self = this;
            boolean isMp = self instanceof class_500;
            boolean isSp = self instanceof class_526;
            if (!isMp && !isSp) return;
            class_310 mc = class_310.method_1551();
            if (mc == null || mc.field_1687 != null) return; // only in main menus, never in-world
            if (MoonweelTitleScreen.renderSubscreenBackdrop(ctx, this.field_22789, this.field_22790, isMp)) {
                ci.cancel();
            }
        } catch (Throwable ignored) {
            // Never break vanilla screens: fall through to the normal background
        }
    }
}
