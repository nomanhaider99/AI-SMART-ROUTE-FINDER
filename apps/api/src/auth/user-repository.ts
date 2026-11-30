import type { UserRole } from '@trf/shared';
import { eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import { users } from '../db/schema';

export interface User {
  id: number;
  email: string;
  passwordHash: string;
  role: UserRole;
  createdAt: Date;
}

export interface UserRepository {
  findById(id: number): Promise<User | undefined>;
  findByEmail(email: string): Promise<User | undefined>;
  /** Creates a normal user. Returns undefined if the email is taken. */
  create(email: string, passwordHash: string): Promise<User | undefined>;
}

export function createUserRepository(db: Database): UserRepository {
  return {
    findById: async (id) => {
      const [user] = await db.select().from(users).where(eq(users.id, id));
      return user;
    },
    findByEmail: async (email) => {
      const [user] = await db.select().from(users).where(eq(users.email, email));
      return user;
    },
    create: async (email, passwordHash) => {
      const [user] = await db
        .insert(users)
        .values({ email, passwordHash, role: 'user' })
        .onConflictDoNothing({ target: users.email })
        .returning();
      return user;
    },
  };
}
