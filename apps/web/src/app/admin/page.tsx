import type { Metadata } from 'next';
import { AdminDashboard } from '@/components/admin/admin-dashboard';

export const metadata: Metadata = { title: 'Admin' };

export default function AdminPage() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8">
      <h1 className="text-3xl">Admin dashboard</h1>
      <AdminDashboard />
    </div>
  );
}
