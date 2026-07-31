import { firebaseService } from "./firebase-db.js";

// Global App State
const state = {
  aqi: 120,
  temperature: 26.5,
  humidity: 55,
  threshold: 150,
  fan: false,
  relay: false,
  isSimulating: true,
  historyData: {
    labels: ['10m ago', '8m ago', '6m ago', '4m ago', '2m ago', 'Now'],
    aqi: [95, 110, 105, 125, 130, 120],
    temp: [25.0, 25.4, 25.8, 26.1, 26.4, 26.5],
    humi: [60, 58, 57, 56, 55, 55]
  }
};

// ESP32 Arduino Sketch source code
const esp32SketchCode = `/*
 * Eco-Breath: ESP32 Air Quality Monitor & Automatic Controller
 * Libraries required:
 * - DHT sensor library by Adafruit
 * - Firebase ESP32 Client by Mobizt
 */

#include <WiFi.h>
#include <FirebaseESP32.h>
#include <DHT.h>

// 1. Wi-Fi Configuration
#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// 2. Firebase Database Credentials
#define FIREBASE_HOST "YOUR_PROJECT_ID-default-rtdb.firebaseio.com"
#define FIREBASE_AUTH "YOUR_DATABASE_SECRET_OR_WEB_API_KEY"

// 3. Pin Assignments
#define DHTPIN 4          // DHT11 Sensor Pin
#define DHTTYPE DHT11     // DHT 11
#define MQ_PIN 34         // MQ-135 Gas Sensor Analog Pin
#define RELAY_PIN 25      // AC Relay Control Pin
#define FAN_PIN 26        // Exhaust Fan Control Pin

DHT dht(DHTPIN, DHTTYPE);
FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

unsigned long sendDataPrevMillis = 0;
const long updateInterval = 5000; // Push sensor data every 5 seconds

void setup() {
  Serial.begin(115200);
  
  pinMode(RELAY_PIN, OUTPUT);
  pinMode(FAN_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, LOW); // Start with Relay OFF
  digitalWrite(FAN_PIN, LOW);   // Start with Fan OFF
  
  dht.begin();
  
  // Connect to WiFi
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connecting to Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) {
    Serial.print(".");
    delay(300);
  }
  Serial.println("\\nConnected successfully.");
  Serial.print("IP Address: ");
  Serial.println(WiFi.localIP());

  // Connect to Firebase
  config.host = FIREBASE_HOST;
  config.signer.tokens.legacy_token = FIREBASE_AUTH;
  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);
  
  // Stream listeners setup
  if (Firebase.RTDB.beginStream(&fbdo, "/controls")) {
    Serial.println("Firebase Listener Started.");
  } else {
    Serial.println("Firebase Listener Failed to Start: " + fbdo.errorReason());
  }
}

void loop() {
  // 1. Push Sensor Readings to Database periodically
  if (millis() - sendDataPrevMillis > updateInterval || sendDataPrevMillis == 0) {
    sendDataPrevMillis = millis();
    
    float h = dht.readHumidity();
    float t = dht.readTemperature();
    int gasVal = analogRead(MQ_PIN);
    
    // Map MQ-135 12-bit ADC value (0-4095) to 0-400 range for dashboard
    int aqi = map(gasVal, 0, 4095, 0, 400); 

    if (isnan(h) || isnan(t)) {
      Serial.println("Failed to read from DHT sensor!");
      return;
    }

    FirebaseJson sensors;
    sensors.set("temperature", t);
    sensors.set("humidity", h);
    sensors.set("aqi", aqi);
    
    Serial.printf("Temp: %.1fC | Humi: %.0f%% | AQI: %d PPM\\n", t, h, aqi);
    
    if (Firebase.RTDB.updateNode(&fbdo, "/sensor_data", &sensors)) {
      Serial.println("Firebase database updated.");
    } else {
      Serial.println("Update failed: " + fbdo.errorReason());
    }
  }

  // 2. Fetch/Handle commands streamed from Firebase in real time
  if (Firebase.ready()) {
    if (Firebase.RTDB.readStream(&fbdo)) {
      if (fbdo.streamAvailable()) {
        String path = fbdo.dataPath();
        if (path == "/fan") {
          int fanState = fbdo.intData();
          digitalWrite(FAN_PIN, fanState == 1 ? HIGH : LOW);
          Serial.println("Fan Triggered: " + String(fanState));
        } else if (path == "/relay") {
          int relayState = fbdo.intData();
          digitalWrite(RELAY_PIN, relayState == 1 ? HIGH : LOW);
          Serial.println("Relay Triggered: " + String(relayState));
        }
      }
    }
  }
}`;

// Elements references
let trendChartInstance = null;
let predictionChartInstance = null;

document.addEventListener("DOMContentLoaded", () => {
  // Initialize Lucide Icons
  lucide.createIcons();

  // Setup DOM Event Listeners
  initNavigation();
  initThemeToggle();
  initSettingsModal();
  initThresholdSlider();
  initSimulationControls();
  
  // Start dynamic chart generation
  buildTrendChart();
  buildPredictionChart();
  
  // Initialize values
  applySensorUpdatesToUI();
  evaluateTriggers();
  
  // Connect hooks to Firebase layer
  setupFirebaseCallbacks();
});

// 1. Navigation Drawer & Routing
function initNavigation() {
  const btnMenu = document.getElementById("btn-menu");
  const navDrawer = document.getElementById("nav-drawer");
  const drawerOverlay = document.getElementById("drawer-overlay");
  const navItems = document.querySelectorAll(".nav-item");
  const views = document.querySelectorAll(".app-view");

  const toggleDrawer = (isOpen) => {
    navDrawer.classList.toggle("open", isOpen);
    drawerOverlay.classList.toggle("visible", isOpen);
  };

  btnMenu.addEventListener("click", () => toggleDrawer(true));
  drawerOverlay.addEventListener("click", () => toggleDrawer(false));

  navItems.forEach(item => {
    item.addEventListener("click", () => {
      // Set active nav class
      navItems.forEach(n => n.classList.remove("active"));
      item.classList.add("active");

      // Switch active view screen
      const targetViewId = `view-${item.dataset.target}`;
      views.forEach(view => {
        view.classList.toggle("active-view", view.id === targetViewId);
      });

      // Close Menu Drawer (mobile view)
      toggleDrawer(false);
      
      // Force chart redraw if visible to avoid canvas scaling bugs
      setTimeout(() => {
        if (item.dataset.target === "home" && trendChartInstance) {
          trendChartInstance.resize();
          trendChartInstance.update();
        } else if (item.dataset.target === "predictive" && predictionChartInstance) {
          predictionChartInstance.resize();
          predictionChartInstance.update();
        }
      }, 50);
    });
  });

  // Handle window resizing to ensure charts look correct
  window.addEventListener("resize", () => {
    if (trendChartInstance) trendChartInstance.resize();
    if (predictionChartInstance) predictionChartInstance.resize();
  });
}

// 2. Light / Dark Theme Switcher & Storage
function initThemeToggle() {
  const btnHeaderToggle = document.getElementById("btn-theme-toggle");
  const btnDrawerToggle = document.getElementById("btn-drawer-theme");
  const iconTheme = document.getElementById("icon-theme");

  const getSavedTheme = () => localStorage.getItem("eco_breath_theme") || "light";

  const applyTheme = (theme) => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("eco_breath_theme", theme);

    if (iconTheme) {
      iconTheme.setAttribute("data-lucide", theme === "dark" ? "sun" : "moon");
      lucide.createIcons();
    }

    // Update Chart colors according to theme
    updateChartsTheme(theme);
  };

  const toggleTheme = () => {
    const current = getSavedTheme();
    const next = current === "dark" ? "light" : "dark";
    applyTheme(next);
    showToast(`Switched to ${next === "dark" ? "Dark" : "Light"} Mode`, "info");
  };

  if (btnHeaderToggle) btnHeaderToggle.addEventListener("click", toggleTheme);
  if (btnDrawerToggle) btnDrawerToggle.addEventListener("click", toggleTheme);

  // Apply initial theme
  applyTheme(getSavedTheme());
}

function updateChartsTheme(theme) {
  const isDark = theme === "dark";
  const textColor = isDark ? "#c7d9d1" : "#3c534b";
  const gridColor = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.05)";
  const aqiColor = isDark ? "#34d399" : "#0e9670";
  const tempColor = isDark ? "#f0784f" : "#e2603d";
  const forecastColor = isDark ? "#4cc3ee" : "#2c93c7";

  if (trendChartInstance) {
    trendChartInstance.options.plugins.legend.labels.color = textColor;
    trendChartInstance.options.scales.x.ticks.color = textColor;
    trendChartInstance.options.scales.y.ticks.color = textColor;
    trendChartInstance.options.scales.y.grid.color = gridColor;
    trendChartInstance.options.scales.y1.ticks.color = textColor;
    trendChartInstance.data.datasets[0].borderColor = aqiColor;
    trendChartInstance.data.datasets[1].borderColor = tempColor;
    trendChartInstance.update();
  }

  if (predictionChartInstance) {
    predictionChartInstance.options.scales.x.ticks.color = textColor;
    predictionChartInstance.options.scales.y.ticks.color = textColor;
    predictionChartInstance.options.scales.y.grid.color = gridColor;
    predictionChartInstance.data.datasets[0].borderColor = forecastColor;
    predictionChartInstance.update();
  }
}

// 2. Settings / Firebase Config Modal Controls
function initSettingsModal() {
  const btnSettings = document.getElementById("btn-settings");
  const btnOpenDB = document.getElementById("btn-open-db-config");
  const settingsPanel = document.getElementById("settings-panel");
  const btnCloseSettings = document.getElementById("btn-close-settings");
  const btnSaveSettings = document.getElementById("btn-save-settings");
  const btnResetFirebase = document.getElementById("btn-reset-fb");

  // Load cached settings in form
  const cached = localStorage.getItem("eco_breath_firebase_config");
  if (cached) {
    const config = JSON.parse(cached);
    document.getElementById("fb-apiKey").value = config.apiKey || "";
    document.getElementById("fb-databaseURL").value = config.databaseURL || "";
    document.getElementById("fb-authDomain").value = config.authDomain || "";
    document.getElementById("fb-projectId").value = config.projectId || "";
  }

  const showModal = () => settingsPanel.classList.add("open");
  const hideModal = () => settingsPanel.classList.remove("open");

  btnSettings.addEventListener("click", showModal);
  if (btnOpenDB) btnOpenDB.addEventListener("click", showModal);
  btnCloseSettings.addEventListener("click", hideModal);

  // Handle Save
  btnSaveSettings.addEventListener("click", () => {
    const config = {
      apiKey: document.getElementById("fb-apiKey").value.trim(),
      databaseURL: document.getElementById("fb-databaseURL").value.trim(),
      authDomain: document.getElementById("fb-authDomain").value.trim(),
      projectId: document.getElementById("fb-projectId").value.trim()
    };

    if (!config.apiKey || !config.databaseURL) {
      showToast("API Key and Database URL are required!", "error");
      return;
    }

    const success = firebaseService.saveConfigAndConnect(config);
    if (success) {
      showToast("Firebase Configured! Syncing data.", "success");
      // Turn off local simulation once connected to actual database
      document.getElementById("toggle-simulation").checked = false;
      toggleSimulationState(false);
      hideModal();
    } else {
      showToast("Initialization failed. Check credential syntax.", "error");
    }
  });

  // Handle Reset / Disconnect
  btnResetFirebase.addEventListener("click", () => {
    firebaseService.disconnect();
    document.getElementById("fb-apiKey").value = "";
    document.getElementById("fb-databaseURL").value = "";
    document.getElementById("fb-authDomain").value = "";
    document.getElementById("fb-projectId").value = "";
    
    // Fall back to simulation
    document.getElementById("toggle-simulation").checked = true;
    toggleSimulationState(true);
    
    showToast("Disconnected from Firebase. Simulator active.", "warning");
    hideModal();
  });
}

// 3. Threshold target slider control
function initThresholdSlider() {
  const slider = document.getElementById("slider-threshold");
  const label = document.getElementById("lbl-threshold");

  slider.addEventListener("input", (e) => {
    const val = e.target.value;
    state.threshold = Number(val);
    label.textContent = `${val} PPM`;
    
    // Evaluate fan & relay state
    evaluateTriggers();
    
    // Sync to Firebase if active
    if (!state.isSimulating && firebaseService.isActive) {
      firebaseService.setThreshold(val);
    }
  });
}

// 4. Simulation Controller Logic
function initSimulationControls() {
  const toggle = document.getElementById("toggle-simulation");
  const sliderAqi = document.getElementById("sim-slider-aqi");
  const sliderTemp = document.getElementById("sim-slider-temp");
  const sliderHumi = document.getElementById("sim-slider-humi");

  const valAqi = document.getElementById("sim-val-aqi");
  const valTemp = document.getElementById("sim-val-temp");
  const valHumi = document.getElementById("sim-val-humi");

  const handleSimValueChange = () => {
    if (!state.isSimulating) return;

    state.aqi = Number(sliderAqi.value);
    state.temperature = Number(sliderTemp.value);
    state.humidity = Number(sliderHumi.value);

    // Update bubbles
    valAqi.textContent = `${state.aqi} PPM`;
    valTemp.textContent = `${state.temperature.toFixed(1)}°C`;
    valHumi.textContent = `${state.humidity}%`;

    // Apply change to UI
    applySensorUpdatesToUI();
    evaluateTriggers();
    updatePredictionAnalysis();
    
    // If Firebase is active and user wants to simulate hardware transmitting data:
    if (firebaseService.isActive) {
      firebaseService.pushSimulatedHardwareInputs(state.aqi, state.temperature, state.humidity);
    }
  };

  toggle.addEventListener("change", (e) => {
    toggleSimulationState(e.target.checked);
  });

  // Slider change hooks
  [sliderAqi, sliderTemp, sliderHumi].forEach(sld => {
    sld.addEventListener("input", handleSimValueChange);
  });
}

function toggleSimulationState(enabled) {
  const simControls = document.getElementById("sim-controls");
  const simDescText = document.getElementById("sim-desc-text");
  
  state.isSimulating = enabled;
  
  if (enabled) {
    simControls.classList.add("visible");
    simDescText.textContent = "Simulating data. Toggle OFF to read from physical Firebase hardware inputs.";
    document.getElementById("db-status-pill").className = "connection-pill disconnected";
    document.getElementById("db-status-text").textContent = "Simulated Data";
    showToast("Virtual hardware simulated mode active", "info");
    
    // Push values from sliders to state
    document.getElementById("sim-slider-aqi").dispatchEvent(new Event("input"));
  } else {
    simControls.classList.remove("visible");
    
    if (firebaseService.isActive) {
      simDescText.textContent = "Listening to physical sensor broadcasts on Firebase.";
      document.getElementById("db-status-pill").className = "connection-pill";
      document.getElementById("db-status-text").textContent = "Firebase Live";
      showToast("Streaming hardware data from Firebase Database", "success");
    } else {
      simDescText.textContent = "Simulation OFF, but database is not configured. Connect below.";
      document.getElementById("db-status-pill").className = "connection-pill disconnected";
      document.getElementById("db-status-text").textContent = "No Connection";
      showToast("Warning: No database connected. Enable simulation.", "error");
    }
  }
}

// 5. Actuators auto activation check loop
function evaluateTriggers() {
  const oldFan = state.fan;
  const oldRelay = state.relay;

  // The core automated logic:
  if (state.aqi > state.threshold) {
    state.fan = true;
    state.relay = true;
  } else {
    state.fan = false;
    state.relay = false;
  }

  // Update UI components
  const cardFan = document.getElementById("card-fan");
  const cardRelay = document.getElementById("card-relay");
  const lblFan = document.getElementById("lbl-fan-status");
  const lblRelay = document.getElementById("lbl-relay-status");

  if (state.fan) {
    cardFan.classList.add("active");
    lblFan.textContent = "Active (High)";
  } else {
    cardFan.classList.remove("active");
    lblFan.textContent = "Standby (Off)";
  }

  if (state.relay) {
    cardRelay.classList.add("active");
    lblRelay.textContent = "Triggered (On)";
  } else {
    cardRelay.classList.remove("active");
    lblRelay.textContent = "Isolated (Off)";
  }

  // Trigger automated toast message if state transition happens
  if (oldFan !== state.fan || oldRelay !== state.relay) {
    if (state.fan) {
      showToast("Target Crossed! Activating Fan & Relay.", "warning");
    } else {
      showToast("Air Safe. Standing down actuators.", "success");
    }

    // Sync state to database controls node so physical devices trigger
    if (!state.isSimulating && firebaseService.isActive) {
      firebaseService.setActuatorStates(state.fan, state.relay);
    }
  }
}

// 6. Update Home Screen gauges and numbers
function applySensorUpdatesToUI() {
  document.getElementById("val-aqi").textContent = state.aqi;
  document.getElementById("val-temp").textContent = state.temperature.toFixed(1);
  document.getElementById("val-humidity").textContent = state.humidity;

  // Update Radial AQI Gauge
  const ring = document.getElementById("aqi-ring");
  const statusTxt = document.getElementById("txt-aqi-status");
  
  // Circumference is 490 (r=78)
  const maxAQI = 400; // normalized max
  const percentage = Math.min(state.aqi / maxAQI, 1);
  const offset = 490 - (percentage * 490);
  
  ring.style.strokeDashoffset = offset;

  // Color threshold and warnings
  if (state.aqi <= 100) {
    ring.style.stroke = "var(--color-safe)";
    statusTxt.textContent = "Excellent";
    statusTxt.style.color = "var(--color-safe)";
  } else if (state.aqi <= 180) {
    ring.style.stroke = "var(--color-warning)";
    statusTxt.textContent = "Moderate";
    statusTxt.style.color = "var(--color-warning)";
  } else {
    ring.style.stroke = "var(--color-danger)";
    statusTxt.textContent = "Hazardous Alert";
    statusTxt.style.color = "var(--color-danger)";
  }

  // Update Trend Charts with new data point
  addTrendDataPoint(state.aqi, state.temperature, state.humidity);
}

// 7. Predictive Analysis Page Updates
function updatePredictionAnalysis() {
  const riskTitle = document.getElementById("pred-risk-title");
  const riskBar = document.getElementById("pred-risk-bar");
  
  const ventTitle = document.getElementById("insight-ventilation-title");
  const ventText = document.getElementById("insight-ventilation-text");
  const ventIcon = document.getElementById("insight-ventilation-icon");

  const healthTitle = document.getElementById("insight-health-title");
  const healthText = document.getElementById("insight-health-text");
  const healthIcon = document.getElementById("insight-health-icon");

  // Basic predictive algorithms (heuristic based on sensor interaction)
  let riskPercent = Math.min(((state.aqi * 0.7) + (state.humidity * 0.3)), 100);
  riskBar.style.width = `${riskPercent}%`;

  if (riskPercent < 40) {
    riskTitle.textContent = "Low Health Risk";
    riskBar.style.background = "var(--color-safe)";
    
    ventTitle.textContent = "Ideal Environment";
    ventText.textContent = "Ambient air index is clean. No active machine exhaust cycles needed.";
    ventIcon.className = "insight-icon";
    ventIcon.style.color = "var(--color-safe)";
    
    healthTitle.textContent = "All Activities Safe";
    healthText.textContent = "Perfect outdoor and indoor atmosphere. Enjoy fresh air ventilations.";
    healthIcon.className = "insight-icon";
    healthIcon.style.color = "var(--color-safe)";
  } else if (riskPercent < 70) {
    riskTitle.textContent = "Moderate Risk";
    riskBar.style.background = "var(--color-warning)";

    ventTitle.textContent = "Intermittent Ventilation";
    ventText.textContent = `Rising PPM thresholds detected. Keep fan running to refresh air. Target set at ${state.threshold} PPM.`;
    ventIcon.className = "insight-icon warning";
    ventIcon.style.color = "var(--color-warning)";

    healthTitle.textContent = "Sensitive Health Warning";
    healthText.textContent = "Individuals with respiratory sensitivities should moderate exertion.";
    healthIcon.className = "insight-icon warning";
    healthIcon.style.color = "var(--color-warning)";
  } else {
    riskTitle.textContent = "Hazardous Conditions";
    riskBar.style.background = "var(--color-danger)";

    ventTitle.textContent = "CRITICAL: Turn On Exhaust";
    ventText.textContent = "PPM is above trigger points. Relays forced active. Exhaust ventilation working at peak loads.";
    ventIcon.className = "insight-icon";
    ventIcon.style.color = "var(--color-danger)";

    healthTitle.textContent = "Exposure Mitigation Warning";
    healthText.textContent = "Keep doors closed. High pollution forecast. Sensitive groups stay indoors.";
    healthIcon.className = "insight-icon";
    healthIcon.style.color = "var(--color-danger)";
  }

  // Update forecast graphs based on current status
  if (predictionChartInstance) {
    const predictedBase = state.aqi;
    const forecast = [];
    for (let i = 0; i < 6; i++) {
      const hour = new Date().getHours() + (i * 2);
      const modifier = Math.sin((hour - 12) * (Math.PI / 12)) * 30; // peak at noon
      forecast.push(Math.round(Math.max(30, predictedBase + modifier)));
    }
    predictionChartInstance.data.datasets[0].data = forecast;
    predictionChartInstance.update();
  }
}

// 8. Firebase Stream listeners integration
function setupFirebaseCallbacks() {
  // Sync state FROM Firebase real hardware sensor broadcast
  firebaseService.registerListener("onSensorUpdate", (data) => {
    if (state.isSimulating) return;

    // Map incoming sensor value from 0-4095 range to 0-400 scale if raw ADC is received
    const rawAqi = data.aqi;
    if (typeof rawAqi === 'number') {
      state.aqi = rawAqi > 400 ? Math.round((Math.min(4095, Math.max(0, rawAqi)) / 4095) * 400) : Math.round(rawAqi);
    }
    state.temperature = data.temperature;
    state.humidity = data.humidity;

    applySensorUpdatesToUI();
    evaluateTriggers();
    updatePredictionAnalysis();
  });

  // Sync state FROM Firebase controls change
  firebaseService.registerListener("onControlsUpdate", (data) => {
    if (state.isSimulating) return;

    state.threshold = data.threshold;
    
    // Sync slider element value
    const slider = document.getElementById("slider-threshold");
    const label = document.getElementById("lbl-threshold");
    if (slider) {
      slider.value = data.threshold;
      label.textContent = `${data.threshold} PPM`;
    }

    evaluateTriggers();
  });

  // Listen to connection state triggers
  firebaseService.registerListener("onConnectionChange", (isConnected) => {
    const pill = document.getElementById("db-status-pill");
    const text = document.getElementById("db-status-text");

    if (isConnected) {
      pill.className = "connection-pill";
      text.textContent = "Firebase Live";
    } else {
      pill.className = "connection-pill disconnected";
      text.textContent = "Simulated Data";
    }
  });
}



// 10. Chart.js Graphs Setup
function buildTrendChart() {
  const ctx = document.getElementById('chart-trends').getContext('2d');
  
  trendChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: state.historyData.labels,
      datasets: [
        {
          label: 'AQI (PPM)',
          data: state.historyData.aqi,
          borderColor: '#0e9670',
          borderWidth: 2.5,
          pointRadius: 3,
          backgroundColor: 'rgba(14, 150, 112, 0.04)',
          fill: true,
          tension: 0.3,
          yAxisID: 'y'
        },
        {
          label: 'Temp (°C)',
          data: state.historyData.temp,
          borderColor: '#e2603d',
          borderWidth: 2,
          pointRadius: 0,
          borderDash: [5, 5],
          fill: false,
          tension: 0.3,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: 'top',
          labels: {
            color: '#3c534b',
            font: { size: 10, family: 'Outfit' },
            boxWidth: 10
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#6e857c', font: { size: 9 } }
        },
        y: {
          position: 'left',
          grid: { color: 'rgba(0, 0, 0, 0.05)' },
          ticks: { color: '#6e857c', font: { size: 9 } }
        },
        y1: {
          position: 'right',
          grid: { drawOnChartArea: false },
          ticks: { color: '#6e857c', font: { size: 9 } }
        }
      }
    }
  });
}

function addTrendDataPoint(aqi, temp, humi) {
  if (!trendChartInstance) return;

  const now = new Date();
  let timeStr = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

  // Slide windows
  trendChartInstance.data.labels.push(timeStr);
  trendChartInstance.data.datasets[0].data.push(aqi);
  trendChartInstance.data.datasets[1].data.push(temp);

  if (trendChartInstance.data.labels.length > 8) {
    trendChartInstance.data.labels.shift();
    trendChartInstance.data.datasets[0].data.shift();
    trendChartInstance.data.datasets[1].data.shift();
  }

  trendChartInstance.update();
}

function buildPredictionChart() {
  const ctx = document.getElementById('chart-predictions').getContext('2d');
  
  // Future hours labels
  const labels = [];
  const hours = new Date().getHours();
  for (let i = 0; i < 6; i++) {
    const hr = (hours + (i * 2)) % 24;
    labels.push(`${hr}:00`);
  }

  predictionChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels,
      datasets: [{
        label: 'Predicted AQI (24hr Forecast)',
        data: [120, 140, 175, 190, 160, 130],
        borderColor: '#2c93c7',
        backgroundColor: 'rgba(44, 147, 199, 0.06)',
        borderWidth: 2.5,
        fill: true,
        tension: 0.4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#6e857c', font: { size: 10, family: 'Outfit' } }
        },
        y: {
          grid: { color: 'rgba(0, 0, 0, 0.05)' },
          ticks: { color: '#6e857c', font: { size: 10, family: 'Outfit' } }
        }
      }
    }
  });
}

// 11. Floating Toasts helper
function showToast(message, type = "info") {
  const container = document.getElementById("toast-wrap");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  
  let iconName = "info";
  if (type === "success") iconName = "check-circle";
  if (type === "warning") iconName = "alert-triangle";
  if (type === "error") iconName = "alert-circle";

  toast.innerHTML = `
    <i data-lucide="${iconName}" style="width: 18px; height: 18px; flex-shrink:0;"></i>
    <span>${message}</span>
  `;

  container.appendChild(toast);
  lucide.createIcons();

  // Remove toast after duration
  setTimeout(() => {
    toast.style.animation = "fadeOut 0.3s forwards";
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Custom CSS animation for toast exit
const style = document.createElement('style');
style.textContent = `
@keyframes fadeOut {
  from { opacity: 1; transform: translateY(0); }
  to { opacity: 0; transform: translateY(-10px); }
}
`;
document.head.appendChild(style);
