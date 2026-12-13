#include <WiFi.h>
#include "secrets.h"

static const char *stName(int s) {
  switch (s) {
    case WL_IDLE_STATUS: return "IDLE";
    case WL_NO_SSID_AVAIL: return "NO_SSID_AVAIL";
    case WL_SCAN_COMPLETED: return "SCAN_COMPLETED";
    case WL_CONNECTED: return "CONNECTED";
    case WL_CONNECT_FAILED: return "CONNECT_FAILED";
    case WL_CONNECTION_LOST: return "CONNECTION_LOST";
    case WL_DISCONNECTED: return "DISCONNECTED";
#ifdef WL_WRONG_PASSWORD
    case WL_WRONG_PASSWORD: return "WRONG_PASSWORD";
#endif
    default: return "OTHER";
  }
}

void setup() {
  Serial.begin(115200);
  delay(2500);
  Serial.println();
  Serial.printf("joining \"%s\" (30s, printing status changes)...\n", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  int last = -99;
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 30000) {
    int s = WiFi.status();
    if (s != last) {
      Serial.printf("  t=%lus status %d %s\n", (unsigned long)((millis() - t0) / 1000), s, stName(s));
      last = s;
    }
    delay(100);
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("CONNECTED, IP ");
    Serial.println(WiFi.localIP());
    Serial.print("gateway ");
    Serial.println(WiFi.gatewayIP());
  } else {
    Serial.printf("FAILED after 30s, final status %d %s\n", WiFi.status(), stName(WiFi.status()));
  }
}

void loop() {
  delay(5000);
  Serial.printf("status %d %s\n", WiFi.status(), stName(WiFi.status()));
}
