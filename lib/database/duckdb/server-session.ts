import type { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import { DUCKDB_URL, FEDERATED_QUERY_TIMEOUT } from "@/config";
import { quote } from "@/lib/database/query";
import { redactDuckDBUrl, type ServerTarget } from "@/lib/federation/duckdb-target";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { once } from "@/lib/promise";
import { DuckDBSession } from "./session";

const SERVER_ALIAS = "lizard_server";

const sessionLog = logger.child({ component: "duckdb", target: redactDuckDBUrl(DUCKDB_URL) });

interface AliasPool {
  idle: string[];
  count: number;
}

const aliases = createGlobal<AliasPool>("duckdb.server.aliases", () => ({ idle: [], count: 0 }));

function leaseAlias(): string {
  return aliases.idle.pop() ?? `${SERVER_ALIAS}_${aliases.count++}`;
}

export class ServerSession extends DuckDBSession {
  readonly #alias: string;

  private constructor(instance: DuckDBInstance, conn: DuckDBConnection, alias: string) {
    super(instance, conn);
    this.#alias = alias;
  }

  static async connect(instance: DuckDBInstance, target: ServerTarget): Promise<ServerSession> {
    const conn = await instance.connect();
    const session = new ServerSession(instance, conn, leaseAlias());
    try {
      await session.#attach(target);
      return session;
    } catch (e) {
      session[Symbol.dispose]();
      throw e;
    }
  }

  async #attach(target: ServerTarget): Promise<void> {
    const ssl = target.ssl ? "" : ", DISABLE_SSL true";
    await this.conn.run(
      `ATTACH IF NOT EXISTS ${quote(target.uri, "duckdb")} AS ${this.#alias} (TOKEN ${quote(target.token, "duckdb")}${ssl})`,
    );
    await this.conn.run(`CONNECT ${this.#alias}`);
    await this.conn.run(`SET SESSION max_execution_time = ${FEDERATED_QUERY_TIMEOUT}`);
  }

  protected cancel(): void {
    void once(this.#cancelQuery);
  }

  protected override release(interrupted: boolean): void {
    super.release(interrupted);
    if (!interrupted) {
      aliases.idle.push(this.#alias);
      return;
    }
    void this.#runOnClient(`DETACH DATABASE IF EXISTS ${this.#alias}`, "failed to detach an interrupted DuckDB server session");
  }

  readonly #cancelQuery = (): Promise<void> => {
    const name = quote(this.#alias, "duckdb");
    return this.#runOnClient(`FROM quack_cancel(${name}, quack_connection_id(${name}))`, "failed to cancel a query on the DuckDB server");
  };

  async #runOnClient(sql: string, failure: string): Promise<void> {
    try {
      const conn = await this.instance.connect();
      try {
        await conn.run(sql);
      } finally {
        conn.closeSync();
      }
    } catch (err) {
      sessionLog.warn({ err, alias: this.#alias }, failure);
    }
  }
}
