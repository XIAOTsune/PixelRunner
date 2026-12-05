# 智能磨皮源码与模型备份

移除前的完整版本保存在本地分支 `archive/skin-retouch-3.0.2`，提交为 `19c8e03eff866900a3adeb6c5b296affe09221eb`。同目录的 `skin-retouch-3.0.2.zip` 是该提交的三端源码快照，包含磨皮实现、模型、运行库、许可、转换脚本和回归测试。ZIP 的 SHA-256 为 `f94b0a58689eccd741866c73fa7429e511b342ec034897e328d44fced872b659`。

要独立重现磨皮版本，可用 `git switch -c restore/skin-retouch archive/skin-retouch-3.0.2` 创建工作分支，或将 ZIP 解到新目录。要在后续版本恢复磨皮，可从备份分支移植所需代码与资产，再保留后续版本的其他修复。该 ZIP 位于插件构建目录之外。
