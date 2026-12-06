import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const read = path => readFileSync(fileURLToPath(new URL(path, root)), 'utf8')

test('Nginx example keeps the HTTP/2 syntax compatible with Debian 12 Nginx 1.22', () => {
  const nginx = read('deploy/nginx.conf.example')
  assert.match(nginx, /^    listen 443 ssl http2;$/m)
  assert.match(nginx, /^    listen \[::\]:443 ssl http2;$/m)
  assert.doesNotMatch(nginx, /^\s*http2 on;/m)
  assert.ok(nginx.includes('|health|t)'))
  assert.ok(nginx.includes('proxy_pass http://127.0.0.1:3001;'))
  assert.ok(nginx.includes('proxy_buffering off;'))
})

test('systemd unit resolves node through an explicit PATH', () => {
  const service = read('deploy/kanshan.service')
  assert.match(service, /^Environment=PATH=\/usr\/local\/bin:\/usr\/bin:\/bin$/m)
  assert.match(service, /^ExecStart=\/usr\/bin\/env node src\/index\.js$/m)
  assert.doesNotMatch(service, /^ExecStart=\/usr\/bin\/node/m)
  assert.match(service, /^Environment=NODE_ENV=production$/m)
  assert.match(service, /^Restart=on-failure$/m)
  assert.match(service, /^WantedBy=multi-user\.target$/m)
})

test('release preflight is read-only and runs before the rollback trap', () => {
  const release = read('deploy/release.sh')
  const preflight = release.indexOf('发布前置校验')
  const trap = release.indexOf('trap rollback ERR')
  assert.ok(preflight > -1, 'missing release preflight')
  assert.ok(trap > -1, 'missing rollback trap')
  assert.ok(preflight < trap, 'preflight must run before the rollback trap')
  assert.match(release, /systemctl show -p Environment/)
  assert.match(release, /systemctl cat/)
  assert.match(release, /systemctl cat[\s\S]{0,240}\|\| true/)
  assert.match(release, /command -v node/)
  assert.match(release, /readlink -f/)
  assert.match(release, /发布 shell 与单元解析到不同 node/)
  assert.match(release, /seq 1 12/)
  assert.match(release, /sleep 5/)
  assert.match(release, /"ok":true/)
  assert.match(release, /\[ "\$ok" = "1" \] \|\| .*exit 1/)
})

test('MTU troubleshooting is explicit, reversible, and not wired into deployment', () => {
  const mtu = read('deploy/mtu-nat-troubleshooting.sh')
  assert.match(mtu, /^STATE_FILE=\/run\/kanshan-mtu\.state$/m)
  assert.match(mtu, /^TARGET_MTU=1400$/m)
  assert.match(mtu, /umask 077/)
  assert.match(mtu, /chmod 600/)
  assert.match(mtu, /^  apply\)$/m)
  assert.match(mtu, /^  status\)$/m)
  assert.match(mtu, /^  restore\)$/m)
  assert.match(mtu, /rm -f "\$STATE_FILE"/)
  assert.match(mtu, /^usage\(\) \{/m)
  const usage = mtu.indexOf('usage() {')
  const usageEnd = mtu.indexOf('fail() {')
  const usageBody = mtu.slice(usage, usageEnd)
  assert.ok(usage > -1 && usageEnd > usage, 'usage must be defined before helpers')
  assert.ok(!usageBody.includes('ip link set dev') && !usageBody.includes('sysctl -w'), 'usage must be read-only')
  assert.match(mtu, /if \[ "\$#" -lt 1 \]; then\n  usage\n  exit 0\nfi/)
  assert.match(mtu, /\*\)\n    usage\n    exit 1/)
  assert.doesNotMatch(mtu, /\beth0\b/)
  assert.doesNotMatch(mtu, /^[^#]*\bsystemctl\b/m)

  for (const asset of ['deploy/nginx.conf.example', 'deploy/kanshan.service', 'deploy/release.sh', 'server/src/index.js']) {
    assert.ok(!read(asset).includes('mtu-nat-troubleshooting'), `${asset} must not invoke the MTU script`)
  }
})

test('deployment docs cover node PATH, health window, MTU preconditions and recovery', () => {
  const docs = read('docs/deployment.md')
  assert.match(docs, /mtu-nat-troubleshooting\.sh/)
  assert.match(docs, /systemctl show -p Environment/)
  assert.match(docs, /12 次 × 5 秒/)
  assert.match(docs, /listen 443 ssl http2;/)
  assert.match(docs, /API 与聊天流式响应/)
  assert.match(docs, /\/run\/kanshan-mtu\.state/)
  assert.match(docs, /MTU 1400/)
  assert.match(docs, /记录模板/)
  assert.match(docs, /未做真实故障验证/)
  assert.match(docs, /不得按本手册或脚本将其“恢复”为 1500/)
})
