/**
 * Selects a random color from a predefined palette.
 * This is used to assign a default avatar color to new users.
 * @returns {string} A hex color code.
 */
export function getRandomColor() {
  const colors = ["#0044CC", "#002B5C", "#FFD700", "#FF6B6B", "#4ECDC4"];
  return colors[Math.floor(Math.random() * colors.length)];
}

/** What the sign-up forms store on a new account. */
export function signupMetadata(name: string | undefined) {
  return name ? { name, avatar_color: getRandomColor() } : undefined;
}
