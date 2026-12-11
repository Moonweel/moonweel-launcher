package net.moonweel.bridge.mixin;

import net.minecraft.class_4184; // Camera
import net.minecraft.class_757;  // GameRenderer
import net.moonweel.bridge.MoonweelPvpRuntime;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(value = class_757.class, remap = false)
public class GameRendererMixin {
    @Inject(
        method = "method_3196(Lnet/minecraft/class_4184;FZ)F",
        at = @At("RETURN"),
        cancellable = true,
        remap = false
    )
    private void moonweel$applyOpticZoomFov(class_4184 camera, float tickDelta, boolean changingFov, CallbackInfoReturnable<Float> cir) {
        if (!changingFov) return;
        float base = cir.getReturnValueF();
        float zoomed = MoonweelPvpRuntime.applyZoomFov(base);
        if (zoomed != base) {
            cir.setReturnValue(zoomed);
        }
    }
}
