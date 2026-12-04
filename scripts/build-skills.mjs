import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// Zips each skill under skills/dist/ for UPLOAD to claude.ai. Every skill runs on the justmy.website
// connector (docs/mcp.md §7): its folder is a SKILL.md playbook that names the connector's tools, with
// no client, no API base URL and no token. The connector's OAuth grant is the credential, so nothing
// secret goes into a zip, and the build refuses a skill that still asks for one.

const SKILLS = ["manage-macros", "manage-weight", "manage-shopping", "manage-lifting", "manage-rides", "manage-vitals", "manage-health", "manage-garage"];
const distRoot = "skills/dist";
rmSync(distRoot, { recursive: true, force: true });

// Only real source files belong in the built skill: skip directories and local junk (dotfiles like
// .DS_Store, compiled `.pyc`).
const isIgnored = (fileName) => fileName.startsWith(".") || fileName.endsWith(".pyc");

for (const name of SKILLS) {
  const srcDir = join("skills", name);
  const outDir = join(distRoot, name);
  mkdirSync(outDir, { recursive: true });
  if (existsSync(join(srcDir, "client.py"))) {
    console.error(`${srcDir}/client.py: skills run on the connector now and ship no client (docs/mcp.md §7).`);
    process.exit(1);
  }
  const sources = readdirSync(srcDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !isIgnored(entry.name))
    .map((entry) => join(srcDir, entry.name));
  for (const src of sources) {
    const content = readFileSync(src, "utf8");
    if (/__JMW_[A-Z_]+__/.test(content)) {
      console.error(`${src} asks for a build-time value (a token or base URL), but skills carry neither.`);
      process.exit(1);
    }
    writeFileSync(join(outDir, basename(src)), content);
  }
  // Package the skill folder into a zip for upload to claude.ai (SKILL.md at manage-macros/ root).
  execSync(`zip -r -q "${name}.zip" "${name}"`, { cwd: distRoot });
  console.log(`Built skill "${name}" → ${outDir} (+ ${join(distRoot, `${name}.zip`)})`);
}
