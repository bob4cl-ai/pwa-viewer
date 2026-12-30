/**
 * Accelerometer & Orientation Engine for PWA Viewer.
 *
 * Detects hardware accelerometer sensors (Generic Sensor API `Accelerometer`,
 * `DeviceMotionEvent` gravity vector, or `DeviceOrientationEvent`) and
 * computes true physical device orientation (0, 90, -90, 180).
 *
 * When "Ignore System Orientation Lock" is enabled, compares physical gravity
 * orientation against the OS-reported screen orientation angle and applies a
 * smooth CSS rotation to `.viewport-shell` so portrait/landscape follows the
 * physical device even when the OS home-screen orientation lock is turned on.
 */
export class OrientationManager {
  constructor(shellEl, onChange) {
    this.shellEl = shellEl;
    this.onChange = onChange;

    this.autoDetect = true;
    this.ignoreSystemLock = false;

    this.hasHardwareSensor = false;
    this.sensorSource = 'none'; // 'accelerometer' | 'devicemotion' | 'deviceorientation' | 'simulated' | 'none'
    this.permissionState = 'unknown'; // 'granted' | 'prompt' | 'denied' | 'unknown'

    this.osAngle = this._readOsAngle();
    this.physicalAngle = this.osAngle;
    this.simulatedAngle = null; // null | 0 | 90 | -90 | 180
    this.appliedForcedAngle = 0;

    // Low-pass filtered gravity vector
    this._gx = 0;
    this._gy = 9.8;
    this._candidateAngle = this.osAngle;
    this._candidateSince = 0;

    this._accel = null;
    this._boundMotion = this._handleDeviceMotion.bind(this);
    this._boundOrient = this._handleDeviceOrientation.bind(this);
    this._boundScreenChange = this._handleScreenChange.bind(this);
  }

  init({ autoDetect = true, ignoreSystemLock = false } = {}) {
    this.autoDetect = autoDetect;
    this.ignoreSystemLock = ignoreSystemLock;

    // Listen to OS screen orientation changes
    if (screen.orientation && screen.orientation.addEventListener) {
      screen.orientation.addEventListener('change', this._boundScreenChange);
    }
    window.addEventListener('orientationchange', this._boundScreenChange);
    window.addEventListener('resize', this._boundScreenChange);

    this._startSensors();
    this._recompute();
  }

  updateConfig({ autoDetect, ignoreSystemLock }) {
    if (typeof autoDetect === 'boolean') this.autoDetect = autoDetect;
    if (typeof ignoreSystemLock === 'boolean') this.ignoreSystemLock = ignoreSystemLock;
    this._recompute();
  }

  /**
   * Required on iOS 13+ Safari before DeviceMotionEvent streams gravity data.
   */
  async requestSensorPermission() {
    if (
      typeof DeviceMotionEvent !== 'undefined' &&
      typeof DeviceMotionEvent.requestPermission === 'function'
    ) {
      try {
        const res = await DeviceMotionEvent.requestPermission();
        this.permissionState = res;
        if (res === 'granted') {
          this._startSensors();
        }
        this._recompute();
        return res === 'granted';
      } catch {
        this.permissionState = 'denied';
        this._recompute();
        return false;
      }
    }
    this.permissionState = 'granted';
    this._startSensors();
    this._recompute();
    return true;
  }

  needsExplicitPermission() {
    return (
      typeof DeviceMotionEvent !== 'undefined' &&
      typeof DeviceMotionEvent.requestPermission === 'function' &&
      this.permissionState !== 'granted'
    );
  }

  /**
   * Allows testing portrait/landscape & lock-override behavior on desktop devices
   * that do not expose a hardware accelerometer.
   */
  setSimulatedAngle(angle) {
    this.simulatedAngle = angle;
    if (angle !== null) {
      this.physicalAngle = angle;
    } else {
      this.physicalAngle = this.osAngle;
    }
    this._recompute();
  }

  getState() {
    const effectivePhysical = this.simulatedAngle !== null ? this.simulatedAngle : this.physicalAngle;
    const isLandscape = Math.abs(effectivePhysical) === 90;
    return {
      hasHardwareSensor: this.hasHardwareSensor,
      sensorSource: this.simulatedAngle !== null ? 'simulated' : this.sensorSource,
      permissionState: this.permissionState,
      osAngle: this.osAngle,
      physicalAngle: effectivePhysical,
      appliedForcedAngle: this.appliedForcedAngle,
      orientationLabel: isLandscape ? 'Landscape' : 'Portrait',
      simulatedAngle: this.simulatedAngle,
      autoDetect: this.autoDetect,
      ignoreSystemLock: this.ignoreSystemLock,
    };
  }

  /**
   * Remaps pointer/touch screen deltas (dx, dy) into the rotated viewport-shell's
   * local coordinate system so swipes and pans feel 100% natural when CSS-rotated.
   */
  remapDelta(dx, dy) {
    switch (this.appliedForcedAngle) {
      case 90:
        return { dx: dy, dy: -dx };
      case -90:
        return { dx: -dy, dy: dx };
      case 180:
        return { dx: -dx, dy: -dy };
      default:
        return { dx, dy };
    }
  }

  _readOsAngle() {
    if (screen.orientation && typeof screen.orientation.angle === 'number') {
      const a = screen.orientation.angle;
      if (a === 270) return -90;
      return a;
    }
    if (typeof window.orientation === 'number') {
      return window.orientation;
    }
    return window.innerWidth > window.innerHeight ? 90 : 0;
  }

  _startSensors() {
    // 1. Prefer Generic Sensor API Accelerometer if available
    if (typeof window.Accelerometer === 'function') {
      try {
        if (this._accel) this._accel.stop();
        this._accel = new window.Accelerometer({ frequency: 12 });
        this._accel.addEventListener('reading', () => {
          this.hasHardwareSensor = true;
          this.sensorSource = 'accelerometer';
          this._ingestGravity(this._accel.x || 0, this._accel.y || 0);
        });
        this._accel.addEventListener('error', () => {
          this._attachLegacyMotion();
        });
        this._accel.start();
        return;
      } catch {
        // Fallback to DeviceMotionEvent
      }
    }
    this._attachLegacyMotion();
  }

  _attachLegacyMotion() {
    if (typeof window.DeviceMotionEvent !== 'undefined') {
      window.removeEventListener('devicemotion', this._boundMotion);
      window.addEventListener('devicemotion', this._boundMotion);
    }
    if (typeof window.DeviceOrientationEvent !== 'undefined') {
      window.removeEventListener('deviceorientation', this._boundOrient);
      window.addEventListener('deviceorientation', this._boundOrient);
    }
  }

  _handleDeviceMotion(e) {
    const acc = e.accelerationIncludingGravity;
    if (!acc || (acc.x === null && acc.y === null)) return;
    if (Math.abs(acc.x || 0) + Math.abs(acc.y || 0) + Math.abs(acc.z || 0) < 0.1) return;
    this.hasHardwareSensor = true;
    this.sensorSource = 'devicemotion';
    this._ingestGravity(acc.x || 0, acc.y || 0);
  }

  _handleDeviceOrientation(e) {
    if (this.sensorSource === 'accelerometer' || this.sensorSource === 'devicemotion') return;
    if (e.beta === null && e.gamma === null) return;
    this.hasHardwareSensor = true;
    this.sensorSource = 'deviceorientation';
    const beta = e.beta || 0;
    const gamma = e.gamma || 0;
    // Approximate gravity components from Euler tilt angles
    const gx = Math.sin((gamma * Math.PI) / 180) * 9.8;
    const gy = Math.sin((beta * Math.PI) / 180) * 9.8;
    this._ingestGravity(gx, gy);
  }

  _ingestGravity(rawX, rawY) {
    if (this.simulatedAngle !== null) return;

    // Low-pass filter to remove hand shake jitter
    const alpha = 0.25;
    this._gx = this._gx * (1 - alpha) + rawX * alpha;
    this._gy = this._gy * (1 - alpha) + rawY * alpha;

    const absX = Math.abs(this._gx);
    const absY = Math.abs(this._gy);

    // Ignore flat-on-table readings (gravity mostly along Z axis)
    if (Math.max(absX, absY) < 4.8) return;

    let detected = this.physicalAngle;
    // Hysteresis margin so diagonal tilts don't flicker
    if (absX > absY * 1.35) {
      detected = this._gx > 0 ? 90 : -90;
    } else if (absY > absX * 1.35) {
      detected = this._gy >= 0 ? 0 : 180;
    }

    const now = performance.now();
    if (detected !== this._candidateAngle) {
      this._candidateAngle = detected;
      this._candidateSince = now;
      return;
    }

    // Require 280ms stability before switching orientation
    if (detected !== this.physicalAngle && now - this._candidateSince > 280) {
      this.physicalAngle = detected;
      this._recompute();
    }
  }

  _handleScreenChange() {
    this.osAngle = this._readOsAngle();
    if (!this.hasHardwareSensor && this.simulatedAngle === null) {
      this.physicalAngle = this.osAngle;
    }
    this._recompute();
  }

  _recompute() {
    let forced = 0;
    const effectivePhysical =
      this.simulatedAngle !== null ? this.simulatedAngle : this.physicalAngle;

    if (this.autoDetect && this.ignoreSystemLock) {
      let diff = ((effectivePhysical - this.osAngle) % 360 + 360) % 360;
      if (diff === 270) diff = -90;
      if (diff === 90 || diff === -90 || diff === 180) {
        forced = diff;
      }
    }

    this.appliedForcedAngle = forced;
    if (this.shellEl) {
      this.shellEl.setAttribute('data-forced-angle', String(forced));
    }

    if (typeof this.onChange === 'function') {
      this.onChange(this.getState());
    }
  }
}
