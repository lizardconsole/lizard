import { DuckDBSession } from "./session";

export class LocalSession extends DuckDBSession {
  protected cancel(): void {
    this.conn.interrupt();
  }

  protected override release(interrupted: boolean): void {
    super.release(interrupted);
    try {
      this.instance.closeSync();
    } catch {}
  }
}
