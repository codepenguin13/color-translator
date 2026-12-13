#include "esp_camera.h"

#define PWDN_GPIO_NUM  -1
#define RESET_GPIO_NUM -1
#define XCLK_GPIO_NUM  10
#define SIOD_GPIO_NUM  40
#define SIOC_GPIO_NUM  39
#define Y9_GPIO_NUM    48
#define Y8_GPIO_NUM    11
#define Y7_GPIO_NUM    12
#define Y6_GPIO_NUM    14
#define Y5_GPIO_NUM    16
#define Y4_GPIO_NUM    18
#define Y3_GPIO_NUM    17
#define Y2_GPIO_NUM    15
#define VSYNC_GPIO_NUM 38
#define HREF_GPIO_NUM  47
#define PCLK_GPIO_NUM  13

#define SHUTTER_PIN 0
#define LED_PIN     LED_BUILTIN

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
    camera_fb_t *f = esp_camera_fb_get();
    if (f) esp_camera_fb_return(f);
  }
}

void setup() {
  pinMode(SHUTTER_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
  delay(1500);
  Serial.println();
  Serial.println("XIAO ESP32-S3 colour capture - step 2");
  Serial.printf("PSRAM: %s\n", psramFound() ? "found" : "NOT FOUND (continuing without)");
  camera_config_t config = cameraConfig();
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("camera init FAILED 0x%02x - reseat the camera ribbon, then press RST\n", err);
    while (true) {
      digitalWrite(LED_PIN, HIGH); delay(60);
      digitalWrite(LED_PIN, LOW);  delay(160);
    }
  }
  Serial.println("camera init OK (QVGA 320x240 RGB565, 1 frame buffer)");
  Serial.println("warming up auto exposure / white balance");
  for (int i = 0; i < 5; i++) {
    flushFrames(1);
    delay(100);
  }
  Serial.println("press the BOOT button to capture the centre colour");
}

void loop() {
  static uint32_t lastPress = 0;
  if (digitalRead(SHUTTER_PIN) != LOW || millis() - lastPress < 400) return;
  lastPress = millis();

  flushFrames(1);
  digitalWrite(LED_PIN, HIGH);
  uint32_t t0 = millis();
  camera_fb_t *fb = esp_camera_fb_get();
  uint32_t grabMs = millis() - t0;
  if (!fb) {
    Serial.println("capture FAILED");
    digitalWrite(LED_PIN, LOW);
    return;
  }

  int w = fb->width, h = fb->height;
  int x0 = w / 3, x1 = 2 * w / 3;
  int y0 = h / 3, y1 = 2 * h / 3;
  uint64_t sr = 0, sg = 0, sb = 0;
  uint32_t n = 0;
  for (int y = y0; y < y1; y++) {
    const uint16_t *row = (const uint16_t *)(fb->buf + (size_t)y * fb->width * 2);
    for (int x = x0; x < x1; x++) {
      uint16_t p = row[x];
      uint32_t b5 = (p >> 11) & 0x1F, g6 = (p >> 5) & 0x3F, r5 = p & 0x1F;
      sr += (r5 << 3) | (r5 >> 2);
      sg += (g6 << 2) | (g6 >> 4);
      sb += (b5 << 3) | (b5 >> 2);
      n++;
    }
  }
  esp_camera_fb_return(fb);

  if (!n) {
    Serial.println("capture FAILED");
    digitalWrite(LED_PIN, LOW);
    return;
  }
  char hex[8];
  snprintf(hex, sizeof(hex), "#%02X%02X%02X",
           (unsigned)(sr / n), (unsigned)(sg / n), (unsigned)(sb / n));
  Serial.printf("fresh frame: %s  (%u px, grab %u ms, total %u ms)\n",
                hex, n, (unsigned)grabMs, (unsigned)(millis() - t0));
  digitalWrite(LED_PIN, LOW);
}
