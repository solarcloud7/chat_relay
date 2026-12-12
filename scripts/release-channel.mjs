// Prints the npm tag a version is published under: `latest` for a stable version, and `alpha`,
// `beta` or `rc` for a pre-release of that kind. Any other version is refused, so that a version
// that was mistyped is not published.
//
//   node scripts/release-channel.mjs 2.1.0-beta.1

const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(alpha|beta|rc)\.(?:0|[1-9]\d*))?$/;

const version = process.argv[2] ?? "";
const match = VERSION.exec(version);

if (match) {
	process.stdout.write(`${match[1] ?? "latest"}\n`);
} else {
	process.stderr.write(
		`"${version}" cannot be released: use a stable version, or one that ends in alpha.N, beta.N or rc.N\n`,
	);
	process.exitCode = 1;
}
