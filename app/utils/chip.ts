/** What a click on an inline code chip does. `linked`: the chip is inside a link or file button. */
export const chipAction = (c: { linked: boolean; modifier: boolean; selected: boolean }): 'open' | 'copy' | 'none' =>
  c.linked && c.modifier ? 'open' : c.selected ? 'none' : 'copy'
