# 知更助手新刊提醒

本机标记默认沿用原有行为。设置 → 新刊提醒可分别关闭书架中三刊一报的标记。微信推送默认关闭，未启用时不登录、不收集标识、不申请订阅权限。首页状态与微信订阅互相独立。

## 启用条件

1. 在微信公众平台取得与期刊更新业务相符的普通弹窗一次性订阅模板。核对标题、可用类目、使用场景、字段编号和长度。壁纸模板不适用。每次授权仅用于所选刊物的下一次更新。上线前核对账号资质、用户隐私保护指引及数据保留策略。
2. 正式模板 ID 由生产服务的 capabilities 接口下发，客户端 TEMPLATE 仅用于原有本人测试。切换模板后关闭 ISSUE_SELFTEST。在 Cloudflare Pages 生产环境绑定 D1 数据库 REMINDERS，执行 scripts/issue-reminders.sql。已有数据库也需重新执行，幂等新增 paper_reminders 表，不改动三刊订阅。设置 WX_APP_ID、ISSUE_TEMPLATE、ISSUE_FIELDS 和 ISSUE_ENABLED。ISSUE_FIELDS 是从实际字段编号到 magazine、issue 和可选 time 的 JSON 映射。前两项要求 thing 字段，时间要求 date 字段。测试映射为 `{"thing4":"magazine","thing1":"issue","date2":"time"}`。时间为新一期首次构建入库的北京时间，已有三期采用仓库首次提交对应期次文件的时间。重试和旧文修订保留原时间。模板不匹配时不要启用。
3. 仅在 Pages 生产环境加密保存 WX_APP_SECRET 和随机高强度 ISSUE_DISPATCH_KEY。将相同的 ISSUE_DISPATCH_KEY 放入 GitHub Actions 仓库 Secrets。不要把密钥写入代码、聊天、日志或预览环境。设置请求限流，确认微信接口访问条件及小程序 request 合法域名。生产环境 ISSUE_ENABLED 设为 true 后重新部署。先用测试账号核实订阅、取消、跳转和真机接收，再将仓库变量 ISSUE_REMINDERS_ENABLED 设为 true。
4. 工作流只向线上期号和出版日期与仓库一致的三刊一报发送。每批最多 10 条，按期号大于订阅时基线判断。旧文修订和仅更新封面不会发消息。取消仅移除服务端待发记录，不能撤回已送达或发送中的消息。遇到网络超时等未知结果，检查 D1 中 claim 非空的记录并人工核对，禁止直接重置整表重发。成功、取消或微信返回 43101 时删除相应记录。监控长期未送达数据并按隐私说明清理。

《学习时报》按出版日期 YYYYMMDD 比较，目录新增 updatedAt，初始化使用当前期次入库提交时间。后续同日报纸修订不改变时间。设置页打开时只查询服务能力，不获取用户身份。

本地测试使用 Node 22.13+ 执行 `node --experimental-sqlite --test scripts/test_issue_reminders.mjs`，只访问模拟微信接口和内存数据库。
