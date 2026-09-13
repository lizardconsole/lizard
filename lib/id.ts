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
