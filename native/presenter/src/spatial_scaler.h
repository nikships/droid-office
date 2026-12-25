#pragma once

#import <MetalFX/MetalFX.h>

// All encodes use the presenter's one serial command queue. Both private textures
// can be reused as soon as the previous frame's composite is enqueued.
class SpatialScaler {
  id<MTLFXSpatialScaler> scaler;
  id<MTLTexture> input, output;

 public:
  void reset() {
    scaler = nil;
    input = nil;
    output = nil;
  }

  id<MTLTexture> encode(id<MTLCommandBuffer> cb, id<MTLTexture> page, NSUInteger height, unsigned maximum, unsigned percent) {
    NSUInteger w = (page.width * percent + 50) / 100, h = (height * percent + 50) / 100;
    NSUInteger capacityW = (page.width * maximum + 50) / 100, capacityH = (height * maximum + 50) / 100;
    if (!w || !h || percent > maximum || maximum > 100 || height + capacityH > page.height) return nil;
    if (!scaler || input.width != capacityW || input.height != capacityH || output.width != page.width || output.height != height || input.pixelFormat != page.pixelFormat) {
      reset();
      MTLFXSpatialScalerDescriptor *desc = [MTLFXSpatialScalerDescriptor new];
      desc.inputWidth = capacityW;
      desc.inputHeight = capacityH;
      desc.outputWidth = page.width;
      desc.outputHeight = height;
      desc.colorTextureFormat = desc.outputTextureFormat = page.pixelFormat;
      desc.colorProcessingMode = page.pixelFormat == MTLPixelFormatRGBA16Float ? MTLFXSpatialScalerColorProcessingModeHDR : MTLFXSpatialScalerColorProcessingModePerceptual;
      scaler = [desc newSpatialScalerWithDevice:page.device];
      if (!scaler) return nil;
      auto texture = [&](NSUInteger width, NSUInteger rows, MTLTextureUsage usage) {
        MTLTextureDescriptor *td = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:page.pixelFormat width:width height:rows mipmapped:NO];
        td.storageMode = MTLStorageModePrivate;
        td.usage = usage;
        return [page.device newTextureWithDescriptor:td];
      };
      input = texture(capacityW, capacityH, scaler.colorTextureUsage);
      output = texture(page.width, height, scaler.outputTextureUsage | MTLTextureUsageShaderRead);
      if (!input || !output) return nil;
      scaler.colorTexture = input;
      scaler.outputTexture = output;
    } else if (percent == 100) return page;  // The first encode warms MetalFX before a frame needs it.
    scaler.inputContentWidth = w;
    scaler.inputContentHeight = h;
    // The canvas origin is bottom left. The upper rows contain premultiplied UI.
    id<MTLBlitCommandEncoder> blit = [cb blitCommandEncoder];
    [blit copyFromTexture:page sourceSlice:0 sourceLevel:0 sourceOrigin:MTLOriginMake(0, page.height - h, 0) sourceSize:MTLSizeMake(w, h, 1)
                toTexture:input destinationSlice:0 destinationLevel:0 destinationOrigin:MTLOriginMake(0, 0, 0)];
    [blit endEncoding];
    [scaler encodeToCommandBuffer:cb];
    return output;
  }
};
