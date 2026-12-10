把微信二维码图片放到这个目录，文件名必须是下面三个，Pro 卡片会自动显示：

  qr-pay.png     微信收款码（购买 Pro 时收款用）
  qr-group.png   微信入群二维码（反馈 / 更新通知）
  qr-author.png  作者微信（直接联系）

建议正方形、边长 600px 左右、四周带白色静区（否则扫码器可能识别不出）。
图片缺失时不会报错，界面会显示"微信扫码 / 收款码"这样的占位框。

【重要】公开策略（与 .gitignore 对应，改一边记得改另一边）：
  - qr-group.png、qr-author.png 随源码提交，README 直接引用这两张，仓库公开即等于公开；
  - qr-pay.png（赞赏码）仍在 .gitignore 里排除，只随 pack.ps1 进入 dist 发布包，不进源码分支。
想把赞赏码也公开：删掉 .gitignore 里那一行；想把入群码 / 作者码收回：
加回对应路径，并删掉 README 里的 <img>，否则 README 会破图。
本地打包（pack.ps1）会把三张一起带进 dist，发布包始终是正常的。
