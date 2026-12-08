// Deno Deploy entrypoint: run the plain Node.js server (CommonJS) as-is.
// Lets the same repo deploy on Deno Deploy without changing server.js.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
require("./server.js");
