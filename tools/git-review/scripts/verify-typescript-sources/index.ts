// Check filenames before ESLint loads its config. Even an empty JS file should fail.
const browserAssets = new Set([
    "src/pages/public/index.js",
    "src/pages/public/htmx.min.js",
]);

const patterns = [
    "*.{js,jsx,mjs,cjs}",
    "{src,scripts,tests,eslint}/**/*.{js,jsx,mjs,cjs}",
];
const unexpected: string[] = [];
for (const pattern of patterns) {
    const files = new Bun.Glob(pattern);
    for (const filename of files.scanSync({ dot: true })) {
        const path = filename.replaceAll("\\", "/");
        if (!browserAssets.has(path)) unexpected.push(path);
    }
}

if (unexpected.length) {
    for (const path of unexpected.sort()) {
        console.error(
            `${path}: Use TypeScript for project-authored scripts and configuration (.ts or .tsx).`,
        );
    }
    process.exit(1);
}
