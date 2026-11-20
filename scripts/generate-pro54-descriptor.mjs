import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformWithEsbuild } from "vite";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourcePath = resolve(projectRoot, "src/examples/pro54.ts");
const outputPath = resolve(projectRoot, "test/fixtures/pro54-realistic-3d-descriptor.json");
const source = await readFile(sourcePath, "utf8");
const { code } = await transformWithEsbuild(source, sourcePath, { loader: "ts", format: "esm" });
const sourceModule = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const descriptor = sourceModule.Pro54Example;

await mkdir(resolve(projectRoot, "test/fixtures"), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(descriptor, null, 2)}\n`, "utf8");
console.log(`Wrote ${outputPath}`);
