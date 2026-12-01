import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Planner } from '@/components/planner/planner';

export const metadata: Metadata = { title: 'Map' };

export default function MapPage() {
  return (
    <Suspense>
      <Planner />
    </Suspense>
  );
}
