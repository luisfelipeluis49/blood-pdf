// There is one thread, so there is nothing to wait for.
#include "shim.h"
typedef int pthread_t, pthread_mutex_t, pthread_cond_t, pthread_attr_t, pthread_once_t;
#define PTHREAD_MUTEX_INITIALIZER 0
#define PTHREAD_ONCE_INIT 0
#define pthread_once(o, f) (*(o) ? 0 : (*(o) = 1, f(), 0))
#define pthread_mutex_init(a, b) (*(a) = 0)
#define pthread_mutex_destroy(a) ((void)(a))
#define pthread_mutex_lock(a) ((void)(a))
#define pthread_mutex_unlock(a) ((void)(a))
#define pthread_cond_init(a, b) (*(a) = 0)
#define pthread_cond_destroy(a) ((void)(a))
#define pthread_cond_wait(a, b) ((void)(a))
#define pthread_cond_signal(a) ((void)(a))
#define pthread_cond_broadcast(a) ((void)(a))
#define pthread_attr_init(a) (*(a) = 0)
#define pthread_attr_destroy(a) ((void)(a))
#define pthread_attr_setstacksize(a, b) ((void)(a))
#define pthread_create(a, b, c, d) 1
#define pthread_join(a, b) ((void)(a))
