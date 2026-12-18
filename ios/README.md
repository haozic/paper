# 知更助手 · iOS

SwiftUI 阅读器，支持 iOS 17 及以上。书架、分年目录和正文从 paper.zhouhao.cn 获取，更新刊物无需重打包。暂不提供小程序数据导入、离线下载和微信推送。

## 下载

在 [Build Zhigeng iOS IPA](https://github.com/haozic/paper/actions/workflows/ios.yml) 打开最近成功的运行，下载 Artifacts 下的 Zhigeng-iOS-unsigned，解压外层 ZIP，保留 IPA 文件和 SHA256.txt。构建产物保留 30 天。

这是未签名的真机应用。可用 Windows 上的 [AltServer 与 AltStore Classic](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows) 对自己的设备签名安装。使用免费个人账号需定期续签。不要将 Apple 账号密码、证书或私钥提交到仓库。

## 编译

推送 ios 目录或工作流变更到 main 会自动编译。也可以在 Actions 里选择 Run workflow。工作流只读仓库，不使用 Apple 凭据。

在安装了 Xcode 和 XcodeGen 的 Mac 上，从仓库根目录执行：

```sh
bash ios/build.sh
```

脚本读取四个来源的本地样本，检查正文解析，生成图标与 Xcode 工程，构建 arm64 Release 并校验归档。产物位于 ios/build。若使用 Xcode 真机调试，在生成的工程内选择自己的 Signing Team 和可用的 Bundle ID。工程由 project.yml 生成，持久配置应写在该文件。
