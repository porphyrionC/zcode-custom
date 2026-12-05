# Spec：用户可见命名统一（Luna Code）

## 范围

仅覆盖用户/外部可见的命名层；内部标识符、`@zcode/*` 包名、内部进程间
`ZCODE_*` 变量、产物文件名（`dist/zcode.cjs`）与项目级 `.zcode` 目录属于
兼容层，本 spec 不动。

1. **产品名**：窗口标题、安装器、README、设置页和用户可见文案统一为
   **Luna Code**。
2. **CLI 命令**：发行包目录与 tarball 使用 `luna-code`；安装后命令为
   `luna-code`（TUI）或 `luna-code --web`。
3. **桌面产物**：安装包命名为 `Luna-Code-<version>-<platform>-<arch>.*`；
   Windows 可执行文件为 `Luna Code.exe`；`appId` 为 `dev.lunacode.app`。
4. **更新与反馈入口**：指向本仓库 `porphyrionC/zcode-custom`。
5. **数据目录**：沿用既有 `.zcodium` 目录与 `ZCODE_*` 环境变量，避免破坏
   已有配置、会话与角色数据。

## 兼容性

- 旧 CLI 安装目录 `~/.zcodium/runtime` 不再写入新版本；新安装使用
  `~/.luna-code/runtime`。
- deep link 协议与既有数据目录保持现状，不在本 spec 内改名。
- 原始版权与来源声明保留在 `LICENSE` 与 `SOURCE_PROVENANCE.md`。

## 验收

1. `luna-code --help` 经 bin 正常入口可用。
2. 安装包、可执行文件与更新元数据使用 `Luna-Code-*` / `Luna Code`。
3. 用户界面与 README 不再出现旧品牌名。
4. typecheck / lint / 相关测试通过。