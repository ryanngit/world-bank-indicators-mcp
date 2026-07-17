import { z } from "zod";

import {
  type Country,
  type IndicatorMetadata,
  type IndicatorObservation,
  type IndicatorQuery,
  type IndicatorResult,
  normalizeCountryCode,
  normalizeIndicatorCode,
} from "./world-bank.js";

export const PROFILE_INDICATORS = [
  "NY.GDP.MKTP.CD",
  "NY.GDP.MKTP.KD.ZG",
  "SP.POP.TOTL",
  "FP.CPI.TOTL.ZG",
  "SL.UEM.TOTL.ZS"
] as const;

const PROFILE_LABELS: Record<(typeof PROFILE_INDICATORS)[number], string> = {
  "NY.GDP.MKTP.CD": "GDP (current US$)",
  "NY.GDP.MKTP.KD.ZG": "GDP growth (annual %)",
  "SP.POP.TOTL": "Population, total",
  "FP.CPI.TOTL.ZG": "Inflation, consumer prices (annual %)",
  "SL.UEM.TOTL.ZS": "Unemployment, total (% of total labor force)"
};

export interface WorldBankDataSource {
  getCountries(): Promise<Country[]>;
  getCountry(code: string): Promise<Country>;
  getIndicatorMetadata(indicator: string): Promise<IndicatorMetadata>;
  getIndicatorData(query: IndicatorQuery): Promise<IndicatorResult>;
}

const countryCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2,3}$/, "use a 2- or 3-letter country code");
const indicatorCodeSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
    "indicator code contains unsupported characters"
  );
const yearSchema = z.number().int().min(1800).max(2100);

export const findCountriesInputSchema = z.object({
  query: z.string().trim().max(100).default(""),
  region: z.string().trim().max(100).optional(),
  incomeLevel: z.string().trim().max(100).optional(),
  includeAggregates: z.boolean().default(false),
  limit: z.number().int().min(1).max(50).default(10)
});

export const indicatorMetadataInputSchema = z.object({
  indicator: indicatorCodeSchema
});

export const indicatorDataInputSchema = z.object({
  countries: z.array(countryCodeSchema).min(1).max(20),
  indicator: indicatorCodeSchema,
  startYear: yearSchema,
  endYear: yearSchema,
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(1000).default(100)
});

export const compareCountriesInputSchema = z.object({
  countries: z.array(countryCodeSchema).min(2).max(20),
  indicator: indicatorCodeSchema
});

export const countryProfileInputSchema = z.object({
  country: countryCodeSchema
});

export type FindCountriesOutput = {
  query: string;
  count: number;
  countries: Country[];
};

export type IndicatorMetadataOutput = { indicator: IndicatorMetadata };
export type IndicatorDataOutput = IndicatorResult;
export type CompareCountriesOutput = {
  indicator: string;
  count: number;
  values: IndicatorObservation[];
};
export type CountryProfileOutput = {
  country: Country;
  metrics: Array<{
    indicator: string;
    label: string;
    year: string | null;
    value: number | null;
    unit: string;
    status: "available" | "missing";
  }>;
};

function sameText(actual: string, expected: string | undefined): boolean {
  return !expected || actual.toLowerCase() === expected.toLowerCase();
}

function validateYearRange(startYear: number, endYear: number): void {
  if (startYear > endYear) {
    throw new Error("startYear must be less than or equal to endYear");
  }
  if (endYear - startYear > 100) {
    throw new Error("date range cannot exceed 100 years");
  }
}

export function createWorldBankToolHandlers(source: WorldBankDataSource) {
  return {
    async findCountries(input: z.input<typeof findCountriesInputSchema>): Promise<FindCountriesOutput> {
      const args = findCountriesInputSchema.parse(input);
      const query = args.query.toLowerCase();
      const matches = (await source.getCountries())
        .filter((country) => args.includeAggregates || country.region.id !== "NA")
        .filter(
          (country) =>
            !query ||
            country.name.toLowerCase().includes(query) ||
            country.id.toLowerCase().includes(query) ||
            country.iso2Code.toLowerCase().includes(query)
        )
        .filter((country) => sameText(country.region.value, args.region))
        .filter((country) => sameText(country.incomeLevel.value, args.incomeLevel))
        .sort((left, right) => left.name.localeCompare(right.name))
        .slice(0, args.limit);
      return { query: args.query, count: matches.length, countries: matches };
    },

    async getIndicatorMetadata(
      input: z.input<typeof indicatorMetadataInputSchema>
    ): Promise<IndicatorMetadataOutput> {
      const args = indicatorMetadataInputSchema.parse(input);
      return { indicator: await source.getIndicatorMetadata(normalizeIndicatorCode(args.indicator)) };
    },

    async getIndicatorData(
      input: z.input<typeof indicatorDataInputSchema>
    ): Promise<IndicatorDataOutput> {
      const args = indicatorDataInputSchema.parse(input);
      validateYearRange(args.startYear, args.endYear);
      const query: IndicatorQuery = {
        countries: args.countries.map(normalizeCountryCode),
        indicators: [normalizeIndicatorCode(args.indicator)],
        startYear: args.startYear,
        endYear: args.endYear,
        perPage: args.pageSize
      };
      if (args.page !== undefined) query.page = args.page;
      return source.getIndicatorData(query);
    },

    async compareCountries(
      input: z.input<typeof compareCountriesInputSchema>
    ): Promise<CompareCountriesOutput> {
      const args = compareCountriesInputSchema.parse(input);
      const countries = args.countries.map(normalizeCountryCode);
      if (new Set(countries).size !== countries.length) {
        throw new Error("countries must not contain duplicates");
      }
      const indicator = normalizeIndicatorCode(args.indicator);
      const values: IndicatorObservation[] = [];
      for (let offset = 0; offset < countries.length; offset += 4) {
        const results = await Promise.all(
          countries.slice(offset, offset + 4).map((country) =>
            source.getIndicatorData({
              countries: [country],
              indicators: [indicator],
              mostRecentNonEmpty: 1,
              perPage: 1
            })
          )
        );
        values.push(...results.flatMap((result) => result.observations));
      }
      return { indicator, count: values.length, values };
    },

    async getCountryProfile(
      input: z.input<typeof countryProfileInputSchema>
    ): Promise<CountryProfileOutput> {
      const args = countryProfileInputSchema.parse(input);
      const countryCode = normalizeCountryCode(args.country);
      const [country, result] = await Promise.all([
        source.getCountry(countryCode),
        source.getIndicatorData({
          countries: [countryCode],
          indicators: [...PROFILE_INDICATORS],
          mostRecentNonEmpty: 1,
          perPage: 100
        })
      ]);
      const observations = new Map(
        result.observations.map((observation) => [observation.indicator.id, observation])
      );
      return {
        country,
        metrics: PROFILE_INDICATORS.map((indicator) => {
          const observation = observations.get(indicator);
          const available = observation?.value !== null && observation?.value !== undefined;
          return {
            indicator,
            label: observation?.indicator.value ?? PROFILE_LABELS[indicator],
            year: available ? observation.date : null,
            value: available ? observation.value : null,
            unit: observation?.unit ?? "",
            status: available ? "available" as const : "missing" as const
          };
        })
      };
    }
  };
}
