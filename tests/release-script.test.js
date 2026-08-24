import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('发布脚本存在且语法可用', async () => {
  const script = await readFile(resolve(projectRoot, 'scripts/release.sh'), 'utf8');
  const helper = await readFile(
    resolve(projectRoot, 'scripts/github_release.py'),
    'utf8'
  );

  assert.match(script, /127\.0\.0\.1:7897/);
  assert.match(script, /http\.version=HTTP\/1\.1/);
  assert.match(script, /HEAD:main/);
  assert.doesNotMatch(script, /push --force|push -f\b/);
  assert.match(helper, /'Authorization': f'Basic /);
  assert.match(helper, /Never print username/);
  assert.match(helper, /'force': False/);

  const bash = spawnSync('bash', ['-n', 'scripts/release.sh'], {
    cwd: projectRoot,
    encoding: 'utf8'
  });
  assert.equal(bash.status, 0, bash.stderr);

  const py = spawnSync(
    'python3',
    ['-m', 'py_compile', 'scripts/github_release.py'],
    { cwd: projectRoot, encoding: 'utf8' }
  );
  assert.equal(py.status, 0, py.stderr);
});
