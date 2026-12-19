import Foundation

public struct AudioProcessingOptions: Codable, Hashable, Sendable {
    /// Extra gain chosen by the user, in dB, applied after normalisation.
    public var gainDB: Double
    /// Brings the clip to `targetLUFS` (ITU-R BS.1770 integrated loudness), as WhatsApp recommends.
    public var normalize: Bool
    public var targetLUFS: Double
    /// Sample-peak ceiling of the limiter, in dBFS.
    public var ceilingDB: Double
    public var fadeInMs: Double
    public var fadeOutMs: Double

    public init(
        gainDB: Double = 0,
        normalize: Bool = true,
        targetLUFS: Double = -16,
        ceilingDB: Double = -1,
        fadeInMs: Double = 6,
        fadeOutMs: Double = 30
    ) {
        self.gainDB = gainDB
        self.normalize = normalize
        self.targetLUFS = targetLUFS
        self.ceilingDB = ceilingDB
        self.fadeInMs = fadeInMs
        self.fadeOutMs = fadeOutMs
    }
}

public enum AudioProcessor {
    /// Normalises, limits and fades a clip so it sits at the same level as other stickers
    /// and starts and ends without clicks.
    public static func process(_ audio: PCMAudio, options: AudioProcessingOptions) -> PCMAudio {
        var samples = audio.samples
        guard !samples.isEmpty else { return audio }
        let rate = PCMAudio.sampleRate

        var gainDB = options.gainDB
        if options.normalize, let loudness = integratedLoudness(samples, sampleRate: rate) {
            // Never boost more than 24 dB: beyond that we would only be amplifying noise.
            gainDB += min(24, max(-30, options.targetLUFS - loudness))
        }
        if abs(gainDB) > 0.01 {
            let gain = Float(pow(10, gainDB / 20))
            for index in samples.indices { samples[index] *= gain }
        }

        limit(&samples, ceiling: Float(pow(10, options.ceilingDB / 20)), sampleRate: rate)
        applyFades(&samples, fadeInMs: options.fadeInMs, fadeOutMs: options.fadeOutMs, sampleRate: rate)
        return PCMAudio(samples: samples)
    }

    // MARK: - Loudness (ITU-R BS.1770-4)

    /// Integrated loudness in LUFS, or nil for silence. Expects 48 kHz audio.
    public static func integratedLoudness(_ samples: [Float], sampleRate: Double) -> Double? {
        guard !samples.isEmpty else { return nil }
        // K-weighting filter coefficients for 48 kHz.
        let stage1 = Biquad(b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285,
                            a1: -1.69065929318241, a2: 0.73248077421585)
        let stage2 = Biquad(b0: 1.0, b1: -2.0, b2: 1.0,
                            a1: -1.99004745483398, a2: 0.99007225036621)
        let weighted = stage2.apply(stage1.apply(samples))

        // Prefix sums of the squared signal for fast block energies.
        var prefix = [Double](repeating: 0, count: weighted.count + 1)
        for index in 0..<weighted.count {
            prefix[index + 1] = prefix[index] + weighted[index] * weighted[index]
        }

        let block = Int(0.4 * sampleRate)
        let step = Int(0.1 * sampleRate)
        var energies: [Double] = []
        if weighted.count < block {
            energies.append(prefix[weighted.count] / Double(weighted.count))
        } else {
            var start = 0
            while start + block <= weighted.count {
                energies.append((prefix[start + block] - prefix[start]) / Double(block))
                start += step
            }
        }

        func loudness(_ energy: Double) -> Double { -0.691 + 10 * log10(energy) }

        let absoluteGated = energies.filter { $0 > 0 && loudness($0) > -70 }
        guard !absoluteGated.isEmpty else { return nil }
        let relativeThreshold = loudness(absoluteGated.reduce(0, +) / Double(absoluteGated.count)) - 10
        let gated = absoluteGated.filter { loudness($0) > relativeThreshold }
        guard !gated.isEmpty else { return nil }
        return loudness(gated.reduce(0, +) / Double(gated.count))
    }

    struct Biquad {
        let b0, b1, b2, a1, a2: Double

        func apply(_ input: [Float]) -> [Double] {
            apply(input.map { Double($0) })
        }

        func apply(_ input: [Double]) -> [Double] {
            var output = [Double](repeating: 0, count: input.count)
            var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0
            for index in 0..<input.count {
                let x0 = input[index]
                let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
                output[index] = y0
                x2 = x1; x1 = x0
                y2 = y1; y1 = y0
            }
            return output
        }
    }

    // MARK: - Limiter

    /// Look-ahead peak limiter: the gain reaches its target before the peak arrives,
    /// then recovers slowly, so loud clips are tamed without audible distortion.
    static func limit(_ samples: inout [Float], ceiling: Float, sampleRate: Double) {
        let count = samples.count
        guard count > 0, ceiling > 0 else { return }

        var desired = [Float](repeating: 1, count: count)
        var needsLimiting = false
        for index in 0..<count {
            let magnitude = abs(samples[index])
            if magnitude > ceiling {
                desired[index] = ceiling / magnitude
                needsLimiting = true
            }
        }
        guard needsLimiting else { return }

        let lookahead = max(1, Int(0.005 * sampleRate))

        // minimum[i] = min(desired[i ... i + lookahead]), with a monotonic deque.
        var minimum = [Float](repeating: 1, count: count)
        var deque = [Int]()
        deque.reserveCapacity(count)
        var head = 0
        var index = count - 1
        while index >= 0 {
            while deque.count > head, desired[deque[deque.count - 1]] >= desired[index] {
                deque.removeLast()
            }
            deque.append(index)
            while deque[head] > index + lookahead { head += 1 }
            minimum[index] = desired[deque[head]]
            index -= 1
        }

        // Moving average over the look-ahead window: smooth attack that still reaches the
        // target gain at every peak.
        var smoothed = [Float](repeating: 1, count: count)
        var windowSum: Float = 0
        for index in 0..<count {
            windowSum += minimum[index]
            if index >= lookahead { windowSum -= minimum[index - lookahead] }
            let size = Float(min(index + 1, lookahead))
            smoothed[index] = windowSum / size
        }

        // Slow release.
        let release = Float(1 - exp(-1 / (0.08 * sampleRate)))
        var gain: Float = 1
        for index in 0..<count {
            let recovering = gain + (1 - gain) * release
            gain = min(smoothed[index], recovering)
            var value = samples[index] * gain
            if value > ceiling { value = ceiling } else if value < -ceiling { value = -ceiling }
            samples[index] = value
        }
    }

    // MARK: - Fades

    static func applyFades(_ samples: inout [Float], fadeInMs: Double, fadeOutMs: Double, sampleRate: Double) {
        let count = samples.count
        let fadeIn = min(count / 2, Int(fadeInMs / 1000 * sampleRate))
        let fadeOut = min(count / 2, Int(fadeOutMs / 1000 * sampleRate))
        if fadeIn > 0 {
            for index in 0..<fadeIn {
                let progress = Double(index) / Double(fadeIn)
                samples[index] *= Float(0.5 - 0.5 * cos(.pi * progress))
            }
        }
        if fadeOut > 0 {
            for offset in 0..<fadeOut {
                let progress = Double(offset) / Double(fadeOut)
                samples[count - 1 - offset] *= Float(0.5 - 0.5 * cos(.pi * progress))
            }
        }
    }

    // MARK: - Envelope

    /// RMS level (0...1, normalised to the loudest frame) around each of `times`, used to
    /// make visuals move with the sound.
    public static func envelope(_ audio: PCMAudio, at times: [Double], window: Double = 0.06) -> [Float] {
        guard !audio.samples.isEmpty, !times.isEmpty else { return times.map { _ in 0 } }
        let rate = PCMAudio.sampleRate
        let half = max(1, Int(window * rate / 2))
        var levels: [Float] = times.map { time in
            let center = Int(time * rate)
            let lower = max(0, center - half)
            let upper = min(audio.samples.count, center + half)
            guard upper > lower else { return 0 }
            var sum: Float = 0
            for index in lower..<upper { sum += audio.samples[index] * audio.samples[index] }
            return (sum / Float(upper - lower)).squareRoot()
        }
        let maxLevel = levels.max() ?? 0
        if maxLevel > 0.0001 {
            levels = levels.map { min(1, $0 / maxLevel) }
        }
        return levels
    }
}
