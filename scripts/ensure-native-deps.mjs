import { createRequire } from "node:module";
import { dirname } from "node:path";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);

function testBetterSqlite3() {
  const Database = require("better-sqlite3");
  const db = new Database(":memory:");
  db.prepare("select 1").get();
  db.close();
}

try {
  testBetterSqlite3();
  console.log("better-sqlite3 native binding: OK");
} catch (error) {
  console.warn("better-sqlite3 native binding is missing or incompatible.");
  console.warn(error instanceof Error ? error.message : String(error));
  console.warn("Rebuilding better-sqlite3...");

  const packageJson = require.resolve("better-sqlite3/package.json");
  const packageDir = dirname(packageJson);
  const result = spawnSync("npm", ["run", "install"], {
    cwd: packageDir,
    shell: true,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }

  testBetterSqlite3();
  console.log("better-sqlite3 native binding: rebuilt");
}
