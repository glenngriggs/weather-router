<script lang="ts">
  import type { TrackPoint } from '../engine/engine';
  import { formatDayTimeZone } from '../format/times';
  import { formatSpeed, formatWaves, formatWind } from '../format/units';
  import type { Session } from './session.svelte';
  import { formatWindAngle, windAngleDeg } from './trackPoints';

  interface Props {
    session: Session;
    point: TrackPoint;
    zone: string;
    /** What to do there. */
    title?: string;
  }
  const { session, point, zone, title }: Props = $props();
  const { windKn, windFromDeg, gustKn, waves, current, speedKn } = $derived(point);
  const heading = (deg: number) => session.heading(deg, point, point.timeUnixS);
</script>

<b>{formatDayTimeZone(point.timeUnixS, zone)}{title ? `, ${title}` : ''}</b><br />
wind {formatWind(windKn)} from {heading(windFromDeg)}<br />
gusts {gustKn === null ? 'not known' : formatWind(gustKn)}<br />
waves {waves ? formatWaves(waves.heightM, session.settings.heightUnit) : 'not known'}<br />
current {current ? `${formatSpeed(current.speedKn)} to ${heading(current.toDeg)}` : 'not known'}<br
/>
boat {formatSpeed(speedKn)}{point.isMotoring ? ' under engine' : ''}, heading {heading(
  point.headingDeg,
)}<br />
{#if point.sails && !point.isMotoring}sails {point.sails}<br />{/if}
wind angle (TWA) {formatWindAngle(windAngleDeg(point))}
