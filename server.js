/**
 * ESP32 Smart Farm Dashboard Server - Enhanced Version with Dynamic Gauge & Chart Management
 * Features: Dynamic gauge/chart configs, Paired conditions, Enhanced button states, 
 *          Device offline detection, Real-time updates, Debounced persistence
 * Optimized for performance and reliability with no-restart configuration updates
 */

const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const mqtt = require('mqtt');
const schedule = require('node-schedule');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const { createWriteStream, existsSync } = require('fs');

// ======== ENHANCED CONFIG ========
const CONFIG = {
  http: { port: process.env.PORT || 8080 },
  mqtt: {
    url: process.env.MQTT_URL || 'mqtts://cef955d7bd024bac9fdbc391ecb7c2b0.s1.eu.hivemq.cloud:8883',
    username: process.env.MQTT_USER || 'ESP32S3',
    password: process.env.MQTT_PASS || 'Aun22062549',
    base: 'jira/dev',
  },
  persistFile: path.join(__dirname, 'state.json'),
  csvDir: path.join(__dirname, 'data'),
  chartDataFile: path.join(__dirname, 'chart_data.json'),
  maxChartDataPoints: 100,
  maxCsvFileSize: 50 * 1024 * 1024, // 50MB
  deviceOfflineThreshold: 3000, // 3 seconds
  maxLogEntries: 1000,
  saveInterval: 300000, // 5 minutes
};

// Create necessary directories
[CONFIG.csvDir].forEach(dir => {
  if (!existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    console.log(`📁 Created directory: ${dir}`);
  }
});

// ======== ENHANCED PERSISTENCE WITH DEBOUNCED SAVES ========
const persist = {
  pendingSave: false,
  saveTimer: null,
  
  load() {
    try { 
      const data = JSON.parse(fs.readFileSync(CONFIG.persistFile, 'utf8'));
      return {
        schedules: Array.isArray(data.schedules) ? data.schedules : [],
        rules: Array.isArray(data.rules) ? data.rules : [],
        buttons: Array.isArray(data.buttons) ? data.buttons : [],
        conditions: Array.isArray(data.conditions) ? data.conditions : [],
        relayConfigs: Array.isArray(data.relayConfigs) ? data.relayConfigs : [],
        gaugeConfigs: Array.isArray(data.gaugeConfigs) ? data.gaugeConfigs : [],
        chartConfigs: Array.isArray(data.chartConfigs) ? data.chartConfigs : [],
        version: data.version || '2.0.0'
      };
    }
    catch (e) { 
      console.warn('⚠️  Failed to load persisted data, using defaults:', e.message);
      return { 
        schedules: [], 
        rules: [], 
        buttons: [], 
        conditions: [], 
        relayConfigs: [],
        gaugeConfigs: [],
        chartConfigs: [],
        version: '2.0.0'
      }; 
    }
  },
  
  // DEBOUNCED SAVE - รวมการบันทึกหลายครั้งเป็นครั้งเดียว
  save(data, immediate = false) {
    if (immediate) {
      this.performSave(data);
      return;
    }
    
    // Clear existing timer
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    
    // Set new timer - รอ 2 วินาทีก่อนบันทึก
    this.saveTimer = setTimeout(() => {
      this.performSave(data);
      this.saveTimer = null;
    }, 2000);
  },

  performSave(data) {
    try {
      const dataWithMeta = {
        ...data,
        version: '2.0.0',
        lastSaved: new Date().toISOString(),
        totalItems: {
          schedules: data.schedules?.length || 0,
          rules: data.rules?.length || 0,
          buttons: data.buttons?.length || 0,
          conditions: data.conditions?.length || 0,
          relayConfigs: data.relayConfigs?.length || 0,
          gaugeConfigs: data.gaugeConfigs?.length || 0,
          chartConfigs: data.chartConfigs?.length || 0
        }
      };
      
      // เขียนไฟล์ temp ก่อน แล้วค่อย rename (atomic operation)
      const tempFile = CONFIG.persistFile + '.tmp';
      fs.writeFileSync(tempFile, JSON.stringify(dataWithMeta, null, 2));
      fs.renameSync(tempFile, CONFIG.persistFile);
      
      console.log('💾 State saved successfully');
    } catch (e) {
      console.error('❌ Failed to save data:', e.message);
    }
  }
};

const store = persist.load();

// Initialize default relay configurations with enhanced validation
if (!Array.isArray(store.relayConfigs) || store.relayConfigs.length === 0) {
  store.relayConfigs = [
    { id: uuidv4(), name: 'รีเลย์ 1', channel: 'relay1', type: 'gpio', address: null, enabled: true, icon: '🔴', createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'รีเลย์ 2', channel: 'relay2', type: 'gpio', address: null, enabled: true, icon: '🟠', createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'รีเลย์ 3', channel: 'relay3', type: 'gpio', address: null, enabled: true, icon: '🟡', createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'รีเลย์ 4', channel: 'relay4', type: 'gpio', address: null, enabled: true, icon: '🟢', createdAt: new Date().toISOString() },
  ];
  persist.save(store, true);
  console.log('✅ Initialized default relay configurations');
}

// Initialize default gauge configurations
if (!Array.isArray(store.gaugeConfigs) || store.gaugeConfigs.length === 0) {
  store.gaugeConfigs = [
    { id: uuidv4(), name: 'อุณหภูมิ', sensor: 'temp', unit: '°C', max: 50, min: 0, color: '#EF4444', icon: '🌡️', enabled: true, order: 1, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'ความชื้นอากาศ', sensor: 'humid', unit: '%', max: 100, min: 0, color: '#06B6D4', icon: '💧', enabled: true, order: 2, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'ความชื้นดิน', sensor: 'soil', unit: '%', max: 100, min: 0, color: '#8B5CF6', icon: '🌱', enabled: true, order: 3, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'แสง', sensor: 'lux', unit: 'lx', max: 5000, min: 0, color: '#F59E0B', icon: '☀️', enabled: true, order: 4, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'สัญญาณ WiFi', sensor: 'rssi', unit: 'dBm', max: -30, min: -100, color: '#10B981', icon: '📶', enabled: true, order: 5, transform: 'wifi_strength', createdAt: new Date().toISOString() }
  ];
  persist.save(store, true);
  console.log('✅ Initialized default gauge configurations');
}

// Initialize default chart configurations
if (!Array.isArray(store.chartConfigs) || store.chartConfigs.length === 0) {
  store.chartConfigs = [
    { id: uuidv4(), name: 'อุณหภูมิ', sensor: 'temp', unit: '°C', color: '#EF4444', icon: '🌡️', enabled: true, chartType: 'line', order: 1, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'ความชื้นอากาศ', sensor: 'humid', unit: '%', color: '#06B6D4', icon: '💧', enabled: false, chartType: 'line', order: 2, createdAt: new Date().toISOString() },
    { id: uuidv4(), name: 'ความชื้นดิน', sensor: 'soil', unit: '%', color: '#8B5CF6', icon: '🌱', enabled: false, chartType: 'line', order: 3, createdAt: new Date().toISOString() }
  ];
  persist.save(store, true);
  console.log('✅ Initialized default chart configurations');
}

// ======== ENHANCED CSV LOGGING WITH ROTATION ========
const csvHeaders = 'timestamp,chipId,uptime_ms,heap,rssi,soil,humid,temp,lux,status\n';
let csvWriteStreams = new Map();

function getCsvFilePath(date = null) {
  const targetDate = date || new Date().toISOString().split('T')[0];
  return path.join(CONFIG.csvDir, `telemetry_${targetDate}.csv`);
}

function initCSVFile(date = null) {
  const csvFile = getCsvFilePath(date);
  if (!existsSync(csvFile)) {
    fs.writeFileSync(csvFile, csvHeaders);
    console.log(`📄 Created new CSV file: ${path.basename(csvFile)}`);
  }
  return csvFile;
}

function logToCSV(chipId, telemetry) {
  try {
    const date = new Date().toISOString().split('T')[0];
    const csvFile = getCsvFilePath(date);
    
    // สร้าง stream ถ้ายังไม่มี
    if (!csvWriteStreams.has(date)) {
      // ตรวจสอบและสร้างไฟล์ถ้าจำเป็น
      if (!existsSync(csvFile)) {
        fs.writeFileSync(csvFile, csvHeaders);
      }
      
      const stream = fs.createWriteStream(csvFile, { flags: 'a' });
      csvWriteStreams.set(date, stream);
      
      // ปิด stream เก่าที่ไม่ใช้
      csvWriteStreams.forEach((oldStream, oldDate) => {
        if (oldDate !== date) {
          oldStream.end();
          csvWriteStreams.delete(oldDate);
        }
      });
    }
    
    const stream = csvWriteStreams.get(date);
    const timestamp = new Date().toISOString();
    
    const row = [
      timestamp,
      chipId,
      telemetry.uptime_ms || '',
      telemetry.heap || '',
      telemetry.rssi || '',
      telemetry.soil || '',
      telemetry.humid || '',
      telemetry.temp || '',
      telemetry.lux || '',
      'online'
    ].join(',') + '\n';
    
    // เขียนแบบ non-blocking
    stream.write(row);
    
  } catch (error) {
    console.error('❌ Error in CSV logging:', error);
  }
}

// ======== ENHANCED CHART DATA MANAGEMENT WITH DEBOUNCED SAVES ========
let chartData = {};
let chartDataStats = { 
  totalPoints: 0, 
  lastCleanup: Date.now(),
  deviceCount: 0,
  pendingSave: false,
  saveTimer: null
};

function loadChartData() {
  try {
    if (existsSync(CONFIG.chartDataFile)) {
      const data = JSON.parse(fs.readFileSync(CONFIG.chartDataFile, 'utf8'));
      chartData = data;
      
      // Calculate statistics
      chartDataStats.totalPoints = Object.values(chartData).reduce((total, deviceData) => 
        total + (Array.isArray(deviceData) ? deviceData.length : 0), 0);
      chartDataStats.deviceCount = Object.keys(chartData).length;
      
      console.log(`📊 Loaded chart data: ${chartDataStats.totalPoints} points from ${chartDataStats.deviceCount} devices`);
    }
  } catch (e) {
    console.warn('⚠️  Failed to load chart data:', e.message);
    chartData = {};
  }
}

function saveChartData() {
  // Debounced save - ไม่บันทึกบ่อยเกินไป
  if (chartDataStats.saveTimer) {
    clearTimeout(chartDataStats.saveTimer);
  }
  
  chartDataStats.saveTimer = setTimeout(() => {
    try {
      const dataWithMeta = {
        ...chartData,
        _metadata: {
          totalPoints: chartDataStats.totalPoints,
          deviceCount: chartDataStats.deviceCount,
          lastSaved: new Date().toISOString(),
          version: '2.0.0'
        }
      };
      
      const tempFile = CONFIG.chartDataFile + '.tmp';
      fs.writeFileSync(tempFile, JSON.stringify(dataWithMeta, null, 2));
      fs.renameSync(tempFile, CONFIG.chartDataFile);
      
      console.log('📊 Chart data saved successfully');
      chartDataStats.saveTimer = null;
    } catch (error) {
      console.error('❌ Error saving chart data:', error);
    }
  }, 5000); // รอ 5 วินาทีก่อนบันทึก
}

function updateChartData(chipId, telemetry) {
  try {
    if (!chartData[chipId]) {
      chartData[chipId] = [];
      chartDataStats.deviceCount++;
    }
    
    const dataPoint = {
      timestamp: new Date().toISOString(),
      ...telemetry,
      status: 'online'
    };
    
    chartData[chipId].push(dataPoint);
    chartDataStats.totalPoints++;
    
    // Keep only latest N readings per device
    if (chartData[chipId].length > CONFIG.maxChartDataPoints) {
      const removed = chartData[chipId].splice(0, chartData[chipId].length - CONFIG.maxChartDataPoints);
      chartDataStats.totalPoints -= removed.length;
    }
    
    // Cleanup เฉพาะเมื่อจำเป็น
    const now = Date.now();
    if (now - chartDataStats.lastCleanup > 600000) { // 10 นาที
      cleanupOldChartData();
      chartDataStats.lastCleanup = now;
    }
    
    // บันทึกเฉพาะทุก 100 data points
    if (chartDataStats.totalPoints % 100 === 0) {
      saveChartData();
    }
  } catch (error) {
    console.error('❌ Error updating chart data:', error);
  }
}

function cleanupOldChartData() {
  const cutoffTime = new Date(Date.now() - 24 * 60 * 60 * 1000); // 24 hours ago
  let cleanedPoints = 0;
  
  Object.keys(chartData).forEach(chipId => {
    if (Array.isArray(chartData[chipId])) {
      const originalLength = chartData[chipId].length;
      chartData[chipId] = chartData[chipId].filter(point => 
        new Date(point.timestamp) > cutoffTime
      );
      cleanedPoints += originalLength - chartData[chipId].length;
      
      // Remove device if no data points left
      if (chartData[chipId].length === 0) {
        delete chartData[chipId];
        chartDataStats.deviceCount--;
      }
    }
  });
  
  chartDataStats.totalPoints -= cleanedPoints;
  if (cleanedPoints > 0) {
    console.log(`🧹 Cleaned up ${cleanedPoints} old chart data points`);
  }
}

loadChartData();
initCSVFile();

// ======== ENHANCED RUNTIME STATE ========
const devices = {};
const jobs = {};
const sseClients = new Set();
const deviceTimers = new Map(); // For offline detection
let serverStats = {
  startTime: Date.now(),
  totalMessages: 0,
  totalCommands: 0,
  lastActivity: Date.now(),
  totalDevices: 0,
  onlineDevices: 0,
  offlineDevices: 0,
  mqttReconnects: 0,
  sseConnections: 0,
  conditionsTriggered: 0,
  schedulesRan: 0
};

// Dynamic runtime config (can be changed without restart)
let runtimeConfig = {
  deviceOfflineThreshold: CONFIG.deviceOfflineThreshold,
  maxChartDataPoints: CONFIG.maxChartDataPoints,
  saveInterval: CONFIG.saveInterval
};

// ======== ENHANCED HELPER FUNCTIONS ========
function emit(obj) {
  if (sseClients.size === 0) return;
  
  const str = `data: ${JSON.stringify(obj)}\n\n`;
  const deadClients = [];
  
  for (const client of sseClients) {
    try {
      client.res.write(str);
      client.lastActivity = Date.now();
      client.messagesSent = (client.messagesSent || 0) + 1;
    } catch (e) {
      console.warn('⚠️  SSE client write error:', e.message);
      deadClients.push(client);
    }
  }
  
  // Clean up dead connections
  deadClients.forEach(client => {
    sseClients.delete(client);
    try {
      client.res.end();
    } catch (e) {
      // Connection already closed
    }
  });
  
  if (deadClients.length > 0) {
    console.log(`🧹 Cleaned up ${deadClients.length} dead SSE connections`);
    serverStats.sseConnections = sseClients.size;
  }
}

function log(tag, msg) {
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}][${tag}] ${msg}`;
  console.log(logMessage);
  
  // Only emit important logs to reduce SSE traffic
  if (['mqtt', 'cmd', 'condition', 'schedule', 'device', 'error', 'gauge', 'chart'].includes(tag)) {
    emit({ 
      type: 'log', 
      tag, 
      msg, 
      timestamp,
      level: 'info'
    });
  }
  
  serverStats.lastActivity = Date.now();
}

function warn(tag, msg) {
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}][${tag}] ⚠️  ${msg}`;
  console.warn(logMessage);
  emit({ 
    type: 'log', 
    level: 'warn', 
    tag, 
    msg, 
    timestamp 
  });
  serverStats.lastActivity = Date.now();
}

function error(tag, msg) {
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}][${tag}] ❌ ${msg}`;
  console.error(logMessage);
  emit({ 
    type: 'log', 
    level: 'error', 
    tag, 
    msg, 
    timestamp 
  });
  serverStats.lastActivity = Date.now();
}

// ======== DEVICE OFFLINE DETECTION ========
function markDeviceOnline(chipId) {
  // Clear existing timer
  if (deviceTimers.has(chipId)) {
    clearTimeout(deviceTimers.get(chipId));
  }
  
  // Update device status if it was offline
  if (devices[chipId] && devices[chipId].status === 'offline') {
    devices[chipId].status = 'online';
    serverStats.onlineDevices++;
    serverStats.offlineDevices = Math.max(0, serverStats.offlineDevices - 1);
    
    emit({
      type: 'device_status_changed',
      chipId,
      status: 'online',
      timestamp: new Date().toISOString()
    });
    
    log('device', `${chipId} came back online`);
  }
  
  // Set new offline timer - ใช้ runtimeConfig แทน CONFIG
  const timer = setTimeout(() => {
    markDeviceOffline(chipId);
  }, runtimeConfig.deviceOfflineThreshold);
  
  deviceTimers.set(chipId, timer);
}

function markDeviceOffline(chipId) {
  if (devices[chipId] && devices[chipId].status !== 'offline') {
    devices[chipId].status = 'offline';
    devices[chipId].lastSeen = new Date().toISOString();
    
    serverStats.onlineDevices = Math.max(0, serverStats.onlineDevices - 1);
    serverStats.offlineDevices++;
    
    emit({
      type: 'device_status_changed',
      chipId,
      status: 'offline',
      timestamp: new Date().toISOString()
    });
    
    warn('device', `${chipId} went offline (no data for ${runtimeConfig.deviceOfflineThreshold}ms)`);
  }
  
  deviceTimers.delete(chipId);
}

// Apply new offline threshold to existing timers
function applyNewOfflineThreshold(newThreshold) {
  let updatedTimers = 0;
  
  deviceTimers.forEach((timer, chipId) => {
    // Clear existing timer
    clearTimeout(timer);
    
    // Set new timer with updated threshold
    const newTimer = setTimeout(() => {
      markDeviceOffline(chipId);
    }, newThreshold);
    
    deviceTimers.set(chipId, newTimer);
    updatedTimers++;
  });
  
  log('config', `Applied new offline threshold (${newThreshold}ms) to ${updatedTimers} active device timers`);
}

// ======== ENHANCED MQTT BRIDGE ========
const mqttOpts = {
  username: CONFIG.mqtt.username,
  password: CONFIG.mqtt.password,
  rejectUnauthorized: true,
  keepalive: 60,
  reconnectPeriod: 5000,
  connectTimeout: 30000,
  will: {
    topic: `${CONFIG.mqtt.base}/server/status`,
    payload: 'offline',
    qos: 1,
    retain: true
  }
};

const mqttClient = mqtt.connect(CONFIG.mqtt.url, mqttOpts);
let mqttStats = {
  connected: false,
  lastMessage: null,
  totalMessages: 0,
  reconnectCount: 0,
  subscriptions: []
};

mqttClient.on('connect', () => {
  mqttStats.connected = true;
  mqttStats.reconnectCount++;
  serverStats.mqttReconnects = mqttStats.reconnectCount;
  
  log('mqtt', `Connected to ${CONFIG.mqtt.url} (attempt #${mqttStats.reconnectCount})`);
  
  // Publish server online status
  mqttClient.publish(`${CONFIG.mqtt.base}/server/status`, JSON.stringify({
    status: 'online',
    timestamp: new Date().toISOString(),
    version: '2.0.0',
    features: ['dynamic_gauges', 'dynamic_charts', 'paired_conditions', 'offline_detection', 'enhanced_ui']
  }), { qos: 1, retain: true });
  
  const subscriptions = [
    `${CONFIG.mqtt.base}/+/telemetry`,
    `${CONFIG.mqtt.base}/+/ack`,
    `${CONFIG.mqtt.base}/+/status`,
    `${CONFIG.mqtt.base}/+/error`
  ];
  
  mqttClient.subscribe(subscriptions, { qos: 0 }, (err) => {
    if (err) {
      error('mqtt', `Subscribe error: ${err.message}`);
    } else {
      mqttStats.subscriptions = subscriptions;
      log('mqtt', `Subscribed to ${subscriptions.length} topics: ${subscriptions.join(', ')}`);
    }
  });
});

mqttClient.on('reconnect', () => {
  log('mqtt', `Reconnecting... (attempt ${mqttStats.reconnectCount + 1})`);
});

mqttClient.on('close', () => {
  mqttStats.connected = false;
  warn('mqtt', 'Connection closed');
});

mqttClient.on('offline', () => {
  mqttStats.connected = false;
  warn('mqtt', 'Client offline');
});

mqttClient.on('error', (e) => {
  mqttStats.connected = false;
  error('mqtt', `Connection error: ${e.message}`);
});

mqttClient.on('message', (topic, payloadBuf) => {
  try {
    serverStats.totalMessages++;
    mqttStats.totalMessages++;
    mqttStats.lastMessage = Date.now();
    
    const payload = payloadBuf.toString();
    const parts = topic.split('/');
    const chipId = parts[2];
    const type = parts[3];

    // Validate chipId format
    if (!/^[A-F0-9]{12}$/.test(chipId)) {
      warn('mqtt', `Invalid chipId format: ${chipId}`);
      return;
    }

    if (type === 'telemetry') {
      let data = {};
      try { 
        data = JSON.parse(payload); 
      } catch { 
        warn('mqtt', `Invalid JSON in telemetry from ${chipId}: ${payload}`);
        data = { raw: payload }; 
      }
      
      // Initialize device if not exists
      if (!devices[chipId]) {
        devices[chipId] = { 
          telemetry: {}, 
          relays: {}, 
          lastSeen: null, 
          status: 'online',
          firstSeen: new Date().toISOString()
        };
        serverStats.totalDevices++;
        serverStats.onlineDevices++;
        log('device', `New device registered: ${chipId}`);
        
        emit({
          type: 'device_registered',
          chipId,
          timestamp: new Date().toISOString()
        });
      }
      
      // Update device data and mark as online
      const prevTelemetry = { ...devices[chipId].telemetry };
      devices[chipId].telemetry = { ...devices[chipId].telemetry, ...data };
      devices[chipId].lastSeen = new Date().toISOString();
      devices[chipId].status = 'online';
      
      markDeviceOnline(chipId);

      // Log to CSV (async, non-blocking)
      setImmediate(() => logToCSV(chipId, data));
      
      // Update chart data (async, non-blocking)
      setImmediate(() => updateChartData(chipId, data));

      // Emit selective update (only changed values)
      const changedFields = {};
      Object.keys(data).forEach(key => {
        if (prevTelemetry[key] !== data[key]) {
          changedFields[key] = data[key];
        }
      });
      
      if (Object.keys(changedFields).length > 0) {
        emit({ 
          type: 'telemetry', 
          chipId, 
          data: changedFields,
          fullData: data,
          lastSeen: devices[chipId].lastSeen,
          status: devices[chipId].status
        });
        
        // Only log significant changes
        const significantFields = Object.keys(changedFields).filter(k => 
          !['uptime_ms', 'heap'].includes(k)
        );
        if (significantFields.length > 0) {
          log('tele', `${chipId} -> ${significantFields.join(', ')}`);
        }
      }
      
      // Check conditions and rules (async, non-blocking)
      setImmediate(() => {
        evalConditionsFor(chipId, data);
        evalRulesFor(chipId);
      });
      
      return;
    }

    if (type === 'ack') {
      let ack = {};
      try { 
        ack = JSON.parse(payload); 
      } catch { 
        warn('mqtt', `Invalid JSON in ack from ${chipId}: ${payload}`);
        ack = { raw: payload }; 
      }
      
      if (!devices[chipId]) {
        devices[chipId] = { 
          telemetry: {}, 
          relays: {}, 
          lastSeen: null, 
          status: 'online',
          firstSeen: new Date().toISOString()
        };
        serverStats.totalDevices++;
        serverStats.onlineDevices++;
      }
      
      if (ack.cmd && ack.echo !== undefined) {
        const prevState = devices[chipId].relays[ack.cmd];
        devices[chipId].relays[ack.cmd] = ack.echo;
        
        // Only emit if state actually changed
        if (prevState !== ack.echo) {
          emit({ 
            type: 'ack', 
            chipId, 
            ack,
            timestamp: new Date().toISOString()
          });
          log('ack', `${chipId} -> ${ack.cmd}=${ack.echo}`);
        }
      }
      
      devices[chipId].lastSeen = new Date().toISOString();
      markDeviceOnline(chipId);
      return;
    }

    if (type === 'status') {
      // Handle device status updates
      let status = {};
      try {
        status = JSON.parse(payload);
      } catch {
        status = { status: payload };
      }
      
      if (!devices[chipId]) {
        devices[chipId] = { 
          telemetry: {}, 
          relays: {}, 
          lastSeen: null, 
          status: 'online',
          firstSeen: new Date().toISOString()
        };
        serverStats.totalDevices++;
      }
      
      devices[chipId].lastSeen = new Date().toISOString();
      
      if (status.status === 'online') {
        markDeviceOnline(chipId);
      }
      
      return;
    }

    if (type === 'error') {
      // Handle device errors
      error('device', `${chipId} reported error: ${payload}`);
      
      emit({
        type: 'device_error',
        chipId,
        error: payload,
        timestamp: new Date().toISOString()
      });
      return;
    }
  } catch (e) { 
    error('mqtt', `Message processing error: ${e.message}`);
  }
});

function publishCommand({ chipId, channel = 'relay1', action = 'on', address = null, retries = 3 }) {
  return new Promise((resolve, reject) => {
    try {
      let topic, msg;
      
      // Validate inputs
      if (!/^[A-F0-9]{12}$/.test(chipId)) {
        throw new Error(`Invalid chipId format: ${chipId}`);
      }
      
      if (!['on', 'off'].includes(action)) {
        throw new Error(`Invalid action: ${action}. Must be 'on' or 'off'`);
      }
      
      // Check relay configuration
      const relayConfig = store.relayConfigs.find(r => r.channel === channel);
      
      if (relayConfig && relayConfig.type === 'rs485' && relayConfig.address) {
        // RS485 Modbus RTU format
        topic = `${CONFIG.mqtt.base}/${chipId}/cmd/modbus`;
        msg = JSON.stringify({
          type: 'modbus_rtu',
          address: relayConfig.address,
          function_code: 5, // Write Single Coil
          register: 0, // Coil address (usually 0 for relay)
          value: action === 'on' ? 1 : 0,
          channel: channel,
          timestamp: new Date().toISOString()
        });
      } else {
        // GPIO format (backward compatibility)
        topic = `${CONFIG.mqtt.base}/${chipId}/cmd/${channel}`;
        msg = String(action).toLowerCase();
      }
      
      const attemptPublish = (attempt) => {
        mqttClient.publish(topic, msg, { qos: 1, retain: false }, (err) => {
          if (err) {
            if (attempt < retries) {
              warn('cmd', `Publish attempt ${attempt} failed, retrying... (${err.message})`);
              setTimeout(() => attemptPublish(attempt + 1), 1000);
            } else {
              error('cmd', `Publish failed after ${retries} attempts: ${err.message}`);
              reject(new Error(`Failed to publish command after ${retries} attempts`));
            }
          } else {
            serverStats.totalCommands++;
            
            // Update local state immediately for better UX
            if (!devices[chipId]) {
              devices[chipId] = { 
                telemetry: {}, 
                relays: {}, 
                lastSeen: null, 
                status: 'online',
                firstSeen: new Date().toISOString()
              };
              serverStats.totalDevices++;
            }
            devices[chipId].relays[channel] = action;
            devices[chipId].lastSeen = new Date().toISOString();
            
            emit({ 
              type: 'command', 
              chipId, 
              channel, 
              action, 
              address: relayConfig ? relayConfig.address : null,
              timestamp: new Date().toISOString()
            });
            
            log('cmd', `${topic} <- ${msg} (attempt ${attempt})`);
            resolve({ chipId, channel, action, topic, attempt });
          }
        });
      };
      
      attemptPublish(1);
    } catch (error) {
      error('cmd', `Command preparation error: ${error.message}`);
      reject(error);
    }
  });
}

// ======== ENHANCED CONDITIONS SYSTEM WITH PAIRED CONDITIONS ========
function evalConditionsFor(chipId, telemetry) {
  try {
    // Group conditions by sensor and chipId for paired evaluation
    const conditionGroups = {};
    const activeConditions = store.conditions.filter(c => c.enabled !== false);
    
    for (const condition of activeConditions) {
      if (condition.chipId && condition.chipId !== chipId) continue;
      
      const value = telemetry[condition.sensor];
      if (value === undefined) continue;
      
      // Create grouping key for paired conditions
      const groupKey = `${condition.chipId || 'global'}_${condition.sensor}_${condition.targetChip || chipId}_${condition.targetChannel}`;
      
      if (!conditionGroups[groupKey]) {
        conditionGroups[groupKey] = {
          sensor: condition.sensor,
          value: value,
          conditions: [],
          targetChip: condition.targetChip || chipId,
          targetChannel: condition.targetChannel
        };
      }
      
      conditionGroups[groupKey].conditions.push(condition);
    }
    
    // Evaluate each group
    for (const group of Object.values(conditionGroups)) {
      evaluateConditionGroup(chipId, group);
    }
    
  } catch (error) {
    error('condition', `Evaluation error: ${error.message}`);
  }
}

function evaluateConditionGroup(chipId, group) {
  const { sensor, value, conditions, targetChip, targetChannel } = group;
  const numValue = parseFloat(value);
  
  // Separate ON and OFF conditions
  const onConditions = conditions.filter(c => c.action === 'on');
  const offConditions = conditions.filter(c => c.action === 'off');
  
  let shouldTurnOn = false;
  let shouldTurnOff = false;
  let triggeredCondition = null;
  
  // Check ON conditions
  for (const condition of onConditions) {
    const threshold = parseFloat(condition.threshold);
    let conditionMet = false;
    
    switch (condition.operator) {
      case '>': conditionMet = numValue > threshold; break;
      case '<': conditionMet = numValue < threshold; break;
      case '>=': conditionMet = numValue >= threshold; break;
      case '<=': conditionMet = numValue <= threshold; break;
      case '==': conditionMet = numValue === threshold; break;
    }
    
    if (conditionMet) {
      shouldTurnOn = true;
      triggeredCondition = condition;
      break;
    }
  }
  
  // Check OFF conditions
  for (const condition of offConditions) {
    const threshold = parseFloat(condition.threshold);
    let conditionMet = false;
    
    switch (condition.operator) {
      case '>': conditionMet = numValue > threshold; break;
      case '<': conditionMet = numValue < threshold; break;
      case '>=': conditionMet = numValue >= threshold; break;
      case '<=': conditionMet = numValue <= threshold; break;
      case '==': conditionMet = numValue === threshold; break;
    }
    
    if (conditionMet) {
      shouldTurnOff = true;
      triggeredCondition = condition;
      break;
    }
  }
  
  // Get current relay state
  const currentState = devices[targetChip]?.relays?.[targetChannel] || 'off';
  
  // Determine action based on conditions and current state
  let action = null;
  
  if (shouldTurnOn && currentState === 'off') {
    action = 'on';
  } else if (shouldTurnOff && currentState === 'on') {
    action = 'off';
  }
  
  // Execute action if needed
  if (action && triggeredCondition) {
    const relayConfig = store.relayConfigs.find(r => r.channel === targetChannel);
    
    publishCommand({
      chipId: targetChip,
      channel: targetChannel,
      action: action,
      address: relayConfig ? relayConfig.address : null
    }).then(() => {
      serverStats.conditionsTriggered++;
      
      emit({
        type: 'condition_triggered',
        conditionId: triggeredCondition.id,
        name: triggeredCondition.name,
        chipId: targetChip,
        sensor: sensor,
        value: value,
        threshold: triggeredCondition.threshold,
        operator: triggeredCondition.operator,
        action: action,
        previousState: currentState,
        conditionType: shouldTurnOn ? 'turn_on' : 'turn_off',
        timestamp: new Date().toISOString()
      });
      
      log('condition', `"${triggeredCondition.name}": ${sensor}=${value} ${triggeredCondition.operator} ${triggeredCondition.threshold} -> ${action} (was: ${currentState})`);
    }).catch(err => {
      error('condition', `Failed to execute condition "${triggeredCondition.name}": ${err.message}`);
    });
  }
}

// ======== ENHANCED RULES ENGINE ========
function evalRulesFor(chipId) {
  try {
    const d = devices[chipId];
    if (!d) return;
    
    const activeRules = store.rules.filter(r => r.enabled !== false);
    
    for (const r of activeRules) {
      if (r.when?.chipId && r.when.chipId !== chipId) continue;

      const { field, op, value } = r.when || {};
      const lhs = getByPath(d.telemetry, field);
      if (lhs === undefined) continue;

      if (compare(lhs, op, value)) {
        const t = r.then || {};
        const targetChip = t.chipId || chipId;
        const relayConfig = store.relayConfigs.find(rc => rc.channel === (t.channel || 'relay1'));
        
        publishCommand({ 
          chipId: targetChip, 
          channel: t.channel || 'relay1', 
          action: t.action || 'on',
          address: relayConfig ? relayConfig.address : null
        }).then(() => {
          emit({ 
            type: 'rule_fired', 
            ruleId: r.id, 
            name: r.name, 
            chipId: targetChip,
            timestamp: new Date().toISOString()
          });
          log('rule', `"${r.name}" fired for ${chipId}`);
        }).catch(err => {
          error('rule', `Failed to execute rule "${r.name}": ${err.message}`);
        });
      }
    }
  } catch (error) {
    error('rule', `Evaluation error: ${error.message}`);
  }
}

function getByPath(obj, pathStr) {
  if (!pathStr) return undefined;
  return pathStr.split('.').reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : undefined), obj);
}

function compare(a, op, b) {
  try {
    switch (op) {
      case '==': return a == b;
      case '===': return a === b;
      case '!=': return a != b;
      case '!==': return a !== b;
      case '>': return Number(a) > Number(b);
      case '>=': return Number(a) >= Number(b);
      case '<': return Number(a) < Number(b);
      case '<=': return Number(a) <= Number(b);
      case 'contains': return String(a).includes(String(b));
      default: return false;
    }
  } catch (error) {
    error('rule', `Comparison error: ${error.message}`);
    return false;
  }
}

// ======== ENHANCED SCHEDULER ========
function rescheduleAll() {
  try {
    // Cancel all existing jobs
    Object.values(jobs).forEach(j => {
      try {
        j.cancel();
      } catch (e) {
        // Job already cancelled
      }
    });
    
    const activeSchedules = store.schedules.filter(s => s.enabled !== false);
    let scheduled = 0;
    
    for (const s of activeSchedules) {
      try {
        const job = scheduleOne(s);
        if (job) {
          jobs[s.id] = job;
          scheduled++;
        }
      } catch (error) {
        error('scheduler', `Failed to schedule "${s.name}": ${error.message}`);
      }
    }
    
    log('scheduler', `Rescheduled ${scheduled}/${activeSchedules.length} jobs`);
  } catch (error) {
    error('scheduler', `Reschedule error: ${error.message}`);
  }
}

function scheduleOne(s) {
  try {
    let job;
    if (s.when?.type === 'once' && s.when.atISO) {
      const scheduleDate = new Date(s.when.atISO);
      if (scheduleDate > new Date()) {
        job = schedule.scheduleJob(scheduleDate, () => runSchedule(s));
      } else {
        warn('scheduler', `Schedule "${s.name}" is in the past, skipping`);
        return null;
      }
    } else if (s.when?.type === 'cron' && s.when.cron) {
      // Validate cron expression
      const cronParts = s.when.cron.split(' ');
      if (cronParts.length !== 6) {
        throw new Error(`Invalid cron expression: ${s.when.cron} (expected 6 parts)`);
      }
      job = schedule.scheduleJob(s.when.cron, () => runSchedule(s));
    }
    
    if (job) {
      log('scheduler', `Scheduled job: ${s.name || s.id} (${s.when?.cron || s.when?.atISO})`);
      return job;
    }
    return null;
  } catch (error) {
    error('scheduler', `Schedule creation error for "${s.name}": ${error.message}`);
    return null;
  }
}

function runSchedule(s) {
  try {
    const relayConfig = store.relayConfigs.find(r => r.channel === (s.channel || 'relay1'));
    
    publishCommand({ 
      chipId: s.chipId, 
      channel: s.channel || 'relay1', 
      action: s.action || 'on',
      address: relayConfig ? relayConfig.address : null
    }).then(() => {
      serverStats.schedulesRan++;
      
      emit({ 
        type: 'schedule_ran', 
        scheduleId: s.id, 
        name: s.name,
        chipId: s.chipId,
        channel: s.channel,
        action: s.action,
        timestamp: new Date().toISOString()
      });
      
      log('schedule', `"${s.name || s.id}" executed: ${s.chipId}/${s.channel}=${s.action}`);
    }).catch(err => {
      error('schedule', `Failed to execute schedule "${s.name}": ${err.message}`);
    });
  } catch (error) {
    error('schedule', `Execution error for "${s.name}": ${error.message}`);
  }
}

// Initialize scheduler
rescheduleAll();

// ======== ENHANCED HTTP API + SSE ========
const app = express();

// Enhanced security middleware
app.use(cors({
  origin: true,
  credentials: true,
  optionsSuccessStatus: 200
}));

app.use(bodyParser.json({ 
  limit: '2mb',
  verify: (req, res, buf) => {
    try {
      JSON.parse(buf);
    } catch (e) {
      res.status(400).json({ error: 'Invalid JSON' });
      throw new Error('Invalid JSON');
    }
  }
}));

app.use(bodyParser.urlencoded({ extended: true, limit: '2mb' }));

// Enhanced request logging middleware
app.use((req, res, next) => {
  const start = Date.now();
  const originalSend = res.send;
  
  res.send = function(data) {
    const duration = Date.now() - start;
    const statusColor = res.statusCode >= 400 ? '❌' : res.statusCode >= 300 ? '⚠️' : '✅';
    
    if (duration > 1000) {
      warn('http', `Slow request: ${req.method} ${req.path} - ${duration}ms ${statusColor}`);
    } else if (req.path !== '/api/events') { // Don't log SSE endpoint
      log('http', `${req.method} ${req.path} - ${duration}ms ${statusColor}`);
    }
    
    return originalSend.call(this, data);
  };
  
  next();
});

// Rate limiting for API endpoints
const rateLimits = new Map();
const RATE_LIMIT_WINDOW = 60000; // 1 minute
const RATE_LIMIT_MAX = 100; // requests per window

function checkRateLimit(req, res, next) {
  if (req.path === '/api/events') return next(); // Skip for SSE
  
  const clientId = req.ip || 'unknown';
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW;
  
  if (!rateLimits.has(clientId)) {
    rateLimits.set(clientId, []);
  }
  
  const requests = rateLimits.get(clientId);
  const recentRequests = requests.filter(time => time > windowStart);
  
  if (recentRequests.length >= RATE_LIMIT_MAX) {
    return res.status(429).json({ 
      error: 'Too many requests',
      retryAfter: Math.ceil((requests[0] + RATE_LIMIT_WINDOW - now) / 1000)
    });
  }
  
  recentRequests.push(now);
  rateLimits.set(clientId, recentRequests);
  next();
}

app.use(checkRateLimit);

// Serve static files with enhanced caching
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  etag: true,
  lastModified: true,
  setHeaders: (res, path) => {
    if (path.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

// ======== ENHANCED API ROUTES ========
// State endpoint with enhanced information
app.get('/api/state', (req, res) => {
  try {
    // Calculate device statistics
    const now = Date.now();
    const deviceStats = Object.entries(devices).reduce((stats, [chipId, device]) => {
      const lastSeenTime = device.lastSeen ? new Date(device.lastSeen).getTime() : 0;
      const isOnline = (now - lastSeenTime) <= runtimeConfig.deviceOfflineThreshold;
      
      if (isOnline) {
        stats.online++;
      } else {
        stats.offline++;
      }
      
      return stats;
    }, { online: 0, offline: 0 });
    
    serverStats.onlineDevices = deviceStats.online;
    serverStats.offlineDevices = deviceStats.offline;
    
    const response = { 
      devices,
      relayConfigs: store.relayConfigs,
      gaugeConfigs: store.gaugeConfigs,
      chartConfigs: store.chartConfigs,
      serverStats: {
        ...serverStats,
        uptime: Date.now() - serverStats.startTime,
        mqttConnected: mqttStats.connected,
        sseClients: sseClients.size,
        chartDataPoints: chartDataStats.totalPoints,
        chartDataDevices: chartDataStats.deviceCount,
        rateLimit: {
          current: rateLimits.size,
          window: RATE_LIMIT_WINDOW,
          max: RATE_LIMIT_MAX
        }
      },
      systemInfo: {
        version: '2.0.0',
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        memory: process.memoryUsage(),
        uptime: process.uptime()
      }
    };
    
    res.json(response);
  } catch (error) {
    error('api', `State endpoint error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error', details: error.message });
  }
});

app.get('/api/chart-data', (req, res) => {
  try {
    // Remove metadata before sending to client
    const clientData = { ...chartData };
    delete clientData._metadata;
    res.json(clientData);
  } catch (error) {
    error('api', `Chart data endpoint error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Enhanced command endpoint with validation and retry logic
app.post('/api/cmd', async (req, res) => {
  try {
    const { chipId, channel = 'relay1', action = 'on' } = req.body || {};
    
    // Input validation
    if (!chipId) {
      return res.status(400).json({ error: 'chipId is required' });
    }
    
    if (!/^[A-F0-9]{12}$/.test(chipId)) {
      return res.status(400).json({ error: 'Invalid chipId format (expected 12 hex digits)' });
    }
    
    if (!['on', 'off'].includes(action)) {
      return res.status(400).json({ error: 'action must be "on" or "off"' });
    }
    
    // Check if relay channel exists
    const relayConfig = store.relayConfigs.find(r => r.channel === channel);
    if (!relayConfig) {
      return res.status(400).json({ error: `Unknown relay channel: ${channel}` });
    }
    
    if (!relayConfig.enabled) {
      return res.status(400).json({ error: `Relay channel "${channel}" is disabled` });
    }
    
    // Check if device exists and is online
    const device = devices[chipId];
    if (device && device.status === 'offline') {
      return res.status(409).json({ 
        error: 'Device is offline',
        lastSeen: device.lastSeen 
      });
    }
    
    const result = await publishCommand({ 
      chipId, 
      channel, 
      action,
      address: relayConfig.address
    });
    
    res.json({ 
      success: true, 
      ...result,
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    error('api', `Command endpoint error: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
});

// ======== DYNAMIC CONFIG MANAGEMENT ENDPOINTS ========
app.get('/api/config', (req, res) => {
  try {
    res.json({
      ...runtimeConfig,
      availableSettings: {
        deviceOfflineThreshold: {
          description: 'Device offline detection threshold (ms)',
          min: 1000,
          max: 300000,
          default: 3000,
          current: runtimeConfig.deviceOfflineThreshold
        },
        maxChartDataPoints: {
          description: 'Maximum chart data points per device',
          min: 10,
          max: 1000,
          default: 100,
          current: runtimeConfig.maxChartDataPoints
        }
      }
    });
  } catch (error) {
    error('api', `Config GET error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/config', (req, res) => {
  try {
    const { deviceOfflineThreshold, maxChartDataPoints } = req.body;
    const oldConfig = { ...runtimeConfig };
    
    // Validate and update deviceOfflineThreshold
    if (deviceOfflineThreshold !== undefined) {
      if (typeof deviceOfflineThreshold !== 'number' || 
          deviceOfflineThreshold < 1000 || 
          deviceOfflineThreshold > 300000) {
        return res.status(400).json({ 
          error: 'deviceOfflineThreshold must be between 1000ms (1s) and 300000ms (5min)' 
        });
      }
      runtimeConfig.deviceOfflineThreshold = deviceOfflineThreshold;
    }
    
    // Validate and update maxChartDataPoints
    if (maxChartDataPoints !== undefined) {
      if (typeof maxChartDataPoints !== 'number' || 
          maxChartDataPoints < 10 || 
          maxChartDataPoints > 1000) {
        return res.status(400).json({ 
          error: 'maxChartDataPoints must be between 10 and 1000' 
        });
      }
      runtimeConfig.maxChartDataPoints = maxChartDataPoints;
      CONFIG.maxChartDataPoints = maxChartDataPoints;
    }
    
    // Apply changes immediately to existing device timers
    if (deviceOfflineThreshold !== undefined && deviceOfflineThreshold !== oldConfig.deviceOfflineThreshold) {
      applyNewOfflineThreshold(runtimeConfig.deviceOfflineThreshold);
    }
    
    // Broadcast config change to all SSE clients
    emit({
      type: 'config_changed',
      oldConfig,
      newConfig: runtimeConfig,
      timestamp: new Date().toISOString()
    });
    
    log('config', `Runtime config updated: ${JSON.stringify(req.body)}`);
    
    res.json({
      success: true,
      oldConfig,
      newConfig: runtimeConfig,
      message: 'Configuration updated successfully (no restart required)'
    });
    
  } catch (error) {
    error('api', `Config UPDATE error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ======== GAUGE MANAGEMENT ENDPOINTS ========
app.get('/api/gauges', (req, res) => {
  try {
    res.json(store.gaugeConfigs || []);
  } catch (error) {
    error('api', `Gauges GET error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/gauges', (req, res) => {
  try {
    const gauge = {
      id: uuidv4(),
      enabled: true,
      order: (store.gaugeConfigs?.length || 0) + 1,
      color: '#0EA5E9',
      icon: '📊',
      min: 0,
      createdAt: new Date().toISOString(),
      ...req.body
    };
    
    // Enhanced validation
    if (!gauge.name || !gauge.sensor || !gauge.unit || gauge.max === undefined) {
      return res.status(400).json({ error: 'name, sensor, unit, and max are required' });
    }
    
    if (gauge.name.length > 50) {
      return res.status(400).json({ error: 'name must be 50 characters or less' });
    }
    
    if (!/^[a-zA-Z0-9_]+$/.test(gauge.sensor)) {
      return res.status(400).json({ error: 'sensor must contain only letters, numbers, and underscores' });
    }
    
    // Check for duplicate sensor
    if (store.gaugeConfigs.some(g => g.sensor === gauge.sensor)) {
      return res.status(400).json({ error: 'sensor already exists' });
    }
    
    // Validate numeric values
    if (typeof gauge.max !== 'number' || typeof gauge.min !== 'number') {
      return res.status(400).json({ error: 'min and max must be numbers' });
    }
    
    if (gauge.min >= gauge.max) {
      return res.status(400).json({ error: 'min must be less than max' });
    }
    
    // Validate color format
    if (!/^#[0-9A-F]{6}$/i.test(gauge.color)) {
      return res.status(400).json({ error: 'color must be a valid hex color (e.g., #FF0000)' });
    }
    
    // Validate transform if provided
    if (gauge.transform && !['wifi_strength', 'percentage', 'invert'].includes(gauge.transform)) {
      return res.status(400).json({ error: 'transform must be one of: wifi_strength, percentage, invert' });
    }
    
    store.gaugeConfigs.push(gauge);
    persist.save(store);
    
    log('gauge', `Added gauge: ${gauge.name} (${gauge.sensor}) - ${gauge.min}-${gauge.max}${gauge.unit}`);
    res.status(201).json(gauge);
  } catch (error) {
    error('api', `Add gauge error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/gauges/:id', (req, res) => {
  try {
    const idx = store.gaugeConfigs.findIndex(g => g.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Gauge not found' });
    }
    
    const updates = { ...req.body, updatedAt: new Date().toISOString() };
    const original = store.gaugeConfigs[idx];
    
    // Prevent changing immutable fields
    delete updates.id;
    delete updates.createdAt;
    
    // Validate sensor change
    if (updates.sensor && updates.sensor !== original.sensor) {
      if (store.gaugeConfigs.some(g => g.sensor === updates.sensor && g.id !== req.params.id)) {
        return res.status(400).json({ error: 'sensor already exists' });
      }
    }
    
    store.gaugeConfigs[idx] = { ...original, ...updates };
    persist.save(store);
    
    log('gauge', `Updated gauge: ${store.gaugeConfigs[idx].name} (${JSON.stringify(updates)})`);
    res.json(store.gaugeConfigs[idx]);
  } catch (error) {
    error('api', `Update gauge error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/gauges/:id', (req, res) => {
  try {
    const idx = store.gaugeConfigs.findIndex(g => g.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Gauge not found' });
    }
    
    const [removed] = store.gaugeConfigs.splice(idx, 1);
    persist.save(store);
    
    log('gauge', `Deleted gauge: ${removed.name} (${removed.sensor})`);
    res.json(removed);
  } catch (error) {
    error('api', `Delete gauge error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Reorder gauges
app.put('/api/gauges/reorder', (req, res) => {
  try {
    const { gaugeIds } = req.body;
    if (!Array.isArray(gaugeIds)) {
      return res.status(400).json({ error: 'gaugeIds must be an array' });
    }
    
    // Update order based on position in array
    gaugeIds.forEach((id, index) => {
      const gauge = store.gaugeConfigs.find(g => g.id === id);
      if (gauge) {
        gauge.order = index + 1;
      }
    });
    
    // Sort by new order
    store.gaugeConfigs.sort((a, b) => (a.order || 0) - (b.order || 0));
    persist.save(store);
    
    log('gauge', `Reordered gauges: ${gaugeIds.length} items`);
    res.json({ success: true, gauges: store.gaugeConfigs });
  } catch (error) {
    error('api', `Reorder gauges error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ======== CHART MANAGEMENT ENDPOINTS ========
app.get('/api/charts', (req, res) => {
  try {
    res.json(store.chartConfigs || []);
  } catch (error) {
    error('api', `Charts GET error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/charts', (req, res) => {
  try {
    const chart = {
      id: uuidv4(),
      enabled: true,
      order: (store.chartConfigs?.length || 0) + 1,
      color: '#0EA5E9',
      icon: '📈',
      chartType: 'line',
      createdAt: new Date().toISOString(),
      ...req.body
    };
    
    // Enhanced validation
    if (!chart.name || !chart.sensor || !chart.unit) {
      return res.status(400).json({ error: 'name, sensor, and unit are required' });
    }
    
    if (!['line', 'bar', 'area'].includes(chart.chartType)) {
      return res.status(400).json({ error: 'chartType must be one of: line, bar, area' });
    }
    
    // Check for duplicate sensor
    if (store.chartConfigs.some(c => c.sensor === chart.sensor)) {
      return res.status(400).json({ error: 'sensor already exists' });
    }
    
    store.chartConfigs.push(chart);
    persist.save(store);
    
    log('chart', `Added chart: ${chart.name} (${chart.sensor}) - ${chart.chartType}`);
    res.status(201).json(chart);
  } catch (error) {
    error('api', `Add chart error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/charts/:id', (req, res) => {
  try {
    const idx = store.chartConfigs.findIndex(c => c.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Chart not found' });
    }
    
    const updates = { ...req.body, updatedAt: new Date().toISOString() };
    const original = store.chartConfigs[idx];
    
    // Prevent changing immutable fields
    delete updates.id;
    delete updates.createdAt;
    
    store.chartConfigs[idx] = { ...original, ...updates };
    persist.save(store);
    
    log('chart', `Updated chart: ${store.chartConfigs[idx].name}`);
    res.json(store.chartConfigs[idx]);
  } catch (error) {
    error('api', `Update chart error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/charts/:id', (req, res) => {
  try {
    const idx = store.chartConfigs.findIndex(c => c.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Chart not found' });
    }
    
    const [removed] = store.chartConfigs.splice(idx, 1);
    persist.save(store);
    
    log('chart', `Deleted chart: ${removed.name} (${removed.sensor})`);
    res.json(removed);
  } catch (error) {
    error('api', `Delete chart error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Reorder charts
app.put('/api/charts/reorder', (req, res) => {
  try {
    const { chartIds } = req.body;
    if (!Array.isArray(chartIds)) {
      return res.status(400).json({ error: 'chartIds must be an array' });
    }
    
    // Update order based on position in array
    chartIds.forEach((id, index) => {
      const chart = store.chartConfigs.find(c => c.id === id);
      if (chart) {
        chart.order = index + 1;
      }
    });
    
    // Sort by new order
    store.chartConfigs.sort((a, b) => (a.order || 0) - (b.order || 0));
    persist.save(store);
    
    log('chart', `Reordered charts: ${chartIds.length} items`);
    res.json({ success: true, charts: store.chartConfigs });
  } catch (error) {
    error('api', `Reorder charts error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ======== RELAY MANAGEMENT ENDPOINTS ========
app.get('/api/relays', (req, res) => {
  try {
    res.json(store.relayConfigs);
  } catch (error) {
    error('api', `Relays GET error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/relays', (req, res) => {
  try {
    const relay = {
      id: uuidv4(),
      enabled: true,
      type: 'gpio',
      address: null,
      icon: '🔘',
      createdAt: new Date().toISOString(),
      ...req.body
    };
    
    // Enhanced validation
    if (!relay.name || !relay.channel) {
      return res.status(400).json({ error: 'name and channel are required' });
    }
    
    if (!/^[a-zA-Z0-9_]+$/.test(relay.channel)) {
      return res.status(400).json({ error: 'channel must contain only letters, numbers, and underscores' });
    }
    
    if (relay.name.length > 50) {
      return res.status(400).json({ error: 'name must be 50 characters or less' });
    }
    
    // Check for duplicate channel
    if (store.relayConfigs.some(r => r.channel === relay.channel)) {
      return res.status(400).json({ error: 'channel already exists' });
    }
    
    // RS485 specific validation
    if (relay.type === 'rs485') {
      if (!relay.address || relay.address < 1 || relay.address > 255) {
        return res.status(400).json({ error: 'RS485 address must be between 1-255' });
      }
      if (store.relayConfigs.some(r => r.type === 'rs485' && r.address === relay.address)) {
        return res.status(400).json({ error: 'RS485 address already exists' });
      }
    }
    
    store.relayConfigs.push(relay);
    persist.save(store);
    
    log('relay', `Added relay: ${relay.name} (${relay.channel}) - ${relay.type}${relay.address ? `:${relay.address}` : ''}`);
    res.status(201).json(relay);
  } catch (error) {
    error('api', `Add relay error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.put('/api/relays/:id', (req, res) => {
  try {
    const idx = store.relayConfigs.findIndex(r => r.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Relay not found' });
    }
    
    const updates = { ...req.body, updatedAt: new Date().toISOString() };
    const original = store.relayConfigs[idx];
    
    // Prevent changing immutable fields
    delete updates.id;
    delete updates.createdAt;
    
    store.relayConfigs[idx] = { ...original, ...updates };
    persist.save(store);
    
    log('relay', `Updated relay: ${store.relayConfigs[idx].name} (${JSON.stringify(updates)})`);
    res.json(store.relayConfigs[idx]);
  } catch (error) {
    error('api', `Update relay error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.delete('/api/relays/:id', (req, res) => {
  try {
    const idx = store.relayConfigs.findIndex(r => r.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Relay not found' });
    }
    
    const [removed] = store.relayConfigs.splice(idx, 1);
    persist.save(store);
    
    log('relay', `Deleted relay: ${removed.name} (${removed.channel})`);
    res.json(removed);
  } catch (error) {
    error('api', `Delete relay error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ======== ENHANCED CRUD ROUTES ========
const crudRoutes = [
  { 
    path: 'buttons', 
    store: 'buttons',
    validation: (item) => {
      if (!item.name || !item.chipId || !item.channel || !item.action) {
        return 'name, chipId, channel, and action are required';
      }
      if (!/^[A-F0-9]{12}$/.test(item.chipId)) {
        return 'chipId must be 12 hex digits';
      }
      if (!['on', 'off'].includes(item.action)) {
        return 'action must be "on" or "off"';
      }
      return null;
    }
  },
  { 
    path: 'conditions', 
    store: 'conditions',
    validation: (item) => {
      if (!item.name || !item.sensor || !item.operator || !item.threshold || !item.targetChip || !item.targetChannel || !item.action) {
        return 'name, sensor, operator, threshold, targetChip, targetChannel, and action are required';
      }
      if (item.chipId && !/^[A-F0-9]{12}$/.test(item.chipId)) {
        return 'chipId must be 12 hex digits';
      }
      if (!/^[A-F0-9]{12}$/.test(item.targetChip)) {
        return 'targetChip must be 12 hex digits';
      }
      if (!['temp', 'humid', 'soil', 'lux', 'rssi'].includes(item.sensor)) {
        return 'sensor must be one of: temp, humid, soil, lux, rssi';
      }
      if (!['>', '<', '>=', '<=', '=='].includes(item.operator)) {
        return 'operator must be one of: >, <, >=, <=, ==';
      }
      if (!['on', 'off'].includes(item.action)) {
        return 'action must be "on" or "off"';
      }
      if (isNaN(parseFloat(item.threshold))) {
        return 'threshold must be a number';
      }
      return null;
    }
  },
  { 
    path: 'schedules', 
    store: 'schedules',
    validation: (item) => {
      if (!item.name || !item.chipId || !item.channel || !item.action || !item.when?.cron) {
        return 'name, chipId, channel, action, and when.cron are required';
      }
      if (!/^[A-F0-9]{12}$/.test(item.chipId)) {
        return 'chipId must be 12 hex digits';
      }
      if (!['on', 'off'].includes(item.action)) {
        return 'action must be "on" or "off"';
      }
      const cronParts = item.when.cron.split(' ');
      if (cronParts.length !== 6) {
        return 'cron expression must have 6 parts (second minute hour day month dayOfWeek)';
      }
      return null;
    }
  },
  { 
    path: 'rules', 
    store: 'rules',
    validation: (item) => {
      if (!item.name) {
        return 'name is required';
      }
      return null;
    }
  }
];

crudRoutes.forEach(({ path, store: storeName, validation }) => {
  // GET all
  app.get(`/api/${path}`, (req, res) => {
    try {
      const items = store[storeName] || [];
      res.json(items);
    } catch (error) {
      error('api', `${path} GET error: ${error.message}`);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
  
  // GET by ID
  app.get(`/api/${path}/:id`, (req, res) => {
    try {
      const item = store[storeName].find(x => x.id === req.params.id);
      if (!item) {
        return res.status(404).json({ error: 'Not found' });
      }
      res.json(item);
    } catch (error) {
      error('api', `${path} GET by ID error: ${error.message}`);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
  
  // POST create
  app.post(`/api/${path}`, (req, res) => {
    try {
      const item = { 
        id: uuidv4(), 
        enabled: true,
        createdAt: new Date().toISOString(),
        ...req.body 
      };
      
      // Validation
      if (validation) {
        const validationError = validation(item);
        if (validationError) {
          return res.status(400).json({ error: validationError });
        }
      }
      
      store[storeName].push(item);
      persist.save(store);
      
      // Special handling for schedules
      if (storeName === 'schedules') {
        try {
          const job = scheduleOne(item);
          if (job) {
            jobs[item.id] = job;
          }
        } catch (scheduleError) {
          error('scheduler', `Failed to schedule new item: ${scheduleError.message}`);
        }
      }
      
      log(storeName, `Added ${storeName.slice(0, -1)}: ${item.name || item.id}`);
      res.status(201).json(item);
    } catch (error) {
      error('api', `${path} POST error: ${error.message}`);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
  
  // PUT update
  app.put(`/api/${path}/:id`, (req, res) => {
    try {
      const idx = store[storeName].findIndex(x => x.id === req.params.id);
      if (idx === -1) {
        return res.status(404).json({ error: 'Not found' });
      }
      
      const updates = { 
        ...req.body, 
        updatedAt: new Date().toISOString() 
      };
      
      // Prevent changing immutable fields
      delete updates.id;
      delete updates.createdAt;
      
      const original = store[storeName][idx];
      store[storeName][idx] = { ...original, ...updates };
      
      // Special handling for schedules
      if (storeName === 'schedules') {
        try {
          if (jobs[req.params.id]) {
            jobs[req.params.id].cancel();
            delete jobs[req.params.id];
          }
          
          if (store[storeName][idx].enabled !== false) {
            const job = scheduleOne(store[storeName][idx]);
            if (job) {
              jobs[req.params.id] = job;
            }
          }
        } catch (scheduleError) {
          error('scheduler', `Failed to reschedule updated item: ${scheduleError.message}`);
        }
      }
      
      persist.save(store);
      log(storeName, `Updated ${storeName.slice(0, -1)}: ${store[storeName][idx].name || store[storeName][idx].id}`);
      res.json(store[storeName][idx]);
    } catch (error) {
      error('api', `${path} PUT error: ${error.message}`);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
  
  // DELETE
  app.delete(`/api/${path}/:id`, (req, res) => {
    try {
      const id = req.params.id;
      const idx = store[storeName].findIndex(x => x.id === id);
      if (idx === -1) {
        return res.status(404).json({ error: 'Not found' });
      }
      
      const [removed] = store[storeName].splice(idx, 1);
      
      // Special handling for schedules
      if (storeName === 'schedules' && jobs[id]) {
        try {
          jobs[id].cancel();
          delete jobs[id];
        } catch (scheduleError) {
          error('scheduler', `Failed to cancel deleted schedule: ${scheduleError.message}`);
        }
      }
      
      persist.save(store);
      log(storeName, `Deleted ${storeName.slice(0, -1)}: ${removed.name || removed.id}`);
      res.json(removed);
    } catch (error) {
      error('api', `${path} DELETE error: ${error.message}`);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
});

// ======== ENHANCED CSV EXPORT ========
app.get('/api/export-csv', (req, res) => {
  try {
    const date = new Date().toISOString().split('T')[0];
    const csvFile = getCsvFilePath(date);
    
    if (existsSync(csvFile)) {
      const stats = fs.statSync(csvFile);
      res.setHeader('Content-Length', stats.size);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="telemetry_${date}.csv"`);
      
      const stream = fs.createReadStream(csvFile);
      stream.pipe(res);
      
      log('export', `CSV exported: ${date} (${(stats.size / 1024).toFixed(2)} KB)`);
    } else {
      res.status(404).json({ error: 'CSV file not found for today' });
    }
  } catch (error) {
    error('api', `CSV export error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/export-csv/:date', (req, res) => {
  try {
    const date = req.params.date;
    
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD' });
    }
    
    // Check if date is not too far in the past (security measure)
    const requestedDate = new Date(date);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    
    if (requestedDate < thirtyDaysAgo) {
      return res.status(400).json({ error: 'Date is too old. Only last 30 days are available.' });
    }
    
    const csvFile = getCsvFilePath(date);
    
    if (existsSync(csvFile)) {
      const stats = fs.statSync(csvFile);
      res.setHeader('Content-Length', stats.size);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="telemetry_${date}.csv"`);
      
      const stream = fs.createReadStream(csvFile);
      stream.pipe(res);
      
      log('export', `CSV exported: ${date} (${(stats.size / 1024).toFixed(2)} KB)`);
    } else {
      res.status(404).json({ error: `CSV file not found for ${date}` });
    }
  } catch (error) {
    error('api', `CSV export error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ======== ENHANCED SSE ENDPOINT ========
app.get('/api/events', (req, res) => {
  try {
    // Enhanced SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Cache-Control');
    res.setHeader('X-Accel-Buffering', 'no'); // Disable Nginx buffering
    
    if (res.flushHeaders) {
      res.flushHeaders();
    }

    const client = { 
      res, 
      id: uuidv4().substring(0, 8),
      connectedAt: Date.now(),
      lastActivity: Date.now(),
      messagesSent: 0,
      userAgent: req.get('User-Agent') || 'unknown',
      ip: req.ip || 'unknown'
    };
    
    sseClients.add(client);
    serverStats.sseConnections = sseClients.size;
    
    log('sse', `Client connected: ${client.id} from ${client.ip} (total: ${sseClients.size})`);
    
    // Send initial connection confirmation with system info
    res.write(`data: ${JSON.stringify({ 
      type: 'connected', 
      clientId: client.id,
      serverTime: new Date().toISOString(),
      serverVersion: '2.0.0',
      features: ['dynamic_gauges', 'dynamic_charts', 'paired_conditions', 'offline_detection', 'enhanced_ui', 'rate_limiting'],
      stats: {
        totalDevices: Object.keys(devices).length,
        onlineDevices: serverStats.onlineDevices,
        offlineDevices: serverStats.offlineDevices,
        uptime: Date.now() - serverStats.startTime
      }
    })}\n\n`);
    
    // Handle client disconnect
    const cleanup = () => {
      sseClients.delete(client);
      serverStats.sseConnections = sseClients.size;
      log('sse', `Client disconnected: ${client.id} (total: ${sseClients.size}, sent: ${client.messagesSent} messages)`);
    };
    
    req.on('close', cleanup);
    req.on('error', (err) => {
      warn('sse', `Client error ${client.id}: ${err.message}`);
      cleanup();
    });
    
    // Send periodic keepalive to detect stale connections
    const keepaliveInterval = setInterval(() => {
      if (sseClients.has(client)) {
        try {
          res.write(`data: ${JSON.stringify({ 
            type: 'keepalive', 
            timestamp: new Date().toISOString(),
            clientId: client.id
          })}\n\n`);
          client.messagesSent++;
        } catch (e) {
          cleanup();
          clearInterval(keepaliveInterval);
        }
      } else {
        clearInterval(keepaliveInterval);
      }
    }, 30000); // Every 30 seconds
    
  } catch (error) {
    error('api', `SSE setup error: ${error.message}`);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ======== ENHANCED HEALTH CHECK ========
app.get('/api/health', (req, res) => {
  try {
    const uptime = Date.now() - serverStats.startTime;
    const memUsage = process.memoryUsage();
    
    const health = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: {
        ms: uptime,
        human: formatDuration(uptime)
      },
      server: {
        version: '2.0.0',
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid
      },
      mqtt: {
        connected: mqttStats.connected,
        totalMessages: mqttStats.totalMessages,
        reconnectCount: mqttStats.reconnectCount,
        subscriptions: mqttStats.subscriptions.length
      },
      devices: {
        total: Object.keys(devices).length,
        online: serverStats.onlineDevices,
        offline: serverStats.offlineDevices
      },
      connections: {
        sseClients: sseClients.size,
        rateLimitEntries: rateLimits.size
      },
      data: {
        chartDataPoints: chartDataStats.totalPoints,
        chartDataDevices: chartDataStats.deviceCount
      },
      configurations: {
        gauges: store.gaugeConfigs?.length || 0,
        charts: store.chartConfigs?.length || 0,
        relays: store.relayConfigs?.length || 0,
        conditions: store.conditions?.length || 0,
        schedules: store.schedules?.length || 0,
        buttons: store.buttons?.length || 0
      },
      memory: {
        rss: `${Math.round(memUsage.rss / 1024 / 1024)} MB`,
        heapTotal: `${Math.round(memUsage.heapTotal / 1024 / 1024)} MB`,
        heapUsed: `${Math.round(memUsage.heapUsed / 1024 / 1024)} MB`,
        external: `${Math.round(memUsage.external / 1024 / 1024)} MB`
      },
      stats: {
        totalMessages: serverStats.totalMessages,
        totalCommands: serverStats.totalCommands,
        conditionsTriggered: serverStats.conditionsTriggered,
        schedulesRan: serverStats.schedulesRan
      },
      runtimeConfig
    };
    
    res.json(health);
  } catch (error) {
    res.status(500).json({ 
      status: 'unhealthy', 
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// Utility function to format duration
function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  
  if (days > 0) return `${days}d ${hours % 24}h ${minutes % 60}m`;
  if (hours > 0) return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}

// ======== PERIODIC MAINTENANCE TASKS ========
// Clean up stale SSE connections every 2 minutes
setInterval(() => {
  const now = Date.now();
  const staleThreshold = 300000; // 5 minutes
  const staleClients = [];
  
  for (const client of sseClients) {
    if (now - client.lastActivity > staleThreshold) {
      staleClients.push(client);
    }
  }
  
  staleClients.forEach(client => {
    sseClients.delete(client);
    try {
      client.res.end();
    } catch (e) {
      // Connection already closed
    }
  });
  
  if (staleClients.length > 0) {
    log('sse', `Cleaned up ${staleClients.length} stale connections`);
    serverStats.sseConnections = sseClients.size;
  }
}, 120000);

// Clean up rate limiting data every 10 minutes
setInterval(() => {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW;
  let cleaned = 0;
  
  for (const [clientId, requests] of rateLimits) {
    const recentRequests = requests.filter(time => time > windowStart);
    if (recentRequests.length === 0) {
      rateLimits.delete(clientId);
      cleaned++;
    } else {
      rateLimits.set(clientId, recentRequests);
    }
  }
  
  if (cleaned > 0) {
    log('maintenance', `Cleaned up rate limiting data for ${cleaned} clients`);
  }
}, 600000);

// Periodic system stats logging
setInterval(() => {
  const memUsage = process.memoryUsage();
  log('stats', `Devices: ${serverStats.onlineDevices}/${Object.keys(devices).length} online | SSE: ${sseClients.size} | Memory: ${Math.round(memUsage.heapUsed / 1024 / 1024)}MB | Commands: ${serverStats.totalCommands} | Gauges: ${store.gaugeConfigs?.length || 0} | Charts: ${store.chartConfigs?.length || 0}`);
}, 300000); // Every 5 minutes

// ======== GRACEFUL SHUTDOWN HANDLING ========
async function gracefulShutdown(signal) {
  console.log(`\n🛑 Received ${signal}, shutting down gracefully...`);
  
  try {
    // บังคับบันทึกข้อมูลทันที
    persist.save(store, true);
    
    // บันทึก chart data ทันที
    if (chartDataStats.saveTimer) {
      clearTimeout(chartDataStats.saveTimer);
    }
    saveChartData();
    
    // ปิด CSV streams
    csvWriteStreams.forEach(stream => stream.end());
    csvWriteStreams.clear();
    
    // Stop accepting new connections
    server.close(() => {
      console.log('✅ HTTP server closed');
    });
    
    // Close MQTT connection
    if (mqttClient && mqttStats.connected) {
      await new Promise((resolve) => {
        mqttClient.publish(`${CONFIG.mqtt.base}/server/status`, JSON.stringify({
          status: 'offline',
          timestamp: new Date().toISOString(),
          reason: 'graceful_shutdown'
        }), { qos: 1, retain: true }, () => {
          mqttClient.end(false, () => {
            console.log('✅ MQTT connection closed');
            resolve();
          });
        });
      });
    }
    
    // Close all SSE connections
    sseClients.forEach(client => {
      try {
        client.res.write(`data: ${JSON.stringify({ type: 'server_shutdown' })}\n\n`);
        client.res.end();
      } catch (e) {
        // Connection already closed
      }
    });
    sseClients.clear();
    
    // Cancel all scheduled jobs
    Object.values(jobs).forEach(job => {
      try {
        job.cancel();
      } catch (e) {
        // Job already cancelled
      }
    });
    
    console.log('✅ Graceful shutdown completed');
    process.exit(0);
    
  } catch (error) {
    console.error('❌ Error during shutdown:', error);
    process.exit(1);
  }
}

// Handle shutdown signals
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  gracefulShutdown('uncaughtException');
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
  gracefulShutdown('unhandledRejection');
});

// ======== START SERVER ========
const server = app.listen(CONFIG.http.port, () => {
  console.log('\n🌱 ESP32 Smart Farm Dashboard Server - Enhanced Version');
  console.log(`🚀 Server running on port ${CONFIG.http.port}`);
  console.log(`📡 MQTT broker: ${CONFIG.mqtt.url}`);
  console.log(`🔧 Features enabled:`);
  console.log(`   • Dynamic Gauge Configuration (${store.gaugeConfigs?.length || 0} gauges)`);
  console.log(`   • Dynamic Chart Configuration (${store.chartConfigs?.length || 0} charts)`);
  console.log(`   • Real-time Config Updates (no restart required)`);
  console.log(`   • Paired Conditions System`);
  console.log(`   • Enhanced Device Offline Detection`);
  console.log(`   • Debounced File Persistence`);
  console.log(`   • Stream-based CSV Logging`);
  console.log(`   • Rate Limited API Endpoints`);
  console.log(`   • Enhanced SSE with Keepalive`);
  console.log(`📊 Current Status:`);
  console.log(`   • Relay Configs: ${store.relayConfigs?.length || 0}`);
  console.log(`   • Gauge Configs: ${store.gaugeConfigs?.length || 0}`);
  console.log(`   • Chart Configs: ${store.chartConfigs?.length || 0}`);
  console.log(`   • Button Configs: ${store.buttons?.length || 0}`);
  console.log(`   • Conditions: ${store.conditions?.length || 0}`);
  console.log(`   • Schedules: ${store.schedules?.length || 0}`);
  console.log(`   • Device Offline Threshold: ${runtimeConfig.deviceOfflineThreshold}ms`);
  console.log(`   • Max Chart Data Points: ${runtimeConfig.maxChartDataPoints}`);
  console.log(`📁 Data Storage:`);
  console.log(`   • Persistence File: ${CONFIG.persistFile}`);
  console.log(`   • Chart Data File: ${CONFIG.chartDataFile}`);
  console.log(`   • CSV Directory: ${CONFIG.csvDir}`);
  console.log(`⚡ Performance Optimizations:`);
  console.log(`   • Debounced file saves (2s delay)`);
  console.log(`   • Stream-based CSV logging`);
  console.log(`   • Selective SSE updates`);
  console.log(`   • Rate limiting (${RATE_LIMIT_MAX} req/min)`);
  console.log(`   • Automatic cleanup tasks`);
  console.log(`🔗 API Endpoints Available:`);
  console.log(`   • GET  /api/state - System state and devices`);
  console.log(`   • GET  /api/health - Health check and statistics`);
  console.log(`   • GET  /api/events - Server-Sent Events (SSE)`);
  console.log(`   • POST /api/cmd - Send device commands`);
  console.log(`   • CRUD /api/{gauges,charts,relays,buttons,conditions,schedules} - Configuration management`);
  console.log(`   • GET  /api/export-csv/{date?} - Export telemetry data`);
  console.log(`   • GET  /api/config - Runtime configuration`);
  console.log(`   • PUT  /api/config - Update runtime settings (no restart required)`);
  console.log(`📊 Dashboard URL: http://localhost:${CONFIG.http.port}`);
  console.log(`🔧 Admin Features:`);
  console.log(`   • Real-time device monitoring with offline detection`);
  console.log(`   • Dynamic gauge and chart configuration`);
  console.log(`   • Paired conditions (auto on/off based on sensor thresholds)`);
  console.log(`   • RS485 Modbus RTU relay support`);
  console.log(`   • Drag & drop reordering for UI components`);
  console.log(`   • Transform functions for sensor value conversion`);
  console.log(`   • Enhanced button states with visual feedback`);
  console.log(`   • Keyboard shortcuts for power users`);
  console.log(`   • Responsive design for mobile and desktop`);
  console.log(`\n💡 Tips:`);
  console.log(`   • Use Ctrl/Cmd + K to focus chip ID input`);
  console.log(`   • Use Ctrl/Cmd + E to export CSV data`);
  console.log(`   • Use Ctrl/Cmd + L to toggle log window`);
  console.log(`   • Device configs update in real-time without server restart`);
  console.log(`   • Monitor /api/health for system diagnostics`);
  console.log(`   • Check browser console for additional debugging info`);
  console.log(`\n✅ Server initialization complete!`);
  console.log(`🌱 Ready to accept connections from ESP32 devices...`);
  
  // Send startup notification to any connected SSE clients
  setTimeout(() => {
    if (sseClients.size > 0) {
      emit({
        type: 'server_ready',
        message: 'Server fully initialized and ready',
        timestamp: new Date().toISOString(),
        stats: {
          uptime: Date.now() - serverStats.startTime,
          totalConfigs: {
            gauges: store.gaugeConfigs?.length || 0,
            charts: store.chartConfigs?.length || 0,
            relays: store.relayConfigs?.length || 0,
            conditions: store.conditions?.length || 0,
            schedules: store.schedules?.length || 0,
            buttons: store.buttons?.length || 0
          },
          features: [
            'dynamic_gauges',
            'dynamic_charts', 
            'paired_conditions',
            'offline_detection',
            'enhanced_ui',
            'rate_limiting',
            'debounced_persistence',
            'stream_csv_logging',
            'rs485_modbus_support',
            'drag_drop_reorder',
            'transform_functions',
            'keyboard_shortcuts',
            'responsive_design'
          ]
        }
      });
    }
  }, 2000);
});

// Export for testing purposes
module.exports = {
  app,
  server,
  CONFIG,
  runtimeConfig,
  devices,
  store,
  emit,
  publishCommand,
  gracefulShutdown
};

  