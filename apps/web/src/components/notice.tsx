import { AlertTriangle, CheckCircle2, Info, LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const KINDS = {
  info: { icon: Info, className: 'border-border bg-muted', role: 'status' },
  success: { icon: CheckCircle2, className: 'border-success/50 bg-card', role: 'status' },
  error: { icon: AlertTriangle, className: 'border-destructive/60 bg-card', role: 'alert' },
} as const;

export function Notice({
  kind = 'info',
  children,
  className,
}: {
  kind?: keyof typeof KINDS;
  children: ReactNode;
  className?: string;
}) {
  const { icon: Icon, className: kindClass, role } = KINDS[kind];
  return (
    <div
      role={role}
      className={cn('flex gap-2.5 rounded-md border p-3 text-sm', kindClass, className)}
    >
      <Icon
        aria-hidden
        className={cn(
          'mt-0.5 size-4 shrink-0',
          kind === 'error' && 'text-destructive',
          kind === 'success' && 'text-success',
        )}
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <LoaderCircle aria-hidden className="size-4 animate-spin" />
      {label}
    </p>
  );
}
