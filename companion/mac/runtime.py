"""Copy only the installed production closure and keep all links bundle-relative."""
import json
import os
import re
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
target = Path(sys.argv[1]).resolve()
target.mkdir(parents=True, exist_ok=False)
paths = {}
omitted = {".git", ".build", ".swiftpm", ".env", ".env.local", "node_modules", ".cache", ".DS_Store", "npm-debug.log",
           ".npmrc", ".pnpm", ".turbo", "__pycache__", ".gitignore", ".gitattributes"}


def locate(base, name):
    for parent in (base, *base.parents):
        if not parent.is_relative_to(root):
            break
        if parent.name == "node_modules":
            continue
        candidate = parent / "node_modules" / name
        if (candidate / "package.json").is_file():
            return candidate.resolve()
    return None


def stage(src):
    if src in paths:
        return paths[src]
    if not src.is_relative_to(root):
        raise RuntimeError("Dependency outside the build root")
    meta = json.loads((src / "package.json").read_text())
    dst = target / ("apps/cli" if not paths else "modules/" + str(len(paths)))
    paths[src] = dst
    workspace = "node_modules" not in src.parts

    def ignore(folder, names):
        exclude = {n for n in names if n in omitted or n.endswith((".map", ".tsbuildinfo", ".pyc", ".d.ts", ".d.mts"))}
        if workspace and Path(folder) == src / "native":
            exclude.add("tests")
        if workspace and Path(folder) == src:
            exclude.update(n for n in names if n in {
                "src", "tests", "scripts", "tsdown.config.ts", "tsconfig.client.json", "tsconfig.host.json", "tsconfig.json",
            })
        return exclude

    shutil.copytree(src, dst, ignore=ignore, symlinks=True)
    deps = dict(meta.get("dependencies", {}))
    optional = dict(meta.get("optionalDependencies", {}))
    for key in sorted(set(deps) | set(optional) | set(meta.get("peerDependencies", {}))):
        source = locate(src, key)
        if source is None:
            if key in deps and key not in optional:
                raise RuntimeError("Missing production dependency " + key)
            continue
        resolved = stage(source)
        link = dst / "node_modules" / key
        link.parent.mkdir(exist_ok=True, parents=True)
        link.symlink_to(os.path.relpath(resolved, link.parent), target_is_directory=True)
    return dst


stage(root / "apps/cli")
# The recovery overlay lives outside the CLI dependency tree. Preserve its
# workspace-relative session-store import and its own Zod version in the bundle.
for package, link in (
    (root / "packages/core/session-store", target / "packages/core/session-store"),
    ((root / "node_modules/zod").resolve(), target / "companion/node_modules/zod"),
):
    bundled = stage(package)
    link.parent.mkdir(exist_ok=True, parents=True)
    link.symlink_to(os.path.relpath(bundled, link.parent), target_is_directory=True)

# Native loaders resolve optional binaries from the enclosing dependency tree.
for src, dst in paths.items():
    name = json.loads((src / "package.json").read_text())["name"]
    link = target / "node_modules" / name
    link.parent.mkdir(exist_ok=True, parents=True)
    if not link.exists() and dst != target / "apps/cli":
        link.symlink_to(os.path.relpath(dst, link.parent), target_is_directory=True)

    if name == "@deepseek-ai/dsh-experimental-inspector":
        for path in (dst / "lib/devtools").rglob("*.js"):
            data = path.read_bytes()
            # DevTools bundles an optional external CrUX lookup. Keep its browser
            # credential out of our distribution, including builds from upstream.
            clean = re.sub(rb"records:queryRecord[?]key=AIza[\w-]+", b"records:queryRecord", data)
            if re.search(rb"AIza[\w-]{30,}", clean):
                raise RuntimeError("Unexpected embedded DevTools API key")
            clean = clean.replace(os.fsencode(root), b"/dsh")
            if clean != data:
                path.write_bytes(clean)
    if name == "@deepseek-ai/dsh-cua-animations":
        import hashlib
        exe = dst / "native/bin/darwin-arm64/dsh-cua-animator"
        shutil.copy2(sys.argv[2], exe)
        exe.with_suffix(".json").write_text(json.dumps({
            "platform": "darwin-arm64", "sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
        }) + "\n")

for item in target.rglob("*"):
    if item.is_symlink() and (os.path.isabs(os.readlink(item)) or not item.resolve().is_relative_to(target) or not item.exists()):
        raise RuntimeError("Unexpected link in build: " + str(item.relative_to(target)))
print(len(paths), "packages staged")
