import { closePools as closePostgresPools } from "../postgres/pool";
import { closePools as closeMysqlPools } from "../mysql/pool";
import { closePools as closeMongoPools } from "../mongo/client";
import { closePools as closeMongoDuckdbPools } from "../mongo/duckdb-pool";
import { closePools as closeFilePools } from "../duckdb/pool";

export function closePools(connectionId: string): void {
  closePostgresPools(connectionId);
  closeMysqlPools(connectionId);
  closeMongoPools(connectionId);
  closeMongoDuckdbPools(connectionId);
  closeFilePools(connectionId);
}
