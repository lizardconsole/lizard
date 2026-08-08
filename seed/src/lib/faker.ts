// Realistic fake data via @faker-js/faker — a normal dependency of this
// isolated subproject (see seed/package.json), not the main app's
// package.json, so there's no dependency-pollution concern.
import { faker } from "@faker-js/faker";

export type FakerField = "name" | "user_name" | "catch_phrase" | "sentence";

const GENERATORS: Record<FakerField, () => string> = {
  name: () => faker.person.fullName(),
  user_name: () => faker.internet.username(),
  catch_phrase: () => faker.company.catchPhrase(),
  sentence: () => faker.lorem.sentence(),
};

/** N realistic values for one field kind, deterministic given the same seed. */
export function fakerField(field: FakerField, count: number, seed: number): string[] {
  faker.seed(seed);
  return Array.from({ length: count }, GENERATORS[field]);
}
