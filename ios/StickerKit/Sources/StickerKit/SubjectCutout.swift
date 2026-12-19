import CoreGraphics
import CoreImage
import Foundation
import Vision

/// Cuts the main subject out of a picture with Vision (the same model as "lift subject" in Photos)
/// and draws the white sticker border around it.
public final class SubjectCutout {
    private let context: CIContext

    public init(context: CIContext = CIContext(options: [.cacheIntermediates: false])) {
        self.context = context
    }

    /// The picture with everything but the subjects transparent, or nil if Vision finds no subject.
    public func cutout(_ image: CGImage) throws -> CGImage? {
        let request = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        try handler.perform([request])
        guard let observation = request.results?.first, !observation.allInstances.isEmpty else {
            return nil
        }
        let buffer = try observation.generateMaskedImage(
            ofInstances: observation.allInstances,
            from: handler,
            croppedToInstancesExtent: false
        )
        let masked = CIImage(cvPixelBuffer: buffer)
        return context.createCGImage(masked, from: masked.extent)
    }

    /// Adds a white border of `width` pixels that follows the outline of the transparent picture.
    public func outlined(_ image: CGImage, width: CGFloat) -> CGImage? {
        let input = CIImage(cgImage: image)
        let extent = input.extent
        let white = CIImage(color: CIColor(red: 1, green: 1, blue: 1, alpha: 1)).cropped(to: extent)
        let silhouette = white.applyingFilter("CIBlendWithAlphaMask", parameters: [
            kCIInputBackgroundImageKey: CIImage.empty(),
            kCIInputMaskImageKey: input,
        ])
        let dilated = silhouette
            .applyingFilter("CIMorphologyMaximum", parameters: [kCIInputRadiusKey: width])
            .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 1.2])
            .cropped(to: extent)
        let composed = input.composited(over: dilated).cropped(to: extent)
        return context.createCGImage(composed, from: extent)
    }
}
