import assert from "node:assert/strict";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createWorldBankServer } from "../src/server.js";
import type { WorldBankDataSource } from "../src/tools.js";
import type {
  Country,
  IndicatorMetadata,
  IndicatorQuery,
  IndicatorResult,
} from "../src/world-bank.js";

const country: Country = {
  id: "USA",
  iso2Code: "US",
  name: "United States",
  region: { id: "NAC", value: "North America" },
  incomeLevel: { id: "HIC", value: "High income" },
  lendingType: { id: "LNX", value: "Not classified" },
  capitalCity: "Washington D.C.",
  longitude: -77.032,
  latitude: 38.8895
};

const source: WorldBankDataSource = {
  async getCountries(): Promise<Country[]> {
    return [country];
  },
  async getCountry(): Promise<Country> {
    return country;
  },
  async getIndicatorMetadata(): Promise<IndicatorMetadata> {
    return {
      id: "SP.POP.TOTL",
      name: "Population, total",
      unit: "",
      source: { id: "2", value: "World Development Indicators" },
      sourceNote: "Total population.",
      sourceOrganization: "World Bank.",
      topics: []
    };
  },
  async getIndicatorData(_query: IndicatorQuery): Promise<IndicatorResult> {
    return {
      page: { page: 1, pages: 1, perPage: 50, total: 1 },
      observations: [
        {
          indicator: { id: "SP.POP.TOTL", value: "Population, total" },
          country: { id: "US", value: "United States" },
          countryCode: "USA",
          date: "2023",
          value: 334914895,
          unit: "",
          status: "",
          decimal: 0
        }
      ]
    };
  }
};

test("server exposes five read-only tools with structured output schemas", async () => {
  const server = createWorldBankServer(source);
  const client = new Client({ name: "test-client", version: "0.1.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  try {
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map((tool) => tool.name).sort(),
      [
        "compare_countries",
        "find_countries",
        "get_country_profile",
        "get_indicator_data",
        "get_indicator_metadata"
      ]
    );
    for (const tool of listed.tools) {
      assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
      assert.equal(tool.outputSchema?.type, "object", tool.name);
    }

    const result = await client.callTool({
      name: "find_countries",
      arguments: { query: "united", limit: 5 }
    });
    assert.ok("structuredContent" in result);
    assert.equal(result.isError, undefined);
    const structured = result.structuredContent as Record<string, unknown> | undefined;
    assert.equal(structured?.["count"], 1);
  } finally {
    await client.close();
    await server.close();
  }
});
