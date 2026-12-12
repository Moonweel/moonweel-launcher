package net.moonweel.bridge.mixin;

import net.minecraft.class_329;  // InGameHud
import net.minecraft.class_332;  // DrawContext
import net.minecraft.class_9779; // RenderTickCounter
import net.moonweel.bridge.MoonweelCrosshairRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Replaces vanilla crosshair cleanly when Moonweel Custom Crosshair Studio is enabled.
 */
@Mixin(value = class_329.class, remap = false)
public class InGameHudMixin {
    @Inject(
        method = "method_1736(Lnet/minecraft/class_332;Lnet/minecraft/class_9779;)V",
        at = @At("HEAD"),
        cancellable = true,
        remap = false
    )
    private void moonweel$renderCustomCrosshair(class_332 ctx, class_9779 tickCounter, CallbackInfo ci) {
        try {
            if (MoonweelCrosshairRenderer.renderInGame(ctx)) {
                ci.cancel();
            }
        } catch (Throwable ignored) {}
    }
}
