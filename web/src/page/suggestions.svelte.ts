/** The list of places under a text field while somebody types. */

import { looksLikePosition } from '../places/coordinates';
import { findPlaces, type FoundPlace } from '../places/findPlaces';

export class Suggestions {
  found = $state.raw<FoundPlace[]>([]);
  /** The one that the arrow keys are on, or -1. */
  active = $state(-1);
  isOpen = $state(false);
  #timesClosed = 0;

  async search(field: { text: string }): Promise<void> {
    const { text } = field;
    const timesClosed = this.#timesClosed;
    // If the list of places cannot be loaded, settle says so when the field is left.
    const places = looksLikePosition(text) ? [] : await findPlaces(text).catch(() => []);
    // The field can have been left before this.
    if (field.text !== text || this.#timesClosed !== timesClosed) return;
    [this.found, this.active, this.isOpen] = [places, -1, places.length > 0];
  }

  close(): void {
    this.isOpen = false;
    this.#timesClosed += 1;
  }

  /** Returns whether the key was for the list. */
  press(key: string, pick: (place: FoundPlace) => void): boolean {
    const chosen = this.isOpen ? this.found[this.active] : undefined;
    // The form goes on with the text then, also if the places are still being looked up.
    if (key === 'Enter' && !chosen) this.close();
    if (!this.isOpen) return false;
    const { length } = this.found;
    if (key === 'ArrowDown') this.active = (this.active + 1) % length;
    else if (key === 'ArrowUp') this.active = ((this.active + 1 + length) % (length + 1)) - 1;
    else if (key === 'Escape') this.close();
    else if (key === 'Enter' && chosen) pick(chosen);
    else return false;
    return true;
  }
}
