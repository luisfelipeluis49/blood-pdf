// The quantiser matrices, in place of dav1d's src/qm.c. That one has 100 KB of them, but all of them are parts of the ones for
// 32 x 32, which are symmetric, and for 16 x 32. build.mjs packs these two kinds into 7 KB and checks that nothing changes.
#include "src/qm.h"
#include "packed.h"

const uint8_t *dav1d_qm_tbl[16][2][N_RECT_TX_SIZES];
static uint8_t tables[30][3856];
// Width and height as powers of 2 from 4 on, and the first value that each takes from the large one.
static const struct { uint8_t tx, w, h, x, y; } shapes[] = {
    { TX_4X4, 0, 0, 3, 3 }, { TX_8X8, 1, 1, 1, 1 }, { TX_16X16, 2, 2, 0, 0 },
    { RTX_8X4, 0, 1, 1, 1 }, { RTX_16X4, 0, 2, 1, 0 }, { RTX_16X8, 1, 2, 0, 0 }, { RTX_32X8, 1, 3, 0, 0 }, { RTX_32X16, 2, 3, 0, 0 },
    { RTX_4X8, 1, 0, 1, 1 }, { RTX_4X16, 2, 0, 1, 0 }, { RTX_8X16, 2, 1, 0, 0 }, { RTX_8X32, 3, 1, 0, 0 }, { RTX_16X32, 3, 2, 0, 0 },
};
static const uint8_t *from;
static uint32_t at;

static int bit(void) {
    const int b = from[at >> 3] >> (at & 7) & 1;
    at++;
    return b;
}

// Each value is the plane through its neighbours and a difference: 0, or 1 with a sign and as many 1 as it is large, less one.
static void unpack(uint8_t *const t, const int w, const int h) {
    for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
            if (w == h && x > y) continue;
            int v = !x && !y ? 32 : !y ? t[x - 1] : !x ? t[(y - 1) * w] : t[y * w + x - 1] + t[(y - 1) * w + x] - t[(y - 1) * w + x - 1];
            if (bit()) {
                const int sign = bit() ? -1 : 1;
                do v += sign; while (bit());
            }
            t[y * w + x] = v;
            if (w == h) t[x * w + y] = v;
        }
}

COLD void dav1d_init_qm_tables(void) {
    from = packed;
    at = 0;
    for (int k = 0; k < 30; k++) unpack(tables[k], 32, 32);
    for (int k = 0; k < 30; k++) unpack(tables[k] + 1024, 16, 32);
    for (int k = 0; k < 30; k++) {
        const uint8_t **const to = dav1d_qm_tbl[k >> 1][k & 1];
        uint8_t *out = tables[k] + 1536;
        // Coefficients are stored transposed, so the sizes are the other way round.
        for (int n = 0; n < sizeof(shapes) / sizeof(*shapes); n++) {
            const int w = 4 << shapes[n].w, h = 4 << shapes[n].h, wide = w > h, square = w == h;
            const uint8_t *const base = square ? tables[k] : tables[k] + 1024;
            const int a = wide ? h : w, b = wide ? w : h, fx = (square ? 32 : 16) / a, fy = 32 / b, row = square ? 32 : 16;
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++) {
                    const int p = wide ? y : x, q = wide ? x : y;
                    out[y * w + x] = base[(q * fy + shapes[n].y) * row + p * fx + shapes[n].x];
                }
            to[shapes[n].tx] = out;
            out += w * h;
        }
        to[TX_32X32] = to[TX_64X64] = to[RTX_64X32] = to[RTX_32X64] = tables[k];
        to[RTX_64X16] = to[RTX_32X16];
        to[RTX_16X64] = to[RTX_16X32];
    }
}
