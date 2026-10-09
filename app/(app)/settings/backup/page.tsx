import type { Metadata } from "next";
import { BackupClient } from "./backup-client";

export const metadata: Metadata = { title: "Backup" };

export default function BackupPage() {
  return <BackupClient />;
}
