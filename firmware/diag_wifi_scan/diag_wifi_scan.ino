#include <WiFi.h>

void setup() {
  Serial.begin(115200);
  delay(2500);
  Serial.println();
  Serial.println("WiFi scan (10s, rescan every 15s)...");
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
}

void loop() {
  int n = WiFi.scanNetworks();
  Serial.printf("---- scan: %d networks ----\n", n);
  for (int i = 0; i < n; i++) {
    Serial.printf("  %-24s ch%2d %d dBm %s\n",
                  WiFi.SSID(i).c_str(),
                  WiFi.channel(i),
                  WiFi.RSSI(i),
                  WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "open" : "secured");
  }
  delay(15000);
}
