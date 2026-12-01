import type { Metadata } from 'next';
import { RequireUser } from '@/components/account/require-user';
import { SavedList } from '@/components/account/saved-list';

export const metadata: Metadata = { title: 'Saved routes' };

export default function SavedPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8">
      <h1 className="text-3xl">Saved routes</h1>
      <RequireUser path="/saved" what="your saved routes">
        <SavedList />
      </RequireUser>
    </div>
  );
}
