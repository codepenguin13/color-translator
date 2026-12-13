/* step 5b — full device firmware: capture -> POST (with photo) -> LED hue lamp
   (20 s) -> LCD display sequence (20 s).

   Behaviours (per the approved Phase 3 spec):
   - shutter (IO43 or BOOT): short white LED flash, grab, then ONE led of the 8
     lights in the captured colour. Its position is chosen by HUE:
       0 red | 1 orange | 2 yellow | 3 green | 4 cyan | 5 blue | 6 violet
       7 true greys (saturation < 0.125) -> white
     The hue is rendered at full saturation and full value; global cap 102.
   - NO whole-strip status blinks: WiFi / upload progress and failures are
     printed on serial and on a small bottom status bar on the LCD. The strip
     only ever shows the capture flash and the single lamp LED.
   - the lamp holds for 20 s, then turns off. A new capture immediately
     overwrites the lamp and restarts the 20 s.
   - the capture photo is uploaded (base64 JPEG in the POST body); the server
     answers with the matched model's thumbnail + Korean/Chinese name strips;
     the device downloads them and shows the thumbnail full screen as a
     background that stays, overlays the two colour-name strips together, then
     the hex, then clears — all inside the 20 s window.
   - io43 diag: prints the IO43 level every second (wiring check).

   Pins unchanged: LED IO18, ext shutter IO43, BOOT IO0. LCD is onboard
   (SCLK 39, MOSI 38, MISO 40, DC 42, CS 45, BL 1 — vendor pinout).

   Requires: GFX Library for Arduino (Library Manager, >=1.5), Adafruit NeoPixel. */
#include "esp_camera.h"
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include "img_converters.h"
#include <Adafruit_NeoPixel.h>
#include <Arduino_GFX_Library.h>
#include <HTTPClient.h>
#include "secrets.h"

#define FW_BUILD __DATE__ " " __TIME__

/* Toggle: how esp_jpeg_decode packs RGB565 bytes. 1 = little-endian uint16
   (native, draw16bitRGBBitmap). If colours look wrong on the device check,
   set this to 0 (draw16bitBeRGBBitmap). */
#define JPG565_LITTLE_ENDIAN 1

/* camera pins (Waveshare wiki / IDF 05_lvgl_camera demo) */
#define PWDN_GPIO_NUM  17
#define RESET_GPIO_NUM -1
#define XCLK_GPIO_NUM  8
#define SIOD_GPIO_NUM  21
#define SIOC_GPIO_NUM  16
#define Y9_GPIO_NUM    2
#define Y8_GPIO_NUM    7
#define Y7_GPIO_NUM    10
#define Y6_GPIO_NUM    14
#define Y5_GPIO_NUM    11
#define Y4_GPIO_NUM    15
#define Y3_GPIO_NUM    13
#define Y2_GPIO_NUM    12
#define VSYNC_GPIO_NUM 6
#define HREF_GPIO_NUM  4
#define PCLK_GPIO_NUM  9

/* LCD pins (vendor 02_gfx_helloworld demo) */
#define LCD_SCLK 39
#define LCD_MOSI 38
#define LCD_MISO 40
#define LCD_DC   42
#define LCD_CS   45
#define LCD_RST  -1
#define LCD_BL   1

#define SHUTTER_PIN 0          // onboard BOOT button (second shutter)
#define EXT_SHUTTER_PIN 43     // header IO43, shutter button to GND
#define NEO_PIN     18         // header IO18, WS2812B stick data
#define NUM_LEDS    8
#define LED_CAP     102        // global brightness cap ~40% of 255 (single LED)

/* display + asset geometry — must match tools/generate-device-assets.js */
#define THUMB_W 240
#define THUMB_H 240
#define KO_STRIP_W 240
#define KO_STRIP_H 56
#define ZH_STRIP_W 240
#define ZH_STRIP_H 64
#define HOLD_MS       20000UL   // LED + LCD window
#define NAMES_FOR_MS   4000UL   // colour-names overlay duration
#define HEX_FOR_MS     4000UL   // hex overlay duration
#define DL_MAX (256 * 1024)

#define PAPER RGB565(236, 229, 216)
#define INK   RGB565(36, 31, 32)

static Arduino_DataBus *bus = new Arduino_ESP32SPI(LCD_DC, LCD_CS, LCD_SCLK, LCD_MOSI, LCD_MISO);
static Arduino_GFX *gfx = new Arduino_ST7789(bus, LCD_RST, 1 /* rotation */, true /* IPS */, 240, 320);
static Adafruit_NeoPixel strip(NUM_LEDS, NEO_PIN, NEO_GRB + NEO_KHZ800);

static void showAll(uint8_t r, uint8_t g, uint8_t b) {
  for (int i = 0; i < NUM_LEDS; i++) strip.setPixelColor(i, strip.Color(r, g, b));
  strip.show();
}

/* ---------- LED lamp: one LED, position by hue, 20 s hold ---------- */
static int lampLed = -1;
static uint8_t lampR = 0, lampG = 0, lampB = 0;
static uint32_t lampUntil = 0;

/* small status line on the LCD (bottom bar) — replaces all whole-strip
   status blinks; the lamp LED is never touched here */
static void lcdStatus(const char *msg) {
  const int barH = 16, y = gfx->height() - barH;
  gfx->fillRect(0, y, gfx->width(), barH, INK);
  gfx->setTextSize(1);
  gfx->setTextColor(PAPER, INK);
  gfx->setCursor(4, y + 4);
  gfx->print(msg);
  Serial.printf("status: %s\n", msg);
}
static void clearLamp() {
  if (lampLed >= 0) strip.setPixelColor(lampLed, 0);
  lampLed = -1;
  lampUntil = 0;
}

/* ---------- non-blocking WiFi state machine ----------
   Buttons are polled from loop() and from the boot self-test, so they must
   never be blocked by WiFi setup. Scan runs async; "connecting" is a state
   ticked in loop(); a capture taken before WiFi is up is queued and uploaded
   automatically when the connection lands. */
enum WifiState { WIFI_IDLE, WIFI_SCANNING, WIFI_CONNECTING, WIFI_DONE, WIFI_FAILED };
static WifiState wifiState = WIFI_IDLE;
static uint32_t wifiT = 0;
static bool pendingPost = false;   // capture made before WiFi was up
static void hsvToRgb(float h, float s, float v, uint8_t *R, uint8_t *G, uint8_t *B) {
  float c = v * s;
  float x = c * (1.0f - fabsf(fmodf(h / 60.0f, 2.0f) - 1.0f));
  float m = v - c;
  float rr, gg, bb;
  if (h < 60)       { rr = c; gg = x; bb = 0; }
  else if (h < 120) { rr = x; gg = c; bb = 0; }
  else if (h < 180) { rr = 0; gg = c; bb = x; }
  else if (h < 240) { rr = 0; gg = x; bb = c; }
  else if (h < 300) { rr = x; gg = 0; bb = c; }
  else              { rr = c; gg = 0; bb = x; }
  *R = (uint8_t)((rr + m) * 255.0f + 0.5f);
  *G = (uint8_t)((gg + m) * 255.0f + 0.5f);
  *B = (uint8_t)((bb + m) * 255.0f + 0.5f);
}

static void setLampByHue(uint8_t r, uint8_t g, uint8_t b, uint32_t now) {
  clearLamp();  // a new capture immediately overwrites the previous lamp
  /* work on the raw dominant colour, not the display-boosted one */
  float rf = r / 255.0f, gf = g / 255.0f, bf = b / 255.0f;
  float mx = fmaxf(rf, fmaxf(gf, bf));
  float mn = fminf(rf, fminf(gf, bf));
  float d = mx - mn;
  float h = 0.0f;
  float s = (mx > 0.0f) ? d / mx : 0.0f;
  if (d > 0.0f) {
    if (mx == rf)      h = fmodf(60.0f * ((gf - bf) / d), 360.0f);
    else if (mx == gf) h = 60.0f * ((bf - rf) / d) + 120.0f;
    else               h = 60.0f * ((rf - gf) / d) + 240.0f;
    if (h < 0.0f) h += 360.0f;
  }
  int slot;
  uint8_t lr, lg, lb;
  if (s < 0.125f) {   // true greys (near-black through white): plain white LED
    slot = 7; lr = 255; lg = 255; lb = 255;
  } else {
    if (h < 20 || h >= 345) slot = 0;       // red
    else if (h < 45) slot = 1;              // orange
    else if (h < 70) slot = 2;              // yellow
    else if (h < 160) slot = 3;             // green
    else if (h < 200) slot = 4;             // cyan
    else if (h < 260) slot = 5;             // blue
    else slot = 6;                          // violet
    /* captured hue at full saturation and full value (capped by LED_CAP) */
    hsvToRgb(h, 1.0f, 1.0f, &lr, &lg, &lb);
  }
  lampLed = slot;
  lampR = lr; lampG = lg; lampB = lb;
  lampUntil = now + HOLD_MS;
  strip.setPixelColor(slot, strip.Color(lr, lg, lb));
  strip.show();
  Serial.printf("LED lamp: raw #%02X%02X%02X (%d,%d,%d) H=%.1f S=%.2f V=%.2f -> slot %d rgb(%d,%d,%d) (brightness cap %d, %lus)\n",
                r, g, b, r, g, b, h, s, mx, slot, lr, lg, lb, LED_CAP, HOLD_MS / 1000);
}

/* ---------- camera (unchanged from step 4) ---------- */
static camera_config_t cameraConfig() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer   = LEDC_TIMER_0;
  c.pin_d0 = Y2_GPIO_NUM;
  c.pin_d1 = Y3_GPIO_NUM;
  c.pin_d2 = Y4_GPIO_NUM;
  c.pin_d3 = Y5_GPIO_NUM;
  c.pin_d4 = Y6_GPIO_NUM;
  c.pin_d5 = Y7_GPIO_NUM;
  c.pin_d6 = Y8_GPIO_NUM;
  c.pin_d7 = Y9_GPIO_NUM;
  c.pin_xclk  = XCLK_GPIO_NUM;
  c.pin_pclk  = PCLK_GPIO_NUM;
  c.pin_vsync = VSYNC_GPIO_NUM;
  c.pin_href  = HREF_GPIO_NUM;
  c.pin_sccb_sda = SIOD_GPIO_NUM;
  c.pin_sccb_scl = SIOC_GPIO_NUM;
  c.pin_pwdn  = PWDN_GPIO_NUM;
  c.pin_reset = RESET_GPIO_NUM;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_RGB565;
  c.frame_size   = FRAMESIZE_QVGA;
  c.jpeg_quality = 12;
  c.fb_count    = 1;
  c.fb_location = psramFound() ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;
  c.grab_mode   = CAMERA_GRAB_LATEST;
  return c;
}

static void flushFrames(int n) {
  for (int i = 0; i < n; i++) {
    camera_fb_t *fb = esp_camera_fb_get();
    if (fb) esp_camera_fb_return(fb);
  }
}

static void rgb565To888(const uint8_t *src, size_t srcLen, uint8_t *dst, int w, int h) {
  size_t px = (size_t)w * h;
  size_t avail = srcLen / 2;
  if (avail > px) avail = px;
  for (size_t i = 0; i < px; i++) {
    uint16_t p = 0;
    if (i < avail) p = (uint16_t)(((uint16_t)src[i * 2] << 8) | src[i * 2 + 1]);
    uint32_t r5 = (p >> 11) & 0x1F, g6 = (p >> 5) & 0x3F, b5 = p & 0x1F;
    dst[i * 3]     = (uint8_t)((r5 << 3) | (r5 >> 2));
    dst[i * 3 + 1] = (uint8_t)((g6 << 2) | (g6 >> 4));
    dst[i * 3 + 2] = (uint8_t)((b5 << 3) | (b5 >> 2));
  }
}

static int frameW = 0, frameH = 0;

static void drawHLine565(uint16_t *img, int y, int xs, int xe, uint16_t c) {
  if (y < 0 || y >= frameH) return;
  for (int x = xs; x < xe; x++)
    if (x >= 0 && x < frameW) img[(size_t)y * frameW + x] = c;
}
static void drawVLine565(uint16_t *img, int x, int ys, int ye, uint16_t c) {
  if (x < 0 || x >= frameW) return;
  for (int y = ys; y < ye; y++)
    if (y >= 0 && y < frameH) img[(size_t)y * frameW + x] = c;
}
static void drawSamplingBox565(uint16_t *img) {
  int rx0 = frameW / 3 + 8, rx1 = 2 * frameW / 3 - 8;
  int ry0 = frameH / 3 + 8, ry1 = 2 * frameH / 3 - 8;
  for (int t = 2; t <= 5; t++) {
    drawHLine565(img, ry0 - t, rx0 - 5, rx1 + 5, 0xFFFF);
    drawHLine565(img, ry1 - 1 + t, rx0 - 5, rx1 + 5, 0xFFFF);
    drawVLine565(img, rx0 - t, ry0 - 5, ry1 + 5, 0xFFFF);
    drawVLine565(img, rx1 - 1 + t, ry0 - 5, ry1 + 5, 0xFFFF);
  }
}

/* ---------- capture + colour stats (from step 4) ---------- */
static WebServer server(80);
static uint8_t *rgb888 = NULL;
static uint8_t *lastJpeg = NULL;
static size_t lastJpegLen = 0;
static char lastHex[8] = "#000000";
static char domHex[8] = "#000000";
static char rawDomHex[8] = "#000000";
static int lastR = 0, lastG = 0, lastB = 0;
static int domR = 0, domG = 0, domB = 0;
static int rawDomR = 0, rawDomG = 0, rawDomB = 0;
static uint32_t lastGrabMs = 0, captureSeq = 0;
static char lastSrc[8] = "boot";

static uint32_t bucketCnt[512];
static uint32_t bucketSumR[512];
static uint32_t bucketSumG[512];
static uint32_t bucketSumB[512];

/* Camera colours read washed out: boost the dominant colour's saturation
   (and a touch of value) before it drives the LED, LCD and everything else. */
static void boostSaturation(int *r, int *g, int *b) {
  float rf = *r / 255.0f, gf = *g / 255.0f, bf = *b / 255.0f;
  float mx = rf > gf ? (rf > bf ? rf : bf) : (gf > bf ? gf : bf);
  float mn = rf < gf ? (rf < bf ? rf : bf) : (gf < bf ? gf : bf);
  float d = mx - mn;
  if (mx <= 0.0f || d < 0.02f) return;  // near-black or neutral stays neutral
  float h;
  if (mx == rf) h = fmodf(60.0f * ((gf - bf) / d), 360.0f);
  else if (mx == gf) h = 60.0f * ((bf - rf) / d) + 120.0f;
  else h = 60.0f * ((rf - gf) / d) + 240.0f;
  if (h < 0) h += 360.0f;
  float s = d / mx;
  float v = mx;
  s = s * 1.25f; if (s > 1.0f) s = 1.0f;
  v = v * 1.05f; if (v > 1.0f) v = 1.0f;
  float c = v * s;
  float x = c * (1.0f - fabsf(fmodf(h / 60.0f, 2.0f) - 1.0f));
  float m = v - c;
  float rr, gg, bb;
  if (h < 60)       { rr = c; gg = x; bb = 0; }
  else if (h < 120) { rr = x; gg = c; bb = 0; }
  else if (h < 180) { rr = 0; gg = c; bb = x; }
  else if (h < 240) { rr = 0; gg = x; bb = c; }
  else if (h < 300) { rr = x; gg = 0; bb = c; }
  else              { rr = c; gg = 0; bb = x; }
  *r = (int)((rr + m) * 255.0f + 0.5f);
  *g = (int)((gg + m) * 255.0f + 0.5f);
  *b = (int)((bb + m) * 255.0f + 0.5f);
}

static void computeStats() {
  int w = frameW, h = frameH;
  int rx0 = w / 3 + 8, rx1 = 2 * w / 3 - 8;
  int ry0 = h / 3 + 8, ry1 = 2 * h / 3 - 8;
  uint64_t sr = 0, sg = 0, sb = 0;
  uint32_t n = 0;
  memset(bucketCnt, 0, sizeof(bucketCnt));
  memset(bucketSumR, 0, sizeof(bucketSumR));
  memset(bucketSumG, 0, sizeof(bucketSumG));
  memset(bucketSumB, 0, sizeof(bucketSumB));
  for (int y = ry0; y < ry1; y++) {
    const uint8_t *row = rgb888 + (size_t)y * w * 3;
    for (int x = rx0; x < rx1; x++) {
      const uint8_t *p = row + (size_t)x * 3;
      int r = p[0], g = p[1], b = p[2];
      int sum = r + g + b;
      sr += r; sg += g; sb += b; n++;
      if (sum > 720 || sum < 75) continue;
      uint16_t key = (uint16_t)(((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5));
      bucketCnt[key]++;
      bucketSumR[key] += r;
      bucketSumG[key] += g;
      bucketSumB[key] += b;
    }
  }
  if (!n) {
    lastR = lastG = lastB = 0;
    domR = domG = domB = 0;
    strcpy(lastHex, "#000000");
    strcpy(domHex, "#000000");
    return;
  }
  lastR = sr / n;
  lastG = sg / n;
  lastB = sb / n;
  snprintf(lastHex, sizeof(lastHex), "#%02X%02X%02X", lastR, lastG, lastB);
  uint32_t best = 0;
  int bestKey = -1;
  for (int k = 0; k < 512; k++) {
    if (bucketCnt[k] > best) {
      best = bucketCnt[k];
      bestKey = k;
    }
  }
  if (bestKey >= 0 && best > 0) {
    domR = bucketSumR[bestKey] / best;
    domG = bucketSumG[bestKey] / best;
    domB = bucketSumB[bestKey] / best;
  } else {
    domR = lastR; domG = lastG; domB = lastB;
  }
  rawDomR = domR; rawDomG = domG; rawDomB = domB;
  snprintf(rawDomHex, sizeof(rawDomHex), "#%02X%02X%02X", domR, domG, domB);
  boostSaturation(&domR, &domG, &domB);
  snprintf(domHex, sizeof(domHex), "#%02X%02X%02X", domR, domG, domB);
}

/* ---------- device display state ---------- */
static uint8_t *thumb565 = NULL;   // 240x240
static uint8_t *ko565 = NULL;      // 240x56
static uint8_t *zh565 = NULL;      // 240x64
static uint8_t *dlBuf = NULL;      // JPEG download scratch
static char *b64Buf = NULL;        // base64 scratch
static bool thumbOk = false, koOk = false, zhOk = false;
static char witnessText[96] = "";
static uint8_t bgR = 236, bgG = 229, bgB = 216;  // screen fill: captured colour
static enum { DISP_IDLE, DISP_NAMES, DISP_BG, DISP_HEX } dispPhase = DISP_IDLE;
static uint32_t captureT = 0, namesStart = 0, namesEnd = 0, hexStart = 0, clearAt = 0;

/* Colourise the thumbnail with the captured dominant colour: map each pixel's
   luminance to captured*(0.3..1.0) — the object takes on the captured hue,
   shading is kept, and the paper background blends into the captured fill. */
static void tintThumb() {
  uint16_t *px = (uint16_t *)thumb565;
  for (int i = 0; i < THUMB_W * THUMB_H; i++) {
    uint16_t p = px[i];
#if JPG565_LITTLE_ENDIAN
    uint32_t rr = (p >> 11) & 0x1F, gg = (p >> 5) & 0x3F, bb = p & 0x1F;
    uint8_t r8 = (rr << 3) | (rr >> 2), g8 = (gg << 2) | (gg >> 4), b8 = (bb << 3) | (bb >> 2);
#else
    uint32_t rr = (p >> 8) & 0xF8, gg = (p >> 3) & 0xFC, bb = (p << 3) & 0xF8;
    uint8_t r8 = rr | (rr >> 5), g8 = gg | (gg >> 6), b8 = bb | (bb >> 5);
#endif
    uint8_t lum = (uint8_t)((r8 * 77 + g8 * 151 + b8 * 28) >> 8);
    uint32_t f = 77u + (((uint32_t)178u * lum) >> 8);   // 77..255 scale
    uint8_t or8 = (uint8_t)((bgR * f) >> 8), og8 = (uint8_t)((bgG * f) >> 8), ob8 = (uint8_t)((bgB * f) >> 8);
    px[i] = RGB565(or8, og8, ob8);
  }
}

static void drawBase() {
  gfx->fillScreen(RGB565(bgR, bgG, bgB));
  const int gw = gfx->width(), gh = gfx->height();
  if (thumbOk) {
    const int tx = (gw - THUMB_W) / 2, ty = (gh - THUMB_H) / 2;
#if JPG565_LITTLE_ENDIAN
    gfx->draw16bitRGBBitmap(tx, ty, (uint16_t *)thumb565, THUMB_W, THUMB_H);
#else
    gfx->draw16bitBeRGBBitmap(tx, ty, (uint16_t *)thumb565, THUMB_W, THUMB_H);
#endif
  } else if (witnessText[0]) {
    /* fallback when no thumbnail: the witness text on the captured colour */
    gfx->setTextSize(2);
    gfx->setTextColor(PAPER, RGB565(bgR, bgG, bgB));
    const char *p = witnessText;
    int line = 0;
    while (*p && line < 6) {
      char buf[26];
      int n = 0;
      while (*p && n < 24) buf[n++] = *p++;
      buf[n] = 0;
      gfx->setCursor(10, 60 + line * 34);
      gfx->print(buf);
      line++;
    }
  }
}
static void drawNames() {
  const int gw = gfx->width(), gh = gfx->height();
  const int tx = (gw - KO_STRIP_W) / 2;
  const int ty = gh - (KO_STRIP_H + ZH_STRIP_H) - 4;
  gfx->fillRect(0, ty - 2, gw, KO_STRIP_H + ZH_STRIP_H + 4, PAPER);
#if JPG565_LITTLE_ENDIAN
  if (koOk) gfx->draw16bitRGBBitmap(tx, ty, (uint16_t *)ko565, KO_STRIP_W, KO_STRIP_H);
  if (zhOk) gfx->draw16bitRGBBitmap(tx, ty + KO_STRIP_H, (uint16_t *)zh565, ZH_STRIP_W, ZH_STRIP_H);
#else
  if (koOk) gfx->draw16bitBeRGBBitmap(tx, ty, (uint16_t *)ko565, KO_STRIP_W, KO_STRIP_H);
  if (zhOk) gfx->draw16bitBeRGBBitmap(tx, ty + KO_STRIP_H, (uint16_t *)zh565, ZH_STRIP_W, ZH_STRIP_H);
#endif
}
static void drawHex() {
  const int gw = gfx->width(), gh = gfx->height();
  gfx->fillRect(0, gh - 48, gw, 46, PAPER);
  gfx->setTextSize(3);
  gfx->setTextColor(INK, PAPER);
  gfx->setCursor((gw - 7 * 18) / 2, gh - 40);
  gfx->print(domHex);
}
static void lcdTick() {
  uint32_t now = millis();
  if (dispPhase == DISP_IDLE && (int32_t)(now - namesStart) >= 0 && (int32_t)(namesEnd - now) > 0) {
    drawNames();
    dispPhase = DISP_NAMES;
    Serial.println("LCD: colour names");
  } else if (dispPhase == DISP_NAMES && (int32_t)(now - namesEnd) >= 0) {
    drawBase();  // the names disappear; the thumbnail background stays
    dispPhase = DISP_BG;
    Serial.println("LCD: names gone");
  } else if (dispPhase == DISP_BG && (int32_t)(now - hexStart) >= 0 && (int32_t)(clearAt - now) > 1500) {
    drawHex();
    dispPhase = DISP_HEX;
    Serial.println("LCD: hex");
  } else if (dispPhase != DISP_IDLE && (int32_t)(now - clearAt) >= 0) {
    gfx->fillScreen(PAPER);
    dispPhase = DISP_IDLE;
    Serial.println("LCD: cleared (20 s)");
  }
}

static bool doCapture(const char *src) {
  if (!rgb888) return false;
  flushFrames(1);
  showAll(255, 255, 255);  // camera-style white flash (dimmed by LED_CAP)
  delay(50);
  uint32_t t0 = millis();
  camera_fb_t *fb = esp_camera_fb_get();
  lastGrabMs = millis() - t0;
  if (!fb) {
    Serial.println("capture FAILED");
    lcdStatus("capture FAILED");
    return false;
  }
  int w = fb->width, h = fb->height;
  frameW = w;
  frameH = h;
  rgb565To888(fb->buf, fb->len, rgb888, w, h);
  computeStats();

  if (lastJpeg) free(lastJpeg);
  lastJpeg = NULL;
  lastJpegLen = 0;
  bool encoded = fmt2jpg(fb->buf, fb->len, w, h, PIXFORMAT_RGB565, 12,
                         &lastJpeg, &lastJpegLen);
  esp_camera_fb_return(fb);
  if (!encoded || !lastJpeg) {
    Serial.println("jpeg encode FAILED");
    lcdStatus("jpeg encode FAILED");
    return false;
  }
  captureSeq++;
  strncpy(lastSrc, src, sizeof(lastSrc) - 1);
  lastSrc[sizeof(lastSrc) - 1] = 0;
  captureT = millis();  // anchor for the 20 s LED/LCD window
  Serial.printf("capture #%u (%s): avg %s | raw %s -> boosted %s (grab %u ms)\n",
                (unsigned)captureSeq, src, lastHex, rawDomHex, domHex, (unsigned)lastGrabMs);
  /* one LED, position by hue, 20 s hold; a new capture overwrites */
  showAll(0, 0, 0);  // kill the white flash on ALL leds before the single lamp
  setLampByHue((uint8_t)rawDomR, (uint8_t)rawDomG, (uint8_t)rawDomB, millis());
  /* immediate LCD overwrite while assets download: the captured colour itself */
  thumbOk = koOk = zhOk = false;
  witnessText[0] = 0;
  bgR = domR; bgG = domG; bgB = domB;
  gfx->fillScreen(RGB565(domR, domG, domB));
  return true;
}

/* ---------- network + POST with photo ---------- */
/* kick off the scan; resolution into a connection happens in wifiTick() */
static void wifiStart() {
  if (wifiState != WIFI_IDLE && wifiState != WIFI_FAILED) return;
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  Serial.printf("WiFi: SSID \"%s\" length=%u\n", WIFI_SSID, (unsigned)strlen(WIFI_SSID));
  lcdStatus("WiFi scanning...");
  Serial.println("WiFi: scan started (async)");
  WiFi.scanNetworks(true /* async, non-blocking */);
  wifiState = WIFI_SCANNING;
  wifiT = millis();
}

static void beginWifiConnect() {
  Serial.printf("WiFi: connecting to \"%s\"\n", WIFI_SSID);
  lcdStatus("WiFi connecting...");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  WiFi.setTxPower(WIFI_POWER_8_5dBm);
  wifiState = WIFI_CONNECTING;
  wifiT = millis();
}

static void finishNetworking();   /* defined after resolveServer() exists */

static void wifiTick() {
  uint32_t now = millis();
  if (wifiState == WIFI_SCANNING) {
    int16_t n = WiFi.scanComplete();
    if (n == WIFI_SCAN_RUNNING) {
      if (now - wifiT > 15000) {
        Serial.println("WiFi: scan TIMEOUT, connecting anyway");
        WiFi.scanDelete();
        beginWifiConnect();
      }
      return;
    }
    if (n == WIFI_SCAN_FAILED) {
      Serial.println("WiFi: scan FAILED, connecting anyway");
      beginWifiConnect();
      return;
    }
    Serial.printf("WiFi: scan found %d network(s)\n", n);
    for (int i = 0; i < n; i++) {
      Serial.printf("  [%d] ssid=\"%s\" channel=%d rssi=%d authmode=%d\n",
                    i + 1, WiFi.SSID(i).c_str(), WiFi.channel(i), WiFi.RSSI(i),
                    (int)WiFi.encryptionType(i));
    }
    WiFi.scanDelete();
    beginWifiConnect();
    return;
  }
  if (wifiState == WIFI_CONNECTING) {
    if (WiFi.status() == WL_CONNECTED) {
      Serial.print("WiFi: connected, IP ");
      Serial.println(WiFi.localIP());
      lcdStatus("WiFi connected");
      wifiState = WIFI_DONE;
      finishNetworking();
      return;
    }
    if (now - wifiT > 25000) {
      Serial.println("WiFi: FAILED (check SSID/password, network must be 2.4GHz)");
      lcdStatus("WiFi FAILED - hotspot 2.4GHz?");
      wifiState = WIFI_FAILED;
    }
  }
}

static IPAddress serverIP;
static bool serverResolved = false;

static void resolveServer() {
  IPAddress ip;
  /* hostByName worked reliably here; mDNS queryHost timed out at boot */
  Serial.printf("resolve: hostByName %s ... ", SERVER_HOST);
  if (WiFi.hostByName(SERVER_HOST, ip) == 1 && (uint32_t)ip != 0) {
    serverIP = ip;
    serverResolved = true;
    Serial.println(serverIP.toString());
    return;
  }
  Serial.print("hostByName failed, queryHost ... ");
  ip = MDNS.queryHost(SERVER_HOST, 2500);
  if ((uint32_t)ip != 0) {
    serverIP = ip;
    serverResolved = true;
    Serial.println(serverIP.toString());
    return;
  }
  if (strlen(SERVER_IP_FALLBACK)) {
    serverIP.fromString(SERVER_IP_FALLBACK);
    serverResolved = true;
    Serial.print("failed, using fallback ");
    Serial.println(serverIP.toString());
    return;
  }
  Serial.println("FAILED and no fallback set");
}

/* called once, right after WiFi reports connected (from wifiTick) */
static void finishNetworking() {
  resolveServer();
  if (pendingPost) {
    pendingPost = false;
    Serial.println("postCapture: uploading the capture made before WiFi came up");
    postCapture(domHex);
  }
}

static const char B64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static size_t b64Encode(const uint8_t *src, size_t len, char *out) {
  size_t o = 0;
  for (size_t i = 0; i < len; i += 3) {
    uint32_t v = (uint32_t)src[i] << 16;
    if (i + 1 < len) v |= (uint32_t)src[i + 1] << 8;
    if (i + 2 < len) v |= src[i + 2];
    out[o++] = B64[(v >> 18) & 63];
    out[o++] = B64[(v >> 12) & 63];
    out[o++] = (i + 1 < len) ? B64[(v >> 6) & 63] : '=';
    out[o++] = (i + 2 < len) ? B64[v & 63] : '=';
  }
  out[o] = 0;
  return o;
}

/* minimal JSON string-field extractor: finds "key":"value" (no \u handling) */
static bool jsonStr(const char *json, const char *key, char *out, size_t outLen) {
  char pat[32];
  snprintf(pat, sizeof(pat), "\"%s\":\"", key);
  const char *p = strstr(json, pat);
  if (!p) return false;
  p += strlen(pat);
  size_t o = 0;
  while (*p && *p != '"' && o + 1 < outLen) {
    if (*p == '\\' && (p[1] == '"' || p[1] == '\\' || p[1] == '/')) { out[o++] = p[1]; p += 2; }
    else out[o++] = *p++;
  }
  out[o] = 0;
  return true;
}

static bool fetchAsset(const char *path, uint8_t *dst565, int w, int h, const char *label) {
  WiFiClient client;
  HTTPClient http;
  String url = "http://" + serverIP.toString() + ":" + SERVER_PORT + path;
  if (!http.begin(client, url)) return false;
  http.setTimeout(8000);
  int code = http.GET();
  if (code != 200) {
    Serial.printf("asset %s: HTTP %d\n", label, code);
    http.end();
    return false;
  }
  int len = http.getSize();
  if (len <= 0 || len > DL_MAX || len < 64) {
    Serial.printf("asset %s: bad size %d\n", label, len);
    http.end();
    return false;
  }
  WiFiClient *stream = http.getStreamPtr();
  size_t got = 0;
  uint32_t t0 = millis();
  while (got < (size_t)len && stream->connected() && millis() - t0 < 8000) {
    size_t n = stream->readBytes(dlBuf + got, len - got);
    if (n == 0) break;
    got += n;
  }
  http.end();
  if (got != (size_t)len) {
    Serial.printf("asset %s: short read %u/%d\n", label, (unsigned)got, len);
    return false;
  }
  bool ok = jpg2rgb565(dlBuf, got, dst565, JPG_SCALE_NONE);
  Serial.printf("asset %s: %u bytes, decode %s\n", label, (unsigned)got, ok ? "OK" : "FAILED");
  return ok;
}

static void postCapture(const char *hex) {
  Serial.print("postCapture: enter wifi=");
  Serial.print(WiFi.status());
  Serial.print(" ip=");
  Serial.println(WiFi.localIP());
  if (wifiState != WIFI_DONE) {
    /* capture still works; the upload is queued and fires automatically
       once the connection lands (finishNetworking) */
    pendingPost = true;
    Serial.println("postCapture: WiFi not connected yet - will upload automatically");
    lcdStatus("WiFi not up yet - queued");
    return;
  }
  if (!serverResolved) resolveServer();
  if (!serverResolved) {
    Serial.println("postCapture: cannot resolve server");
    lcdStatus("server not found (mDNS)");
    return;
  }

  /* body: {"hex":"..","source":"device","photo_b64":".."} */
  size_t b64Len = b64Encode(lastJpeg, lastJpegLen, b64Buf);
  size_t cap = strlen(hex) + b64Len + 96;
  char *body = (char *)malloc(cap);
  Serial.printf("postCapture: jpeg %u B -> b64 %u B, body %u B malloc=%s\n",
                (unsigned)lastJpegLen, (unsigned)b64Len, (unsigned)cap, body ? "ok" : "FAILED");
  if (!body) {
    lcdStatus("upload failed (out of memory)");
    return;
  }
  snprintf(body, cap, "{\"hex\":\"%s\",\"source\":\"device\",\"photo_b64\":\"%s\"}", hex, b64Buf);

  WiFiClient client;
  HTTPClient http;
  String url = "http://" + serverIP.toString() + ":" + SERVER_PORT + "/api/capture";
  bool ok = false;
  int httpCode = -1;
  String resp;
  if (http.begin(client, url)) {
    http.addHeader("Content-Type", "application/json");
    http.setConnectTimeout(4000);
    http.setTimeout(10000);
    lcdStatus("uploading...");
    Serial.printf("POST %s (%u KB body) ... ", url.c_str(), (unsigned)(strlen(body) / 1024));
    Serial.flush();
    httpCode = http.POST((uint8_t *)body, strlen(body));
    int code = httpCode;
    if (code == 200) {
      resp = http.getString();
      ok = true;
      Serial.printf("HTTP 200 (%u B resp)\n", (unsigned)resp.length());
      lcdStatus("uploaded");
    } else {
      Serial.printf("HTTP %d\n", code);
    }
    http.end();
  } else {
    Serial.println("POST: http.begin failed");
  }
  free(body);
  if (!ok) {
    serverResolved = false;  // force a fresh .local resolve on the next press
    {
      char msg[40];
      snprintf(msg, sizeof(msg), "upload FAILED (HTTP %d)", httpCode);
      lcdStatus(msg);
    }
    return;
  }

  /* parse the match: thumbnail + name strips + witness for the log */
  char val[160];
  char thumbUrl[96] = "", koUrl[96] = "", zhUrl[96] = "";
  char wName[48] = "", wCat[16] = "";
  if (jsonStr(resp.c_str(), "thumbnailUrl", val, sizeof(val)) && val[0]) strncpy(thumbUrl, val, sizeof(thumbUrl) - 1);
  if (jsonStr(resp.c_str(), "koreanStripUrl", val, sizeof(val)) && val[0]) strncpy(koUrl, val, sizeof(koUrl) - 1);
  if (jsonStr(resp.c_str(), "chineseStripUrl", val, sizeof(val)) && val[0]) strncpy(zhUrl, val, sizeof(zhUrl) - 1);
  if (jsonStr(resp.c_str(), "text", val, sizeof(val))) strncpy(witnessText, val, sizeof(witnessText) - 1);
  if (jsonStr(resp.c_str(), "name", val, sizeof(val))) strncpy(wName, val, sizeof(wName) - 1);
  if (jsonStr(resp.c_str(), "category", val, sizeof(val))) strncpy(wCat, val, sizeof(wCat) - 1);
  Serial.printf("match: %s [%s] witness: %s\n", wName, wCat, witnessText[0] ? witnessText : "-");

  /* fetch the display assets (non-fatal on failure) */
  thumbOk = koOk = zhOk = false;
  if (thumbUrl[0]) thumbOk = fetchAsset(thumbUrl, thumb565, THUMB_W, THUMB_H, "thumb");
  if (thumbOk) tintThumb();  // colourise the model with the captured colour
  if (koUrl[0]) koOk = fetchAsset(koUrl, ko565, KO_STRIP_W, KO_STRIP_H, "ko");
  if (zhUrl[0]) zhOk = fetchAsset(zhUrl, zh565, ZH_STRIP_W, ZH_STRIP_H, "zh");

  /* schedule the LCD sequence inside the 20 s window that started at capture */
  uint32_t now = millis();
  namesStart = now + 200;
  namesEnd = namesStart + NAMES_FOR_MS;
  hexStart = namesEnd + 3000;
  clearAt = captureT + HOLD_MS;
  if (namesEnd > clearAt) namesEnd = clearAt;
  if (hexStart > clearAt - 2500UL) hexStart = clearAt - 2500UL;
  if (hexStart < namesEnd) hexStart = namesEnd;
  dispPhase = DISP_IDLE;
  drawBase();
  Serial.println("LCD: thumbnail background");
}

/* shutter buttons — callable from loop() and from the boot self-test, so a
   press is honoured at any point after reset */
static void pollShutter() {
  static uint32_t lastCapture = 0;
  static bool bootDown = false, extDown = false;
  static uint32_t bootT = 0, extT = 0;
  bool fired = false;
  uint32_t now = millis();
  bool bNow = digitalRead(SHUTTER_PIN) == LOW;
  if (bNow != bootDown && now - bootT > 40) {
    bootT = now;
    bootDown = bNow;
    if (bNow) fired = true;
  }
  bool eNow = digitalRead(EXT_SHUTTER_PIN) == LOW;
  if (eNow != extDown && now - extT > 40) {
    extT = now;
    extDown = eNow;
    if (eNow) fired = true;
  }
  if (!fired || now - lastCapture < 600) return;
  lastCapture = now;
  Serial.println("shutter: press detected");
  if (doCapture("shutter")) postCapture(domHex);
}

/* ---------- device debug page (kept from step 4) ---------- */
static void handleRoot() {
  char buf[1600];
  snprintf(buf, sizeof(buf),
    "<!doctype html><html><head><meta charset='utf-8'>"
    "<title>matcam debug</title><style>"
    "body{font-family:monospace;background:#14141a;color:#e8e8e8;margin:16px}"
    "img{width:480px;image-rendering:pixelated;border:1px solid #333}"
    ".sw{display:inline-block;width:96px;height:96px;border:2px solid #555;"
    "vertical-align:middle;margin-right:10px}"
    "a{color:#8cf}h3{margin:4px 0}small{color:#888}</style></head><body>"
    "<h3>Waveshare ESP32-S3-TLCD-2 - step 5b, build %s</h3>"
    "<p><img id='img' src='/frame?n=%u'></p>"
    "<p><span class='sw' style='background:%s'></span> dominant <b>%s</b> "
    "(capture #%u from %s, grab %u ms)</p>"
    "<p><a href='/capture'>[ capture now ]</a> or press BOOT / the shutter button</p>"
    "<small>LED: hue-slot lamp, 20 s. LCD: thumbnail + KO/ZH names + hex.</small>"
    "</body></html>",
    FW_BUILD, (unsigned)captureSeq, domHex, domHex,
    (unsigned)captureSeq, lastSrc, (unsigned)lastGrabMs);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "text/html", buf);
}

static void handleFrame() {
  if (!lastJpeg) {
    server.sendHeader("Cache-Control", "no-store");
    server.send(404, "text/plain", "no capture yet");
    return;
  }
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "image/jpeg", (const char *)lastJpeg, lastJpegLen);
}

static void handleCapture() {
  Serial.println("handleCapture: begin");
  if (doCapture("web")) postCapture(domHex);
  Serial.println("handleCapture: done, sending 303");
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Location", "/");
  server.send(303);
}

void setup() {
  pinMode(SHUTTER_PIN, INPUT_PULLUP);
  pinMode(EXT_SHUTTER_PIN, INPUT_PULLUP);
  pinMode(LCD_BL, OUTPUT);
  digitalWrite(LCD_BL, HIGH);
  strip.begin();
  strip.setBrightness(LED_CAP);
  strip.show();
  Serial.begin(115200);
  delay(1500);
  Serial.println();
  Serial.printf("Waveshare ESP32-S3-TLCD-2 - step 5b (device display), build %s\n", FW_BUILD);
  Serial.printf("PSRAM: %s | USB CDC on boot: %d\n", psramFound() ? "found" : "NOT FOUND",
                (int)ARDUINO_USB_CDC_ON_BOOT);
  Serial.println("io43 diag prints every second (level should be 1 at rest, 0 while pressed)");

  size_t rgbBytes = (size_t)320 * 240 * 3;
  rgb888 = (uint8_t *)ps_malloc(rgbBytes);
  if (!rgb888) rgb888 = (uint8_t *)malloc(rgbBytes);
  thumb565 = (uint8_t *)ps_malloc(THUMB_W * THUMB_H * 2);
  ko565 = (uint8_t *)ps_malloc(KO_STRIP_W * KO_STRIP_H * 2);
  zh565 = (uint8_t *)ps_malloc(ZH_STRIP_W * ZH_STRIP_H * 2);
  dlBuf = (uint8_t *)ps_malloc(DL_MAX);
  b64Buf = (char *)ps_malloc(96 * 1024);
  if (!thumb565 || !ko565 || !zh565 || !dlBuf || !b64Buf) {
    Serial.println("display buffers: allocation FAILED (check PSRAM setting = OPI)");
  }

  if (!gfx->begin(80000000)) Serial.println("LCD begin FAILED");
  else {
    gfx->fillScreen(PAPER);
    gfx->setTextSize(2);
    gfx->setTextColor(INK, PAPER);
    gfx->setCursor(12, 140);
    gfx->println("step 5b ready");
    Serial.println("LCD ready");
  }

  camera_config_t config = cameraConfig();
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("camera init FAILED 0x%02x - reseat the camera ribbon, then press RST\n", err);
    gfx->fillScreen(INK);
    gfx->setTextColor(PAPER, INK);
    gfx->setTextSize(2);
    gfx->setCursor(8, 120);
    gfx->println("camera init FAILED");
    gfx->setTextSize(1);
    gfx->setCursor(8, 150);
    gfx->printf("err 0x%02x - reseat ribbon, press RST", (unsigned)err);
    while (true) delay(1000);  // halt; LED stays dark, LCD shows reason
  }
  Serial.println("camera init OK");
  Serial.println("warming up auto exposure / white balance");
  for (int i = 0; i < 5; i++) {
    flushFrames(1);
    delay(100);
  }

  /* LED self-test: one LED at a time across all 8 positions — proves the
     strip, the wiring and the brightness cap on every boot */
  {
    const uint8_t sweep[8][3] = {
      {224, 32, 32}, {224, 128, 16}, {224, 208, 16}, {24, 192, 48},
      {16, 208, 208}, {24, 64, 224}, {136, 44, 224}, {220, 220, 220}
    };
    Serial.println("LED self-test: positions 0..7, one at a time, two rounds");
    for (int round = 0; round < 2; round++) {
      for (int i = 0; i < NUM_LEDS; i++) {
        showAll(0, 0, 0);
        strip.setPixelColor(i, strip.Color(sweep[i][0], sweep[i][1], sweep[i][2]));
        strip.show();
        for (int t = 0; t < 22; t++) { delay(10); pollShutter(); }  // keep shutter live
      }
    }
    showAll(0, 0, 0);
    Serial.println("LED self-test done");
  }

  /* if the shutter was pressed during setup, that capture already owns the
     lamp — don't overwrite it with a boot frame */
  if (captureSeq == 0) doCapture("boot");
  wifiStart();
  if (MDNS.begin("matcam")) {
    MDNS.addService("http", "tcp", 80);
    Serial.println("mDNS: http://matcam.local");
  }
  resolveServer();
  server.on("/", handleRoot);
  server.on("/frame", handleFrame);
  server.on("/capture", handleCapture);
  server.begin();
  Serial.print("debug page: http://matcam.local/  or  http://");
  Serial.print(WiFi.localIP());
  Serial.println("/");
  Serial.printf("captures POST to http://%s:%d/api/capture (source \"device\", with photo)\n",
                SERVER_HOST, SERVER_PORT);
}

void loop() {
  pollShutter();
  server.handleClient();
  wifiTick();

  /* LED lamp expiry */
  if (lampLed >= 0 && lampUntil && (int32_t)(millis() - lampUntil) >= 0) {
    strip.setPixelColor(lampLed, 0);
    strip.show();
    lampLed = -1;
    lampUntil = 0;
    Serial.println("LED lamp: 20 s elapsed, off");
  }

  /* LCD sequence (non-blocking) */
  lcdTick();

  /* io43 wiring diagnostic (+ LCD phase state for debugging) */
  static uint32_t lastDiag = 0;
  if (millis() - lastDiag >= 1000) {
    lastDiag = millis();
    Serial.printf("io43 diag: level=%d  boot(IO0)=%d  cdc=%d\n",
                  digitalRead(EXT_SHUTTER_PIN), digitalRead(SHUTTER_PIN),
                  (int)ARDUINO_USB_CDC_ON_BOOT);
    Serial.printf("lcd diag: phase=%d now=%lu namesStart=%lu namesEnd=%lu hexStart=%lu clearAt=%lu\n",
                  (int)dispPhase, millis(), namesStart, namesEnd, hexStart, clearAt);
  }

}
