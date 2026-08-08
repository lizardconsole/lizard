// support_service (MySQL): tickets, referencing users_service.customers.id
// by the same 1..1000 range (cross-engine, no real FK possible).
import { fakerField } from "../lib/faker.js";
import { mysqlConnect, mysqlInsertBatch, mysqlTableExists, mysqlTransaction } from "../lib/mysql.js";

const TICKET_COUNT = 500;
const STATUSES = ["open", "pending", "closed"];

export async function seedSupportService(): Promise<void> {
  const conn = await mysqlConnect({
    host: "support-db",
    port: 3306,
    database: "support_service",
    user: "root",
    password: "root",
  });
  try {
    if (await mysqlTableExists(conn, "tickets")) {
      console.log("[seed] support_service: already seeded, skipping");
      return;
    }

    await conn.query(`
      CREATE TABLE tickets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        customer_id INT NOT NULL,
        subject VARCHAR(255) NOT NULL,
        status ENUM('open', 'pending', 'closed') NOT NULL DEFAULT 'open',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    for (const stmt of [
      "CREATE USER IF NOT EXISTS 'lizard_read'@'%' IDENTIFIED BY 'lizard_read'",
      "CREATE USER IF NOT EXISTS 'lizard_write'@'%' IDENTIFIED BY 'lizard_write'",
      "GRANT SELECT ON support_service.* TO 'lizard_read'@'%'",
      "GRANT SELECT, INSERT, UPDATE, DELETE ON support_service.* TO 'lizard_write'@'%'",
      "FLUSH PRIVILEGES",
    ]) {
      await conn.query(stmt);
    }

    const subjects = fakerField("sentence", TICKET_COUNT, 3001);

    await mysqlTransaction(conn, async () => {
      const rows = subjects.map((subject, i) => [
        (i % 1000) + 1,
        subject,
        STATUSES[i % STATUSES.length],
      ]);
      await mysqlInsertBatch(conn, "tickets", ["customer_id", "subject", "status"], rows);
    });

    console.log(`[seed] support_service: ${TICKET_COUNT} tickets`);
  } finally {
    await conn.end();
  }
}
