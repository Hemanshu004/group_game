/** The title font as loaded by next/font (its real family name is hashed). */
export function displayFont(): string {
  if (typeof document === "undefined") return "sans-serif";
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font-lilita").trim();
  return v || "sans-serif";
}
