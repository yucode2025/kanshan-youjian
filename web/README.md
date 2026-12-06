# 看山有见 · 前端

看懂热议，记下自己的看法。从感兴趣的话题开始，听见不同观点，留下思考与表达。

React 19 + TypeScript + Vite 8，移动端优先的单页应用。

## 快速开始

```bash
npm install
npm run dev        # 纯前端演示（内置 mock 数据，无需后端）
```

连接真实后端（`../server`）：

```bash
cp .env.example .env.local
# 取消注释 VITE_USE_API=1，dev 服务器把 /api 代理到 http://127.0.0.1:3001
npm run dev
```

## 脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 开发服务器（含 /api 代理） |
| `npm run build` | 类型检查 + 生产构建到 `dist/` |
| `npm run preview` | 预览构建产物 |
| `npm run lint` | oxlint 检查 |

## 架构

```
src/
  api/client.ts     数据层：mock / 真实 API 双实现，Bearer 会话、SSE 流式聊天、错误码翻译
  api/mockData.ts   演示话题与兴趣分类
  state/store.tsx   全局状态（mock 模式 localStorage 持久化；API 模式以服务端为权威，不在本地留存笔记/追问副本）
  pages/            今日话题 / 话题详情(观点+表达+追问) / 搜索 / 我的思考 / 笔记 / 追问 / 回顾 / 我的 / 分享落地页
  components/       看山形象、底部 Tab、全局错误边界
```

- **双模式**：默认本地 mock 纯演示；`VITE_USE_API=1` 后走 Fastify 后端（会话、笔记、追问、回顾、分享卡均同步服务端，可撤销、可导出）。
- **接口契约**：见 `../server/api-contract.json`。
- **环境变量**：见 `.env.example`；不要把任何密钥放进 `VITE_` 变量。

## 隐私

mock 模式数据仅存于当前浏览器 localStorage；API 模式以服务端为权威（会话、笔记、追问、分享卡），「我的」页可一键导出（JSON）或注销删除。自由探索生成的话题按用户隔离保存 30 天，仅本人可见。

观点光谱中的百分比是本次检索样本的相对覆盖权重，不代表全体知乎用户支持率。
