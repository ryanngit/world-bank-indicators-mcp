import assert from "node:assert/strict";
import test from "node:test";

import {
  type FetchLike,
  WorldBankApiError,
  WorldBankClient,
} from "../src/world-bank.js";

const countryPayload = [
  { page: 1, pages: 1, per_page: "1", total: 1 },
  [
    {
      id: "USA",
      iso2Code: "US",
      name: "United States",
      region: { id: "NAC", iso2code: "XU", value: "North America" },
      incomeLevel: { id: "HIC", iso2code: "XD", value: "High income" },
      lendingType: { id: "LNX", iso2code: "XX", value: "Not classified" },
      capitalCity: "Washington D.C.",
      longitude: "-77.032",
      latitude: "38.8895"
    }
  ]
];

function jsonFetch(body: unknown, status = 200, calls: string[] = []): FetchLike {
  return async (input) => {
    calls.push(String(input));
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" }
    });
  };
}

function valueFetch(body: unknown): FetchLike {
  return async () =>
    ({
      ok: true,
      status: 200,
      json: async () => body
    }) as Response;
}

test("getCountries maps World Bank paging and country fields", async () => {
  const calls: string[] = [];
  const client = new WorldBankClient({ fetchImpl: jsonFetch(countryPayload, 200, calls) });

  const countries = await client.getCountries();

  assert.equal(countries.length, 1);
  assert.deepEqual(countries[0], {
    id: "USA",
    iso2Code: "US",
    name: "United States",
    region: { id: "NAC", value: "North America" },
    incomeLevel: { id: "HIC", value: "High income" },
    lendingType: { id: "LNX", value: "Not classified" },
    capitalCity: "Washington D.C.",
    longitude: -77.032,
    latitude: 38.8895
  });
  const url = new URL(calls[0] ?? "");
  assert.equal(url.pathname, "/v2/country");
  assert.equal(url.searchParams.get("format"), "json");
  assert.equal(url.searchParams.get("per_page"), "400");
});

test("getIndicatorData sends bounded country, indicator, date, and MRNEV parameters", async () => {
  const calls: string[] = [];
  const payload = [
    { page: 1, pages: 1, per_page: 50, total: 2 },
    [
      {
        indicator: { id: "NY.GDP.MKTP.CD", value: "GDP (current US$)" },
        country: { id: "US", value: "United States" },
        countryiso3code: "USA",
        date: "2023",
        value: 27360935000000,
        unit: "",
        obs_status: "",
        decimal: 0
      },
      {
        indicator: { id: "NY.GDP.MKTP.CD", value: "GDP (current US$)" },
        country: { id: "CA", value: "Canada" },
        countryiso3code: "CAN",
        date: "2023",
        value: null,
        unit: "",
        obs_status: "",
        decimal: 0
      }
    ]
  ];
  const client = new WorldBankClient({ fetchImpl: jsonFetch(payload, 200, calls) });

  const result = await client.getIndicatorData({
    countries: ["USA", "CAN"],
    indicators: ["NY.GDP.MKTP.CD"],
    startYear: 2020,
    endYear: 2023,
    mostRecentNonEmpty: 1,
    page: 3,
    perPage: 50
  });

  assert.equal(result.observations.length, 2);
  assert.equal(result.observations[1]?.value, null);
  const url = new URL(calls[0] ?? "");
  assert.equal(url.pathname, "/v2/country/USA;CAN/indicator/NY.GDP.MKTP.CD");
  assert.equal(url.searchParams.get("date"), "2020:2023");
  assert.equal(url.searchParams.get("mrnev"), "1");
  assert.equal(url.searchParams.get("page"), "3");
  assert.equal(url.searchParams.get("per_page"), "50");
});

test("client reports HTTP failures with status", async () => {
  const client = new WorldBankClient({
    fetchImpl: jsonFetch({ message: "unavailable" }, 503)
  });

  await assert.rejects(
    client.getCountries(),
    (error: unknown) => error instanceof WorldBankApiError && error.code === "http_error" && error.status === 503
  );
});

test("client reports World Bank error payloads", async () => {
  const client = new WorldBankClient({
    fetchImpl: jsonFetch([
      {
        message: [{ id: "120", key: "Invalid value", value: "Parameter is invalid" }]
      }
    ])
  });

  await assert.rejects(client.getCountries(), /Invalid value: Parameter is invalid/);
});

test("client rejects malformed collection payloads", async () => {
  const client = new WorldBankClient({ fetchImpl: jsonFetch({ countries: [] }) });

  await assert.rejects(client.getCountries(), /malformed response/i);
});

test("client rejects coercible and non-finite pagination metadata", async (t) => {
  const invalidValues: unknown[] = [null, "", false, [], Number.POSITIVE_INFINITY];

  for (const invalid of invalidValues) {
    await t.test(String(invalid), async () => {
      const client = new WorldBankClient({
        fetchImpl: valueFetch([
          { page: invalid, pages: 1, per_page: 1, total: 1 },
          countryPayload[1]
        ])
      });

      await assert.rejects(client.getCountries(), /invalid metadata\.page/i);
    });
  }
});

test("client enforces integer and range semantics for pagination metadata", async (t) => {
  const invalidMetadata = [
    { page: 1.5, pages: 2, per_page: 1, total: 1 },
    { page: 0, pages: 1, per_page: 1, total: 1 },
    { page: 1, pages: 0, per_page: 1, total: 1 },
    { page: 1, pages: 1, per_page: 0, total: 1 },
    { page: 1, pages: 1, per_page: 1, total: -1 },
    { page: 2, pages: 1, per_page: 1, total: 1 },
    { page: 1, pages: 1, per_page: 1, total: 1.5 }
  ];

  for (const metadata of invalidMetadata) {
    await t.test(JSON.stringify(metadata), async () => {
      const client = new WorldBankClient({
        fetchImpl: valueFetch([metadata, countryPayload[1]])
      });

      await assert.rejects(client.getCountries(), /malformed response/i);
    });
  }
});

test("client accepts World Bank zero metadata for an empty collection", async () => {
  const client = new WorldBankClient({
    fetchImpl: valueFetch([
      { page: 0, pages: 0, per_page: 0, total: 0 },
      null
    ])
  });

  assert.deepEqual(await client.getCountries(), []);
});

test("client rejects zero pagination metadata for a non-empty collection", async () => {
  const client = new WorldBankClient({
    fetchImpl: valueFetch([
      { page: 0, pages: 0, per_page: 0, total: 0 },
      countryPayload[1]
    ])
  });

  await assert.rejects(client.getCountries(), /pagination metadata is out of range/i);
});

test("client aborts requests after its timeout", async () => {
  const neverFetch: FetchLike = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true }
      );
    });
  const client = new WorldBankClient({ fetchImpl: neverFetch, timeoutMs: 20 });

  await assert.rejects(
    client.getCountries(),
    (error: unknown) => error instanceof WorldBankApiError && error.code === "timeout"
  );
});

test("client keeps timeout active while reading the response body", { timeout: 1000 }, async () => {
  const stalledBodyFetch: FetchLike = async (_input, init) =>
    ({
      ok: true,
      status: 200,
      json: () =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true }
          );
        })
    }) as Response;
  const client = new WorldBankClient({ fetchImpl: stalledBodyFetch, timeoutMs: 20 });

  await assert.rejects(
    client.getCountries(),
    (error: unknown) => error instanceof WorldBankApiError && error.code === "timeout"
  );
});
