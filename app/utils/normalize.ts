/** Strip trailing spaces/tabs per line, then trim the whole text; inner indentation is kept. */
export const normalizeMessage = (t: string) => t.replace(/[^\S\n]+$/gm, '').trim()
