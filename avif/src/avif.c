// What js/avif.js calls: a picture of an AVIF file to rows of pixels with 8 bits.
#ifdef NATIVE
#include <stdlib.h>
#include <string.h>
#else
#include "shim.h"
#endif
#include "dav1d/dav1d.h"

#ifndef NATIVE
// Nothing is given back: an instance decodes a single picture.
extern unsigned char __heap_base;
static uintptr_t top = (uintptr_t)&__heap_base;

void *malloc(const size_t n) {
    const uintptr_t at = ((top + 7) & ~(uintptr_t)7) + 8, have = __builtin_wasm_memory_size(0) << 16;
    if (n > 0x20000000) return 0;
    if (at + n > have && __builtin_wasm_memory_grow(0, (at + n - have + 65535) >> 16) == (size_t)-1) return 0;
    ((size_t *)at)[-1] = n;
    top = at + n;
    return (void *)at;
}

void free(void *const p) {}

void *realloc(void *const p, const size_t n) {
    void *const to = malloc(n);
    if (to && p) memcpy(to, p, ((size_t *)p)[-1] < n ? ((size_t *)p)[-1] : n);
    return to;
}

#undef memcmp
int memcmp(const void *const a, const void *const b, const size_t n) {
    for (size_t i = 0; i < n; i++) if (((uint8_t *)a)[i] != ((uint8_t *)b)[i]) return ((uint8_t *)a)[i] - ((uint8_t *)b)[i];
    return 0;
}

void *room(const size_t n) { return malloc(n); }
#endif

unsigned dav1d_cpu_flags, dav1d_cpu_flags_mask;
void dav1d_init_cpu(void) {}
int dav1d_num_logical_processors(Dav1dContext *const c) { return 1; }

static void keep(const uint8_t *const data, void *const cookie) {}

/// How many pictures dav1d has begun; build.mjs gives it a limit.
int begun;
static Dav1dPicture pic;
static int info[8];

/// Resets the bump allocator and decoder state so one instance can decode many tiles and images.
void reset(void) {
#ifndef NATIVE
    top = (uintptr_t)&__heap_base;
#endif
    memset(&pic, 0, sizeof(pic));
    memset(info, 0, sizeof(info));
    begun = 0;
}

/// Decodes the `n` bytes of a picture with at most `limit` pixels. Gives width, height, bits, layout (0 without colour, 1 for 4:2:0,
/// 2 for 4:2:2, 3 for 4:4:4), the matrix, whether it has the full range, the primaries, and the transfer characteristics; 0 when it can't.
int *decode(const uint8_t *const data, const size_t n, const unsigned limit, const int point) {
    Dav1dSettings s;
    Dav1dContext *c;
    Dav1dData in = { 0 };
    begun = 0;
    dav1d_default_settings(&s);
    s.n_threads = 1;
    s.max_frame_delay = 1;
    s.all_layers = 0;
    s.operating_point = point;
    s.frame_size_limit = limit;
    if (dav1d_open(&c, &s) || dav1d_data_wrap(&in, data, n, keep, 0)) return 0;
    int end = DAV1D_ERR(EAGAIN);
    while (in.sz && end == DAV1D_ERR(EAGAIN)) {
        const int sent = dav1d_send_data(c, &in);
        if (sent && sent != DAV1D_ERR(EAGAIN)) return 0;
        end = dav1d_get_picture(c, &pic);
    }
    // With several layers, the last one comes when there is nothing more.
    if (end == DAV1D_ERR(EAGAIN)) end = dav1d_get_picture(c, &pic);
    if (end) return 0;
    info[0] = pic.p.w;
    info[1] = pic.p.h;
    info[2] = pic.p.bpc;
    info[3] = pic.p.layout;
    info[4] = pic.seq_hdr->mtrx;
    info[5] = pic.seq_hdr->color_range;
    info[6] = pic.seq_hdr->pri;
    info[7] = pic.seq_hdr->trc;
    return info;
}

static uint8_t byte(const float v) { return v <= 0 ? 0 : v >= 255 ? 255 : (int)(v + 0.5f); }

/// Writes the rows `from` to `to` of the picture: only the brightness with 1 channel, or red, green and blue with 3. `mul` and `add`
/// turn the three planes into numbers from 0 to 255, the colours around 0. Then red is l * y + ru * u + rv * v, green the same with a
/// whole y, and blue as red.
void rows(const int from, const int to, uint8_t *out, const int channels, const float mul, const float add, const float cmul, const float cadd,
                 const float l, const float ru, const float rv, const float gu, const float gv, const float bu, const float bv) {
    const int w = pic.p.w, sx = pic.p.layout == 1 || pic.p.layout == 2, sy = pic.p.layout == 1;
    const int cw = (pic.p.w + sx) >> sx, ch = (pic.p.h + sy) >> sy, step = pic.stride[1] >> 1;
    for (int y = from; y < to; y++) {
        const uint16_t *const luma = (uint16_t *)pic.data[0] + y * (pic.stride[0] >> 1);
        // The colour of a pixel is 3 parts of the nearest sample and 1 of the next one, in each direction with half as many.
        const int near = y >> sy, next = !sy ? near : (y & 1) ? (near + 1 < ch ? near + 1 : near) : (near ? near - 1 : 0);
        for (int x = 0; x < w; x++) {
            const float v = luma[x] * mul + add;
            if (channels == 1) {
                *out++ = byte(v);
                continue;
            }
            const int a = x >> sx;
            const int b = !sx || !x || x == w - 1 ? a : (x & 1) ? (a + 1 < cw ? a + 1 : a) : (a ? a - 1 : 0);
            float uv[2];
            for (int k = 0; k < 2; k++) {
                const uint16_t *const p = (uint16_t *)pic.data[1 + k];
                uv[k] = (9 * p[near * step + a] + 3 * p[near * step + b] + 3 * p[next * step + a] + p[next * step + b]) * cmul + cadd;
            }
            *out++ = byte(l * v + ru * uv[0] + rv * uv[1]);
            *out++ = byte(v + gu * uv[0] + gv * uv[1]);
            *out++ = byte(l * v + bu * uv[0] + bv * uv[1]);
        }
    }
}

#ifdef NATIVE
#include "native.h"
#endif
