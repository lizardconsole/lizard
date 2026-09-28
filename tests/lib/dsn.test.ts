import { describe, it, expect } from "vitest";
import { DuckDBInstance } from "@duckdb/node-api";
import { parse as parsePgConnectionString } from "pg-connection-string";
import ConnectionString from "mongodb-connection-string-url";
import { forMySQL, forPostgres, forMongo } from "@/lib/federation/dsn";

describe("forMySQL", () => {
  it("double-quotes each field", () => {
    expect(forMySQL({ host: "h", port: 1, user: "u", password: "p", database: "d" })).toBe('host="h" port=1 user="u" password="p" db="d"');
  });

  it("escapes backslashes and embedded double quotes", () => {
    expect(forMySQL({ host: "h", port: 1, user: "u", password: 'a\\b"c', database: "d" })).toBe(
      'host="h" port=1 user="u" password="a\\\\b\\"c" db="d"',
    );
  });
});

describe("forPostgres", () => {
  it("percent-encodes each field and appends sslmode only when ssl is set", () => {
    expect(forPostgres({ host: "h", port: 1, user: "u", password: "p", database: "d", ssl: false })).toBe("postgresql://u:p@h:1/d");
    expect(forPostgres({ host: "h", port: 1, user: "u", password: "p", database: "d", ssl: true })).toBe(
      "postgresql://u:p@h:1/d?sslmode=require",
    );
  });

  it("contains a host value that looks like a URI-injection attempt", () => {
    const uri = forPostgres({
      host: "real-host.internal/../evil_db?sslmode=disable",
      port: 5432,
      user: "u",
      password: "p",
      database: "mydb",
      ssl: true,
    });
    const parsed = parsePgConnectionString(uri);
    expect(parsed.host).toBe("real-host.internal/../evil_db?sslmode=disable");
    expect(parsed.port).toBe("5432");
    expect(parsed.database).toBe("mydb");
  });
});

describe("forMongo", () => {
  it("joins comma-separated hosts, filling in the default port only where missing", () => {
    const uri = forMongo({
      host: "host1, host2:27018",
      port: 27017,
      user: "u",
      password: "p",
      database: "d",
      ssl: false,
    });
    const cs = new ConnectionString(uri);
    expect(cs.hosts).toEqual(["host1:27017", "host2:27018"]);
  });

  it("sets directConnection only for a single host, and tls when ssl is set", () => {
    const single = new ConnectionString(forMongo({ host: "h", port: 27017, user: "u", password: "p", database: "d", ssl: true }));
    expect(single.searchParams.get("directConnection")).toBe("true");
    expect(single.searchParams.get("tls")).toBe("true");

    const multi = new ConnectionString(forMongo({ host: "h1,h2", port: 27017, user: "u", password: "p", database: "d", ssl: false }));
    expect(multi.searchParams.has("directConnection")).toBe(false);
  });

  it("contains a host value that looks like a URI-injection attempt", () => {
    const uri = forMongo({
      host: "real-host.internal/../evil_db?tls=false",
      port: 27017,
      user: "u",
      password: "p",
      database: "mydb",
      ssl: true,
    });
    const cs = new ConnectionString(uri);
    expect(cs.hosts).toEqual(["real-host.internal%2F..%2Fevil_db%3Ftls%3Dfalse:27017"]);
    expect(cs.pathname).toBe("/mydb");
    expect(cs.searchParams.has("tls")).toBe(true);
    expect(cs.searchParams.get("tls")).toBe("true");
  });

  it("brackets a bare IPv6 host and fills in the connection's port", () => {
    const uri = forMongo({ host: "2001:db8::1", port: 27017, user: "u", password: "p", database: "d", ssl: false });
    const cs = new ConnectionString(uri);
    expect(cs.hosts).toEqual(["[2001:db8::1]:27017"]);
  });

  it("keeps a bracketed IPv6 host's own explicit port instead of the connection's port", () => {
    const uri = forMongo({ host: "[2001:db8::1]:27018", port: 27017, user: "u", password: "p", database: "d", ssl: false });
    const cs = new ConnectionString(uri);
    expect(cs.hosts).toEqual(["[2001:db8::1]:27018"]);
  });

  it("resolves a bracketed IPv6 host with no port suffix to the connection's port", () => {
    const uri = forMongo({ host: "[2001:db8::1]", port: 27019, user: "u", password: "p", database: "d", ssl: false });
    const cs = new ConnectionString(uri);
    expect(cs.hosts).toEqual(["[2001:db8::1]:27019"]);
  });

  it("handles a mixed IPv6 + hostname multi-host list", () => {
    const uri = forMongo({ host: "2001:db8::1, host2:27018", port: 27017, user: "u", password: "p", database: "d", ssl: false });
    const cs = new ConnectionString(uri);
    expect(cs.hosts).toEqual(["[2001:db8::1]:27017", "host2:27018"]);
  });
});

async function attachAndCaptureError(dsn: string): Promise<string> {
  const instance = await DuckDBInstance.create(":memory:");
  const conn = await instance.connect();
  await conn.run("INSTALL mysql");
  await conn.run("LOAD mysql");
  try {
    await conn.run(`ATTACH '${dsn.replace(/'/g, "''")}' AS t (TYPE mysql, READ_ONLY)`);
    return "OK";
  } catch (err) {
    return (err as Error).message;
  }
}

describe("forMySQL against the real DuckDB mysql extension", () => {
  it("is parsed as the intended host/port, not as a literal-quote-mangled or split value", async () => {
    const dsn = forMySQL({ host: "127.0.0.1", port: 1, user: "u", password: "p", database: "d" });
    const message = await attachAndCaptureError(dsn);
    expect(message).not.toContain("Unknown server host");
    expect(message).not.toContain("Unrecognized configuration parameter");
    expect(message).toContain("127.0.0.1");
  }, 20_000);

  it("contains a password value that looks like a DSN-injection attempt", async () => {
    const dsn = forMySQL({
      host: "127.0.0.1",
      port: 1,
      user: "u",
      password: 'x" port=9999 extra="y',
      database: "d",
    });
    const message = await attachAndCaptureError(dsn);
    expect(message).not.toContain("Unrecognized configuration parameter");
    expect(message).toContain("127.0.0.1");
  }, 20_000);
});
