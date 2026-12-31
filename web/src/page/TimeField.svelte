<script lang="ts">
  import type { TypedTime } from './form';
  import { dayChoices } from './timeScale';

  interface Props {
    time: TypedTime;
    label: string;
    zone: string;
  }
  const { time, label, zone }: Props = $props();

  /** The forecast does not reach much further. */
  const DAYS = 10;

  const days = $derived.by(() => {
    const choices = dayChoices(Date.now() / 1000, zone, DAYS);
    // After a change of the time zone, the chosen day can be the one before today.
    const isThere = choices.some(({ day }) => day === time.day);
    return isThere ? choices : [{ day: time.day, label: time.day }, ...choices];
  });
</script>

<div class="group" role="group" aria-label={label}>
  {label}
  <select bind:value={time.day} aria-label="Day">
    {#each days as { day, label: text } (day)}
      <option value={day}>{text}</option>
    {/each}
  </select>
  <input class="clock" bind:value={time.clock} aria-label="Time, 24 hour clock" />
</div>
