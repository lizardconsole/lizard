// Google Meet-style readable id: groups of lowercase letters separated by
// hyphens (default shape "xxx-xxxx-xxx", e.g. "abc-defg-hij") — reads and
// pastes better in a URL than a UUID. Not cryptographically unguessable and
// not globally unique the way a real UUID is — fine for a locally-scoped
// identifier (a conversation id in one browser's own storage, say) where the
// collision odds at that scale are irrelevant (26^10 ≈ 1.4e14 combinations
// for the default shape), not for anything security-sensitive or shared
// across a large namespace.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

function randomGroup(length: number): string {
  let group = "";
  for (let i = 0; i < length; i++) {
    group += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return group;
}

export function randomId(groupLengths: number[] = [3, 4, 3]): string {
  return groupLengths.map(randomGroup).join("-");
}

export function idfy<T extends object>(items: T[]): (T & { id: string })[] {
  return items.map((item) => ({ ...item, id: crypto.randomUUID() }));
}
