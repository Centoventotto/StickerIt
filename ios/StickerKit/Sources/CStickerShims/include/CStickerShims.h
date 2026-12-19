#ifndef CSTICKERSHIMS_H
#define CSTICKERSHIMS_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/// Creates a libopus encoder (application AUDIO, VBR) configured with the given bitrate and
/// complexity. Writes the encoder lookahead (the Ogg Opus pre-skip, in samples) to lookahead_out.
/// Returns NULL on failure and writes the libopus error code to error_out.
void *sk_opus_encoder_create(int32_t sample_rate,
                             int32_t channels,
                             int32_t bitrate,
                             int32_t complexity,
                             int32_t *lookahead_out,
                             int32_t *error_out);

/// Encodes one frame of interleaved float PCM. Returns the packet length or a negative error.
int32_t sk_opus_encode_float(void *encoder,
                             const float *pcm,
                             int32_t frame_size,
                             uint8_t *out,
                             int32_t max_bytes);

void sk_opus_encoder_destroy(void *encoder);

/// Creates a libopus decoder. Returns NULL on failure.
void *sk_opus_decoder_create(int32_t sample_rate, int32_t channels, int32_t *error_out);

/// Decodes one packet into float PCM. Returns the number of decoded samples per channel or a
/// negative error.
int32_t sk_opus_decode_float(void *decoder,
                             const uint8_t *data,
                             int32_t length,
                             float *pcm,
                             int32_t max_frame_size);

void sk_opus_decoder_destroy(void *decoder);

/// Number of samples per channel that a packet decodes to at the given rate, or a negative error.
int32_t sk_opus_packet_samples(const uint8_t *data, int32_t length, int32_t sample_rate);

#ifdef __cplusplus
}
#endif

#endif
