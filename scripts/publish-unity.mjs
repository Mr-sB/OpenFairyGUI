import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ProjectType } from '../packages/core/dist/index.js';
import { NodeIO } from '../packages/core/dist/node.js';
import { resolvePublishOptions } from '../packages/functions/dist/index.js';
import { publishNode } from '../packages/functions/dist/node.js';

// Send data, never source code, to the explicitly selected local Lua interpreter.
function field(value) {
	if (!value || /[\\\0\r\n\t/]/.test(value) || value === '.' || value === '..')
		throw new Error('Invalid asset name: ' + value);
	return value;
}
function manifest(packages) {
	const records = [];
	for (const pkg of packages) {
		records.push(['P', field(pkg.getId()), field(pkg.getName())].join('\t'));
		for (const component of pkg.listComponents()) {
			if (component.getBranch()) continue;
			const name = field(component.getName().replace(/\.xml$/i, ''));
			const folder = component.getPath().split('/').filter(Boolean).map(field);
			const file = ['assets', pkg.getName(), ...folder, name + '.xml'].join('/');
			records.push(['C', field(component.getId()), name, component.getExported() ? 1 : 0, file].join('\t'));
			const children = component.listChildren();
			const members = new Map(children.map((child) => [child.getName(), child]));
			const ordered = new Set([
				...component
					.listControllers()
					.map((c) => members.get(c.getName()))
					.filter(Boolean),
				...children,
			]);
			for (const child of ordered) {
				const label = child.getName();
				if (!label) continue;
				if (/[\t\n\r\0]/.test(label)) throw new Error('Invalid member name');
				records.push(['M', child.propertyType, label].join('\t'));
			}
		}
	}
	return records.join('\n') + '\n';
}

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		'trust-autocodegen': { type: 'boolean' },
		'code-only': { type: 'boolean' },
		lua: { type: 'string', default: 'lua' },
	},
});
if (positionals.length !== 1 || !values['trust-autocodegen'] || !positionals[0].endsWith('.fairy'))
	throw new Error(
		'Usage: node scripts/publish-unity.mjs project.fairy --trust-autocodegen [--lua lua5.3] [--code-only]',
	);
const fairy = realpathSync(positionals[0]);
const base = path.dirname(fairy);
const plugin = path.join(base, 'plugins', 'AutoCodeGen', 'main.lua');
if (!statSync(plugin).isFile() || realpathSync(plugin) !== plugin)
	throw new Error('Expected a local AutoCodeGen/main.lua');
if (existsSync(path.join(base, 'autoGenCache', 'pendingImports.json')))
	throw new Error('Resolve pendingImports.json in the editor before generating bindings.');
const lua = values.lua;
const check = spawnSync(lua, ['-e', 'assert(string.pack, "Lua 5.3+ required")'], { stdio: 'inherit' });
if (check.error || check.status !== 0) throw check.error ?? new Error('Lua 5.3+ required');
const doc = await new NodeIO().readProject(fairy);
if (doc.getRoot().getProjectType() !== ProjectType.Unity) throw new Error('Expected a Unity project.');
const input = manifest(doc.getRoot().listPackages());
if (!values['code-only']) {
	const options = resolvePublishOptions(doc, {});
	await publishNode({
		document: doc,
		assetsPath: path.join(base, 'assets'),
		plugins: [],
		compressed: options.compressed,
		fileExtension: options.fileExtension,
		includeHighResolution: options.includeHighResolution,
		atlas: options.atlas,
	});
}
const host = fileURLToPath(new URL('./unity-autocodegen.lua', import.meta.url));
const run = spawnSync(lua, [host, base], { input, stdio: ['pipe', 'inherit', 'inherit'], cwd: base });
if (run.error || run.status !== 0)
	throw run.error ?? new Error('AutoCodeGen failed. Check partial output before retrying.');
