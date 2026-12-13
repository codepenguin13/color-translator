#include "esp_camera.h"
#include <Adafruit_NeoPixel.h>

#define FW_BUILD __DATE__ " " __TIME__

// ESP32-S3-Touch-LCD-2 camera (Waveshare wiki / IDF 05_lvgl_camera demo)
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

#define NUM_LEDS 8
#define LED_CAP  40

// free pins on this board (camera/LCD/SD/touch/IMU/USB/PSRAM all avoided)
static const uint8_t candPins[] = {18, 44, 46, 3, 43};
// wide button hunt: every pin that is not camera D0-D7/XCLK/PCLK/VSYNC/HREF/SIOD/SIOC/PWDN
static const uint8_t btnPins[] = {0, 43, 44, 46, 3, 18, 1, 5, 38, 39, 40, 41, 42, 45, 47, 48};
static Adafruit_NeoPixel strip(NUM_LEDS, candPins[0], NEO_GRB + NEO_KHZ800);

static void showAll(uint8_t r, uint8_t g, uint8_t b) {
  for (int i = 0; i < NUM_LEDS; i++) strip.setPixelColor(i, strip.Color(r, g, b));
  strip.show();
}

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

void setup() {
  Serial.begin(115200);
  delay(2500);
  Serial.println();
  Serial.printf("WS2 pin test, build %s\n", FW_BUILD);
  Serial.printf("PSRAM: %s\n", psramFound() ? "found" : "NOT FOUND");

  // 1) coloured LED sweep, announced: each candidate pin gets its own colour
  const char *names[] = {"WHITE", "RED", "GREEN", "BLUE", "YELLOW"};
  const uint8_t cols[5][3] = {
    {255, 255, 255}, {255, 0, 0}, {0, 255, 0}, {0, 0, 255}, {255, 200, 0}};
  Serial.println("LED sweep: watch the stick, note the colour...");
  for (int i = 0; i < 5; i++) {
    strip.setPin(candPins[i]);
    strip.begin();
    strip.setBrightness(LED_CAP);
    Serial.printf("  IO%u = %s now\n", candPins[i], names[i]);
    for (int b = 0; b < 3; b++) {
      showAll(cols[i][0], cols[i][1], cols[i][2]);
      delay(450);
      showAll(0, 0, 0);
      delay(450);
    }
  }
  strip.setPin(candPins[0]);
  Serial.println("LED sweep done - tell me the colour you saw");

  // 2) camera sanity: init + sensor PID + one frame
  camera_config_t config = cameraConfig();
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("camera init FAILED 0x%02x - reseat the FPC, press RST\n", err);
    strip.setPin(candPins[0]);
    showAll(255, 0, 0);
    return;
  }
  sensor_t *s = esp_camera_sensor_get();
  Serial.printf("camera init OK, sensor PID 0x%02x (OV2640 = 0x26)\n", s->id.PID);
  camera_fb_t *fb = esp_camera_fb_get();
  if (fb) {
    Serial.printf("frame %ux%u, %u bytes\n", fb->width, fb->height, (unsigned)fb->len);
    esp_camera_fb_return(fb);
    strip.setPin(candPins[0]);
    showAll(0, 255, 0);
    delay(800);
    showAll(0, 0, 0);
  } else {
    Serial.println("fb_get FAILED");
    strip.setPin(candPins[0]);
    showAll(255, 0, 0);
    delay(800);
    showAll(0, 0, 0);
  }
  Serial.println("now watching BOOT (IO0) and shutter (IO43) - press them if you like");
}

void loop() {
  static const uint8_t watch[2] = {0, 43};
  static bool wasDown[2] = {false, false};
  static uint32_t t[2] = {0, 0};
  for (int i = 0; i < 2; i++) {
    bool down = digitalRead(watch[i]) == LOW;
    uint32_t now = millis();
    if (down != wasDown[i] && now - t[i] > 40) {
      t[i] = now;
      wasDown[i] = down;
      if (down) Serial.printf("press on IO%u\n", watch[i]);
    }
  }
  delay(5);
}
