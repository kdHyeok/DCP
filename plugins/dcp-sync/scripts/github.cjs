'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function blobId(text) {
  if (text == null) return null;
  return createHash('sha1').update('blob ' + Buffer.byteLength(text) + '\0').update(text).digest('hex');
}

// Use the logged-in user's own private repository. Never read credentials into Node.
function github(root, name = 'my-environment', request) {
  const portable = path.join(root, 'bin', 'gh.exe');
  const gh = fs.existsSync(portable) ? portable : 'gh';
  function api(endpoint, method = 'GET', data) {
    const args = ['api', '--hostname', 'github.com', '--method', method, endpoint];
    if (data) args.push('--input', '-');
    try {
      const result = execFileSync(gh, args, {
        input: JSON.stringify(data), encoding: 'utf8', windowsHide: true,
        maxBuffer: 8 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
      });
      return JSON.parse(result);
    } catch (e) {
      const status = String(e.stderr).match(/HTTP \d{3}/)?.[0] || e.code || '';
      throw new Error('gh api ' + method + ' ' + endpoint + ' 실패 ' + status +
        ' — gh auth status, 레포 접근 권한, 네트워크를 확인하고 diff를 다시 실행하세요.');
    }
  }
  const call = request || api;
  if (!/^[A-Za-z0-9][\w.-]{0,99}$/.test(name) || name.endsWith('.')) throw new Error('저장소 이름 오류');
  const user = call('user');
  if (!/^[a-zA-Z0-9-]+$/.test(user.login) || !Number.isSafeInteger(user.id)) throw new Error('GitHub 계정 확인 실패');
  const repo = user.login + '/' + name;
  const base = 'repos/' + repo;
  const meta = call(base);
  function verify(info) {
    if (info.private !== true || info.visibility !== 'private' || info.owner?.id !== user.id ||
        info.full_name !== repo || !Number.isSafeInteger(info.id) || info.id !== meta.id ||
        info.default_branch !== meta.default_branch) {
      throw new Error('로그인한 본인의 비공개 저장소와 기본 브랜치만 사용할 수 있습니다.');
    }
  }
  verify(meta);
  const branch = meta.default_branch.split('/').map(encodeURIComponent).join('/');
  const ref = call(base + '/git/ref/heads/' + branch).object.sha;
  const tree = call(base + '/git/commits/' + ref).tree.sha;
  const listing = call(base + '/git/trees/' + tree + '?recursive=1');
  if (listing.truncated) throw new Error('저장소 목록이 잘렸습니다.');
  const files = new Map(listing.tree.map(entry => [entry.path, entry]));
  return {
    repo, ref, id: String(meta.id), files,
    read(file) {
      const entry = files.get(file);
      if (!entry || entry.type !== 'blob' || entry.mode !== '100644' || entry.size > 262144)
        throw new Error('지원하지 않는 파일 형식 또는 크기: ' + file);
      const blob = call(base + '/git/blobs/' + entry.sha);
      const text = Buffer.from(blob.content, 'base64').toString('utf8');
      if (blob.encoding !== 'base64' || blobId(text) !== entry.sha) throw new Error('파일 검증 실패: ' + file);
      return text;
    },
    push(changes) {
      if (!changes.length) return ref;
      verify(call(base));
      const entries = changes.map(({ file, text }) => ({ path: file, mode: '100644', type: 'blob', content: text }));
      const next = call(base + '/git/trees', 'POST', { base_tree: tree, tree: entries });
      const commit = call(base + '/git/commits', 'POST', {
        tree: next.sha, parents: [ref], message: 'DCP Sync: ' + entries.map(e => e.path).join(', '),
      });
      // Another device advancing this branch makes the update fail without a force push.
      const updated = call(base + '/git/refs/heads/' + branch, 'PATCH', { sha: commit.sha, force: false });
      if (updated.object.sha !== commit.sha) throw new Error('원격 커밋 확인 실패');
      return commit.sha;
    },
  };
}

module.exports = { github, blobId };
