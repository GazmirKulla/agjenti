// Module boundaries checked by `yarn deps:check` (part of `yarn build`).
// Known violations at adoption live in .dependency-cruiser-known-violations.json
// and are reported as warnings; any new one fails the build. Regenerate the
// baseline only after removing violations: `yarn deps:baseline`.

// Tests, and the helpers only tests use (named as such next to the code they serve).
const tests = "\\.(test|spec)\\.tsx?$|^src/test/|\\.(fixture|testing)\\.ts$|-test-support\\.ts$";
// Where Next.js starts: every page, route, layout and the other file conventions, and the middleware.
const conventions = "(page|layout|route|loading|error|not-found|global-error|template|default|sitemap|robots|manifest|icon|opengraph-image)\\.tsx?$";
const entries = `^src/app/${conventions}|^src/app/.*/${conventions}|^src/middleware\\.ts$`;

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
			name: "base-not-to-domain",
			comment: "Base modules (database clients, AI client, access, tracking, execution context, crypto, http, the capability registry) sit under every domain; a runtime import from them into a domain ties every module together. Move the shared piece down, or let the domain pass it in.",
			severity: "error",
			from: { path: "^src/lib/(supabase|ai|tenant|tracking|runtime|crypto|http|registry)/", pathNot: tests },
			to: {
				path: "^src/lib/",
				pathNot: "^src/lib/(supabase|ai|tenant|tracking|runtime|crypto|http|registry)/",
				dependencyTypesNot: ["type-only"],
			},
		},
		{
			name: "model-through-port",
			comment: "Models are called through src/lib/ai/model.ts (structured, text), which sets the schema, the timeout without retries, the status check, validation and metering the same way everywhere. Only src/lib/ai talks to the OpenAI SDK. Types from the SDK stay allowed.",
			severity: "error",
			from: { path: "^src/", pathNot: `^src/lib/ai/|${tests}` },
			to: {
				path: "^src/lib/ai/openai\\.ts$|node_modules/openai/",
				dependencyTypesNot: ["type-only"],
			},
		},
		{
			name: "service-client-in-lib",
			comment: "The service client bypasses row-level security, so every query it makes must filter by business itself. It is used only in src/lib, next to the access check and the data it reads; pages, routes and components call those lib functions.",
			severity: "error",
			from: { path: "^src/(app|components)/", pathNot: tests },
			to: { path: "^src/lib/supabase/service\\.ts$" },
		},
		{
			name: "reachable-from-app",
			comment: "Production code is something the app runs: a page, route, layout or the middleware must reach it. A file nothing reaches, or only tests reach, is dead code; delete it, or move a test helper next to the tests. The coverage registry of server actions is read by its test by design.",
			severity: "error",
			from: { path: entries },
			to: {
				path: "^src/.+\\.tsx?$",
				pathNot: `${tests}|${entries}|\\.d\\.ts$|^src/lib/actions/operations/manual-surfaces\\.ts$`,
				reachable: false,
			},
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
		// The OpenAI SDK stays in the graph (not followed) so model-through-port can see who imports it.
		exclude: { path: "node_modules/(?!openai/)" },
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
