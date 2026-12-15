<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    AddressSearch,
    formatCorridorLocality,
    formatCorridorStreet,
    matchLeaves,
    parseAddressQuery,
    resolveAddress,
    type AddressCountry,
    type AddressLeaf,
    type CorridorResult,
    type ParsedAddressQuery,
    type ResolvedAddress,
  } from "@cosmkiwi/anz-address";
  import type { AddressCompleteProps } from "./types.js";

  const DEFAULT_API_URLS: Record<AddressCountry, string> = {
    nz: "https://cosm.kiwi/nz-address/api",
    au: "https://cosm.kiwi/au-address/api",
    anz: "https://cosm.kiwi/anz-address/api",
  };

  const DEFAULT_PLACEHOLDERS: Record<AddressCountry, string> = {
    nz: "Enter a New Zealand address...",
    au: "Enter an Australian address...",
    anz: "Enter a New Zealand or Australian address...",
  };

  interface VerifiedCandidate {
    corridor: CorridorResult;
    leaf: AddressLeaf;
    rank: number; // 0 = exact, 1 = same base num (unit/suffix), 2 = prefix, 3 = nearest fallback
  }

  interface EdgeSearchApiResponse {
    datasetVersion?: string;
    parsed?: ParsedAddressQuery;
    corridors?: CorridorResult[];
    addresses?: ResolvedAddress[];
    isNearestFallback?: boolean;
    telemetry?: {
      r2RangeBytes?: number;
    };
    error?: string;
  }

  let {
    country = "anz",
    bias,
    mode,
    apiUrl,
    dataUrl,
    cdnUrl,
    client,
    value = $bindable(""),
    placeholder,
    maxResults = 8,
    minVerifyChars = 3,
    probeLimit = 16,
    disabled = false,
    id,
    name,
    showAttribution = true,
    onSelect,
    onTelemetry,
  }: AddressCompleteProps = $props();

  const effectivePlaceholder = $derived(
    placeholder ?? DEFAULT_PLACEHOLDERS[country],
  );
  const effectiveMode = $derived(mode ?? (apiUrl ? "edge" : "local"));
  const edgeSearchEndpoint = $derived.by(() => {
    const base = (apiUrl || DEFAULT_API_URLS[country]).replace(/\/+$/, "");
    return base.endsWith("/search") ? base : `${base}/search`;
  });

  const listboxId = $derived(id ? `${id}-listbox` : "nz-address-listbox");
  const engine = $derived(
    effectiveMode === "local"
      ? (client ??
          new AddressSearch({
            country,
            bias,
            dataUrl: dataUrl ?? cdnUrl,
          }))
      : null,
  );

  let inputEl = $state<HTMLInputElement | null>(null);
  let isOpen = $state(false);
  let isInitializing = $state(false);
  let isLoadingNumbers = $state(false);
  let errorMsg = $state<string | null>(null);

  let parsedQuery = $state<ParsedAddressQuery | null>(null);
  let corridors = $state<CorridorResult[]>([]);
  let verifiedCandidates = $state<VerifiedCandidate[]>([]);
  let edgeAddresses = $state<ResolvedAddress[]>([]);
  let verifiedHeader = $state<string | null>(null);
  let edgeHint = $state<string | null>(null);
  let hasMoreMatches = $state(false);
  let datasetVersion = $state<string | null>(null);
  let showInfoNote = $state(false);

  let highlightedIndex = $state(0);
  let searchSeq = 0;
  let verifyTimer: ReturnType<typeof setTimeout> | null = null;
  let edgeAbortController: AbortController | null = null;

  const visibleItemCount = $derived(
    edgeAddresses.length > 0
      ? edgeAddresses.length
      : verifiedCandidates.length > 0
        ? verifiedCandidates.length
        : corridors.length,
  );

  onDestroy(() => {
    if (verifyTimer) clearTimeout(verifyTimer);
    edgeAbortController?.abort();
  });

  async function ensureInit(): Promise<boolean> {
    if (!engine) return true;
    if (engine.isReady) return true;
    isInitializing = true;
    errorMsg = null;
    const t0 = performance.now();
    try {
      await engine.init();
      if (engine.datasetVersion) datasetVersion = engine.datasetVersion;
      onTelemetry?.({
        stage: "init",
        durationMs: performance.now() - t0,
      });
      return true;
    } catch (err) {
      errorMsg =
        err instanceof Error ? err.message : "Failed to load NZ address index";
      return false;
    } finally {
      isInitializing = false;
    }
  }

  async function verifyCorridorsForNumber(
    seq: number,
    candidateCorridors: CorridorResult[],
    numberPart: NonNullable<ParsedAddressQuery["numberPart"]>,
  ) {
    if (!engine) return;
    isLoadingNumbers = true;
    const t0 = performance.now();

    try {
      const slices = await Promise.all(
        candidateCorridors.map(async (corridor) => ({
          corridor,
          stats: await engine.loadNumbersWithStats(corridor),
        })),
      );
      if (seq !== searchSeq) return;

      let totalBytes = 0;
      let allCached = true;
      for (const { stats } of slices) {
        totalBytes += stats.byteLength;
        if (!stats.fromCache) allCached = false;
      }

      const realMatches: VerifiedCandidate[] = [];
      for (const { corridor, stats } of slices) {
        const matched = matchLeaves(stats.leaves, numberPart, maxResults);
        if (matched.isNearestFallback) continue;
        for (const leaf of matched.matches) {
          let rank = 2;
          if (matched.exact && leaf.label === matched.exact.label) {
            rank = 0;
          } else if (leaf.num === numberPart.num) {
            rank = 1;
          }
          realMatches.push({ corridor, leaf, rank });
        }
      }

      onTelemetry?.({
        stage: "range-fetch",
        durationMs: performance.now() - t0,
        byteLength: totalBytes,
        fromCache: allCached,
        resultCount: realMatches.length,
        query: `${numberPart.raw} (${slices.length} street${slices.length === 1 ? "" : "s"})`,
      });

      if (realMatches.length > 0) {
        realMatches.sort(
          (a, b) =>
            a.rank - b.rank || b.corridor.leafCount - a.corridor.leafCount,
        );
        if (realMatches.length > maxResults) hasMoreMatches = true;
        verifiedCandidates = realMatches.slice(0, maxResults);
        verifiedHeader = null;
        highlightedIndex = 0;
        isOpen = true;
        return;
      }

      if (slices.length > 0) {
        const top = slices[0];
        const nearest = matchLeaves(
          top.stats.leaves,
          numberPart,
          Math.min(maxResults, 6),
        );
        verifiedCandidates = nearest.matches.map((leaf) => ({
          corridor: top.corridor,
          leaf,
          rank: 3,
        }));
        verifiedHeader = `No exact match for ${numberPart.raw} — nearest on ${formatCorridorStreet(top.corridor)}`;
        highlightedIndex = 0;
        isOpen = true;
      }
    } catch (err) {
      if (seq === searchSeq) {
        errorMsg =
          err instanceof Error ? err.message : "Failed to verify street numbers";
      }
    } finally {
      if (seq === searchSeq) isLoadingNumbers = false;
    }
  }

  async function runEdgeSearch(seq: number, raw: string) {
    const trimmed = raw.trim();
    if (trimmed.length < 2) {
      corridors = [];
      edgeAddresses = [];
      parsedQuery = null;
      isOpen = false;
      return;
    }

    edgeAbortController?.abort();
    const controller = new AbortController();
    edgeAbortController = controller;
    isLoadingNumbers = true;
    const t0 = performance.now();

    try {
      const biasParam = bias ? `&bias=${encodeURIComponent(bias)}` : "";
      const url = `${edgeSearchEndpoint}?q=${encodeURIComponent(trimmed)}&limit=${encodeURIComponent(String(maxResults + 1))}${biasParam}`;
      const res = await fetch(url, { signal: controller.signal });
      if (seq !== searchSeq) return;

      const data = (await res.json()) as EdgeSearchApiResponse;
      if (!res.ok) {
        errorMsg = data.error || `Edge search failed (HTTP ${res.status})`;
        return;
      }

      const durationMs = performance.now() - t0;
      if (data.datasetVersion) datasetVersion = data.datasetVersion;
      parsedQuery = data.parsed ?? null;
      const addrs = data.addresses ?? [];
      const corrs = data.corridors ?? [];

      if (addrs.length > 0) {
        edgeAddresses = addrs.slice(0, maxResults);
        corridors = [];
        verifiedHeader = data.isNearestFallback
          ? "No exact match — nearest on street"
          : null;
        hasMoreMatches = addrs.length > maxResults || corrs.length > maxResults;
      } else {
        edgeAddresses = [];
        corridors = corrs.slice(0, maxResults);
        verifiedHeader = null;
        hasMoreMatches = corrs.length > maxResults;
      }

      highlightedIndex = 0;
      isOpen = true;

      onTelemetry?.({
        stage: "edge-search",
        durationMs,
        byteLength: data.telemetry?.r2RangeBytes,
        resultCount: addrs.length > 0 ? addrs.length : corrs.length,
        query: raw,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      if (seq === searchSeq) {
        errorMsg =
          err instanceof Error ? err.message : "Failed to query NZ address API";
      }
    } finally {
      if (seq === searchSeq) isLoadingNumbers = false;
    }
  }

  async function runSearch(raw: string) {
    if (verifyTimer) {
      clearTimeout(verifyTimer);
      verifyTimer = null;
    }
    edgeAbortController?.abort();
    edgeAbortController = null;

    const seq = ++searchSeq;
    verifiedCandidates = [];
    edgeAddresses = [];
    verifiedHeader = null;
    edgeHint = null;
    hasMoreMatches = false;
    errorMsg = null;

    if (!raw.trim()) {
      parsedQuery = null;
      corridors = [];
      isLoadingNumbers = false;
      isOpen = false;
      return;
    }

    if (effectiveMode === "edge") {
      const localParsed = parseAddressQuery(raw);
      parsedQuery = localParsed;
      if (localParsed.numberPart && localParsed.roadQuery.length < minVerifyChars) {
        corridors = [];
        isLoadingNumbers = false;
        isOpen = true;
        return;
      }
      if (!localParsed.numberPart && localParsed.roadQuery.length < 2) {
        corridors = [];
        isLoadingNumbers = false;
        isOpen = false;
        return;
      }
      verifyTimer = setTimeout(() => {
        if (seq === searchSeq) {
          void runEdgeSearch(seq, raw);
        }
      }, 140);
      return;
    }

    const ok = await ensureInit();
    if (!ok || !engine || seq !== searchSeq) return;

    const fetchLimit = Math.max(maxResults, probeLimit);
    const result = await engine.search(raw, fetchLimit + 1);
    if (seq !== searchSeq) return;

    parsedQuery = result.parsed;
    hasMoreMatches = result.corridors.length > (result.parsed.numberPart ? probeLimit : maxResults);
    corridors = result.corridors.slice(0, maxResults);
    highlightedIndex = 0;
    isOpen = true;

    onTelemetry?.({
      stage: "corridor-search",
      durationMs: result.durationMs,
      resultCount: result.corridors.length,
      query: raw,
    });

    if (
      result.parsed.numberPart &&
      result.parsed.roadQuery.length >= minVerifyChars &&
      result.corridors.length > 0
    ) {
      const numPart = result.parsed.numberPart;
      const toProbe = result.corridors.slice(0, probeLimit);
      verifyTimer = setTimeout(() => {
        if (seq === searchSeq) {
          void verifyCorridorsForNumber(seq, toProbe, numPart);
        }
      }, 80);
    }
  }

  async function handleCorridorSelect(corridor: CorridorResult) {
    if (effectiveMode === "edge") {
      const street = formatCorridorStreet(corridor);
      const locality = formatCorridorLocality(corridor);
      value = locality ? `${street}, ${locality}` : street;
      corridors = [];
      edgeAddresses = [];
      verifiedHeader = null;
      edgeHint = "Type a house number at the start to select an exact address";
      isOpen = true;
      if (inputEl) {
        inputEl.focus();
        requestAnimationFrame(() => inputEl?.setSelectionRange(0, 0));
      }
      return;
    }
    if (!engine) return;

    const seq = ++searchSeq;
    isLoadingNumbers = true;
    errorMsg = null;

    try {
      const stats = await engine.loadNumbersWithStats(corridor);
      if (seq !== searchSeq) return;

      onTelemetry?.({
        stage: "range-fetch",
        durationMs: stats.durationMs,
        byteLength: stats.byteLength,
        fromCache: stats.fromCache,
        resultCount: stats.leaves.length,
        query: formatCorridorStreet(corridor),
      });

      const numPart = parsedQuery?.numberPart;
      if (numPart) {
        const matched = matchLeaves(stats.leaves, numPart, maxResults);
        if (matched.exact) {
          commitSelection(corridor, matched.exact);
          return;
        }
        verifiedCandidates = matched.matches.map((leaf) => ({
          corridor,
          leaf,
          rank: matched.isNearestFallback ? 3 : 1,
        }));
        verifiedHeader = matched.isNearestFallback
          ? `No exact match for ${numPart.raw} — nearest on ${formatCorridorStreet(corridor)}`
          : `Select number on ${formatCorridorStreet(corridor)}`;
        highlightedIndex = 0;
        isOpen = true;
        inputEl?.focus();
        return;
      }

      verifiedCandidates = stats.leaves
        .slice(0, maxResults)
        .map((leaf) => ({ corridor, leaf, rank: 0 }));
      verifiedHeader = `Select number on ${formatCorridorStreet(corridor)}, ${formatCorridorLocality(corridor)}`;
      highlightedIndex = 0;
      isOpen = true;
      inputEl?.focus();
    } catch (err) {
      errorMsg =
        err instanceof Error ? err.message : "Failed to load street numbers";
    } finally {
      if (seq === searchSeq) isLoadingNumbers = false;
    }
  }

  function commitResolvedSelection(resolved: ResolvedAddress) {
    value = resolved.fullAddress;
    verifiedCandidates = [];
    edgeAddresses = [];
    verifiedHeader = null;
    edgeHint = null;
    corridors = [];
    parsedQuery = null;
    isOpen = false;
    onSelect?.(resolved);
  }

  function commitSelection(corridor: CorridorResult, leaf: AddressLeaf) {
    commitResolvedSelection(resolveAddress(corridor, leaf));
  }

  function handleInput(e: Event) {
    const target = e.currentTarget as HTMLInputElement;
    value = target.value;
    void runSearch(value);
  }

  function handleFocus() {
    if (effectiveMode === "local") {
      void ensureInit();
    }
    if (
      edgeAddresses.length > 0 ||
      verifiedCandidates.length > 0 ||
      corridors.length > 0 ||
      parsedQuery?.numberPart ||
      edgeHint
    ) {
      isOpen = true;
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (isOpen) {
        e.preventDefault();
        isOpen = false;
      }
      return;
    }

    if (!isOpen || visibleItemCount === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      highlightedIndex = (highlightedIndex + 1) % visibleItemCount;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      highlightedIndex =
        (highlightedIndex - 1 + visibleItemCount) % visibleItemCount;
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (edgeAddresses.length > 0) {
        const picked = edgeAddresses[highlightedIndex];
        if (picked) commitResolvedSelection(picked);
      } else if (verifiedCandidates.length > 0) {
        const picked = verifiedCandidates[highlightedIndex];
        if (picked) commitSelection(picked.corridor, picked.leaf);
      } else {
        const corridor = corridors[highlightedIndex];
        if (corridor) void handleCorridorSelect(corridor);
      }
    }
  }

  function handleBlur(e: FocusEvent) {
    const related = e.relatedTarget as HTMLElement | null;
    const current = e.currentTarget as HTMLElement;
    if (!related || !current.contains(related)) {
      isOpen = false;
    }
  }
</script>

<div class="nz-addr-root" onfocusout={handleBlur}>
  <div class="nz-addr-input-box" class:is-focused={isOpen} class:is-disabled={disabled}>
    <input
      bind:this={inputEl}
      {id}
      {name}
      type="text"
      class="nz-addr-input"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      aria-autocomplete="list"
      aria-expanded={isOpen}
      aria-controls={listboxId}
      {disabled}
      {value}
      placeholder={effectivePlaceholder}
      oninput={handleInput}
      onfocus={handleFocus}
      onkeydown={handleKeydown}
    />

    {#if isInitializing || isLoadingNumbers}
      <span class="nz-addr-spinner" aria-label="Loading"></span>
    {:else if value}
      <button
        type="button"
        class="nz-addr-clear"
        aria-label="Clear address"
        onclick={() => {
          if (verifyTimer) clearTimeout(verifyTimer);
          edgeAbortController?.abort();
          edgeAbortController = null;
          value = "";
          verifiedCandidates = [];
          edgeAddresses = [];
          verifiedHeader = null;
          edgeHint = null;
          corridors = [];
          parsedQuery = null;
          isLoadingNumbers = false;
          isOpen = false;
          inputEl?.focus();
        }}
      >
        &times;
      </button>
    {/if}
  </div>

  {#if errorMsg}
    <div class="nz-addr-error" role="alert">{errorMsg}</div>
  {/if}

  {#if isOpen && !errorMsg}
    <div id={listboxId} class="nz-addr-dropdown" role="listbox">
      {#if isInitializing}
        <div class="nz-addr-hint">Loading NZ street index (~2 MB)...</div>

      {:else if edgeHint}
        <div class="nz-addr-hint">{edgeHint}</div>

      {:else if edgeAddresses.length > 0}
        {#if verifiedHeader}
          <div class="nz-addr-header">{verifiedHeader}</div>
        {/if}
        {#each edgeAddresses as addr, i (addr.fullAddress + ":" + i)}
          <button
            type="button"
            role="option"
            aria-selected={highlightedIndex === i}
            class="nz-addr-option"
            class:is-highlighted={highlightedIndex === i}
            onmouseenter={() => (highlightedIndex = i)}
            onmousedown={(e) => {
              e.preventDefault();
              commitResolvedSelection(addr);
            }}
          >
            <span class="nz-addr-primary">
              <strong>{addr.leaf.label}</strong> {formatCorridorStreet(addr.corridor)}
            </span>
            <span class="nz-addr-secondary">
              {formatCorridorLocality(addr.corridor)}
            </span>
          </button>
        {/each}
        {#if hasMoreMatches}
          <div class="nz-addr-footer">More streets match — type suburb or town to narrow</div>
        {/if}

      {:else if verifiedCandidates.length > 0}
        {#if verifiedHeader}
          <div class="nz-addr-header">{verifiedHeader}</div>
        {/if}
        {#each verifiedCandidates as item, i (item.corridor.id + ":" + item.leaf.label + ":" + i)}
          <button
            type="button"
            role="option"
            aria-selected={highlightedIndex === i}
            class="nz-addr-option"
            class:is-highlighted={highlightedIndex === i}
            onmouseenter={() => (highlightedIndex = i)}
            onmousedown={(e) => {
              e.preventDefault();
              commitSelection(item.corridor, item.leaf);
            }}
          >
            <span class="nz-addr-primary">
              <strong>{item.leaf.label}</strong> {formatCorridorStreet(item.corridor)}
            </span>
            <span class="nz-addr-secondary">
              {formatCorridorLocality(item.corridor)}
            </span>
          </button>
        {/each}
        {#if hasMoreMatches}
          <div class="nz-addr-footer">More streets match — type suburb or town to narrow</div>
        {/if}

      {:else if parsedQuery?.numberPart && parsedQuery.roadQuery.length < minVerifyChars}
        <div class="nz-addr-hint">
          Keep typing the street name...
        </div>

      {:else if corridors.length > 0}
        {#if parsedQuery?.numberPart}
          <div class="nz-addr-hint">Checking street numbers...</div>
        {:else}
          {#each corridors as corridor, i (corridor.id)}
            <button
              type="button"
              role="option"
              aria-selected={highlightedIndex === i}
              class="nz-addr-option"
              class:is-highlighted={highlightedIndex === i}
              onmouseenter={() => (highlightedIndex = i)}
              onmousedown={(e) => {
                e.preventDefault();
                void handleCorridorSelect(corridor);
              }}
            >
              <span class="nz-addr-primary">
                {formatCorridorStreet(corridor)}
              </span>
              <span class="nz-addr-secondary">
                {formatCorridorLocality(corridor)}
                <span class="nz-addr-count">· {corridor.leafCount} addresses</span>
              </span>
            </button>
          {/each}
          {#if hasMoreMatches}
            <div class="nz-addr-footer">More streets match — type suburb or town to narrow</div>
          {/if}
        {/if}

      {:else if value.trim().length >= 2}
        <div class="nz-addr-hint">No matching streets found.</div>
      {/if}

      {#if showAttribution}
        {@const metaCountry = engine?.metadata?.country}
        {@const urlHint = typeof dataUrl === "string" ? dataUrl : (cdnUrl ?? apiUrl ?? "")}
        {@const isAnz =
          metaCountry === "ANZ" ||
          country === "anz" ||
          /anz-address/i.test(urlHint)}
        {@const isAu =
          !isAnz &&
          (metaCountry === "AU" ||
            country === "au" ||
            /gnaf/i.test(datasetVersion ?? "") ||
            /au-address/i.test(urlHint))}
        {@const ver = datasetVersion ? ` · ${datasetVersion}` : ""}
        {@const shortAttrib = isAnz
          ? `LINZ CC BY 4.0 · G-NAF © Geoscape Australia${ver}`
          : isAu
            ? `G-NAF © Geoscape Australia${ver}`
            : `LINZ NZ Addresses (CC BY 4.0)${ver}`}
        {@const fullAttrib = isAnz
          ? `Powered by @cosmkiwi/anz-address (${effectiveMode} mode)${ver}. NZ: Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0. AU: Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement.`
          : isAu
            ? `Powered by @cosmkiwi/anz-address (${effectiveMode} mode)${ver}. Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement.`
            : `Powered by @cosmkiwi/anz-address (${effectiveMode} mode)${ver}. Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0 (excludes postcodes & PO Boxes).`}
        <div class="nz-addr-attrib">
          <span>{shortAttrib}</span>
          <button
            type="button"
            class="nz-addr-info-btn"
            aria-label="Address data version and disclaimer"
            title={fullAttrib}
            onmousedown={(e) => {
              e.preventDefault();
              showInfoNote = !showInfoNote;
            }}
          >
            i
          </button>
        </div>
        {#if showInfoNote}
          <div class="nz-addr-info-note">
            {fullAttrib}
          </div>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .nz-addr-root {
    position: relative;
    width: 100%;
    font-family: var(--nz-addr-font, system-ui, -apple-system, sans-serif);
  }

  .nz-addr-input-box {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    padding: 0.45rem 0.7rem;
    background: var(--nz-addr-bg, #ffffff);
    border: 1px solid var(--nz-addr-border, #cbd5e1);
    border-radius: var(--nz-addr-radius, 8px);
    box-sizing: border-box;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .nz-addr-input-box.is-focused,
  .nz-addr-input-box:focus-within {
    border-color: var(--nz-addr-accent, #2563eb);
    box-shadow: 0 0 0 3px var(--nz-addr-focus-ring, rgba(37, 99, 235, 0.15));
  }

  .nz-addr-input-box.is-disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .nz-addr-clear {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    font-size: 1.1rem;
    line-height: 1;
    padding: 0 0.15rem;
    opacity: 0.65;
  }

  .nz-addr-clear:hover {
    opacity: 1;
  }

  .nz-addr-input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--nz-addr-fg, #0f172a);
    font-size: var(--nz-addr-font-size, 0.95rem);
    line-height: 1.4;
  }

  .nz-addr-spinner {
    width: 1rem;
    height: 1rem;
    border: 2px solid var(--nz-addr-border, #cbd5e1);
    border-top-color: var(--nz-addr-accent, #2563eb);
    border-radius: 50%;
    animation: nz-addr-spin 0.6s linear infinite;
    flex-shrink: 0;
  }

  @keyframes nz-addr-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .nz-addr-dropdown {
    position: absolute;
    z-index: 50;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    max-height: 320px;
    overflow-y: auto;
    background: var(--nz-addr-bg, #ffffff);
    border: 1px solid var(--nz-addr-border, #cbd5e1);
    border-radius: var(--nz-addr-radius, 8px);
    box-shadow: 0 10px 25px -5px rgba(15, 23, 42, 0.12);
    padding: 0.25rem;
  }

  .nz-addr-header {
    padding: 0.4rem 0.65rem 0.25rem;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--nz-addr-muted, #64748b);
  }

  .nz-addr-option {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.1rem;
    width: 100%;
    padding: 0.5rem 0.65rem;
    border: none;
    border-radius: 6px;
    background: transparent;
    text-align: left;
    cursor: pointer;
    color: var(--nz-addr-fg, #0f172a);
  }

  .nz-addr-option.is-highlighted {
    background: var(--nz-addr-hover-bg, #f1f5f9);
  }

  .nz-addr-primary {
    font-size: 0.92rem;
    line-height: 1.3;
  }

  .nz-addr-secondary {
    font-size: 0.8rem;
    color: var(--nz-addr-muted, #64748b);
  }

  .nz-addr-count {
    opacity: 0.8;
  }

  .nz-addr-hint {
    padding: 0.65rem 0.75rem;
    font-size: 0.85rem;
    color: var(--nz-addr-muted, #64748b);
  }

  .nz-addr-footer {
    padding: 0.45rem 0.65rem;
    border-top: 1px solid var(--nz-addr-border, #e2e8f0);
    margin-top: 0.2rem;
    font-size: 0.78rem;
    color: var(--nz-addr-muted, #64748b);
  }

  .nz-addr-error {
    margin-top: 0.35rem;
    font-size: 0.82rem;
    color: #dc2626;
  }

  .nz-addr-attrib {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.3rem 0.75rem;
    font-size: 0.7rem;
    color: var(--nz-addr-muted, #64748b);
    border-top: 1px solid var(--nz-addr-border, #e2e8f0);
  }

  .nz-addr-info-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    padding: 0;
    border: 1px solid currentColor;
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font-size: 0.65rem;
    font-weight: 700;
    font-family: Georgia, serif;
    line-height: 1;
    cursor: pointer;
    opacity: 0.75;
    flex-shrink: 0;
  }

  .nz-addr-info-btn:hover {
    opacity: 1;
  }

  .nz-addr-info-note {
    padding: 0.35rem 0.75rem 0.45rem;
    font-size: 0.7rem;
    line-height: 1.35;
    color: var(--nz-addr-muted, #64748b);
    border-top: 1px dashed var(--nz-addr-border, #e2e8f0);
  }
</style>
