<script lang="ts">
  import DepthSetting from './DepthSetting.svelte';
  import type { Session } from './session.svelte';
  import type { Layer } from './settings';

  const { session }: { session: Session } = $props();
  const { settings } = $derived(session);

  const LAYERS: Record<Layer, string> = {
    barbs: 'Wind barbs',
    windShading: 'Wind shading',
    otherRoutes: 'Other routes',
    warnings: 'Warnings and storms',
    spareArea: 'Where the boat can be and lose at most 2 percent',
  };
</script>

<section class="settings" id="settings" popover aria-label="Settings">
  <header>
    <h2>Settings</h2>
    <button type="button" popovertarget="settings" popovertargetaction="hide">Close</button>
  </header>
  <fieldset>
    <legend>Layers</legend>
    {#each Object.entries(LAYERS) as [layer, label] (layer)}
      <label>
        <input type="checkbox" bind:checked={settings.layers[layer as Layer]} />
        {label}
      </label>
    {/each}
  </fieldset>
  <fieldset>
    <legend>Units and times</legend>
    <label>
      Waves and depth
      <select bind:value={settings.heightUnit}>
        <option value="ft">feet</option>
        <option value="m">meters</option>
      </select>
    </label>
    <label>
      Headings
      <select bind:value={settings.north}>
        <option value="true">true, T</option>
        <option value="magnetic">magnetic, M</option>
      </select>
    </label>
    <label>
      Times
      <select
        bind:value={
          () => settings.usesUtc,
          (usesUtc) => {
            session.changeToUtc(usesUtc);
          }
        }
      >
        <option value={false}>local time</option>
        <option value={true}>UTC</option>
      </select>
    </label>
  </fieldset>
  <fieldset>
    <legend>Forecast and colors</legend>
    <label>
      Wind from
      <select bind:value={settings.windSource}>
        <option value="best">best model for each hour</option>
        <option value="HRRR">HRRR only</option>
        <option value="RRFS">RRFS only</option>
        <option value="ECMWF">ECMWF only</option>
        <option value="GFS">GFS only</option>
      </select>
    </label>
    <label>
      <input type="checkbox" bind:checked={settings.correctsHabits} />
      Correct known habits of HRRR
    </label>
    <label>
      Colors
      <select bind:value={settings.colors}>
        <option value="day">day</option>
        <option value="night">night, dim red</option>
      </select>
    </label>
  </fieldset>
  <DepthSetting {session} />
  <p>Speeds are in knots and distances in nautical miles. The settings stay in this browser.</p>
</section>
