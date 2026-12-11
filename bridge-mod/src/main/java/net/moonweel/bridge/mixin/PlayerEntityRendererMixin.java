package net.moonweel.bridge.mixin;

import net.minecraft.class_10055; // PlayerEntityRenderState
import net.minecraft.class_1007;  // PlayerEntityRenderer
import net.minecraft.class_11890; // Avatar / PlayerLikeEntity
import net.moonweel.bridge.MoonweelSocialBridge;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Enables local player overhead nametag (+ server belowname objective) in F5 third-person view
 * and prepends the Moonweel sapphire "M" icon onto verified Moonweel Launcher players' overhead tags.
 */
@Mixin(value = class_1007.class, remap = false)
public abstract class PlayerEntityRendererMixin {
    @Inject(
        method = "method_74935(Lnet/minecraft/class_11890;D)Z",
        at = @At("RETURN"),
        cancellable = true,
        remap = false
    )
    private void moonweel$showOwnNametagInF5(class_11890 entity, double squaredDistance, CallbackInfoReturnable<Boolean> cir) {
        if (Boolean.TRUE.equals(cir.getReturnValue())) return;
        try {
            if (MoonweelSocialBridge.shouldShowSelfNametag(entity)) {
                cir.setReturnValue(true);
            }
        } catch (Throwable ignored) {}
    }

    @Inject(
        method = "method_62604(Lnet/minecraft/class_11890;Lnet/minecraft/class_10055;F)V",
        at = @At("TAIL"),
        remap = false
    )
    private void moonweel$decorateOverheadName(class_11890 entity, class_10055 state, float tickProgress, CallbackInfo ci) {
        if (state == null || state.field_53337 == null) return;
        try {
            state.field_53337 = MoonweelSocialBridge.decorateOverheadName(entity, state.field_53337);
        } catch (Throwable ignored) {}
    }
}
