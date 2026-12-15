import {
  AddressSearch,
  NZAddressSearch,
  formatCorridorLocality,
  formatCorridorStreet,
  matchLeaves,
  parseAddressQuery,
  resolveAddress,
  type AddressCountry,
  type AddressLeaf,
  type BiasCountry,
  type CorridorResult,
  type ParsedAddressQuery,
  type ResolvedAddress,
} from "@cosmkiwi/anz-address";

export type NZAddressSearchMode = "local" | "edge";
export type AddressSearchMode = NZAddressSearchMode;

export interface NZAddressTelemetryEventDetail {
  stage: "init" | "corridor-search" | "range-fetch" | "edge-search";
  durationMs: number;
  byteLength?: number;
  fromCache?: boolean;
  resultCount?: number;
  query?: string;
}
export type AddressTelemetryEventDetail = NZAddressTelemetryEventDetail;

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

interface VerifiedCandidate {
  corridor: CorridorResult;
  leaf: AddressLeaf;
  rank: number; // 0 = exact, 1 = unit/suffix on same num, 2 = prefix, 3 = nearest fallback
}

const STYLES = `
:host {
  display: block;
  width: 100%;
  font-family: var(--nz-addr-font, system-ui, -apple-system, sans-serif);
}

.root {
  position: relative;
  width: 100%;
}

.input-box {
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

.input-box.is-focused,
.input-box:focus-within {
  border-color: var(--nz-addr-accent, #2563eb);
  box-shadow: 0 0 0 3px var(--nz-addr-focus-ring, rgba(37, 99, 235, 0.15));
}

.input-box.is-disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.clear-btn {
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

.clear-btn:hover {
  opacity: 1;
}

.input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--nz-addr-fg, #0f172a);
  font-size: var(--nz-addr-font-size, 0.95rem);
  line-height: 1.4;
}

.spinner {
  width: 1rem;
  height: 1rem;
  border: 2px solid var(--nz-addr-border, #cbd5e1);
  border-top-color: var(--nz-addr-accent, #2563eb);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
  flex-shrink: 0;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.dropdown {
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

.header {
  padding: 0.4rem 0.65rem 0.25rem;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--nz-addr-muted, #64748b);
}

.option {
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
  font-family: inherit;
}

.option.is-highlighted {
  background: var(--nz-addr-hover-bg, #f1f5f9);
}

.primary {
  font-size: 0.92rem;
  line-height: 1.3;
}

.secondary {
  font-size: 0.8rem;
  color: var(--nz-addr-muted, #64748b);
}

.count {
  opacity: 0.8;
}

.hint {
  padding: 0.65rem 0.75rem;
  font-size: 0.85rem;
  color: var(--nz-addr-muted, #64748b);
}

.footer {
  padding: 0.45rem 0.65rem;
  border-top: 1px solid var(--nz-addr-border, #e2e8f0);
  margin-top: 0.2rem;
  font-size: 0.78rem;
  color: var(--nz-addr-muted, #64748b);
}

.error {
  margin-top: 0.35rem;
  font-size: 0.82rem;
  color: #dc2626;
}

.attrib {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.3rem 0.75rem;
  font-size: 0.7rem;
  color: var(--nz-addr-muted, #64748b);
  border-top: 1px solid var(--nz-addr-border, #e2e8f0);
}

.info-btn {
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

.info-btn:hover {
  opacity: 1;
}

.info-note {
  padding: 0.35rem 0.75rem 0.45rem;
  font-size: 0.7rem;
  line-height: 1.35;
  color: var(--nz-addr-muted, #64748b);
  border-top: 1px dashed var(--nz-addr-border, #e2e8f0);
}

.hidden {
  display: none !important;
}
`;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined"
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

export class AnzAddressSearchElement extends BaseHTMLElement {
  static observedAttributes = [
    "country",
    "bias",
    "mode",
    "api-url",
    "data-url",
    "cdn-url",
    "placeholder",
    "max-results",
    "min-verify-chars",
    "probe-limit",
    "disabled",
    "show-attribution",
    "value",
  ];

  protected defaultCountry: AddressCountry = "anz";
  private _engine: AddressSearch | NZAddressSearch | null = null;
  private _customClient: AddressSearch | NZAddressSearch | null = null;

  private rootEl!: HTMLDivElement;
  private inputBoxEl!: HTMLDivElement;
  private inputEl!: HTMLInputElement;
  private spinnerEl!: HTMLSpanElement;
  private clearBtnEl!: HTMLButtonElement;
  private errorEl!: HTMLDivElement;
  private dropdownEl!: HTMLDivElement;

  private _value = "";
  private isOpen = false;
  private isInitializing = false;
  private isLoadingNumbers = false;
  private errorMsg: string | null = null;

  private parsedQuery: ParsedAddressQuery | null = null;
  private corridors: CorridorResult[] = [];

  // Verified address candidates (populated via Range verification for numbered queries,
  // or after selecting a street in a street-first query)
  private verifiedCandidates: VerifiedCandidate[] = [];
  private edgeAddresses: ResolvedAddress[] = [];
  private verifiedHeader: string | null = null;
  private edgeHint: string | null = null;
  private hasMoreMatches = false;
  private datasetVersion: string | null = null;
  private showInfoNote = false;

  private highlightedIndex = 0;
  private searchSeq = 0;
  private verifyTimer: ReturnType<typeof setTimeout> | null = null;
  private edgeAbortController: AbortController | null = null;
  private mounted = false;

  constructor() {
    super();
    if (typeof this.attachShadow === "function") {
      this.attachShadow({ mode: "open" });
    }
  }

  get country(): AddressCountry {
    const raw = (this.getAttribute("country") || "").toLowerCase();
    if (raw === "nz" || raw === "au" || raw === "anz") return raw;
    return this.defaultCountry;
  }
  set country(val: AddressCountry) {
    this.setAttribute("country", val);
    this._engine = null;
  }

  get bias(): BiasCountry | undefined {
    const raw = (this.getAttribute("bias") || "").toLowerCase();
    return raw === "nz" || raw === "au" ? raw : undefined;
  }
  set bias(val: BiasCountry | undefined) {
    if (val) this.setAttribute("bias", val);
    else this.removeAttribute("bias");
    this._engine = null;
  }

  get mode(): NZAddressSearchMode {
    const attr = this.getAttribute("mode");
    if (attr === "edge" || attr === "local") return attr;
    return this.apiUrl ? "edge" : "local";
  }
  set mode(val: NZAddressSearchMode) {
    this.setAttribute("mode", val);
  }

  get apiUrl(): string | undefined {
    return this.getAttribute("api-url") ?? undefined;
  }
  set apiUrl(val: string | undefined) {
    if (val) this.setAttribute("api-url", val);
    else this.removeAttribute("api-url");
  }

  private get edgeSearchEndpoint(): string {
    const base = (this.apiUrl || DEFAULT_API_URLS[this.country]).replace(
      /\/+$/,
      "",
    );
    return base.endsWith("/search") ? base : `${base}/search`;
  }

  get dataUrl(): string | undefined {
    return (
      this.getAttribute("data-url") ?? this.getAttribute("cdn-url") ?? undefined
    );
  }
  set dataUrl(val: string | undefined) {
    if (val) this.setAttribute("data-url", val);
    else this.removeAttribute("data-url");
    this._engine = null;
  }

  get cdnUrl(): string | undefined {
    return this.dataUrl;
  }
  set cdnUrl(val: string | undefined) {
    if (val) this.setAttribute("cdn-url", val);
    else this.removeAttribute("cdn-url");
    this._engine = null;
  }

  get placeholder(): string {
    return (
      this.getAttribute("placeholder") || DEFAULT_PLACEHOLDERS[this.country]
    );
  }
  set placeholder(val: string) {
    this.setAttribute("placeholder", val);
  }

  get maxResults(): number {
    const raw = this.getAttribute("max-results");
    const parsed = raw ? Number.parseInt(raw, 10) : 8;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 8;
  }
  set maxResults(val: number) {
    this.setAttribute("max-results", String(val));
  }

  get minVerifyChars(): number {
    const raw = this.getAttribute("min-verify-chars");
    const parsed = raw ? Number.parseInt(raw, 10) : 3;
    return Number.isFinite(parsed) && parsed >= 2 ? parsed : 3;
  }
  set minVerifyChars(val: number) {
    this.setAttribute("min-verify-chars", String(val));
  }

  get probeLimit(): number {
    const raw = this.getAttribute("probe-limit");
    const parsed = raw ? Number.parseInt(raw, 10) : 16;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 16;
  }
  set probeLimit(val: number) {
    this.setAttribute("probe-limit", String(val));
  }

  get disabled(): boolean {
    return this.hasAttribute("disabled");
  }
  set disabled(val: boolean) {
    if (val) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }

  get showAttribution(): boolean {
    const attr = this.getAttribute("show-attribution");
    return attr === null || attr !== "false";
  }
  set showAttribution(val: boolean) {
    this.setAttribute("show-attribution", val ? "true" : "false");
  }

  get value(): string {
    return this._value;
  }
  set value(val: string) {
    this._value = val;
    if (this.mounted) {
      this.inputEl.value = val;
      this.renderState();
    }
  }

  get client(): AddressSearch | NZAddressSearch | null {
    return this._customClient;
  }
  set client(val: AddressSearch | NZAddressSearch | null) {
    this._customClient = val;
    this._engine = val;
  }

  private get engine(): AddressSearch | NZAddressSearch {
    if (this._customClient) return this._customClient;
    if (!this._engine) {
      this._engine = new AddressSearch({
        country: this.country,
        bias: this.bias,
        dataUrl: this.dataUrl,
      });
    }
    return this._engine;
  }

  connectedCallback() {
    if (this.mounted || !this.shadowRoot) return;
    this.mounted = true;

    this.shadowRoot.innerHTML = `
      <style>${STYLES}</style>
      <div class="root">
        <div class="input-box">
          <input
            type="text"
            class="input"
            role="combobox"
            autocomplete="off"
            spellcheck="false"
            aria-autocomplete="list"
            aria-expanded="false"
            aria-controls="nz-addr-listbox"
          />
          <span class="spinner hidden" aria-label="Loading"></span>
          <button type="button" class="clear-btn hidden" aria-label="Clear address">&times;</button>
        </div>
        <div class="error hidden" role="alert"></div>
        <div id="nz-addr-listbox" class="dropdown hidden" role="listbox"></div>
      </div>
    `;

    this.rootEl = this.shadowRoot.querySelector(".root")!;
    this.inputBoxEl = this.shadowRoot.querySelector(".input-box")!;
    this.inputEl = this.shadowRoot.querySelector(".input")!;
    this.spinnerEl = this.shadowRoot.querySelector(".spinner")!;
    this.clearBtnEl = this.shadowRoot.querySelector(".clear-btn")!;
    this.errorEl = this.shadowRoot.querySelector(".error")!;
    this.dropdownEl = this.shadowRoot.querySelector(".dropdown")!;

    this.clearBtnEl.addEventListener("click", () => {
      if (this.verifyTimer) clearTimeout(this.verifyTimer);
      this.edgeAbortController?.abort();
      this.edgeAbortController = null;
      this._value = "";
      this.corridors = [];
      this.verifiedCandidates = [];
      this.edgeAddresses = [];
      this.verifiedHeader = null;
      this.edgeHint = null;
      this.parsedQuery = null;
      this.isLoadingNumbers = false;
      this.isOpen = false;
      this.inputEl.value = "";
      this.renderState();
      this.inputEl.focus();
    });

    this.inputEl.addEventListener("input", () => {
      this._value = this.inputEl.value;
      void this.runSearch(this._value);
    });

    this.inputEl.addEventListener("focus", () => {
      if (this.mode === "local") {
        void this.ensureInit();
      }
      if (
        this.edgeAddresses.length > 0 ||
        this.verifiedCandidates.length > 0 ||
        this.corridors.length > 0 ||
        this.parsedQuery?.numberPart ||
        this.edgeHint
      ) {
        this.isOpen = true;
        this.renderState();
      }
    });

    this.inputEl.addEventListener("keydown", (e) => this.handleKeydown(e));

    this.rootEl.addEventListener("focusout", (e) => {
      const related = (e as FocusEvent).relatedTarget as Node | null;
      if (!related || !this.shadowRoot?.contains(related)) {
        this.isOpen = false;
        this.renderState();
      }
    });

    if (this.hasAttribute("value")) {
      this._value = this.getAttribute("value") || "";
      this.inputEl.value = this._value;
    }

    this.renderState();
  }

  disconnectedCallback() {
    if (this.verifyTimer) {
      clearTimeout(this.verifyTimer);
      this.verifyTimer = null;
    }
    this.edgeAbortController?.abort();
    this.edgeAbortController = null;
  }

  attributeChangedCallback(
    name: string,
    oldValue: string | null,
    newValue: string | null,
  ) {
    if (oldValue === newValue) return;
    if (name === "cdn-url" && !this._customClient) {
      this._engine = null;
    }
    if (name === "value" && newValue !== null) {
      this._value = newValue;
      if (this.mounted) {
        this.inputEl.value = newValue;
      }
    }
    if (this.mounted) {
      this.renderState();
    }
  }

  private emitTelemetry(detail: NZAddressTelemetryEventDetail) {
    this.dispatchEvent(
      new CustomEvent<NZAddressTelemetryEventDetail>("telemetry", {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private getVisibleItemCount(): number {
    if (this.edgeAddresses.length > 0) {
      return this.edgeAddresses.length;
    }
    if (this.verifiedCandidates.length > 0) {
      return this.verifiedCandidates.length;
    }
    return this.corridors.length;
  }

  private async ensureInit(): Promise<boolean> {
    if (this.engine.isReady) return true;
    this.isInitializing = true;
    this.errorMsg = null;
    this.renderState();
    const t0 = performance.now();
    try {
      await this.engine.init();
      if (this.engine.datasetVersion) {
        this.datasetVersion = this.engine.datasetVersion;
      }
      this.emitTelemetry({
        stage: "init",
        durationMs: performance.now() - t0,
      });
      return true;
    } catch (err) {
      this.errorMsg =
        err instanceof Error ? err.message : "Failed to load NZ address index";
      return false;
    } finally {
      this.isInitializing = false;
      this.renderState();
    }
  }

  private async verifyCorridorsForNumber(
    seq: number,
    corridors: CorridorResult[],
    numberPart: NonNullable<ParsedAddressQuery["numberPart"]>,
  ) {
    this.isLoadingNumbers = true;
    this.renderState();
    const t0 = performance.now();

    try {
      const slices = await Promise.all(
        corridors.map(async (corridor) => ({
          corridor,
          stats: await this.engine.loadNumbersWithStats(corridor),
        })),
      );
      if (seq !== this.searchSeq) return;

      let totalBytes = 0;
      let allCached = true;
      for (const { stats } of slices) {
        totalBytes += stats.byteLength;
        if (!stats.fromCache) allCached = false;
      }

      const realMatches: VerifiedCandidate[] = [];
      for (const { corridor, stats } of slices) {
        const matched = matchLeaves(stats.leaves, numberPart, this.maxResults);
        if (matched.isNearestFallback) continue;
        for (const leaf of matched.matches) {
          let rank = 2; // prefix match (e.g. 55 -> 554)
          if (matched.exact && leaf.label === matched.exact.label) {
            rank = 0; // exact match
          } else if (leaf.num === numberPart.num) {
            rank = 1; // same base number (e.g. 1/55, 55A)
          }
          realMatches.push({ corridor, leaf, rank });
        }
      }

      this.emitTelemetry({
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
        if (realMatches.length > this.maxResults) this.hasMoreMatches = true;
        this.verifiedCandidates = realMatches.slice(0, this.maxResults);
        this.verifiedHeader = null;
        this.highlightedIndex = 0;
        this.isOpen = true;
        return;
      }

      // Zero corridors had an exact/unit/prefix match -> show nearest valid numbers on top corridor
      if (slices.length > 0) {
        const top = slices[0];
        const nearest = matchLeaves(
          top.stats.leaves,
          numberPart,
          Math.min(this.maxResults, 6),
        );
        this.verifiedCandidates = nearest.matches.map((leaf) => ({
          corridor: top.corridor,
          leaf,
          rank: 3,
        }));
        this.verifiedHeader = `No exact match for ${numberPart.raw} — nearest on ${formatCorridorStreet(top.corridor)}`;
        this.highlightedIndex = 0;
        this.isOpen = true;
      }
    } catch (err) {
      if (seq === this.searchSeq) {
        this.errorMsg =
          err instanceof Error ? err.message : "Failed to verify street numbers";
      }
    } finally {
      if (seq === this.searchSeq) {
        this.isLoadingNumbers = false;
        this.renderState();
      }
    }
  }

  private async runEdgeSearch(seq: number, raw: string) {
    const trimmed = raw.trim();
    if (trimmed.length < 2) {
      this.corridors = [];
      this.edgeAddresses = [];
      this.parsedQuery = null;
      this.isOpen = false;
      this.renderState();
      return;
    }

    this.edgeAbortController?.abort();
    const controller = new AbortController();
    this.edgeAbortController = controller;
    this.isLoadingNumbers = true;
    this.renderState();
    const t0 = performance.now();

    try {
      const biasParam = this.bias ? `&bias=${encodeURIComponent(this.bias)}` : "";
      const url = `${this.edgeSearchEndpoint}?q=${encodeURIComponent(trimmed)}&limit=${encodeURIComponent(String(this.maxResults + 1))}${biasParam}`;
      const res = await fetch(url, { signal: controller.signal });
      if (seq !== this.searchSeq) return;

      const data = (await res.json()) as EdgeSearchApiResponse;
      if (!res.ok) {
        this.errorMsg = data.error || `Edge search failed (HTTP ${res.status})`;
        return;
      }

      const durationMs = performance.now() - t0;
      if (data.datasetVersion) {
        this.datasetVersion = data.datasetVersion;
      }
      this.parsedQuery = data.parsed ?? null;
      const addrs = data.addresses ?? [];
      const corrs = data.corridors ?? [];

      if (addrs.length > 0) {
        this.edgeAddresses = addrs.slice(0, this.maxResults);
        this.corridors = [];
        this.verifiedHeader = data.isNearestFallback
          ? "No exact match — nearest on street"
          : null;
        this.hasMoreMatches =
          addrs.length > this.maxResults || corrs.length > this.maxResults;
      } else {
        this.edgeAddresses = [];
        this.corridors = corrs.slice(0, this.maxResults);
        this.verifiedHeader = null;
        this.hasMoreMatches = corrs.length > this.maxResults;
      }

      this.highlightedIndex = 0;
      this.isOpen = true;

      this.emitTelemetry({
        stage: "edge-search",
        durationMs,
        byteLength: data.telemetry?.r2RangeBytes,
        resultCount: addrs.length > 0 ? addrs.length : corrs.length,
        query: raw,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      if (seq === this.searchSeq) {
        this.errorMsg =
          err instanceof Error ? err.message : "Failed to query NZ address API";
      }
    } finally {
      if (seq === this.searchSeq) {
        this.isLoadingNumbers = false;
        this.renderState();
      }
    }
  }

  private async runSearch(raw: string) {
    if (this.verifyTimer) {
      clearTimeout(this.verifyTimer);
      this.verifyTimer = null;
    }
    this.edgeAbortController?.abort();
    this.edgeAbortController = null;

    const seq = ++this.searchSeq;
    this.verifiedCandidates = [];
    this.edgeAddresses = [];
    this.verifiedHeader = null;
    this.edgeHint = null;
    this.hasMoreMatches = false;
    this.errorMsg = null;

    if (!raw.trim()) {
      this.parsedQuery = null;
      this.corridors = [];
      this.isLoadingNumbers = false;
      this.isOpen = false;
      this.renderState();
      return;
    }

    if (this.mode === "edge") {
      const localParsed = parseAddressQuery(raw);
      this.parsedQuery = localParsed;
      if (
        localParsed.numberPart &&
        localParsed.roadQuery.length < this.minVerifyChars
      ) {
        this.corridors = [];
        this.isLoadingNumbers = false;
        this.isOpen = true;
        this.renderState();
        return;
      }
      if (!localParsed.numberPart && localParsed.roadQuery.length < 2) {
        this.corridors = [];
        this.isLoadingNumbers = false;
        this.isOpen = false;
        this.renderState();
        return;
      }
      this.verifyTimer = setTimeout(() => {
        if (seq === this.searchSeq) {
          void this.runEdgeSearch(seq, raw);
        }
      }, 140);
      return;
    }

    const ok = await this.ensureInit();
    if (!ok || seq !== this.searchSeq) return;

    const fetchLimit = Math.max(this.maxResults, this.probeLimit);
    const result = await this.engine.search(raw, fetchLimit + 1);
    if (seq !== this.searchSeq) return;

    this.parsedQuery = result.parsed;
    this.hasMoreMatches =
      result.corridors.length >
      (result.parsed.numberPart ? this.probeLimit : this.maxResults);
    this.corridors = result.corridors.slice(0, this.maxResults);
    this.highlightedIndex = 0;
    this.isOpen = true;
    this.renderState();

    this.emitTelemetry({
      stage: "corridor-search",
      durationMs: result.durationMs,
      resultCount: result.corridors.length,
      query: raw,
    });

    // For numbered queries, Range-verify once roadQuery reaches minVerifyChars (default 3)
    // so 2-letter prefixes don't waste bandwidth on broad street sets.
    if (
      result.parsed.numberPart &&
      result.parsed.roadQuery.length >= this.minVerifyChars &&
      result.corridors.length > 0
    ) {
      const numPart = result.parsed.numberPart;
      const toProbe = result.corridors.slice(0, this.probeLimit);
      this.verifyTimer = setTimeout(() => {
        if (seq === this.searchSeq) {
          void this.verifyCorridorsForNumber(seq, toProbe, numPart);
        }
      }, 80);
    }
  }

  private async handleCorridorSelect(corridor: CorridorResult) {
    if (this.mode === "edge") {
      const street = formatCorridorStreet(corridor);
      const locality = formatCorridorLocality(corridor);
      this._value = locality ? `${street}, ${locality}` : street;
      this.inputEl.value = this._value;
      this.corridors = [];
      this.edgeAddresses = [];
      this.verifiedHeader = null;
      this.edgeHint =
        "Type a house number at the start to select an exact address";
      this.isOpen = true;
      this.renderState();
      this.inputEl.focus();
      requestAnimationFrame(() => this.inputEl.setSelectionRange(0, 0));
      return;
    }

    const seq = ++this.searchSeq;
    this.isLoadingNumbers = true;
    this.errorMsg = null;
    this.renderState();

    try {
      const stats = await this.engine.loadNumbersWithStats(corridor);
      if (seq !== this.searchSeq) return;

      this.emitTelemetry({
        stage: "range-fetch",
        durationMs: stats.durationMs,
        byteLength: stats.byteLength,
        fromCache: stats.fromCache,
        resultCount: stats.leaves.length,
        query: formatCorridorStreet(corridor),
      });

      const numPart = this.parsedQuery?.numberPart;
      if (numPart) {
        const matched = matchLeaves(stats.leaves, numPart, this.maxResults);
        if (matched.exact) {
          this.commitSelection(corridor, matched.exact);
          return;
        }
        this.verifiedCandidates = matched.matches.map((leaf) => ({
          corridor,
          leaf,
          rank: matched.isNearestFallback ? 3 : 1,
        }));
        this.verifiedHeader = matched.isNearestFallback
          ? `No exact match for ${numPart.raw} — nearest on ${formatCorridorStreet(corridor)}`
          : `Select number on ${formatCorridorStreet(corridor)}`;
        this.highlightedIndex = 0;
        this.isOpen = true;
        this.inputEl.focus();
        return;
      }

      // Street-first flow: show numbers on this street right in the dropdown
      this.verifiedCandidates = stats.leaves
        .slice(0, this.maxResults)
        .map((leaf) => ({ corridor, leaf, rank: 0 }));
      this.verifiedHeader = `Select number on ${formatCorridorStreet(corridor)}, ${formatCorridorLocality(corridor)}`;
      this.highlightedIndex = 0;
      this.isOpen = true;
      this.inputEl.focus();
    } catch (err) {
      this.errorMsg =
        err instanceof Error ? err.message : "Failed to load street numbers";
    } finally {
      if (seq === this.searchSeq) {
        this.isLoadingNumbers = false;
        this.renderState();
      }
    }
  }

  private commitResolvedSelection(resolved: ResolvedAddress) {
    this._value = resolved.fullAddress;
    this.verifiedCandidates = [];
    this.edgeAddresses = [];
    this.verifiedHeader = null;
    this.edgeHint = null;
    this.corridors = [];
    this.parsedQuery = null;
    this.isOpen = false;
    this.inputEl.value = resolved.fullAddress;
    this.renderState();

    this.dispatchEvent(
      new CustomEvent<ResolvedAddress>("select", {
        detail: resolved,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private commitSelection(corridor: CorridorResult, leaf: AddressLeaf) {
    this.commitResolvedSelection(resolveAddress(corridor, leaf));
  }

  private handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (this.isOpen) {
        e.preventDefault();
        this.isOpen = false;
        this.renderState();
      }
      return;
    }

    const count = this.getVisibleItemCount();
    if (!this.isOpen || count === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      this.highlightedIndex = (this.highlightedIndex + 1) % count;
      this.renderDropdown();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.highlightedIndex = (this.highlightedIndex - 1 + count) % count;
      this.renderDropdown();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (this.edgeAddresses.length > 0) {
        const picked = this.edgeAddresses[this.highlightedIndex];
        if (picked) this.commitResolvedSelection(picked);
      } else if (this.verifiedCandidates.length > 0) {
        const picked = this.verifiedCandidates[this.highlightedIndex];
        if (picked) this.commitSelection(picked.corridor, picked.leaf);
      } else {
        const corridor = this.corridors[this.highlightedIndex];
        if (corridor) void this.handleCorridorSelect(corridor);
      }
    }
  }

  private renderState() {
    if (!this.mounted) return;

    this.inputBoxEl.classList.toggle("is-focused", this.isOpen);
    this.inputBoxEl.classList.toggle("is-disabled", this.disabled);
    this.inputEl.disabled = this.disabled;
    this.inputEl.placeholder = this.placeholder;
    this.inputEl.setAttribute("aria-expanded", String(this.isOpen));

    const busy = this.isInitializing || this.isLoadingNumbers;
    this.spinnerEl.classList.toggle("hidden", !busy);
    this.clearBtnEl.classList.toggle("hidden", busy || !this._value);

    if (this.errorMsg) {
      this.errorEl.textContent = this.errorMsg;
      this.errorEl.classList.remove("hidden");
    } else {
      this.errorEl.classList.add("hidden");
    }

    this.renderDropdown();
  }

  private renderDropdown() {
    if (!this.isOpen || this.errorMsg) {
      this.dropdownEl.classList.add("hidden");
      return;
    }

    this.dropdownEl.innerHTML = "";

    if (this.isInitializing) {
      this.dropdownEl.innerHTML = `<div class="hint">Loading NZ street index (~2 MB)...</div>`;
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this.edgeHint) {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent = this.edgeHint;
      this.dropdownEl.appendChild(hint);
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this.edgeAddresses.length > 0) {
      if (this.verifiedHeader) {
        const header = document.createElement("div");
        header.className = "header";
        header.textContent = this.verifiedHeader;
        this.dropdownEl.appendChild(header);
      }

      this.edgeAddresses.forEach((addr, i) => {
        const street = formatCorridorStreet(addr.corridor);
        const locality = formatCorridorLocality(addr.corridor);
        const btn = this.createOptionButton(
          i,
          `<strong>${escapeHtml(addr.leaf.label)}</strong> ${escapeHtml(street)}`,
          escapeHtml(locality),
          () => this.commitResolvedSelection(addr),
        );
        this.dropdownEl.appendChild(btn);
      });

      if (this.hasMoreMatches) {
        const footer = document.createElement("div");
        footer.className = "footer";
        footer.textContent = "More streets match — type suburb or town to narrow";
        this.dropdownEl.appendChild(footer);
      }

      this.appendAttributionFooter();
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this.verifiedCandidates.length > 0) {
      if (this.verifiedHeader) {
        const header = document.createElement("div");
        header.className = "header";
        header.textContent = this.verifiedHeader;
        this.dropdownEl.appendChild(header);
      }

      this.verifiedCandidates.forEach((item, i) => {
        const street = formatCorridorStreet(item.corridor);
        const locality = formatCorridorLocality(item.corridor);
        const btn = this.createOptionButton(
          i,
          `<strong>${escapeHtml(item.leaf.label)}</strong> ${escapeHtml(street)}`,
          escapeHtml(locality),
          () => this.commitSelection(item.corridor, item.leaf),
        );
        this.dropdownEl.appendChild(btn);
      });

      if (this.hasMoreMatches) {
        const footer = document.createElement("div");
        footer.className = "footer";
        footer.textContent = "More streets match — type suburb or town to narrow";
        this.dropdownEl.appendChild(footer);
      }

      this.appendAttributionFooter();
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (
      this.parsedQuery?.numberPart &&
      this.parsedQuery.roadQuery.length < this.minVerifyChars
    ) {
      this.dropdownEl.innerHTML = `<div class="hint">Keep typing the street name...</div>`;
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this.corridors.length > 0) {
      if (this.parsedQuery?.numberPart) {
        this.dropdownEl.innerHTML = `<div class="hint">Checking street numbers...</div>`;
        this.dropdownEl.classList.remove("hidden");
        return;
      }

      this.corridors.forEach((corridor, i) => {
        const street = formatCorridorStreet(corridor);
        const locality = formatCorridorLocality(corridor);
        const btn = this.createOptionButton(
          i,
          escapeHtml(street),
          `${escapeHtml(locality)} <span class="count">&middot; ${corridor.leafCount} addresses</span>`,
          () => void this.handleCorridorSelect(corridor),
        );
        this.dropdownEl.appendChild(btn);
      });
      if (this.hasMoreMatches) {
        const footer = document.createElement("div");
        footer.className = "footer";
        footer.textContent = "More streets match — type suburb or town to narrow";
        this.dropdownEl.appendChild(footer);
      }
      this.appendAttributionFooter();
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    if (this._value.trim().length >= 2) {
      this.dropdownEl.innerHTML = `<div class="hint">No matching streets found.</div>`;
      this.appendAttributionFooter();
      this.dropdownEl.classList.remove("hidden");
      return;
    }

    this.dropdownEl.classList.add("hidden");
  }

  private appendAttributionFooter() {
    if (!this.showAttribution) return;
    const metaCountry = this._engine?.metadata?.country;
    const urlHint = this.dataUrl ?? this.apiUrl ?? "";
    const isAnz =
      metaCountry === "ANZ" ||
      this.country === "anz" ||
      /anz-address/i.test(urlHint);
    const isAu =
      !isAnz &&
      (metaCountry === "AU" ||
        this.country === "au" ||
        /gnaf/i.test(this.datasetVersion ?? "") ||
        /au-address/i.test(urlHint));
    const ver = this.datasetVersion ? ` · ${this.datasetVersion}` : "";
    const shortLabel = isAnz
      ? `LINZ CC BY 4.0 · G-NAF © Geoscape Australia${ver}`
      : isAu
        ? `G-NAF © Geoscape Australia${ver}`
        : `LINZ NZ Addresses (CC BY 4.0)${ver}`;
    const fullNote = isAnz
      ? `Powered by @cosmkiwi/anz-address (${this.mode} mode)${ver}. NZ: Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0. AU: Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement.`
      : isAu
        ? `Powered by @cosmkiwi/anz-address (${this.mode} mode)${ver}. Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement.`
        : `Powered by @cosmkiwi/anz-address (${this.mode} mode)${ver}. Contains data sourced from the LINZ Data Service licensed for reuse under CC BY 4.0 (excludes postcodes & PO Boxes).`;

    const row = document.createElement("div");
    row.className = "attrib";

    const label = document.createElement("span");
    label.textContent = shortLabel;
    row.appendChild(label);

    const infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className = "info-btn";
    infoBtn.textContent = "i";
    infoBtn.setAttribute("aria-label", "Address data version and disclaimer");
    infoBtn.title = fullNote;
    infoBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      this.showInfoNote = !this.showInfoNote;
      this.renderDropdown();
      if (this.showInfoNote) {
        this.dropdownEl.scrollTop = this.dropdownEl.scrollHeight;
      }
    });
    row.appendChild(infoBtn);
    this.dropdownEl.appendChild(row);

    if (this.showInfoNote) {
      const note = document.createElement("div");
      note.className = "info-note";
      note.textContent = fullNote;
      this.dropdownEl.appendChild(note);
    }
  }

  private createOptionButton(
    index: number,
    primaryHtml: string,
    secondaryHtml: string,
    onPick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(this.highlightedIndex === index));
    btn.className =
      this.highlightedIndex === index ? "option is-highlighted" : "option";
    btn.innerHTML = `<span class="primary">${primaryHtml}</span><span class="secondary">${secondaryHtml}</span>`;

    btn.addEventListener("mouseenter", () => {
      if (this.highlightedIndex !== index) {
        this.highlightedIndex = index;
        this.updateHighlightClasses();
      }
    });
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      onPick();
    });

    return btn;
  }

  private updateHighlightClasses() {
    const buttons = this.dropdownEl.querySelectorAll("button.option");
    buttons.forEach((b, idx) => {
      const active = idx === this.highlightedIndex;
      b.classList.toggle("is-highlighted", active);
      b.setAttribute("aria-selected", String(active));
    });
  }
}

export class NZAddressSearchElement extends AnzAddressSearchElement {
  protected override defaultCountry: AddressCountry = "nz";
}

export class AUAddressSearchElement extends AnzAddressSearchElement {
  protected override defaultCountry: AddressCountry = "au";
}

export function registerAnzAddressElement(tagName = "anz-address-search") {
  if (
    typeof customElements !== "undefined" &&
    !customElements.get(tagName)
  ) {
    customElements.define(tagName, AnzAddressSearchElement);
  }
}

export function registerNZAddressElement(tagName = "nz-address-search") {
  if (
    typeof customElements !== "undefined" &&
    !customElements.get(tagName)
  ) {
    customElements.define(tagName, NZAddressSearchElement);
  }
}

export function registerAUAddressElement(tagName = "au-address-search") {
  if (
    typeof customElements !== "undefined" &&
    !customElements.get(tagName)
  ) {
    customElements.define(tagName, AUAddressSearchElement);
  }
}

// Auto-register default tag names in browser environments
registerAnzAddressElement();
registerNZAddressElement();
registerAUAddressElement();
