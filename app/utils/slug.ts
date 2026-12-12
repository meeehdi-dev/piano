/** Branch-name suggestion from a chat title: [a-z0-9-], max 50; empty if nothing usable. */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '')
