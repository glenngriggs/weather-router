<script lang="ts">
  import agreement from './nauticalChartAgreement.txt?raw';

  const { onaccept, onrefuse }: { onaccept: () => void; onrefuse: () => void } = $props();

  function open(dialog: HTMLDialogElement) {
    dialog.showModal();
  }
</script>

<!-- Escape closes it too, and counts as no. -->
<dialog class="agreement" aria-labelledby="agreement-title" onclose={onrefuse} {@attach open}>
  <h2 id="agreement-title">NOAA’s agreement for its charts</h2>
  <p>
    The shallow water comes from
    <a href="https://nauticalcharts.noaa.gov/charts/noaa-enc.html" target="_blank" rel="noreferrer">
      NOAA’s electronic charts
    </a>, changed by us. What you get here is not an official chart and does not replace one. NOAA
    asks that you read and accept this first:
  </p>
  <!-- It scrolls, so it needs the focus for the keyboard. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="agreement-text" role="region" aria-label="User agreement" tabindex="0">
    {agreement}
  </div>
  <p class="actions">
    <button type="button" class="main" onclick={onaccept}>Accept</button>
    <button type="button" onclick={onrefuse}>Do not accept, leave the depth as it is</button>
  </p>
</dialog>
