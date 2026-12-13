/* step 5a — isolated bring-up for the on-board LCD + LED hue slots + IO43 diagnostic.
   No camera, no WiFi: upload this first to verify the screen, the stick wiring
   and the external shutter button before the full capture firmware (step 5b).

   Serial monitor (115200) prints, once per second:
     io43 diag: level=X   cdc=Y
   - level should read 1 at rest (pull-up) and 0 while the external shutter
     (IO43 -> GND) is held down.
   - cdc = ARDUINO_USB_CDC_ON_BOOT. On the ESP32-S3 GPIO43 is the default
     UART0 TX pin: if cdc=0, Serial drives IO43 high (U0TXD) and fights the
     button — that is the leading suspect for "BOOT works, external shutter
     does not". See the step 5a check notes. */
#include <Arduino_GFX_Library.h>
#include <Adafruit_NeoPixel.h>

#define FW_BUILD __DATE__ " " __TIME__

/* Waveshare ESP32-S3-Touch-LCD-2 (from the vendor 02_gfx_helloworld demo) */
#define LCD_SCLK 39
#define LCD_MOSI 38
#define LCD_MISO 40
#define LCD_DC   42
#define LCD_CS   45
#define LCD_RST  -1
#define LCD_BL   1

/* unchanged from step 4 */
#define SHUTTER_PIN 0          // onboard BOOT button (backup shutter)
#define EXT_SHUTTER_PIN 43     // header IO43, shutter button to GND
#define NEO_PIN     18         // header IO18, WS2812B stick data
#define NUM_LEDS    8
#define LED_CAP     40

Arduino_DataBus *bus = new Arduino_ESP32SPI(LCD_DC, LCD_CS, LCD_SCLK, LCD_MOSI, LCD_MISO);
Arduino_GFX *gfx = new Arduino_ST7789(bus, LCD_RST, 1 /* rotation */, true /* IPS */, 240, 320);

static Adafruit_NeoPixel strip(NUM_LEDS, NEO_PIN, NEO_GRB + NEO_KHZ800);

static void showAll(uint8_t r, uint8_t g, uint8_t b) {
  for (int i = 0; i < NUM_LEDS; i++) strip.setPixelColor(i, strip.Color(r, g, b));
  strip.show();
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
  delay(1200);
  Serial.println();
  Serial.printf("step 5a LCD/LED/IO43 diagnostic, build %s\n", FW_BUILD);
  Serial.printf("USB CDC on boot: %d (1 = Serial over USB, IO43 free; 0 = UART0 on IO43/IO44)\n",
                (int)ARDUINO_USB_CDC_ON_BOOT);

  if (!gfx->begin(80000000)) {
    Serial.println("LCD begin FAILED");
  } else {
    gfx->fillScreen(RGB565(236, 229, 216));
    /* quadrants: expect red | green / blue | white, text readable on white */
    gfx->fillRect(0, 0, 120, 160, RGB565(224, 32, 32));
    gfx->fillRect(120, 0, 120, 160, RGB565(24, 192, 48));
    gfx->fillRect(0, 160, 120, 160, RGB565(32, 48, 224));
    gfx->fillRect(120, 160, 120, 160, RGB565(250, 248, 244));
    gfx->setTextSize(3);
    gfx->setTextColor(RGB565(20, 20, 20), RGB565(250, 248, 244));
    gfx->setCursor(128, 230);
    gfx->println("LCD OK");
    gfx->setTextSize(2);
    gfx->setCursor(4, 4);
    gfx->setTextColor(RGB565(255, 255, 255), RGB565(224, 32, 32));
    gfx->println("step5a");
    Serial.println("LCD pattern drawn");
  }

  /* one-shot LED sweep: walks one lit LED across positions 0..7 */
  const uint8_t sweep[8][3] = {
    {224, 32, 32},   // 0 red
    {224, 128, 16},  // 1 orange
    {224, 208, 16},  // 2 yellow
    {24, 192, 48},   // 3 green
    {16, 208, 208},  // 4 cyan
    {24, 64, 224},   // 5 blue
    {136, 44, 224},  // 6 violet
    {220, 220, 220}  // 7 very low saturation (greys/whites)
  };
  Serial.println("LED sweep: one LED at a time, positions 0..7, two rounds");
  for (int round = 0; round < 2; round++) {
    for (int i = 0; i < NUM_LEDS; i++) {
      showAll(0, 0, 0);
      strip.setPixelColor(i, strip.Color(sweep[i][0], sweep[i][1], sweep[i][2]));
      strip.show();
      Serial.printf("LED %d r=%d g=%d b=%d\n", i, sweep[i][0], sweep[i][1], sweep[i][2]);
      delay(280);
    }
  }
  showAll(0, 0, 0);
  Serial.println("LED sweep done. Watch the io43 lines, then press the external shutter.");
}

void loop() {
  static uint32_t last = 0;
  if (millis() - last >= 1000) {
    last = millis();
    Serial.printf("io43 diag: level=%d  boot(IO0)=%d  cdc=%d\n",
                  digitalRead(EXT_SHUTTER_PIN), digitalRead(SHUTTER_PIN),
                  (int)ARDUINO_USB_CDC_ON_BOOT);
  }
  /* BOOT press gives visible feedback on the stick (IO43 is read-only here) */
  if (digitalRead(SHUTTER_PIN) == LOW) {
    strip.setPixelColor(0, strip.Color(60, 60, 60));
    strip.show();
    while (digitalRead(SHUTTER_PIN) == LOW) delay(10);
    strip.setPixelColor(0, 0);
    strip.show();
  }
  delay(5);
}
