/**
 * Writes public/licenses.txt with the license of the site and of everything it is built from.
 * Stops with an error if a text is missing, so that nothing is shipped without one.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

interface Package {
  name: string;
  version: string;
  license: string;
  folder: string;
}

interface CrateList {
  packages: {
    id: string;
    name: string;
    version: string;
    license: string;
    manifest_path: string;
    targets: { kind: string[] }[];
  }[];
  resolve: {
    nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[];
  };
}

const WEB = join(import.meta.dirname, '..');
/** Texts for packages that come without one, from their source or from their readme. */
const OWN_TEXTS = join(import.meta.dirname, 'licenses');
const SITE_LICENSE = 'GPL-2.0-only';
const LINE = `\n\n${'='.repeat(80)}\n`;

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** The packages that package.json needs when the site runs, with all that they need themselves. */
function listNpmPackages(): Package[] {
  const found = new Map<string, Package>();
  const visit = (folder: string) => {
    const { dependencies = {} } = readJson(join(folder, 'package.json')) as {
      dependencies?: Record<string, string>;
    };
    for (const name of Object.keys(dependencies)) {
      const places = createRequire(join(folder, 'package.json')).resolve.paths(name) ?? [];
      const home = places.map((place) => join(place, name)).find((path) => existsSync(path));
      if (!home) throw new Error(`${name} is not installed. Run npm ci.`);
      if (found.has(home)) continue;
      found.set(home, { ...(readJson(join(home, 'package.json')) as Package), folder: home });
      visit(home);
    }
  };
  visit(WEB);
  return [...found.values()];
}

/** The crates inside the compiled router. Macros only run while it is compiled. */
function listCrates(): Package[] {
  const answer = execFileSync(
    'cargo',
    ['metadata', '--locked', '--format-version=1', '--filter-platform=wasm32-unknown-unknown'],
    { cwd: join(WEB, 'engine'), encoding: 'utf8', maxBuffer: 1e8 },
  );
  const { packages, resolve } = JSON.parse(answer) as CrateList;
  const found = new Map<string, Package>();
  const visit = (id: string) => {
    const crate = packages.find((one) => one.id === id);
    const node = resolve.nodes.find((one) => one.id === id);
    if (!crate || !node) throw new Error(`cargo metadata does not describe ${id}.`);
    if (found.has(id) || crate.targets.some(({ kind }) => kind.includes('proc-macro'))) return;
    found.set(id, { ...crate, folder: dirname(crate.manifest_path) });
    for (const { pkg, dep_kinds: kinds } of node.deps) {
      if (kinds.some(({ kind }) => kind === null)) visit(pkg);
    }
  };
  const router = packages.find(({ name }) => name === 'weather-router-web');
  if (!router) throw new Error('cargo metadata does not know weather-router-web.');
  visit(router.id);
  return [...found.values()].filter(({ name }) => !name.startsWith('weather-router'));
}

function findText({ name, license, folder }: Package): string {
  const files = readdirSync(folder).filter((file) =>
    /^(un)?licen[sc]e|^copying|^notice/i.test(file),
  );
  // Where there is a choice, we take the license that goes together with version 2 of the GPL.
  const chosen = files.filter((file) => !/apache/i.test(file));
  const ownText = join(OWN_TEXTS, `${name}.txt`);
  if (chosen.length > 0) {
    return chosen.map((file) => readFileSync(join(folder, file), 'utf8').trim()).join('\n\n');
  }
  if (existsSync(ownText)) return readFileSync(ownText, 'utf8').trim();
  if (license === SITE_LICENSE) return 'The same license as this site, at the top of this file.';
  throw new Error(`${name} has no license text. Add it as ${ownText}.`);
}

const packages = [...listNpmPackages(), ...listCrates()].sort((a, b) =>
  a.name.localeCompare(b.name),
);
const parts = [
  `This site is free under version 2 of the GNU General Public License. Below are its text and the
licenses of the packages and crates that it is built from.\n\n${readFileSync(join(WEB, '../LICENSE'), 'utf8').trim()}`,
  ...packages.map((one) => `${one.name} ${one.version} (${one.license})\n\n${findText(one)}`),
  readFileSync(join(OWN_TEXTS, 'rust-standard-library.txt'), 'utf8').trim(),
];
writeFileSync(join(WEB, 'public/licenses.txt'), `${parts.join(LINE)}\n`);
