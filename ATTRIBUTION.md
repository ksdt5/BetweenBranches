# 来源与修改

枝间（Zhijian）是 [Simon Patole 的 Agent Flow](https://github.com/patoles/agent-flow/tree/8c87489ad659082b93410eddfab7a5e95afb5cbf) 0.9.6 的独立衍生项目。基线提交为 `8c87489ad659082b93410eddfab7a5e95afb5cbf`。本项目由独立维护者修改，与上游无官方隶属或背书关系。

- 保留根目录 [Apache License 2.0](LICENSE)、扩展目录 [MIT License](extension/LICENSE) 及其版权声明。基线未附独立 NOTICE 文件。
- 上游名称只用于来源说明和保留的[商标政策](TRADEMARK.md)。枝间网页与 Mac 树形图标由本项目的 [SVG 组件](web/components/zhijian/icons.tsx)、[网页图标](app/src/static.ts) 和 [Mac 绘制代码](app/macos/Icon.m) 生成，未使用上游标志。
- 构建时使用的依赖由 pnpm 锁文件记录。界面附带的运行库和样式许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。

## 与基线的差异

- 修改了 app 下的构建器、程序入口、参数、HTTP 服务和静态资源处理，以及 extension 下的请求校验。以本机只读分工树替代原启动、配置和推送流程。修改过的上游源码文件已在文件头标明。
- 修改了 web 下的构建配置及入口。采用独立的会话目录、分工树、分支聚焦、事件回放、隐私视图与统计，移除了上游旧画布和编辑器界面。
- 新增 Codex、Claude Code 本地解析与增量索引、结构化消息匹配、职责推断、Mac 菜单栏启动器、虚构演示和针对性测试。
- 重写根目录说明、忽略规则、根目录及 app、web、extension 的包清单，调整 web/tsconfig.json 和 pnpm-lock.yaml。仅保留独立应用所需的工程文件。
