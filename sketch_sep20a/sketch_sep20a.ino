/*
  ESP32-S3 (N16R8) -> HiveMQ Cloud (TLS)
  Mode: LOG ONLY on command (no GPIO control)

  Topics:
   - Retained status:  jira/dev/<chip-id>/status
   - Telemetry 5s:    jira/dev/<chip-id>/telemetry
   - Command (LED):   jira/dev/<chip-id>/cmd/led
   - ACK:             jira/dev/<chip-id>/ack
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>

// ================== USER CONFIG ==================
const char* WIFI_SSID  = "chira";
const char* WIFI_PASS  = "12345678";

const char* MQTT_HOST  = "cef955d7bd024bac9fdbc391ecb7c2b0.s1.eu.hivemq.cloud";
const uint16_t MQTT_PORT = 8883; // TLS
const char* MQTT_USER  = "ESP32S3";
const char* MQTT_PASSW = "Aun22062549";

// ทดสอบเร็ว (ไม่ตรวจ CA) — ใช้ setCACert เมื่อขึ้น production
#define MQTT_TLS_INSECURE true
// หากใช้ CA จริง ให้ตั้งเป็น false และใส่ Root CA เต็มในตัวแปรด้านล่าง
static const char ISRG_ROOT_X1[] PROGMEM = R"PEM(
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAK0sH4mZ9zc3rroWAt4EHz0wDQYJKoZIhvcNAQELBQAw
TjELMAkGA1UEBhMCVVMxHjAcBgNVBAoTFUxlZXQncyBFbmNyeXB0IEF1dGhvcml0
eTEhMB8GA1UEAxMYTEUgUlNBIElTRUcgUm9vdCBYMSBDQTAeFw0xNTA2MDQxOTQ4
MDBaFw00MDA2MDQxOTQ4MDBaME4xCzAJBgNVBAYTAlVTMR4wHAYDVQQKExVMZWV0
J3MgRW5jcnlwdCBBdXRob3JpdHkxITAfBgNVBAMTGUxFIFJTQSBJU0VHIHJvb3Qg
WDEgQ0EwggIiMA0GCSqGSIb3DQEBAQUAA4ICDwAwggIKAoICAQCzK0s0uQ6V8Gwc
a3bT4s5p5rJrj2gZkVq8w7w3c8t5cH0y0g3P0h3C1iW2H9a2P6mK9Xq6wG0bZC6c
o0q7m6Z0t8f6E6Xo9WQ6Ybqk2qZgk0Qn0Ff3fN2F3w8wqQX8Tn0C6f6Xxq5qYw7W
F8u6i7O6b9n2nJ1R8yKk2WQ2jvQ3v5pS7o9z5k9LbJHk3I6qJg1yO7Gg+qv7uR0Q
bGg8mqm2nqv0cY4f1lP1E0T2Fq6e3vJ0Yzv4lG2o2nQfN4RkS3o7c8l7w6p3m5r8
fM5pnGvJ2V2l5t3g2cX5k2x3bE1kG1y3v9mE5bQ3gH0r7l9aS0p3k4q5m6n7o8p9
L2m1n0o9p8q7r6s5t4u3v2w1x0y9z8y7x6w5v4u3t2s1r0q9p8o7n6m5l4k3j2i1
fQIDAQABo0IwQDAOBgNVHQ8BAf8EBAMCAQYwDwYDVR0TAQH/BAUwAwEB/zAdBgNV
HQ4EFgQUK8x7x2G7mOQp3n2uWQZy0aQw8Z4wDQYJKoZIhvcNAQELBQADggIBAJ3L
cP1b3dS2u+3Z6Xk0gYFq6Oq3n1e6Cq8JkH2O0mZq3k1h6VZ5dYkQ6oH7j5f8w+3v
8u3O6bYkJfUoYk0m+fKf1e0o3p8u3rGf1X2x7o9f5c8b7d6e5f4g3h2i1j0k9l8m
7n6o5p4q3r2s1t0u9v8w7x6y5z4A9BvFQfQpN8x
-----END CERTIFICATE-----
)PEM";

// ================== GLOBALS ==================
WiFiClientSecure tls;
PubSubClient mqtt(tls);

String DEV_ID, BASE, T_STATUS, T_TELE, T_CMD_LED, T_ACK;

unsigned long lastTele = 0;
unsigned long backoffMs = 500;

// ================== HELPERS ==================
String chipIdHex() {
  uint64_t id = ESP.getEfuseMac();
  char buf[17];
  snprintf(buf, sizeof(buf), "%04X%08X", (uint16_t)(id >> 32), (uint32_t)id);
  return String(buf);
}

void logWiFi() {
  Serial.print("[WiFi] IP: "); Serial.println(WiFi.localIP());
  Serial.print("[WiFi] RSSI: "); Serial.println(WiFi.RSSI());
}

void mqttPublishStatus(bool online) {
  String payload = String("{\"online\":") + (online ? "true" : "false") +
                   ",\"ip\":\"" + WiFi.localIP().toString() +
                   "\",\"rssi\":" + String(WiFi.RSSI()) + "}";
  mqtt.publish(T_STATUS.c_str(), payload.c_str(), true); // retained
  Serial.println(String("[MQTT] PUB status ")+payload);
}

// ================== MQTT CALLBACK ==================
void mqttCallback(char* topic, byte* payload, unsigned int len) {
  String msg; msg.reserve(len);
  for (unsigned i=0;i<len;i++) msg += (char)payload[i];
  msg.trim();

  Serial.printf("[MQTT] RX topic=%s payload=%s\n", topic, msg.c_str());

  // แค่ “แสดงข้อความการทำงาน” ตามที่ขอ
  // แยก channel จาก topic: jira/dev/<chip-id>/cmd/<channel>
  String t = String(topic);
  int lastSlash = t.lastIndexOf('/');
  String channel = (lastSlash >= 0) ? t.substring(lastSlash + 1) : "(unknown)";

  Serial.printf("[EXEC] channel=%s action=%s (log only)\n", channel.c_str(), msg.c_str());

  // ส่ง ACK กลับไปบอกว่ารับแล้ว
  String ack = String("{\"cmd\":\"") + channel + "\",\"received\":true,\"echo\":\"" + msg + "\"}";
  mqtt.publish(T_ACK.c_str(), ack.c_str(), false);
  Serial.println(String("[MQTT] ACK ")+ack);
}


// ================== WIFI / MQTT CONNECT ==================
void wifiConnect() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("[WiFi] Connecting to %s", WIFI_SSID);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis()-t0 < 15000) {
    Serial.print(".");
    delay(400);
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] Connected ✅");
    logWiFi();
  } else {
    Serial.println("\n[WiFi] Failed ❌");
  }
}

bool mqttConnect() {
  String clientId = "jira-esp32s3-" + DEV_ID;
  Serial.printf("[MQTT] Connecting to %s:%u ...\n", MQTT_HOST, MQTT_PORT);
  bool ok = mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASSW,
                         T_STATUS.c_str(), 1, true, "{\"online\":false}");
  if (ok) {
    Serial.println("[MQTT] Connected ✅");
    mqtt.setCallback(mqttCallback);
    mqtt.subscribe(T_CMD_LED.c_str(), 1);
    mqttPublishStatus(true);
    backoffMs = 500;
  } else {
    Serial.printf("[MQTT] Connect failed rc=%d\n", mqtt.state());
  }
  return ok;
}

void ensureConnected() {
  if (WiFi.status() != WL_CONNECTED) wifiConnect();
  if (!mqtt.connected()) {
    if (!mqttConnect()) {
      Serial.printf("[SYS] Retry in %lums\n", backoffMs);
      delay(backoffMs);
      backoffMs = min<unsigned long>(backoffMs*2, 10000);
    }
  }
}


// ================== SENSOR SIM (mock) ==================
// ใช้สุ่มแบบปลอดภัยใน ESP32
static inline float frand(float a, float b) {
  return a + (float)(esp_random() / (float)UINT32_MAX) * (b - a);
}

// โครงข้อมูลสถานะจำลอง
struct SimEnv {
  float soil = 45.0f;   // % ความชื้นดิน
  float humid = 60.0f;  // %RH
  float temp = 30.0f;   // °C
  float lux  = 2000.0f; // lux
  // ควบคุมความแรงของ noise/ดริฟต์
  float nSoil  = 1.2f;
  float nHumid = 1.0f;
  float nTemp  = 0.25f;
  float nLux   = 80.0f;
  float driftSoil  = -0.02f; // ดินจะแห้งช้าลง
  float driftHumid =  0.00f;
  float driftTemp  =  0.00f;
  float driftLux   =  0.00f;
} gSim;

// อัปเดตค่าเซนเซอร์จำลอง (เรียกทุกครั้งที่เตรียมจะส่ง telemetry)
void simStep() {
  // เพิ่ม/ลดแบบสุ่มเล็กน้อย + ดริฟต์ช้า ๆ
  gSim.soil  += frand(-gSim.nSoil,  gSim.nSoil)  + gSim.driftSoil;
  gSim.humid += frand(-gSim.nHumid, gSim.nHumid) + gSim.driftHumid;
  gSim.temp  += frand(-gSim.nTemp,  gSim.nTemp)  + gSim.driftTemp;
  gSim.lux   += frand(-gSim.nLux,   gSim.nLux)   + gSim.driftLux;

  // จำกัดช่วงค่าที่สมเหตุผล
  gSim.soil  = constrain(gSim.soil,  0.0f, 100.0f);
  gSim.humid = constrain(gSim.humid, 15.0f, 95.0f);
  gSim.temp  = constrain(gSim.temp,  15.0f, 45.0f);
  gSim.lux   = constrain(gSim.lux,   0.0f,  120000.0f);
}

// สร้าง JSON telemetry รวม mock + ค่า system (uptime/heap/RSSI)
String buildTelemetryJson() {
  simStep();
  String s;
  s.reserve(160);
  s  = "{";
  s += "\"uptime_ms\":"+ String(millis());
  s += ",\"heap\":"     + String(ESP.getFreeHeap());
  s += ",\"rssi\":"     + String(WiFi.RSSI());
  s += ",\"soil\":"     + String(gSim.soil, 1);    // % ดิน
  s += ",\"humid\":"    + String(gSim.humid, 1);   // %RH
  s += ",\"temp\":"     + String(gSim.temp, 1);    // °C
  s += ",\"lux\":"      + String((uint32_t)gSim.lux); // lux (ปัดเป็นจำนวนเต็ม)
  s += "}";
  return s;
}

// ================== SETUP / LOOP ==================
void setup() {
  Serial.begin(115200);
  delay(300);

  DEV_ID = chipIdHex();
  BASE   = "jira/dev/" + DEV_ID + "/";
  T_STATUS = BASE + "status";
  T_TELE   = BASE + "telemetry";
  T_CMD_LED= BASE + "cmd/#";
  T_ACK    = BASE + "ack";

  Serial.println("========== BOOT ==========");
  Serial.printf("[SYS] DEV_ID: %s\n", DEV_ID.c_str());

  wifiConnect();

  // TLS
#if MQTT_TLS_INSECURE
  tls.setInsecure(); // ทดสอบง่าย
#else
  tls.setCACert(ISRG_ROOT_X1); // ใช้ CA จริงเมื่อพร้อม
#endif

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  ensureConnected();
}

void loop() {
  ensureConnected();
  if (mqtt.connected()) mqtt.loop();

  // ส่ง telemetry ทุก 5 วิ (ไว้ดูใน Dashboard)
  if (mqtt.connected() && millis() - lastTele > 5000) { 
    lastTele = millis();

    // ใช้ฟังก์ชัน buildTelemetryJson() ที่เราเขียนไว้
    String payload = buildTelemetryJson();
    mqtt.publish(T_TELE.c_str(), payload.c_str(), false);

    // Debug ถ้าต้องการดูใน Serial
    Serial.println(String("[MQTT] PUB tele ")+payload);
  }

  delay(10);
}

