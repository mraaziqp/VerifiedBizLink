'use client';

import React from 'react';
import type { ARPCapability } from '@/lib/arp/types';
import { CAPABILITY_ORIGIN_REGISTRY } from '@/lib/arp/provenance';

export interface ARPPoweredByProps {
  capability?: ARPCapability;
  mode?: 'compact' | 'extended' | 'pill' | 'footer';
  className?: string;
  showLogo?: boolean;
}

export const ARPPoweredBy: React.FC<ARPPoweredByProps> = ({
  capability,
  mode = 'compact',
  className = '',
  showLogo = true,
}) => {
  const originInfo = capability ? CAPABILITY_ORIGIN_REGISTRY[capability] : null;

  // Cloud Icon for ARP Cloud Solutions
  const CloudIcon = (
    <svg
      className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0 inline-block"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </svg>
  );

  if (mode === 'pill') {
    return (
      <div
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 shadow-sm ${className}`}
      >
        {showLogo && CloudIcon}
        <span>Powered by</span>
        <a
          href="https://arpcloudsolutions.co.za"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          ARP Cloud Solutions
        </a>
        {originInfo && (
          <>
            <span className="text-slate-300 dark:text-slate-600">•</span>
            <a
              href={originInfo.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition"
              title={originInfo.description}
            >
              Engine: <span className="font-semibold">{originInfo.engine}</span>
            </a>
          </>
        )}
      </div>
    );
  }

  if (mode === 'footer') {
    return (
      <div
        className={`w-full py-4 px-6 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 text-center text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 ${className}`}
      >
        <div className="flex items-center gap-2">
          {showLogo && CloudIcon}
          <span>
            Powered by{' '}
            <a
              href="https://arpcloudsolutions.co.za"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
            >
              ARP Cloud Solutions
            </a>
          </span>
        </div>
        {originInfo && (
          <div className="text-slate-400 dark:text-slate-500 text-[11px]">
            {originInfo.badgeText}
          </div>
        )}
      </div>
    );
  }

  // Default compact or extended
  return (
    <div
      className={`inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 select-none ${className}`}
    >
      {showLogo && CloudIcon}
      <span>Powered by</span>
      <a
        href="https://arpcloudsolutions.co.za"
        target="_blank"
        rel="noopener noreferrer"
        className="font-semibold text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
      >
        ARP Cloud Solutions
      </a>
      {mode === 'extended' && originInfo && (
        <>
          <span className="text-slate-300 dark:text-slate-600">•</span>
          <span>Engine:</span>
          <a
            href={originInfo.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-slate-700 dark:text-slate-300 hover:underline"
            title={originInfo.description}
          >
            {originInfo.engine}
          </a>
        </>
      )}
    </div>
  );
};
