<script lang="ts">
  import {
    AddressComplete as AnzAddressComplete,
    type AddressCompleteProps,
  } from "@cosmkiwi/anz-address-svelte";

  let {
    country = "nz",
    value = $bindable(""),
    ...rest
  }: AddressCompleteProps = $props();
</script>

<AnzAddressComplete {country} bind:value {...rest} />
