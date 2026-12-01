import type { Metadata } from 'next';
import { HistoryList } from '@/components/account/history-list';
import { RequireUser } from '@/components/account/require-user';

export const metadata: Metadata = { title: 'History' };

export default function HistoryPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8">
      <h1 className="text-3xl">Your searches</h1>
      <RequireUser path="/history" what="your search history">
        <HistoryList />
      </RequireUser>
    </div>
  );
}
