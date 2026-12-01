import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <div className="mx-auto w-full max-w-md space-y-4 px-4 py-16">
      <h1 className="text-3xl">This page does not exist</h1>
      <p>The address may be mistyped, or the page may have moved.</p>
      <Button asChild size="lg">
        <Link href="/map">Go to the map</Link>
      </Button>
    </div>
  );
}
