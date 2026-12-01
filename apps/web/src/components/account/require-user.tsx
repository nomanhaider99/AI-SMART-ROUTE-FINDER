'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useAuth } from '@/components/auth-context';
import { Loading } from '@/components/notice';
import { Button } from '@/components/ui/button';

export function RequireUser({
  path,
  what,
  children,
}: {
  path: string;
  what: string;
  children: ReactNode;
}) {
  const { user } = useAuth();
  if (user === undefined) return <Loading label="Checking your session..." />;
  if (user === null) {
    return (
      <div className="space-y-3">
        <p>Log in to see {what}.</p>
        <Button asChild size="lg">
          <Link href={`/login?next=${path}`}>Log in</Link>
        </Button>
      </div>
    );
  }
  return children;
}
