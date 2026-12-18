# dsh-opencode-go-panel

DeepSeek Harness（DSH）会话面板的 **OpenCode Go** 额度分栏：在聊天右侧的会话面板里、「上下文」分栏下方，显示 **5 小时 / 每周 / 每月** 三条已用额度进度条与重置时间。

![会话面板中的 OpenCode Go 分栏](docs/screenshot.png)

仓库：<https://github.com/buH-tiGit/dsh-opencode-go-panel>

## 功能

- 三条进度条，按**已用百分比**填充：`5 小时`（rolling）、`每周`（weekly）、`每月`（monthly）。
- 每条给出重置的本地时间与相对倒计时，例如 `重置于 12-18 02:53 · 还有 3 小时 12 分`。
- 每 60 秒自动刷新；右下角有「刷新」按钮（绕过缓存马上取新值），并显示「更新于 HH:mm」。
- 缺失凭据、凭据无效、限流、网络失败、响应异常都有可读的提示和重试入口；上游只回部分窗口时只显示已有窗口。
- 视觉对齐 dsh-context 的会话面板分栏：同一套字号、间距、3px 细进度条、`--dsw-alias-*` 主题 token，浅色/深色主题都可用。
- API key 只在 DSH Host 进程内使用，不进浏览器、不进响应、不进日志。

## 要求

- DeepSeek Harness **>= 0.3.0-rc.3**（使用会话面板的 `conversation.session.panel.section` 分栏槽位）。
- 已在 DSH 中配置 OpenCode Go 的 API Key：凭据名 `OPENCODE_GO_API_KEY`（`~/.dsh/.credentials.yaml` 或 DSH 的模型/凭据设置）。
- 没有 npm 依赖，无需构建。

## 安装

从本仓库的安装包（`dsh-opencode-go-panel-0.1.0.tgz`，也可以在 [Releases](https://github.com/buH-tiGit/dsh-opencode-go-panel/releases) 下载）安装：

```sh
dsh plugin --profile <你的 profile> add /绝对路径/dsh-opencode-go-panel-0.1.0.tgz
```

桌面版通常用 `--profile desktop`，Web 版看启动时用的 profile 名。装完重启 DSH（或在界面里刷新页面），打开任意会话右侧的**会话面板**，应该在「上下文」下面看到 **OpenCode Go** 分栏。

> 分栏顺序与折叠：分栏标题由会话面板宿主绘制，你可以像其他分栏一样折叠、拖动调整顺序；「环境」始终排在最前。若看不到新分栏，请确认会话面板已打开，且 DSH 版本符合上面的要求。

## 数据来源与口径

Host 半侧用 DSH 凭据服务解析 `OPENCODE_GO_API_KEY`，请求 OpenCode Go 官方用量接口：

```text
GET https://opencode.ai/zen/go/v1/usage
Authorization: Bearer <OPENCODE_GO_API_KEY>
```

响应结构 `{ usage: { rolling, weekly, monthly } }`，每个窗口包含 `status`、`percent`（已用百分比）与 `resetsAt`。插件直接展示 `percent`，不换算美元金额——不同模型的 5 小时/月度额度并不相同，金额不是本面板的口径。

浏览器只向同源的 `/opencode-go-usage/api/usage` 取一份精简后的快照（`percent`、`status`、`resetsAt`、`fetchedAt`），该路由由 DSH 的 `webServer` 默认准入（`auth: "required"`）保护。Host 侧成功结果缓存 60 秒、并发合并、失败不缓存；`?force=1` 跳过缓存。

数据是账号级的：同一账号的所有会话看到同一份 OpenCode Go 用量。官方接口的周额度在周一 00:00 UTC 重置、月额度在订阅周期日重置，因此界面标签写「每周 / 每月」而不是自然周/自然月。

## 可选配置

默认值即可用。需要时在 profile 的 `cordis.patch.yml` 里覆盖 `opencode-go-panel` 行的 `config`（本插件不提供设置页）：

```yaml
- id: opencode-go-panel
  config:
    credentialRef: OPENCODE_GO_API_KEY  # DSH 凭据名
    apiBaseUrl: https://opencode.ai/zen/go/v1
    cacheMs: 60000                      # Host 成功缓存时间（毫秒，>= 1000）
    timeoutMs: 10000                    # 上游请求超时（毫秒）
```

## 开发与验证

```sh
node --check index.js && node --check client.js && node --check lib/usage.js
node --test
```

单测覆盖了响应投影、百分比限幅、部分窗口、缓存/TTL/重置失效、并发合并、`force` 绕过，以及 401/403/429/5xx/超时/网络失败/坏响应/缺凭据。

在你的 DSH profile 中本地开发时，也可以用 `plugin_manager` 安装本目录（绝对路径）代替打包后的 tarball。

## 已知限制

- 这是非官方社区插件；上游用量接口不是长期冻结的公开契约，如果 OpenCode 更改响应结构，界面会显示「用量响应格式异常」而不是崩溃。
- 只显示官方返回的三个百分比窗口，不按模型拆分、不做金额换算、不返回历史图表。
- 依赖 DSH 0.3 的会话面板分栏槽位；更早的 DSH 版本不会加载。

## 许可证

[MIT](LICENSE)
