'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CandlePoint, LiveCandleUpdateMessage } from '@/types/liveCandle';
import { useMarketDataStatus, useStompTopicMessages } from './useMarketData';
import { RawMessage } from '@/lib/marketDataSocket';

export type CandleGlowType = 'high-up' | 'low-down' | 'close-up' | 'close-down';

export interface EnrichedLiveCandle extends CandlePoint {
  instrumentKey: string;
  label: string; // e.g. "9:15", "9:20", "9:25"
  lastGlow?: CandleGlowType;
  lastGlowTimestamp?: number;
}

function normalizeKey(key: string): string {
  return key.replace(/-/g, '|').trim();
}

function formatLabel(startTime: string): string {
  const parts = startTime.split(':');
  if (parts.length >= 2) {
    return `${Number(parts[0])}:${parts[1]}`;
  }
  return startTime;
}

function matchesRain(instrumentKey: string, names?: Record<string, string>): boolean {
  if (!instrumentKey) return false;
  const upperKey = instrumentKey.toUpperCase();
  if (upperKey.includes('RAIN') || upperKey.includes('INE855B01025')) return true;
  if (names) {
    const name = (names[instrumentKey] || names[instrumentKey.replace('-', '|')] || names[instrumentKey.replace('|', '-')])?.toUpperCase();
    if (name && name.includes('RAIN')) return true;
  }
  return false;
}

/**
 * Manages 5-minute real-time candles from backend stream (/topic/candles) and snapshot (/api/candles/snapshot).
 */
export function useLiveCandles(backendBase: string, enabled = true, names?: Record<string, string>) {
  const [candlesByInstrument, setCandlesByInstrument] = useState<Record<string, EnrichedLiveCandle[]>>({});
  const candlesRef = useRef<Record<string, Record<string, EnrichedLiveCandle>>>({});
  const { status: socketStatus } = useMarketDataStatus(enabled);

  const applyCandleMap = useCallback((candleMapByInstrument: Record<string, CandlePoint[]>) => {
    if (!candleMapByInstrument || typeof candleMapByInstrument !== 'object') return;
    const now = Date.now();
    let hasChanges = false;
    const currentStore = candlesRef.current;

    for (const [rawKey, candleList] of Object.entries(candleMapByInstrument)) {
      if (!rawKey || !Array.isArray(candleList)) continue;
      const key = normalizeKey(rawKey);
      if (!currentStore[key]) {
        currentStore[key] = {};
      }

      for (const rawCandle of candleList) {
        if (!rawCandle?.startTime) continue;
        const existing = currentStore[key][rawCandle.startTime];
        let glow: CandleGlowType | undefined = existing?.lastGlow;
        let glowTimestamp = existing?.lastGlowTimestamp;

        if (existing) {
          if (rawCandle.high > existing.high) {
            glow = 'high-up';
            glowTimestamp = now;
          } else if (rawCandle.low < existing.low) {
            glow = 'low-down';
            glowTimestamp = now;
          } else if (rawCandle.close > existing.close) {
            glow = 'close-up';
            glowTimestamp = now;
          } else if (rawCandle.close < existing.close) {
            glow = 'close-down';
            glowTimestamp = now;
          }
        }

        currentStore[key][rawCandle.startTime] = {
          ...rawCandle,
          instrumentKey: key,
          label: formatLabel(rawCandle.startTime),
          lastGlow: glow,
          lastGlowTimestamp: glowTimestamp,
        };
        hasChanges = true;
      }
    }

    if (hasChanges) {
      const nextState: Record<string, EnrichedLiveCandle[]> = {};
      for (const [k, candleMap] of Object.entries(currentStore)) {
        const sorted = Object.values(candleMap).sort((a, b) => a.startTime.localeCompare(b.startTime));
        nextState[k] = sorted.length > 3 ? sorted.slice(-3) : sorted;
      }
      setCandlesByInstrument(nextState);
    }
  }, []);

  const fetchSnapshot = useCallback(async () => {
    if (!backendBase) return;
    try {
      const res = await fetch(`${backendBase}/api/candles/snapshot`, { cache: 'no-store' });
      if (!res.ok) {
        console.warn(`Could not fetch candles snapshot: ${res.status}`);
        return;
      }
      const data = (await res.json()) as Record<string, CandlePoint[]>;
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        for (const [k, list] of Object.entries(data)) {
          if (matchesRain(k, names)) {
            console.log('[RAIN SNAPSHOT CANDLES]', k, list);
          }
        }
        applyCandleMap(data);
      }
    } catch (e) {
      console.warn('Failed to load /api/candles/snapshot:', e);
    }
  }, [backendBase, applyCandleMap, names]);

  useEffect(() => {
    if (enabled) {
      void fetchSnapshot();
    }
  }, [enabled, fetchSnapshot]);

  const prevStatus = useRef(socketStatus);
  useEffect(() => {
    if (prevStatus.current !== 'connected' && socketStatus === 'connected' && enabled) {
      void fetchSnapshot();
    }
    prevStatus.current = socketStatus;
  }, [socketStatus, enabled, fetchSnapshot]);

  const onCandleMessage = useCallback((raw: RawMessage) => {
    if (typeof raw !== 'string') return;
    try {
      const payload = JSON.parse(raw) as LiveCandleUpdateMessage;
      if (payload && payload.candles && typeof payload.candles === 'object' && !Array.isArray(payload.candles)) {
        for (const [k, list] of Object.entries(payload.candles)) {
          if (matchesRain(k, names) && Array.isArray(list)) {
            for (const c of list) {
              console.log(`[RAIN CANDLE TICK] ${k} ${c.startTime}->${c.endTime} O:${c.open} H:${c.high} L:${c.low} C:${c.close} Vol:${c.volume} complete:${c.complete}`);
            }
          }
        }
        applyCandleMap(payload.candles);
        void fetchSnapshot();
      }
    } catch (err) {
      console.warn('Error parsing /topic/candles message:', err);
    }
  }, [applyCandleMap, fetchSnapshot, names]);

  useStompTopicMessages('/topic/candles', onCandleMessage, enabled);

  return {
    candlesByInstrument,
    refreshSnapshot: fetchSnapshot,
  };
}
