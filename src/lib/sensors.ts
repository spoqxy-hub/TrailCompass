import { useEffect, useRef, useState, useCallback, type RefObject } from 'react';
import { advance, bearing, delta, distance, wrap, type Fix, type Stored } from './trail';

type MotionAccess = { requestPermission?: () => Promise<PermissionState> };
type Battery = EventTarget & { level: number };
export async function permissions() {
  const orientation = window.DeviceOrientationEvent as unknown as MotionAccess | undefined;
  const motion = window.DeviceMotionEvent as unknown as MotionAccess | undefined;
  await Promise.allSettled([orientation?.requestPermission?.(), motion?.requestPermission?.()]);
}
export function getLocation(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(Error('GPS is unavailable on this device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      () => reject(Error('No GPS fix. Check location permission and try again.')),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  });
}
export function positionFix(p: GeolocationPosition, previous?: Fix): Fix {
  return {
    lat: p.coords.latitude,
    lon: p.coords.longitude,
    alt: p.coords.altitude ?? previous?.alt ?? 0,
    at: p.timestamp || Date.now(),
    accuracy: Math.round(p.coords.accuracy),
    source: 'gps',
  };
}
export function useSensors(
  data: RefObject<Stored>,
  live: boolean,
  commit: (p: Fix) => void,
  readAltitude: (p: Fix) => number | undefined,
) {
  const [heading, setHeading] = useState(42);
  const [poor, setPoor] = useState(false),
    [steps, setSteps] = useState(0),
    [compass, setCompass] = useState(false);
  const [battery, setBattery] = useState(-1),
    [elevationAvailable, setElevationAvailable] = useState(true);
  const azimuth = useRef(42),
    stepRef = useRef(0);
  const rotate = useCallback((v: number) => {
    azimuth.current = wrap(v);
    setHeading(Math.round(azimuth.current) % 360);
  }, []);
  const walk = useCallback(
    (count = 1) => {
      const { current: t, prefs } = data.current;
      if (t.ended || !t.runningSince) return;
      const meters = count * prefs.stride;
      stepRef.current += count;
      setSteps(stepRef.current);
      const p: Fix = {
        ...t.location,
        ...advance(t.location, azimuth.current, meters),
        source: 'motion',
        at: Date.now(),
        accuracy: Math.max(26, t.location.accuracy) + meters * 0.16,
      };
      p.alt = readAltitude(p) ?? t.location.alt;
      commit(p);
    },
    [commit, data, readAltitude],
  );
  useEffect(() => {
    if (!live) return;
    let stop = false,
      lastGPS = data.current.current.location.at,
      lastHeading = 0,
      lastStep = 0,
      lastMotion = 0,
      lastAbsolute = 0,
      ascending = false,
      lost = false,
      calibrated = false;
    let manager: Battery | undefined;
    const setLevel = () => {
      if (manager && !stop) setBattery(Math.round(manager.level * 100));
    };
    (navigator as Navigator & { getBattery?: () => Promise<Battery> })
      .getBattery?.()
      .then((m) => {
        if (stop) return;
        manager = m;
        setLevel();
        m.addEventListener('levelchange', setLevel);
      })
      .catch(() => {});
    const unavailable = () => {
      if (stop) return;
      lost = true;
      setPoor(true);
    };
    function smooth(raw: number) {
      const target = calibrated ? azimuth.current + delta(azimuth.current, raw) * 0.28 : raw;
      lastAbsolute = performance.now();
      calibrated = true;
      setCompass(true);
      rotate(target);
    }
    function orient(e: DeviceOrientationEvent) {
      const raw = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      const absolute =
        raw ??
        ((e.absolute || e.type === 'deviceorientationabsolute') && e.alpha !== null ? 360 - e.alpha : null);
      if (absolute === null || !Number.isFinite(absolute) || performance.now() - lastHeading < 100) return;
      lastHeading = performance.now();
      smooth(absolute + (screen.orientation?.angle ?? 0));
    }
    function motion(e: DeviceMotionEvent) {
      if (!lost || !calibrated) return;
      const clock = performance.now(),
        rate = e.rotationRate?.alpha;
      const interval = (clock - lastMotion) / 1000;
      lastMotion = clock;
      // Integrate device yaw only to bridge a short gap between absolute fixes.
      // A stale heading is never allowed to move the marker indefinitely.
      if (clock - lastAbsolute > 15000) {
        calibrated = false;
        setCompass(false);
        return;
      }
      if (
        clock - lastAbsolute > 200 &&
        interval > 0 &&
        interval < 0.25 &&
        rate != null &&
        Number.isFinite(rate)
      ) {
        rotate(azimuth.current - rate * interval);
      }
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null || a.y == null || a.z == null) return;
      const norm = Math.hypot(a.x, a.y, a.z),
        now = performance.now();
      if (norm < 10.3) ascending = false;
      if (norm > 11.6 && !ascending && now - lastStep > 330) {
        lastStep = now;
        ascending = true;
        walk();
      }
    }
    const watch = navigator.geolocation?.watchPosition(
      (p) => {
        if (stop) return;
        if (p.coords.accuracy > 25 || Date.now() - p.timestamp > 25000) {
          unavailable();
          return;
        }
        lastGPS = p.timestamp;
        const prev = data.current.current.location;
        let fix = positionFix(p, prev);
        if (p.coords.altitude == null) {
          const alt = readAltitude(fix);
          setElevationAvailable(alt !== undefined);
          fix.alt = alt ?? prev.alt;
        } else setElevationAvailable(true);
        if (p.coords.heading != null && Number.isFinite(p.coords.heading) && !lastHeading)
          smooth(p.coords.heading);
        else if (!lastHeading && distance(prev, fix) > Math.max(6, fix.accuracy))
          smooth(bearing(prev, fix));
        // Blend the first reacquired fix when still inside the estimated drift radius.
        if (lost && prev.source === 'motion' && distance(prev, fix) < Math.min(40, prev.accuracy)) {
          fix = { ...fix, lat: prev.lat * 0.2 + fix.lat * 0.8, lon: prev.lon * 0.2 + fix.lon * 0.8 };
        }
        lost = false;
        setPoor(false);
        commit(fix);
      },
      unavailable,
      { enableHighAccuracy: true, maximumAge: 2500, timeout: 12000 },
    );
    const timeout = setInterval(() => {
      if (Date.now() - lastGPS > 20000) unavailable();
    }, 2000);
    window.addEventListener('deviceorientation', orient);
    window.addEventListener('deviceorientationabsolute', orient as EventListener);
    window.addEventListener('devicemotion', motion);
    return () => {
      stop = true;
      clearInterval(timeout);
      if (watch !== undefined) navigator.geolocation?.clearWatch(watch);
      manager?.removeEventListener('levelchange', setLevel);
      window.removeEventListener('deviceorientation', orient);
      window.removeEventListener('deviceorientationabsolute', orient as EventListener);
      window.removeEventListener('devicemotion', motion);
    };
  }, [live, data, commit, walk, rotate, readAltitude]);
  return { heading, rotate, poor, steps, compass, battery, walk, elevationAvailable };
}
export function speak(text: string) {
  if (!('speechSynthesis' in window) || !window.SpeechSynthesisUtterance) return false;
  const voice = new SpeechSynthesisUtterance(text);
  voice.lang = 'en-US';
  voice.rate = 0.94;
  const english = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith('en') && v.localService);
  if (english) voice.voice = english;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(voice);
  return true;
}
