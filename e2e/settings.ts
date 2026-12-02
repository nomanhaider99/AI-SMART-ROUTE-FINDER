/** Ports and database used by the end-to-end tests, separate from development. */
/** An admin account that exists only in the throwaway end-to-end database. */
export const E2E_ADMIN = {
  email: 'admin@e2e.example.com',
  password: 'only-for-the-end-to-end-database',
};

export const E2E_DATABASE = 'traffic_e2e';
export const API_PORT = 4100;
export const WEB_PORT = 3100;
export const WEB_URL = `http://localhost:${WEB_PORT}`;

/** The development database URL with the test database's name. */
export function e2eDatabaseUrl(developmentUrl: string): string {
  const url = new URL(developmentUrl);
  url.pathname = `/${E2E_DATABASE}`;
  return url.toString();
}
