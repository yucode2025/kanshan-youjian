# 贡献指南

感谢你有兴趣改进看山有见！

## 开发环境

- Node.js 24+（后端依赖 `node:sqlite`）
- 前端：`cd web && npm install && npm run dev`
- 后端：`cd server && npm install && npm run dev`
- 接口契约见 `server/api-contract.json`

## 提交前检查

```bash
cd web && npm run build && npm run lint
cd ../server && npm run check && npm test
```

要求构建无错误、后端测试全部通过；lint 不得新增警告。

## 约定

- 前端组件使用函数组件 + Hooks；全局状态集中在 `web/src/state/`。
- 后端输入一律用 zod 校验；错误统一返回 `{ error: { code, message } }`。
- 与 AI/知乎相关的输出必须带来源校验；不得编造引用或把演示数据当真。
- mock 模式不得调用真实网络；真实模式不得以 mock 数据兜底静默降级。
- 涉及用户数据的新增端点，需同步更新隐私说明与 `api-contract.json`。
- 不提交 `.env`、数据库文件、构建产物与任何密钥。

## 提交信息

建议 Conventional Commits：`feat:` / `fix:` / `docs:` / `test:` / `refactor:` / `chore:`。

## 报告安全问题

请通过私密渠道联系维护者（见 SECURITY.md），不要公开提交 issue。
