# 服务器部署手册（自托管）

> 目标形态：Fastify 仅监听回环（`127.0.0.1:3001`），Nginx 直服 `web/dist` 并同站反代 `/api`，systemd 托管进程，SQLite 落盘持久化目录。
> 部署资产：[`deploy/kanshan.service`](../deploy/kanshan.service)、[`deploy/nginx.conf.example`](../deploy/nginx.conf.example)、[`deploy/release.sh`](../deploy/release.sh)；按需排障：[`deploy/mtu-nat-troubleshooting.sh`](../deploy/mtu-nat-troubleshooting.sh)。

## 1. 配置（环境变量清单）

在服务器上创建环境文件 `/etc/kanshan/kanshan.env`（`chmod 0600`，属主为运行用户），按下表逐项配置：

SQLite 主库与 WAL/SHM 文件同样含用户私人数据。数据库目录必须为 `0700`，数据库文件属主为运行用户且权限为 `0600`；不要放在 Web 根目录，也不要向其他系统账户开放读取。

| 变量 | 必填性 | 规则 |
| --- | --- | --- |
| `NODE_ENV` | **生产必填** | 取值 `production` / `development` / `test`。部署环境必须为 `production`，否则 CORS 收敛、DB 路径校验、HTTPS 强制、Secure Cookie、禁演示数据等生产规则全部不生效；systemd 单元已通过 `Environment=NODE_ENV=production` 设置，环境文件不要覆盖为 `development` |
| `HOST` | 可选 | 缺省 `127.0.0.1`（仅回环）；本部署形态保持缺省即可 |
| `PORT` | 可选 | 缺省 `3001`；1–65535 整数 |
| `CORS_ORIGINS` | **生产必填** | 逗号分隔的部署域名（如 `https://example.com`），不得含 localhost/127.0.0.1 |
| `TRUST_PROXY` | 可选 | 受信反向代理地址，缺省 `127.0.0.1,::1`（同机 Nginx）。**禁止 `true` / `*` / `0.0.0.0/0` / `::/0`**：信任任意来源会让 X-Forwarded-For 可被伪造，绕过限流与审计 |
| `DB_PATH` | **生产必填** | SQLite 数据文件绝对路径，必须位于持久化目录（如 `/var/lib/kanshan/kanshan.sqlite`），不得用临时目录 |
| `ZHIHU_ACCESS_SECRET` | 可选 | 知乎开放平台凭证；缺失时检索类接口返回显式 503 |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | 三元组 | 要么三项同时配置，要么全部留空；生产端点必须 HTTPS |
| `CHAT_PROVIDER_POLICY` | 可选 | `llm_only`（默认）为模型优先、失败不候补；`zhihu_first` 为知乎直答失败后候补模型；`llm_first` 为模型失败后候补知乎直答。仅主用与候补均已配置时才发起第二次请求，取消或超时后不继续候补 |
| `LLM_SYSTEM_PROMPT` / `LLM_TEMPERATURE` / `LLM_MAX_TOKENS` / `LLM_TIMEOUT_MS` | 可选 | 自配模型追问的表达风格、温度（0–2，默认0.5）、输出上限（128–8000，默认1200）与超时（5000–55000ms，默认45000）。风格提示词不能放宽来源、安全和结构化输出校验 |
| `ZHIHU_OAUTH_APP_ID` / `ZHIHU_OAUTH_APP_KEY` / `ZHIHU_OAUTH_REDIRECT_URI` | 三元组 | 全有或全无；生产回调地址必须 HTTPS 且与平台登记一致 |
| `DAILY_TOPICS_ENABLED` / `ZHIHU_STORAGE_AUTHORIZED` | 可选 | `ZHIHU_STORAGE_AUTHORIZED=1` 表示允许知乎派生内容跨用户缓存与定时入库；定时选题仍需 `DAILY_TOPICS_ENABLED=1` 并配置知乎凭证 |
| `DAILY_TOPICS_AUTO_PUBLISH` | 可选 | 默认关闭。启用后仅定时任务生成且通过独立审核与来源检查的稿件可自动发布，见 [定时选题与审核配置](authentication-and-jobs.md#每日热榜自动生成) |
| `ADMIN_INIT_USER` / `ADMIN_INIT_PASS` | 首次后台登录 | 仅管理员表为空时初始化首个账号，密码下限 **12 位**；创建后可清空启动凭证。 |
| `KANSHAN_SECRET_KEY` | 后台保存密钥必需 | 64 位十六进制的独立加密主密钥，部署时生成并妥善备份。不要放进前端或填到网页；重启后须使用同一个值。 |

密钥安全边界：后台保存的知乎 Access Secret、OAuth App Key、生成/审核模型 API Key 使用 AES-256-GCM 加密，随机 IV 且密文与槽位绑定；只有 admin 角色可修改，浏览器只取得配置状态而不回显密钥。配置与后台认证响应使用 `Cache-Control: no-store`；生产模型端点必须 HTTPS，所有携带密钥的上游请求禁止自动重定向。`KANSHAN_SECRET_KEY` 与数据库/备份必须分别保护，root 或能同时读取两者的人仍可解密，不能把备份公开下载或上传到不受控存储。普通追加提示词属于运营配置而非密钥，不应在其中写密码或 API Key。

首个管理员创建完成后，应从环境文件删除 `ADMIN_INIT_USER` / `ADMIN_INIT_PASS`，日常密码修改在「后台账号」完成。浏览器推送已下线，不应再保留 `VAPID_*` 配置。

首次部署完成后，可从 `/admin` 的「系统配置」维护知乎、生成模型、审核模型和 OAuth 的凭证，配置「自动运营」并启停任务。后台保存的值优先于环境变量，日常修改不需重启。

配置页按「内容来源、AI 生成与追问、独立内容审核、账号登录」分组，支持「保存本组」和「保存全部配置」。只提交已填写或实际修改的控件，空白凭证保持原值；高级模型参数默认收起，留空提示词可恢复默认风格。知乎 OAuth、生成模型、审核模型均须保持对应三元组完整。批量写入在同一 SQLite 事务中执行，任一项不合法、密钥主密钥缺失或写入失败都会整批回滚。保存状态不代表现实上游已连通，仍须运行上游联调自检；追问联调结果会标明实际服务和是否使用候补。需要撤销某项后台覆盖时，使用该行的「清除后台设置」，之后回落到同名环境变量。

前端只需构建期公开开关（如 `VITE_USE_API`）；**任何密钥都不得放进 `VITE_` 变量**，selftest 会扫描拦截。

## 2. 启动（systemd 托管）

```bash
# 1. 创建低权限运行用户与目录
sudo useradd --system --home /var/lib/kanshan kanshan
sudo mkdir -p /opt/kanshan /var/lib/kanshan /var/log/kanshan /etc/kanshan
sudo chown -R kanshan:kanshan /var/lib/kanshan /var/log/kanshan

# 2. 部署代码并按手册第 1 节准备 /etc/kanshan/kanshan.env（0600）
sudo -u kanshan git clone <repo> /opt/kanshan

# 3. 安装单元并启用（崩溃 5s 内拉起、开机自启、崩溃风暴抑制）
sudo cp /opt/kanshan/deploy/kanshan.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kanshan

# 4. Nginx 同站入口（按示例替换域名与证书路径后 nginx -t && systemctl reload nginx）
sudo cp /opt/kanshan/deploy/nginx.conf.example /etc/nginx/sites-available/kanshan
```

示例使用 `listen 443 ssl http2;` 与 `listen [::]:443 ssl http2;`，兼容 Debian 12 自带的 Nginx 1.22；不要改成需要 Nginx 1.25.1+ 的独立 `http2 on;`。部署时只替换域名、证书路径和实际站点路径，`/t` 反代及 SSE 参数保持不变。

进程层要求已由单元满足：崩溃 60 秒内自动拉起（`Restart=on-failure` + `RestartSec=5`）、开机自启（`WantedBy=multi-user.target`）、日志落盘且授权头/Cookie 已脱敏、定时任务随进程启动自动补跑。

单元通过 `/usr/bin/env node src/index.js` 启动，并显式声明 `Environment=PATH=/usr/local/bin:/usr/bin:/bin`。若 node 安装在其他目录，修改单元 `PATH` 后必须重新加载并重启：

```bash
sudo systemctl daemon-reload
sudo systemctl restart kanshan
systemctl show -p Environment kanshan   # 核对最终生效值（含 drop-in）
```

发布脚本会按单元实际 PATH 解析 node，并校验其可执行及与发布 shell 一致；两处解析不一致会中止发布，不会重启服务。

## 3. 健康验证

```bash
# 分项配置状态（全部为布尔/状态字段，不含密钥）
curl -s http://127.0.0.1:3001/health
# 解读：modelConfigured / zhihuConfigured / oauthConfigured /
#       dailyTopics{enabled,storageAuthorized,at} / jobs；任一为 false 表示对应能力未配置

# 部署自检（配置完整性、白名单收敛、VITE_/产物密钥扫描）
cd /opt/kanshan/server && npm run selftest

# 真实上游联调：知乎热榜 1 次 + 知乎搜索 1 次 + 模型连通 1 次（不产生光谱）
npm run selftest -- --with-upstream

# 端到端联调：在上面基础上真实生成 1 次观点光谱 + 1 次带引用的追问（未配置模型时走知乎直答）
npm run selftest -- --with-generation
```

自检读取配置的顺序与线上一致：后台保存的加密配置优先，其次环境变量（只读打开 `DB_PATH` 指向的数据库，打不开时退回环境变量并输出 `NOTE RUNTIME_CONFIG`）。上游联调的检查项：

| 代码 | 含义 | 未通过时先看 |
| --- | --- | --- |
| `ZHIHU_UPSTREAM` | 热榜接口连通与鉴权 | 密钥是否有效、是否被吊销 |
| `ZHIHU_SEARCH` | 搜索接口是否返回结果 | 是否开通搜索权限、当日额度 |
| `ZHIHU_SOURCE_FIELDS` | 搜索结果里摘要 / 作者 / 链接 / 赞数的命中数 | 输出会列出首条结果的真实字段名，按它补充 `server/src/zhihu.js` 的 `SEARCH_FIELD_KEYS` |
| `ZHIHU_SOURCE_USABLE` | 多少条结果可作为观点来源 | 为 0 时「问看山」会提示找不到相关回答 |
| `MODEL_UPSTREAM` | 自配模型连通 | `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` |
| `SPECTRUM_END_TO_END` | 检索 → 归纳 → 校验后的观点光谱 | 模型是否按 JSON 约定返回、权重是否为 100 |
| `CHAT_CITATION` | 追问的回答只引用已有来源 | 同上；连续失败建议更换模型 |

同样的检查也可以在 `/admin` 的「系统配置 → 上游联调自检」里点击执行（基础联调需登录后台，完整联调需 editor 及以上），适合在后台保存密钥后立即验证，不必登录服务器。全部为 SKIP 时没有任何一项被真正验证，不代表配置正确。

退出码语义：存在 FAIL 为 1，全 PASS/SKIP 为 0；输出以 `SELFTEST PASS/FAIL` 汇总行收尾。

发布脚本在重启后按 12 次 × 5 秒轮询 `/health`，要求 60 秒内返回 `"ok":true`，否则自动回退上一基线。手工发布时也应在同一窗口内完成此检查，不要只看进程是否存活。

## 4. 发布与回退

```bash
# 发布指定基线（默认 main）：拉取 → npm ci → 前端构建 → 重启 → 60 秒健康验证
sudo -u kanshan bash /opt/kanshan/deploy/release.sh <git-ref>
```

脚本任一关键步骤失败即中止并自动回退至上一基线（重新安装依赖、构建、重启旧版）。回退完成后请人工核查失败原因再重试。

预检失败会发生在改动代码之前：无法从已安装单元读取 `PATH`、找不到可执行 node、或发布 shell 与单元解析到不同 node 时，脚本直接退出且不会触发回退。请先修正单元 `PATH`（`daemon-reload` 后重启）或发布 shell 环境再重试。

### 4.1 数据库迁移与回滚

迁移在 `openDatabase()` 启动时自动执行，全部为**增量 DDL**（`ALTER TABLE ... ADD COLUMN`、`CREATE TABLE IF NOT EXISTS`、`CREATE INDEX IF NOT EXISTS`），幂等、事务内、毫秒级；不重建表、不改列类型。旧版本代码可直接读取迁移后的库。

发布脚本会在改动代码、依赖或服务前，从已安装 systemd 单元的 `EnvironmentFile` 读取 `DB_PATH`，使用 `deploy/backup-db.mjs` 将 SQLite 在线一致性备份到数据库同目录下的 `backup/`，并执行 `PRAGMA quick_check`；备份失败会中止发布，不触发代码回退或服务重启。备份文件权限为 `0600`，不得放到 Web 根目录。备份只证明数据库文件完整，不替代健康验证，也不会在代码回退时自动覆盖当前数据。

手工备份可使用同一工具：

```bash
node deploy/backup-db.mjs /var/lib/kanshan/kanshan.sqlite /var/lib/kanshan/backup/kanshan-$(date +%Y%m%d%H%M%S).sqlite
```

需要只使用系统命令时，也可先合并 WAL 再复制（适用于能够短暂停止写入的维护窗口）：

```bash
# 1) 将 WAL 合并回主库，避免备份期间数据留在 -wal 文件
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/var/lib/kanshan/kanshan.sqlite');db.exec('PRAGMA wal_checkpoint(TRUNCATE)');db.close()"
# 2) 复制主库（目录权限 0700，备份不得放在 Web 根目录）
cp /var/lib/kanshan/kanshan.sqlite /var/lib/kanshan/backup/kanshan-$(date +%Y%m%d%H%M%S).sqlite
```

回滚：

1. 代码回退即可，**无需数据回滚**：新增列均有默认值或可空，新表（`auth_audit`）旧代码不会访问。
2. 如需彻底清理，可执行 `DROP TABLE auth_audit;`（其索引随表删除）。`ALTER TABLE ADD COLUMN` 在 SQLite 不可逆，但残留空列对读写无影响。
3. 回退后运行 `curl -s http://127.0.0.1:3001/health` 与 `npm test` 确认服务与数据读写正常。

## 5. NAT 路径 MTU 排障（按需，不自动执行）

仅当出现“TCP 握手正常、较小响应可达，但较大响应或长连接卡住/超时”等 MTU 黑洞特征时使用。脚本只做显式操作：`apply` 前记录原值，`restore` 依据状态文件恢复；发布脚本、应用、Nginx 和 systemd 都不会自动调用它。

**前提**

- 用 `ip route get <对端IP>` 确认出口网卡，不要硬编码网卡名。
- 通过控制台或带外通道操作，避免调低 MTU 时 SSH 断连。
- 记录当前 MTU 与 `net.ipv4.tcp_mtu_probing` 原值，并准备手动回退命令。
- 生产服务器当前已持久化 `eth0 MTU 1400` 与 `net.ipv4.tcp_mtu_probing=1`，这是既有可用配置；不得按本手册或脚本将其“恢复”为 1500，除非已确认链路实际 MTU 并安排回退窗口。

**用法**

```bash
# 只读：查看接口 MTU、probe 当前值及已保存状态
sudo bash deploy/mtu-nat-troubleshooting.sh status <iface>

# 临时：保存原值后设置 MTU 1400、启用探测
sudo bash deploy/mtu-nat-troubleshooting.sh apply <iface>

# 恢复：按状态文件还原原值并删除状态文件
sudo bash deploy/mtu-nat-troubleshooting.sh restore <iface>
```

`apply` 先把原 MTU/probe 写入 `/run/kanshan-mtu.state`（0600）再改系统；`restore` 只接受该文件中的有效数值，重启后状态文件丢失时会停止恢复并提示人工核对，不会猜测原值。恢复后运行 `status` 确认已无保存状态，并通过业务域名验证 HTTPS 页面、API 与聊天流式响应（模型未配置时记录 `MODEL_NOT_CONFIGURED` 错误流）；异常时保留现场，按操作前记录手工恢复：

```bash
ip link show <iface>
sysctl net.ipv4.tcp_mtu_probing
# 使用操作前记录的值手工恢复
sudo ip link set dev <iface> mtu <原值>
sudo sysctl -w net.ipv4.tcp_mtu_probing=<原值>
```

**验收记录模板**

| 时间 | 目标域名/对端 | 出口网卡 | 操作前 MTU / probe | apply 后 | 业务验证 | restore 后 | 操作人 |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |

记录中不得出现密码、SSH 密钥、token、Cookie 或 env 文件内容。没有可实验的真实 NAT 环境时，记录中明确写“未做真实故障验证”及原因，不得以模拟输出替代。

## 6. 密钥泄漏补救 SOP

发现任一提交历史出现真实密钥时，立即按序执行：

1. **吊销**：在对应平台（知乎开放平台/模型服务商）立即吊销并轮换该密钥。
2. **移除历史**：用 `git filter-repo --invert-paths --path <文件>` 或 BFG 从历史中移除含密钥的提交内容。
3. **重新推送**：`git push --force-with-lease` 覆盖远端，并通知所有克隆者重新克隆。
4. **轮换部署**：更新服务器 `/etc/kanshan/kanshan.env` 为新密钥，`systemctl restart kanshan`，并确认 `NODE_ENV` 仍为 `production`（`curl -s http://127.0.0.1:3001/health | grep mode` 应返回 `production`）。
5. **复核**：`git log -p | grep <密钥片段>` 确认历史中不再存在；运行 `npm run selftest` 确认新配置生效。

## 7. PM2 备选托管（等效要点）

若不便使用 systemd，可用 PM2 达成等效托管：

```bash
pm2 start src/index.js --name kanshan --cwd /opt/kanshan/server --time
pm2 startup systemd          # 开机自启
pm2 save
```

要点：崩溃自动拉起由 PM2 默认策略提供（等效 `Restart=on-failure`）；`--max-restarts 5 --min-uptime 3s` 近似崩溃风暴抑制；日志经 `pm2 logs` 落盘且应用层已脱敏；定时任务同样随进程启动补跑。Nginx 反代配置不变。
