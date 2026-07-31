/*
 * Eco-Breath: ESP32 Air Quality Monitor & Automatic Controller
 * 
 * Hardware Connections:
 * 1. DHT11 / DHT22 Sensor:
 *    - VCC -> ESP32 3.3V
 *    - GND -> ESP32 GND
 *    - DATA -> ESP32 GPIO 4
 * 2. MQ-135 Gas Sensor:
 *    - VCC -> ESP32 5V (or 3.3V, but 5V is recommended for sensitivity heater)
 *    - GND -> ESP32 GND
 *    - ANALOG OUT -> ESP32 GPIO 34 (ADC1)
 * 3. 2-Channel Relay Module (Active High or Low, customize below):
 *    - VCC -> ESP32 5V or 3.3V
 *    - GND -> ESP32 GND
 *    - IN1 (Exhaust Fan) -> ESP32 GPIO 26
 *    - IN2 (AC Aux Relay) -> ESP32 GPIO 25
 * 
 * Libraries Required (Install via Arduino Library Manager):
 * - DHT sensor library by Adafruit
 * - Adafruit Unified Sensor by Adafruit
 * - Firebase ESP32 Client by Mobizt (version 4.x.x recommended)
 */

#include <WiFi.h>
#include <FirebaseESP32.h>
#include <DHT.h>

// ======================== CONFIGURATION ========================
// 1. Wi-Fi Configuration
#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// 2. Firebase Database Credentials
// Host format: "your-project-id-default-rtdb.firebaseio.com" (Do not include "https://" or slashes)
#define FIREBASE_HOST "YOUR_PROJECT_ID-default-rtdb.firebaseio.com"
// Database Secret or Web API Key (Legacy Token)
#define FIREBASE_AUTH "YOUR_DATABASE_SECRET_OR_WEB_API_KEY"

// 3. Pin Assignments
#define DHTPIN 4          // DHT11 Sensor Pin
#define DHTTYPE DHT11     // DHT 11
#define MQ_PIN 34         // MQ-135 Gas Sensor Analog Pin
#define RELAY_PIN 25      // AC Relay Control Pin
#define FAN_PIN 26        // Exhaust Fan Control Pin
// ===============================================================

DHT dht(DHTPIN, DHTTYPE);
FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

unsigned long sendDataPrevMillis = 0;
const long updateInterval = 5000; // Push sensor data every 5 seconds (5000 ms)

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("Eco-Breath System Booting...");

  // Actuator pin configurations
  pinMode(RELAY_PIN, OUTPUT);
  pinMode(FAN_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, LOW); // Start with Relay OFF
  digitalWrite(FAN_PIN, LOW);   // Start with Fan OFF
  
  dht.begin();
  
  // Establish Wi-Fi Connection
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    Serial.print(".");
    delay(300);
  }
  Serial.println("\nWiFi Connected successfully.");
  Serial.print("IP Address: ");
  Serial.println(WiFi.localIP());

  // Connect to Firebase Realtime Database
  config.host = FIREBASE_HOST;
  config.signer.tokens.legacy_token = FIREBASE_AUTH;
  
  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);
  
  // Start Streaming Listener for automatic/remote controls from dashboard
  if (Firebase.RTDB.beginStream(&fbdo, "/controls")) {
    Serial.println("Firebase Listener stream connected.");
  } else {
    Serial.println("Firebase Listener stream failed: " + fbdo.errorReason());
  }
}

void loop() {
  // 1. Push Sensor Readings to Firebase database periodically
  if (millis() - sendDataPrevMillis > updateInterval || sendDataPrevMillis == 0) {
    sendDataPrevMillis = millis();
    
    float h = dht.readHumidity();
    float t = dht.readTemperature();
    int gasVal = analogRead(MQ_PIN);
    
    // Map to a 0 to 400 PPM scale.
    int aqi = map(gasVal, 0, 4095, 0, 400); 

    if (isnan(h) || isnan(t)) {
      Serial.println("Warning: Failed to read from DHT sensor!");
      return;
    }

    // Prepare JSON data packet
    FirebaseJson json;
    json.set("temperature", t);
    json.set("humidity", h);
    json.set("aqi", aqi);
    
    Serial.printf("Transmitting -> Temp: %.1f°C | Humi: %.0f%% | AQI: %d PPM\n", t, h, aqi);
    
    if (Firebase.RTDB.updateNode(&fbdo, "/sensor_data", &json)) {
      Serial.println("Firebase database upload success.");
    } else {
      Serial.println("Firebase upload failed: " + fbdo.errorReason());
    }
  }

  // 2. Poll streamed changes from the Firebase database
  if (Firebase.ready()) {
    if (Firebase.RTDB.readStream(&fbdo)) {
      if (fbdo.streamAvailable()) {
        String path = fbdo.dataPath();
        
        // Handle Fan controls change
        if (path == "/fan") {
          int fanState = fbdo.intData();
          digitalWrite(FAN_PIN, fanState == 1 ? HIGH : LOW);
          Serial.println("Exhaust Fan triggered state: " + String(fanState == 1 ? "ON" : "OFF"));
        } 
        
        // Handle Relay controls change
        else if (path == "/relay") {
          int relayState = fbdo.intData();
          digitalWrite(RELAY_PIN, relayState == 1 ? HIGH : LOW);
          Serial.println("AC Relay triggered state: " + String(relayState == 1 ? "ON" : "OFF"));
        }
      }
    }
  }
}
