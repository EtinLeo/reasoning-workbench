# 运行和配置

要求 Node.js 22.15 或更新版。不需要安装依赖。

```bash
cp .env.example .env
npm start
```

打开 `http://127.0.0.1:3030`。默认演示不调用任何模型服务。要实际调用，在本地 `.env` 设置 `DEMO_MODE=0`、`MODEL_API_KEY`、`MODEL_BASE_URL` 和模型 ID。`MODEL_BASE_URL` 是兼容 Chat Completions 的 API 根路径（通常以 `/v1` 结尾，不要加 `/chat/completions`）。`MODEL_SECONDARY` 可留空，此时第二组也使用主模型。较长输出可能超出某些供应商的模型上限；高级模式会发多次请求并消耗相应的额度。所有凭据设置在服务器侧。

此公开精简版固定绑定本机；不应直接暴露为共享的公网服务。它不带帐号、持久化记录、在线检索、私人连接器、线上部署配置。网页离开时不会为用户恢复任务；停止操作也不能撤回已经发出的模型请求。内部审校不等于联网核实。原评测是历史版本的结果，不把本精简版或新模型配置当作同一实验。

```bash
npm test
npm run check:release
```
