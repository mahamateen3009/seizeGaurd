import { useCallback, useEffect, useRef, useState } from 'react';
import { haversineDistanceMeters, type Coordinates } from '../lib/geo';

export type GeoStatus = 'idle' | 'watching' | 'denied' | 'unavailable' | 'error';

interface UseGeolocationOptions {
  enabled: boolean;
  onLocationChange?: (coords: Coordinates) => void | Promise<void>;
}

export function useGeolocation({ enabled, onLocationChange }: UseGeolocationOptions) {
  const [coords, setCoords] = useState<Coordinates | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const lastSyncedRef = useRef<{ coords: Coordinates; timestamp: number } | null>(null);
  const callbackRef = useRef(onLocationChange);
  callbackRef.current = onLocationChange;

  const handlePosition = useCallback((position: GeolocationPosition) => {
    const nextCoords: Coordinates = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    };
    setCoords(nextCoords);
    setAccuracy(position.coords.accuracy);
    setStatus('watching');
    setErrorMessage(null);

    const now = Date.now();
    const prev = lastSyncedRef.current;
    const movedMeters = prev ? haversineDistanceMeters(prev.coords, nextCoords) : Infinity;
    const elapsedMs = prev ? now - prev.timestamp : Infinity;

    if (movedMeters >= 15 || elapsedMs >= 15000) {
      lastSyncedRef.current = { coords: nextCoords, timestamp: now };
      void callbackRef.current?.(nextCoords);
    }
  }, []);

  const handleError = useCallback((err: GeolocationPositionError) => {
    if (err.code === err.PERMISSION_DENIED) {
      setStatus('denied');
      setErrorMessage('Location permission denied. Enable GPS to share live distance.');
    } else if (err.code === err.POSITION_UNAVAILABLE) {
      setStatus('unavailable');
      setErrorMessage('Location signal currently unavailable.');
    } else {
      setStatus('error');
      setErrorMessage('Unable to fetch GPS fix right now.');
    }
  }, []);

  const coordsRef = useRef<Coordinates | null>(null);
  coordsRef.current = coords;

  const requestRefresh = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Geolocation is not supported on this device.');
      return;
    }

    navigator.geolocation.getCurrentPosition(handlePosition, handleError, {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 5000,
    });
  }, [handlePosition, handleError]);

  const getFreshLocation = useCallback(async (): Promise<Coordinates | null> => {
    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Geolocation is not supported on this device.');
      return coordsRef.current;
    }

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const nextCoords: Coordinates = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          setCoords(nextCoords);
          setAccuracy(position.coords.accuracy);
          setStatus('watching');
          setErrorMessage(null);
          lastSyncedRef.current = { coords: nextCoords, timestamp: Date.now() };
          void callbackRef.current?.(nextCoords);
          resolve(nextCoords);
        },
        (err) => {
          handleError(err);
          resolve(coordsRef.current);
        },
        {
          enableHighAccuracy: true,
          timeout: 4500,
          maximumAge: 10000,
        }
      );
    });
  }, [handleError]);

  useEffect(() => {
    if (!enabled) return;

    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Geolocation is not supported on this device.');
      return;
    }

    setStatus('watching');
    const watchId = navigator.geolocation.watchPosition(handlePosition, handleError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 10000,
    });

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [enabled, handlePosition, handleError]);

  return {
    coords,
    accuracy,
    status,
    errorMessage,
    requestRefresh,
    getFreshLocation,
  };
}

