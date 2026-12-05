#ifndef JS99ER_HOST_H
#define JS99ER_HOST_H

#include <stdint.h>

/* Force-included (-include) into every TU of the library and of the glue, which is the
   documented way to override a host op - see the library's impl/platform.h. */
uint32_t js99erTimeUs(void);

#define PICO9918_HOST_TIME_US() js99erTimeUs()

#endif
