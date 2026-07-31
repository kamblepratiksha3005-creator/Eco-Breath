// Firebase Integration Layer using ES modules
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getDatabase, ref, onValue, set, update } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";

class FirebaseService {
  constructor() {
    this.app = null;
    this.db = null;
    this.isActive = false;
    this.listeners = {};
    this.sensorPath = "Sensor data";
    this.controlsPath = "Controls";

    // Attempt auto-connect from saved config or the provided project defaults
    this.initFromCache();
  }

  getDefaultConfig() {
    return {
      apiKey: "AIzaSyBZXFc7sAwg5t7aEHoxI3_RlUz1uoXZ0qY",
      authDomain: "eco-breath-75560.firebaseapp.com",
      databaseURL: "https://eco-breath-75560-default-rtdb.firebaseio.com",
      projectId: "eco-breath-75560",
      storageBucket: "eco-breath-75560.firebasestorage.app",
      messagingSenderId: "973810017504",
      appId: "1:973810017504:web:dd43b0de41bbbd7365dc85",
      measurementId: "G-87TQ24NZSW"
    };
  }

  // Load configuration from LocalStorage
  initFromCache() {
    const configStr = localStorage.getItem("eco_breath_firebase_config");
    let config = null;

    if (configStr) {
      try {
        config = JSON.parse(configStr);
      } catch (e) {
        console.error("Error loading cached Firebase config:", e);
      }
    }

    if (!config) {
      config = this.getDefaultConfig();
    }

    if (config.apiKey && config.databaseURL) {
      this.connect(config);
    }
  }

  // Save config to LocalStorage and Connect
  saveConfigAndConnect(config) {
    localStorage.setItem("eco_breath_firebase_config", JSON.stringify(config));
    return this.connect(config);
  }

  // Connect to Firebase instance
  connect(config) {
    try {
      this.app = initializeApp(config);
      this.db = getDatabase(this.app);
      this.isActive = true;
      console.log("Firebase initialized successfully");
      
      // Notify listeners of connection status change
      if (this.listeners.onConnectionChange) {
        this.listeners.onConnectionChange(true);
      }
      
      this.startSyncing();
      return true;
    } catch (error) {
      console.error("Firebase connection error:", error);
      this.isActive = false;
      if (this.listeners.onConnectionChange) {
        this.listeners.onConnectionChange(false);
      }
      return false;
    }
  }

  // Disconnect Firebase (Clear configuration)
  disconnect() {
    localStorage.removeItem("eco_breath_firebase_config");
    this.app = null;
    this.db = null;
    this.isActive = false;
    if (this.listeners.onConnectionChange) {
      this.listeners.onConnectionChange(false);
    }
  }

  // Register state change listeners
  registerListener(event, callback) {
    this.listeners[event] = callback;
  }

  // Listen to nodes in Firebase Database
  startSyncing() {
    if (!this.isActive || !this.db) return;

    // 1. Listen to Sensor Readings
    const sensorRef = ref(this.db, this.sensorPath);
    onValue(sensorRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        if (this.listeners.onSensorUpdate) {
          this.listeners.onSensorUpdate({
            aqi: Number(data.aqi || 0),
            temperature: Number(data.temperature || 0),
            humidity: Number(data.humidity || 0)
          });
        }
      }
    });

    // 2. Listen to Control Variables
    const controlsRef = ref(this.db, this.controlsPath);
    onValue(controlsRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        if (this.listeners.onControlsUpdate) {
          this.listeners.onControlsUpdate({
            threshold: Number(data.threshold || 150),
            fan: data.fan === true || data.fan === 1 || data.fan === "ON",
            relay: data.relay === true || data.relay === 1 || data.relay === "ON"
          });
        }
      }
    });
  }

  // Write updated threshold limit
  setThreshold(val) {
    if (!this.isActive || !this.db) return;
    const thresholdRef = ref(this.db, `${this.controlsPath}/threshold`);
    set(thresholdRef, Number(val))
      .catch(err => console.error("Firebase error setting threshold:", err));
  }

  // Set fan and relay state triggers (sync back to Firebase)
  setActuatorStates(fanState, relayState) {
    if (!this.isActive || !this.db) return;
    const controlsRef = ref(this.db, this.controlsPath);
    update(controlsRef, {
      fan: fanState ? 1 : 0,
      relay: relayState ? 1 : 0
    }).catch(err => console.error("Firebase error updating controls:", err));
  }

  // Trigger test inputs (acting as simulated hardware device pushing to database)
  pushSimulatedHardwareInputs(aqi, temp, humi) {
    if (!this.isActive || !this.db) return;
    const sensorRef = ref(this.db, this.sensorPath);
    update(sensorRef, {
      aqi: Number(aqi),
      temperature: Number(temp),
      humidity: Number(humi)
    }).catch(err => console.error("Firebase error updating simulated hardware sensors:", err));
  }
}

export const firebaseService = new FirebaseService();
