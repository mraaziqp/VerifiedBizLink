/**
 * ARP Cloud Solutions — Capability Event Outbox & Telemetry
 * 
 * Records immutable event logs for every significant state transition across
 * leads, quotes, and bookings without requiring heavy external message brokers.
 */

import { randomUUID } from 'crypto';
import db from '@/lib/db';
import type { ARPEvent, ARPEventType, ARPAppId } from './types';

let eventsTableEnsured = false;

export async function ensureARPEventsTable(): Promise<void> {
  if (eventsTableEnsured) return;
  await db`
    CREATE TABLE IF NOT EXISTS arp_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      business_id TEXT NOT NULL,
      origin_app_id TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_arp_events_business ON arp_events(business_id);
    CREATE INDEX IF NOT EXISTS idx_arp_events_type ON arp_events(event_type);
    CREATE INDEX IF NOT EXISTS idx_arp_events_created ON arp_events(created_at DESC);
  `;
  eventsTableEnsured = true;
}

export async function recordARPEvent(
  type: ARPEventType,
  businessId: string,
  originAppId: ARPAppId,
  entityId: string,
  payload: Record<string, unknown> = {}
): Promise<ARPEvent> {
  await ensureARPEventsTable();

  const id = `evt-${randomUUID()}`;
  const now = new Date().toISOString();
  const payloadJson = JSON.stringify(payload);

  await db`
    INSERT INTO arp_events (id, event_type, business_id, origin_app_id, entity_id, payload, created_at)
    VALUES (${id}, ${type}, ${businessId}, ${originAppId}, ${entityId}, ${payloadJson}::jsonb, ${now})
  `;

  return {
    id,
    type,
    businessId,
    originAppId,
    entityId,
    payload,
    timestamp: now,
    version: '1.0.0',
  };
}

export async function listARPEvents(
  businessId: string,
  limit = 50
): Promise<ARPEvent[]> {
  await ensureARPEventsTable();

  const rows = await db`
    SELECT id, event_type, business_id, origin_app_id, entity_id, payload, created_at
    FROM arp_events
    WHERE business_id = ${businessId}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;

  return rows.map((r) => ({
    id: String(r.id),
    type: r.event_type as ARPEventType,
    businessId: String(r.business_id),
    originAppId: r.origin_app_id as ARPAppId,
    entityId: String(r.entity_id),
    payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : (r.payload || {}),
    timestamp: new Date(r.created_at).toISOString(),
    version: '1.0.0',
  }));
}
