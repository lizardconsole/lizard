export { v7 } from "uuid";

export const UUID_V7_SQL = `
  lower(
    substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 1, 8) || '-' ||
    substr(printf('%012x', CAST(unixepoch('subsec') * 1000 AS INTEGER)), 9, 4) || '-' ||
    '7' || substr(hex(randomblob(2)), 1, 3) || '-' ||
    substr('89ab', (abs(random()) % 4) + 1, 1) || substr(hex(randomblob(2)), 1, 3) || '-' ||
    hex(randomblob(6))
  )
`;
