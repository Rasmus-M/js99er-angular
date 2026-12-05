/* JS99'er's side of pico9918-core: the exports PICO9918Core (src/app/emulator/devices/pico9918-core.ts)
   calls, and the env imports through which the library reaches it. Built with the library into
   src/assets/wasm/pico9918.wasm by tools/build-pico9918.cjs. */

#include "pico9918.h"
#include "pico9918_frame.h"
#include "pico9918_config.h"
#include "pico9918_debug.h"
#include "gpu/gpu.h"
#include "overlay/diag.h"

#include <string.h>

#define OUT_W        640u
#define OUT_H        480u
#define US_PER_FRAME 16667u

__attribute__((import_module("env"), import_name("hostTimeUs"))) extern uint32_t js99erHostNowUs(void);

static uint32_t lineTimeBase  = 0;
static uint32_t lineHostStart = 0;
static uint32_t lastTimeUs    = 0;
static bool perfTiming        = false;

uint32_t js99erTimeUs(void)
{
  uint32_t t = lineTimeBase;
  if (perfTiming) t += js99erHostNowUs() - lineHostStart;
  if ((int32_t)(t - lastTimeUs) < 0) t = lastTimeUs;
  lastTimeUs = t;
  return t;
}

PICO9918_FRAME_ASSERT_GEOMETRY(OUT_W);
static PICO9918_FRAME_LINE_BUFFER(lineBuf, OUT_W);

static uint32_t frameRGBA[OUT_W * OUT_H];

static pico9918_frame_display_t display = {(int)OUT_H, false, 2, 240};

static uint32_t chipSel     = PICO9918_CHIP_PICO9918;
static uint32_t chipIps     = PICO9918_GPU_IPS_CLASSIC;
static uint8_t vdpBase      = PICO9918_BASE_TMS9918;
static uint32_t gpuArmSlice = 0;

#define EOS_NEVER 0xFFFFFFFFu
static uint32_t eosScanline = EOS_NEVER;
static bool eosFired        = false;
static bool frameEnded      = true;
static uint32_t frameIndex  = 0;

__attribute__((import_module("env"), import_name("flashRequest"))) extern void
js99erFlashRequest(uint32_t reg63);

__attribute__((import_module("env"), import_name("configSave"))) extern void
js99erConfigSave(uint32_t key);

__attribute__((import_module("env"), import_name("configReload"))) extern void
js99erConfigReload(void);

static void onFlash(pico9918_t* t, void* userdata)
{
  (void)t;
  (void)userdata;
  js99erFlashRequest(pico9918_reg_value(PICO9918_REG_FLASH_CONTROL));
}

/* LOAD-BEARING: the config-action callbacks are dispatched from a GPU slice, and at rate
   zero the only slices are ours - which the console runs solely while a program is armed.
   An idle step_n is the pass that delivers them otherwise, and there is no predicate for
   a pending config action the way pico9918_gpu_flash_pending() is one for flash. */
static void serviceConfigActions(void)
{
  if (!pico9918_debug_gpu_armed()) pico9918_gpu_step_n(1);
}

static void onConfigSave(pico9918_t* t, uint8_t* config, uint8_t key, void* userdata)
{
  (void)t;
  (void)config;
  (void)userdata;
  js99erConfigSave(key);
}

static void onConfigReload(pico9918_t* t, void* userdata)
{
  (void)t;
  (void)userdata;
  js99erConfigReload();
}

/* The console's log tells what a program does to the device, as JS99'er's own F18A does.
   A register is reported when its value changes, from the CPU's writes and the GPU's
   alike, saying which; the GPU starting is reported from the CPU's writes, being what
   the program asked for. Resets and restores resynchronise without reporting. */
__attribute__((import_module("env"), import_name("registerChanged"))) extern void
js99erRegisterChanged(uint32_t reg, uint32_t oldValue, uint32_t value, uint32_t cpuWrite);

__attribute__((import_module("env"), import_name("unlockChanged"))) extern void
js99erUnlockChanged(uint32_t unlocked);

__attribute__((import_module("env"), import_name("gpuTriggered"))) extern void
js99erGpuTriggered(uint32_t pc);

#define LOGGED_REGS 64u

static uint32_t regsAddr = 0;
static uint8_t loggedRegs[LOGGED_REGS];
static bool loggedUnlocked = false;
static bool loggedGpuArmed = false;

/* where the debug map keeps the register file, so it reads as one span */
static void findRegisters(void)
{
  uint32_t addr = 0, end, flags;
  while ((flags = pico9918_debug_region(addr, &end)) != 0)
  {
    if (flags & PICO9918_DEBUG_REGISTERS)
    {
      regsAddr = addr;
      return;
    }
    addr = end;
  }
}

static void logChanges(bool report, bool cpuWrite)
{
  uint8_t regs[LOGGED_REGS];
  pico9918_debug_read(regsAddr, regs, LOGGED_REGS);
  if (report)
  {
    for (uint32_t reg = 0; reg < LOGGED_REGS; ++reg)
    {
      if (regs[reg] != loggedRegs[reg]) js99erRegisterChanged(reg, loggedRegs[reg], regs[reg], cpuWrite ? 1u : 0u);
    }
  }
  memcpy(loggedRegs, regs, LOGGED_REGS);

  const bool unlocked = pico9918_unlocked();
  if (report && unlocked != loggedUnlocked) js99erUnlockChanged(unlocked ? 1u : 0u);
  loggedUnlocked = unlocked;

  const bool armed = pico9918_debug_gpu_armed();
  if (cpuWrite && armed && !loggedGpuArmed) js99erGpuTriggered(pico9918_gpu_pc());
  loggedGpuArmed = armed;
}

static char* putUint(char* p, uint32_t v)
{
  char tmp[10];
  int n = 0;
  do
  {
    tmp[n++] = (char)('0' + v % 10u);
    v /= 10u;
  } while (v);
  while (n) *p++ = tmp[--n];
  return p;
}

static void pushHostIdentity(void)
{
  static const float clockHz[] = {252000000.0f, 302400000.0f, 352000000.0f};
  static const char* outName[] = {"480P ", "480I ", "576I "};
  static const char* outUnits[] = {"@60", "@60", "@50"};

  const uint8_t* c = pico9918_config();
  char hw[12], fw[12], *p;

  hw[0] = 'V';
  p    = hw + 1;
  p    = putUint(p, (c[PICO9918_CONF_HW_VERSION] >> 4) & 0xfu);
  *p++ = '.';
  p    = putUint(p, c[PICO9918_CONF_HW_VERSION] & 0xfu);
  *p++ = '+';
  *p   = '\0';

  fw[0] = 'V';
  p     = fw + 1;
  p     = putUint(p, (c[PICO9918_CONF_SW_VERSION] >> 4) & 0xfu);
  *p++  = '.';
  p     = putUint(p, c[PICO9918_CONF_SW_VERSION] & 0xfu);
  *p++  = '.';
  p     = putUint(p, c[PICO9918_CONF_SW_PATCH_VERSION]);
  *p    = '\0';

  pico9918_diag_set_version_info(hw, fw);

  uint8_t preset = c[PICO9918_CONF_CLOCK_PRESET_ID];
  if (preset > 2) preset = 0;
  pico9918_diag_set_clock_hz(clockHz[preset]);

  uint8_t driver = c[PICO9918_CONF_DISP_DRIVER];
  if (driver > 2) driver = 0;
  pico9918_diag_set_output_name(outName[driver], outUnits[driver]);
}

static uint32_t intLevel(void)
{
  return pico9918_interrupt_status() ? 1u : 0u;
}

/* The palette LUT and the cached display mode are module state rather than instance
   state, so an instance that was just reset or overwritten owes both. Writing a register
   back over itself is the published way to say so - see pico9918_debug_reg_write. */
static void warmUp(void)
{
  eosScanline = pico9918_frame_geometry(&display).triggerScanline;
  pico9918_debug_reg_write(TMS_REG_0, pico9918_debug_reg(TMS_REG_0));
  logChanges(false, false);
}

static void doEndOfFrame(void)
{
  eosScanline = pico9918_frame_end(40.0f, 60.0f, &display).triggerScanline;
  pico9918_frame_porch();
  frameEnded = true;
  ++frameIndex;
}

uint32_t p9_init(void)
{
  pico9918_init();
  pico9918_diag_init();
  pico9918_reset();
  pico9918_gpu_init();
  pico9918_set_chip((pico9918_chip_t)chipSel);
  pico9918_gpu_set_clock(chipIps);

  pico9918_gpu_set_flash_callback(onFlash, NULL);
  pico9918_gpu_set_config_save_callback(onConfigSave, NULL);
  pico9918_frame_set_config_reload_callback(onConfigReload, NULL);

  pushHostIdentity();
  findRegisters();
  warmUp();
  return intLevel();
}

uint32_t p9_set_chip(uint32_t chip, uint32_t instructionsPerSecond)
{
  chipSel = chip;
  chipIps = instructionsPerSecond;
  pico9918_set_chip((pico9918_chip_t)chipSel);
  pico9918_gpu_set_clock(chipIps);
  return intLevel();
}

uint32_t p9_chip(void) { return (uint32_t)pico9918_chip(); }

void p9_set_base(uint32_t v9938)
{
  vdpBase = v9938 ? PICO9918_BASE_V9938 : PICO9918_BASE_TMS9918;
}

uint32_t p9_reset(void)
{
  pico9918_reset();
  pico9918_gpu_init();
  pico9918_set_chip((pico9918_chip_t)chipSel);
  pico9918_gpu_set_clock(chipIps);
  frameEnded = true;
  eosFired   = false;
  warmUp();
  return intLevel();
}

/* At rate zero the library does not service the arming write, and a probe reads back. */
static void serviceRegisterWrite(void)
{
  if (gpuArmSlice && pico9918_debug_gpu_armed())
  {
    pico9918_gpu_step_n(gpuArmSlice);
  }
  else if (pico9918_gpu_flash_pending())
  {
    pico9918_gpu_step_n(1);
  }
}

uint32_t p9_write_addr(uint32_t b)
{
  pico9918_write_addr((uint8_t)b);
  logChanges(true, true);
  serviceRegisterWrite();
  return intLevel();
}

/* port is (MODE1 << 1) | MODE. Ports 2 and 3 alias 0 and 1 unless the V9938 answers them. */
uint32_t p9_write_port(uint32_t port, uint32_t b)
{
  pico9918_write_port((uint8_t)(port & 3u), (uint8_t)b);
  if (port & 1u)
  {
    logChanges(true, true);
    serviceRegisterWrite();
  }
  return intLevel();
}

void p9_gpu_arm_slice(uint32_t instructions) { gpuArmSlice = instructions; }

uint32_t p9_gpu_armed(void) { return pico9918_debug_gpu_armed() ? 1u : 0u; }

uint32_t p9_gpu_step_n(uint32_t instructions)
{
  const uint32_t running = pico9918_gpu_step_n(instructions) ? 0x100u : 0u;
  logChanges(true, false);
  return running | intLevel();
}

/* js99erFlashRequest returns before the operation does, so the request is ended from
   JS rather than from the callback that raised it. */
void p9_flash_complete(uint32_t result)
{
  pico9918_gpu_flash_complete((pico9918_flash_result_t)result);
}

uint32_t p9_write_data(uint32_t b)
{
  pico9918_write_data((uint8_t)b);
  return intLevel();
}

uint32_t p9_read_status(void)
{
  uint32_t v = pico9918_read_status();
  return v | (intLevel() << 8);
}

uint32_t p9_read_data(void)
{
  uint32_t v = pico9918_read_data();
  return v | (intLevel() << 8);
}

uint32_t p9_frame_begin(void)
{
  if (!frameEnded) doEndOfFrame();
  frameEnded = false;
  eosFired   = false;
  serviceConfigActions();
  return intLevel();
}

uint32_t p9_render_line(uint32_t y)
{
  if (y >= OUT_H) return intLevel();

  lineTimeBase = frameIndex * US_PER_FRAME + (y * US_PER_FRAME) / OUT_H;
  perfTiming   = pico9918_config()[PICO9918_CONF_DIAG_PERFORMANCE] != 0;
  if (perfTiming) lineHostStart = js99erHostNowUs();

  pico9918_scanline_params_t p = {(uint16_t)OUT_W, 0, false, 0};
  const bool changed           = pico9918_frame_output_line(y, &p, lineBuf);

  uint32_t* row = frameRGBA + y * OUT_W;
  if (changed || y == 0)
  {
    for (uint32_t x = 0; x < OUT_W; ++x) row[x] = pico9918_pixel_rgba(lineBuf[x]);
  }
  else
  {
    memcpy(row, row - OUT_W, OUT_W * sizeof(uint32_t));
  }

  const uint32_t scale = display.vPixelScale ? display.vPixelScale : 1u;
  if (!eosFired && y / scale >= eosScanline)
  {
    pico9918_frame_end_of_scanline();
    eosFired = true;
  }

  pico9918_cmd_step(0xFFFFFFFFu);
  return intLevel();
}

uint32_t p9_end_of_frame(void)
{
  if (!frameEnded) doEndOfFrame();
  return intLevel();
}

uint32_t p9_vram_ptr(void) { return (uint32_t)(uintptr_t)pico9918_instance(); }
uint32_t p9_vram_address(void) { return pico9918_debug_vram_address(); }
uint32_t p9_config_ptr(void) { return (uint32_t)(uintptr_t)pico9918_config(); }
uint32_t p9_frame_ptr(void) { return (uint32_t)(uintptr_t)frameRGBA; }
uint32_t p9_frame_bytes(void) { return (uint32_t)sizeof frameRGBA; }
uint32_t p9_frame_width(void) { return OUT_W; }
uint32_t p9_frame_height(void) { return OUT_H; }
uint32_t p9_v_scale(void) { return display.vPixelScale; }

/* The board revision the emulated device claims, major nibble then minor. The library
   derives the MCU model from it and stamps its own version, so this is the whole of it. */
static uint8_t boardRevision = 0x20;

void p9_set_board_revision(uint32_t revision)
{
  boardRevision = (uint8_t)revision;
}

void p9_config_defaults(void)
{
  pico9918_config_defaults(pico9918_config());
}

uint32_t p9_config_validate(void)
{
  return pico9918_config_validate(pico9918_config(), boardRevision) ? 1u : 0u;
}

void p9_config_prepare_save(void)
{
  pico9918_config_prepare_save(pico9918_config(), boardRevision);
}
uint32_t p9_config_apply(void)
{
  /* The base VDP setting wins over the stored config, which the configurator keeps in step
     with it. The console decodes the V9938's ports 2 and 3, so MODE1 is wired active high. */
  uint8_t *config = pico9918_config();
  config[PICO9918_CONF_VDP_BASE]  = vdpBase;
  config[PICO9918_CONF_MDE1_MODE] = PICO9918_MDE1_ACTIVE_HIGH;
  pico9918_config_apply_now(true);
  pico9918_diag_config_updated();
  pushHostIdentity();
  logChanges(false, false);
  return intLevel();
}

uint32_t p9_state_ptr(void) { return (uint32_t)(uintptr_t)pico9918_instance(); }
uint32_t p9_state_size(void) { return (uint32_t)pico9918_instance_size(); }

uint32_t p9_state_restored(void)
{
  warmUp();
  frameEnded = true;
  eosFired   = false;
  return intLevel();
}
