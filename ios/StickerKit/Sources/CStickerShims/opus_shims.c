#include "CStickerShims.h"

#include <opus.h>
#include <stddef.h>

void *sk_opus_encoder_create(int32_t sample_rate,
                             int32_t channels,
                             int32_t bitrate,
                             int32_t complexity,
                             int32_t *lookahead_out,
                             int32_t *error_out) {
    int error = OPUS_OK;
    OpusEncoder *encoder = opus_encoder_create(sample_rate, channels, OPUS_APPLICATION_AUDIO, &error);
    if (error_out != NULL) {
        *error_out = error;
    }
    if (error != OPUS_OK || encoder == NULL) {
        return NULL;
    }
    opus_encoder_ctl(encoder, OPUS_SET_BITRATE(bitrate));
    opus_encoder_ctl(encoder, OPUS_SET_VBR(1));
    opus_encoder_ctl(encoder, OPUS_SET_VBR_CONSTRAINT(0));
    opus_encoder_ctl(encoder, OPUS_SET_COMPLEXITY(complexity));
    opus_encoder_ctl(encoder, OPUS_SET_SIGNAL(OPUS_AUTO));

    opus_int32 lookahead = 0;
    opus_encoder_ctl(encoder, OPUS_GET_LOOKAHEAD(&lookahead));
    if (lookahead_out != NULL) {
        *lookahead_out = lookahead;
    }
    return encoder;
}

int32_t sk_opus_encode_float(void *encoder,
                             const float *pcm,
                             int32_t frame_size,
                             uint8_t *out,
                             int32_t max_bytes) {
    if (encoder == NULL) {
        return OPUS_BAD_ARG;
    }
    return opus_encode_float((OpusEncoder *)encoder, pcm, frame_size, out, max_bytes);
}

void sk_opus_encoder_destroy(void *encoder) {
    if (encoder != NULL) {
        opus_encoder_destroy((OpusEncoder *)encoder);
    }
}

void *sk_opus_decoder_create(int32_t sample_rate, int32_t channels, int32_t *error_out) {
    int error = OPUS_OK;
    OpusDecoder *decoder = opus_decoder_create(sample_rate, channels, &error);
    if (error_out != NULL) {
        *error_out = error;
    }
    if (error != OPUS_OK) {
        return NULL;
    }
    return decoder;
}

int32_t sk_opus_decode_float(void *decoder,
                             const uint8_t *data,
                             int32_t length,
                             float *pcm,
                             int32_t max_frame_size) {
    if (decoder == NULL) {
        return OPUS_BAD_ARG;
    }
    return opus_decode_float((OpusDecoder *)decoder, data, length, pcm, max_frame_size, 0);
}

void sk_opus_decoder_destroy(void *decoder) {
    if (decoder != NULL) {
        opus_decoder_destroy((OpusDecoder *)decoder);
    }
}

int32_t sk_opus_packet_samples(const uint8_t *data, int32_t length, int32_t sample_rate) {
    if (data == NULL || length <= 0) {
        return OPUS_BAD_ARG;
    }
    return opus_packet_get_nb_samples(data, length, sample_rate);
}
