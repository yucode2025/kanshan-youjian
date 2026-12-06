# 架构说明

## 总览

```
浏览器 SPA (React 19 + Vite)
   │  mock 模式：本地样例，localStorage
   │  API 模式：fetch/SSE，Bearer 会话
   ▼
Fastify 后端 (Node.js 24+, node:sqlite)
   ├── 会话/用户/兴趣/设置
   ├── 话题（公共发布 + 用户私有探索话题，30 天过期）
   ├── 观点笔记 / 已读 / 好奇值（幂等计分）
   ├── 追问（JSON 或 SSE 分块，引用校验后落库）
   ├── 思考回顾 / 分享卡（可撤销）
   ├── 埋点与个人漏斗看板
   └── 上游：知乎开放平台（热榜/搜索/直答）、OpenAI 兼容 LLM
```

## 关键设计

### 双模式数据层（web/src/api/client.ts）

同一组函数签名，内部按 `VITE_USE_API` 分流：mock 返回本地样例；API 模式走后端并做错误码翻译。页面不感知差异。

### 探索话题生命周期（server/src/app.js）

1. `POST /api/explore` 按问题哈希生成稳定 id（`explore-<hash>`），同用户同问题命中已有未过期话题时直接返回（`cached: true`），不消耗配额。
2. 新生成的话题以 `owner_id + expires_at` 入库，仅本人可读写，30 天后对所有接口返回 404。
3. 因此探索话题与公共话题一样支持：已读、记录看法、追问、消息恢复、回顾统计。

### 单题分享与认领（topic_shares）

1. `POST /api/topics/:id/share` 把话题本体存成快照（不含分享者的表态/笔记），90 天有效，作者可撤销；同一用户同一话题幂等复用同一链接。
2. `GET /api/topic-shares/:id` 公开可读并累计浏览量——好友无需登录即可预览光谱、凭直觉预表态。
3. `POST /api/topic-shares/:id/claim` 认领：公共话题直接复用；私有探索话题把快照物化为认领者的 30 天私有副本（id 加 `-c<rand>` 后缀）。落地页选好的立场随认领一起保存，计分规则与正常表态一致。
4. 访客流程：没有会话的访客打开首页时静默建立游客并直达今日话题，兴趣只作为可跳过的提示；从分享落地页进入时选好立场后直接以游客身份认领并直达话题（`web/src/pendingClaim.ts` 负责预表态的暂存与承接）。主动退出登录或会话无法恢复时仍回到登录页。

### 配额与幂等

- `chat_usage` 按 `(user_id, day, kind)` 隔离「追问」与「探索」额度，事务内校验+自增。
- 已读/表态使用 `INSERT OR IGNORE` / upsert，重复操作不重复加分。
- 同一用户同时只允许一个进行中的追问请求（409 `CHAT_BUSY`）。

### AI 输出的两道防线

1. 提示词约束：只能依据给定来源，输出严格 JSON，引用用 `[来源id]`。
2. 服务端校验：zod schema + 来源 id 白名单；任何伪造引用、比例不合规、格式错误都会导致 502 并展示明确错误，不落库。

### 数据库演进（server/src/db.js）

无外部迁移框架：`CREATE TABLE IF NOT EXISTS` + 启动时的幂等增量迁移（`PRAGMA table_info` 检查后 `ALTER TABLE`），旧版 `chat_usage` 表自动重建为带 `kind` 的新结构，全程事务包裹。

## 测试策略（server/test/）

使用 Fastify `inject` + `node:test`，全部内存数据库运行，覆盖：鉴权、偏好校验、幂等计分、配额隔离、SSE、危机响应、管理接口、重启持久化、探索全链路（生成→缓存→私有隔离→表态→追问）、知乎/LLM 适配器的参数与错误处理。
