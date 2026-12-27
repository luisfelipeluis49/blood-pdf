// The program that `node avif/build.mjs --native` makes: it decodes files that hold a picture without a container and prints a hash of
// the planes of each and one of what `rows` makes of them, or 0. With memory watched this finds what a WebAssembly module would do
// without anybody noticing.
#include <stdio.h>
#undef printf

int main(const int n, char **const names) {
    for (int k = 1; k < n; k++) {
        FILE *const f = fopen(names[k], "rb");
        if (!f) return 2;
        fseek(f, 0, SEEK_END);
        const long size = ftell(f);
        rewind(f);
        // Exactly as large as the file, so that reading beyond it is seen.
        uint8_t *const data = malloc(size + !size);
        fread(data, 1, size, f);
        fclose(f);
        uint64_t hash = 0;
        uint32_t seen = 0;
        memset(&pic, 0, sizeof pic);
        if (decode(data, size, 4000000, 0)) {
            hash = 14695981039346656037u;
            seen = 2166136261u;
            const int n = pic.p.layout ? 3 : 1;
            const float unit = 1.f / (1 << (pic.p.bpc - 8));
            uint8_t *const out = malloc(pic.p.w * n);
            for (int y = 0; y < pic.p.h; y++) {
                rows(y, y + 1, out, n, unit, 0, unit / 16, 0, 0, 1, 0, 0, 0, 0, 1);
                for (int x = 0; x < pic.p.w * n; x++) seen = (seen ^ out[x]) * 16777619u;
            }
            free(out);
            for (int p = 0; p < (pic.p.layout ? 3 : 1); p++) {
                const int sx = p && pic.p.layout != 3, sy = p && pic.p.layout == 1;
                for (int y = 0; y < (pic.p.h + sy) >> sy; y++) {
                    const uint16_t *const row = (uint16_t *)pic.data[p] + y * (pic.stride[p > 0] >> 1);
                    for (int x = 0; x < (pic.p.w + sx) >> sx; x++) hash = (hash ^ row[x]) * 1099511628211u;
                }
            }
        }
        printf("%016llx %u\n", (unsigned long long)hash, seen);
        fflush(stdout);
    }
    return 0;
}
