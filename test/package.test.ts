import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const packageText = readFileSync(resolve(root, "package.json"), "utf8");
const packageJson = JSON.parse(packageText) as Record<string, unknown>;
const licenseText = readFileSync(resolve(root, "LICENSE"), "utf8");
const readmeText = readFileSync(resolve(root, "README.md"), "utf8");

function validUrl(value: unknown, protocols: string[]): URL {
  assert.ok(typeof value === "string");
  const url = new URL(value);
  assert.ok(protocols.includes(url.protocol));
  assert.notEqual(url.hostname, "");
  return url;
}

function assertPublishableMetadata(candidate: Record<string, unknown>): void {
  assert.equal(candidate.private, undefined);
  assert.equal(candidate.main, "./dist/src/server.js");
  assert.equal(candidate.types, "./dist/src/server.d.ts");
  assert.deepEqual(candidate.exports, {
    ".": {
      types: "./dist/src/server.d.ts",
      import: "./dist/src/server.js"
    },
    "./world-bank": {
      types: "./dist/src/world-bank.d.ts",
      import: "./dist/src/world-bank.js"
    }
  });
  assert.deepEqual(candidate.bin, {
    "world-bank-indicators-mcp": "./dist/src/index.js"
  });
  assert.deepEqual(candidate.files, ["dist/src", "README.md", "LICENSE"]);

  assert.ok(candidate.repository && typeof candidate.repository === "object");
  const repository = candidate.repository as Record<string, unknown>;
  assert.equal(repository.type, "git");
  const repositoryUrl = validUrl(repository.url, ["git+https:", "https:"]);

  assert.ok(candidate.bugs && typeof candidate.bugs === "object");
  const bugs = candidate.bugs as Record<string, unknown>;
  const bugsUrl = validUrl(bugs.url, ["https:"]);
  const homepageUrl = validUrl(candidate.homepage, ["https:"]);
  const repositoryPath = repositoryUrl.pathname.replace(/\.git$/, "");
  assert.equal(bugsUrl.hostname, repositoryUrl.hostname);
  assert.equal(bugsUrl.pathname, `${repositoryPath}/issues`);
  assert.equal(homepageUrl.hostname, repositoryUrl.hostname);
  assert.equal(homepageUrl.pathname, repositoryPath);
  assert.equal(homepageUrl.hash, "#readme");
}

const customizedPackageJson = {
  ...packageJson,
  repository: {
    type: "git",
    url: "git+https://github.com/example-org/world-bank-indicators-mcp.git"
  },
  bugs: {
    url: "https://github.com/example-org/world-bank-indicators-mcp/issues"
  },
  homepage: "https://github.com/example-org/world-bank-indicators-mcp#readme"
};

test("package exposes publishable runtime metadata", () => {
  assertPublishableMetadata(packageJson);
  assert.match(readFileSync(resolve(root, "src", "index.ts"), "utf8"), /^#!\/usr\/bin\/env node/);
});

test("package metadata accepts customized valid URLs", () => {
  assertPublishableMetadata(customizedPackageJson);
});

test("package points to the intended public repository", () => {
  assert.deepEqual(packageJson.repository, {
    type: "git",
    url: "git+https://github.com/ryanngit/world-bank-indicators-mcp.git"
  });
  assert.deepEqual(packageJson.bugs, {
    url: "https://github.com/ryanngit/world-bank-indicators-mcp/issues"
  });
  assert.equal(
    packageJson.homepage,
    "https://github.com/ryanngit/world-bank-indicators-mcp#readme"
  );
});

test("publication files contain no unresolved owner or license markers", () => {
  const markers = [
    ["YOUR", "GITHUB", "USERNAME"].join("_"),
    `[${["copyright", "holder"].join(" ")}]`,
    `[${"year"}]`
  ];
  const publicationText = [packageText, licenseText, readmeText].join("\n");

  for (const marker of markers) {
    assert.equal(publicationText.includes(marker), false, `unresolved marker: ${marker}`);
  }
  assert.match(licenseText, /^Copyright \(c\) 2026 ryanngit$/m);
});

test("package has no placeholder-only publication hook", () => {
  const scripts = packageJson.scripts as Record<string, unknown>;
  assert.equal(scripts.prepublishOnly, undefined);
  assert.equal(existsSync(resolve(root, "scripts", "prepublish-check.js")), false);
});
