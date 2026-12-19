export const NO_AUTOFILL = {
  autoComplete: "off",
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-form-type": "other",
} as const;

export const NO_PASSWORD_AUTOFILL = {
  ...NO_AUTOFILL,
  autoComplete: "new-password",
} as const;
