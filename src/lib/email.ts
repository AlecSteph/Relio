const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,63}$/i;

export function isEmail(value: string) {
  return value.length <= 254 && EMAIL_PATTERN.test(value);
}
