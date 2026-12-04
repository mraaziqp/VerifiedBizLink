'use client';

import { useCallback, useState, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { QUOTE_BADGE } from './client';

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label className="text-xs font-semibold text-slate-600">{label}</Label>
      {children}
      {hint ? <p className="text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function NativeSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn('h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50', className)}
    />
  );
}

export function Pill({ status, children }: { status: string; children?: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize', QUOTE_BADGE[status] ?? 'bg-slate-100 text-slate-700')}>
      {children ?? status.replace('_', ' ')}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{children}</div>;
}

/** Runs an action with a busy flag; errors become a toast, success optionally too. */
export function useAction() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const result = await fn();
      if (success) toast({ title: success });
      return result;
    } catch (err) {
      toast({ title: 'That did not work', description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { busy, run, toast };
}
