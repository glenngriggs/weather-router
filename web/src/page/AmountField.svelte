<script lang="ts">
  import { messageOf } from '../warnings/checked';
  import { readAmount, type AmountUnit } from './typedAmount';

  interface Props {
    id: string;
    /** What stands in the field, in its unit. */
    text: string;
    unit: AmountUnit;
    /** In knots or meters. Null if the field was emptied. */
    onamount: (amount: number | null) => void;
  }
  const { id, text, unit, onamount }: Props = $props();

  /** Why the text in the field is not used. */
  let problem = $state('');

  function read(input: HTMLInputElement) {
    try {
      onamount(input.value.trim() === '' ? null : readAmount(input.value, unit));
      problem = '';
      input.value = text;
    } catch (error) {
      problem = messageOf(error);
    }
  }
</script>

<input
  class="limit"
  {id}
  inputmode="decimal"
  value={text}
  aria-invalid={problem !== ''}
  aria-describedby="{id}-problem"
  onchange={({ currentTarget }) => {
    read(currentTarget);
  }}
/>
{unit}
<b id="{id}-problem" role="alert">{problem}</b>
