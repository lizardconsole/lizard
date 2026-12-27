export async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard) throw new Error("Copying isn't supported here. Use HTTPS or a newer browser.");
  await navigator.clipboard.writeText(text);
}
