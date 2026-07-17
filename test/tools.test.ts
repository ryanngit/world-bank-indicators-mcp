import assert from "node:assert/strict";
import test from "node:test";

import {
  PROFILE_INDICATORS,
  createWorldBankToolHandlers,
  type WorldBankDataSource,
} from "../src/tools.js";
import type {
  Country,
  IndicatorMetadata,
  IndicatorObservation,
  IndicatorQuery,
  IndicatorResult,
} from "../src/world-bank.js";

const countries: Country[] = [
  {
    id: "USA",
    iso2Code: "US",
    name: "United States",
    region: { id: "NAC", value: "North America" },
    incomeLevel: { id: "HIC", value: "High income" },
    lendingType: { id: "LNX", value: "Not classified" },
    capitalCity: "Washington D.C.",
    longitude: -77.032,
    latitude: 38.8895
  },
  {
    id: "GBR",
    iso2Code: "GB",
    name: "United Kingdom",
    region: { id: "ECS", value: "Europe & Central Asia" },
    incomeLevel: { id: "HIC", value: "High income" },
    lendingType: { id: "LNX", value: "Not classified" },
    capitalCity: "London",
    longitude: -0.126236,
    latitude: 51.5002
  },
  {
    id: "WLD",
    iso2Code: "1W",
    name: "World",
    region: { id: "NA", value: "Aggregates" },
    incomeLevel: { id: "NA", value: "Aggregates" },
    lendingType: { id: "", value: "" },
    capitalCity: "",
    longitude: null,
    latitude: null
  }
];

const metadata: IndicatorMetadata = {
  id: "NY.GDP.MKTP.CD",
  name: "GDP (current US$)",
  unit: "",
  source: { id: "2", value: "World Development Indicators" },
  sourceNote: "GDP at purchaser's prices.",
  sourceOrganization: "World Bank national accounts data.",
  topics: [{ id: "3", value: "Economy & Growth" }]
};

function observation(
  countryCode: string,
  countryName: string,
  indicator: string,
  year: string,
  value: number | null
): IndicatorObservation {
  return {
    indicator: { id: indicator, value: indicator },
    country: { id: countryCode.slice(0, 2), value: countryName },
    countryCode,
    date: year,
    value,
    unit: "",
    status: "",
    decimal: 0
  };
}

class FakeSource implements WorldBankDataSource {
  lastQuery: IndicatorQuery | undefined;
  queries: IndicatorQuery[] = [];
  observations: IndicatorObservation[] = [];

  async getCountries(): Promise<Country[]> {
    return countries;
  }

  async getCountry(code: string): Promise<Country> {
    const country = countries.find((item) => item.id === code);
    if (!country) throw new Error(`missing country ${code}`);
    return country;
  }

  async getIndicatorMetadata(): Promise<IndicatorMetadata> {
    return metadata;
  }

  async getIndicatorData(query: IndicatorQuery): Promise<IndicatorResult> {
    this.lastQuery = query;
    this.queries.push(query);
    const observations = this.observations.filter(
      (item) =>
        query.countries.includes(item.countryCode) &&
        query.indicators.includes(item.indicator.id)
    );
    return {
      page: { page: 1, pages: 1, perPage: 100, total: observations.length },
      observations
    };
  }
}

test("findCountries searches names and excludes aggregates by default", async () => {
  const tools = createWorldBankToolHandlers(new FakeSource());

  const result = await tools.findCountries({ query: "united", limit: 10 });

  assert.equal(result.count, 2);
  assert.deepEqual(result.countries.map((country) => country.id), ["GBR", "USA"]);
  const allCountries = await tools.findCountries({ query: "", limit: 10 });
  assert.equal(allCountries.countries.some((country) => country.id === "WLD"), false);
});

test("findCountries can include aggregate regions explicitly", async () => {
  const tools = createWorldBankToolHandlers(new FakeSource());

  const result = await tools.findCountries({ query: "world", includeAggregates: true, limit: 10 });

  assert.deepEqual(result.countries.map((country) => country.id), ["WLD"]);
});

test("getIndicatorMetadata normalizes indicator codes", async () => {
  const tools = createWorldBankToolHandlers(new FakeSource());

  const result = await tools.getIndicatorMetadata({ indicator: "ny.gdp.mktp.cd" });

  assert.equal(result.indicator.id, "NY.GDP.MKTP.CD");
});

test("getIndicatorData rejects reversed year ranges", async () => {
  const tools = createWorldBankToolHandlers(new FakeSource());

  await assert.rejects(
    tools.getIndicatorData({
      countries: ["USA"],
      indicator: "SP.POP.TOTL",
      startYear: 2024,
      endYear: 2020,
      pageSize: 50
    }),
    /startYear must be less than or equal to endYear/
  );
});

test("getIndicatorData normalizes codes and returns typed observations", async () => {
  const source = new FakeSource();
  source.observations = [observation("USA", "United States", "SP.POP.TOTL", "2023", 334914895)];
  const tools = createWorldBankToolHandlers(source);

  const result = await tools.getIndicatorData({
    countries: ["usa"],
    indicator: "sp.pop.totl",
    startYear: 2020,
    endYear: 2023,
    page: 2,
    pageSize: 50
  });

  assert.deepEqual(source.lastQuery, {
    countries: ["USA"],
    indicators: ["SP.POP.TOTL"],
    startYear: 2020,
    endYear: 2023,
    page: 2,
    perPage: 50
  });
  assert.equal(result.observations[0]?.value, 334914895);
});

test("compareCountries uses API-compatible requests for documented CAN/MEX/USA order", async () => {
  const source = new FakeSource();
  source.observations = [
    observation("USA", "United States", "NY.GDP.MKTP.CD", "2023", 27),
    observation("CAN", "Canada", "NY.GDP.MKTP.CD", "2023", 2),
    observation("MEX", "Mexico", "NY.GDP.MKTP.CD", "2023", 1)
  ];
  const tools = createWorldBankToolHandlers(source);

  const result = await tools.compareCountries({
    countries: ["can", "mex", "usa"],
    indicator: "ny.gdp.mktp.cd"
  });

  assert.deepEqual(
    source.queries,
    ["CAN", "MEX", "USA"].map((country) => ({
      countries: [country],
      indicators: ["NY.GDP.MKTP.CD"],
      mostRecentNonEmpty: 1,
      perPage: 1
    }))
  );
  assert.deepEqual(result.values.map((item) => item.countryCode), ["CAN", "MEX", "USA"]);
});

test("compareCountries limits concurrent World Bank requests to four", async () => {
  let active = 0;
  let maxActive = 0;
  const source = new FakeSource();
  source.getIndicatorData = async (query): Promise<IndicatorResult> => {
    source.queries.push(query);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    const countryCode = query.countries[0] ?? "";
    return {
      page: { page: 1, pages: 1, perPage: 1, total: 1 },
      observations: [observation(countryCode, countryCode, query.indicators[0] ?? "", "2023", 1)]
    };
  };
  const tools = createWorldBankToolHandlers(source);
  const requested = ["CAN", "MEX", "USA", "BRA", "ARG", "CHL"];

  const result = await tools.compareCountries({
    countries: requested,
    indicator: "NY.GDP.MKTP.CD"
  });

  assert.equal(maxActive, 4);
  assert.deepEqual(result.values.map((item) => item.countryCode), requested);
});

test("getCountryProfile requests fixed commercial indicators", async () => {
  const source = new FakeSource();
  source.observations = PROFILE_INDICATORS.map((indicator, index) =>
    observation("USA", "United States", indicator, "2023", index + 1)
  );
  const tools = createWorldBankToolHandlers(source);

  const result = await tools.getCountryProfile({ country: "usa" });

  assert.deepEqual(source.lastQuery, {
    countries: ["USA"],
    indicators: [...PROFILE_INDICATORS],
    mostRecentNonEmpty: 1,
    perPage: 100
  });
  assert.equal(result.country.id, "USA");
  assert.equal(result.metrics.length, PROFILE_INDICATORS.length);
});

test("getCountryProfile returns explicit missing entries for unavailable metrics", async () => {
  const source = new FakeSource();
  source.observations = [
    observation("USA", "United States", PROFILE_INDICATORS[0], "2023", 27),
    observation("USA", "United States", PROFILE_INDICATORS[1], "2023", 2),
    observation("USA", "United States", PROFILE_INDICATORS[2], "2023", 334)
  ];
  const tools = createWorldBankToolHandlers(source);

  const result = await tools.getCountryProfile({ country: "USA" });

  const metrics = result.metrics as Array<Record<string, unknown>>;
  assert.deepEqual(metrics.map((metric) => ({
    indicator: metric["indicator"],
    year: metric["year"],
    value: metric["value"],
    status: metric["status"]
  })), [
    { indicator: PROFILE_INDICATORS[0], year: "2023", value: 27, status: "available" },
    { indicator: PROFILE_INDICATORS[1], year: "2023", value: 2, status: "available" },
    { indicator: PROFILE_INDICATORS[2], year: "2023", value: 334, status: "available" },
    { indicator: PROFILE_INDICATORS[3], year: null, value: null, status: "missing" },
    { indicator: PROFILE_INDICATORS[4], year: null, value: null, status: "missing" }
  ]);
});
