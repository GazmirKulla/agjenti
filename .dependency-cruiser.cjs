// Module boundaries checked by `yarn deps:check` (part of `yarn build`).
// Known violations at adoption live in .dependency-cruiser-known-violations.json
// and are reported as warnings; any new one fails the build. Regenerate the
// baseline only after removing violations: `yarn deps:baseline`.

const tests = "\\.(test|spec)\\.tsx?$|^src/test/";

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
	forbidden: [
		{
			name: "no-circular-runtime",
			comment: "Runtime import cycles make module initialisation order fragile. Cycles that pass only through type imports are harmless and allowed.",
			severity: "error",
			from: {},
			to: {
				circular: true,
				dependencyTypesNot: ["type-only"],
				viaOnly: { dependencyTypesNot: ["type-only"] },
			},
		},
		{
			name: "lib-not-to-ui",
			comment: "src/lib holds business logic and storage; it must not depend on routes or components. Move shared types into src/lib.",
			severity: "error",
			from: { path: "^src/lib/", pathNot: tests },
			to: { path: "^src/(app|components)/" },
		},
		{
			name: "prod-not-to-tests",
			comment: "Production code must not import tests or test helpers.",
			severity: "error",
			from: { path: "^src/", pathNot: tests },
			to: { path: tests },
		},
		{
			name: "not-to-unresolvable",
			comment: "Every import must resolve to a file or an installed package.",
			severity: "error",
			from: {},
			to: { couldNotResolve: true },
		},
		{
			name: "not-to-dev-dep",
			comment: "Production code must not import devDependencies; they are missing at runtime.",
			severity: "error",
			from: { path: "^src/", pathNot: tests },
			to: {
				dependencyTypes: ["npm-dev"],
				dependencyTypesNot: ["type-only"],
				pathNot: "node_modules/@types/",
			},
		},
	],
	options: {
		doNotFollow: { path: "node_modules" },
		exclude: { path: "node_modules" },
		tsPreCompilationDeps: true,
		tsConfig: { fileName: "tsconfig.json" },
		enhancedResolveOptions: {
			exportsFields: ["exports"],
			conditionNames: ["import", "require", "node", "default", "types"],
			extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".d.ts"],
		},
		reporterOptions: {
			text: { highlightFocused: true },
		},
	},
};
