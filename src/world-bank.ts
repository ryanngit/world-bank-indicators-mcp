export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface NamedReference {
  id: string;
  value: string;
}

export interface PageMetadata {
  page: number;
  pages: number;
  perPage: number;
  total: number;
}

export interface Country {
  id: string;
  iso2Code: string;
  name: string;
  region: NamedReference;
  incomeLevel: NamedReference;
  lendingType: NamedReference;
  capitalCity: string;
  longitude: number | null;
  latitude: number | null;
}

export interface IndicatorMetadata {
  id: string;
  name: string;
  unit: string;
  source: NamedReference;
  sourceNote: string;
  sourceOrganization: string;
  topics: NamedReference[];
}

export interface IndicatorObservation {
  indicator: NamedReference;
  country: NamedReference;
  countryCode: string;
  date: string;
  value: number | null;
  unit: string;
  status: string;
  decimal: number | null;
}

export interface IndicatorQuery {
  countries: string[];
  indicators: string[];
  startYear?: number;
  endYear?: number;
  mostRecentNonEmpty?: number;
  page?: number;
  perPage?: number;
}

export interface IndicatorResult {
  page: PageMetadata;
  observations: IndicatorObservation[];
}

export type WorldBankErrorCode =
  | "http_error"
  | "malformed_response"
  | "network_error"
  | "timeout"
  | "validation_error";

export class WorldBankApiError extends Error {
  readonly code: WorldBankErrorCode;
  readonly status: number | undefined;

  constructor(message: string, code: WorldBankErrorCode, status?: number) {
    super(message);
    this.name = "WorldBankApiError";
    this.code = code;
    this.status = status;
  }
}

interface ClientOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  baseUrl?: string;
}

interface ParsedCollection<T> {
  page: PageMetadata;
  records: T[];
}

const COUNTRY_CODE = /^[A-Za-z]{2,3}$/;
const INDICATOR_CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function normalizeCountryCode(value: string): string {
  const code = value.trim().toUpperCase();
  if (!COUNTRY_CODE.test(code)) {
    throw new WorldBankApiError(
      "country code must contain 2 or 3 ASCII letters",
      "validation_error"
    );
  }
  return code;
}

export function normalizeIndicatorCode(value: string): string {
  const code = value.trim().toUpperCase();
  if (!INDICATOR_CODE.test(code)) {
    throw new WorldBankApiError(
      "indicator code contains unsupported characters",
      "validation_error"
    );
  }
  return code;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, field: string): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  throw malformed(`missing or invalid ${field}`);
}

function numberValue(value: unknown, field: string): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(parsed)) throw malformed(`missing or invalid ${field}`);
  return parsed;
}

function metadataInteger(value: unknown, field: string): number {
  const parsed = numberValue(value, field);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw malformed(`invalid ${field}`);
  }
  return parsed;
}

function nullableNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  return numberValue(value, field);
}

function malformed(detail: string): WorldBankApiError {
  return new WorldBankApiError(
    `World Bank returned a malformed response: ${detail}`,
    "malformed_response"
  );
}

function namedReference(value: unknown, field: string): NamedReference {
  if (!isRecord(value)) throw malformed(`missing or invalid ${field}`);
  return {
    id: stringValue(value.id ?? "", `${field}.id`),
    value: stringValue(value.value ?? "", `${field}.value`)
  };
}

function parseCountry(value: unknown): Country {
  if (!isRecord(value)) throw malformed("country record is not an object");
  return {
    id: stringValue(value.id, "country.id"),
    iso2Code: stringValue(value.iso2Code, "country.iso2Code"),
    name: stringValue(value.name, "country.name"),
    region: namedReference(value.region, "country.region"),
    incomeLevel: namedReference(value.incomeLevel, "country.incomeLevel"),
    lendingType: namedReference(value.lendingType, "country.lendingType"),
    capitalCity: stringValue(value.capitalCity ?? "", "country.capitalCity"),
    longitude: nullableNumber(value.longitude, "country.longitude"),
    latitude: nullableNumber(value.latitude, "country.latitude")
  };
}

function parseIndicatorMetadata(value: unknown): IndicatorMetadata {
  if (!isRecord(value)) throw malformed("indicator record is not an object");
  const topicsValue = value.topics ?? [];
  if (!Array.isArray(topicsValue)) throw malformed("indicator.topics is not an array");
  return {
    id: stringValue(value.id, "indicator.id"),
    name: stringValue(value.name, "indicator.name"),
    unit: stringValue(value.unit ?? "", "indicator.unit"),
    source: namedReference(value.source, "indicator.source"),
    sourceNote: stringValue(value.sourceNote ?? "", "indicator.sourceNote"),
    sourceOrganization: stringValue(
      value.sourceOrganization ?? "",
      "indicator.sourceOrganization"
    ),
    topics: topicsValue.map((topic) => namedReference(topic, "indicator.topic"))
  };
}

function parseObservation(value: unknown): IndicatorObservation {
  if (!isRecord(value)) throw malformed("observation record is not an object");
  const rawValue = value.value;
  return {
    indicator: namedReference(value.indicator, "observation.indicator"),
    country: namedReference(value.country, "observation.country"),
    countryCode: stringValue(value.countryiso3code, "observation.countryiso3code"),
    date: stringValue(value.date, "observation.date"),
    value: rawValue === null ? null : numberValue(rawValue, "observation.value"),
    unit: stringValue(value.unit ?? "", "observation.unit"),
    status: stringValue(value.obs_status ?? "", "observation.obs_status"),
    decimal: nullableNumber(value.decimal, "observation.decimal")
  };
}

function apiErrorMessage(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0])) return undefined;
  const messages = value[0].message;
  if (!Array.isArray(messages) || messages.length === 0 || !isRecord(messages[0])) return undefined;
  const key = typeof messages[0].key === "string" ? messages[0].key : "World Bank API error";
  const detail = typeof messages[0].value === "string" ? messages[0].value : "Request was rejected";
  return `${key}: ${detail}`;
}

function parseCollection<T>(value: unknown, parseRecord: (record: unknown) => T): ParsedCollection<T> {
  const apiMessage = apiErrorMessage(value);
  if (apiMessage) throw new WorldBankApiError(apiMessage, "validation_error");
  if (!Array.isArray(value) || value.length < 2 || !isRecord(value[0])) {
    throw malformed("expected [metadata, records]");
  }
  const rawRecords = value[1];
  if (rawRecords !== null && !Array.isArray(rawRecords)) {
    throw malformed("records is not an array");
  }
  const page = {
    page: metadataInteger(value[0].page, "metadata.page"),
    pages: metadataInteger(value[0].pages, "metadata.pages"),
    perPage: metadataInteger(value[0].per_page, "metadata.per_page"),
    total: metadataInteger(value[0].total, "metadata.total")
  };
  const empty = page.page === 0 && page.pages === 0 && page.perPage === 0 && page.total === 0;
  if (
    (empty && rawRecords !== null && rawRecords.length > 0) ||
    (!empty &&
      (page.page < 1 || page.pages < 1 || page.perPage < 1 || page.total < 1 || page.page > page.pages))
  ) {
    throw malformed("pagination metadata is out of range");
  }
  return {
    page,
    records: (rawRecords ?? []).map(parseRecord)
  };
}

export class WorldBankClient {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly baseUrl: URL;

  constructor(options: ClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.baseUrl = new URL(options.baseUrl ?? "https://api.worldbank.org/v2/");
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 300_000) {
      throw new WorldBankApiError(
        "timeoutMs must be an integer between 1 and 300000",
        "validation_error"
      );
    }
  }

  async getCountries(): Promise<Country[]> {
    const result = await this.request("country", { per_page: 400 }, parseCountry);
    return result.records;
  }

  async getCountry(code: string): Promise<Country> {
    const result = await this.request(
      `country/${normalizeCountryCode(code)}`,
      { per_page: 1 },
      parseCountry
    );
    const country = result.records[0];
    if (!country) {
      throw new WorldBankApiError(`country not found: ${code}`, "validation_error");
    }
    return country;
  }

  async getIndicatorMetadata(indicator: string): Promise<IndicatorMetadata> {
    const code = normalizeIndicatorCode(indicator);
    const result = await this.request(`indicator/${code}`, { per_page: 10 }, parseIndicatorMetadata);
    const metadata = result.records.find((item) => item.id.toUpperCase() === code);
    if (!metadata) {
      throw new WorldBankApiError(`indicator not found: ${indicator}`, "validation_error");
    }
    return metadata;
  }

  async getIndicatorData(query: IndicatorQuery): Promise<IndicatorResult> {
    if (query.countries.length < 1 || query.countries.length > 20) {
      throw new WorldBankApiError("countries must contain 1 to 20 codes", "validation_error");
    }
    if (query.indicators.length < 1 || query.indicators.length > 60) {
      throw new WorldBankApiError("indicators must contain 1 to 60 codes", "validation_error");
    }
    if ((query.startYear === undefined) !== (query.endYear === undefined)) {
      throw new WorldBankApiError("startYear and endYear must be provided together", "validation_error");
    }
    if (query.startYear !== undefined && query.endYear !== undefined && query.startYear > query.endYear) {
      throw new WorldBankApiError(
        "startYear must be less than or equal to endYear",
        "validation_error"
      );
    }
    const countries = query.countries.map(normalizeCountryCode);
    const indicators = query.indicators.map(normalizeIndicatorCode);
    const perPage = query.perPage ?? 100;
    if (!Number.isInteger(perPage) || perPage < 1 || perPage > 1000) {
      throw new WorldBankApiError("perPage must be between 1 and 1000", "validation_error");
    }
    const params: Record<string, string | number> = { per_page: perPage };
    if (query.page !== undefined) {
      if (!Number.isInteger(query.page) || query.page < 1 || query.page > 10_000) {
        throw new WorldBankApiError("page must be between 1 and 10000", "validation_error");
      }
      params.page = query.page;
    }
    if (query.startYear !== undefined && query.endYear !== undefined) {
      params.date = `${query.startYear}:${query.endYear}`;
    }
    if (query.mostRecentNonEmpty !== undefined) {
      if (
        !Number.isInteger(query.mostRecentNonEmpty) ||
        query.mostRecentNonEmpty < 1 ||
        query.mostRecentNonEmpty > 100
      ) {
        throw new WorldBankApiError(
          "mostRecentNonEmpty must be between 1 and 100",
          "validation_error"
        );
      }
      params.mrnev = query.mostRecentNonEmpty;
    }
    if (indicators.length > 1) params.source = 2;

    const result = await this.request(
      `country/${countries.join(";")}/indicator/${indicators.join(";")}`,
      params,
      parseObservation
    );
    return { page: result.page, observations: result.records };
  }

  private async request<T>(
    path: string,
    params: Record<string, string | number>,
    parseRecord: (record: unknown) => T
  ): Promise<ParsedCollection<T>> {
    const url = new URL(path, this.baseUrl);
    url.searchParams.set("format", "json");
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, String(value));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: "GET",
          headers: { accept: "application/json" },
          signal: controller.signal
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new WorldBankApiError(
            `World Bank request timed out after ${this.timeoutMs}ms`,
            "timeout"
          );
        }
        const detail = error instanceof Error ? error.message : String(error);
        throw new WorldBankApiError(`World Bank request failed: ${detail}`, "network_error");
      }

      if (!response.ok) {
        throw new WorldBankApiError(
          `World Bank request failed with HTTP ${response.status}`,
          "http_error",
          response.status
        );
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        if (controller.signal.aborted) {
          throw new WorldBankApiError(
            `World Bank request timed out after ${this.timeoutMs}ms`,
            "timeout"
          );
        }
        throw malformed("response body is not valid JSON");
      }
      return parseCollection(body, parseRecord);
    } finally {
      clearTimeout(timer);
    }
  }
}
