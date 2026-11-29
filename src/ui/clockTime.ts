/** A time of day as the app writes it, like `2:14 pm`. */
export function clockTime(iso: string): string {
  return new Date(iso)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .replace(/\s+/g, ' ')
    .toLowerCase();
}
