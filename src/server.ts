import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  compareCountriesInputSchema,
  countryProfileInputSchema,
  createWorldBankToolHandlers,
  findCountriesInputSchema,
  indicatorDataInputSchema,
  indicatorMetadataInputSchema,
  type WorldBankDataSource,
} from "./tools.js";

const referenceSchema = z.object({ id: z.string(), value: z.string() });
const countrySchema = z.object({
  id: z.string(),
  iso2Code: z.string(),
  name: z.string(),
  region: referenceSchema,
  incomeLevel: referenceSchema,
  lendingType: referenceSchema,
  capitalCity: z.string(),
  longitude: z.number().nullable(),
  latitude: z.number().nullable()
});
const observationSchema = z.object({
  indicator: referenceSchema,
  country: referenceSchema,
  countryCode: z.string(),
  date: z.string(),
  value: z.number().nullable(),
  unit: z.string(),
  status: z.string(),
  decimal: z.number().nullable()
});
const pageSchema = z.object({
  page: z.number(),
  pages: z.number(),
  perPage: z.number(),
  total: z.number()
});
const indicatorMetadataSchema = z.object({
  id: z.string(),
  name: z.string(),
  unit: z.string(),
  source: referenceSchema,
  sourceNote: z.string(),
  sourceOrganization: z.string(),
  topics: z.array(referenceSchema)
});
const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
} as const;

function success<T extends object>(value: T) {
  const structuredContent = { ...value } as Record<string, unknown>;
  return {
    content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
    structuredContent
  };
}

async function runTool<T extends object>(action: () => Promise<T>) {
  try {
    return success(await action());
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected World Bank error";
    return {
      content: [{ type: "text" as const, text: message }],
      isError: true
    };
  }
}

export function createWorldBankServer(source: WorldBankDataSource): McpServer {
  const server = new McpServer({ name: "world-bank-indicators", version: "0.1.0" });
  const tools = createWorldBankToolHandlers(source);

  server.registerTool(
    "find_countries",
    {
      title: "Find Countries",
      description: "Find World Bank country codes by name, region, or income level.",
      inputSchema: findCountriesInputSchema.shape,
      outputSchema: {
        query: z.string(),
        count: z.number(),
        countries: z.array(countrySchema)
      },
      annotations: readOnlyAnnotations
    },
    (args) => runTool(() => tools.findCountries(args))
  );

  server.registerTool(
    "get_indicator_metadata",
    {
      title: "Get Indicator Metadata",
      description: "Get definition, source, and topics for an exact World Bank indicator code.",
      inputSchema: indicatorMetadataInputSchema.shape,
      outputSchema: { indicator: indicatorMetadataSchema },
      annotations: readOnlyAnnotations
    },
    (args) => runTool(() => tools.getIndicatorMetadata(args))
  );

  server.registerTool(
    "get_indicator_data",
    {
      title: "Get Indicator Data",
      description: "Get a paginated annual indicator time series for up to 20 countries and a bounded year range.",
      inputSchema: indicatorDataInputSchema.shape,
      outputSchema: { page: pageSchema, observations: z.array(observationSchema) },
      annotations: readOnlyAnnotations
    },
    (args) => runTool(() => tools.getIndicatorData(args))
  );

  server.registerTool(
    "compare_countries",
    {
      title: "Compare Countries",
      description: "Compare latest non-empty value for one indicator across 2 to 20 countries.",
      inputSchema: compareCountriesInputSchema.shape,
      outputSchema: {
        indicator: z.string(),
        count: z.number(),
        values: z.array(observationSchema)
      },
      annotations: readOnlyAnnotations
    },
    (args) => runTool(() => tools.compareCountries(args))
  );

  server.registerTool(
    "get_country_profile",
    {
      title: "Get Country Profile",
      description: "Get country metadata plus latest GDP, growth, population, inflation, and unemployment values.",
      inputSchema: countryProfileInputSchema.shape,
      outputSchema: {
        country: countrySchema,
        metrics: z.array(
          z.object({
            indicator: z.string(),
            label: z.string(),
            year: z.string().nullable(),
            value: z.number().nullable(),
            unit: z.string(),
            status: z.enum(["available", "missing"])
          })
        )
      },
      annotations: readOnlyAnnotations
    },
    (args) => runTool(() => tools.getCountryProfile(args))
  );

  return server;
}
