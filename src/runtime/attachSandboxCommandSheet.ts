import type { DevGroup, DevSection } from "../ui/devSheet/DevSheet";
import type { SandboxPickerContext } from "../ui/devSheet/sandboxPickerHost";
import { sandboxPickerSections } from "../ui/devSheet/sandboxPickerRegistry";
import { sandboxSkillCastOutcomeNote } from "./sandboxSkillCastNote";
import type { SkillCastPresentations } from "./skillCastWiring";
import type { SpawnedActorSounds } from "./spawnedActorSoundWiring";

export interface SandboxCommandSheetContext {
  readonly section: DevSection;
  readonly pickerContext: SandboxPickerContext;
  readonly indexFailure: string | null;
  readonly skillCastPresentations: Pick<SkillCastPresentations, "subscribe">;
  readonly actorSounds: Pick<SpawnedActorSounds, "entries" | "subscribe">;
}

const sectionsWithAttachedPickers = new WeakSet<DevSection>();
const skillCastNoteTestId = "sandbox-skill-cast-note";
const actorSoundsNoteTestId = "sandbox-actor-sounds-note";

function showActorSoundsNotes(group: DevGroup, actorSounds: SandboxCommandSheetContext["actorSounds"]): () => void {
  let notes: HTMLParagraphElement[] = [];
  const removeNotes = () => { for (const note of notes.splice(0)) note.remove(); };
  const render = () => {
    removeNotes();
    notes = actorSounds.entries().map(entry => group.note(entry.text, { tone: entry.tone, testId: actorSoundsNoteTestId }));
  };
  const unsubscribe = actorSounds.subscribe(render);
  render();
  return () => { unsubscribe(); removeNotes(); };
}

function showSkillCastNotes(group: DevGroup, context: SandboxCommandSheetContext): () => void {
  let note: HTMLParagraphElement | null = null;
  const unsubscribe = context.skillCastPresentations.subscribe(outcome => {
    const shown = sandboxSkillCastOutcomeNote(outcome, context.pickerContext.catalogIndex);
    note?.remove();
    note = group.note(shown.text, { tone: shown.tone, testId: skillCastNoteTestId });
  });
  return () => { unsubscribe(); note?.remove(); note = null; };
}

export function attachSandboxCommandSheet(context: SandboxCommandSheetContext): () => void {
  const { section, pickerContext } = context;
  if (sectionsWithAttachedPickers.has(section)) throw new Error("The sandbox pickers are already attached to this section.");
  sectionsWithAttachedPickers.add(section);
  if (context.indexFailure !== null) {
    section.group("catalog-index", "Catalog index").note(`Catalog index unavailable: ${context.indexFailure}`,
      { tone: "warning", testId: "sandbox-catalog-index-failure" });
  }
  let released = false;
  const releases = sandboxPickerSections.map(picker => picker.attach(section.group(picker.id, picker.title), pickerContext));
  releases.push(showSkillCastNotes(section.group("skill-cast", "Skill cast presentation"), context));
  releases.push(showActorSoundsNotes(section.group("actor-sounds", "Actor sounds"), context.actorSounds));
  return () => {
    if (released) return;
    released = true;
    for (const release of releases.reverse()) release();
    sectionsWithAttachedPickers.delete(section);
  };
}
