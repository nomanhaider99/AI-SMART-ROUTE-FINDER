'use client';

import { LogOut, Moon, Route, Sun } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from './auth-context';

const LINKS = [
  { href: '/map', label: 'Map', signedIn: false },
  { href: '/problem', label: 'Problem', signedIn: false },
  { href: '/saved', label: 'Saved', signedIn: true },
  { href: '/history', label: 'History', signedIn: true },
] as const;

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  // Both icons are rendered and CSS shows one, so server and client HTML match.
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      aria-label="Switch between light and dark mode"
      onClick={() => {
        setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
      }}
    >
      <Moon className="dark:hidden" aria-hidden />
      <Sun className="hidden dark:block" aria-hidden />
    </Button>
  );
}

export function SiteHeader() {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const [failed, setFailed] = useState(false);

  return (
    <header className="z-[1100] border-b bg-card">
      <div className="flex min-h-14 flex-wrap items-center gap-x-5 gap-y-1 px-4 py-1.5">
        <Link href="/" className="flex items-center gap-2 text-base font-extrabold">
          <span className="grid size-8 place-items-center rounded-md bg-sign text-sign-foreground">
            <Route className="size-5" aria-hidden />
          </span>
          <span className="sr-only sm:not-sr-only">Smart Traffic Route Finder</span>
        </Link>

        <nav aria-label="Main" className="order-3 w-full sm:order-none sm:w-auto">
          <ul className="flex gap-1">
            {[
              ...LINKS.filter((link) => !link.signedIn || user),
              ...(user?.role === 'admin' ? [{ href: '/admin', label: 'Admin' }] : []),
            ].map(({ href, label }) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={pathname === href ? 'page' : undefined}
                  className={cn(
                    'block rounded-md px-2.5 py-1.5 text-sm font-semibold hover:bg-muted',
                    pathname === href && 'bg-accent text-accent-foreground',
                  )}
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          {user ? (
            <>
              <span className="hidden max-w-52 truncate text-sm text-muted-foreground md:inline">
                {user.email}
              </span>
              <Button
                variant="outline"
                size="lg"
                onClick={() => {
                  setFailed(false);
                  logout().catch(() => {
                    setFailed(true);
                  });
                }}
              >
                <LogOut aria-hidden />
                {failed ? 'Retry log out' : 'Log out'}
              </Button>
            </>
          ) : user === null ? (
            <>
              <Button asChild variant="ghost" size="lg">
                <Link href="/login">Log in</Link>
              </Button>
              <Button asChild size="lg">
                <Link href="/register">Create account</Link>
              </Button>
            </>
          ) : null}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
