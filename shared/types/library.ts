/** Skills (`skills/<name>/SKILL.md`) and prompts (`prompts/<name>.md`). `name` = folder / file name (slug). */

export interface LibraryItem {
  name: string
  description: string
  /** Skill instructions / prompt template. */
  body: string
  /** Raw SKILL.md (skills only, also when broken). */
  text?: string
  /** Skills only: the folder holding `<name>/SKILL.md` (`<agentDir>/skills` or `~/.agents/skills`). */
  dir?: string
  /** The file is broken: listed here, skipped at runtime. */
  error?: string
}
/** POST /api/prompts (`name` required) and PUT /api/prompts/:name (a new `name` renames the file). */
export interface LibraryInput {
  name?: string
  description: string
  body: string
}
/** POST /api/skills (`name` required) and PUT /api/skills/:name (a new `name` renames the folder): fields (spliced into the header) or the whole SKILL.md as `text`. */
export interface SkillInput {
  name?: string
  text?: string
  description?: string
  body?: string
}
