package net.moonweel.bridge.mixin;

import net.minecraft.class_2561;
import net.minecraft.class_355;
import net.minecraft.class_640;
import net.moonweel.bridge.MoonweelSocialBridge;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(value = class_355.class, remap = false)
public final class PlayerListHudMixin {
    @Inject(
        method = "method_1918(Lnet/minecraft/class_640;)Lnet/minecraft/class_2561;",
        at = @At("RETURN"),
        cancellable = true,
        remap = false
    )
    private void moonweel$prependTabBadge(class_640 entry, CallbackInfoReturnable<class_2561> cir) {
        try {
            class_2561 original = cir.getReturnValue();
            class_2561 decorated = MoonweelSocialBridge.decorateTabName(entry, original);
            if (decorated != null && decorated != original) {
                cir.setReturnValue(decorated);
            }
        } catch (Throwable ignored) {}
    }
}
