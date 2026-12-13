#include "esp_camera.h"
#include <WiFi.h>
#include <HTTPClient.h>
#include "secrets.h"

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

static void rgb565To888(const uint8_t *src, size_t srcLen, uint8_t *dst, int w, int h) {
  size_t px = (size_t)w * h;
  size_t avail = srcLen / 2;
  if (avail > px) avail = px;
  for (size_t i = 0; i < px; i++) {
    uint16_t p = 0;
    if (i < avail) p = (uint16_t)(src[i * 2] | ((uint16_t)src[i * 2 + 1] << 8));
    uint32_t r5 = (p >> 11) & 0x1F, g6 = (p >> 5) & 0x3F, b5 = p & 0x1F;
    dst[i * 3]     = (uint8_t)((r5 << 3) | (r5 >> 2));
    dst[i * 3 + 1] = (uint8_t)((g6 << 2) | (g6 >> 4));
    dst[i * 3 + 2] = (uint8_t)((b5 << 3) | (b5 >> 2));
  }
}

static IPAddress serverIP;
static bool serverResolved = false;
static uint8_t *rgb888 = NULL;

static void blink(int times, int ms) {
  for (int i = 0; i < times; i++) {
    digitalWrite(LED_PIN, HIGH);
    delay(ms);
    digitalWrite(LED_PIN, LOW);
    delay(ms);
  }
}

static void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("WiFi: connecting to \"%s\"", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 25000) {
    delay(250);
    Serial.print('.');
    digitalWrite(LED_PIN, !digitalRead(LED_PIN));
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("WiFi: connected, IP ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("WiFi: FAILED (check SSID/password, and that the network is 2.4GHz)");
    blink(5, 80);
  }
}

static void resolveServer() {
  if (serverResolved) return;
  Serial.printf("mDNS: resolving %s ... ", SERVER_HOST);
  if (WiFi.hostByName(SERVER_HOST, serverIP)) {
    Serial.println(serverIP.toString());
    serverResolved = true;
  } else if (strlen(SERVER_IP_FALLBACK)) {
    Serial.println("FAILED, using fallback IP");
    serverIP.fromString(SERVER_IP_FALLBACK);
    serverResolved = true;
  } else {
    Serial.println("FAILED and no fallback set");
  }
}

static bool captureAverage(char *hex, size_t hexLen) {
  if (!rgb888) return false;
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) return false;
  int w = fb->width, h = fb->height;
  rgb565To888(fb->buf, fb->len, rgb888, w, h);
  esp_camera_fb_return(fb);
  int x0 = w / 3, x1 = 2 * w / 3;
  int y0 = h / 3, y1 = 2 * h / 3;
  uint64_t sr = 0, sg = 0, sb = 0;
  uint32_t n = 0;
  for (int y = y0; y < y1; y++) {
    const uint8_t *row = rgb888 + (size_t)y * w * 3;
    for (int x = x0; x < x1; x++) {
      const uint8_t *p = row + (size_t)x * 3;
      sr += p[0];
      sg += p[1];
      sb += p[2];
      n++;
    }
  }
  if (!n) return false;
  snprintf(hex, hexLen, "#%02X%02X%02X",
           (unsigned)(sr / n), (unsigned)(sg / n), (unsigned)(sb / n));
  return true;
}

static void postCapture(const char *hex) {
  connectWiFi();
  if (WiFi.status() != WL_CONNECTED) return;
  resolveServer();
  if (!serverResolved) return;

  char body[64];
  snprintf(body, sizeof(body), "{\"hex\":\"%s\",\"source\":\"device\"}", hex);

  WiFiClient client;
  HTTPClient http;
  String url = "http://" + serverIP.toString() + ":" + SERVER_PORT + "/api/capture";
  if (!http.begin(client, url)) {
    Serial.println("POST: bad url");
    blink(4, 80);
    return;
  }
  http.addHeader("Content-Type", "application/json");
  Serial.printf("POST %s %s ... ", url.c_str(), body);
  digitalWrite(LED_PIN, HIGH);
  int code = http.POST(body);
  digitalWrite(LED_PIN, LOW);
  if (code > 0) {
    String resp = http.getString();
    Serial.printf("HTTP %d\n", code);
    Serial.println(resp.substring(0, 240));
    blink(code == 200 ? 2 : 4, 120);
  } else {
    Serial.printf("FAILED (%s)\n", HTTPClient::errorToString(code).c_str());
    blink(4, 80);
  }
  http.end();
}

void setup() {
  pinMode(SHUTTER_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(115200);
  delay(1500);
  Serial.println();
  Serial.println("XIAO ESP32-S3 colour capture - step 3 (WiFi + POST)");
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
  rgb888 = (uint8_t *)ps_malloc((size_t)320 * 240 * 3);
  if (!rgb888) rgb888 = (uint8_t *)malloc((size_t)320 * 240 * 3);
  Serial.println("warming up auto exposure / white balance");
  for (int i = 0; i < 5; i++) {
    flushFrames(1);
    delay(100);
  }
  connectWiFi();
  resolveServer();
  Serial.println("press BOOT to capture + send");
}

void loop() {
  static uint32_t lastPress = 0;
  if (digitalRead(SHUTTER_PIN) != LOW || millis() - lastPress < 600) return;
  lastPress = millis();

  char hex[8];
  flushFrames(1);
  digitalWrite(LED_PIN, HIGH);
  uint32_t t0 = millis();
  bool ok = captureAverage(hex, sizeof(hex));
  uint32_t grabMs = millis() - t0;
  digitalWrite(LED_PIN, LOW);
  if (!ok) {
    Serial.println("capture FAILED");
    blink(3, 80);
    return;
  }
  Serial.printf("fresh frame: %s  (grab %u ms)\n", hex, (unsigned)grabMs);
  postCapture(hex);
}
