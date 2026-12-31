# 从源码运行

[返回首页](../README.md) · [下载安装包](../README.md#下载与使用) · [更新与发行签名](updates.md)

以下命令从仓库根目录执行。前端使用 React、TypeScript 和 Vite，桌面端与 Android 通过 Tauri 2 调用 Rust 模块。

## 开发环境

准备 Node.js 24、稳定版 Rust 和 [Tauri 平台依赖](https://v2.tauri.app/start/prerequisites/)。Windows 需安装 MSVC C++ 构建工具和 WebView2，macOS 需安装 Xcode 命令行工具。数据脚本和相关测试使用 Python 3.12。

```sh
npm ci
npm run desktop
```

`npm run desktop` 启动桌面开发窗口。仅运行前端开发服务器时无法完整验证系统凭据、原生存储与更新安装流程。

## 桌面构建

**Windows**

```sh
npm run tauri -- build --ci --no-bundle
```

本机构建的可执行文件通常在 `src-tauri/target/release/` 下。指定 `--target` 时，输出路径还会包含目标平台名称。发行工作流把 `anime-calendar.exe` 重命名为 `AnimeCalendar.exe`，与许可证及署名文件一起打包。

**macOS**

```sh
npm run tauri -- build --ci --bundles app
```

生成的应用位于构建输出目录的 `bundle/macos/` 下。两个处理器架构分别构建，签名、制作 DMG 和校验步骤见 [desktop.yml](../.github/workflows/desktop.yml)。

## Android 构建

另需 JDK 17、Android SDK 平台 36 与 37.0、Build Tools 36.0.0 与 37.0.0，以及 NDK 28.2.13676358。配置 `JAVA_HOME`、`ANDROID_HOME` 和 `NDK_HOME`，后者应指向对应版本的 NDK 目录。仓库已包含 Android 工程。

```sh
rustup target add aarch64-linux-android
npm run tauri -- android build --apk --ci --split-per-abi --target aarch64
```

输出目录为 `src-tauri/gen/android/app/build/outputs/apk/`。自行分发的 APK 需使用自己的密钥签名。调试包的应用标识带有 `.debug` 后缀，与正式版独立。

## 测试与数据校验

```sh
python -m pip install -r scripts/requirements.txt
python -m unittest discover -s scripts -p "test_*.py"
python scripts/catalog.py --check
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

放送时间轴和季度归档的维护方法见[公开数据与个人统计](data.md)。排查问题时请使用可公开的测试记录，避免把个人数据目录、访问令牌或签名私钥加入仓库。

## 发布流程

推送正式版本标签后，[GitHub Actions](../.github/workflows/desktop.yml) 执行校验、验证 Android 构建，并将三个桌面安装包放入发行草稿。维护者在本机签署 Android 包和更新清单，核对四个安装包、`latest.json` 与 `SHA256SUMS.txt` 后再发布。

独立发行需要使用自己的应用标识、仓库、证书及更新公钥。具体流程见[更新与发行签名](updates.md)。代码使用 [MIT 许可证](../LICENSE)，公开数据遵循[各来源的使用条件](../NOTICE.md)。
