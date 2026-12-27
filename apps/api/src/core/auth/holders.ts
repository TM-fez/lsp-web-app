import { sql, type Kysely } from 'kysely';
import type { Database } from '../../db/types.js';

/**
 * Active people who hold a permission (from their role or granted to them) AND work at this
 * property — admins work everywhere. For alerts that belong to a job, not to the whole house.
 */
export async function holdersOf(db: Kysely<Database>, permission: string, propertyId: string | null): Promise<string[]> {
  const res = await sql<{ id: string }>`
    SELECT u.id FROM users u JOIN roles ro ON ro.id = u.role_id
     WHERE u.active
       AND (EXISTS (SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                     WHERE rp.role_id = u.role_id AND p.name = ${permission})
            OR EXISTS (SELECT 1 FROM user_permissions up JOIN permissions p ON p.id = up.permission_id
                        WHERE up.user_id = u.id AND p.name = ${permission}))
       AND (ro.name = 'admin'
            OR (${propertyId}::uuid IS NOT NULL
                AND EXISTS (SELECT 1 FROM user_properties x WHERE x.user_id = u.id AND x.property_id = ${propertyId}::uuid)))
  `.execute(db);
  return res.rows.map((r) => r.id);
}
