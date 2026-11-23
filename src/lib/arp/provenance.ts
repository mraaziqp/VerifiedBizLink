/**
 * ARP Cloud Solutions — Provenance & Engine Credit Registry
 * 
 * Manages official attribution and gives explicit credit to the originating applications
 * across the ecosystem as instructed by the Master Directive.
 */

import type { ARPCapability, ARPEcosystemAttribution } from './types';

export const CAPABILITY_ORIGIN_REGISTRY: Record<
  ARPCapability,
  {
    engine: string;
    url: string;
    description: string;
    badgeText: string;
  }
> = {
  bookings: {
    engine: 'ShareHub',
    url: 'https://market.arpcloudsolutions.co.za',
    description: 'PostgreSQL scheduling, slot locking and cryptographic handover PIN engine',
    badgeText: 'Bookings powered by ShareHub • Built on ARP Cloud Solutions',
  },
  quotes: {
    engine: 'Hustle Studio',
    url: 'https://hustlestudio.co.za',
    description: 'South African 15% VAT quotation engine, dynamic line items & PDF generator',
    badgeText: 'Quotation engine powered by Hustle Studio • Built on ARP Cloud Solutions',
  },
  leads: {
    engine: 'Hustle Studio',
    url: 'https://hustlestudio.co.za',
    description: 'Multi-stage enquiry CRM pipeline with automated client follow-ups',
    badgeText: 'Lead management powered by Hustle Studio • Built on ARP Cloud Solutions',
  },
  pos: {
    engine: 'VerifiedBizLink',
    url: 'https://verifiedbizlink.co.za',
    description: 'High-density retail POS terminal, shifts, barcode engine & double-entry ledger',
    badgeText: 'Retail POS powered by VerifiedBizLink • Built on ARP Cloud Solutions',
  },
  diagnostics: {
    engine: 'Spark & Spanner',
    url: 'https://sparkandspanner.co.za',
    description: 'Automotive diagnostics, OBD metrics & technical service job cards',
    badgeText: 'Diagnostics & Job Cards powered by Spark & Spanner • Built on ARP Cloud Solutions',
  },
};

/**
 * Returns the canonical attribution metadata object for any response or document.
 */
export function getProvenanceAttribution(capability: ARPCapability): ARPEcosystemAttribution {
  const meta = CAPABILITY_ORIGIN_REGISTRY[capability];
  return {
    poweredBy: 'ARP Cloud Solutions',
    attributionUrl: 'https://arpcloudsolutions.co.za',
    capability,
    originEngine: meta.engine,
    originUrl: meta.url,
    badgeText: meta.badgeText,
  };
}

/**
 * Attaches attribution metadata to an outgoing API payload.
 */
export function withAttribution<T extends Record<string, unknown>>(
  capability: ARPCapability,
  data: T
): T & { _arpEcosystem: ARPEcosystemAttribution } {
  return {
    ...data,
    _arpEcosystem: getProvenanceAttribution(capability),
  };
}
