# MinusOne 待办清单（TODO）

## 分发与信任签名

- [ ] **消除 Edge / Windows Defender SmartScreen「发布者：未知」下载拦截提示**
  - **原因**：当前 `MinusOne-Setup-*-win-x64.exe` 未进行受信任代码签名，且新版本下载量少，浏览器与 SmartScreen 会触发未知发布者拦截。
  - **可选方案**：
    1. **SignPath Foundation（开源免费）**：为开源仓库申请免费受信任代码签名证书，并接入 GitHub Actions 自动签名。
    2. **Azure Trusted Signing（约 $9.99/月）**：微软原生云签名服务，签后微软 SmartScreen 信任度最高。
    3. **Microsoft Store（MSIX 上架）**：复用 `packaging/Package.appxmanifest.template` 走微软商店官方签名分发（个人开发者账号一次性约 $19）。
    4. **临时缓解**：发版后提交至微软安全中心白名单（`https://www.microsoft.com/en-us/wds/filesubmission`），并在 README / 发行版说明补充浏览器保留指引。
