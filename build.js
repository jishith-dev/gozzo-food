const fs = require("fs");
const path = require("path");

const dist = path.join(__dirname, "dist");
fs.rmSync(dist, { recursive: true, force: true });

for (const d of ["admin", "partner", "rider"]) {
  const out = path.join(dist, d);
  fs.cpSync(path.join(__dirname, d, "www"), out, { recursive: true });
}
console.log("built: admin partner rider");