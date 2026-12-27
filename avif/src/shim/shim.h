// What dav1d takes from the C library, for a module that has none. Every header here leads to this one.
#pragma once
#include <stddef.h>
#include <stdint.h>
void *malloc(size_t);
void free(void *);
void *realloc(void *, size_t);
#define abort __builtin_trap
#define abs __builtin_abs
#define labs __builtin_labs
#define llabs __builtin_llabs
#define memcpy __builtin_memcpy
#define memset __builtin_memset
#define memmove __builtin_memmove
#define memcmp __builtin_memcmp
#define strlen __builtin_strlen
#define printf(...) ((void)0)
#define fprintf(...) ((void)0)
#undef static_assert
#define static_assert _Static_assert
// Without it dav1d takes errors for positive numbers.
#define EPERM 1
#define ENOMEM 12
#define EINVAL 22
#define EAGAIN 11
#define ENOENT 2
#define ERANGE 34
#define EIO 5
#define ENOPROTOOPT 92
