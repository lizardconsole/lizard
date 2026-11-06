import { randomBytes } from "node:crypto";

export function random(length: number) {
  return randomBytes(length).toString("base64url");
}

export namespace random {
  export function hex(length: number) {
    return randomBytes(length).toString("hex");
  }
}
