package net.moonweel.bridge.mixin;

import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Eliminates the classic 1-pixel OpenGL GL_LINEAR bilinear bleed seam between adjacent
 * cubemap atlas tiles in Skyboxify (e.g. EAST u=1.0 wrapping into the black BOTTOM tile at u=0.0).
 * Insets each 3x2 tile UV by 2 texels (at 3072x2048; 1 texel at 1536x1024), matching our v13 overscan.
 */
@Mixin(targets = "btw.lowercase.skyboxify.skybox.impl.components.UV", remap = false)
public class SkyboxifyUvMixin {
    private static final float INSET_U = 0.00065f;
    private static final float INSET_V = 0.00098f;

    @Inject(method = "minU()F", at = @At("RETURN"), cancellable = true, remap = false)
    private void moonweel$insetMinU(CallbackInfoReturnable<Float> cir) {
        cir.setReturnValue(cir.getReturnValueF() + INSET_U);
    }

    @Inject(method = "minV()F", at = @At("RETURN"), cancellable = true, remap = false)
    private void moonweel$insetMinV(CallbackInfoReturnable<Float> cir) {
        cir.setReturnValue(cir.getReturnValueF() + INSET_V);
    }

    @Inject(method = "maxU()F", at = @At("RETURN"), cancellable = true, remap = false)
    private void moonweel$insetMaxU(CallbackInfoReturnable<Float> cir) {
        cir.setReturnValue(cir.getReturnValueF() - INSET_U);
    }

    @Inject(method = "maxV()F", at = @At("RETURN"), cancellable = true, remap = false)
    private void moonweel$insetMaxV(CallbackInfoReturnable<Float> cir) {
        cir.setReturnValue(cir.getReturnValueF() - INSET_V);
    }
}
