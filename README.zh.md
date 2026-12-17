# DeepSeek Harness 韩语社区版

在 Mac 上运行 Harness，从 Android 或其他电脑接着工作。此版本基于 DeepSeek Harness，支持按会话为 Codex 和 Antigravity 分配不同任务和文件修改权限。

**[下载 macOS 应用](https://github.com/hackerhoon/deepseek-harness/releases/latest/download/DSH-Korea-macOS-arm64.zip)** · **[下载 Android APK](https://github.com/hackerhoon/deepseek-harness/releases/latest/download/DSH-Korea.apk)** · [发行说明与 SHA-256](https://github.com/hackerhoon/deepseek-harness/releases/latest) · [安装和连接指南](companion/README.ko.md)

| 设备 | 使用方法 |
| --- | --- |
| Apple Silicon Mac · macOS 14 及以上 | 解压 ZIP，将 **DSH 한국어.app** 复制到应用程序目录。此社区版本采用临时签名，尚未获得 Apple 公证。请等任务结束后再替换。 |
| Android 11 及以上 | 安装公开 APK 并输入 Mac 的 HTTPS 地址。在 Mac 的**设置 → 远程连接**中确认配对。已有私人版应用可以继续使用。 |
| 其他电脑 | 在 Mac 上按 ⌘L 查看连接说明，在同一 Tailscale 网络中的浏览器内连接。请保持 Mac 开机。 |

在会话的 **협업** 面板中为已登录的 CLI 选择模型和推理强度。可以让一个模型实现功能或让两个模型审核同一任务。自动审核和修改请求默认关闭。所选服务会收到最近的请求和回答，并能读取工作目录。

- 支持韩语界面、逐个删除会话及连接独立的 Google Search MCP 服务。连接后可在设置中查看搜索状态。
- 应用不含模型权重、账户、服务器地址或个人证书。安装前请阅读[安全说明](SAFETY.zh.md)。
- 下方上游开发文档中的 npm 命令会启动官方版本。韩语版请使用上述应用或阅读[源码构建指南](companion/README.ko.md)。

---

[English](README.md) | 中文

DeepSeek Harness（`dsh`）是由 [DeepSeek AI](https://deepseek.com) 开发的开源 agent harness（智能体框架）。

它构建于**一切皆插件**的架构之上，由 [Cordis](https://github.com/cordiverse/cordis) 驱动，其设计参见论文 [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512)。

文档：[https://deepseek-harness.github.io/deepseek-harness/](https://deepseek-harness.github.io/deepseek-harness/)

## 开发者预览

DeepSeek Harness 处于 _开发者预览_ 阶段，正在快速迭代。**未来将出现破坏兼容性的变更。**

运行本项目前，请阅读[安全说明](SAFETY.zh.md)。

<a id="run"></a>

## 运行

### 通过 `npm` 运行

安装 `Node.js`，然后运行：

```sh
npx @deepseek-ai/dsh web
```

该命令默认会在 `http://127.0.0.1:3080` 启动 Web UI，本机启动时还会用默认浏览器打开页面。通过 SSH 启动时只打印宿主机 URL，因为本地转发地址由 SSH 客户端或编辑器持有。传入 `--no-open` 可仅运行服务器而不打开浏览器。详见 [Web UI 指南](docs/user/guide/index.zh.md)。

<a id="run-from-source"></a>

### 从源码运行

如需从仓库源码运行：

```sh
git clone https://github.com/deepseek-ai/deepseek-harness.git
cd deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

`pnpm run build` 会准备仓库产物。`pnpm dsh web` 会直接使用这些已构建产物，不会重新构建。

## 社区与支持

- 通过 [GitHub Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions) 提交反馈或 bug 报告。
- 为你的插件仓库添加 [`dsh-plugin`](https://github.com/topics/dsh-plugin) 话题，便于被发现。
- 欢迎加入 DeepSeek Harness 企微群！扫描下方二维码填写入群问卷，小助手会定期发送入群邀请。

<table>
  <thead>
    <tr>
      <th align="center">入群问卷</th>
      <th align="center">微信公众号</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><a href="https://trtgsjkv6r.feishu.cn/share/base/form/shrcnIt5twSVdLGD52KJBckGCgg"><img src="https://cdn.deepseek.com/harness/readme/community-wecom-survey.png" alt="DeepSeek Harness 入群问卷二维码" width="180" height="180"></a></td>
      <td align="center"><img src="https://cdn.deepseek.com/harness/readme/community-wechat-official-account.png" alt="DeepSeek Harness 团队微信公众号二维码" width="180" height="180"></td>
    </tr>
  </tbody>
</table>

## 参与贡献

参见 [CONTRIBUTING.md](CONTRIBUTING.zh.md)。

## 开发

请先阅读[开发指南](docs/development.zh.md)与[架构文档](docs/architecture.zh.md)。

`pnpm run dev:web` 会在一个终端里完成构建、启动，并在源码修改时重建 client bundle；`make help` 列出 Web 与 Desktop 对应的 Make target。完整表格见开发指南的「应用命令」一节。

面向 agent：请遵循 [AGENTS.md](AGENTS.md)。

## 引用

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## 许可证

[MIT](LICENSE)

第三方依赖及其许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
