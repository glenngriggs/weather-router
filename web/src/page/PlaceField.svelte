<script lang="ts">
  import { findPlaces, type FoundPlace } from '../places/findPlaces';
  import { looksLikePosition } from '../places/coordinates';
  import type { PlaceField } from './form';
  import type { Place } from './places';
  import { settle } from './session.svelte';

  interface Props {
    field: PlaceField;
    label: string;
    /** Hides the label, for a field in a group that has one. */
    isLabelHidden?: boolean;
    placeholder?: string;
    /** Called when the place of the text is known. */
    onsettled?: () => void;
  }
  const { field, label, isLabelHidden = false, placeholder = '', onsettled }: Props = $props();

  const id = $props.id();
  let found = $state.raw<FoundPlace[]>([]);
  let active = $state(-1);
  let isOpen = $state(false);

  async function search() {
    Object.assign(field, { place: null, movedNm: 0, message: null });
    const { text } = field;
    // If the list of places cannot be loaded, settle says so when the field is left.
    const places = looksLikePosition(text) ? [] : await findPlaces(text).catch(() => []);
    if (field.text !== text) return;
    [found, active, isOpen] = [places, -1, places.length > 0];
  }

  function pick(place: FoundPlace) {
    const { latDeg, lonDeg, zone, label: name } = place;
    void check({ latDeg, lonDeg, zone, label: name });
  }

  /** What went wrong stands under the fields. */
  async function check(picked?: Place) {
    isOpen = false;
    await settle(field, picked).then(onsettled, () => undefined);
  }

  function onkeydown(event: KeyboardEvent) {
    if (!isOpen) return;
    const chosen = found[active];
    if (event.key === 'ArrowDown') active = (active + 1) % found.length;
    else if (event.key === 'ArrowUp') active = ((active + found.length) % (found.length + 1)) - 1;
    else if (event.key === 'Escape') isOpen = false;
    else if (event.key === 'Enter' && chosen) pick(chosen);
    else return;
    event.preventDefault();
  }
</script>

<div class="place-field">
  <label for={id} class={{ hidden: isLabelHidden }}>{label}</label>
  <input
    {id}
    class="place"
    role="combobox"
    aria-autocomplete="list"
    aria-expanded={isOpen}
    aria-controls="{id}-list"
    aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
    autocomplete="off"
    spellcheck="false"
    {placeholder}
    bind:value={field.text}
    oninput={search}
    onblur={() => check()}
    {onkeydown}
  />
  <ul id="{id}-list" role="listbox" aria-label="Places" hidden={!isOpen}>
    {#each found as place, i (place)}
      <li
        id="{id}-{i}"
        role="option"
        aria-selected={i === active}
        onpointerdown={(event) => {
          event.preventDefault();
          pick(place);
        }}
      >
        {place.label}
      </li>
    {/each}
  </ul>
</div>
