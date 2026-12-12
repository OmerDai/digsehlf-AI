// Usage: npm run make-admin -- <username or email>
// Promotes an existing account to admin.
import { pool, one } from '../server/db.js';

const login = process.argv[2];
if (!login) {
  console.error('Usage: npm run make-admin -- <username or email>');
  process.exit(1);
}
const user = await one(
  `UPDATE users SET role = 'admin' WHERE lower(username) = lower($1) OR lower(email) = lower($1) RETURNING username`,
  [login],
);
console.log(user ? `${user.username} is now an admin.` : `No account found for "${login}".`);
await pool.end();
process.exit(user ? 0 : 1);
