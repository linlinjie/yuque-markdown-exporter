#!/usr/bin/env python3
"""Create or update a GitHub Release without printing credentials.

Lessons that this helper encodes:

- ``gh`` is often missing. Use GitHub REST instead.
- ``HTTPBasicAuthHandler`` returns 401 against api.github.com.
  Send ``Authorization: Basic`` from ``git credential fill``.
- Never print username, password, or the Authorization header.
- ``github.com`` git HTTPS is flaky (SSL_ERROR_SYSCALL / HTTP2).
  ``api.github.com`` usually still works, especially behind a local proxy.
- Fast-forward ``main`` with ``force=false``. Never force-push main/master.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request


def load_credentials():
    env = os.environ.copy()
    env['GIT_TERMINAL_PROMPT'] = '0'
    filled = subprocess.run(
        ['git', 'credential', 'fill'],
        input='protocol=https\nhost=github.com\n\n',
        capture_output=True,
        text=True,
        env=env,
        check=True,
    )
    creds = dict(
        line.split('=', 1)
        for line in filled.stdout.splitlines()
        if '=' in line
    )
    user = creds.get('username', '')
    password = creds.get('password', '')
    if not user or not password:
        raise SystemExit('NO_CREDENTIAL: git credential fill returned empty username/password')
    print(f'auth_ready user_len={len(user)} pass_len={len(password)}', file=sys.stderr)
    return base64.b64encode(f'{user}:{password}'.encode()).decode()


class GitHubHttpError(RuntimeError):
    def __init__(self, status, method, url, detail):
        path = url.split('github.com', 1)[-1]
        super().__init__(f'HTTP {status} {method} {path} {detail}')
        self.status = status


def api(auth, method, url, data=None, content_type='application/json'):
    headers = {
        'Accept': 'application/vnd.github+json',
        'Authorization': f'Basic {auth}',
        'User-Agent': 'yuque-markdown-exporter-release',
        'X-GitHub-Api-Version': '2022-11-28',
    }
    body = None
    if data is not None:
        if isinstance(data, (bytes, bytearray)):
            body = data
            headers['Content-Type'] = content_type
        else:
            body = json.dumps(data).encode()
            headers['Content-Type'] = content_type
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read()
            parsed = json.loads(raw.decode()) if raw else {}
            return resp.status, parsed
    except urllib.error.HTTPError as error:
        detail = error.read().decode('utf-8', 'replace')[:500]
        raise GitHubHttpError(error.code, method, url, detail) from error


def get_json(auth, url):
    status, payload = api(auth, 'GET', url)
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', default='linlinjie/yuque-markdown-exporter')
    parser.add_argument('--sha', required=True)
    parser.add_argument('--tag', required=True)
    parser.add_argument('--zip', required=True, dest='zip_path')
    parser.add_argument('--notes', required=True)
    parser.add_argument('--base-branch', default='main')
    args = parser.parse_args()

    if args.base_branch in {'master', 'origin/master'}:
        raise SystemExit('REFUSED: do not publish to master')

    zip_path = args.zip_path
    if not os.path.isfile(zip_path):
        raise SystemExit(f'ZIP_MISSING {zip_path}')
    zip_name = os.path.basename(zip_path)
    auth = load_credentials()
    repo = args.repo
    sha = args.sha
    tag = args.tag
    base = args.base_branch

    commit = get_json(auth, f'https://api.github.com/repos/{repo}/commits/{sha}')
    print(f'commit_ok {commit["sha"][:12]}')

    ref = get_json(auth, f'https://api.github.com/repos/{repo}/git/ref/heads/{base}')
    main_sha = ref['object']['sha']
    print(f'{base}_now {main_sha[:12]}')
    if main_sha != sha:
        ancestor = get_json(
            auth,
            f'https://api.github.com/repos/{repo}/compare/{main_sha}...{sha}',
        )
        if ancestor.get('status') not in {'ahead', 'identical'}:
            raise SystemExit(
                f'NOT_FF {base}={main_sha[:12]} head={sha[:12]} status={ancestor.get("status")}'
            )
        _, updated = api(
            auth,
            'PATCH',
            f'https://api.github.com/repos/{repo}/git/refs/heads/{base}',
            {'sha': sha, 'force': False},
        )
        print(f'{base}_ff {updated["object"]["sha"][:12]}')
    else:
        print(f'{base}_already_at_head')

    try:
        _, tag_obj = api(
            auth,
            'POST',
            f'https://api.github.com/repos/{repo}/git/tags',
            {
                'tag': tag,
                'message': tag,
                'object': sha,
                'type': 'commit',
            },
        )
        print(f'tag_object {tag_obj["sha"][:12]}')
        _, tag_ref = api(
            auth,
            'POST',
            f'https://api.github.com/repos/{repo}/git/refs',
            {'ref': f'refs/tags/{tag}', 'sha': tag_obj['sha']},
        )
        print(f'tag_ref {tag_ref["ref"]}')
    except GitHubHttpError as error:
        if error.status not in {409, 422}:
            raise
        print(f'tag_exists {tag}')

    try:
        _, release = api(
            auth,
            'POST',
            f'https://api.github.com/repos/{repo}/releases',
            {
                'tag_name': tag,
                'target_commitish': sha,
                'name': tag,
                'body': args.notes,
                'draft': False,
                'prerelease': False,
            },
        )
        print(f'release {release["html_url"]}')
    except GitHubHttpError as error:
        if error.status != 422:
            raise
        release = get_json(
            auth,
            f'https://api.github.com/repos/{repo}/releases/tags/{tag}',
        )
        print(f'release_exists {release["html_url"]}')

    asset_names = {item.get('name') for item in release.get('assets', [])}
    if zip_name in asset_names:
        print(f'asset_exists {zip_name}')
        print('DONE')
        return

    upload_url = release['upload_url'].split('{', 1)[0]
    with open(zip_path, 'rb') as handle:
        zip_bytes = handle.read()
    upload = f'{upload_url}?{urllib.parse.urlencode({"name": zip_name})}'
    _, asset = api(auth, 'POST', upload, zip_bytes, content_type='application/zip')
    print(f'asset {asset.get("browser_download_url", "")}')
    print('DONE')


if __name__ == '__main__':
    main()
