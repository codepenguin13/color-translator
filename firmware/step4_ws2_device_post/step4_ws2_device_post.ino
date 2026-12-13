#include "esp_camera.h"
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include "img_converters.h"
#include <Adafruit_NeoPixel.h>
#include <HTTPClient.h>
#include "secrets.h"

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

#define SHUTTER_PIN 0          // onboard BOOT button (second shutter)
#define EXT_SHUTTER_PIN 43     // header IO43, shutter button to GND
#define NEO_PIN     18         // header IO18, WS2812B stick data
#define NUM_LEDS    8
#define LED_CAP     40         // brightness cap 0-255

static Adafruit_NeoPixel strip(NUM_LEDS, NEO_PIN, NEO_GRB + NEO_KHZ800);

static void showAll(uint8_t r, uint8_t g, uint8_t b) {
  for (int i = 0; i < NUM_LEDS; i++) strip.setPixelColor(i, strip.Color(r, g, b));
  strip.show();
}

static void blinkStick(uint8_t r, uint8_t g, uint8_t b, int times, int ms) {
  for (int i = 0; i < times; i++) {
    showAll(r, g, b);
    delay(ms);
    showAll(0, 0, 0);
    delay(ms);
  }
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
    if (i < avail) p = (uint16_t)(((uint16_t)src[i * 2] << 8) | src[i * 2 + 1]);
    uint32_t r5 = (p >> 11) & 0x1F, g6 = (p >> 5) & 0x3F, b5 = p & 0x1F;
    dst[i * 3]     = (uint8_t)((r5 << 3) | (r5 >> 2));
    dst[i * 3 + 1] = (uint8_t)((g6 << 2) | (g6 >> 4));
    dst[i * 3 + 2] = (uint8_t)((b5 << 3) | (b5 >> 2));
  }
}

static WebServer server(80);
static uint8_t *rgb888 = NULL;
static int frameW = 0, frameH = 0;
static uint8_t *lastJpeg = NULL;
static size_t lastJpegLen = 0;
static char lastHex[8] = "#000000";
static char domHex[8] = "#000000";
static int lastR = 0, lastG = 0, lastB = 0;
static int domR = 0, domG = 0, domB = 0;
static uint32_t lastGrabMs = 0, captureSeq = 0;
static char lastSrc[8] = "boot";
static char selfTest[96] = "not run";

static uint32_t bucketCnt[512];
static uint32_t bucketSumR[512];
static uint32_t bucketSumG[512];
static uint32_t bucketSumB[512];

static void conversionSelfTest() {
  const uint8_t src[8] = {0xF8, 0x00, 0x00, 0x1F, 0x07, 0xE0, 0xFF, 0xFF};
  uint8_t out[12];
  rgb565To888(src, 8, out, 2, 2);
  snprintf(selfTest, sizeof(selfTest),
           "F800>%02X%02X%02X 001F>%02X%02X%02X 07E0>%02X%02X%02X FFFF>%02X%02X%02X",
           out[0], out[1], out[2], out[3], out[4], out[5],
           out[6], out[7], out[8], out[9], out[10], out[11]);
  Serial.printf("RGB565 self-test: %s\n", selfTest);
  Serial.println("RGB565 ideal:      F800>FF0000 001F>0000FF 07E0>00FF00 FFFF>FFFFFF");
}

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
  int x0 = frameW / 3 + 8, x1 = 2 * frameW / 3 - 8;
  int y0 = frameH / 3 + 8, y1 = 2 * frameH / 3 - 8;
  for (int t = 2; t <= 5; t++) {
    drawHLine565(img, y0 - t, x0 - 5, x1 + 5, 0xFFFF);
    drawHLine565(img, y1 - 1 + t, x0 - 5, x1 + 5, 0xFFFF);
    drawVLine565(img, x0 - t, y0 - 5, y1 + 5, 0xFFFF);
    drawVLine565(img, x1 - 1 + t, y0 - 5, y1 + 5, 0xFFFF);
  }
  drawHLine565(img, y0 - 6, x0 - 6, x1 + 6, 0x0000);
  drawHLine565(img, y1 + 5, x0 - 6, x1 + 6, 0x0000);
  drawVLine565(img, x0 - 6, y0 - 6, y1 + 6, 0x0000);
  drawVLine565(img, x1 + 5, y0 - 6, y1 + 6, 0x0000);
}

static void computeStats() {
  int w = frameW, h = frameH;
  int x0 = w / 3 + 8, x1 = 2 * w / 3 - 8;
  int y0 = h / 3 + 8, y1 = 2 * h / 3 - 8;
  uint64_t sr = 0, sg = 0, sb = 0;
  uint32_t n = 0;
  memset(bucketCnt, 0, sizeof(bucketCnt));
  memset(bucketSumR, 0, sizeof(bucketSumR));
  memset(bucketSumG, 0, sizeof(bucketSumG));
  memset(bucketSumB, 0, sizeof(bucketSumB));
  for (int y = y0; y < y1; y++) {
    const uint8_t *row = rgb888 + (size_t)y * w * 3;
    for (int x = x0; x < x1; x++) {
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
  snprintf(domHex, sizeof(domHex), "#%02X%02X%02X", domR, domG, domB);
}

static bool doCapture(const char *src) {
  if (!rgb888) return false;
  flushFrames(1);
  showAll(255, 255, 255);  // camera-style white flash (dimmed by LED_CAP)
  delay(50);               // let the flash light the scene before the grab
  uint32_t t0 = millis();
  camera_fb_t *fb = esp_camera_fb_get();
  lastGrabMs = millis() - t0;
  if (!fb) {
    Serial.println("capture FAILED");
    blinkStick(255, 0, 0, 2, 60);
    return false;
  }
  int w = fb->width, h = fb->height;
  frameW = w;
  frameH = h;
  rgb565To888(fb->buf, fb->len, rgb888, w, h);
  computeStats();
  drawSamplingBox565((uint16_t *)fb->buf);

  if (lastJpeg) free(lastJpeg);
  lastJpeg = NULL;
  lastJpegLen = 0;
  bool encoded = fmt2jpg(fb->buf, fb->len, w, h, PIXFORMAT_RGB565, 12,
                         &lastJpeg, &lastJpegLen);
  esp_camera_fb_return(fb);
  if (!encoded || !lastJpeg) {
    Serial.println("jpeg encode FAILED");
    blinkStick(255, 0, 0, 2, 60);
    return false;
  }
  captureSeq++;
  strncpy(lastSrc, src, sizeof(lastSrc) - 1);
  lastSrc[sizeof(lastSrc) - 1] = 0;
  Serial.printf("capture #%u (%s): avg %s dominant %s (grab %u ms)\n",
                (unsigned)captureSeq, src, lastHex, domHex, (unsigned)lastGrabMs);
  showAll(domR, domG, domB);  // all 8 LEDs in the captured dominant colour
  return true;
}

static void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("WiFi: connecting to \"%s\"", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  uint32_t t0 = millis();
  bool lit = false;
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 25000) {
    delay(250);
    Serial.print('.');
    lit = !lit;
    showAll(lit ? 60 : 0, lit ? 60 : 0, lit ? 60 : 0);  // dim white heartbeat
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("WiFi: connected, IP ");
    Serial.println(WiFi.localIP());
    showAll(0, 0, 0);
  } else {
    Serial.println("WiFi: FAILED (check SSID/password, network must be 2.4GHz)");
    blinkStick(255, 0, 0, 4, 80);
  }
}

static IPAddress serverIP;
static bool serverResolved = false;

static void resolveServer() {
  IPAddress ip;
  Serial.printf("mDNS: resolving %s ... ", SERVER_HOST);
  ip = MDNS.queryHost(SERVER_HOST, 2500);
  if ((uint32_t)ip != 0) {
    serverIP = ip;
    serverResolved = true;
    Serial.println(serverIP.toString());
    return;
  }
  Serial.print("queryHost failed, hostByName ... ");
  if (WiFi.hostByName(SERVER_HOST, ip) == 1 && (uint32_t)ip != 0) {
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

static bool postToIP(const IPAddress &ip, const char *body) {
  WiFiClient client;
  HTTPClient http;
  String url = "http://" + ip.toString() + ":" + SERVER_PORT + "/api/capture";
  if (!http.begin(client, url)) {
    Serial.println("POST: bad url");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.setConnectTimeout(4000);
  http.setTimeout(6000);
  Serial.printf("POST %s %s ... ", url.c_str(), body);
  int code = http.POST(body);
  http.end();
  if (code > 0) {
    Serial.printf("HTTP %d\n", code);
    return code == 200;
  }
  Serial.printf("FAILED (%s)\n", HTTPClient::errorToString(code).c_str());
  return false;
}

static void postCapture(const char *hex) {
  connectWiFi();
  if (WiFi.status() != WL_CONNECTED) {
    blinkStick(255, 0, 0, 4, 80);
    return;
  }
  if (!serverResolved) resolveServer();
  if (!serverResolved) {
    blinkStick(255, 0, 0, 4, 80);
    return;
  }

  char body[64];
  snprintf(body, sizeof(body), "{\"hex\":\"%s\",\"source\":\"device\"}", hex);

  bool ok = postToIP(serverIP, body);
  IPAddress fallback;
  bool hasFb = strlen(SERVER_IP_FALLBACK) > 0 && fallback.fromString(SERVER_IP_FALLBACK);
  if (!ok && hasFb && fallback != serverIP) {
    Serial.println("POST: retrying via fallback IP");
    ok = postToIP(fallback, body);
  }
  if (ok) {
    blinkStick(0, 255, 0, 2, 120);
  } else {
    serverResolved = false;  // force a fresh .local resolve on the next press
    blinkStick(255, 0, 0, 4, 80);
  }
}

static void handleRoot() {
  sensor_t *s = esp_camera_sensor_get();
  char buf[2400];
  snprintf(buf, sizeof(buf),
    "<!doctype html><html><head><meta charset='utf-8'>"
    "<title>matcam debug</title><style>"
    "body{font-family:monospace;background:#14141a;color:#e8e8e8;margin:16px}"
    "img{width:480px;image-rendering:pixelated;border:1px solid #333}"
    ".sw{display:inline-block;width:96px;height:96px;border:2px solid #555;"
    "vertical-align:middle;margin-right:10px}"
    ".sw2{display:inline-block;width:48px;height:48px;border:2px solid #555;"
    "vertical-align:middle;margin-right:10px}"
    "a{color:#8cf}h3{margin:4px 0}small{color:#888}</style></head><body>"
    "<h3>Waveshare S3-TLCD-2 camera debug - build %s</h3>"
    "<p><img id='img' src='/frame?n=%u'></p>"
    "<p><span class='sw' id='sw1' style='background:%s'></span>"
    "dominant <b id='dtx'>%s</b> (R<span id='dR'>%d</span> "
    "G<span id='dG'>%d</span> B<span id='dB'>%d</span>) &nbsp;&nbsp;"
    "<span class='sw2' id='sw2' style='background:%s'></span>"
    "plain avg <span id='atx'>%s</span> (R<span id='aR'>%d</span> "
    "G<span id='aG'>%d</span> B<span id='aB'>%d</span>)</p>"
    "<p id='meta'>capture #%u from %s, grab %u ms</p>"
    "<p><a href='/capture'>[ capture now ]</a> or press BOOT / the shutter button</p>"
    "<p>AWB %s <a href='/s?k=awb'>(t)</a> | "
    "AWBg %s <a href='/s?k=awbgain'>(t)</a> | "
    "AEC %s <a href='/s?k=aec'>(t)</a> | "
    "AGC %s <a href='/s?k=agc'>(t)</a></p>"
    "<small>RGB565 self-test: %s<br>ideal: F800&gt;FF0000 001F&gt;0000FF 07E0&gt;00FF00 FFFF&gt;FFFFFF</small>"
    "<script>let last=%u;async function poll(){try{"
    "const r=await fetch('/state',{cache:'no-store'});const s=await r.json();"
    "if(s.seq!==last){last=s.seq;"
    "document.getElementById('img').src='/frame?n='+s.seq+'&t='+Date.now();"
    "document.getElementById('sw1').style.background=s.dom;"
    "document.getElementById('dtx').textContent=s.dom;"
    "document.getElementById('dR').textContent=s.domRGB[0];"
    "document.getElementById('dG').textContent=s.domRGB[1];"
    "document.getElementById('dB').textContent=s.domRGB[2];"
    "document.getElementById('sw2').style.background=s.avg;"
    "document.getElementById('atx').textContent=s.avg;"
    "document.getElementById('aR').textContent=s.avgRGB[0];"
    "document.getElementById('aG').textContent=s.avgRGB[1];"
    "document.getElementById('aB').textContent=s.avgRGB[2];"
    "document.getElementById('meta').textContent='capture #'+s.seq+' from '+s.src+', grab '+s.grab+' ms';"
    "}}catch(e){}}setInterval(poll,2000);</script>"
    "</body></html>",
    FW_BUILD, (unsigned)captureSeq,
    domHex, domHex, domR, domG, domB,
    lastHex, lastHex, lastR, lastG, lastB,
    (unsigned)captureSeq, lastSrc, (unsigned)lastGrabMs,
    s->status.awb ? "on" : "off",
    s->status.awb_gain ? "on" : "off",
    s->status.aec ? "on" : "off",
    s->status.agc ? "on" : "off",
    selfTest,
    (unsigned)captureSeq);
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

static void handleState() {
  sensor_t *s = esp_camera_sensor_get();
  char buf[400];
  snprintf(buf, sizeof(buf),
    "{\"seq\":%u,\"src\":\"%s\",\"grab\":%u,\"avg\":\"%s\",\"dom\":\"%s\","
    "\"avgRGB\":[%d,%d,%d],\"domRGB\":[%d,%d,%d],"
    "\"awb\":%d,\"awbgain\":%d,\"aec\":%d,\"agc\":%d}",
    (unsigned)captureSeq, lastSrc, (unsigned)lastGrabMs, lastHex, domHex,
    lastR, lastG, lastB, domR, domG, domB,
    (int)s->status.awb, (int)s->status.awb_gain,
    (int)s->status.aec, (int)s->status.agc);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", buf);
}

static void handleCapture() {
  doCapture("web");
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Location", "/");
  server.send(303);
}

static void handleSensor() {
  sensor_t *s = esp_camera_sensor_get();
  String k = server.arg("k");
  if (k == "awb") s->set_whitebal(s, !s->status.awb);
  else if (k == "awbgain") s->set_awb_gain(s, !s->status.awb_gain);
  else if (k == "aec") s->set_exposure_ctrl(s, !s->status.aec);
  else if (k == "agc") s->set_gain_ctrl(s, !s->status.agc);
  doCapture("web");
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Location", "/");
  server.send(303);
}

void setup() {
  pinMode(SHUTTER_PIN, INPUT_PULLUP);
  pinMode(EXT_SHUTTER_PIN, INPUT_PULLUP);
  strip.begin();
  strip.setBrightness(LED_CAP);
  strip.show();
  Serial.begin(115200);
  delay(1500);
  Serial.println();
  Serial.printf("Waveshare ESP32-S3-Touch-LCD-2 - step 4 (LEDs + device POST), build %s\n", FW_BUILD);
  Serial.printf("PSRAM: %s\n", psramFound() ? "found" : "NOT FOUND");
  conversionSelfTest();
  size_t rgbBytes = (size_t)320 * 240 * 3;
  rgb888 = (uint8_t *)ps_malloc(rgbBytes);
  if (!rgb888) rgb888 = (uint8_t *)malloc(rgbBytes);
  camera_config_t config = cameraConfig();
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("camera init FAILED 0x%02x - reseat the camera ribbon, then press RST\n", err);
    while (true) {
      showAll(255, 0, 0); delay(60);
      showAll(0, 0, 0);   delay(160);
    }
  }
  Serial.println("camera init OK");
  Serial.println("warming up auto exposure / white balance");
  for (int i = 0; i < 5; i++) {
    flushFrames(1);
    delay(100);
  }
  doCapture("boot");
  connectWiFi();
  if (MDNS.begin("matcam")) {
    MDNS.addService("http", "tcp", 80);
    Serial.println("mDNS: http://matcam.local");
  }
  resolveServer();
  server.on("/", handleRoot);
  server.on("/frame", handleFrame);
  server.on("/state", handleState);
  server.on("/capture", handleCapture);
  server.on("/s", handleSensor);
  server.begin();
  Serial.print("debug page: http://matcam.local/  or  http://");
  Serial.print(WiFi.localIP());
  Serial.println("/");
  Serial.printf("captures POST to http://%s:%d/api/capture (source \"device\")\n",
                SERVER_HOST, SERVER_PORT);
  Serial.println("press BOOT or the shutter button to capture + send");
}

void loop() {
  server.handleClient();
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
  if (doCapture("boot")) postCapture(domHex);
}
